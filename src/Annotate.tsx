import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Pencil,Circle,ArrowUpRight,Square,Eraser,Trash2,Undo2,Redo2,X,Check} from 'lucide-react';
import {useBack} from './back';

type Tool='pen'|'lasso'|'arrow'|'rect'|'eraser';
type Pt={x:number;y:number};
export interface Stroke{tool:Exclude<Tool,'eraser'>;color:string;width:number;pts:Pt[]}
const COLORS=['#ff3b30','#ffcc00','#2f80ff','#34c759','#ffffff','#111111'];
const WIDTHS=[{id:'s',w:0.004,label:'细'},{id:'m',w:0.008,label:'中'},{id:'l',w:0.014,label:'粗'}];

/** 在图片的原始分辨率上画一笔（坐标是 0~1 的相对值，导出时按原图尺寸放大，笔迹不压缩） */
function draw(g:CanvasRenderingContext2D,s:Stroke,W:number,H:number){
 const lw=s.width*Math.max(W,H);g.strokeStyle=s.color;g.fillStyle=s.color;g.lineWidth=lw;g.lineCap='round';g.lineJoin='round';
 const P=s.pts.map(p=>({x:p.x*W,y:p.y*H}));if(!P.length)return;
 g.beginPath();
 if(s.tool==='rect'){const a=P[0],b=P[P.length-1];g.strokeRect(Math.min(a.x,b.x),Math.min(a.y,b.y),Math.abs(b.x-a.x),Math.abs(b.y-a.y));return;}
 if(s.tool==='arrow'){const a=P[0],b=P[P.length-1];g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke();const ang=Math.atan2(b.y-a.y,b.x-a.x),h=lw*4;g.beginPath();g.moveTo(b.x,b.y);g.lineTo(b.x-h*Math.cos(ang-0.45),b.y-h*Math.sin(ang-0.45));g.lineTo(b.x-h*Math.cos(ang+0.45),b.y-h*Math.sin(ang+0.45));g.closePath();g.fill();return;}
 g.moveTo(P[0].x,P[0].y);for(let i=1;i<P.length-1;i++){const m={x:(P[i].x+P[i+1].x)/2,y:(P[i].y+P[i+1].y)/2};g.quadraticCurveTo(P[i].x,P[i].y,m.x,m.y);}
 if(P.length>1)g.lineTo(P[P.length-1].x,P[P.length-1].y);if(s.tool==='lasso')g.closePath();g.stroke();
}
/** 圈选：松手后自动闭合，并做一次轻微平滑 */
const smooth=(pts:Pt[])=>pts.length<5?pts:pts.map((p,i)=>{const a=pts[(i-1+pts.length)%pts.length],b=pts[(i+1)%pts.length];return {x:(a.x+p.x*2+b.x)/4,y:(a.y+p.y*2+b.y)/4};});

export async function loadImg(src:string){const im=new Image();im.src=src;await im.decode();return im;}
/** 原图 + 标注合成一张 PNG */
export async function composite(src:string,strokes:Stroke[]){const im=await loadImg(src);const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;const g=c.getContext('2d')!;g.drawImage(im,0,0);for(const s of strokes)draw(g,s,c.width,c.height);return c.toDataURL('image/png');}
/** 圈选和方框的区域做成 mask：要改的地方透明，其余不透明（OpenAI images/edits 的约定） */
export async function maskOf(src:string,strokes:Stroke[]){const areas=strokes.filter(s=>s.tool==='lasso'||s.tool==='rect');if(!areas.length)return null;
 const im=await loadImg(src);const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;const g=c.getContext('2d')!;g.fillStyle='#000';g.fillRect(0,0,c.width,c.height);g.globalCompositeOperation='destination-out';
 for(const s of areas){g.beginPath();const P=s.pts.map(p=>({x:p.x*c.width,y:p.y*c.height}));if(s.tool==='rect'){const a=P[0],b=P[P.length-1];g.rect(Math.min(a.x,b.x),Math.min(a.y,b.y),Math.abs(b.x-a.x),Math.abs(b.y-a.y));}else{g.moveTo(P[0].x,P[0].y);for(const p of P.slice(1))g.lineTo(p.x,p.y);g.closePath();}g.fill();g.lineWidth=s.width*Math.max(c.width,c.height)*2+4;g.lineJoin='round';g.stroke();}
 return c.toDataURL('image/png');}

/** 标注层：盖在看图页当前图片上。一根手指画，两根手指交给外层缩放 */
export function Annotator({img,strokes,setStrokes,onCancel,onDone}:{img:HTMLImageElement|null;strokes:Stroke[];setStrokes:(s:Stroke[])=>void;onCancel:()=>void;onDone:()=>void}){
 const [tool,setTool]=useState<Tool>('pen'),[color,setColor]=useState(COLORS[0]),[width,setWidth]=useState('m'),[redo,setRedo]=useState<Stroke[]>([]),[confirm,setConfirm]=useState(false);
 const cv=useRef<HTMLCanvasElement>(null),cur=useRef<Stroke|null>(null),pid=useRef<number|null>(null),touches=useRef(0);
 // 进入标注时的笔迹；没改动就直接退出，改过了才问要不要保存
 const entry=useRef(strokes);const changed=strokes!==entry.current;
 const leave=()=>{if(changed)setConfirm(true);else onDone();};
 useBack(true,()=>{if(confirm)setConfirm(false);else leave();});
 // 画布贴合图片在屏幕上的位置；按屏幕像素画，导出时再按原图分辨率重画
 const [box,setBox]=useState({l:0,t:0,w:0,h:0});
 useEffect(()=>{if(!img)return;const upd=()=>{const r=img.getBoundingClientRect(),p=cv.current?.parentElement?.getBoundingClientRect();if(p)setBox({l:r.left-p.left,t:r.top-p.top,w:r.width,h:r.height});};upd();const ro=new ResizeObserver(upd);ro.observe(img);const t=setInterval(upd,250);return()=>{ro.disconnect();clearInterval(t);};},[img]);
 useEffect(()=>{const c=cv.current;if(!c||!box.w)return;const dpr=window.devicePixelRatio||1;c.width=box.w*dpr;c.height=box.h*dpr;const g=c.getContext('2d')!;g.clearRect(0,0,c.width,c.height);for(const s of strokes)draw(g,s,c.width,c.height);if(cur.current)draw(g,cur.current,c.width,c.height);});
 const rel=(e:React.PointerEvent)=>{const r=cv.current!.getBoundingClientRect();return {x:Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),y:Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))};};
 const [,force]=useState(0);
 function down(e:React.PointerEvent){touches.current++;if(touches.current>1){cur.current=null;pid.current=null;force(n=>n+1);return;}e.stopPropagation();pid.current=e.pointerId;(e.target as HTMLElement).setPointerCapture(e.pointerId);
  const p=rel(e);if(tool==='eraser'){erase(p);return;}cur.current={tool,color,width:WIDTHS.find(w=>w.id===width)!.w,pts:[p]};force(n=>n+1);}
 function move(e:React.PointerEvent){if(e.pointerId!==pid.current)return;e.stopPropagation();const p=rel(e);if(tool==='eraser'){erase(p);return;}const s=cur.current;if(!s)return;if(s.tool==='rect'||s.tool==='arrow')s.pts=[s.pts[0],p];else s.pts.push(p);force(n=>n+1);}
 function up(e:React.PointerEvent){touches.current=Math.max(0,touches.current-1);if(e.pointerId!==pid.current)return;pid.current=null;const s=cur.current;cur.current=null;if(!s||s.pts.length<2){force(n=>n+1);return;}if(s.tool==='lasso')s.pts=smooth(s.pts);setStrokes([...strokes,s]);setRedo([]);}
 function erase(p:Pt){const hit=strokes.findIndex(s=>s.pts.some(q=>Math.hypot(q.x-p.x,q.y-p.y)<0.03));if(hit>=0){setStrokes(strokes.filter((_,i)=>i!==hit));setRedo([]);}}
 const tools:[Tool,React.ReactNode,string][]=[['pen',<Pencil size={19}/>,'画笔'],['lasso',<Circle size={19}/>,'圈选'],['arrow',<ArrowUpRight size={19}/>,'箭头'],['rect',<Square size={19}/>,'方框'],['eraser',<Eraser size={19}/>,'橡皮']];
 return <>
  <div className="an-top"><button onClick={leave}><X size={18}/>返回</button><span><button aria-label="撤销" disabled={!strokes.length} onClick={()=>{setRedo([...redo,strokes[strokes.length-1]]);setStrokes(strokes.slice(0,-1));}}><Undo2 size={20}/></button><button aria-label="重做" disabled={!redo.length} onClick={()=>{setStrokes([...strokes,redo[redo.length-1]]);setRedo(redo.slice(0,-1));}}><Redo2 size={20}/></button></span><button className="an-done" onClick={onDone}><Check size={18}/>完成</button></div>
  <canvas ref={cv} className="an-canvas" style={{left:box.l,top:box.t,width:box.w,height:box.h}} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}/>
  <div className="an-tools">
   <div className="an-row">{tools.map(([t,ic,l])=><button key={t} className={tool===t?'on':''} aria-label={l} onClick={()=>setTool(t)}>{ic}<small>{l}</small></button>)}<button aria-label="清除全部" disabled={!strokes.length} onClick={()=>{setRedo([]);setStrokes([]);}}><Trash2 size={19}/><small>清除</small></button></div>
   <div className="an-row an-style">{COLORS.map(c=><button key={c} className={'an-color'+(color===c?' on':'')} style={{background:c}} aria-label={'颜色 '+c} onClick={()=>{setColor(c);if(tool==='eraser')setTool('pen');}}/>)}<i/>{WIDTHS.map(w=><button key={w.id} className={'an-width'+(width===w.id?' on':'')} onClick={()=>setWidth(w.id)}><b style={{height:w.id==='s'?3:w.id==='m'?6:10}}/>{w.label}</button>)}</div>
  </div>
  {confirm&&<div className="confirm-backdrop" onClick={()=>setConfirm(false)}><div className="confirm-box" onClick={e=>e.stopPropagation()}><h3>保存标注？</h3><p>{strokes.length?'保存后标注会留在图上。在下面写上要求发送，AI 会按你圈出的地方修改这张图。':'标注已全部清除，保存后图上不再有标注。'}</p><div><button onClick={()=>{setConfirm(false);onCancel();}}>不保存</button><button className="primary" onClick={()=>{setConfirm(false);onDone();}}>保存</button></div></div></div>}
 </>;
}

/** 退出标注后，把保存的笔迹叠在图片上显示：和图片占同一个布局框、用同一个缩放平移，所以跟着图一起放大和拖动 */
export function MarkOverlay({img,strokes,transform,zoomed}:{img:HTMLImageElement|null;strokes:Stroke[];transform:string;zoomed:boolean}){
 const cv=useRef<HTMLCanvasElement>(null);
 const [box,setBox]=useState({l:0,t:0,w:0,h:0});
 useLayoutEffect(()=>{if(!img)return;const upd=()=>setBox(b=>{const n={l:img.offsetLeft,t:img.offsetTop,w:img.offsetWidth,h:img.offsetHeight};return b.l===n.l&&b.t===n.t&&b.w===n.w&&b.h===n.h?b:n;});
  upd();const ro=new ResizeObserver(upd);ro.observe(img);img.addEventListener('load',upd);return()=>{ro.disconnect();img.removeEventListener('load',upd);};},[img]);
 useEffect(()=>{const c=cv.current;if(!c||!box.w)return;const dpr=window.devicePixelRatio||1;c.width=Math.round(box.w*dpr);c.height=Math.round(box.h*dpr);const g=c.getContext('2d')!;g.clearRect(0,0,c.width,c.height);for(const s of strokes)draw(g,s,c.width,c.height);},[box,strokes,img]); // 图片元素会被替换(退出标注时 A→null→B)，尺寸不变也要重画，否则画布停在空白
 if(!img||!box.w)return null;
 return <canvas ref={cv} className={'gv-mark'+(zoomed?' zoomed':'')} aria-hidden="true" style={{left:box.l,top:box.t,width:box.w,height:box.h,transform}}/>;
}
