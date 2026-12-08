const profiles = require('./reasoning-profiles.json');
const generic = {family:'generic',mode:'effort',efforts:['low','medium','high']};
function reasoningProfile(model) {
  return profiles.find(profile=>new RegExp(profile.pattern,'i').test(model)) || generic;
}
// Protocol adapters intentionally use API fields rather than adding instructions to the prompt.
function applyReasoning(body, provider, source) {
  const effort=source.reasoning_effort;
  if(!effort)return body;
  const profile=reasoningProfile(source.model),family=profile.family,off=effort==='none';
  const budget={minimal:1024,low:2048,medium:8192,high:24576,xhigh:32768,max:49152}[effort];
  if((profile.mode==='switch'||profile.mode==='fixed')&&!['none','enabled'].includes(effort))
    throw new Error('此型号的官方接口只支持思考开关，不能调节强度。请恢复自动能力设置，或使用支持强度的型号。');
  if(provider.kind==='anthropic') {
    if(family==='claude-adaptive') {
      body.thinking={type:off?'disabled':'adaptive',...(!off?{display:'summarized'}:{})};
      if(!off)body.output_config={effort};
      if(!off&&!source.max_tokens)body.max_tokens=Math.max(body.max_tokens||0,32000);
    } else if(family.startsWith('deepseek')) {
      body.thinking={type:off?'disabled':'enabled'};
      if(!off&&effort!=='enabled')body.output_config={effort};
    } else if(profile.mode==='switch'||profile.mode==='fixed') {
      if(family!=='fixed')body.thinking={type:off?'disabled':family.startsWith('minimax')?'adaptive':'enabled'};
    } else {
      if(off)body.thinking={type:'disabled'};
      else {body.thinking={type:'enabled',budget_tokens:budget||8192};body.max_tokens=Math.max(body.max_tokens||8192,(budget||8192)+4096);}
    }
  } else if(provider.kind==='responses') {
    if(effort==='enabled')body.reasoning={effort:'high'};
    else body.reasoning={effort,...(family==='openai'||family==='generic'?{summary:'auto'}:{})};
  } else if(family.startsWith('qwen-budget')) {
    if(family!=='qwen-budget-fixed')body.enable_thinking=!off;
    if(!off)body.thinking_budget=budget||8192;
  } else if(family.startsWith('deepseek')||family.startsWith('glm')||family.startsWith('kimi-switch')||family==='kimi-fixed') {
    if(!family.endsWith('-fixed'))body.thinking={type:off?'disabled':'enabled'};
    if(profile.mode==='effort'&&!off)body.reasoning_effort=effort;
  } else if(family.startsWith('minimax')) {
    body.thinking={type:off?'disabled':'adaptive'};body.reasoning_split=true;
    if(!off&&effort!=='enabled')body.reasoning_effort=effort;
  } else if(profile.mode!=='fixed')body.reasoning_effort=effort;
  return body;
}
// 摘要、起标题这类后台小任务：尽量关掉思考，否则默认会思考的模型（DeepSeek V4、GLM、Kimi、Gemini、GPT-5 等）
// 会把很小的输出额度全花在思考上，正文为空。Claude 的 API 默认不思考，不加参数；没收录的型号也不加参数，避免被拒。
// 返回 {effort, headroom}：effort 为要发送的强度（undefined=不发），headroom=思考关不掉时额外留的输出额度
function quickReasoning(provider, model) {
  const profile=profiles.find(item=>new RegExp(item.pattern,'i').test(model));
  if(!profile||profile.reasoning===false)return {effort:undefined,headroom:0};
  if(provider.kind==='anthropic'&&/^claude/.test(profile.family))return {effort:undefined,headroom:0};
  if(profile.efforts.includes('none'))return {effort:'none',headroom:0};
  if(profile.mode==='fixed')return {effort:undefined,headroom:16000};
  return {effort:profile.efforts[0],headroom:16000};
}
module.exports={reasoningProfile,applyReasoning,quickReasoning};
