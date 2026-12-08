const crypto = require('node:crypto');
const os = require('node:os');
const {engineEnvironment,partsOf} = require('../claude-engine.cjs');
const {run} = require('./process.cjs');

// 只认官方客户端的接入也由 StarTide 掌握工具边界。向一次性文本引擎索取下一步决定，
// 工具真正执行时仍走同一 McpManager，不能借 Claude Code 的原生 Bash 绕过烧录审批。
async function nativeDebugTurn(native,provider,source,tools,signal,delta,onUsage=()=>{},execute=run) {
  if (!provider.apiKey) throw new Error('官方引擎需要此接入的 API Key。');
  const rules=source.messages.filter(m=>['system','developer'].includes(m.role));
  const messages=source.messages.filter(m=>!['system','developer'].includes(m.role));
  const schema=tools.map(t=>({name:t.alias,description:t.description,parameters:t.inputSchema}));
  const parts=[];
  for (const m of messages) {
    parts.push({type:'text',text:JSON.stringify({role:m.role,content:typeof m.content==='string'?m.content:undefined,tool_calls:m.tool_calls,tool_call_id:m.tool_call_id})});
    if (Array.isArray(m.content)) parts.push(...m.content);
  }
  const prompt='根据对话记录推断调试的下一步，只输出 JSON：{"content":"给用户的简短说明","calls":[{"name":"工具名","args":{}}]}。任务确实结束时 calls 是空数组。工具仅由 StarTide 执行。可用工具 '+JSON.stringify(schema);
  const system=[...rules.map(m=>m.content),prompt].join('\n\n');
  // 关闭 CLI 内置工具和外部 MCP，仅让它输出决定；真正的进程、串口和审批都属于外层任务。
  const executable=await native.runtime.resolve();
  // 官方客户端要求输入用 stream-json 时输出也是 stream-json（带 --verbose），和 claude-engine.cjs 一致；
  // 以前写成 --output-format json，真机上直接报「requires output-format=stream-json」
  const args=['--print','--input-format','stream-json','--output-format','stream-json','--verbose','--model',source.model,'--tools','','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--permission-mode','dontAsk','--no-session-persistence','--setting-sources','','--disable-slash-commands','--no-chrome','--append-system-prompt','请根据第一段中的 StarTide 任务规则和工具说明，为随后的对话记录输出下一步调试决定的 JSON。'];
  if (source.reasoning_effort && source.reasoning_effort!=='none') args.push('--effort',source.reasoning_effort==='enabled'?'high':source.reasoning_effort);
  const env=engineEnvironment(provider,native.directory,source);
  if (native.proxyFor && !env.HTTPS_PROXY && !env.https_proxy) {
    const proxy=await native.proxyFor(provider.baseUrl).catch(()=>null);
    const match=/(?:^|;\s*)PROXY\s+([^;]+)/i.exec(proxy || '');if (match) env.HTTPS_PROXY='http://'+match[1];
  }
  const input=JSON.stringify({type:'user',message:{role:'user',content:partsOf([{type:'text',text:system},...parts])},uuid:crypto.randomUUID(),parent_tool_use_id:null,session_id:''})+'\n';
  const output=await execute(executable,args,{signal,input,env,cwd:os.tmpdir(),separateStdout:true,maxOutput:16*1024*1024});
  if (!output.ok) throw new Error('官方引擎未完成调试决定：'+output.summary.replaceAll(provider.apiKey,'[REDACTED]'));
  // 输出是一行一个事件（system/assistant/result…），取最后的 result
  const frames=output.stdout.split(/\r?\n/).filter(line=>line.trim()).map(line=>{try {return JSON.parse(line);} catch {return null;}}).filter(Boolean);
  const frame=frames.findLast(f=>f.type==='result') || (frames.length===1?frames[0]:null);
  if (!frame) throw new Error('官方引擎没有返回调试决定。');
  if (frame.is_error || typeof frame.result!=='string') throw new Error('官方引擎没有返回调试决定。');
  if (frame.usage) onUsage(frame.usage);
  const text=frame.result;
  const decision=JSON.parse(text.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/g,''));
  if (!Array.isArray(decision.calls) || typeof decision.content!=='string') throw new Error('官方引擎没有返回有效的调试决定。');
  if (decision.content) delta(decision.content,'');
  return {role:'assistant',content:decision.content,tool_calls:decision.calls.map(c=>({id:crypto.randomUUID(),type:'function',function:{name:c.name,arguments:JSON.stringify(c.args || {})}}))};
}
module.exports={nativeDebugTurn};
