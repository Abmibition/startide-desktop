import {useContext,useEffect,useMemo,useRef,useState} from 'react';
import {ChevronDown,ChevronUp,ImageOff,Terminal} from 'lucide-react';
import type {Chat} from './types';
import type {ObserveRecord,ReportCriterion,ReportRound} from './ext';
import {reportCriteria} from './autodebugRules';
import {StatusLight} from './StatusLight';
import {PhoneRequests,waitingPhoneAction} from './PhoneToolCard';
import {isReportImage,readReportPhoto,reportPhotoData} from './exportMd';

export type LampTone='pass'|'busy'|'fail'|'idle';
const lampColor={pass:'green',busy:'amber',fail:'red',idle:'gray'} as const;
export function InstrumentLed({tone}:{tone:LampTone}){
 return <StatusLight color={lampColor[tone]}/>;
}

type RecordedStep={ok:boolean;pending?:boolean;output?:string;summary?:string};
export function stepTone(step?:RecordedStep):LampTone{
 // 后端用 ok:false 同时表示失败和未执行；未烧录的占位记录不能点亮故障灯。
 if(!step||step.pending||step.summary==='本轮未编译')return 'idle';
 return step.ok?'pass':'fail';
}
export function criterionTone(value:ReportCriterion['status']):LampTone{
 return value==='untested'?'idle':value;
}
export function verifyTone(round:ReportRound,rows:ReportCriterion[]):LampTone{
 const checks=round.criteria??[],evidence=rows.filter(row=>row.round===round.n);
 if(checks.includes(false)||evidence.some(row=>row.status==='fail'))return 'fail';
 if(checks.length&&checks.every(value=>value===true)||evidence.length&&evidence.every(row=>row.status==='pass'))return 'pass';
 return 'idle';
}
export function elapsedClock(ms:number){
 const seconds=Math.max(0,Math.floor(ms/1000));
 return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
}

export type DebugState={code:'WAIT'|'PASS'|'RUNNING'|'FAIL';tone:LampTone;detail:string};
export function debugState(chat:Chat,running:boolean,paused:boolean,waiting:string|undefined,state?:string):DebugState{
 if(running){
  if(waiting||paused)return {code:'WAIT',tone:'busy',detail:waiting||'已暂停'};
  return {code:'RUNNING',tone:'busy',detail:'运行中'};
 }
 const rows=reportCriteria(chat),message=chat.messages.at(-1),round=chat.debugRecord?.rounds.at(-1);
 if(message?.error||['error','failed','fail'].includes(state||'')||stepTone(round?.build)==='fail'||stepTone(round?.flash)==='fail'||rows.some(r=>r.status==='fail'))
  return {code:'FAIL',tone:'fail',detail:message?.error||'本次调试未通过'};
 if(message?.interrupted||['cancelled','stopped'].includes(state||''))return {code:'WAIT',tone:'idle',detail:'已停止'};
 if(rows.length&&rows.every(row=>row.status==='pass'))return {code:'PASS',tone:'pass',detail:'成功标准已全部通过'};
 return {code:'WAIT',tone:'idle',detail:state==='done'?'本次运行已结束，等待验证成功标准':'等待开始或继续调试'};
}

type Channel='CONSOLE'|'BUILD'|'FLASH'|'SERIAL'|'TOOL';
type LogEntry={channel:Channel;at?:number;round?:number;text:string;tone:LampTone;command?:boolean};
const channels:Channel[]=['CONSOLE','BUILD','FLASH','SERIAL','TOOL'];
function consoleLines(record:ObserveRecord|undefined,messages:Chat['messages']){
 const entries:LogEntry[]=[];
 function add(channel:Channel,text:string,tone:LampTone,at?:number,round?:number,command?:unknown){
  for(const line of text.trimEnd().split(/\r?\n/))if(line.trim())entries.push({channel,at,round,text:line,tone,command:line.trim()===command});
 }
 const serialTone=(line:string):LampTone=>/error|fail|fault|超时|失败|异常/i.test(line)?'fail':/\b(?:ok|pass|success)\b|通过|成功/i.test(line)?'pass':'idle';
 for(const message of messages)for(const tool of message.tools??[]){
  if(!tool.preview||['notes_update','criteria_update','project_propose'].includes(tool.name))continue;
  const channel=tool.server!=='__hw__'?'TOOL':tool.name==='build'?'BUILD':tool.name==='flash'?'FLASH':tool.name.startsWith('serial_')?'SERIAL':'TOOL';
  add(channel,tool.preview,tool.status==='error'?'fail':'idle',tool.finishedAt??tool.startedAt??message.createdAt,undefined,tool.args.command??tool.args.script);
 }
 const rows=record?.criteria??[],rounds=record?.rounds??[];
 const samplesByText=new Map<string,number[]>();
 for(const sample of record?.serialLog??[]){
  if(sample.at===undefined)continue;
  const times=samplesByText.get(sample.text)??[];
  times.push(sample.at);samplesByText.set(sample.text,times);
 }
 for(const [index,round] of rounds.entries()){
  for(const [channel,result] of [['BUILD',round.build],['FLASH',round.flash]] as const){
   const step:RecordedStep|undefined=result,tone=stepTone(step);
   if(step&&tone!=='idle')add(channel,step.output?.trim()||step.summary|| (step.ok?'成功':'失败'),tone,round.at,round.n,record?.plan?.config[channel==='BUILD'?'build':'flash']);
  }
  if(round.verdict)add('CONSOLE',round.verdict,verifyTone(round,rows),round.at,round.n);
  // 实时采样有独立时间戳；历史导入可能只保留了轮次里的串口摘录。
  const nextRoundAt=rounds[index+1]?.at??Infinity;
  for(const line of (round.serial??'').split(/\r?\n/)){
   if(line&&!samplesByText.get(line)?.some(at=>at>=round.at&&at<nextRoundAt))add('SERIAL',line,serialTone(line),round.at,round.n);
  }
 }
 for(const sample of record?.serialLog??[])add('SERIAL',(sample.port?sample.port+' · ':'')+sample.text,serialTone(sample.text),sample.at);
 return entries.sort((a,b)=>(a.at??0)-(b.at??0));
}
const eventTime=(at?:number)=>Number.isFinite(at)?new Date(at!).toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'}):'--:--:--';

export function DebugConsole({chat,running,streamId}:{chat:Chat;running:boolean;streamId?:string}){
 const record:ObserveRecord|undefined=chat.debugRecord;
 const reconnecting=waitingPhoneAction(chat,streamId,useContext(PhoneRequests))==='重连';
 const lines=useMemo(()=>{
  const lines=consoleLines(record,chat.messages);
  if(reconnecting&&lines.at(-1)?.text!=='等待手机重连')lines.push({channel:'TOOL',text:'等待手机重连',tone:'busy'});
  return lines;
 },[record,chat.messages,reconnecting]);
 const stoppedAt=useRef(running?undefined:Date.now());
 useEffect(()=>{stoppedAt.current=running?undefined:Date.now();},[running]);
 // 判定保留在完整记录里。收起时只预览工具输出，结束后到达的新日志仍可见。
 const latest=lines.filter(line=>line.channel!=='CONSOLE').at(-1);
 const preview=latest&&(running||(latest.at??0)>(stoppedAt.current??Infinity))?latest:undefined;
 const mono=preview&&(preview.command||/^(?:[A-Z][\w.]*\s*[:=]\s*)?0x[\da-f]+$/i.test(preview.text.trim()));
 const available=channels.filter(channel=>channel==='CONSOLE'||lines.some(line=>line.channel===channel));
 const [open,setOpen]=useState(false),[choice,setChoice]=useState<Channel>('CONSOLE');
 const active=available.includes(choice)?choice:'CONSOLE',output=useRef<HTMLDivElement>(null),follow=useRef(true);
 useEffect(()=>{if(open&&follow.current&&output.current)output.current.scrollTop=output.current.scrollHeight;},[lines,open,active]);
 return <section className="debug-console" aria-label="调试控制台">
  <header><button type="button" className="debug-console-toggle" aria-label={open?'折叠控制台':'展开控制台'} aria-expanded={open} onClick={()=>setOpen(!open)}>
   <Terminal size={15}/><span>控制台</span>{!open&&<span className={'debug-console-preview'+(mono?' command':'')}>{preview?.text||(running?'等待首条调试记录':'· '+lines.length+' 条记录')}</span>}{open?<ChevronDown size={14}/>:<ChevronUp size={14}/>}</button>
   {open&&<div className="debug-console-tabs" aria-label="日志类型">{available.map(channel=><button key={channel} type="button" aria-pressed={active===channel} onClick={()=>{setChoice(channel);follow.current=true;}}>{channel}</button>)}</div>}
  </header>
  {open&&<div className="debug-console-output" aria-label={active+' 日志'} ref={output} onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<16;}}>
   {lines.length?lines.filter(line=>active==='CONSOLE'||line.channel===active).map((line,i)=><div className={'debug-log '+line.tone} key={i}><time>{eventTime(line.at)}</time><span>{line.round!==undefined?'R'+String(line.round).padStart(2,'0'):'—'}</span>{active==='CONSOLE'&&<b>{line.channel}</b>}<samp>{line.text}</samp></div>):<p className="hw-note">等待首条调试记录。</p>}
  </div>}
 </section>;
}

type EvidenceProps={chat:Chat;savePhotos?:(id:string,photos:Record<string,string>)=>void;onOpenPhoto?:(src:string,label:string)=>void};
export function DebugPhoto({chat,photo,label,savePhotos,onOpenPhoto}:EvidenceProps&{photo:string;label:string}){
 const cached=reportPhotoData(chat,photo),[src,setSrc]=useState(cached),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0);
 const taskId=chat.ext?.autodebug?.taskId;
 useEffect(()=>{
  let active=true;
  setFailed(false);
  if(cached&&(!attempt||isReportImage(photo)))setSrc(cached);
  else {
   setSrc(undefined);
   void readReportPhoto(chat,photo).then(data=>{if(active)setSrc(data);},()=>{if(active)setFailed(true);});
  }
  return ()=>{active=false;};
 },[chat.workspaceId,taskId,photo,cached,attempt]);
 if(failed)return <span className="debug-photo-error" role="status"><ImageOff size={17}/>照片无法加载<button type="button" onClick={()=>setAttempt(n=>n+1)}>重试</button></span>;
 if(!src)return <span className="debug-photo-loading" role="status">正在加载照片…</span>;
 return <button type="button" className="debug-photo-open" aria-label={'放大'+label} onClick={()=>onOpenPhoto?.(src,label)}>
  <img key={attempt} loading="lazy" alt={label} src={src} onError={()=>setFailed(true)} onLoad={()=>{if(taskId&&cached!==src)savePhotos?.(taskId,{[photo]:src});}}/>
 </button>;
}
export function DebugEvidence({chat,savePhotos,onOpenPhoto}:EvidenceProps){
 const record:ObserveRecord|undefined=chat.debugRecord;
 const withPhotos=(record?.rounds||[]).filter(round=>round.photos?.some(isPhotoRef)),rows=reportCriteria(chat);
 if(!withPhotos.length)return null;
 return <div className="debug-evidence-list">{withPhotos.map(round=>{
  const checks=rows.flatMap((row,i)=>{
   const status=row.round===round.n?row.status:typeof round.criteria?.[i]==='boolean'?(round.criteria[i]?'pass':'fail'):undefined;
   return status?[{id:row.id,index:i+1,text:row.text,status}]:[];
  });
  return <figure className="debug-evidence" key={round.n}>
   <div className="debug-evidence-images">{round.photos.filter(isPhotoRef).map((ref,i)=><DebugPhoto key={ref} photo={ref} chat={chat} label={'第 '+round.n+' 轮手机照片 '+(i+1)} savePhotos={savePhotos} onOpenPhoto={onOpenPhoto}/>)}</div>
   <figcaption><header><span><samp>SRC phone</samp> · 拍照</span> <samp>R{String(round.n).padStart(2,'0')}</samp></header>
    {checks.map(row=><div key={row.id} className={'debug-check '+row.status}><samp>C{row.index}</samp> <span>{row.text}</span> <b aria-label={row.status==='pass'?'通过':row.status==='fail'?'未通过':'待验证'}>{row.status==='pass'?'✓':row.status==='fail'?'×':'·'}</b></div>)}
    {(round.verdict||round.observation)&&<p>{round.verdict||round.observation}</p>}{!checks.length&&!round.verdict&&!round.observation&&<p>等待判定</p>}
   </figcaption>
  </figure>;
 })}</div>;
}
function isPhotoRef(ref:string){return /^data:image\//i.test(ref)||/\.(?:png|jpe?g|webp|gif|avif|bmp)$/i.test(ref);}
