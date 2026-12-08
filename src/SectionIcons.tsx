import {useId,useState} from 'react';
import {KINDS} from './chatKind';
import type {ChatKind} from './ext';
import {Logo} from './Logo';

type Section=Exclude<ChatKind,'chat'>;
const variants=[1,2,3] as const;
type Variant=typeof variants[number];

const marks={
 team:[
  {name:'三角互联',shape:<>
   <path d="m18.3 14-5.6 10m1.8 3h11m1.8-3-5.6-10"/>
   <circle cx="20" cy="11" r="3.5"/><circle cx="11" cy="27" r="3.5"/><circle cx="29" cy="27" r="3.5"/>
  </>},
  {name:'中心联动',shape:<>
   <path d="m11 11 6 6m6 6 6 6m-12-6-6 6m12-12 6-6"/><circle cx="20" cy="20" r="4.5"/>
   <g fill="#fff" stroke="none"><circle cx="11" cy="11" r="3"/><circle cx="29" cy="11" r="3"/><circle cx="11" cy="29" r="3"/><circle cx="29" cy="29" r="3"/></g>
  </>},
  {name:'树形分支',shape:<>
   <path d="M20 14v12M10 26v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4"/>
   <circle cx="20" cy="11" r="3.5"/><g fill="#fff" stroke="none"><circle cx="10" cy="28" r="3"/><circle cx="20" cy="28" r="3"/><circle cx="30" cy="28" r="3"/></g>
  </>},
 ],
 autodebug:[
  {name:'脉冲芯片',shape:<>
   <path d="M16 7v4m8-4v4M16 29v4m8-4v4M7 16h4m-4 8h4m18-8h4m-4 8h4"/>
   <rect x="11" y="11" width="18" height="18" rx="3"/><path d="M13.5 21h3l2.5-6 3 10 2.5-5h2"/>
  </>},
  {name:'菱形方波',shape:<>
   <g transform="rotate(45 20 20)"><path d="M16 7v4m8-4v4M16 29v4m8-4v4M7 16h4m-4 8h4m18-8h4m-4 8h4"/><rect x="11" y="11" width="18" height="18" rx="3"/></g>
   <path d="M13 22h4v-5h6v5h4"/>
  </>},
  {name:'芯片探针',shape:<>
   <path d="M12 10v4m6-4v4m-6 12v4m6-4v4M5 17h4m-4 6h4"/><rect x="9" y="14" width="12" height="12" rx="2.5"/>
   <path d="M13 20h4m4 0h3l2.5-7 3 14 2-7H35"/>
  </>},
 ],
};

export function SectionIcon({kind,variant=1}:{kind:Section;variant?:Variant}){
 const gradient=useId();
 return <svg className="section-icon" width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
  <defs><linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#56d6cc"/><stop offset=".56" stopColor="#278dec"/><stop offset="1" stopColor="#5d70ef"/></linearGradient></defs>
  <rect width="40" height="40" rx="12" fill={`url(#${gradient})`}/>
  <g fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{marks[kind][variant-1].shape}</g>
 </svg>;
}

export function DesktopWelcome({kind,onNew,preview=false}:{kind:ChatKind;onNew?:()=>void;preview?:boolean}){
 const [choice,setChoice]=useState<Record<Section,Variant>>({team:1,autodebug:1});
 const section=KINDS.find(item=>item.id===kind)!;
 return <>
  <div className="desktop-welcome">{kind==='chat'?<Logo/>:<SectionIcon kind={kind} variant={choice[kind]}/>}<h1>{kind==='chat'?'StarTide':section.label}</h1>
   {kind!=='chat'&&onNew&&<button className="ext-primary" onClick={onNew}>{section.newLabel}</button>}
  </div>
  {preview&&<section className="section-icon-demo" aria-label="栏目图标样式">{KINDS.map(({id,label})=>id!=='chat'&&<fieldset key={id}>
   <legend>{label}</legend><div>{variants.map(variant=><label key={variant}>
    <SectionIcon kind={id} variant={variant}/><span><input type="radio" name={'icon-'+id} checked={choice[id]===variant} onChange={()=>setChoice(previous=>({...previous,[id]:variant}))}/>{marks[id][variant-1].name}</span>
   </label>)}</div>
  </fieldset>)}</section>}
 </>;
}
