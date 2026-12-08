import {useEffect,useRef,useState} from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {Cable,Camera,Check,ChevronRight,ClipboardList,Cpu,Flag,LoaderCircle,Pencil,Plus,Trash2,UserCheck,Video,X} from 'lucide-react';
import type {Chat} from './types';
import type {ListenPort,MethodObservation,ObserveAnswer,ObserveProposal,ObserveRecord,ReportCriterion,ReportRound,SavedObservation} from './ext';
import {extError} from './ext';
import {methodObservation,observationConfig,observationLabel,observationLabels,observeMethods,planSummary,reportCriteria,serialHighlights,statusText,taskObservation} from './autodebugRules';
import {answerProposal,useHwTask} from './useHwTask';
import {criterionTone,DebugPhoto,InstrumentLed,stepTone,verifyTone} from './DebugTelemetry';
import type {ObserveConfig} from './ext';
import './report.css';

const methodIcons={video:Video,photo:Camera,confirm:UserCheck,probe:Cpu,serial:Cable};
export function ObservationButtons({value,onChange}:{value:MethodObservation;onChange:(next:MethodObservation)=>void}){
 return <div className="observe-methods" role="group" aria-label="观察方式">{observeMethods.map(method=>{
  const selected=value.methods.includes(method),Icon=methodIcons[method];
  return <button key={method} type="button" aria-pressed={selected} onClick={()=>onChange({...value,methods:observeMethods.filter(m=>m===method?!selected:value.methods.includes(m))})}>
   <Icon size={14} aria-hidden="true"/>{observationLabels[method]}</button>;
 })}</div>;
}
function ListenEditor({value,onChange,label='监听串口'}:{value:ListenPort[];onChange:(items:ListenPort[])=>void;label?:string}){
 function edit(i:number,patch:Partial<ListenPort>){onChange(value.map((v,j)=>j===i?{...v,...patch}:v));}
 return <fieldset className="report-group"><legend>{label}</legend>
  {value.map((p,i)=><div className="report-listen" key={i}>
   <label>端口<input value={p.port} placeholder="COM6" onChange={e=>edit(i,{port:e.target.value})}/></label>
   <label>波特率<input type="number" min="1" value={p.baud||''} onChange={e=>edit(i,{baud:Number(e.target.value)})}/></label>
   <label>监听用途<input value={p.purpose} onChange={e=>edit(i,{purpose:e.target.value})}/></label>
   <button type="button" className="icon-button" aria-label={'删除监听串口 '+(i+1)} onClick={()=>onChange(value.filter((_,j)=>j!==i))}><Trash2 size={14}/></button>
  </div>)}
  <button type="button" className="team-link" onClick={()=>onChange([...value,{port:'',baud:115200,purpose:''}])}><Plus size={13}/>添加只读串口</button>
 </fieldset>;
}

export function ProposalCard({proposal,mode,fallbackObserve,onAnswer=answerProposal}:{proposal:ObserveProposal;mode:'semi'|'full';fallbackObserve?:MethodObservation;onAnswer?:(answer:ObserveAnswer)=>Promise<void>}){
 const original:SavedObservation=proposal.observe??proposal.config.observe??fallbackObserve??(proposal.config.serial?'serial':{methods:['confirm']});
 const legacy=typeof original==='object'&&'photo' in original?original:undefined;
 const [config,setConfig]=useState(()=>({...proposal.config,listen:proposal.config.listen??legacy?.listen??[]}));
 const [observe,setObserve]=useState(()=>{
  const plan=methodObservation(original);
  // 旧卡片明确指定了手动或自动拍照，恢复时仍按当时模式处理。新卡片由用户自由组合。
  if(legacy?.photo===(mode==='full'?'ask':'auto'))plan.methods=plan.methods.filter(m=>m!=='photo');
  return plan;
 });
 const serial=observe.methods.includes('serial');
 const [criteria,setCriteria]=useState(()=>{
  const seen=new Set<string>();
  return proposal.criteria.map(c=>{
   const original=c.id?.trim(),id=original&&!seen.has(original)?original:crypto.randomUUID();
   seen.add(id);return {...c,id,how:c.how??''};
  });
 });
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const sending=useRef(false);
 function changeListen(listen:ListenPort[]){setConfig(previous=>({...previous,listen}));}
 function validationMessage(){
  const validBaud=(baud:number)=>Number.isInteger(baud)&&baud>0&&baud<=4000000;
  if(serial&&config.serial&&!validBaud(config.serial.baud))return '主串口波特率请填 1 到 4000000 之间的整数。';
  for(const [i,p] of (serial?config.listen:[]).entries()){
   if(!p.port.trim())return '请填写第 '+(i+1)+' 个监听串口的端口。';
   if(!validBaud(p.baud))return '第 '+(i+1)+' 个监听串口的波特率请填 1 到 4000000 之间的整数。';
  }
  for(const [i,c] of criteria.entries()){
   if(!c.text.trim())return '请填写第 '+(i+1)+' 条成功标准。';
   if(!c.how.trim())return '请填写第 '+(i+1)+' 条成功标准的验证方法。';
  }
  return '';
 }
 const problem=validationMessage();
 async function reply(accept:boolean){
  if(sending.current||(accept&&problem))return;
  sending.current=true;setBusy(true);setError('');
  try{
   const answer:ObserveAnswer={taskId:proposal.taskId,proposalId:proposal.proposalId,accept};
   if(accept){
    const {serial:_port,listen:_listen,...edited}=config;
    const project=serial?config:{...proposal.config,...edited};
    Object.assign(answer,{config:observationConfig(project,observe),criteria,observe});
   }
   await onAnswer(answer);
  }catch(e){setError(extError(e));}finally{sending.current=false;setBusy(false);}
 }
 return <section className="report-proposal" aria-label="调试方案确认">
  <header><ClipboardList size={17}/><h3>确认调试方案</h3><span>等待你确认</span></header>
  {/* fieldset 在 flex 里不能可靠地滚动，内容会溢出卡片盖住下面的消息，所以外面包一层 div 负责滚动。 */}
  <div className="report-proposal-scroll"><fieldset disabled={busy} className="report-proposal-fields">
   <fieldset className="report-group"><legend>工程配置</legend><div className="report-commands">
    <label>编译命令<input value={config.build} onChange={e=>setConfig({...config,build:e.target.value})}/></label>
    <label>烧录命令<input value={config.flash} onChange={e=>setConfig({...config,flash:e.target.value})}/></label>
   </div></fieldset>
   <fieldset className="report-group"><legend>成功标准</legend>
    {criteria.map((c,i)=><div key={c.id} className="report-criterion-edit"><label>标准 {i+1}<input required value={c.text} onChange={e=>setCriteria(criteria.map((v,j)=>j===i?{...v,text:e.target.value}:v))}/></label>
     <label>验证方法（必填）<input required value={c.how} onChange={e=>setCriteria(criteria.map((v,j)=>j===i?{...v,how:e.target.value}:v))}/></label>
     <button type="button" className="icon-button" aria-label={'删除标准 '+(i+1)} onClick={()=>setCriteria(criteria.filter((_,j)=>i!==j))}><Trash2 size={14}/></button></div>)}
    <button type="button" className="team-link" onClick={()=>setCriteria([...criteria,{id:crypto.randomUUID(),text:'',how:''}])}><Plus size={13}/>添加成功标准</button>
   </fieldset>
   <fieldset className="report-group"><legend>观察方式</legend>
    <ObservationButtons value={observe} onChange={setObserve}/>
    {serial&&<><div className="report-commands">
     <label>主串口<input value={config.serial?.port||''} placeholder="自动选择" onChange={e=>setConfig({...config,serial:{baud:config.serial?.baud??115200,port:e.target.value||undefined}})}/></label>
     <label>主串口波特率<input type="number" min="1" value={config.serial?config.serial.baud||'':115200} onChange={e=>setConfig({...config,serial:{...config.serial,baud:Number(e.target.value)}})}/></label>
    </div><ListenEditor value={config.listen} onChange={changeListen}/></>}
    <label>观察说明<textarea rows={2} value={observe.notes||''} onChange={e=>setObserve({...observe,notes:e.target.value})}/></label>
   </fieldset>
  </fieldset></div>
  {(problem||error)&&<p role="alert" className="hw-note warn">{problem||error}</p>}
  <footer><button type="button" disabled={busy} onClick={()=>void reply(false)}>请 AI 调整</button><button type="button" className="primary" disabled={busy||!!problem} onClick={()=>void reply(true)}>{busy?<LoaderCircle size={14} className="spin"/>:<Check size={14}/>}确认</button></footer>
 </section>;
}

function CriterionRow({row}:{row:ReportCriterion}){
 const [open,setOpen]=useState(false);
 return <li className="debug-criterion">
  <button type="button" aria-expanded={open} aria-label={row.text+' · '+statusText[row.status]} onClick={()=>setOpen(!open)}>
   <InstrumentLed tone={criterionTone(row.status)}/><span>{row.text}</span><samp>{row.round!==undefined?'R'+row.round:'—'}</samp><ChevronRight size={12}/>
  </button>
  {open&&<dl className="debug-criterion-detail"><dt>验证方法</dt><dd>{row.how||'未记录'}</dd><dt>证据</dt><dd>{row.evidence||'尚无证据'}</dd><dt>判定</dt><dd>{statusText[row.status]}</dd></dl>}
 </li>;
}
export function CriteriaTable({rows}:{rows:ReportCriterion[]}){
 const passed=rows.filter(r=>r.status==='pass').length;
 return <section><h4 aria-label={passed+' 条已满足，共 '+rows.length+' 条'}>CRITERIA · {passed}/{rows.length}</h4>
  {rows.length?<ul className="debug-criteria">{rows.map(row=><CriterionRow key={row.id} row={row}/>)}</ul>
   :<p className="hw-note">确认方案后，这里会逐条记录验证结果。</p>}
 </section>;
}

function RoundRow({round:r,chat,rows,onOpenPhoto}:{round:ReportRound;chat:Chat;rows:ReportCriterion[];onOpenPhoto?:(src:string,label:string)=>void}){
 const [open,setOpen]=useState(false);
 const build=stepTone(r.build),flash=stepTone(r.flash),verify=verifyTone(r,rows);
 const stageText={pass:'通过',fail:'失败',busy:'进行中',idle:'未验证'};
 const stages=[{name:'build',tone:build},{name:'flash',tone:flash},{name:'verify',tone:verify}];
 return <li className="debug-round"><details onToggle={e=>setOpen(e.currentTarget.open)}><summary aria-label={'第 '+r.n+' 轮 · '+(r.verdict||'待判断')}>
  <span className="debug-sequence">{stages.map(stage=><span key={stage.name} title={stage.name+' · '+stageText[stage.tone]}><InstrumentLed tone={stage.tone}/>{stage.name}</span>)}<b>R{r.n}</b></span>
  <small>{r.verdict||'待判断'}</small></summary>
  <div className="report-round-body"><b>第 {r.n} 轮</b> · <time>{new Date(r.at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}</time>
   {r.milestone&&<p><Flag size={12}/> {r.milestone}</p>}
   <dl><dt>改动文件</dt><dd>{r.changes?.length?r.changes.join('、'):'无记录'}</dd>
    <dt>编译</dt><dd>{r.build?.summary||stageText[build]}</dd><dt>烧录</dt><dd>{r.flash?.summary||stageText[flash]}</dd></dl>
   {r.serial&&<><b>串口关键行</b><pre>{serialHighlights(r.serial)}</pre></>}
   {open&&r.photos?.map((ref,i)=><figure key={ref}>{/^data:image\/|\.(?:png|jpe?g|gif|webp|avif|bmp)$/i.test(ref)?<DebugPhoto photo={ref} chat={chat} label={'第 '+r.n+' 轮照片 '+(i+1)} onOpenPhoto={onOpenPhoto}/>:<figcaption>媒体文件 · {ref}</figcaption>}</figure>)}
   {r.observation&&<p>{r.observation}</p>}
  </div></details></li>;
}
function probeDetails(config:ObserveConfig|undefined,observe:MethodObservation):[string,string][]{
 const chip=config?.board||config?.kind.match(/STM32[\w-]+|ESP32[\w-]*|(?:STC|AT89|MSP430|RP2040)[\w-]+|8051|C51/i)?.[0];
 const rows:[string,string][]=[['MCU',chip||'尚未确认']];
 const link=config?.probe?.tool||config?.flash.match(/ST[- ]?LINK|J[- ]?LINK|DAPLink|SWD|JTAG|openocd|pyocd/i)?.[0];
 rows.push(['LINK',link||'尚未确认']);
 // 接口和接线并没有独立字段，只摘录确认方案中明确写出的接口信息。
 for(const note of [config?.kind,config?.observe&&methodObservation(config.observe).notes,observe.notes].filter((v):v is string=>!!v)){
  for(const part of note.split(/[，。；;\n]/)){
   const bus=part.match(/\b(I[²2]C|SPI|CAN|UART|USB)(?:\d+)?\b/i)?.[0].toUpperCase();
   if(bus&&!rows.some(([label])=>label===bus)&&!/(?:不用|未用|不接|无须)/.test(part))rows.push([bus,part.trim()]);
  }
 }
 if(observe.methods.includes('serial')&&config?.serial)rows.push(['SERIAL',[config.serial.port,config.serial.baud+' baud'].filter(Boolean).join(' · ')]);
 rows.push(['OBSERVE',observationLabel(observe)]);
 return rows;
}
type PanelTask=Omit<ReturnType<typeof useHwTask>,'savePhotos'>&Partial<Pick<ReturnType<typeof useHwTask>,'savePhotos'>>;
export function DebugReport({chat,task,onClose,resize,onOpenPhoto}:{chat:Chat;task:PanelTask;onClose:()=>void;resize?:React.ReactNode;onOpenPhoto?:(src:string,label:string)=>void}){
 const setup=chat.ext!.autodebug!,record:ObserveRecord={...chat.debugRecord,rounds:task.rounds},rows=reportCriteria(chat,record);
 const observe=taskObservation(chat,record),config=record.plan?.config??setup.projectConfig;
 const [editing,setEditing]=useState(false),[draft,setDraft]=useState(''),[saving,setSaving]=useState(false),[error,setError]=useState('');
 async function save(){setSaving(true);try{await task.saveNotes(draft);setEditing(false);setError('');}catch(e){setError(extError(e));}finally{setSaving(false);}}
 return <aside className="hw-panel report-panel" aria-label="调试记录">{resize}
  <header><ClipboardList size={16}/><b>调试报告</b><button type="button" className="icon-button" aria-label="收起调试记录" onClick={onClose}><X size={16}/></button></header>
  <div className="hw-panel-scroll">
   {setup.goal&&<p className="debug-report-goal">{setup.goal}</p>}
   <CriteriaTable rows={rows}/>
   <section><h4>PROBE</h4><dl className="debug-probe">{probeDetails(config,observe).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{/^[\x20-\x7e]+$/.test(value)?<samp>{value}</samp>:value}</dd></div>)}</dl>
    {observe.notes&&<p className="hw-note">{observe.notes}</p>}
    {record.plan&&<details className="report-plan"><summary>已确认的工程与观察方案</summary><dl>{planSummary(record.plan).map(([label,value],i)=><div key={i}><dt>{label}</dt><dd>{(label==='编译'||label==='烧录')&&value?<code>{value}</code>:value||'未填写'}</dd></div>)}</dl></details>}
   </section>
   <section><h4>TIMELINE <span>· {task.rounds.length}</span></h4>
    {task.error&&<p className="hw-note">{task.error}</p>}
    {task.rounds.length?<ol className="hw-rounds">{[...task.rounds].reverse().map(r=><RoundRow key={r.n} round={r} chat={chat} rows={rows} onOpenPhoto={onOpenPhoto}/>)}</ol>:<p className="hw-note">还没有轮次记录。</p>}
    {observe.methods.includes('serial')&&!!task.serial.length&&<details className="hw-serial"><summary>串口实时输出（最近 {task.serial.length} 行）</summary><pre>{task.serial.join('\n')}</pre></details>}
   </section>
   <section><h4 className="report-notes-title">调试笔记{!editing&&chat.workspaceId&&task.notes!==undefined&&<button type="button" className="team-link" onClick={()=>{setDraft(task.notes||'');setEditing(true);}}><Pencil size={12}/>修改</button>}</h4>
    {(error||task.notesError)&&<p role="alert" className="hw-note">{error||task.notesError}</p>}
    {editing?<><textarea aria-label="编辑调试笔记" className="hw-notes-edit" value={draft} onChange={e=>setDraft(e.target.value)} rows={14}/><div className="hw-notes-actions"><button type="button" onClick={()=>setEditing(false)}>取消</button><button type="button" className="primary" disabled={saving} onClick={()=>void save()}>保存笔记</button></div></>:task.notes?<div className="markdown hw-notes"><Markdown remarkPlugins={[remarkGfm]}>{task.notes}</Markdown></div>:<p className="hw-note">{chat.workspaceId&&task.notes===undefined&&!task.notesError?'正在读取笔记…':'还没有笔记。'}</p>}
   </section>
  </div>
 </aside>;
}
