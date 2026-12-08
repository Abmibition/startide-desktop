import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Chat} from './types';
import type {HwEvent,MethodObservation,ObserveAnswer,ObserveProposal,ObserveRecord,ReportCriterion,ReportHwEvent,ReportRound,SerialSample} from './ext';
import {extError,extInvoke,extListen,reportInvoke} from './ext';
import {SERIAL_HISTORY_LIMIT,methodObservation,restoreTaskObservation,withObservation} from './autodebugRules';

export function mergeRounds(before:ReportRound[],incoming:ReportRound[]){
 const byNumber=new Map(before.map(round=>[round.n,round]));
 for(const round of incoming)if(Number.isInteger(round.n))byNumber.set(round.n,round);
 return [...byNumber.values()].sort((a,b)=>a.n-b.n);
}
export function serialSamples(ev:HwEvent):SerialSample[]{
 const lines=typeof ev.line==='string'?[ev.line]:Array.isArray(ev.lines)?ev.lines:[];
 const port=typeof ev.port==='string'?ev.port:undefined;
 // 旧宿主只发原文时，按本机接收时刻排列实时日志，保留带时间戳的设备采样。
 const receivedAt=typeof ev.at==='number'?ev.at:Date.now();
 return lines.flatMap(line=>{
  if(typeof line==='string')return [{text:line,port,at:receivedAt}];
  if(!line||typeof line.text!=='string')return [];
  return [{text:line.text,port:typeof line.port==='string'?line.port:port,at:typeof line.at==='number'?line.at:receivedAt}];
 });
}
export const serialEventLines=(ev:HwEvent)=>serialSamples(ev).map(line=>line.text);

// 等确认的调用只在本次运行有效，切换对话时保留，导入报告时不能恢复成可执行的按钮。
type PendingProposal={proposal:ObserveProposal;answered?:(answer:ObserveAnswer)=>void};
const pending=new Map<string,PendingProposal>(),listeners=new Set<()=>void>();
const subscribe=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn);};};
function notify(){for(const fn of listeners)fn();}
export function receiveProposal(proposal:ObserveProposal,answered?:PendingProposal['answered']){
 if(pending.get(proposal.taskId)?.proposal.proposalId===proposal.proposalId)return;
 pending.set(proposal.taskId,{proposal,answered});notify();
}
export function clearProposal(taskId:string,id?:string){
 if((!id||pending.get(taskId)?.proposal.proposalId===id)&&pending.delete(taskId))notify();
}
export function useProposal(taskId:string){
 return useSyncExternalStore(subscribe,()=>pending.get(taskId)?.proposal,()=>undefined);
}
export async function answerProposal(answer:ObserveAnswer){
 const request=pending.get(answer.taskId);
 if(request?.proposal.proposalId!==answer.proposalId)throw new Error('这份方案已更新，请查看当前方案。');
 const result=await reportInvoke<{ok?:boolean;detail?:string}|undefined>('hw.answerProposal',answer);
 if(result?.ok===false)throw new Error(result.detail||'方案已失效，请让 AI 重新提交。');
 if(pending.get(answer.taskId)===request)request.answered?.(answer);
 clearProposal(answer.taskId,answer.proposalId);
}

export function useHwTask(taskId:string|undefined,setChats:Dispatch<SetStateAction<Chat[]>>,record?:ObserveRecord){
 const [error,setError]=useState(''),[notesError,setNotesError]=useState('');
 const revisions=useRef(new Map<string,number>());
 const active=useRef(taskId);
 active.current=taskId;
 function bump(key:string){const version=(revisions.current.get(key)||0)+1;revisions.current.set(key,version);return version;}
 function update(id:string,fn:(r:ObserveRecord)=>ObserveRecord,observe?:MethodObservation){
  setChats(chats=>chats.map(chat=>chat.ext?.autodebug?.taskId===id?{...chat,debugRecord:fn(chat.debugRecord||{rounds:[]}),
   ...(observe&&{ext:{...chat.ext,autodebug:withObservation(chat.ext.autodebug,observe)}})}:chat));
 }
 const load=useRef<(id:string,kind:'round'|'notes')=>void>(()=>{});
 useEffect(()=>{
  let alive=true;
  async function refresh(id:string,kind:'round'|'notes'){
   const key=id+':'+kind,rev=bump(key),criteriaRev=revisions.current.get(id+':criteria');
   const valid=()=>alive&&revisions.current.get(key)===rev;
   try{
    if(kind==='round'){
     const {rounds,criteria}=await reportInvoke<{rounds:ReportRound[];criteria?:ReportCriterion[]}>('hw.timeline',{taskId:id});
     if(valid()){
      // criteria 事件可能先于旧快照返回，回写轮次时不能倒退已经更新的标准。
      const current=Array.isArray(criteria)&&criteria.length>0&&revisions.current.get(id+':criteria')===criteriaRev;
      update(id,r=>({...r,rounds:mergeRounds(r.rounds,rounds),...(current?{criteria}:{})}));
      if(active.current===id)setError('');
     }
    }else{
     const {text}=await extInvoke<{text:string}>('hw.notes',{taskId:id});
     if(valid()){update(id,r=>({...r,notes:text}));if(active.current===id)setNotesError('');}
    }
   }catch(e){if(valid()&&id===active.current)(kind==='round'?setError:setNotesError)(extError(e));}
  }
  load.current=refresh;
  const off=extListen<ReportHwEvent|({kind:'proposal'}&ObserveProposal)>('hw',ev=>{
   const id=ev.taskId;if(!id)return;
   switch(ev.kind){
    case 'proposal':{
     const key=id+':criteria',rev=revisions.current.get(key);
     receiveProposal(ev,answer=>{
      if(!answer.accept||!alive)return;
      // 首轮开始前就显示确认过的标准，较新的证据以模型的更新为准。
      const current=revisions.current.get(key)===rev,criteria=answer.criteria??ev.criteria;
      if(current)bump(key);
      const config:ObserveProposal['config']=answer.config??ev.config,selected=answer.observe??ev.observe??config.observe;
      const observe=selected&&methodObservation(selected),plan={config:{...config,observe,criteria:criteria.map(c=>c.text)},observe};
      update(id,r=>({...r,plan,...(current?{criteria:criteria.map(c=>r.criteria?.find(old=>old.id===c.id&&old.text===c.text&&old.how===c.how)??{...c,status:'untested'})}:{})}),observe);
      void refresh(id,'round');
     });break;
    }
    case 'criteria':bump(id+':criteria');update(id,r=>({...r,criteria:ev.criteria}));break;
    case 'round':{
     const round=ev.round;if(round)update(id,r=>({...r,rounds:mergeRounds(r.rounds,[round])}));
     void refresh(id,'round');break;
    }
    case 'notes':void refresh(id,'notes');break;
    case 'state':if(typeof ev.state==='string'){
     const state=ev.state;update(id,r=>({...r,state}));
     if(['done','stopped','error','cancelled'].includes(state))clearProposal(id);
    }break;
    case 'serial':{
     const lines=serialSamples(ev);
     if(lines.length)update(id,r=>{
      const before=r.serialLog??[],start=Math.max(0,before.length+lines.length-SERIAL_HISTORY_LIMIT);
      return {...r,serialLog:before.slice(start).concat(lines.slice(-SERIAL_HISTORY_LIMIT))};
     });break;
    }
   }
  });
  return ()=>{alive=false;off();};
 },[setChats]);
 useEffect(()=>{
  setError('');setNotesError('');
  if(!taskId)return;
  setChats(chats=>{
   const chat=chats.find(c=>c.ext?.autodebug?.taskId===taskId),setup=chat?.ext?.autodebug;
   const recovered=setup&&restoreTaskObservation(setup);
   return recovered?chats.map(c=>c===chat?{...c,ext:{...c.ext,autodebug:recovered}}:c):chats;
  });
  load.current(taskId,'round');load.current(taskId,'notes');
 },[taskId,setChats]);
 async function saveNotes(text:string){
  if(!taskId)throw new Error('请在本机调试任务中编辑笔记。');
  await extInvoke('hw.saveNotes',{taskId,text});bump(taskId+':notes');
  update(taskId,r=>({...r,notes:text}));if(active.current===taskId)setNotesError('');
 }
 function savePhotos(id:string,photos:Record<string,string>){update(id,r=>({...r,photoData:{...r.photoData,...photos}}));}
 return {rounds:record?.rounds||[],state:record?.state,notes:record?.notes,error,notesError,serial:(record?.serialLog||[]).slice(-60).map(s=>(s.port?s.port+' · ':'')+s.text),saveNotes,savePhotos};
}
