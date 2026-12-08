import {useEffect,useRef,useState} from 'react';

export type RightPanel='report'|'team'|'preview';
type Panel='list'|RightPanel;
const keys={list:'startide-side-w',report:'startide-report-width',team:'startide-team-width',preview:'startide-preview-width'};
const minPanel=260,mainMin=480;
const clamp=(value:number,min:number,max:number)=>Math.round(Math.min(max,Math.max(min,value)));

export function usePanelLayout(right:RightPanel|null,rail:number){
 const [viewport,setViewport]=useState(()=>window.innerWidth);
 const [saved,setSaved]=useState(()=>Object.fromEntries(Object.entries(keys).map(([key,name])=>[key,Number(localStorage.getItem(name))||0])) as Record<Panel,number>);
 useEffect(()=>{const resize=()=>setViewport(window.innerWidth);window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize);},[]);
 const available=viewport-rail,half=Math.floor(viewport/2);
 const rightDocked=!!right&&available>=mainMin+minPanel&&(right!=='preview'||viewport>1100);
 // 两侧同时占位放不下时，任务树仍可从面包屑打开。仅限制本次显示宽度，拉宽窗口后恢复各自的偏好。
 const listDocked=viewport>800&&available>=mainMin+minPanel*(rightDocked?2:1);
 const listLimit=listDocked?Math.min(half,available-mainMin-(rightDocked?minPanel:0)):half;
 const listWidth=clamp(saved.list||minPanel,minPanel,listLimit);
 const rightMax=rightDocked?Math.min(half,available-mainMin-(listDocked?listWidth:0)):half;
 const standardRight=right==='preview'?440:clamp(viewport*.21,minPanel,330);
 const rightWidth=clamp(right&&saved[right]||standardRight,minPanel,rightMax);
 const listMax=listDocked&&rightDocked?Math.min(half,available-mainMin-rightWidth):listLimit;
 function handle(panel:Panel):ResizeProps{
  const list=panel==='list',max=list?listMax:rightMax;
  function change(value:number|null,done:boolean){
   const width=value===null?0:clamp(value,Math.min(minPanel,max),max);
   setSaved(before=>({...before,[panel]:width}));
   if(done){if(width)localStorage.setItem(keys[panel],String(width));else localStorage.removeItem(keys[panel]);}
  }
  return {panel,width:list?listWidth:rightWidth,min:Math.min(minPanel,max),max,change};
 }
 return {listWidth,listDocked,rightWidth,rightDocked,reportFits:available>=mainMin+minPanel,handle};
}

type ResizeProps={panel:Panel;width:number;min:number;max:number;change:(width:number|null,done:boolean)=>void};
const labels={list:'任务树',report:'调试报告',team:'协作面板',preview:'预览'};
export function PanelResize({panel,width,min,max,change}:ResizeProps){
 const drag=useRef<{x:number;width:number;id:number}|null>(null);
 const [active,setActive]=useState(false),direction=panel==='list'?1:-1;
 function finish(e:React.PointerEvent<HTMLDivElement>,cancel=false){
  const start=drag.current;if(!start||start.id!==e.pointerId)return;
  drag.current=null;setActive(false);
  change(cancel?start.width:start.width+direction*(e.clientX-start.x),true);
  if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
 }
 return <div className={'panel-resize '+(panel==='list'?'list-resizer':panel+'-resizer')+(active?' dragging':'')} role="separator" tabIndex={0} aria-label={'拖动调整'+labels[panel]+'宽度'} aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} aria-orientation="vertical" title="拖动调整宽度，双击恢复默认"
  onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,width,id:e.pointerId};setActive(true);}}
  onPointerMove={e=>{const start=drag.current;if(start?.id===e.pointerId)change(start.width+direction*(e.clientX-start.x),false);}}
  onPointerUp={e=>finish(e)} onPointerCancel={e=>finish(e,true)} onLostPointerCapture={e=>finish(e,true)}
  onDoubleClick={()=>change(null,true)} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();change(width+direction*(e.key==='ArrowRight'?16:-16),true);}}}/>;
}
