import {useMemo,useRef,useState} from 'react';
import {Check,Download,FileUp,LoaderCircle,Share2,X} from 'lucide-react';
import {api,isNative,isDesktop} from './service';
import {shareFile} from './desktop';
import {pickDesktopFiles} from './files';
import {friendlyError} from './protocol';
import {safeName,writeChatArchiveEntry} from './exportMd';
import {useBack} from './back';
import type {Chat} from './types';

export const fmtMB=(n:number)=>n<1024*1024?(n/1024).toFixed(n<10240?1:0)+' KB':(n/1048576).toFixed(n<104857600?1:0)+' MB';
const dataBytes=(u?:string)=>u?Math.round((u.length-u.indexOf(',')-1)*0.75):0;
function Switch({on,onChange,label}:{on:boolean;onChange:(b:boolean)=>void;label:string}){return <button type="button" role="switch" aria-checked={on} aria-label={label} className={'switch'+(on?' on':'')} onClick={()=>onChange(!on)}><i/></button>;}
export {Switch};
function Sheet({title,onClose,children,busy=false}:{title:string;onClose:()=>void;children:React.ReactNode;busy?:boolean}){
 useBack(true,()=>{if(!busy)onClose();});
 return <div className="overlay data-overlay" onClick={()=>{if(!busy)onClose();}}><section className="sheet data-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={e=>e.stopPropagation()}><div className="sheet-handle"/><div className="sheet-header"><h2>{title}</h2><button type="button" className="icon-button" aria-label="关闭" disabled={busy} onClick={onClose}><X size={21}/></button></div>{children}</section></div>;
}

// ===== 清理缓存（第 14 条）=====
export function CacheSheet({size,onClose,onCleared,blocked}:{size:{web:number;temp:number};onClose:()=>void;onCleared:(freed:number)=>void;blocked:string}){
 const [web,setWeb]=useState(true),[temp,setTemp]=useState(true),[busy,setBusy]=useState(false),[err,setErr]=useState('');
 const total=(web?size.web:0)+(temp?size.temp:0);
 async function run(){if(blocked){setErr(blocked);return;}setBusy(true);setErr('');try{const {freed}=await api.clearCache({web,temp});onCleared(freed);}catch(e){setErr(friendlyError(e));}finally{setBusy(false);}}
 const row=(on:boolean,set:(b:boolean)=>void,name:string,n:number,hint:string)=><button type="button" className={'check-row'+(on?' on':'')} onClick={()=>set(!on)}><span className="check-box">{on&&<Check size={13}/>}</span><span className="check-text"><b>{name}<em>{fmtMB(n)}</em></b><small>{hint}</small></span></button>;
 return <Sheet title="清理缓存" onClose={onClose} busy={busy}>
  {row(web,setWeb,'网页与代码运行缓存',size.web,'清理后，再运行 Python 代码时需要重新下载用到的库')}
  {row(temp,setTemp,'安装包与临时文件',size.temp,'下载的更新包、拍照和导出时留下的临时文件')}
  <p className="sheet-note">不会删除对话记录、API 接入和 Key、设置</p>
  {err&&<p className="provider-error">{err}</p>}
  <button type="button" className="provider-save" disabled={busy||!total} onClick={()=>void run()}>{busy?<LoaderCircle size={17} className="spin"/>:null}清理（共 {fmtMB(total)}）</button>
 </Sheet>;
}

// ===== 导出全部对话（第 17 条）=====
type Phase={kind:'setup'}|{kind:'run';done:number;total:number;title:string;pct:number}|{kind:'done';name:string;size:number;uri:string};
export function ExportSheet({chats,me,onClose,notify,single=false}:{single?:boolean;chats:Chat[];me:string;onClose:()=>void;notify:(s:string)=>void}){
 const archived=chats.filter(c=>c.archived).length;
 const [withArchived,setWithArchived]=useState(true),[withImages,setWithImages]=useState(true),[phase,setPhase]=useState<Phase>({kind:'setup'});
 const cancel=useRef(false);
 const list=useMemo(()=>chats.filter(c=>withArchived||!c.archived).sort((a,b)=>b.updatedAt-a.updatedAt),[chats,withArchived]);
 const msgs=list.reduce((n,c)=>n+c.messages.length,0);
 const est=useMemo(()=>{let n=0;for(const c of list)for(const m of c.messages){n+=m.content.length*1.5+200;if(withImages){n+=dataBytes(m.draw?.image);for(const a of m.attachments||[])if(a.kind==='image')n+=dataBytes(a.data);}}return n*0.85;},[list,withImages]);
 const day=(n:number)=>{const d=new Date(n);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
 const stamp=day(Date.now()).replace(/-/g,'');
 async function run(){
  cancel.current=false;const {default:JSZip}=await import('jszip');const zip=new JSZip();const root=`StarTide-对话备份-${stamp}`;const dir=zip.folder(root)!;
  const usedMd=new Set<string>(),usedImg=new Set<string>(),rows:string[]=[];
  for(let i=0;i<list.length;i++){
   if(cancel.current){setPhase({kind:'setup'});return;}
   const c=list[i];setPhase({kind:'run',done:i+1,total:list.length,title:c.title,pct:Math.round(i/list.length*80)});
   const name=safeName(`${day(c.updatedAt)} ${c.title}`,usedMd,'.md');
   await writeChatArchiveEntry(dir,c,me,name,withImages,usedImg);
   rows.push(`| ${day(c.updatedAt)} | ${c.title.replace(/\|/g,'\\|')}${c.archived?'（已归档）':''} | ${c.messages.length} | ${c.model||''} |`);
   await new Promise(r=>setTimeout(r,0)); // 让出主线程，免得界面卡住
  }
  dir.file('目录.md',[`# StarTide 对话备份`,'',`导出时间：${new Date().toLocaleString('zh-CN',{hour12:false})}　共 ${list.length} 个对话`,'','| 日期 | 标题 | 消息数 | 模型 |','|---|---|---|---|',...rows,''].join('\n'));
  const data=await zip.generateAsync({type:'uint8array',compression:'DEFLATE',compressionOptions:{level:6}},m=>{setPhase(p=>p.kind==='run'?{...p,pct:80+Math.round(m.percent*0.15)}:p);});
  if(cancel.current){setPhase({kind:'setup'});return;}
  const name=`${root}.zip`;let uri='',size=0;const CH=3*1024*1024;
  for(let off=0;off<data.length;off+=CH){let bin='';const part=data.subarray(off,off+CH);for(let j=0;j<part.length;j+=0x8000)bin+=String.fromCharCode(...part.subarray(j,j+0x8000));
   const r=await api.writeExport({name,base64:btoa(bin),append:off>0});uri=r.uri;size=r.size;setPhase(p=>p.kind==='run'?{...p,pct:95+Math.round(off/data.length*5)}:p);}
  setPhase({kind:'done',name,size,uri});
 }
 const close=()=>{cancel.current=true;void api.deleteExport();onClose();};
 const busy=phase.kind==='run';
 return <Sheet title={single?"导出当前会话":"导出全部对话"} onClose={close} busy={false}>
  {phase.kind==='setup'&&<>
   <p className="sheet-note compact">每个对话存成一个 Markdown 文件，打包成一个 zip</p>
   <div className="caps-row"><span><b>包含已归档对话</b><small>{archived} 个</small></span><Switch on={withArchived} onChange={setWithArchived} label="包含已归档对话"/></div>
   <div className="caps-row"><span><b>包含图片</b><small>对话里的图片放进 images 文件夹，文件会大一些</small></span><Switch on={withImages} onChange={setWithImages} label="包含图片"/></div>
   <div className="export-stat"><span>共 {list.length} 个对话 · {msgs} 条消息</span><b>约 {fmtMB(est)}</b></div>
   <button type="button" className="provider-save" disabled={!list.length} onClick={()=>void run().catch(e=>{notify(friendlyError(e));setPhase({kind:'setup'});})}><Download size={17}/>导出</button>
   <p className="sheet-note">导出的文件只在你选择的位置保存，不会上传。API Key 不会导出。</p>
  </>}
  {busy&&phase.kind==='run'&&<div className="export-run"><p>第 {phase.done} / {phase.total} 个：{phase.title}</p><div className="progress"><i style={{width:phase.pct+'%'}}/></div><b>{phase.pct}%</b><button type="button" className="provider-delete" onClick={()=>{cancel.current=true;}}>取消</button></div>}
  {phase.kind==='done'&&<div className="export-run"><p className="export-ok"><Check size={18}/>导出完成</p><small>{phase.name} · {fmtMB(phase.size)}</small>
   <div className="export-btns"><button type="button" className="provider-save" onClick={()=>void api.saveExport({name:phase.name}).then(result=>{if(result.saved)notify('已保存');}).catch(e=>{if(!/取消/.test(String(e)))notify(friendlyError(e));})}><Download size={17}/>保存到文件</button>
   <button type="button" className="provider-probe" onClick={()=>void (async()=>{if(!isNative){notify('分享请在安卓 App 中使用');return;}await shareFile(phase.uri,'分享对话备份');if(isDesktop)notify('备份文件已复制，可粘贴到聊天软件');})().catch(e=>{if(!/cancel|取消/i.test(String(e)))notify(friendlyError(e));})}><Share2 size={16}/>分享…</button></div></div>}
 </Sheet>;
}

// ===== 导入历史对话 =====
// 读「导出全部对话」的 zip（含图片）或单个对话导出的 .md；旧版 awen 导出的也能读。按标题+消息数+首尾时间去重
type ImportPhase={kind:'setup'}|{kind:'read';file:string}|{kind:'ready';found:Chat[];dup:number;bad:string[];sources:string[]}|{kind:'done';n:number};
const SOURCE_NAME:Record<string,string>={chatgpt:'ChatGPT',claude:'Claude'};
const IMG_MIME:Record<string,string>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif'};
export function ImportSheet({chats,me,onImport,onClose,notify}:{chats:Chat[];me:string;onImport:(c:Chat[])=>void;onClose:()=>void;notify:(s:string)=>void}){
 const [phase,setPhase]=useState<ImportPhase>({kind:'setup'});const pick=useRef<HTMLInputElement>(null);
 async function read(files:File[]){
  const {parseChatMarkdown,readChatArchiveEntry,chatKey,resolvePath}=await import('./importMd');const {parseExternalExport}=await import('./importExternal');const sources=new Set<string>();
  const have=new Set(chats.map(chatKey)),found:Chat[]=[],bad:string[]=[];let dup=0;
  const add=(c:Chat|null,name:string)=>{if(!c){bad.push(name);return;}const k=chatKey(c);if(have.has(k)){dup++;return;}have.add(k);found.push(c);};
  for(const f of files){setPhase({kind:'read',file:f.name});
   if(/\.zip$/i.test(f.name)){
    const {default:JSZip}=await import('jszip');let zip;try{zip=await JSZip.loadAsync(f);}catch{bad.push(f.name);continue;}
    const images=new Map<string,string>();
    for(const [path,e] of Object.entries(zip.files)){const ext=path.split('.').pop()!.toLowerCase();if(e.dir||!IMG_MIME[ext]||!/(^|\/)images\//.test(path))continue;images.set(path,`data:${IMG_MIME[ext]};base64,`+await e.async('base64'));}
    const jsons=Object.values(zip.files).filter(e=>!e.dir&&/(^|\/)conversations(-\d+)?\.json$/i.test(e.name));let external=false;
    for(const e of jsons){const result=parseExternalExport(await e.async('string'));if(!result)continue;external=true;sources.add(result.source);for(const c of result.chats){add(c,c.title);await new Promise(r=>setTimeout(r,0));}}
    if(external)continue;
    const mds=Object.values(zip.files).filter(e=>!e.dir&&/\.(md|markdown)$/i.test(e.name)&&!/(^|\/)目录\.md$/.test(e.name));
    if(!mds.length){bad.push(f.name);continue;}
    for(const e of mds){const text=await e.async('string');add(await readChatArchiveEntry(zip,e.name,text,{me,archived:/(^|\/)已归档\//.test(e.name),image:rel=>images.get(resolvePath(e.name,rel))}),e.name.split('/').pop()!);await new Promise(r=>setTimeout(r,0));}
   }else if(/\.json$/i.test(f.name)){const result=parseExternalExport(await f.text());if(!result){bad.push(f.name);continue;}sources.add(result.source);for(const c of result.chats)add(c,c.title);}
   else if(/\.(md|markdown|txt)$/i.test(f.name)){add(parseChatMarkdown(await f.text(),{me}),f.name);}
   else bad.push(f.name);
  }
  found.sort((a,b)=>b.updatedAt-a.updatedAt);setPhase({kind:'ready',found,dup,bad,sources:[...sources]});
 }
 const busy=phase.kind==='read';
 return <Sheet title="导入历史对话" onClose={onClose} busy={busy}>
  {phase.kind==='setup'&&<>
   <p className="sheet-note compact">选择「导出全部对话」得到的 zip，或者单个对话导出的 .md 文件（可以多选）。旧版 awen 导出的也可以。</p>
   <p className="sheet-note compact">也可以导入 <b>ChatGPT</b> 和 <b>Claude</b> 的官方导出：ChatGPT 在「设置 → 数据控制 → 导出数据」，Claude 在「Settings → Privacy → Export data」，收到邮件后下载 zip，直接选这个 zip（或里面的 conversations.json）。图片只保留占位，文字和思考过程会导入。</p>
   <button type="button" className="provider-save" onClick={()=>{if(isDesktop)void pickDesktopFiles('history').then(files=>{if(files.length)return read(files);}).catch(error=>notify(friendlyError(error)));else pick.current?.click();}}><FileUp size={17}/>选择文件</button>
   <p className="sheet-note">只在本机读取，不会上传。导入的对话会加到现有对话里，不会覆盖；已经有的会自动跳过。</p>
  </>}
  {busy&&<div className="export-run"><p><LoaderCircle size={16} className="spin"/> 正在读取 {phase.file}</p></div>}
  {phase.kind==='ready'&&(()=>{const msgs=phase.found.reduce((n,c)=>n+c.messages.length,0),arch=phase.found.filter(c=>c.archived).length;
   return <div className="export-run">
    {phase.found.length?<><p className="export-ok"><Check size={18}/>找到 {phase.found.length} 个对话{phase.sources.length?'（来自 '+phase.sources.map(x=>SOURCE_NAME[x]||x).join('、')+'）':''}</p><small>{msgs} 条消息{arch?` · 其中 ${arch} 个是已归档`:''}{phase.dup?` · 另有 ${phase.dup} 个已经存在，会跳过`:''}</small>
     <ul className="import-list">{phase.found.slice(0,6).map(c=><li key={c.id}><b>{c.title}</b><small>{c.messages.length} 条</small></li>)}{phase.found.length>6&&<li><small>…还有 {phase.found.length-6} 个</small></li>}</ul></>
    :<p>{phase.dup?`选中的 ${phase.dup} 个对话都已经在 App 里了`:'没有找到可以导入的对话'}</p>}
    {phase.bad.length>0&&<small className="provider-error">没读出来：{phase.bad.slice(0,3).join('、')}{phase.bad.length>3?` 等 ${phase.bad.length} 个`:''}（不是 StarTide、ChatGPT 或 Claude 导出的文件）</small>}
    <div className="export-btns">{phase.found.length>0&&<button type="button" className="provider-save" onClick={()=>{onImport(phase.found);setPhase({kind:'done',n:phase.found.length});}}><Check size={17}/>导入 {phase.found.length} 个对话</button>}
     <button type="button" className="provider-probe" onClick={()=>setPhase({kind:'setup'})}>重新选择</button></div>
   </div>;})()}
  {phase.kind==='done'&&<div className="export-run"><p className="export-ok"><Check size={18}/>已导入 {phase.n} 个对话</p><small>在侧栏的对话列表里可以看到；已归档的在「我的 → 已归档对话」</small><div className="export-btns"><button type="button" className="provider-save" onClick={onClose}>完成</button></div></div>}
  <input type="file" ref={pick} hidden multiple accept=".zip,.md,.markdown,.txt,.json,application/zip,text/markdown,text/plain,application/json" onChange={e=>{const fs=Array.from(e.target.files||[]);e.target.value='';if(fs.length)void read(fs).catch(err=>{notify(friendlyError(err));setPhase({kind:'setup'});});}}/>
 </Sheet>;
}
