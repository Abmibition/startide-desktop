import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {Check,ChevronDown,Search} from 'lucide-react';

export type DebugOption={id:string;title:string;meta?:string;summary?:string;path?:string;disabled?:boolean};
function WorkspacePath({path}:{path:string}){
 const end=path.replace(/[\\/]+$/,'').search(/[^\\/]+$/);
 if(end<=0)return <span className="debug-path" title={path}>{path}</span>;
 return <span className="debug-path" title={path}><span>{path.slice(0,end)}</span><span>{path.slice(end)}</span></span>;
}
export function DebugSelect({label,options,value,onChange,id,disabled,searchable=options.length>=6}:{label:string;options:DebugOption[];value:string;onChange:(id:string)=>void;id?:string;disabled?:boolean;searchable?:boolean}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[cursor,setCursor]=useState(0);
 const box=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),search=useRef<HTMLInputElement>(null),listId=useId();
 const pop=useRef<HTMLDivElement>(null),list=useRef<HTMLDivElement>(null);
 const selected=options.find(option=>option.id===value);
 const needle=query.trim().toLocaleLowerCase();
 const shown=needle?options.filter(o=>[o.title,o.meta,o.summary,o.path].join(' ').toLocaleLowerCase().includes(needle)):options;
 function show(){
  if(disabled)return;
  setQuery('');setCursor(selected&&!selected.disabled?options.indexOf(selected):options.findIndex(o=>!o.disabled));setOpen(true);
 }
 function close(){setOpen(false);trigger.current?.focus();}
 function pick(id:string){close();onChange(id);}
 useLayoutEffect(()=>{
  const menu=pop.current,anchor=trigger.current;
  if(!open||!menu||!anchor)return;
  menu.showPopover?.();
  // 弹层避开滚动区的裁切，同时把选项限制在当前弹窗内。
  function place(){
   if(!anchor?.getBoundingClientRect||!menu)return;
   const rect=anchor.getBoundingClientRect(),bounds=anchor.closest('dialog,[role="dialog"]')?.getBoundingClientRect();
   const top=Math.max(0,bounds?.top??0)+5,bottom=Math.min(innerHeight,bounds?.bottom??innerHeight)-5;
   const left=Math.max(0,bounds?.left??0)+5,right=Math.min(innerWidth,bounds?.right??innerWidth)-5;
   if(rect.bottom<top||rect.top>bottom||rect.right<left||rect.left>right){setOpen(false);return;}
   const width=Math.min(Math.max(rect.width,150),right-left);
   menu.style.width=width+'px';
   const below=bottom-rect.bottom-3,above=rect.top-top-3;
   const wanted=Math.min(list.current?.scrollHeight??0,innerHeight*.42)+(search.current?.parentElement?.offsetHeight??0)+14;
   const upwards=below<wanted&&above>below;
   menu.style.maxHeight=Math.max(0,upwards?above:below)+'px';
   menu.style.left=Math.max(left,Math.min(rect.left,right-width))+'px';
   const y=upwards?rect.top-3-menu.offsetHeight:rect.bottom+3;
   menu.style.top=Math.max(top,Math.min(y,bottom-menu.offsetHeight))+'px';
  }
  place();
  const scroll=(e:Event)=>{if(!menu.contains(e.target as Node))place();};
  window.addEventListener('resize',place);document.addEventListener('scroll',scroll,true);
  return()=>{window.removeEventListener('resize',place);document.removeEventListener('scroll',scroll,true);};
 },[open,searchable,shown.length]);
 useLayoutEffect(()=>{if(open)(search.current||list.current)?.focus({preventScroll:true});},[open,searchable]);
 useEffect(()=>{
  if(!open)return;
  const outside=(e:PointerEvent)=>{if(!box.current?.contains(e.target as Node))setOpen(false);};
  document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);
 },[open]);
 useEffect(()=>{
  if(!open)return;
  const viewport=list.current,item=document.getElementById(listId+'-'+cursor);
  if(!viewport?.getBoundingClientRect||!item?.getBoundingClientRect)return;
  // 只滚动选项列表，避免顶层浮窗带动底下的长表单跳到别处。
  const row=item.getBoundingClientRect(),bounds=viewport.getBoundingClientRect();
  if(row.top<bounds.top)viewport.scrollTop+=row.top-bounds.top;
  else if(row.bottom>bounds.bottom)viewport.scrollTop+=row.bottom-bounds.bottom;
 },[open,cursor,listId]);
 return <div className="debug-select" ref={box} onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))setOpen(false);}}
  onKeyDown={e=>{
   if(!open){if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();show();}return;}
   if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close();}
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault();const step=e.key==='ArrowDown'?1:-1;
    for(let i=cursor+step;i>=0&&i<shown.length;i+=step)if(!shown[i].disabled){setCursor(i);break;}
   }
   if((e.key==='Enter'||e.key===' '&&e.target===list.current)&&!e.nativeEvent.isComposing){e.preventDefault();if(shown[cursor]&&!shown[cursor].disabled)pick(shown[cursor].id);}
  }}>
  <button type="button" id={id} disabled={disabled} ref={trigger} className="debug-select-trigger" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open?listId:undefined} onClick={()=>open?close():show()}>
   <span title={selected?.title}>{selected?.title}</span>{selected?.path&&<WorkspacePath path={selected.path}/>}<ChevronDown size={15}/></button>
  {open&&<div ref={pop} popover="manual" className="debug-select-pop">{searchable&&<label className="debug-select-search"><Search size={15}/><input ref={search} role="combobox" aria-label={'搜索'+label} aria-controls={listId} aria-expanded="true" aria-activedescendant={shown[cursor]?listId+'-'+cursor:undefined} placeholder="搜索…" value={query} onChange={e=>{setQuery(e.target.value);setCursor(0);}}/></label>}
   <div ref={list} role="listbox" aria-label={label} id={listId} tabIndex={-1} aria-activedescendant={!searchable&&shown[cursor]?listId+'-'+cursor:undefined} className="debug-select-list">{shown.map((o,i)=><button type="button" role="option" disabled={o.disabled} aria-selected={o.id===value} tabIndex={-1} id={listId+'-'+i} key={o.id} data-value={o.id} className={cursor===i?'highlighted':''} onPointerMove={()=>{if(!o.disabled)setCursor(i);}} onClick={()=>pick(o.id)}>
    <span className="debug-option-title" title={o.title}>{o.title}</span>{o.id===value&&<Check size={14}/>}
    {o.path?<WorkspacePath path={o.path}/>:o.meta&&<small><samp>{o.meta}</samp>{o.summary&&<span title={o.summary}> · {o.summary}</span>}</small>}
   </button>)}</div>{!shown.length&&<p role="status">没有匹配项</p>}
  </div>}
 </div>;
}
