// 自动调试（设计第三章 3.1、3.1.1、3.1.2、3.2、3.3、3.7）：新建面板、环境检查、任务页顶部状态条、右侧时间线/成功标准/调试笔记。
// 后端 hw.* 由 B 路实现；还没接入时这里提示「功能还在开发」，能手填的照样能填，半自动照样能开跑。
import {useContext,useEffect,useMemo,useRef,useState} from 'react';
import {Camera,CheckCircle2,ChevronDown,ChevronRight,CircleDashed,Cpu,ExternalLink,LoaderCircle,Paperclip,Pause,Play,Plus,RefreshCw,ShieldAlert,Square,Trash2,TriangleAlert,Wrench,X,XCircle} from 'lucide-react';
import type {Attachment,Chat,Provider} from './types';
import type {AutoDebugSetup,BlockerFix,MethodObservation,ModelRef,ObserveConfig,ObserveRecommendation,ObserveRecord,PhoneStatus,ReportEnvironment,ReportEnvItem,ReportPort,ReportPorts,SavedObservation,TeamSetup} from './ext';
import {extError,extInvoke,extListen,isMissing,reportInvoke} from './ext';
import type {Workspace} from './WorkspaceControls';
import {ExtDialog,TeamSetupEditor,emptyTeam,validTeam} from './TeamPanel';
import {capsOf} from './models';
import {DebugSelect} from './DebugSelect';
import {ModelPicker} from './ModelPicker';
import {clearProposal,useProposal} from './useHwTask';
import {ObservationButtons,ProposalCard} from './DebugReport';
import {PhoneRequests,waitingPhoneAction} from './PhoneToolCard';
import {debugState,elapsedClock,InstrumentLed,stepTone} from './DebugTelemetry';
import type {LampTone} from './DebugTelemetry';
import {UnreadableFileError} from './attachments';
import {referenceAttachment} from './references';
import {pageText,prepareAttachment} from './bigdoc';
export {DebugReport as AutoDebugPanel} from './DebugReport';
import {desktop,openExternal} from './desktop';
import {debugFirstPrompt,envState,fullAutoBlock,fullAutoReady,methodObservation,movingHint,observationConfig,observationLabel,observeNeedsVision,projectKey,projectInput,recommendedObservation,reportCriteria,serialKind,setupObservation,taskObservation,validRecommendation,withObservation,withoutHumanStep} from './autodebugRules';

export interface AutoDebugStart {setup:AutoDebugSetup;team?:TeamSetup;single?:ModelRef;workspaceId:string;chatId:string;firstMessage:{content:string;attachments:Attachment[]}}

export function DebugOrigin({chat,chats,onOpen}:{chat:Chat;chats:Chat[];onOpen:(c:Chat)=>void}){
 const setup=chat.ext?.autodebug;
 if(!setup?.continueFrom)return null;
 if(chat.debugRecord?.state==='continuationIgnored')return <div className="hw-bar" role="status">未能接续所选任务，本次按新任务开始。</div>;
 const source=chats.find(c=>c.id!==chat.id&&c.workspaceId===chat.workspaceId&&c.ext?.autodebug?.taskId===setup.continueFrom);
 return <div className="hw-bar" aria-label="任务来源"><span>接续自：{source?<button type="button" className="team-link" onClick={()=>onOpen(source)}>{source.title}</button>:setup.continueFromTitle||'原对话已移除'}</span></div>;
}

/** 成功标准：可增删改的列表 */
function CriteriaList({items,onChange}:{items:string[];onChange:(items:string[])=>void}){
 return <div className="hw-criteria-edit">{items.map((item,i)=><div key={i} className="hw-criteria-row"><span>{i+1}</span><input aria-label={'成功标准 '+(i+1)} value={item} placeholder="例如「屏幕第二行每秒刷新一次湿度」" onChange={e=>onChange(items.map((x,j)=>j===i?e.target.value:x))}/><button type="button" className="icon-button" aria-label={'删除成功标准 '+(i+1)} onClick={()=>onChange(items.filter((_,j)=>j!==i))}><Trash2 size={14}/></button></div>)}
  <button type="button" className="team-link" onClick={()=>onChange([...items,''])}><Plus size={13}/>加一条</button></div>;
}

type Detect={workspaceId?:string;loading:boolean;found:boolean;config:ObserveConfig;notes:string[];error?:string};
const blankConfig=():ObserveConfig=>({kind:'',build:'',flash:''});
const waiting:Detect={loading:true,found:false,config:blankConfig(),notes:[]};

type DialogProps={chats?:Chat[];previous?:AutoDebugSetup;initialTeam?:TeamSetup;verifiedProjects:{workspaceId?:string;key?:string}[];providers:Provider[];workspaces:Workspace[];workspaceId:string;current:ModelRef;onClose:()=>void;onStart:(start:AutoDebugStart,onStarted:()=>void,onBlocked:(message:string)=>void)=>void;onChooseWorkspace:()=>void};
type DebugChat=Chat&{ext:{autodebug:AutoDebugSetup}};

function goalExcerpt(goal:string){
 const chars=Array.from(goal.trim().replace(/\s+/g,' '));
 return chars.length>60?chars.slice(0,60).join('')+'…':chars.join('');
}
function historicalProject(chat:DebugChat,current:ObserveConfig):ObserveConfig|undefined{
 const setup=chat.ext.autodebug,record:ObserveRecord|undefined=chat.debugRecord;
 const legacy=(setup as AutoDebugSetup&{config?:ObserveConfig}).config;
 const saved=record?.plan?.config??setup.projectConfig??legacy;
 if(saved&&[saved.kind,saved.build,saved.flash].every(field=>typeof field==='string'))return saved;
 // 较早的会话只留下项目指纹。还原其中有记录的字段，其余沿用工作区当前设置。
 if(!setup.projectKey)return;
 try{
  const fields=JSON.parse(setup.projectKey);
  if(!Array.isArray(fields)||fields.length<6||!fields.slice(0,5).every(s=>typeof s==='string')||typeof fields[5]!=='number')return;
  const [kind,build,flash,board,port,baud,...extra]=fields;
  const config:ObserveConfig={...current,kind,build,flash,board,serial:baud?{port:port||undefined,baud}:undefined,listen:undefined,probe:undefined};
  for(const item of extra){
   if(Array.isArray(item))config.listen=item;
   else if(item?.tool)config.probe=item;
   else if(Array.isArray(item?.methods))config.observe=item;
  }
  return config;
 }catch{return undefined;}
}

export function AutoDebugDialog(props:DialogProps){
 const {workspaces,workspaceId,chats=[],onChooseWorkspace}=props;
 const [workspace,setWorkspace]=useState(workspaceId),[selected,setSelected]=useState<string>();
 const ws=workspaces.find(w=>w.id===workspace)?.id||workspaces.find(w=>w.id===workspaceId)?.id||workspaces[0]?.id||'';
 const [detection,setDetection]=useState<Detect>(waiting);
 useEffect(()=>{
  if(!ws)return;
  let alive=true;
  extInvoke<{config:ObserveConfig;found:boolean;notes:string[]}>('hw.detectProject',{workspaceId:ws}).then(r=>{
   if(alive)setDetection({workspaceId:ws,loading:false,found:r.found,config:{...blankConfig(),...r.config},notes:r.notes||[]});
  }).catch(e=>{if(alive)setDetection({workspaceId:ws,loading:false,found:false,config:blankConfig(),notes:[],error:isMissing(e)?'自动识别项目还在开发，可以先手动填写配置，或选「从需求开始」':extError(e)});});
  return ()=>{alive=false;};
 },[ws]);
 const history=useMemo(()=>chats.filter((c):c is DebugChat=>!!ws&&c.workspaceId===ws&&!!c.ext?.autodebug?.taskId).sort((a,b)=>b.updatedAt-a.updatedAt),[chats,ws]);
 const source=history.find(c=>c.id===selected);
 const controls=<>
  <h3>工作区</h3>
  {workspaces.length?<DebugSelect searchable label="工作区" value={ws} options={workspaces.map(w=>({id:w.id,title:w.name,path:w.path}))} onChange={id=>{if(id!==ws){setWorkspace(id);setSelected('');setDetection(waiting);}}}/>:<p className="ext-intro">先选一个工作区（项目所在的文件夹；还没有项目时选一个空文件夹，AI 会在里面建工程）。<button type="button" className="team-link" onClick={onChooseWorkspace}>选择文件夹</button></p>}
  <h3>从以前的任务继续</h3>
  <DebugSelect searchable label="从以前的任务继续" value={source?.id||''} onChange={setSelected} options={[{id:'',title:'不继续，新建'},...history.map(c=>{
   const rows=reportCriteria(c),round=c.debugRecord?.rounds.at(-1)?.n||0;
   const date=new Date(c.updatedAt),goal=c.ext.autodebug.goal.trim();
   const result=rows.length?rows.filter(r=>r.status==='pass').length+'/'+rows.length+' 通过':'待验证';
   return {id:c.id,title:c.title,meta:(date.getMonth()+1)+'/'+date.getDate()+' · R'+round+' · '+result,summary:goal===c.title.trim()?'':goalExcerpt(goal)};
  })]}/>
 </>;
 // 切换来源时重建草稿，前一份草稿的异步读件、配置编辑和全自动确认都属于那份草稿。
 return <AutoDebugForm key={JSON.stringify([ws,source?.id])} {...props} workspaceId={ws} controls={controls} source={source}
  previous={source?.ext.autodebug??(selected===undefined?props.previous:undefined)} initialTeam={source?source.ext.team:props.initialTeam}
  current={source?.provider?{provider:source.provider,model:source.model}:props.current}
  detect={detection.workspaceId===ws?detection:waiting} useWorkspaceCriteria={selected===undefined}/>;
}

function AutoDebugForm({providers,workspaces,workspaceId:ws,current,previous,initialTeam,verifiedProjects,onClose,onStart,source,detect,controls,useWorkspaceCriteria}:DialogProps&{source?:DebugChat;detect:Detect;controls:React.ReactNode;useWorkspaceCriteria:boolean}){
 const [environment,setEnvironment]=useState<{config:ObserveConfig;observe:MethodObservation}>();
 const step=environment?'env':'setup';
 const [origin]=useState(source);
 const [goal,setGoal]=useState(previous?.goal||''),[editedCriteria,setCriteria]=useState<string[]>();
 const preset=useMemo(()=>origin&&historicalProject(origin,detect.config),[origin,detect.config]);
 const initialCriteria=useMemo(()=>{
  const items=origin?reportCriteria(origin).map(c=>c.text):previous?.criteria?.length?previous.criteria:useWorkspaceCriteria?detect.config.criteria:undefined;
  return items?.length?items:[''];
 },[origin,previous,detect.config,useWorkspaceCriteria]);
 const criteria=editedCriteria??initialCriteria;
 const [editedConfig,setEditedConfig]=useState<Partial<ObserveConfig>>({}),[idea,setFromIdea]=useState<boolean>(),[expanded,setShowConfig]=useState<boolean>();
 const fromIdea=idea??(!preset&&(!!origin?.ext.autodebug.fromIdea||!detect.loading&&!detect.found&&!detect.error)),showConfig=expanded??!!(preset||detect.found||detect.error);
 const editCriteria=!fromIdea||!!origin;
 const [ports,setPorts]=useState<ReportPort[]>([]),[phone,setPhone]=useState<PhoneStatus>();
 const [portDraft,setPortDraft]=useState<ObserveConfig['serial']>();
 const [chosen,setObserve]=useState<MethodObservation|'recommended'|null>(null);
 const [response,setResponse]=useState<{input:object;recommendation:ObserveRecommendation}>();
 const [chatId]=useState(()=>crypto.randomUUID()),[files,setFiles]=useState<Attachment[]>([]),[fileNote,setFileNote]=useState(''),[reading,setReading]=useState('');
 const picker=useRef<HTMLInputElement>(null),reader=useRef<AbortController|null>(null),cached=useRef(new Set<string>()),started=useRef(false);
 const [modelMode,setModelMode]=useState<'single'|'team'>(initialTeam?'team':'single'),[single,setSingle]=useState<ModelRef>(current),[team,setTeam]=useState<TeamSetup>(()=>initialTeam||{...emptyTeam(),main:current}),[teamTools,setTeamTools]=useState<boolean|null>(null);
 const [hours,setHours]=useState(previous?.hoursLimit??8),[unlimited,setUnlimited]=useState(previous?.hoursLimit===null);
 const [selectedMode,setMode]=useState<'semi'|'full'>(),[fullAsk,setFullAsk]=useState<'mode'|'next'>();
 const [moving,setMoving]=useState(false),[fixed,setFixed]=useState(!!previous?.fixedDevice),[checkDevice,setCheckDevice]=useState(false);
 const deviceInput=useRef<HTMLInputElement>(null);
 useEffect(()=>{if(checkDevice&&step==='setup')deviceInput.current?.focus();},[checkDevice,step]);
 const [saveError,setSaveError]=useState(''),[saving,setSaving]=useState(false);
 const config=useMemo(()=>{
  const detected=detect.config,key=projectKey(detected);
  const verified=origin?detected.verified===true&&(!preset||projectKey(preset)===key):detected.verified??verifiedProjects.some(v=>v.workspaceId===ws&&v.key===key);
  return {...(preset??detected),moving:detected.moving||preset?.moving,verified,...editedConfig};
 },[editedConfig,detect.config,preset,origin,ws,verifiedProjects]);
 const setConfig=(patch:Partial<ObserveConfig>)=>{setMode('semi');setEditedConfig(before=>({...before,...patch,verified:false}));};
 const portSettings=portDraft??config.serial;
 const editPort=(value:NonNullable<ObserveConfig['serial']>)=>{setPortDraft(value);setConfig({});};
 useEffect(()=>{
  let alive=true;
  const refresh=()=>extInvoke<PhoneStatus>('phone.status').then(r=>{if(alive)setPhone(r);}).catch(()=>{});
  void refresh();const off=extListen('phone',()=>void refresh());
  return ()=>{alive=false;off();};
 },[]);
 useEffect(()=>()=>{reader.current?.abort();if(!started.current)for(const docId of cached.current)void extInvoke('doc.remove',{chatId,docId}).catch(()=>{});},[chatId]);
 const knownMoving=movingHint(config,[...detect.notes,goal,...criteria]),hasMoving=moving||knownMoving;
 const effectiveGoal=goal.trim()||(files.length?'验证附件中的需求（'+files.map(f=>f.name).join('、')+'）':'');
 const input=useMemo(()=>({workspaceId:ws,goal:effectiveGoal,config:projectInput(config,editCriteria?criteria.map(s=>s.trim()).filter(Boolean):[])}),[ws,effectiveGoal,config,editCriteria,criteria]);
 useEffect(()=>{
  if(!ws||detect.workspaceId!==ws||step!=='setup')return;
  let alive=true;
  // 先显示本地建议；快速编辑目标或切换工程时，迟到的结果不能覆盖新建议。
  const timer=setTimeout(()=>{void extInvoke('hw.recommendObserve',input).then(r=>{
   if(alive&&validRecommendation(r))setResponse({input,recommendation:r});
  }).catch(()=>{});},180);
  return ()=>{alive=false;clearTimeout(timer);};
 },[input,detect.workspaceId,ws,step]);
 const recommended=response?.input===input?response.recommendation:recommendedObservation(input.goal,input.config,detect.notes);
 const saved=origin?taskObservation(origin):previous?setupObservation(previous):config.observe&&methodObservation(config.observe);
 const suggested=methodObservation(recommended);
 const observe=chosen==='recommended'?{...saved,...suggested}:chosen??saved??suggested;
 const serial=observe.methods.includes('serial'),visual=observe.methods.some(m=>m==='photo'||m==='video');
 useEffect(()=>{
  setPorts([]);
  if(!serial||!ws||detect.workspaceId!==ws||step!=='setup')return;
  let alive=true;reportInvoke<ReportPorts>('hw.serialPorts').then(r=>{if(alive)setPorts(r.ports||[]);}).catch(()=>{});
  return ()=>{alive=false;};
 },[serial,ws,detect.workspaceId,step]);
 const baseConfig=fromIdea?{...blankConfig(),probe:config.probe,...(origin&&{criteria:input.config.criteria})}:input.config;
 // 取消串口只停用观察，保留项目原有端口。未提交的端口编辑仅在重新勾选后生效。
 const confirmedConfig=observationConfig(serial?{...baseConfig,serial:portSettings,listen:config.listen}:baseConfig,observe);
 const main=modelMode==='team'?team.main:single;
 const mainProvider=providers.find(p=>p.id===main.provider);
 const block=fullAutoBlock({fromIdea,config});
 const mode=selectedMode??(previous?.mode==='full'&&fullAutoReady({block,moving:hasMoving,fixed})?'full':'semi');
 const helpers=(team as TeamSetup&{models?:ModelRef[]}).models??(team.vision?[team.vision]:[]);
 const hasHelper=modelMode==='team'&&helpers.some(ref=>capsOf(providers.find(p=>p.id===ref.provider),ref.model).vision);
 const needVision=observeNeedsVision(observe,capsOf(mainProvider,main.model).vision,hasHelper);
 const displayNotes=detect.notes.filter(n=>serial||!serialHint(n));
 const modelOk=modelMode==='team'?validTeam(team,providers)&&teamTools===true:!!mainProvider?.models.includes(single.model)&&mainProvider.modelSettings?.[single.model]?.tools!==false;
 const configOk=fromIdea||!!config.build.trim();
 const validSetup=!reading&&!detect.loading&&(unlimited||Number.isFinite(hours)&&hours>0)&&!!ws&&!!effectiveGoal&&modelOk&&configOk;
 const ready=validSetup&&(mode==='semi'||fullAutoReady({block,moving:hasMoving,fixed}));
 function pickMode(next:'semi'|'full'){if(next==='full'){if(block||hasMoving&&!fixed)return;setFullAsk('mode');}else setMode('semi');}
 async function addFiles(list:File[]){
  if(!list.length||reader.current)return;
  const control=new AbortController();reader.current=control;setFileNote('');
  const messages:string[]=[];
  try{
   for(const file of list){
    setReading(file.name);let attachment:Attachment|undefined;
    try{
     const result=await prepareAttachment(file,{chatId,signal:control.signal,context:capsOf(mainProvider,main.model).context,tools:mainProvider?.modelSettings?.[main.model]?.tools});
     attachment=result.attachment;
     if(attachment.doc?.docId)cached.current.add(attachment.doc.docId);
     control.signal.throwIfAborted();
     if(attachment.doc?.mode==='inline'&&attachment.doc.pages>1){
      // 整本发送也需要页界，模型才能把标准指回 PDF、幻灯片或工作表。
      const pages:string[]=[];
      for(let n=1;n<=attachment.doc.pages;n++){control.signal.throwIfAborted();pages.push('第 '+n+' 页\n'+await pageText(chatId,attachment,n));}
      attachment={...attachment,text:pages.join('\n\n')};
     }
     control.signal.throwIfAborted();const readyFile=attachment;
     setFiles(before=>[...before,readyFile]);if(result.note)messages.push(file.name+' · '+result.note);
    }catch(e){
     if(attachment?.doc?.docId)removeDoc(attachment.doc.docId);if(control.signal.aborted)return;
     const path=e instanceof UnreadableFileError?desktop?.pathForFile?.(file):undefined;
     if(path){
      const ref=referenceAttachment(path,false,file.size,workspaces.find(w=>w.id===ws)?.path);
      setFiles(before=>[...before,ref]);messages.push(file.name+' 已作为只读文件引用添加。');
     }else messages.push(file.name+' · '+extError(e));
    }
   }
   setFileNote(messages.join('；'));
  }finally{reader.current=null;if(!control.signal.aborted)setReading('');}
 }
 function removeDoc(docId:string){cached.current.delete(docId);void extInvoke('doc.remove',{chatId,docId}).catch(()=>{});}
 function removeFile(file:Attachment){setFiles(before=>before.filter(f=>f.id!==file.id));if(file.doc?.docId)removeDoc(file.doc.docId);}
 async function toEnv(fullConfirmed=false){
  setSaveError('');
  if(!ready||saving)return;
  if(mode==='full'&&selectedMode!=='full'&&!fullConfirmed){setFullAsk('next');return;}
  if(!fromIdea){setSaving(true);try{await extInvoke('hw.saveProject',{workspaceId:ws,config:confirmedConfig});}catch(e){setSaveError('项目配置未保存。'+extError(e));setSaving(false);return;}setSaving(false);}
  // 环境检查与开跑共用点击「下一步」时的快照，后到的推荐不应改写已保存的工程。
  setEnvironment({config:confirmedConfig,observe});
 }
 function start(onBlocked:(message:string)=>void){
  if(!environment||!validSetup||mode==='full'&&hasMoving&&!fixed){onBlocked('任务设置已变化，请返回上一步核对。');return;}
  const setup=withObservation({taskId:crypto.randomUUID(),goal:effectiveGoal,criteria:environment.config.criteria||[],mode,hoursLimit:unlimited?null:hours,fixedDevice:fixed,startedAt:Date.now(),
   ...(fromIdea?{fromIdea:true}:{projectKey:projectKey(environment.config),projectConfig:environment.config}),
   ...(origin?{continueFrom:origin.ext.autodebug.taskId,continueFromTitle:origin.title}:{})},environment.observe);
  // 首条消息进入会话后，文档才由历史记录持有。发送被拦下时仍可返回修改或取消。
  onStart({setup,workspaceId:ws,chatId,firstMessage:{content:debugFirstPrompt(setup,files.length>0),attachments:files},...(modelMode==='team'?{team}:{single})},()=>{started.current=true;},onBlocked);
 }
 function backToSetup(eligible=false){
  // 人工步骤也属于后端的确认指纹。保存后以新配置的检查结果决定能否继续全自动。
  if(eligible)setEditedConfig(before=>({...before,verified:true}));
  else if(!config.verified)pickMode('semi');
  setEnvironment(undefined);
 }
 if(environment)return <EnvCheck workspaceId={ws} config={environment.config} mode={mode} observe={environment.observe} fixed={fixed}
  onSemi={()=>pickMode('semi')} onRemoveStep={async index=>{
   const next=withoutHumanStep(environment.config,index);await extInvoke('hw.saveProject',{workspaceId:ws,config:next});setEnvironment({...environment,config:next});setEditedConfig(before=>({...before,humanSteps:next.humanSteps,verified:false}));return next;
  }} onFixDevice={()=>{setCheckDevice(true);backToSetup();}} onBack={backToSetup} onClose={onClose} onStart={start}/>;
 return <ExtDialog wide title="新建自动调试任务" icon={<Cpu size={18}/>} onClose={onClose}
  footer={<><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" disabled={!ready||saving} onClick={()=>void toEnv()}>{saving?<LoaderCircle size={14} className="spin"/>:null}下一步：环境检查</button></>}>
  <fieldset className="hw-setup-fields" disabled={saving}><section className="hw-section">
   {controls}
  </section>
  <section className="hw-section">
   <h3>目标</h3>
   <textarea aria-label="调试目标" rows={2} placeholder={fromIdea?'一句话需求，例如「用 STM32F103 读 DHT11 温湿度，显示在 0.96 寸 OLED 上，每秒刷新」':'例如「OLED 第一行显示温度，第二行显示湿度」'} value={goal} onChange={e=>setGoal(e.target.value)}/>
   <input ref={picker} type="file" multiple hidden aria-label="上传目标附件" accept=".pdf,.docx,.doc,.docm,.dotx,.xlsx,.xls,.xlsm,.pptx,.ppt,.pptm,.odt,.ods,.odp,.rtf,.txt,.md,.csv,.tsv,.log,text/*,image/*" onChange={e=>{const list=Array.from(e.target.files||[]);e.target.value='';void addFiles(list);}}/>
   <button type="button" className="team-link" disabled={!!reading} onClick={()=>picker.current?.click()}><Paperclip size={14}/>{reading?'正在读取 '+reading:'添加需求文件或图片'}</button>
   {files.length>0&&<ul className="report-files">{files.map(f=><li key={f.id}>{f.name}{f.doc?' · '+f.doc.pages+' 页':''}<button type="button" className="icon-button" aria-label={'移除 '+f.name} onClick={()=>removeFile(f)}><X size={13}/></button></li>)}</ul>}
   {fileNote&&<p role="status" className="hw-note">{fileNote}</p>}
   {editCriteria&&<><h3>怎么算成功</h3><p className="ext-intro">AI 每一轮都拿它对照；说法含糊时 AI 会提出改成能量的说法，你确认。</p><CriteriaList items={criteria} onChange={setCriteria}/></>}
  </section>
  <section className="hw-section">
   <h3>项目配置 {detect.loading&&<LoaderCircle size={14} className="spin"/>}</h3>
   {detect.error&&<p className="hw-note warn"><TriangleAlert size={13}/>{detect.error}</p>}
   {!detect.loading&&!detect.error&&<p className="ext-intro">{preset?'已填入上次任务的项目配置，请核对编译和烧录设置。':detect.found?`识别为「${config.kind||'未知类型'}」，请确认编译和烧录设置。`:'工作区里没找到能识别的工程。'}</p>}
   {displayNotes.length>0&&<ul className="hw-detect-notes">{displayNotes.map((n,i)=><li key={i}>{n}</li>)}</ul>}
   <label className="team-switch"><input type="checkbox" checked={fromIdea} onChange={e=>{setFromIdea(e.target.checked);if(e.target.checked)pickMode('semi');}}/><span><b>从需求开始（还没有工程）</b><small>只填目标；AI 先问清硬件、给出方案卡片（工具链、接线表、分步计划），你确认后再建工程</small></span></label>
   {!fromIdea&&<><button type="button" className="team-link" onClick={()=>setShowConfig(!showConfig)}>{showConfig?<ChevronDown size={13}/>:<ChevronRight size={13}/>}{showConfig?'收起配置':'查看 / 修改配置'}</button>
    {showConfig&&<div className="hw-config">
     <label><span>项目类型</span><input value={config.kind} onChange={e=>setConfig({kind:e.target.value})} placeholder="例如 Keil MDK（STM32）"/></label>
     <label><span>编译命令</span><input value={config.build} onChange={e=>setConfig({build:e.target.value})} placeholder="例如 pio run"/></label>
     <label><span>烧录命令</span><input value={config.flash} onChange={e=>setConfig({flash:e.target.value})} placeholder="例如 pio run -t upload"/></label>
     <label><span>板子 / 芯片</span><input value={config.board||''} onChange={e=>setConfig({board:e.target.value||undefined})} placeholder="可不填"/></label>
     <label><span>人工步骤</span><textarea rows={2} value={(config.humanSteps||[]).join('\n')} onChange={e=>setConfig({humanSteps:e.target.value.split('\n')})} placeholder="每次烧录都要人做的事，一行一条，例如「断电再上电」；有这类步骤只能半自动"/></label>
    </div>}</>}
  </section>
  <section className="hw-section">
   <h3>怎么看现象</h3>
   <div className="report-recommend"><b>AI 推荐 · {observationLabel(recommended)}</b><p>{recommended.reason}</p>
    {chosen!=='recommended'&&(chosen||saved)&&<button type="button" className="team-link" onClick={()=>setObserve('recommended')}>采用推荐</button>}</div>
   <ObservationButtons value={observe} onChange={setObserve}/>
   <label className="team-role">观察说明<textarea aria-label="观察说明" rows={2} value={observe.notes||''} onChange={e=>setObserve({...observe,notes:e.target.value})}/></label>
   {serial&&<div className="hw-config"><div className="hw-port-field"><label htmlFor="debug-serial-port">串口</label><div className="hw-inline"><DebugSelect id="debug-serial-port" label="串口" value={portSettings?.port||''} onChange={port=>editPort({baud:portSettings?.baud||115200,port:port||undefined})}
     options={[{id:'',title:'自动选择'},...[...ports,...(portSettings?.port&&!ports.some(p=>p.path===portSettings.port)?[{path:portSettings.port,label:portSettings.port}]:[])].map(p=>({id:p.path,title:portLabel(p)}))]}/><input aria-label="波特率" type="number" value={portSettings?.baud||115200} onChange={e=>editPort({port:portSettings?.port,baud:Number(e.target.value)||115200})}/></div></div>
    {!ports.some(p=>['usb-serial','probe-vcp'].includes(serialKind(p)))&&<small className="hw-note">请确认板子的串口已连接。</small>}</div>}
   {visual&&<p className="hw-note">{phone?.devices?.length?(phone.devices.some(d=>d.online)?'手机已配对 · 在线':'手机已配对 · 离线'):phone?'手机未配对':'手机状态待确认'}</p>}
   {needVision&&<p className="hw-note warn"><Camera size={13}/>当前模型无法看图。可在多模型协作中添加能看图的模型，或由你确认画面。</p>}
  </section>
  <section className="hw-section">
   <h3>模型搭配</h3>
   <div className="hw-seg" role="radiogroup" aria-label="模型搭配"><button type="button" role="radio" aria-checked={modelMode==='single'} className={modelMode==='single'?'on':''} onClick={()=>setModelMode('single')}>单个模型</button><button type="button" role="radio" aria-checked={modelMode==='team'} className={modelMode==='team'?'on':''} onClick={()=>setModelMode('team')}>多模型协作</button></div>
   {modelMode==='single'?<ModelPicker requireTools providers={providers} value={single} onChange={setSingle} label="模型"/>
    :<TeamSetupEditor value={team} onChange={setTeam} providers={providers} onProbe={setTeamTools}/>}
   <p className="ext-intro">开跑后搭配不能改（中途改会让整段缓存失效一次）。</p>
  </section>
  <section className="hw-section">
   <h3>总时长</h3>
   <div className="hw-inline"><input aria-label="总时长（小时）" type="number" min={0} step="any" disabled={unlimited} value={hours||''} onChange={e=>setHours(Number(e.target.value))}/><span>小时</span><label className="team-switch compact"><input type="checkbox" checked={unlimited} onChange={e=>setUnlimited(e.target.checked)}/><span><b>不限</b></span></label></div>
   <p className="ext-intro">不限轮数，什么时候停看有没有进展；到了总时长就暂停并通知手机。</p>
   {unlimited&&<p className="hw-note warn"><TriangleAlert size={13}/>设备会在无人时一直通电运行。</p>}
  </section>
  <section className="hw-section">
   <h3>执行方式</h3>
   <div className="hw-radios"><label className={mode==='semi'?'on':''}><input type="radio" name="mode" checked={mode==='semi'} onChange={()=>pickMode('semi')}/><span><b>半自动（默认）</b><small>普通命令和文件读写随对话权限执行，烧录、危险参数、提权和构建配置仍按规则确认</small></span></label>
    <label className={(mode==='full'?'on':'')+(block?' disabled':'')}><input type="radio" name="mode" disabled={!!block||hasMoving&&!fixed} checked={mode==='full'} onChange={()=>pickMode('full')}/><span><b>全自动执行</b><small>{block||(hasMoving&&!fixed?'请先勾选「设备已固定」':'')||'AI 自动编译、烧录，并按选定的方式观察。危险操作一律禁止，此设置仅对本任务有效。'}</small></span></label></div>
   <label className="team-switch"><input type="checkbox" checked={hasMoving} disabled={knownMoving} onChange={e=>{setMoving(e.target.checked);setFixed(false);pickMode('semi');}}/><span><b>项目里有电机、舵机、加热片等会动或发热的设备</b><small>建议用限流电源或带保护的电池</small></span></label>
   {(hasMoving||mode==='full'||checkDevice)&&<label className={'team-switch'+(mode==='full'&&!fixed?' need':'')}><input ref={deviceInput} type="checkbox" checked={fixed} onChange={e=>{setFixed(e.target.checked);if(!e.target.checked)pickMode('semi');}}/><span><b>设备已固定</b><small>小车架空、轮子离地等「固定住、不会跑」的状态；没勾时全自动不允许驱动电机</small></span></label>}
   {saveError&&<p className="hw-note warn">{saveError}</p>}
  </section></fieldset>
  {fullAsk&&<ExtDialog title="打开全自动执行？" icon={<ShieldAlert size={18}/>} onClose={()=>setFullAsk(undefined)} footer={<><button type="button" onClick={()=>{setMode('semi');setFullAsk(undefined);}}>先用半自动</button><button type="button" className="primary" onClick={()=>{setMode('full');setFullAsk(undefined);if(fullAsk==='next')void toEnv(true);}}>我明白，打开全自动</button></>}>
   <ul className="hw-full-list"><li>AI 会自己编译、烧录、复位，按选定的方式观察。改工作区里的文件、运行命令不再逐条问你。</li><li>缺驱动等要管理员权限的事只在开跑前的环境检查里做（会弹一次 Windows 权限确认，要你亲手点）；循环中途遇到就暂停并通知手机。</li><li>会锁死芯片的操作（读保护、选项字节、eFuse、熔丝位等）<b>直接禁止</b>，真需要时暂停等你。</li>{visual&&<li>自动拍摄需要在线手机，请先固定手机并开启架设模式。</li>}<li>只对这个任务有效，任务结束自动关掉，不会变成默认设置。你随时可以暂停、补一句话或停止。</li></ul>
  </ExtDialog>}
 </ExtDialog>;
}

const portSymbols={'usb-serial':'🔌','probe-vcp':'◈','bluetooth':'ᛒ','other':'◇'};
export const portLabel=(p:ReportPort)=>portSymbols[serialKind(p)]+' '+p.label;
const serialHint=(s:string)=>/串口|波特率|\bCOM\d+\b|CH34|CP210|USB.?UART/i.test(s);

export function EnvCheck({workspaceId,config,mode,observe,fixed,onSemi,onRemoveStep,onFixDevice,onBack,onClose,onStart}:{
 workspaceId:string;config:ObserveConfig;mode:'semi'|'full';observe:SavedObservation;fixed:boolean;
 onSemi:()=>void;onRemoveStep:(index:number)=>Promise<ObserveConfig>;onFixDevice:()=>void;onBack:(eligible:boolean)=>void;onClose:()=>void;onStart:(onBlocked:(message:string)=>void)=>void;
}){
 const [env,setEnv]=useState<ReportEnvironment|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(''),[note,setNote]=useState('');
 const [startError,setStartError]=useState('');
 const revision=useRef(0);
 const selection=methodObservation(observe),serial=selection.methods.includes('serial');
 async function check(next=config){
  const rev=++revision.current;setEnv(null);setError('');setStartError('');
  try{const r=await reportInvoke<ReportEnvironment>('hw.envCheck',{workspaceId,config:observationConfig(next,selection),observe:selection,fixedDevice:fixed});if(rev===revision.current)setEnv(r);}
  catch(e){if(rev===revision.current){setEnv({items:[]});setError(extError(e));}}
 }
 useEffect(()=>{void check();return ()=>{revision.current++;};},[workspaceId,observe,fixed]);
 async function fix(action:BlockerFix={kind:'runSemi'}){
  if(action.kind==='runSemi'){onSemi();setNote('已切换为半自动，可以在需要时补齐条件。');return;}
  if(action.kind==='fixDevice'){onFixDevice();return;}
  if(action.kind==='removeHumanStep'){
   setBusy('step');setNote('');
   try{const next=await onRemoveStep(action.index);setNote('已从项目配置中去掉这一步。');await check(next);}
   catch(e){setNote(extError(e));}finally{setBusy('');}
  }
 }
 async function install(item:ReportEnvItem){
  if(!item.fix)return;setBusy(item.key);setNote('');
  try{const r=await extInvoke<{ok:boolean;detail:string}>('hw.installDriver',{id:item.fix.id});setNote(r.detail);if(r.ok)await check();}
  catch(e){setNote(extError(e));}finally{setBusy('');}
 }
 // 老宿主即使没选串口，也会附带串口和转接芯片的检查项。
 const items=(env?.items||[]).filter(i=>serial||!(/^(?:serial|listen\.|(?:driver\.)?(?:ch34|cp210|ftdi|pl2303))/i.test(i.key)||i.key==='devices'&&serialHint(i.detail)));
 const failed=items.filter(i=>envState(i)==='fail'||i.key==='full'&&i.blockers?.length);
 const eligible=!failed.length&&!!env?.items.some(i=>i.key==='full'&&envState(i)==='ok'&&i.ok);
 const canStart=!!env?.items.length&&!error&&!busy&&(mode==='semi'||eligible);
 return <ExtDialog wide title="开跑前的环境检查" icon={<Wrench size={18}/>} onClose={onClose}
  footer={<><button type="button" disabled={busy==='step'} onClick={()=>onBack(eligible)}>上一步</button><button type="button" disabled={!env||!!busy} onClick={()=>void check()}><RefreshCw size={14}/>重新检查</button><button type="button" className="primary" disabled={!canStart} onClick={()=>{setStartError('');onStart(setStartError);}}>{mode==='full'?'开始全自动调试':'开始调试'}</button></>}>
  <p className="ext-intro">{mode==='semi'?'半自动可先开始，需要接线或补工具时再处理。':'请先处理全自动运行的阻塞项。'}</p>
  {(error||startError)&&<p role="alert" className="hw-note warn">{error||startError}</p>}{note&&<p role="status" className="hw-note">{note}</p>}
  {!env?<p className="hw-loading"><LoaderCircle size={16} className="spin"/>正在检查…</p>:<>
   {!!(serial&&env.ports?.length||env.probes?.length)&&<div className="report-devices">{serial&&env.ports?.map(p=><span key={p.path}>{portLabel(p)}</span>)}{env.probes?.map(p=><span key={p.label}>{p.label}</span>)}</div>}
   <ul className="hw-env">{items.map(item=>{
    const state=envState(item);
    return <li key={item.key} className={state==='fail'?'bad':state}>
     {state==='later'?<CircleDashed size={17}/>:state==='ok'?<CheckCircle2 size={17}/>:<XCircle size={17}/>}
     <div><b>{item.label}</b><span className="report-env-status">{state==='later'?'稍后再看':state==='ok'?'通过':'未通过'}</span><small>{item.detail}</small>
      {state==='fail'&&item.fix?.kind==='driver'&&<div className="hw-fix"><button type="button" disabled={!!busy} onClick={()=>void install(item)}><Wrench size={13}/>安装驱动</button><small>安装时需要在 Windows 权限窗口确认。</small></div>}
      {state==='fail'&&item.fix?.kind==='tool'&&<button type="button" onClick={()=>void openExternal(item.fix!.source).catch(e=>setNote(extError(e)))}><ExternalLink size={13}/>打开官方下载页</button>}
      {!!item.blockers?.length&&<ul className="report-blockers">{item.blockers.map((b,i)=><li key={i}>{!serial&&b.fix?.kind==='runSemi'&&serialHint(b.text)?'请先半自动完成一轮编译、烧录和现象验证。':b.text} {(mode==='full'||b.fix&&b.fix.kind!=='runSemi')&&<button type="button" disabled={!!busy} onClick={()=>void fix(b.fix)}>{b.fix?.kind==='removeHumanStep'?'去掉人工步骤':b.fix?.kind==='fixDevice'?'去确认设备固定情况':'去半自动'}</button>}</li>)}</ul>}
     </div></li>;
   })}</ul></>}
 </ExtDialog>;
}

export {waitingPhoneAction} from './PhoneToolCard';

/** 任务页顶部：半自动/全自动、第 N 轮、已运行时长 + 暂停/继续/停止 */
export function AutoDebugBar({chat,streamId,paused,state,rounds,phoneOnline:connected,onStop,onTogglePanel,panelOpen}:{chat:Chat;streamId?:string;paused:boolean;state?:string;rounds:number;phoneOnline?:boolean;onStop:()=>void;onTogglePanel:()=>void;panelOpen:boolean}){
 const setup=chat.ext!.autodebug!,proposal=useProposal(setup.taskId),rows=reportCriteria(chat),observe=taskObservation(chat);
 const action=waitingPhoneAction(chat,streamId,useContext(PhoneRequests));
 const [observedPhone,setPhoneOnline]=useState<boolean>();
 const phoneOnline=connected??observedPhone;
 useEffect(()=>{
  setPhoneOnline(undefined);if(connected!==undefined||!action)return;
  let revision=0;
  const refresh=()=>{const rev=++revision;void extInvoke<PhoneStatus>('phone.status').then(s=>{
   if(rev===revision&&Array.isArray(s.devices))setPhoneOnline(s.enabled&&s.devices.some(d=>d.online));
  }).catch(()=>{});};
  const off=extListen<{kind:string}>('phone',ev=>{if(ev.kind==='device'||ev.kind==='status')refresh();});
  refresh();return()=>{revision++;off();};
 },[action,streamId,connected]);
 const demoRequest=desktop?.demo&&streamId?chat.messages.at(-1)?.tools?.find(t=>t.name==='phone_ask'&&t.args.title==='确认工程方案'&&t.status==='running')?.args.requestId:undefined;
 useEffect(()=>{
  if(!desktop?.demo||typeof demoRequest!=='string'||!chat.workspaceId)return;
  let alive=true;
  void import('./demo-ext').then(d=>{if(alive)d.presentTaskDemoProposal(setup,chat.workspaceId!,demoRequest);});
  return ()=>{alive=false;};
 },[demoRequest,setup.taskId,chat.workspaceId]);
 useEffect(()=>{if(!streamId&&!desktop?.demo)clearProposal(setup.taskId);},[streamId,setup.taskId]);
 const [metersPinned,setMetersPinned]=useState(false),[metersHovered,setMetersHovered]=useState(false);
 const metersOpen=metersPinned||metersHovered;
 const [pending,setPending]=useState<''|'pause'|'resume'>(''),[note,setNote]=useState(''),[now,setNow]=useState(Date.now());
 useEffect(()=>{if(!streamId)return;setNow(Date.now());const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t);},[streamId]);
 useEffect(()=>{setPending('');setNote('');},[streamId,paused]);
 async function act(kind:'pause'|'resume'){if(!streamId)return;setPending(kind);setNote('');try{const r=await extInvoke<{paused?:boolean;resumed?:boolean}>(kind,{id:streamId});if(kind==='pause'&&r?.paused===false){setPending('');setNote('现在没法暂停');}if(kind==='resume'&&!r?.resumed){setPending('');setNote('现在无法继续');}}catch(e){setPending('');setNote(isMissing(e)?'暂停/继续还在开发，可以先用「停止」':extError(e));}}
 const currentRun=chat.messages.at(-1)?.createdAt||now;
 const elapsed=setup.elapsedMs??(streamId?0:Math.max(0,chat.updatedAt-(setup.startedAt||currentRun)));
 const running=!!streamId;
 const wait=action==='重连'||(phoneOnline===false&&(action==='录像'||action==='拍照'))?'等待手机重连':action?(phoneOnline===false?'手机未连接，无法'+action:'等你在手机上'+action):proposal?'等待确认调试方案':undefined;
 const overall=debugState(chat,running,paused,wait,state),record:ObserveRecord|undefined=chat.debugRecord,lastRound=record?.rounds.at(-1);
 const tools=running?chat.messages.at(-1)?.tools??[]:[];
 function inFlight(name:string){return tools.some(t=>t.name===name&&(t.status==='running'||t.status==='waiting'));}
 const serialSeen=!!(lastRound?.serial||record?.serialLog?.length);
 const stepLabel:Record<LampTone,string>={pass:'通过',fail:'失败',busy:'进行中',idle:'尚无记录'};
 const devices:{name:string;tone:LampTone;detail:string}[]=[
  {name:'BUILD',tone:inFlight('build')?'busy':stepTone(lastRound?.build),detail:'编译'},
  {name:'FLASH',tone:inFlight('flash')?'busy':stepTone(lastRound?.flash),detail:'烧录'},
  {name:'SERIAL',tone:inFlight('serial_read')||inFlight('serial_open')?'busy':serialSeen?'pass':'idle',detail:'串口采样'},
  {name:'PHONE',tone:action?'busy':phoneOnline?'pass':'idle',detail:wait&&action?wait:phoneOnline?'手机已连接':phoneOnline===false?'手机未连接':'尚无手机连接状态'},
 ];
 const count=rows.filter(row=>row.status==='pass').length+'/'+rows.length,roundLabel=rounds?'第 '+rounds+' 轮':running?'等待首轮':'暂无轮次';
 const duration=elapsedClock(elapsed+(running?Math.max(0,now-currentRun):0)),detail=[overall.detail,paused&&wait?'已暂停':pending==='pause'?'做完当前这一步就停…':'',note].filter(Boolean).join(' · ');
 return <><div className="debug-status-shell"><div className="hw-bar debug-status" role="region" aria-label="调试任务状态">
  <strong className={'debug-overall '+overall.tone} role="status" title={detail} aria-label={overall.code+' · '+detail}><InstrumentLed tone={overall.tone}/>{overall.code}</strong>
  <div className="debug-details" onMouseEnter={()=>setMetersHovered(true)} onMouseLeave={()=>setMetersHovered(false)}
   onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)){setMetersPinned(false);setMetersHovered(false);}}}
   onKeyDown={e=>{if(e.key==='Escape'){setMetersPinned(false);setMetersHovered(false);e.currentTarget.querySelector('button')?.focus();}}}>
   <button type="button" className="debug-detail-toggle" aria-label="运行参数" aria-expanded={metersOpen} onClick={()=>setMetersPinned(v=>!v)}>参数 <ChevronDown size={12}/></button>
   <div className={'debug-meters'+(metersOpen?' open':'')}>
  <span className="debug-meter" title={setup.mode==='full'?'全自动':'半自动'}>MODE <b>{setup.mode}</b></span>
  <span className="debug-meter" title={roundLabel}>ROUND <b>{String(rounds).padStart(2,'0')}</b></span>
  <button type="button" className="debug-meter" aria-label={'成功标准 '+count} aria-expanded={panelOpen} title={panelOpen?'收起调试报告':'打开调试报告'} onClick={onTogglePanel}>CRIT <b>{count}</b></button>
  <span className="debug-meter" title={setup.hoursLimit===null?'不限时长':'上限 '+setup.hoursLimit+' 小时'}>T <b>{duration}</b></span>
  </div></div>
  <div className="debug-subsystems">{devices.map(d=>{
   const label=d.name==='PHONE'?d.detail:d.detail+' · '+stepLabel[d.tone];
   return <span key={d.name} className="debug-subsystem" role="img" data-short={d.name[0]} title={label} aria-label={d.name+' · '+label}><InstrumentLed tone={d.tone}/><span>{d.name}</span></span>;
  })}</div>
  {running&&<span className="debug-run-actions">
   {paused?<button type="button" title="继续" aria-label="继续" onClick={()=>void act('resume')} disabled={pending==='resume'}>{pending==='resume'?<LoaderCircle size={13} className="spin"/>:<Play size={13}/>}</button>:<button type="button" title="暂停" aria-label="暂停" onClick={()=>void act('pause')} disabled={!!pending}>{pending==='pause'?<LoaderCircle size={13} className="spin"/>:<Pause size={13}/>}</button>}
   <button type="button" title="停止" aria-label="停止" className="danger" onClick={onStop}><Square size={11} fill="currentColor"/></button>
  </span>}
 </div></div>{action==='重连'&&<section className="debug-phone-wait" role="status"><RefreshCw size={16} aria-hidden="true"/><div><b>等待手机重连</b><p>连接恢复后会自动发送这次拍摄请求。你也可以打开手机上的 StarTide。</p></div></section>}{note&&<p className="hw-note warn" role="alert">{note}</p>}{proposal&&chat.workspaceId&&(streamId||desktop?.demo)&&<ProposalCard key={proposal.proposalId} proposal={proposal} mode={setup.mode} fallbackObserve={observe}/>}</>;
}
