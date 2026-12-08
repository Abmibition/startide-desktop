import {useEffect,useState} from 'react';
import {Check,Download,LoaderCircle,RefreshCw,Share2,Sparkles,Wand2,X} from 'lucide-react';
import type {Message,Provider} from './types';
import {isImageModel} from './models';

export interface DrawPrefs {provider:string; model:string; size:string; quality:string}
// 宽高都取 16 的倍数、总像素约 1~1.6MP；1:1/2:3/3:2 之外的比例需要模型支持自定义尺寸
export const SIZES=[
 {id:'1024x1024',label:'方形',ratio:'1:1',w:18,h:18},
 {id:'1152x1536',label:'竖版',ratio:'3:4',w:15,h:20},
 {id:'1024x1536',label:'竖版',ratio:'2:3',w:14,h:21},
 {id:'1008x1792',label:'手机壁纸',ratio:'9:16',w:12,h:22},
 {id:'1536x1152',label:'横版',ratio:'4:3',w:20,h:15},
 {id:'1536x1024',label:'横版',ratio:'3:2',w:21,h:14},
 {id:'1792x1008',label:'宽屏',ratio:'16:9',w:24,h:13.5},
 {id:'2016x864',label:'电影',ratio:'21:9',w:26,h:11}];
export const QUALITIES=[{id:'auto',label:'自动'},{id:'low',label:'标准'},{id:'medium',label:'精细'},{id:'high',label:'高精细'}];
export const sizeLabel=(s:string)=>{const x=SIZES.find(x=>x.id===s);return x?`${x.label} ${x.ratio}`:s;};
// dall-e-3 只能生成不能改图；其它模型交给服务商判断
export const canEdit=(model:string)=>!/dall-e-3/i.test(model);

export function loadPrefs():DrawPrefs{try{const p=JSON.parse(localStorage.getItem('startide-draw')||'{}');return {provider:String(p.provider||''),model:String(p.model||''),size:SIZES.some(s=>s.id===p.size)?p.size:'1024x1024',quality:QUALITIES.some(q=>q.id===p.quality)?p.quality:'auto'};}catch{return {provider:'',model:'',size:'1024x1024',quality:'auto'};}}
export function savePrefs(p:DrawPrefs){localStorage.setItem('startide-draw',JSON.stringify(p));}
const drawable=(ps:Provider[])=>ps.filter(p=>p.kind==='openai');
/** 接入被删或改了模型时，挑一个仍然可用的组合：优先带画图模型的 OpenAI 兼容接入 */
export function reconcile(p:DrawPrefs,providers:Provider[]):DrawPrefs{
 const list=drawable(providers);
 const prov=list.find(x=>x.id===p.provider)||list.find(x=>x.models.some(isImageModel));
 if(!prov)return {...p,provider:'',model:''};
 const model=prov.id===p.provider&&p.model?p.model:prov.models.find(isImageModel)||'';
 return {...p,provider:prov.id,model};
}
/** 生成的 PNG 动辄好几 MB，转成高质量 JPEG 再存进本机会话 */
export async function compactImage(dataUrl:string):Promise<string>{
 try{const img=new Image();img.src=dataUrl;await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const g=c.getContext('2d')!;g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0);const out=c.toDataURL('image/jpeg',.9);return out.length<dataUrl.length?out:dataUrl;}catch{return dataUrl;}
}

export function DrawSettings({providers,prefs,setPrefs,disabled,onManage}:{providers:Provider[];prefs:DrawPrefs;setPrefs:(p:DrawPrefs)=>void;disabled:boolean;onManage:()=>void}){
 const list=drawable(providers);const prov=list.find(p=>p.id===prefs.provider);
 const [custom,setCustom]=useState('');
 const imageModels=prov?prov.models.filter(isImageModel):[];
 const chips=prefs.model&&!imageModels.includes(prefs.model)?[...imageModels,prefs.model]:imageModels;
 const curSize=SIZES.find(x=>x.id===prefs.size);
 return <div className="draw-settings ds2">
  <section className="ds-card">
   <h3>模型</h3>
   {!list.length?<div className="ds-empty"><Sparkles size={18}/><span><b>还没有能画图的接入</b><small>需要 OpenAI 兼容接口（Claude 协议不支持画图）</small></span><button onClick={onManage}>去添加</button></div>:<>
    {list.length>1&&<div className="ds-provs">{list.map(p=><button key={p.id} disabled={disabled} className={p.id===prefs.provider?'on':''} onClick={()=>setPrefs({...prefs,provider:p.id,model:p.id===prefs.provider?prefs.model:p.models.find(isImageModel)||''})}>{p.name}</button>)}</div>}
    {prov&&<>{chips.length>0&&<div className="draw-chips">{chips.map(m=><button key={m} disabled={disabled} className={prefs.model===m?'on':''} onClick={()=>setPrefs({...prefs,model:m})}>{prefs.model===m&&<Check size={14}/>}{m}</button>)}</div>}
     <div className="manual-model"><input value={custom} autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={e=>setCustom(e.target.value)} placeholder={chips.length?'其它画图模型名':'填画图模型名，如 gpt-image-2'}/><button type="button" disabled={!custom.trim()||disabled} onClick={()=>{setPrefs({...prefs,model:custom.trim()});setCustom('');}}>使用</button></div></>}
   </>}
  </section>
  <section className="ds-card">
   <h3>画面比例<span>{curSize?curSize.label+' '+curSize.ratio:''}</span></h3>
   <div className="draw-sizes ds-sizes">{SIZES.map(s=><button key={s.id} disabled={disabled} className={prefs.size===s.id?'on':''} aria-label={s.label+' '+s.ratio} onClick={()=>setPrefs({...prefs,size:s.id})}><span className="ratio-box"><i style={{width:s.w*0.85,height:s.h*0.85}}/></span><small>{s.ratio}</small></button>)}</div>
  </section>
  <section className="ds-card">
   <h3>画质<span>越高越慢，部分模型按画质计费</span></h3>
   <div className="draw-seg">{QUALITIES.map(q=><button key={q.id} disabled={disabled} className={prefs.quality===q.id?'on':''} onClick={()=>setPrefs({...prefs,quality:q.id})}>{q.label}</button>)}</div>
  </section>
  <p className="ds-note">每张图单独计费，失败不重试 · 带一张图发送就是改图</p>
 </div>;
}

export function DrawPending({since}:{since:number}){
 const [now,setNow]=useState(Date.now());useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t);},[]);
 const s=Math.max(0,Math.floor((now-since)/1000));
 return <div className="draw-pending" role="status"><div className="draw-canvas"><span className="draw-shine"/><Wand2 size={26}/></div><div><b>正在画图…</b><small>{s} 秒 · 通常需要 30–90 秒，请不要离开</small></div></div>;
}

export function DrawResult({m,onOpen,onSave,onShare,onAgain,busy}:{m:Message;onOpen:()=>void;onSave:()=>void;onShare:()=>void;onAgain:()=>void;busy:boolean}){
 const d=m.draw!;if(!d.image)return null;
 const [w,h]=d.size.split('x').map(Number);
 return <div className="draw-result">
  <button className="draw-image" style={{aspectRatio:`${w}/${h}`}} onClick={onOpen} aria-label="查看大图"><img src={d.image} alt={d.prompt}/></button>
  <div className="draw-meta"><Sparkles size={13}/><span>{d.edit?'改图':'画图'} · {sizeLabel(d.size)} · {QUALITIES.find(q=>q.id===d.quality)?.label||d.quality}</span></div>
  {d.revised&&<details className="draw-revised"><summary>模型优化后的描述</summary><p>{d.revised}</p></details>}
  <div className="message-actions draw-actions">
   <button onClick={onSave}><Download size={16}/>保存</button><button onClick={onShare}><Share2 size={16}/>分享</button><button onClick={onAgain} disabled={busy}><RefreshCw size={15}/>再画一张</button>
  </div>
 </div>;
}

export function ImageViewer({src,alt,leaving,onClose,onSave,onShare}:{src:string;alt:string;leaving:boolean;onClose:()=>void;onSave:()=>void;onShare:()=>void}){
 return <div className={'viewer'+(leaving?' leaving':'')} role="dialog" aria-modal="true" aria-label="查看图片" onClick={onClose}>
  <button className="viewer-close" aria-label="关闭" onClick={onClose}><X size={22}/></button>
  <img src={src} alt={alt} onClick={e=>e.stopPropagation()}/>
  <div className="viewer-bar" onClick={e=>e.stopPropagation()}><button onClick={onSave}><Download size={18}/>保存到相册</button><button onClick={onShare}><Share2 size={18}/>分享</button></div>
 </div>;
}
