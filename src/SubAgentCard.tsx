import {useEffect,useId,useRef,useState} from 'react';
import {StatusLight} from './StatusLight';
import {ChevronDown,Square} from 'lucide-react';
import {extError,extInvoke,extListen} from './ext';
import type {ModelRef,SubAgentRecord} from './ext';
import type {StreamEvent,ToolActivity} from './types';
import './team.css';

export function agentDuration(start?:number,end?:number){
 if(start==null||end==null)return '—';
 const seconds=Math.max(0,Math.floor((end-start)/1000));
 return seconds<60?seconds+' 秒':Math.floor(seconds/60)+' 分 '+seconds%60+' 秒';
}
function recordOf(tool:ToolActivity,storedModel?:ModelRef):SubAgentRecord{
 const model=storedModel||tool.args.model as ModelRef|undefined;
 return tool.subagent||{callId:tool.callId,name:String(tool.args.name||tool.args.task||'子任务'),model:{provider:model?.provider||'',model:model?.model||String(tool.args.helper||'')},
  status:tool.status==='canceled'?'stopped':tool.status==='done'?'done':['error','denied'].includes(tool.status)?'error':'running',
  phase:tool.status==='waiting'?'approval':'working',startedAt:tool.startedAt,finishedAt:tool.finishedAt};
}

export function SubAgentCard({tool,streamId,storedModel,renderTools}:{tool:ToolActivity;streamId?:string;storedModel?:ModelRef;renderTools?:(tools:ToolActivity[])=>React.ReactNode}){
 const saved=recordOf(tool,storedModel),[update,setUpdate]=useState<Partial<SubAgentRecord>>();
 const latestTools=useRef(saved.tools);
 useEffect(()=>{latestTools.current=saved.tools;},[saved.tools]);
 useEffect(()=>{
  setUpdate(undefined);
  if(!streamId)return;
  return extListen<StreamEvent>('stream',e=>{
   const a=e.subagent;
   if(e.id!==streamId||!a||a.callId!==tool.callId)return;
   if(e.tool?.subagent){setUpdate(undefined);return;}
   // 正文增量不必反复传整张卡；工具边界和结束时的快照负责恢复历史。
   setUpdate(old=>{
    if(!a.tool)return {...old,...a};
    const tools=[...(old?.tools||latestTools.current||[])],i=tools.findIndex(step=>step.callId===a.tool!.callId);
    if(i<0)tools.push(a.tool);else tools[i]=a.tool;
    return {...old,...a,tools};
   });
  });
 },[streamId,tool.callId]);
 const record=saved.status==='running'&&update?{...saved,...update}:saved;
 const [open,setOpen]=useState(false),[now,setNow]=useState(Date.now),[stopping,setStopping]=useState(false),[error,setError]=useState(''),details=useId();
 const status=tool.status==='canceled'?'stopped':record.status;
 const running=status==='running',live=running&&!!streamId;
 useEffect(()=>{if(!live)return;const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[live]);
 async function stop(){
  if(!live||stopping)return;
  setStopping(true);setError('');
  try{const r=await extInvoke<{stopped:boolean}>('team.stopAgent',{id:streamId,callId:record.callId});if(!r.stopped)setError('这个子任务已经结束。');}
  catch(e){setError(extError(e));}finally{setStopping(false);}
 }
 const state=running?(record.phase==='queued'?'排队中':record.phase==='approval'?'等待确认':live?'进行中':'已中断'):status==='done'?'已完成':status==='stopped'?'已停止':'执行失败';
 const usage=record.usage,cost=usage?.cost,steps=record.tools||[],report=record.report;
 const currentTool=steps.slice().reverse().find(t=>t.status==='running'||t.status==='waiting');
 const action=String(currentTool?.args.purpose||currentTool?.args.command||currentTool?.args.path||currentTool?.name||record.text?.trim().split('\n').at(-1)||'正在执行子任务');
 const partialCost=(usage?.costRounds??0)<(usage?.cacheDetails?.rounds??0);
 const currency=usage?.currency==='USD'?'US$':usage?.currency==='CNY'?'¥':usage?.currency?usage.currency+' ':'';
 const charge=typeof cost==='number'?(partialCost?'已返回花费 ':'花费 ')+currency+Number(cost.toFixed(6))+(currency?'':'（接入计价）'):live?'花费待统计':'花费未返回';
 return <section className={'subagent-card '+(running&&!live?'stopped':status)} aria-label={'子任务 '+record.name}>
  <div className="subagent-head"><button className="subagent-toggle" type="button" onClick={()=>setOpen(!open)} aria-expanded={open} aria-controls={details}>
   <StatusLight color={live?'blue':status==='done'?'green':status==='error'?'red':'gray'}/><strong title={record.name}>{record.name}</strong>
   <span className="subagent-model-time"><samp title={record.model.model}>{record.model.model}</samp><span> · {live?state:agentDuration(record.startedAt||tool.startedAt,record.finishedAt||tool.finishedAt)}</span></span><ChevronDown size={13} className={open?'rotated':''}/>
  </button>{live&&<button type="button" className="subagent-stop" aria-label={'停止 '+record.name} disabled={stopping} onClick={()=>void stop()}><Square size={12}/>{stopping?'正在停止':'停止'}</button>}</div>
  {live&&<div className="subagent-action">› {record.phase==='queued'?'等待并行名额':record.phase==='approval'?'等待分派确认':action}</div>}
  {error&&<p role="status">{error}</p>}
  {open&&<div id={details} className="subagent-detail">
  <div className="subagent-meta"><span>{state}</span><span>用时 {agentDuration(record.startedAt||tool.startedAt,live?now:record.finishedAt||tool.finishedAt)}</span>
   <span>{charge}</span>{usage?.totalTokens!=null&&<span>{usage.totalTokens.toLocaleString('zh-CN')} tokens</span>}</div>
   {typeof tool.args.task==='string'&&<p><b>子任务要求</b> {tool.args.task}</p>}
   {record.text&&record.text!==report?.summary&&<pre>{record.text}</pre>}
   {steps.length>0&&(renderTools?renderTools(steps):<ul>{steps.map(step=><li key={step.callId}>{step.name} {step.preview}</li>)}</ul>)}
   {(report?.summary||tool.preview)&&<p><b>结果</b> {report?.summary||tool.preview}</p>}
   {!!report?.changedFiles.length&&<p><b>改动文件</b> {report.changedFiles.join('、')}</p>}
   {report?.partialChanges&&<p>文件列表仅包含本次检测到的改动。</p>}
   {!!report?.tests.length&&<div><b>验证记录</b>{report.tests.map((t,i)=><details key={i}><summary>{t.ok?'通过':'失败'} · {t.command}</summary><pre>{t.output}</pre></details>)}</div>}
  </div>}
 </section>;
}
