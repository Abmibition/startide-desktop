import {useEffect,useId,useRef,useState} from 'react';
import {Check,ChevronDown,Eye,Lightbulb,Plus,Search,X} from 'lucide-react';
import type {ModelRef} from './ext';
import type {Provider} from './types';
import {capsOf,ctxLabel,isChatModel} from './models';
import './team.css';

export function modelGroups(providers:Provider[],query=''){
 const text=query.trim().toLowerCase();
 return providers.map(p=>({provider:p,models:p.models.filter(m=>isChatModel(m)&&[p.name,p.id,m].some(s=>s.toLowerCase().includes(text)))})).filter(g=>g.models.length);
}
function Capabilities({provider,model}:{provider:Provider;model:string}){
 const c=capsOf(provider,model),tools=provider.modelSettings?.[model]?.tools;
 return <span className="model-capabilities">{tools===false&&<small>不能调用工具</small>}
  {c.vision&&<span role="img" aria-label="看图" title="看图"><Eye size={14}/></span>}
  {c.reasoning&&<span role="img" aria-label="推理" title="推理"><Lightbulb size={14}/></span>}
  <span aria-label={'上下文 '+ctxLabel(c.context)} title={'上下文 '+c.context.toLocaleString()+' token'}>{ctxLabel(c.context)}</span></span>;
}

const recentKey='startide-recent-models';
const recentLimit=6;
const modelKey=(ref:ModelRef)=>JSON.stringify([ref.provider,ref.model]);
function recentModels(providers:Provider[]):ModelRef[]{
 try{const refs:unknown=JSON.parse(localStorage.getItem(recentKey)||'[]');
  const list:ModelRef[]=Array.isArray(refs)?refs.filter(r=>typeof r?.provider==='string'&&typeof r.model==='string'):[];
  const provider=localStorage.getItem('startide-provider'),model=localStorage.getItem('startide-model');
  if(provider&&model&&!list.some(r=>r.provider===provider&&r.model===model))list.push({provider,model});
  return list.filter(r=>isChatModel(r.model)&&providers.some(p=>p.id===r.provider&&p.models.includes(r.model))).slice(0,recentLimit);
 }catch{return [];}
}
function rememberModel(ref:ModelRef,providers:Provider[]){
 const refs=recentModels(providers).filter(r=>modelKey(r)!==modelKey(ref));
 try{localStorage.setItem(recentKey,JSON.stringify([ref,...refs].slice(0,recentLimit)));}catch{/* 临时窗口也可以正常选择模型。 */}
}
function pickerSections(providers:Provider[],query:string,recent:ModelRef[]){
 const ranks=new Map(recent.map((r,i)=>[modelKey(r),i])),groups=modelGroups(providers,query);
 const rank=(p:Provider,m:string)=>ranks.get(modelKey({provider:p.id,model:m}))??Infinity;
 const pinned=groups.map(({provider,models})=>({provider,models:models.filter(m=>rank(provider,m)!==Infinity).sort((a,b)=>rank(provider,a)-rank(provider,b))}))
  .filter(g=>g.models.length).sort((a,b)=>rank(a.provider,a.models[0])-rank(b.provider,b.models[0]));
 const others=groups.map(({provider,models})=>({provider,models:models.filter(m=>rank(provider,m)===Infinity)})).filter(g=>g.models.length);
 return [{recent:true,groups:pinned},{recent:false,groups:others}].filter(section=>section.groups.length);
}

type PickerProps={providers:Provider[];value?:ModelRef|null;onChange:(value:ModelRef)=>void;label?:string;placeholder?:string;disabled?:boolean;requireTools?:boolean};
export function ModelPicker({providers,value,onChange,label='模型',placeholder='选择模型',disabled=false,requireTools=false}:PickerProps){
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[recent,setRecent]=useState<ModelRef[]>([]);
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),search=useRef<HTMLInputElement>(null),list=useId();
 const provider=providers.find(p=>p.id===value?.provider);
 useEffect(()=>{
  if(!open)return;
  search.current?.focus();
  const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};
  document.addEventListener('pointerdown',outside);
  return ()=>document.removeEventListener('pointerdown',outside);
 },[open]);
 const close=()=>{setOpen(false);trigger.current?.focus();};
 const sections=pickerSections(providers,query,recent);
 return <div className="model-picker" ref={root} onKeyDown={e=>{
  if(open&&e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
  if(open&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
   const opts=Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role=option]:not(:disabled)')||[]);
   if(opts.length){e.preventDefault();const at=opts.indexOf(document.activeElement as HTMLButtonElement);const next=e.key==='ArrowDown'?at+1:at<0?opts.length-1:at-1;opts[(next+opts.length)%opts.length]?.focus();}
  }
 }} onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))setOpen(false);}}>
  <button type="button" ref={trigger} className="model-picker-trigger" aria-label={label} aria-expanded={open} aria-haspopup="listbox" aria-controls={open?list:undefined} disabled={disabled} onClick={()=>{setQuery('');setRecent(recentModels(providers));setOpen(!open);}}>
   {value?.model?<span className="model-selected"><strong>{value.model}</strong><small>{provider?.name||value.provider}</small>{provider?.modelSettings?.[value.model]?.tools===false&&<small>不能调用工具</small>}</span>:<span>{placeholder==='＋ 添加模型'?<><Plus size={14}/> 添加模型</>:placeholder}</span>}<ChevronDown size={14}/>
  </button>
  {open&&<div className="model-choices"><label className="model-search"><Search size={15}/><input ref={search} type="search" aria-label={'搜索'+label} placeholder="搜索模型或接入" value={query} onChange={e=>setQuery(e.target.value)}/></label>
   <div role="listbox" id={list} aria-label={label} className="model-options">{sections.map(section=><div key={String(section.recent)}>
    {sections[0].recent&&<p className="model-recent-title">{section.recent?'最近用过':'其他可用模型'}</p>}
    {section.groups.map(({provider:p,models})=><div role="group" aria-label={p.name} key={p.id}><p className="model-provider">{p.name}<span>{models.length}</span></p>
     {models.map(model=>{const selected=p.id===value?.provider&&model===value.model,ref={provider:p.id,model};return <button className="model-option" type="button" role="option" aria-selected={selected} disabled={requireTools&&p.modelSettings?.[model]?.tools===false} key={model} onClick={()=>{rememberModel(ref,providers);onChange(ref);close();}}>
      <span className="model-option-name" title={model}>{model}</span><Capabilities provider={p} model={model}/>
      <span className="model-option-check">{selected&&<Check size={14} aria-hidden="true"/>}</span></button>;})}
    </div>)}</div>)}{!sections.length&&<p className="model-empty">{query?'没有找到匹配的模型或接入':'接入里还没有可用于对话的模型'}</p>}</div>
  </div>}
 </div>;
}

export function ModelMultiPicker({providers,value,onChange,label='可用模型',disabled=false}:{providers:Provider[];value:ModelRef[];onChange:(value:ModelRef[])=>void;label?:string;disabled?:boolean}){
 return <div className="model-multiple" role="group" aria-label={label}>
  {value.map((ref,index)=>{const p=providers.find(p=>p.id===ref.provider);return <div className="model-member" key={JSON.stringify([ref.provider,ref.model,index])}>
   <div><strong>{ref.model}</strong><small>{p?.name||ref.provider}</small>{p&&<Capabilities provider={p} model={ref.model}/>}</div>
   {!disabled&&<button type="button" aria-label={'移除 '+ref.model+'（第 '+(index+1)+' 个）'} onClick={()=>onChange(value.filter((_,i)=>i!==index))}><X size={15}/></button>}
  </div>;})}
  {!disabled&&<ModelPicker label="＋ 添加模型" placeholder="＋ 添加模型" providers={providers} onChange={ref=>onChange([...value,ref])}/>}
  {disabled&&!value.length&&<small>只使用主模型</small>}
 </div>;
}
