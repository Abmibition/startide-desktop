export const dispatchModes = {
  auto: '主模型评估任务复杂度，自行决定是否拆分并分派',
  prefer: '主模型负责规划与验收，执行工作尽量交由其他模型完成',
  manual: '仅在你明确指示时分派子任务',
};

export function dispatchMode(value) {
  return value === 'prefer' || value === 'manual' ? value : 'auto';
}

// 界面为模型拼接的历史记录、文档和搜索结果也可能使用 user 角色，只有用户自己的话能授权。
function userText(content) {
  let text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n') : '';
  if (text.startsWith('（以下是我们之前对话的摘要')) return '';
  if (text.startsWith('<tool_history>')) {
    const parts = text.split('</tool_history>\n\n');
    if (parts.length !== 2) return '';
    text = parts[1];
  }
  if (text.startsWith('以下是 ') && text.includes('的联网搜索结果')) {
    const parts = text.split('\n\n——\n用户的问题：');
    if (parts.length !== 2) return '';
    text = parts[1];
  }
  text = text.split(/(?:^|\n)<(?:attachment|document|referenced_paths)\b/i, 1)[0];
  return text.replace(/^\s*>.*$/gm, ' ')
    .replace(/`{3}[\s\S]*?(?:`{3}|$)|~{3}[\s\S]*?(?:~{3}|$)|`[^`\n]*(?:`|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|“[^”]*(?:”|$)|‘[^’]*(?:’|$)|"[^"]*(?:"|$)/g, ' ')
    .replace(/(?:示例|例如|比如|原文|例句|文档写道|翻译如下)[^\n]*[:：]\s*\n[\s\S]*/g, '');
}

const requestPrefix = /^(?:现在|这次|本次)?(?:请(?:你|帮我)?|麻烦(?:你)?|帮我|你可以|你来|我(?:明确)?(?:要求|希望)你)?\s*(?:现在|这次|本次|先|再|继续|直接|优先|并行|分别|重新|主动)*\s*/;
const assign = /^(?:分派|指派|委派|分配)(?:一下|出)?\s*(?:[一二两三四五六七八九十几多\d]+个|一些|这些|这项|这个|这部分)?(?:不同的|别的|独立的|并行的|剩余的|具体的)?(?:子任务|任务|工作)(?=$|[：:\s]|吧|去|来|负责|执行|处理|检查|核对|验证|实现|完成|分析|审查)|^(?:分派|委派)(?:吧|一下)?$/;
const handOff = /^(?:(?:把|将)[^给]*(?:分派|指派|委派|分配|派|交)给|(?:分派|指派|委派|分配)[^给]*给|交给|请|让|安排|调用|启用|启动)\s*(.+)/;
const recipient = /^(?:(?:一|两|多|几|[二三四五六七八九十\d]+)个|不同的)?(?:其他|其它|可用|别的|子|视觉|推理|协作)模型|^(?:另一个模型|子代理|子智能体|subagents?\b)/i;
const refusal = /不(?:要|用|必|准|许|能|需要|再|去|会|想|希望|打算|应该|同意|允许|可以)|不(?=分派|指派|委派|分配|派|交给|拆分|让|请)|没(?:有)?(?:要求|让|授权|同意|说)|无需|禁止|停止|取消|撤回|撤销|别(?!的)|请勿|暂缓/g;
const delegation = /分派|指派|委派|派发|再派|分配|拆分|交给|agent_run|其[他它]模型|子代理|子任务/i;
const doItAlone = /(?:主模型|你)(?:自己|独立)(?:处理|完成|执行|做)|^自己(?:处理|完成|执行|做)|(?:暂不|不要|请勿)(?:真的?|实际|立即)?(?:执行|启动)|^(?:do not|don't|never|stop)\s+(?:delegate|delegating|dispatch|assign|using subagents)/i;

function assignsWork(clause, models) {
  const command = clause.replace(requestPrefix, '').trim();
  if (assign.test(command) || /^(?:调用|使用|运行)\s*agent_run\b/i.test(command)) return true;
  if (/^(?:把|将).+(?:分派|指派|委派|分配)(?:出去|下去)(?:吧)?$/.test(command)) return true;
  if (/^(?:please\s+)?(?:delegate|dispatch|assign)\s+(?:this|the|a|these|subtasks?\b|tasks?\b)/i.test(command)) return true;
  const useModel = /^(?:使用|用)\s*(.+(?:完成|处理|执行|核对|检查|编写|实现|审查|分析|验证|测试).*)/.exec(command);
  const match = handOff.exec(command) || useModel || handOff.exec(clause);
  if (!match) return false;
  const who = match[1].trim().toLowerCase();
  if (recipient.test(who)) return true;
  const shortName = who.match(/^[a-z0-9_.+/-]+/i)?.[0];
  return models.some(ref => {
    const name = ref?.model?.toLowerCase();
    return name && (shortName ? name === shortName || name.split('/').at(-1).startsWith(shortName+'-') : who.startsWith(name));
  });
}

// 只认实际要求执行的句子。提问、引述和假设不能因为提到了“分派”就启动另一个模型。
function instruction(content, models) {
  const text = userText(content).trim();
  let result;
  for (const sentence of text.split(/[。！!；;\n]+/)) {
    if (/[？?]|(?:吗|么)\s*$|(?:如果|假如|假设|例如|举例|示例|比如|原文|翻译|什么意思|如何|怎么|是否|的意思)/i.test(sentence)) continue;
    for (const part of sentence.split(/[,，]/)) {
      const clause = part.trim().replace(/^(?:然后|接着|但是|但|并且|并)\s*/, '');
      // “把不能启动的程序交给……”里否定的是程序状态。“先别交给……”才撤回分派。
      const frontedObject = /^(?:把|将)/.test(clause.replace(requestPrefix, ''));
      const refuses = Array.from(clause.matchAll(refusal)).some(no => {
        const rest = clause.slice(no.index+no[0].length).trim();
        const action = delegation.exec(frontedObject ? rest.replace(requestPrefix, '') : rest);
        return assignsWork(rest, models) || (action && (!frontedObject || action.index === 0));
      });
      if (doItAlone.test(clause) || refuses) result = false;
      else if (assignsWork(clause, models)) result = true;
    }
  }
  return result;
}

export function dispatchRequested(messages, models = [], previous = false) {
  if (!Array.isArray(messages)) return previous;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role !== 'user') continue;
    const request = instruction(messages[i].content, models);
    if (request !== undefined) return request;
  }
  return previous;
}
