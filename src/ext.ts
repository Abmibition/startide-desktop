// 新功能（多模型协作 team、自动调试 hw、大文档 doc、手机互通 phone）界面侧的类型和调用入口。
// 接口约定：startide/设计/接口约定-2026-11-30.md 第 2、3 节。后端由别的路同时在写：
// 方法还没注册时 main.cjs 会报「操作未授权」，这里统一换成「功能还在开发」，界面据此降级，不能白屏。
import {desktop} from './desktop';

export type ModelRef={provider:string;model:string};
export type TeamPreset={id?:string;name:string;main:ModelRef;vision?:ModelRef;expert?:ModelRef;askBeforeHelp:boolean;maxExpert:number};
/** 一个对话或调试任务用的搭配（存在会话里，第一条消息后锁定） */
export type TeamSetup={main:ModelRef;vision?:ModelRef;expert?:ModelRef;askBeforeHelp:boolean;maxExpert:number;/** 从哪个方案来的，只用于显示 */preset?:string};
export type DocMode='inline'|'paged';
export type DocRef={docId:string;name:string;mode:DocMode};
export type Observe='serial'|'serial+photo'|'serial+autophoto';
export interface AutoDebugSetup {taskId:string;goal:string;criteria:string[];observe:Observe;mode:'semi'|'full';hoursLimit:number|null;fixedDevice:boolean;
 /** 以下只存在会话里、不必传给后端：界面显示和恢复用 */startedAt?:number;fromIdea?:boolean;elapsedMs?:number;projectKey?:string}
export type ChatKind='chat'|'team'|'autodebug';
/** 会话上的新功能参数。startChat 时按接口约定第 3 节拼成 input.ext */
export interface ChatExt {team?:TeamSetup;autodebug?:AutoDebugSetup}
export type DebugRecord={rounds:HwRound[];notes?:string;state?:string};
export type ProjectConfig={kind:string;build:string;flash:string;serial?:{port?:string;baud:number};board?:string;humanSteps?:string[];criteria?:string[];dangerous?:string[];
 /** 后端可选：这个项目已经半自动跑通过至少一轮（3.1.1 第 7 条），没有这个字段按没跑通处理 */verified?:boolean;/** 后端可选：项目里有电机、舵机、加热等会动/发热的设备 */moving?:boolean};
export type EnvItem={key:string;label:string;ok:boolean;detail:string;fix?:{kind:'driver'|'tool';id:string;source:string}};
export type HwRound={n:number;at:number;changes:string[];build:{ok:boolean;summary:string};flash:{ok:boolean};serial:string;photos:string[];verdict:string;
 /** 后端可选：本轮对照成功标准的结果（与任务的 criteria 一一对应）；分步计划完成的步骤 */criteria?:(boolean|null)[];milestone?:string};
export type PhoneDevice={id:string;name:string;pairedAt:number;online:boolean;via:'lan'|'relay'|null};
export type PhoneStatus={enabled:boolean;waitingForReconnect?:boolean;lan?:{address:string;port:number};relay?:{url:string;connected:boolean};devices:PhoneDevice[]};
export type PhoneEvent={kind:'pairing';pairingId:string;sas:string}|{kind:'device';device:PhoneDevice}|{kind:'capture'|'ask';requestId:string;callId?:string;taskId?:string;captureKind?:string;body?:{kind?:string};state:string;message?:string};
export type HwEvent={taskId:string;kind:'round'|'serial'|'notes'|'state';round?:HwRound;line?:string;text?:string;state?:string;[key:string]:unknown};

export async function extInvoke<T=unknown>(method:string,input?:unknown):Promise<T>{
 if(!desktop)throw new Error('请在电脑版中使用这项功能');
 return desktop.invoke<T>(method,input);
}
/** 订阅主进程事件（phone / hw / doc / team / stream）；不在电脑版时什么也不做 */
export function extListen<T=unknown>(event:string,callback:(value:T)=>void):()=>void{
 if(!desktop)return ()=>{};
 try{return desktop.listen(event,callback);}catch{return ()=>{};}
}
/** 后端还没注册这个方法（别的路还在写） */
export function isMissing(error:unknown){const s=error instanceof Error?error.message:String(error);return /操作未授权|No handler registered|is not a function|功能还在开发/.test(s);}
export const DEV_NOTE='这项功能还在开发，后端接口暂未接入';
export function extError(error:unknown){
 if(isMissing(error))return DEV_NOTE;
 const s=error instanceof Error?error.message:String(error);
 return s.replace(/^Error invoking remote method '[^']+': (Error: )?/,'').slice(0,300)||'操作失败';
}

// ==== 路C ====
export type SerialKind='usb-serial'|'probe-vcp'|'bluetooth'|'other';
export type ReportPort={path:string;label:string;kind?:SerialKind;device?:string};
export type ReportPorts={ports:ReportPort[];probes?:{kind:'stlink'|'jlink'|'daplink'|'wchlink';label:string}[]};
export type ListenPort={port:string;baud:number;purpose:string};
export type ReportConfig=ProjectConfig&{listen?:ListenPort[]};
export type ProposalCriterion={id:string;text:string;how:string};
export type ReportCriterion=ProposalCriterion&{status:'pass'|'fail'|'untested';evidence?:string;round?:number};
export type ObservationPlan={serial:boolean;listen:ListenPort[];photo:'never'|'ask'|'auto';notes:string};
export type DebugProposal={taskId:string;proposalId:string;config:ReportConfig;criteria:ProposalCriterion[];observe?:ObservationPlan};
export type ProposalAnswer=Pick<DebugProposal,'taskId'|'proposalId'>&{accept:boolean}&Partial<Pick<DebugProposal,'config'|'criteria'|'observe'>>;
export type ReportRound=HwRound&{flash:{ok:boolean;summary?:string};experiments?:string[];observation?:string};
export type SerialSample={text:string;at?:number;port?:string};
export type ReportFile={name:string;text:string};
export type ConfirmedPlan=Pick<DebugProposal,'config'|'observe'>;
export type ReportRecord=Omit<DebugRecord,'rounds'>&{rounds:ReportRound[];criteria?:ReportCriterion[];plan?:ConfirmedPlan;serialLog?:SerialSample[];photoData?:Record<string,string>;dataFiles?:ReportFile[]};
export type ReportHwEvent=HwEvent|({kind:'proposal'}&DebugProposal)|{taskId:string;kind:'criteria';criteria:ReportCriterion[]};
export type BlockerFix={kind:'runSemi'|'fixDevice'}|{kind:'removeHumanStep';index:number};
export type ReportEnvItem=EnvItem&{state?:'ok'|'fail'|'later';blockers?:{text:string;fix?:BlockerFix}[]};
export type ReportEnvironment={items:ReportEnvItem[]}&Partial<ReportPorts>;

// 演示浏览器没有硬件，通过同一套事件和应答走完确认过程。
export async function reportInvoke<T>(method:string,input?:unknown):Promise<T>{
 if(desktop?.demo){
  const {demoReportInvoke}=await import('./demo-ext');
  return demoReportInvoke(method,input,extInvoke) as Promise<T>;
 }
 return extInvoke<T>(method,input);
}
// ==== 路C 结束 ====

// ==== 路D ====
export type PhoneInvite={pairingId:string;code:string;shortCode?:string;expiresAt:number;discoveryError?:string};
export type PhoneLinkStatus=PhoneStatus&{lan?:{addresses?:string[];bindings?:string[]};firewall?:{state:'checking'|'allowed'|'needed'|'unknown';detail?:string}};
export type PhoneTaskEvent={kind:'newTask';taskId:string;chatId:string;title:string;workspaceId?:string;provider:string;model:string;
 message:{role:'user';content:string|{type:string;text?:string;image_url?:{url:string}}[]}};
export type PhonePairEvent=PhoneEvent|({kind:'status'}&PhoneLinkStatus)|{kind:'inviteUpdated';invite:PhoneInvite}|{kind:'pairing';pairingId:string;state:string;sas?:undefined};
// ==== 路D 结束 ====
// ==== 路E ====
import type {ToolActivity,UsageStats} from './types';

export type AgentTeam={main:ModelRef;models:ModelRef[];askBeforeHelp:boolean;maxConcurrent?:number|null;preset?:string};
export type AgentPreset=Omit<AgentTeam,'preset'>&{id?:string;name:string};
export type TeamInput=TeamSetup|AgentTeam;
export type TeamChatExt=Omit<ChatExt,'team'>&{team?:TeamInput};
export type AgentReport={summary:string;changedFiles:string[];partialChanges?:boolean;tests:{command:string;ok:boolean;output:string}[]};
export type AgentUsage=Partial<UsageStats>&{cost?:number;currency?:string;costRounds?:number};
export type SubAgentEvent={callId:string;name:string;model:ModelRef;status:'running'|'done'|'error'|'stopped';phase?:'queued'|'approval'|'working';text?:string;tool?:ToolActivity;usage?:AgentUsage};
export type SubAgentRecord=SubAgentEvent&{startedAt?:number;finishedAt?:number;tools?:ToolActivity[];report?:AgentReport};

declare module './types' {
 interface StreamEvent {subagent?:SubAgentEvent}
 interface ToolActivity {subagent?:SubAgentRecord}
}
// ==== 路E 结束 ====

// ==== 路G ====
export type ObserveMethod='video'|'photo'|'confirm'|'probe'|'serial';
export type MethodObservation={methods:ObserveMethod[];notes?:string};
export type ObserveRecommendation={methods:ObserveMethod[];reason:string};
export type SavedObservation=MethodObservation|Observe|ObservationPlan;
export type ObserveConfig=ReportConfig&{observe?:SavedObservation;probe?:{tool:'stm32cubeprog'|'openocd'|'pyocd'|'jlink';elf?:string}};
export type ObserveProposal=Omit<DebugProposal,'config'|'observe'>&{config:ObserveConfig;observe?:SavedObservation};
export type ObserveAnswer=Pick<ProposalAnswer,'taskId'|'proposalId'|'accept'>&{config?:ObserveConfig;criteria?:ProposalCriterion[];observe?:MethodObservation};
export type ObserveRecord=Omit<ReportRecord,'plan'>&{plan?:Pick<ObserveProposal,'config'|'observe'>};
// ==== 路G 结束 ====
// ==== 路I ====
export type PhonePermission='ask'|'workspace'|'full';
export type PhoneSettingsStatus=Omit<PhoneLinkStatus,'relay'>&{relay?:PhoneStatus['relay']|null;allowFullPermission?:boolean};
type PhoneDebugSetup=Omit<AutoDebugSetup,'observe'>&{observe:Observe|MethodObservation};
export type PhoneIncomingTask=PhoneTaskEvent&{prompt?:string;attachments?:import('./types').Attachment[];taskKind?:ChatKind;permission?:PhonePermission;ext?:Omit<ChatExt,'autodebug'>&{autodebug?:PhoneDebugSetup}};
declare module './types' {
 interface Chat {phonePermission?:PhonePermission}
}
// ==== 路I 结束 ====
// ==== 路K ====
import type {TeamDispatch} from '../desktop/team/dispatch.mjs';
export type {TeamDispatch};
export type DispatchTeamInput=TeamInput&{dispatch?:TeamDispatch};
export type DispatchChatExt=Omit<TeamChatExt,'team'>&{team?:DispatchTeamInput};
export type DispatchTeam=AgentTeam&{dispatch:TeamDispatch};
export type DispatchPreset=AgentPreset&{dispatch:TeamDispatch};
// ==== 路K 结束 ====

// ==== 调试任务接续 ====
export interface AutoDebugSetup {
 continueFrom?:string;
 /** 工程后来可能被修改，来源对话也可能被删除。保留建任务时的配置和标题供界面回看。 */
 projectConfig?:ObserveConfig;
 continueFromTitle?:string;
}
