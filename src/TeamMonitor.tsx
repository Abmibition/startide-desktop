import {DebugSelect} from './DebugSelect';
import {useEffect,useState} from 'react';
import {PanelRight,Settings2,X} from 'lucide-react';
import {StatusLight} from './StatusLight';
import {cleanTeam,teamLocked} from './chatKind';
import {dispatchMode} from '../desktop/team/dispatch.mjs';
import type {DispatchTeam,ModelRef,TeamDispatch,TeamSetup} from './ext';
import type {Chat,Message,ToolActivity} from './types';

const dispatchNames:Record<TeamDispatch,string>={auto:'自主分派',prefer:'优先分派',manual:'手动分派'};
export function teamSteps(messages:Message[]){
 return messages.flatMap(m=>(m.tools||[]).filter(t=>t.subagent||t.name==='agent_run'||t.name==='ask_helper'));
}
function stepStatus(t:ToolActivity){
 return t.subagent?.status||(t.status==='waiting'?'running':t.status);
}
export function teamRun(chat:Chat,live=false){
 const lastTurn=chat.messages.map(m=>m.role==='user'&&!m.steer).lastIndexOf(true);
 const messages=chat.messages.slice(Math.max(0,lastTurn)),steps=teamSteps(messages);
 const completed=steps.filter(t=>stepStatus(t)==='done').length;
 const parallel=live?steps.filter(t=>stepStatus(t)==='running'&&t.subagent?.phase!=='queued'&&t.subagent?.phase!=='approval'&&t.status!=='waiting').length:0;
 const pending=messages.some(m=>m.tools?.some(t=>t.status==='waiting'||t.subagent?.phase==='approval'&&stepStatus(t)==='running'));
 const last=messages.at(-1);
 const status=live?(pending&&!parallel?'WAIT':'RUN'):last?.role==='assistant'&&!last.error&&!last.interrupted?'DONE':'WAIT';
 const phase=status==='DONE'?'已完成':status==='WAIT'?(live?'等待确认':last?.error?'等待处理':last?.interrupted?'已暂停':'待开始'):!steps.length?'规划':parallel?'执行中':'验收';
 return {status,phase,completed,total:steps.length,parallel,start:messages[0]?.createdAt,end:chat.updatedAt,steps};
}
export function teamMessagePhase(message:Message,live:boolean){
 const steps=teamSteps([message]);
 if(!steps.length)return '规划';
 return live&&steps.some(s=>stepStatus(s)==='running')?'分派':'验收';
}
const modelKey=(ref:ModelRef)=>JSON.stringify([ref.provider,ref.model]);
export function TeamStatus({chat,live,panelOpen,onToggle}:{chat:Chat;live:boolean;panelOpen:boolean;onToggle:()=>void}){
 const run=teamRun(chat,live),[now,setNow]=useState(Date.now);
 useEffect(()=>{if(!live)return;setNow(Date.now());const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[live,chat.id]);
 const s=run.start?Math.max(0,Math.floor(((live?now:run.end)-run.start)/1000)):0;
 const elapsed=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
 const dispatch=dispatchMode((chat.ext?.team as Partial<DispatchTeam>)?.dispatch);
 return <div className="team-run-bar" aria-label="协作任务状态">
  <strong title={run.phase}><StatusLight color={run.status==='DONE'?'green':run.status==='WAIT'?'amber':'blue'}/>{run.status}</strong>
  <span>TASKS <b>{run.completed}/{run.total}</b></span><span>PAR <b>{run.parallel}</b></span><span>T <b>{elapsed}</b></span>
  <button type="button" aria-label={panelOpen?'收起协作面板':'打开协作面板'} aria-expanded={panelOpen} onClick={onToggle} title={dispatchNames[dispatch]}>{dispatchNames[dispatch]}<PanelRight size={14}/></button>
 </div>;
}
export function TeamMonitor({chat,live,onEdit,onSave,onClose,resize}:{chat:Chat;live:boolean;onEdit:()=>void;onSave:(team:TeamSetup)=>void;onClose:()=>void;resize?:React.ReactNode}){
 const team=cleanTeam(chat.ext?.team);if(!team)return null;
 const run=teamRun(chat,live),locked=teamLocked(chat);
 const active=new Map<string,number>(),tokens=new Map<string,number>();
 function addUsage(key:string,value?:number){if(typeof value==='number')tokens.set(key,(tokens.get(key)||0)+value);}
 const mainKey=modelKey(team.main);
 for(const m of chat.messages)if(m.role==='assistant')addUsage(mainKey,m.usage?.totalTokens);
 for(const t of teamSteps(chat.messages))if(t.subagent)addUsage(modelKey(t.subagent.model),t.subagent.usage?.totalTokens);
 if(live)for(const t of run.steps)if(t.subagent&&stepStatus(t)==='running'&&t.subagent.phase==='working'){
  const key=modelKey(t.subagent.model);active.set(key,(active.get(key)||0)+1);
 }
 const usageModels=new Map([team.main,...team.models].map(m=>[modelKey(m),m]));
 const save=(change:Partial<DispatchTeam>)=>onSave({...team,...change});
 return <aside className="team-monitor" aria-label="协作面板">{resize}<header><strong>协作面板</strong><button type="button" aria-label="收起协作面板" onClick={onClose}><X size={16}/></button></header>
  <div className="team-monitor-body"><section><h3>MAIN<button type="button" title="协作配置" aria-label="编辑协作配置" onClick={onEdit}><Settings2 size={14}/></button></h3>
   <p className="monitor-main"><b>{team.main.model}</b><small>{run.phase}</small></p></section>
   <section><h3>MODELS · {team.models.length}</h3>{team.models.length?team.models.map((m,i)=><p className="monitor-model" key={modelKey(m)+i}>
    <StatusLight color={active.has(modelKey(m))?'blue':'gray'}/><b title={m.model}>{m.model}</b><small>{active.has(modelKey(m))?active.get(modelKey(m))+' 跑':'空闲'}</small>
   </p>):<p className="monitor-muted">仅使用主模型</p>}</section>
   <section><h3>DISPATCH</h3><div className="monitor-segments" role="group" aria-label="任务分派">{(Object.keys(dispatchNames) as TeamDispatch[]).map(mode=><button type="button" key={mode} aria-pressed={team.dispatch===mode} title={dispatchNames[mode]} onClick={()=>save({dispatch:mode})}>{dispatchNames[mode].slice(0,2)}</button>)}</div>
    <div className="monitor-pref" title={locked?'第一条消息发出后，并行上限已锁定':undefined}><label htmlFor="team-monitor-limit">并行上限</label><DebugSelect id="team-monitor-limit" label="并行上限" disabled={locked} value={String(team.maxConcurrent??'')} onChange={id=>save({maxConcurrent:id?Number(id):null})}
     options={[{id:'',title:'不限'},...Array.from(new Set([1,2,3,5,...(team.maxConcurrent?[team.maxConcurrent]:[])])).sort((a,b)=>a-b).map(n=>({id:String(n),title:String(n)}))]}/></div>
    <label className="monitor-pref" title={locked?'第一条消息发出后，分派前确认已锁定':undefined}>分派前确认<input disabled={locked} type="checkbox" checked={team.askBeforeHelp} onChange={e=>save({askBeforeHelp:e.target.checked})}/></label>
   </section><section><h3>USAGE</h3><dl>{Array.from(usageModels,([key,ref])=><div key={key}><dt title={ref.model}>{ref.model}</dt><dd>{tokens.has(key)?tokens.get(key)!.toLocaleString()+' tok':'—'}</dd></div>)}</dl></section>
  </div></aside>;
}
