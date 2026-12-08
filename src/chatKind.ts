// 会话的分栏（对话 / 多模型协作 / 自动调试）与搭配锁定。纯逻辑，不碰 DOM，便于测试。
// 只用类型导入 ext.ts：ext.ts 会读 window.startideDesktop，测试环境里没有 window。
import type {Chat,Message,Provider} from './types';
import type {AutoDebugSetup,ChatExt,ChatKind,DocRef,MethodObservation,ModelRef,TeamSetup,AgentTeam,TeamInput,DispatchChatExt,DispatchTeam,DispatchTeamInput,TeamDispatch} from './ext';
import {observeMethods,withObservation} from './autodebugRules';
import {dispatchMode} from '../desktop/team/dispatch.mjs';

type IncomingChat=Omit<Chat,'ext'>&{ext?:DispatchChatExt};
type NormalizedChat=Chat&{ext?:Omit<ChatExt,'team'>&{team?:DispatchTeam&TeamSetup}};

export const KINDS:{id:ChatKind;label:string;newLabel:string}[]=[
 {id:'chat',label:'对话',newLabel:'新建对话'},
 {id:'team',label:'多模型协作',newLabel:'新建协作对话'},
 {id:'autodebug',label:'自动调试',newLabel:'新建调试任务'},
];
const isRef=(v:unknown):v is ModelRef=>!!v&&typeof v==='object'&&typeof (v as ModelRef).provider==='string'&&!!(v as ModelRef).provider.trim()&&typeof (v as ModelRef).model==='string'&&!!(v as ModelRef).model.trim();

/** 旧会话没有 kind：按 chat 处理；kind 写坏了按 ext 推断 */
export function chatKind(c:{kind?:unknown;ext?:DispatchChatExt}):ChatKind{
 if(c.kind==='chat'||c.kind==='team'||c.kind==='autodebug')return c.kind;
 if(c.ext?.autodebug)return 'autodebug';
 if(c.ext?.team)return 'team';
 return 'chat';
}
export function hasTeamModels(t:TeamInput):t is AgentTeam{
 return !!t&&typeof t==='object'&&'models' in t&&t.models!==undefined;
}
export function teamModels(t:TeamInput):ModelRef[]{
 const list=hasTeamModels(t)?t.models:[t.vision,t.expert];
 return Array.isArray(list)?list.filter(isRef).map(({provider,model})=>({provider,model})):[];
}
// 外层会话和旧版调试面板仍使用共享文件中的 TeamSetup 类型。只在交界处适配，序列化时始终是新字段。
export function chatTeam(t:AgentTeam&{dispatch?:TeamDispatch}){
 return {...t,dispatch:dispatchMode(t.dispatch)} as DispatchTeam&TeamSetup;
}
export function cleanTeam(t:unknown){
 if(!t||typeof t!=='object')return undefined;
 const v=t as DispatchTeamInput;if(!isRef(v.main))return undefined;
 const limit='maxConcurrent' in v?v.maxConcurrent:null;
 return chatTeam({main:{provider:v.main.provider,model:v.main.model},models:teamModels(v),dispatch:v.dispatch,
  askBeforeHelp:v.askBeforeHelp===true||(!hasTeamModels(v)&&isRef(v.expert)&&v.maxExpert===0),
  maxConcurrent:typeof limit==='number'&&Number.isSafeInteger(limit)&&limit>0?limit:null,...(typeof v.preset==='string'?{preset:v.preset}:{})});
}
function cleanDebug(a:unknown):AutoDebugSetup|undefined{
 if(!a||typeof a!=='object')return undefined;
 const v=a as Omit<AutoDebugSetup,'observe'>&{observe?:MethodObservation|AutoDebugSetup['observe'];config?:{observe?:MethodObservation}};
 if(typeof v.taskId!=='string'||!v.taskId)return undefined;
 const setup:AutoDebugSetup={...v,goal:String(v.goal||''),criteria:Array.isArray(v.criteria)?v.criteria.map(String):[],
  observe:v.observe==='serial+photo'||v.observe==='serial+autophoto'?v.observe:'serial',
  mode:v.mode==='full'?'full':'semi',hoursLimit:v.hoursLimit===null?null:Number.isFinite(v.hoursLimit)&&v.hoursLimit>0?v.hoursLimit:8,fixedDevice:!!v.fixedDevice};
 // 旧整理器曾将多选方案改成 serial，只在 config 中留下原选择。导入时也要恢复它。
 const plan=typeof v.observe==='string'?v.config?.observe:v.observe;
 if(Array.isArray(plan?.methods)){
  const methods=[...new Set(plan.methods.filter(m=>observeMethods.includes(m)))];
  return withObservation(setup,{methods,...(typeof plan.notes==='string'?{notes:plan.notes}:{})});
 }
 return setup;
}
/**
 * 读回本机会话、导入会话时调用。没问题的会话原样返回（同一个对象），保存逻辑按对象是否变化决定写盘，
 * 所以加载后用迁移好的对象作为持久化基线。
 */
export function normalizeChat(c:IncomingChat):NormalizedChat{
 const team=cleanTeam(c.ext?.team),debug=cleanDebug(c.ext?.autodebug);
 const kind=debug?'autodebug':team?'team':'chat';
 const ext={...(team?{team}:{}),...(debug?{autodebug:debug}:{})};
 if(c.kind===kind&&JSON.stringify(ext)===JSON.stringify(c.ext||{}))return c as NormalizedChat;
 const legacy=c.ext?.team;
 // 老记录的工具卡只存了角色。迁移前记下实际模型，重新打开时依然能看到当时是谁回答的。
 const messages=legacy&&!hasTeamModels(legacy)&&(legacy.vision||legacy.expert)?c.messages.map(m=>m.tools?.some(t=>t.name==='ask_helper')?{...m,tools:m.tools.map(t=>{
  if(t.name!=='ask_helper')return t;
  const ref=t.args?.role==='vision'?legacy.vision:legacy.expert;
  return isRef(ref)?{...t,args:{...t.args,helper:brandOf(ref)}}:t;
 })}:m):c.messages;
 return {...c,kind,messages,ext:Object.keys(ext).length?ext:undefined};
}
export function normalizeChats(list:IncomingChat[]){return list.map(normalizeChat);}

/** 侧栏宽度有限，优先显示搭配中各模型的常用简称。 */
export function brandOf(ref:ModelRef,providers:Provider[]=[]){
 const m=ref.model.toLowerCase();
 const known:[RegExp,string][]=[[/deepseek/,'DeepSeek'],[/claude/,'Claude'],[/gemini/,'Gemini'],[/(^|\/)(gpt|o\d|chatgpt|codex)/,'GPT'],[/qwen|qwq/,'Qwen'],[/glm/,'GLM'],[/kimi|moonshot/,'Kimi'],[/doubao/,'豆包'],[/grok/,'Grok'],[/llama/,'Llama'],[/mistral/,'Mistral'],[/minimax|abab/,'MiniMax'],[/ernie/,'文心']];
 for(const [re,name] of known)if(re.test(m))return name;
 return ref.model||providers.find(p=>p.id===ref.provider)?.name||'';
}
export function teamLabel(team:TeamInput,providers:Provider[]=[]){
 const models=teamModels(team).map(ref=>brandOf(ref,providers));
 return '主模型 '+brandOf(team.main,providers)+(models.length?' · 可用模型 '+models.join('、'):'');
}
/** 侧栏标题下的一行小字：用了多模型的写搭配；单模型的调试任务写模型名；普通对话不写 */
export function chatSubtitle(c:IncomingChat,providers:Provider[]=[]){
 const kind=chatKind(c);
 if(c.ext?.team&&kind!=='chat')return teamLabel(c.ext.team,providers);
 if(kind==='autodebug')return c.model||'';
 return '';
}
/** 第一条消息发出后搭配锁定（改了会让整段缓存失效一次，设计 2.4 第 2 条） */
export function teamLocked(c:Pick<Chat,'messages'>|undefined){return !!c?.messages.some(m=>m.role==='user');}
export const LOCK_NOTE='第一条消息发出后，模型配置已锁定。';

export function updateTeamConfig(chat:Chat,config:DispatchTeamInput):Chat{
 if(teamLocked(chat)){
  const current=chat.ext?.team;
  if(!current||dispatchMode((current as DispatchTeamInput).dispatch)===dispatchMode(config.dispatch))return chat;
  // 弹窗打开期间仍可能收到新消息，合并时只替换当前会话允许修改的字段。
  const team={...current,dispatch:dispatchMode(config.dispatch)};
  return {...chat,ext:{...chat.ext,team}};
 }
 const team=cleanTeam(config);
 if(!team)return chat;
 return {...chat,provider:team.main.provider,model:team.main.model,ext:{...chat.ext,team}};
}

/** 本对话里存进后端的大文档（按出现顺序去重）：按需翻页的由 __doc__ 工具读 */
export function docRefs(messages:Message[]):DocRef[]{
 const out:DocRef[]=[],seen=new Set<string>();
 for(const m of messages)for(const a of m.attachments||[])if(a.doc?.docId&&!seen.has(a.doc.docId)){seen.add(a.doc.docId);out.push({docId:a.doc.docId,name:a.name,mode:a.doc.mode});}
 return out;
}
/**
 * startChat 的 input.ext（接口约定第 3 节）。普通对话、没有大文档时返回 undefined：请求和旧版一字不差，
 * 普通对话的缓存命中率完全不受影响。
 */
export function buildExt(c:{ext?:DispatchChatExt},messages:Message[]):Record<string,unknown>|undefined{
 const out:Record<string,unknown>={};const team=c.ext?.team,debug=c.ext?.autodebug;
 const selected=cleanTeam(team);
 if(selected){
  out.team={main:selected.main,models:selected.models,dispatch:selected.dispatch,askBeforeHelp:selected.askBeforeHelp,maxConcurrent:selected.maxConcurrent};
  // 生成期间会话尚未写盘，文字主模型也要能把本轮原图分派给视觉模型。
  const images=[...messages].reverse().find(m=>m.role==='user')?.attachments?.filter(a=>a.kind==='image'&&a.data);
  if(images?.length)out.teamImages=images.map(({id,name,data})=>({id,name,data}));
 }
 const docs=docRefs(messages);if(docs.some(d=>d.mode==='paged'))out.docs=docs.filter(d=>d.mode==='paged');
 if(debug)out.autodebug={taskId:debug.taskId,goal:debug.goal,criteria:debug.criteria,observe:debug.observe,mode:debug.mode,hoursLimit:debug.hoursLimit,fixedDevice:debug.fixedDevice,...(debug.continueFrom&&{continueFrom:debug.continueFrom})};
 return Object.keys(out).length?out:undefined;
}
