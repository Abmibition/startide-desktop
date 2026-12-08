import {DebugSelect} from './DebugSelect';
// 对话与调试共用同一份搭配，旧方案在加载时转成自由选择的模型列表。
// 自动调试新建面板里的「模型搭配」也复用这里的 TeamSetupEditor。
import {useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Check,LoaderCircle,Save,TriangleAlert,Users,X} from 'lucide-react';
import type {Provider} from './types';
import type {DispatchPreset,DispatchTeam,DispatchTeamInput,ModelRef,TeamDispatch,TeamInput,TeamSetup} from './ext';
import {extInvoke,extError,isMissing} from './ext';
import {capsOf,isChatModel} from './models';
import {ModelPicker} from './ModelPicker';
import {dispatchMode,dispatchModes} from '../desktop/team/dispatch.mjs';
import {LOCK_NOTE,teamLabel,chatTeam,cleanTeam,hasTeamModels,teamModels} from './chatKind';
import {useBack} from './back';

const key=(ref?:ModelRef)=>ref?JSON.stringify([ref.provider,ref.model]):'';
export const emptyTeam=()=>chatTeam({main:{provider:'',model:''},models:[],askBeforeHelp:false,maxConcurrent:null});
const dispatchOptions:{value:TeamDispatch;label:string}[]=[
 {value:'auto',label:'自主分派'},{value:'prefer',label:'优先分派'},{value:'manual',label:'手动分派'},
];
const limits=[1,2,3,5];
export const teamReady=(t:TeamInput|null|undefined)=>!!t?.main?.provider&&!!t.main.model;
export function validTeam(team:TeamInput,providers:Provider[]){
 return teamReady(team)&&[team.main,...teamModels(team)].every(ref=>isChatModel(ref.model)&&providers.some(p=>p.id===ref.provider&&p.models.includes(ref.model)));
}

/** 合并同时发起的检查，能力结果由后端缓存，换接入后可以重新试探。 */
const probes=new Map<string,Promise<{tools:boolean}>>();
function probeMain(ref:ModelRef){
 const id=key(ref),pending=probes.get(id);if(pending)return pending;
 const request=extInvoke<{tools:boolean}>('team.probeTools',ref).finally(()=>probes.delete(id));probes.set(id,request);return request;
}
type Probe={state:'idle'|'checking'|'ok'|'no'|'unknown';note?:string};

type EditorProps={value:DispatchTeamInput;onChange:(t:DispatchTeam&TeamSetup)=>void;providers:Provider[];onProbe?:(ok:boolean|null)=>void;locked?:boolean};
export function teamVisionModel(team:TeamInput,providers:Provider[]){
 return teamModels(team).find(ref=>{
  const p=providers.find(item=>item.id===ref.provider);
  return p?.models.includes(ref.model)&&capsOf(p,ref.model).vision;
 });
}
// 旧版调试面板通过 vision 判断能否拍照。只给这个面板的草稿提供只读视图，保存和发送仍只含 models。
export function TeamSetupEditor(props:EditorProps){
 const {value,providers,onChange}=props,vision=teamVisionModel(value,providers);
 const draft=(team:DispatchTeamInput&{models:ModelRef[]})=>{
  const result=chatTeam({...team});
  Object.defineProperty(result,'vision',{value:teamVisionModel(team,providers),enumerable:false});
  return result;
 };
 useEffect(()=>{
  if(!props.locked&&hasTeamModels(value)&&key((value as Partial<TeamSetup>).vision)!==key(vision))onChange(draft(value));
 },[value,providers,onChange,props.locked,vision?.provider,vision?.model]);
 return <RosterEditor {...props} onChange={t=>onChange(draft(t))}/>;
}
function RosterEditor({value:input,onChange,providers,onProbe,locked=false}:EditorProps){
 const value=hasTeamModels(input)?input:cleanTeam(input)||emptyTeam();
 const [probe,setProbe]=useState<Probe>({state:'idle'}),[presets,setPresets]=useState<DispatchPreset[]>([]),[presetError,setPresetError]=useState(''),[attempt,setAttempt]=useState(0),[saving,setSaving]=useState(false),[name,setName]=useState(''),[naming,setNaming]=useState(false);
 const mainKey=key(value.main),limitId=useId(),hintId=useId(),radioName=useId();
 const dispatch=dispatchMode(value.dispatch);
 useEffect(()=>{let alive=true;extInvoke<{presets:(TeamInput&{id?:string;name:string})[]}>('team.presets').then(r=>{if(alive)setPresets((r.presets||[]).flatMap(p=>{const team=cleanTeam(p);return team?[{...team,id:p.id,name:p.name}]:[];}));}).catch(e=>{if(alive)setPresetError(isMissing(e)?'方案保存功能还在开发':extError(e));});return()=>{alive=false;};},[]);
 // 用户明确关闭工具时立即拦住，其余主模型由后端按实际接入能力检查。
 useEffect(()=>{
  if(locked){setProbe({state:'idle'});return;}
  if(!value.main.provider||!value.main.model){setProbe({state:'idle'});onProbe?.(null);return;}
  const p=providers.find(x=>x.id===value.main.provider),set=p?.modelSettings?.[value.main.model]?.tools;
  if(set===false){setProbe({state:'no',note:'模型设置里标了「不支持工具调用」'});onProbe?.(false);return;}
  let alive=true;setProbe({state:'checking'});onProbe?.(false);
  probeMain(value.main).then(r=>{if(!alive)return;setProbe(r.tools?{state:'ok'}:{state:'no'});onProbe?.(!!r.tools);})
   .catch(e=>{if(!alive)return;// 无法核验时保留配置，重试成功后就能开始。
    setProbe({state:'unknown',note:isMissing(e)?'暂时无法检查主模型的工具调用能力':'检查失败：'+extError(e)});onProbe?.(false);});
  return()=>{alive=false;};
 },[mainKey,locked,providers,onProbe,attempt]);
 const set=(patch:Partial<DispatchTeam>)=>{if(!locked){if(patch.main&&key(patch.main)!==mainKey)onProbe?.(false);onChange(chatTeam({...value,...patch,preset:undefined}));}};
 const setDispatch=(next:TeamDispatch)=>onChange(chatTeam(locked?{...value,dispatch:next}:{...value,dispatch:next,preset:undefined}));
 async function savePreset(){if(!name.trim())return;setSaving(true);setPresetError('');try{const {preset}=await extInvoke<{preset:DispatchPreset}>('team.savePreset',{name:name.trim(),main:value.main,models:value.models,dispatch,askBeforeHelp:value.askBeforeHelp,maxConcurrent:value.maxConcurrent});setPresets(list=>[...list.filter(x=>x.id!==preset.id),preset]);onChange(chatTeam({...value,preset:preset.name}));setNaming(false);setName('');}catch(e){setPresetError(extError(e));}finally{setSaving(false);}}
 async function deletePreset(p:DispatchPreset){if(!p.id)return;try{await extInvoke('team.deletePreset',{id:p.id});setPresets(list=>list.filter(x=>x.id!==p.id));}catch(e){setPresetError(extError(e));}}
 const usePreset=(p:DispatchPreset)=>{if(locked)return;if(key(p.main)!==mainKey)onProbe?.(false);onChange(chatTeam({main:p.main,models:p.models,dispatch:p.dispatch,askBeforeHelp:p.askBeforeHelp,maxConcurrent:p.maxConcurrent??null,preset:p.name}));};
 return <div className={'team-editor'+(locked?' locked':'')}>
  <fieldset disabled={locked}>
   <div className="team-role"><span className="team-role-label"><b>主模型</b></span>
    <ModelPicker requireTools label="主模型" placeholder="选择主模型" value={value.main} providers={providers} disabled={locked} onChange={main=>set({main})}/></div>
   {probe.state!=='idle'&&<p className={'team-probe '+probe.state} role="status">{probe.state==='checking'?<><LoaderCircle size={13} className="spin"/>正在检查工具调用能力…</>:probe.state==='ok'?<><Check size={13}/>支持工具调用</>:probe.state==='no'?<><TriangleAlert size={13}/>请选择支持工具调用的主模型{probe.note?`（${probe.note}）`:''}</>:<><TriangleAlert size={13}/>{probe.note}<button type="button" className="team-link" onClick={()=>setAttempt(i=>i+1)}>重试</button></>}</p>}
   <div className="team-role" role="group" aria-label="可用模型"><span className="team-role-label"><b>可用模型</b></span>
    <div className="team-roster">{value.models.map((ref,i)=><div className="team-roster-row" key={key(ref)+i}>
     <span><strong>{ref.model}</strong><small>{providers.find(p=>p.id===ref.provider)?.name||ref.provider}</small></span>
     {!locked&&<button type="button" aria-label={`移除 ${ref.model}（第 ${i+1} 个）`} onClick={()=>set({models:value.models.filter((_,n)=>n!==i)})}><X size={14}/></button>}
    </div>)}
    {!locked?<ModelPicker providers={providers} label="添加模型" placeholder="＋ 添加模型" onChange={ref=>set({models:[...value.models,ref]})}/>:!value.models.length&&<small>仅使用主模型</small>}
    </div></div>
  </fieldset>
  <fieldset className="team-dispatch" aria-describedby={hintId}><legend>任务分派</legend>
   <div className="team-segments">{dispatchOptions.map(option=><label key={option.value}>
    <input type="radio" name={radioName} value={option.value} checked={dispatch===option.value} onChange={()=>setDispatch(option.value)}/><span>{option.label}</span>
   </label>)}</div>
   <small id={hintId} aria-live="polite">{dispatchModes[dispatch]}</small>
  </fieldset>
  <fieldset disabled={locked}>
   <label className="team-switch team-approval"><span><b>分派前确认</b><small>每次分派子任务前需经你批准，支持手机审批</small></span>
    <input type="checkbox" role="switch" aria-label="分派前确认" disabled={locked} checked={value.askBeforeHelp} onChange={e=>set({askBeforeHelp:e.target.checked})}/></label>
   <div className="team-number"><label htmlFor={limitId}><b>最大并行数</b></label>
    <DebugSelect id={limitId} label="最大并行数" value={String(value.maxConcurrent??'')} disabled={locked} onChange={id=>set({maxConcurrent:id?Number(id):null})}
     options={[{id:'',title:'不限'},...limits.map(n=>({id:String(n),title:String(n)})),
      ...(value.maxConcurrent!=null&&!limits.includes(value.maxConcurrent)?[{id:String(value.maxConcurrent),title:value.maxConcurrent+'（原配置）',disabled:true}]:[])]}/></div>
  </fieldset>
  {!locked&&(teamReady(value)||presets.length>0||presetError)&&<details className="team-config-presets"><summary>配置方案</summary>
  {(presets.length>0||presetError)&&<div className="team-presets"><span>方案</span>{presets.map(p=><span key={p.id||p.name} className={'team-preset'+(value.preset===p.name?' on':'')}><button type="button" onClick={()=>usePreset(p)} title={teamLabel(p,providers)}>{value.preset===p.name&&<Check size={12}/>}{p.name}</button><button type="button" className="team-preset-del" aria-label={'删除方案 '+p.name} onClick={()=>void deletePreset(p)}><X size={11}/></button></span>)}{presetError&&<small className="team-muted">{presetError}</small>}</div>}
   {teamReady(value)&&<div className="team-save">{naming?<><input autoFocus aria-label="方案名称" placeholder="方案名称，例如「调板子用」" maxLength={20} value={name} onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void savePreset();}}}/><button type="button" disabled={!name.trim()||saving} onClick={()=>void savePreset()}>{saving?<LoaderCircle size={13} className="spin"/>:<Save size={13}/>}保存</button><button type="button" onClick={()=>setNaming(false)}>取消</button></>:<button type="button" className="team-link" onClick={()=>setNaming(true)}><Save size={13}/>保存为方案</button>}</div>}
  </details>}
 </div>;
}

/** 通用弹窗外壳：新功能的几个面板共用 */
export function ExtDialog({title,icon,onClose,children,footer,wide=false,label}:{title:string;icon?:React.ReactNode;onClose?:()=>void;children:React.ReactNode;footer?:React.ReactNode;wide?:boolean;label?:string}){
 useBack(true,()=>onClose?.());const box=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=box.current;el?.showModal();return()=>el?.close();},[]);
 return createPortal(<dialog ref={box} className={'ext-dialog'+(wide?' wide':'')} aria-label={label||title}
  onCancel={e=>{
   // 文件选择器取消时也会冒泡 cancel，只有弹窗自身的取消才应关闭它。
   if(e.target!==e.currentTarget)return;
   e.preventDefault();onClose?.();
  }} onKeyDown={e=>{if(e.key==='Escape')e.stopPropagation();}} onClick={e=>{if(!onClose||e.target!==box.current)return;const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose();}}>
  <header>{icon}<h2>{title}</h2>{onClose&&<button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X size={18}/></button>}</header>
  <div className="ext-dialog-body">{children}</div>
  {footer&&<footer>{footer}</footer>}
 </dialog>,document.body);
}

/** 新建协作对话 / 查看已锁定的搭配 */
export function TeamDialog({providers,initial,locked=false,editing=false,onClose,onStart,onNewChat}:{providers:Provider[];initial?:DispatchTeamInput|null;locked?:boolean;editing?:boolean;onClose:()=>void;onStart:(team:DispatchTeam&TeamSetup)=>void;onNewChat?:(team:DispatchTeam&TeamSetup)=>void}){
 const [team,setTeam]=useState(()=>cleanTeam(initial)||emptyTeam()),[tools,setTools]=useState<boolean|null>(null);
 const ready=validTeam(team,providers)&&tools===true;
 return <ExtDialog title="协作配置" icon={<Users size={18}/>} onClose={onClose}
  footer={<><button type="button" onClick={onClose}>取消</button>{locked&&onNewChat&&<button type="button" onClick={()=>onNewChat(team)}>以此配置新建对话</button>}
   <button type="button" className="primary" disabled={locked?team.dispatch===dispatchMode(initial?.dispatch):!ready} onClick={()=>onStart(team)}>{locked?'保存分派方式':editing?'保存配置':'以此配置新建对话'}</button></>}>
  {locked&&<p className="ext-intro">{LOCK_NOTE}仍可更改任务分派方式。</p>}
  <RosterEditor value={team} onChange={setTeam} providers={providers} onProbe={setTools} locked={locked}/>
 </ExtDialog>;
}
