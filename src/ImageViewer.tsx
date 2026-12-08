import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowUp,Check,ChevronDown,ChevronLeft,ChevronRight,Download,Eraser,ExternalLink,GripVertical,Lock,MessageSquarePlus,PanelRight,Pencil,Scaling,Unlock,Wand2,X} from 'lucide-react';
import {Annotator,MarkOverlay,composite,loadImg,maskOf} from './Annotate';
import type {Stroke} from './Annotate';
import type {GalleryImage} from './Gallery';
import {useBack} from './back';

type Tool=null|'annotate'|'comment'|'erase'|'resize';
const ZOOMS=[0.25,0.5,1,1.5,2,3,4];
/** 桌面看图：缩放平移、标注、评论、移除背景、擦除与调整大小 */
export function ImageViewer({images,start,onClose,onSave,onSide,onOpenExternal,onComment,onEdit,notify}:{images:GalleryImage[];start:number;onClose:()=>void;onSave:(src:string,name:string)=>void;onSide:(img:GalleryImage)=>void;onOpenExternal:(src:string,name:string)=>void;onComment:(img:GalleryImage,text:string,marked?:string,mask?:string|null)=>void;onEdit:(img:GalleryImage,prompt:string,mask:string|null,marked?:string,note?:string)=>void;notify:(t:string)=>void}){
 const [index,setIndex]=useState(Math.max(0,Math.min(start,images.length-1)));const cur=images[index];
 const [tool,setTool]=useState<Tool>(null),[menu,setMenu]=useState(false);
 const [marks,setMarks]=useState<Record<string,Stroke[]>>({});const strokes=cur?marks[cur.id]||[]:[];const entry=useRef<Stroke[]>([]);
 const stage=useRef<HTMLDivElement>(null),img=useRef<HTMLImageElement>(null);const [imgEl,setImgEl]=useState<HTMLImageElement|null>(null);
 const [natural,setNatural]=useState({w:0,h:0}),[box,setBox]=useState({w:0,h:0});
 const [zoom,setZoom]=useState<number|'fit'>('fit'),[pan,setPan]=useState({x:0,y:0});
 const fit=natural.w&&box.w?Math.min(1,(box.w-96)/natural.w,(box.h-150)/natural.h):1;const scale=zoom==='fit'?fit:zoom;
 useBack(!tool,onClose);
 useBack(tool==='comment'||tool==='erase'||tool==='resize',()=>setTool(null));
 useLayoutEffect(()=>{const el=stage.current;if(!el)return;const upd=()=>setBox({w:el.clientWidth,h:el.clientHeight});upd();const ro=new ResizeObserver(upd);ro.observe(el);return()=>ro.disconnect();},[]);
 const go=(i:number)=>{if(i<0||i>=images.length||tool)return;setIndex(i);setZoom('fit');setPan({x:0,y:0});setNatural({w:0,h:0});};
 const setScale=(s:number|'fit',anchor?:{x:number;y:number})=>{if(s==='fit'){setZoom('fit');setPan({x:0,y:0});return;}const next=Math.max(0.05,Math.min(8,s));if(anchor){const f=next/scale;setPan(p=>({x:anchor.x-(anchor.x-p.x)*f,y:anchor.y-(anchor.y-p.y)*f}));}setZoom(next);};
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(tool||(e.target as HTMLElement)?.closest?.('input,textarea'))return;if(e.key==='ArrowLeft')go(index-1);else if(e.key==='ArrowRight')go(index+1);else if(e.key==='+'||e.key==='=')setScale(scale*1.25);else if(e.key==='-')setScale(scale/1.25);else if(e.key==='0')setScale('fit');};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);});
 const drag=useRef<{x:number;y:number;px:number;py:number}|null>(null);
 const wheel=(e:React.WheelEvent)=>{if(tool==='annotate'||tool==='erase')return;const r=stage.current!.getBoundingClientRect();setScale(scale*(e.deltaY<0?1.12:1/1.12),{x:e.clientX-r.left-r.width/2,y:e.clientY-r.top-r.height/2});};
 const down=(e:React.PointerEvent)=>{if(tool==='annotate'||tool==='erase'||e.button!==0||(e.target as HTMLElement).closest('button,input,textarea,.iv-float'))return;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);drag.current={x:e.clientX,y:e.clientY,px:pan.x,py:pan.y};};
 const move=(e:React.PointerEvent)=>{const d=drag.current;if(!d)return;setPan({x:d.px+e.clientX-d.x,y:d.py+e.clientY-d.y});};
 const up=()=>{drag.current=null;};
 if(!cur)return null;
 const marked=strokes.length>0;const transform=`translate(-50%,-50%) translate(${pan.x}px,${pan.y}px)`;
 const pct=Math.round(scale*100)+'%';
 async function current(){return marked?composite(cur.src,strokes):cur.src;}
 function startTool(t:Tool){if(t==='annotate'){entry.current=strokes;setZoom('fit');setPan({x:0,y:0});}if(t==='erase'){setZoom('fit');setPan({x:0,y:0});}setTool(tool===t?null:t);}
 return <div className="image-viewer" role="dialog" aria-modal="true" aria-label={'查看图片 '+cur.alt}>
  <div className="iv-top">
   <span className="iv-title"><b title={cur.alt}>{cur.alt||'图片'}</b>{images.length>1&&<small>{index+1} / {images.length}</small>}{natural.w>0&&<small>{natural.w} × {natural.h}</small>}</span>
   <span className="iv-actions">
    <span className="iv-zoom"><button type="button" className="iv-pill" aria-haspopup="menu" aria-expanded={menu} onClick={()=>setMenu(v=>!v)}>{zoom==='fit'?'适应 · '+pct:pct}<ChevronDown size={14}/></button>{menu&&<div className="iv-menu" role="menu" onMouseLeave={()=>setMenu(false)}><button role="menuitem" onClick={()=>{setScale('fit');setMenu(false);}}>适应窗口</button>{ZOOMS.map(z=><button role="menuitem" key={z} className={zoom===z?'on':''} onClick={()=>{setScale(z);setPan({x:0,y:0});setMenu(false);}}>{Math.round(z*100)}%</button>)}</div>}</span>
    <button type="button" className="iv-pill" title="用默认程序打开" onClick={()=>void current().then(src=>onOpenExternal(src,cur.alt))}><ExternalLink size={15}/>打开</button>
    <button type="button" className="iv-pill" aria-label="下载图片" title={marked?'下载（含标注）':'下载'} onClick={()=>void current().then(src=>onSave(src,cur.alt))}><Download size={15}/></button>
    <button type="button" className="iv-pill" title="在侧面板中打开" onClick={()=>onSide(cur)}><PanelRight size={15}/>在侧面板中打开</button>
    <button type="button" className="iv-pill iv-close" aria-label="关闭" title="关闭（Esc）" onClick={onClose}><X size={17}/></button>
   </span>
  </div>
  <div className={'iv-stage'+(drag.current?' dragging':'')} ref={stage} onWheel={wheel} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={e=>{if(tool||(e.target as HTMLElement).closest('button,.iv-float'))return;const r=stage.current!.getBoundingClientRect();setScale(zoom==='fit'?Math.max(1,fit*2):'fit',{x:e.clientX-r.left-r.width/2,y:e.clientY-r.top-r.height/2});}}>
   <img key={cur.id} ref={el=>{img.current=el;if(el!==imgEl)setImgEl(el);}} src={cur.src} alt={cur.alt} draggable={false} onLoad={e=>setNatural({w:e.currentTarget.naturalWidth,h:e.currentTarget.naturalHeight})} style={{width:natural.w?natural.w*scale:undefined,height:natural.h?natural.h*scale:undefined,transform,visibility:natural.w?'visible':'hidden'}}/>
   {marked&&tool!=='annotate'&&<MarkOverlay img={imgEl} strokes={strokes} transform={transform} zoomed={false}/>}
   {tool==='erase'&&imgEl&&<EraseLayer img={imgEl} src={cur.src} onCancel={()=>setTool(null)} onApply={(mask,prompt,markedImg,note)=>{setTool(null);onEdit(cur,prompt,mask,markedImg,note);}} notify={notify}/>}
   {images.length>1&&!tool&&index>0&&<button type="button" className="iv-nav prev" aria-label="上一张" onClick={()=>go(index-1)}><ChevronLeft size={22}/></button>}
   {images.length>1&&!tool&&index<images.length-1&&<button type="button" className="iv-nav next" aria-label="下一张" onClick={()=>go(index+1)}><ChevronRight size={22}/></button>}
   {tool==='annotate'&&<Annotator img={imgEl} strokes={strokes} setStrokes={s=>setMarks(m=>({...m,[cur.id]:s}))} onCancel={()=>{setMarks(m=>({...m,[cur.id]:entry.current}));setTool(null);}} onDone={()=>setTool(null)}/>}
  </div>
  {tool==='comment'&&<CommentBox marked={marked} onCancel={()=>setTool(null)} onSend={text=>void Promise.all([current(),marked?maskOf(cur.src,strokes):Promise.resolve(null)]).then(([src,mask])=>{setTool(null);onComment(cur,text,marked?src:undefined,mask);setMarks(m=>({...m,[cur.id]:[]}));})}/>}
  {tool==='resize'&&natural.w>0&&<ResizeBox natural={natural} onCancel={()=>setTool(null)} onSave={(w,h)=>void resized(cur.src,w,h).then(src=>{setTool(null);onSave(src,cur.alt.replace(/(\.[a-z0-9]+)?$/i,`-${w}x${h}.png`));}).catch(error=>notify(String(error)))}/>}
  {tool!=='annotate'&&tool!=='erase'&&<div className="iv-toolbar iv-float" role="toolbar" aria-label="图片工具"><GripVertical size={15} className="iv-grip"/>
   <button type="button" className={marked?'on':''} onClick={()=>startTool('annotate')}><Pencil size={15}/>标注{marked&&<i className="mark-dot"/>}</button>
   <button type="button" className={tool==='comment'?'on':''} onClick={()=>startTool('comment')}><MessageSquarePlus size={15}/>添加评论</button>
   <button type="button" title="使用画图接入去除背景，生成新图片" onClick={()=>onEdit(cur,'移除这张图片的背景，只保留主体，背景改为纯白色，主体的形状、颜色和细节保持不变。',null)}><Wand2 size={15}/>移除背景</button>
   <button type="button" title="涂抹要去掉的区域，由画图接入补全" onClick={()=>startTool('erase')}><Eraser size={15}/>擦除</button>
   <button type="button" className={tool==='resize'?'on':''} onClick={()=>startTool('resize')}><Scaling size={15}/>调整大小</button>
  </div>}
 </div>;
}
async function resized(src:string,w:number,h:number){const im=await loadImg(src);const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d')!;g.imageSmoothingQuality='high';g.drawImage(im,0,0,w,h);return c.toDataURL('image/png');}
function CommentBox({marked,onCancel,onSend}:{marked:boolean;onCancel:()=>void;onSend:(text:string)=>void}){
 const [text,setText]=useState('');
 return <div className="iv-comment iv-float"><textarea autoFocus rows={2} value={text} onChange={e=>setText(e.target.value)} placeholder={marked?'说说标注处的问题，带标注的图片会发到当前对话…':'对这张图片说点什么，图片会发到当前对话…'} aria-label="图片评论" onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(text.trim())onSend(text.trim());}if(e.key==='Escape'){e.stopPropagation();onCancel();}}}/><div><button type="button" onClick={onCancel}>取消</button><button type="button" className="primary" disabled={!text.trim()} onClick={()=>onSend(text.trim())}><ArrowUp size={15}/>发送</button></div></div>;
}
function ResizeBox({natural,onCancel,onSave}:{natural:{w:number;h:number};onCancel:()=>void;onSave:(w:number,h:number)=>void}){
 const [w,setW]=useState(natural.w),[h,setH]=useState(natural.h),[lock,setLock]=useState(true);const ratio=natural.h/natural.w;
 const ok=w>=1&&h>=1&&w<=8192&&h<=8192;
 const setWidth=(v:number)=>{setW(v);if(lock)setH(Math.max(1,Math.round(v*ratio)));};const setHeight=(v:number)=>{setH(v);if(lock)setW(Math.max(1,Math.round(v/ratio)));};
 return <div className="iv-resize iv-float" role="dialog" aria-label="调整图片大小"><b>调整大小</b><div className="iv-resize-row"><label>宽<input type="number" min={1} max={8192} value={w} onChange={e=>setWidth(Math.round(Number(e.target.value)||0))}/></label><button type="button" aria-label={lock?'解除比例锁定':'锁定比例'} title={lock?'已锁定比例':'未锁定比例'} onClick={()=>setLock(v=>!v)}>{lock?<Lock size={14}/>:<Unlock size={14}/>}</button><label>高<input type="number" min={1} max={8192} value={h} onChange={e=>setHeight(Math.round(Number(e.target.value)||0))}/></label><span>像素</span></div><div className="iv-resize-presets">{[0.25,0.5,0.75,2].map(f=><button type="button" key={f} onClick={()=>{setW(Math.max(1,Math.round(natural.w*f)));setH(Math.max(1,Math.round(natural.h*f)));setLock(true);}}>{Math.round(f*100)}%</button>)}<button type="button" onClick={()=>{setW(natural.w);setH(natural.h);}}>原始</button></div><small>原图 {natural.w} × {natural.h}，本机缩放后另存为 PNG，原图不变。</small><div className="iv-resize-actions"><button type="button" onClick={onCancel}>取消</button><button type="button" className="primary" disabled={!ok} onClick={()=>onSave(w,h)}><Check size={15}/>另存为</button></div></div>;
}
/** 擦除：在图片上涂抹，生成 OpenAI images/edits 约定的蒙版（要改的区域透明） */
function EraseLayer({img,src,onCancel,onApply,notify}:{img:HTMLImageElement;src:string;onCancel:()=>void;onApply:(mask:string,prompt:string,marked:string,note:string)=>void;notify:(t:string)=>void}){
 const cv=useRef<HTMLCanvasElement>(null);const [box,setBox]=useState({l:0,t:0,w:0,h:0});const [size,setSize]=useState(36);const strokes=useRef<{x:number;y:number;r:number}[][]>([]);const curr=useRef<{x:number;y:number;r:number}[]|null>(null);const [count,setCount]=useState(0);const [hint,setHint]=useState('');
 useEffect(()=>{const upd=()=>{const r=img.getBoundingClientRect(),p=cv.current?.parentElement?.getBoundingClientRect();if(p)setBox({l:r.left-p.left,t:r.top-p.top,w:r.width,h:r.height});};upd();const ro=new ResizeObserver(upd);ro.observe(img);return()=>ro.disconnect();},[img]);
 const paint=()=>{const c=cv.current;if(!c||!box.w)return;const dpr=window.devicePixelRatio||1;if(c.width!==Math.round(box.w*dpr)){c.width=Math.round(box.w*dpr);c.height=Math.round(box.h*dpr);}const g=c.getContext('2d')!;g.clearRect(0,0,c.width,c.height);g.fillStyle='rgba(255,59,48,.45)';g.strokeStyle='rgba(255,59,48,.45)';g.lineCap='round';g.lineJoin='round';for(const s of [...strokes.current,...(curr.current?[curr.current]:[])]){if(!s.length)continue;g.lineWidth=s[0].r*2*c.width;g.beginPath();g.moveTo(s[0].x*c.width,s[0].y*c.height);for(const p of s.slice(1))g.lineTo(p.x*c.width,p.y*c.height);if(s.length===1){g.arc(s[0].x*c.width,s[0].y*c.height,s[0].r*c.width,0,Math.PI*2);g.fill();}else g.stroke();}};
 useEffect(paint);
 const rel=(e:React.PointerEvent)=>{const r=cv.current!.getBoundingClientRect();return {x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height,r:size/2/r.width};};
 async function apply(){if(!strokes.current.length){notify('先涂抹要擦除的区域');return;}const im=await loadImg(src);const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;const g=c.getContext('2d')!;g.fillStyle='#000';g.fillRect(0,0,c.width,c.height);g.globalCompositeOperation='destination-out';g.lineCap='round';g.lineJoin='round';
  for(const s of strokes.current){g.lineWidth=s[0].r*2*c.width;g.beginPath();g.moveTo(s[0].x*c.width,s[0].y*c.height);for(const p of s.slice(1))g.lineTo(p.x*c.width,p.y*c.height);if(s.length===1){g.arc(s[0].x*c.width,s[0].y*c.height,s[0].r*c.width,0,Math.PI*2);g.fill();}else g.stroke();}
  // 很多中转接口会忽略 mask，所以再给一张看得见红色涂抹的图，模型才知道擦哪里
  const v=document.createElement('canvas');v.width=c.width;v.height=c.height;const h=v.getContext('2d')!;h.drawImage(im,0,0);h.strokeStyle=h.fillStyle='#ff1f1f';h.lineCap='round';h.lineJoin='round';
  for(const s of strokes.current){h.lineWidth=s[0].r*2*v.width;h.beginPath();h.moveTo(s[0].x*v.width,s[0].y*v.height);for(const p of s.slice(1))h.lineTo(p.x*v.width,p.y*v.height);if(s.length===1){h.arc(s[0].x*v.width,s[0].y*v.height,s[0].r*v.width,0,Math.PI*2);h.fill();}else h.stroke();}
  // 涂抹用不透明纯红盖住原内容：半透明时模型看得见底下的字，只会去掉红色再把字照原样画回来
  onApply(c.toDataURL('image/png'),'去掉图中纯红色色块盖住的内容'+(hint.trim()?'（'+hint.trim()+'）':''),v.toDataURL('image/png'),'图中纯红色色块是要清除的区域，它盖住的原有文字、图形都要彻底删掉：用色块四周的背景（颜色、纹理、光影）把这块补成干净自然的样子，就像那里本来什么都没有；不要在这里重新写出或猜测任何文字；色块以外的部分保持原样；最终图片里不能有红色。');}
 return <><canvas ref={cv} className="iv-erase" style={{left:box.l,top:box.t,width:box.w,height:box.h,cursor:`url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}'><circle cx='${size/2}' cy='${size/2}' r='${size/2-1}' fill='none' stroke='black' stroke-width='1.5'/></svg>`)}") ${size/2} ${size/2}, crosshair`}} onPointerDown={e=>{e.stopPropagation();(e.target as HTMLElement).setPointerCapture(e.pointerId);curr.current=[rel(e)];paint();}} onPointerMove={e=>{if(!curr.current)return;curr.current.push(rel(e));paint();}} onPointerUp={()=>{if(curr.current){strokes.current.push(curr.current);curr.current=null;setCount(strokes.current.length);}}}/>
  <div className="iv-erase-bar iv-float"><span>涂抹要擦除的区域</span><label>笔刷<input type="range" min={8} max={120} value={size} onChange={e=>setSize(Number(e.target.value))}/></label><input className="iv-erase-hint" value={hint} onChange={e=>setHint(e.target.value)} placeholder="补充说明（可选）"/><button type="button" disabled={!count} onClick={()=>{strokes.current.pop();setCount(strokes.current.length);}}>撤销</button><button type="button" onClick={onCancel}>取消</button><button type="button" className="primary" disabled={!count} onClick={()=>void apply()}><Eraser size={14}/>擦除</button></div></>;
}
