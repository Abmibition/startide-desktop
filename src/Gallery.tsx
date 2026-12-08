import {useEffect,useRef,useState} from 'react';
import {ArrowUp,Camera,ChevronLeft,ChevronRight,Download,LoaderCircle,Pencil,Share2,X} from 'lucide-react';
import {Annotator,MarkOverlay,composite,maskOf} from './Annotate';
import type {Stroke} from './Annotate';
import HoldToTalk from './HoldToTalk';
import {isDesktop} from './service';
import {pickDesktopFiles} from './files';
import {RingKeyboard,RingPlus,RingVoice} from './rings';
import {imageAttachment} from './attachments';
import type {Attachment} from './types';
import {useBack} from './back';

export interface GalleryImage {id:string;src:string;alt:string}
const MAX_REFS=3;

/** 全屏看图：左右滑动切换、双击放大、底部缩略图条、顶部关闭/保存/分享 */
/** onAsk 带标注时，marked 是原图+标注合成后的图，mask 是圈选区域（改图用）；refs 是输入框里另外加的图片 */
export function Gallery({images,start,leaving,onClose,onSave,onShare,onAsk,onCamera,notify}:{images:GalleryImage[];start:number;leaving:boolean;onClose:()=>void;onSave:(src:string)=>void;onShare:(src:string)=>void;onAsk?:(img:GalleryImage,text:string,extra:{marked?:string;mask?:string|null;refs:Attachment[]})=>void;onCamera?:()=>Promise<File|null>;notify?:(text:string)=>void}){
 const [ask,setAsk]=useState(''),[annot,setAnnot]=useState(false),[voice,setVoice]=useState(false),[refs,setRefs]=useState<Attachment[]>([]),[picking,setPicking]=useState(false);
 // 标注按图片分开存：切到别的图不会把这张的标注带过去
 const [marks,setMarks]=useState<Record<string,Stroke[]>>({});
 const imgRef=useRef<HTMLImageElement|null>(null),pickRef=useRef<HTMLInputElement>(null),entry=useRef<Stroke[]>([]);
 useBack(!annot,onClose);
 // 双指缩放：记录当前按下的所有手指
 const fingers=useRef(new Map<number,{x:number;y:number}>()),pinch=useRef<{d:number;z:number;mx:number;my:number;px:number;py:number}|null>(null);
 const dist=()=>{const [a,b]=[...fingers.current.values()];return Math.hypot(a.x-b.x,a.y-b.y);};
 const mid=()=>{const [a,b]=[...fingers.current.values()];return {x:(a.x+b.x)/2,y:(a.y+b.y)/2};};
 const [index,setIndex]=useState(Math.max(0,Math.min(start,images.length-1)));
 const [dx,setDx]=useState(0),[dragging,setDragging]=useState(false),[zoom,setZoom]=useState(1),[pan,setPan]=useState({x:0,y:0});
 const down=useRef<{x:number;y:number;t:number;px:number;py:number}|null>(null),lastTap=useRef(0),strip=useRef<HTMLDivElement>(null);
 const cur=images[index];
 const strokes=cur?marks[cur.id]||[]:[];
 const setStrokes=(s:Stroke[])=>{if(cur)setMarks(m=>({...m,[cur.id]:s}));};
 const marked=strokes.length>0;
 const go=(i:number)=>{if(i<0||i>=images.length)return;setIndex(i);setZoom(1);setPan({x:0,y:0});};
 useEffect(()=>{const el=strip.current?.children[index] as HTMLElement|undefined;el?.scrollIntoView({behavior:'smooth',inline:'center',block:'nearest'});},[index]);
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='ArrowLeft')go(index-1);else if(e.key==='ArrowRight')go(index+1);else if(e.key==='Escape')onClose();};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);});
 if(!cur)return null;
 function startAnnot(){entry.current=strokes;setAnnot(true);}
 async function submit(text:string){const t=text.trim();if(!t||!onAsk)return;
  if(marked){const [m,k]=await Promise.all([composite(cur.src,strokes),maskOf(cur.src,strokes)]);onAsk(cur,t,{marked:m,mask:k,refs});}else onAsk(cur,t,{refs});
  setAsk('');setRefs([]);setMarks(m=>({...m,[cur.id]:[]}));setAnnot(false);}
 async function saveMarked(share:boolean){const src=marked?await composite(cur.src,strokes):cur.src;(share?onShare:onSave)(src);}
 async function addRefs(files:File[]){const room=MAX_REFS-refs.length;if(room<=0){notify?.(`最多再加 ${MAX_REFS} 张图片`);return;}if(files.length>room)notify?.(`最多再加 ${MAX_REFS} 张，多出的没有加入`);
  setPicking(true);try{const out:Attachment[]=[];for(const f of files.slice(0,room)){try{out.push(await imageAttachment(f));}catch(e){notify?.(e instanceof Error?e.message:String(e));}}if(out.length)setRefs(r=>[...r,...out].slice(0,MAX_REFS));}finally{setPicking(false);}}
 async function camera(){if(!onCamera)return;try{const f=await onCamera();if(f)await addRefs([f]);}catch(e){notify?.(e instanceof Error?e.message:String(e));}}
 function onDown(e:React.PointerEvent){if(annot&&fingers.current.size===0&&e.pointerType!=='mouse'){fingers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});return;}(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);fingers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(fingers.current.size===2){const m=mid();pinch.current={d:dist(),z:zoom,mx:m.x,my:m.y,px:pan.x,py:pan.y};down.current=null;setDx(0);setDragging(true);return;}
  down.current={x:e.clientX,y:e.clientY,t:Date.now(),px:pan.x,py:pan.y};setDragging(true);}
 function onMove(e:React.PointerEvent){if(fingers.current.has(e.pointerId))fingers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
  const pc=pinch.current;if(pc&&fingers.current.size>=2){const z=Math.max(1,Math.min(5,pc.z*dist()/pc.d));const m=mid();setZoom(z);setPan(z===1?{x:0,y:0}:{x:pc.px+(m.x-pc.mx),y:pc.py+(m.y-pc.my)});return;}
  const d=down.current;if(!d)return;const mx=e.clientX-d.x,my=e.clientY-d.y;
  if(zoom>1)setPan({x:d.px+mx,y:d.py+my});
  else setDx((index===0&&mx>0)||(index===images.length-1&&mx<0)?mx/3:mx);}
 function onUp(e:React.PointerEvent){fingers.current.delete(e.pointerId);
  if(pinch.current){if(fingers.current.size<2){pinch.current=null;setDragging(false);if(zoom<1.05){setZoom(1);setPan({x:0,y:0});}const left=[...fingers.current.values()][0];down.current=left?{x:left.x,y:left.y,t:0,px:pan.x,py:pan.y}:null;}return;}
  const d=down.current;down.current=null;setDragging(false);if(!d)return;
  const mx=e.clientX-d.x,my=e.clientY-d.y,quick=Date.now()-d.t<260;
  if(Math.abs(mx)<8&&Math.abs(my)<8&&quick){const now=Date.now();if(now-lastTap.current<300){setZoom(z=>z>1?1:2.2);setPan({x:0,y:0});lastTap.current=0;}else lastTap.current=now;setDx(0);return;}
  if(zoom===1){const w=window.innerWidth;if(mx<-w*.18||(quick&&mx<-40))go(index+1);else if(mx>w*.18||(quick&&mx>40))go(index-1);else if(my>120&&Math.abs(mx)<60){onClose();}}
  setDx(0);}
 const tf=`translate3d(${pan.x}px,${pan.y}px,0) scale(${zoom})`;
 const canSend=!!ask.trim()&&!picking;
 return <div className={'gallery-view'+(leaving?' leaving':'')+(annot?' annotating':'')} role="dialog" aria-modal="true" aria-label="查看图片">
  <div className="gv-top">
   <button className="gv-btn" aria-label="关闭" onClick={onClose}><X size={24}/></button>
   {images.length>1&&<span className="gv-count">{index+1} / {images.length}</span>}
   <span className="gv-actions"><button className="gv-btn gv-mark-btn" aria-label={marked?'修改标注':'标注'} onClick={startAnnot}><Pencil size={20}/>{marked&&<i className="mark-dot"/>}</button><button className="gv-btn" aria-label="保存到相册" onClick={()=>void saveMarked(false)}><Download size={22}/></button><button className="gv-btn" aria-label="分享" onClick={()=>void saveMarked(true)}><Share2 size={21}/></button></span>
  </div>
  <div className="gv-stage" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} style={{touchAction:'none'}}>
   <div className={'gv-track'+(dragging?' dragging':'')} style={{transform:`translate3d(calc(${-index*100}% + ${dx}px),0,0)`}}>
    {images.map((im,i)=><div key={im.id} className="gv-slide">{Math.abs(i-index)<=1&&<img ref={i===index?imgRef:undefined} src={im.src} alt={im.alt} draggable={false} style={i===index?{transform:tf}:undefined} className={i===index&&zoom>1?'zoomed':''}/>}{i===index&&!annot&&marked&&<MarkOverlay img={imgRef.current} strokes={strokes} transform={tf} zoomed={zoom>1}/>}</div>)}
   </div>
   {images.length>1&&index>0&&<button className="gv-nav prev" aria-label="上一张" onClick={()=>go(index-1)}><ChevronLeft size={26}/></button>}
   {images.length>1&&index<images.length-1&&<button className="gv-nav next" aria-label="下一张" onClick={()=>go(index+1)}><ChevronRight size={26}/></button>}
  </div>
  {onAsk&&!annot&&<div className="gv-composer"><div className={'composer composer-pill'+(voice?' voice-mode':'')}>
   {refs.length>0&&<div className="attachment-previews">{refs.map(a=><div key={a.id} className="attachment-preview"><img src={a.data} alt={a.name}/><span>{a.name}</span><button aria-label={'移除 '+a.name} onClick={()=>setRefs(r=>r.filter(x=>x.id!==a.id))}><X size={13}/></button></div>)}</div>}
   <div className="pill-row">
    {onCamera&&<button type="button" className="icon-button pill-cam" aria-label="拍照" title="拍照" onClick={()=>void camera()} disabled={picking||refs.length>=MAX_REFS}>{picking?<LoaderCircle size={22} className="spin"/>:<Camera size={25} strokeWidth={2.1}/>}</button>}
    <div className="pill-center" key={voice?'voice':'keyboard'}>{voice?<HoldToTalk disabled={picking} onSend={t=>{setVoice(false);void submit(t);}} onBusy={()=>{}}/>:<textarea rows={1} value={ask} onChange={e=>setAsk(e.target.value)} placeholder={marked?'说说圈出来的地方要怎么改…':'对这张图说点什么…'} aria-label="关于这张图片的问题" enterKeyHint="send" onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void submit(ask);}}}/>}</div>
    {!isDesktop&&<button type="button" className="icon-button pill-ring" aria-label={voice?'切换键盘':'切换按住说话'} title={voice?'切换键盘':'切换按住说话'} onClick={()=>setVoice(v=>!v)}><span className="pill-swap" key={voice?'k':'v'}>{voice?<RingKeyboard/>:<RingVoice/>}</span></button>}
    {!voice&&canSend?<button type="button" className="icon-button pill-send" aria-label="发送" title="发送" onClick={()=>void submit(ask)}><ArrowUp size={22} strokeWidth={2.4}/></button>:<button type="button" className="icon-button pill-ring pill-plus" aria-label="选择图片" title="选择图片" onClick={()=>{if(isDesktop)void pickDesktopFiles('image').then(addRefs).catch(error=>notify?.(String(error)));else pickRef.current?.click();}} disabled={picking||refs.length>=MAX_REFS}><RingPlus/></button>}
   </div>
  </div><input type="file" ref={pickRef} hidden multiple accept="image/*" onChange={e=>{void addRefs(Array.from(e.target.files||[]));e.target.value='';}}/></div>}
  {annot&&<Annotator img={imgRef.current} strokes={strokes} setStrokes={setStrokes} onCancel={()=>{setStrokes(entry.current);setAnnot(false);}} onDone={()=>setAnnot(false)}/>}
  {images.length>1&&!annot&&<div className="gv-strip" ref={strip}>{images.map((im,i)=><button key={im.id} className={i===index?'on':''} aria-label={'第 '+(i+1)+' 张'} onClick={()=>go(i)}><img src={im.src} alt="" draggable={false}/></button>)}</div>}
 </div>;
}
