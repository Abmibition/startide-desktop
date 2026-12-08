import {useEffect,useMemo,useRef,useState} from 'react';
import {Code2,Copy,ExternalLink,Eye,FileCode2,FileDiff,FileText,FolderOpen,Image as ImageIcon,LoaderCircle,Plus,RefreshCw,Search,Sheet,X} from 'lucide-react';
import {FileView,HAS_SOURCE,typeLabel} from './FileView';
import type {PreviewDoc,ViewMode} from './FileView';
import {extOf,fileType,fmtSize} from './fileSources';
import type {WorkspaceChangeSet} from './types';
import {useBack} from './back';

export type PreviewTab=
 |{id:string;kind:'file';title:string;origin:'attachment'|'workspace'|'local';doc?:PreviewDoc;workspaceId?:string;path?:string;loading?:boolean;error?:string}
 |{id:string;kind:'changes';title:string;chatId:string;messageId:string};
function TabIcon({tab}:{tab:PreviewTab}){
 if(tab.kind==='changes')return <FileDiff size={14}/>;
 const t=fileType(tab.title,tab.doc?.mime);
 return t==='image'||t==='svg'?<ImageIcon size={14}/>:t==='csv'?<Sheet size={14}/>:t==='code'||t==='json'||t==='html'?<FileCode2 size={14}/>:<FileText size={14}/>;
}
export function PreviewPanel({tabs,activeId,resize,onActivate,onClose,onCloseAll,onOpenLocal,changesOf,onOpenWorkspaceFile,onOpenImage,onOpenExternal,onReveal,onRefresh,notify}:{
 tabs:PreviewTab[];activeId:string;resize:React.ReactNode;onActivate:(id:string)=>void;onClose:(id:string)=>void;onCloseAll:()=>void;onOpenLocal:()=>void;
 changesOf:(tab:Extract<PreviewTab,{kind:'changes'}>)=>WorkspaceChangeSet|undefined;onOpenWorkspaceFile:(path:string)=>void;onOpenImage:(src:string,name:string)=>void;
 onOpenExternal:(tab:Extract<PreviewTab,{kind:'file'}>)=>void;onReveal:(tab:Extract<PreviewTab,{kind:'file'}>)=>void;onRefresh:(tab:Extract<PreviewTab,{kind:'file'}>)=>void;notify:(text:string)=>void;
}){
 useBack(true,onCloseAll);
 const active=tabs.find(t=>t.id===activeId)||tabs[0];
 const [modes,setModes]=useState<Record<string,ViewMode>>({});
 const strip=useRef<HTMLDivElement>(null);
 useEffect(()=>{const el=strip.current?.querySelector('[aria-selected=true]') as HTMLElement|null;el?.scrollIntoView({block:'nearest',inline:'nearest'});},[activeId,tabs.length]);
 return <><button className="attachment-preview-shade" aria-label="关闭侧边预览" onClick={onCloseAll}/>
 <aside className="preview-panel" role="complementary" aria-label="侧边预览">
  {resize}
  <div className="preview-tabs">
   <div className="preview-tab-strip" ref={strip} role="tablist" aria-label="已打开的预览" onWheel={e=>{if(strip.current&&Math.abs(e.deltaY)>Math.abs(e.deltaX))strip.current.scrollLeft+=e.deltaY;}}>{tabs.map(tab=><div key={tab.id} role="tab" aria-selected={tab.id===active?.id} tabIndex={0} title={tab.kind==='file'&&tab.path?tab.path:tab.title} className={'preview-tab'+(tab.id===active?.id?' on':'')} onClick={()=>onActivate(tab.id)} onAuxClick={e=>{if(e.button===1){e.preventDefault();onClose(tab.id);}}} onKeyDown={e=>{if(e.key==='Enter')onActivate(tab.id);}}>{tab.kind==='file'&&tab.loading?<LoaderCircle size={14} className="spin"/>:<TabIcon tab={tab}/>}<span>{tab.title}</span><button type="button" aria-label={'关闭 '+tab.title} onClick={e=>{e.stopPropagation();onClose(tab.id);}}><X size={13}/></button></div>)}</div>
   <button type="button" className="preview-tab-add" aria-label="打开本机文件预览" title="打开本机文件预览" onClick={onOpenLocal}><Plus size={16}/></button>
   <button type="button" className="preview-tab-add" aria-label="关闭侧边预览" title="关闭侧边预览（Esc）" onClick={onCloseAll}><X size={16}/></button>
  </div>
  {active?.kind==='changes'?<ChangesView key={active.id} changes={changesOf(active)} onOpenFile={onOpenWorkspaceFile}/>:active?.kind==='file'?<FilePane key={active.id} tab={active} mode={modes[active.id]||'preview'} setMode={m=>setModes(v=>({...v,[active.id]:m}))} onOpenImage={onOpenImage} onOpenExternal={()=>onOpenExternal(active)} onReveal={()=>onReveal(active)} onRefresh={()=>onRefresh(active)} notify={notify}/>:null}
 </aside></>;
}
function FilePane({tab,mode,setMode,onOpenImage,onOpenExternal,onReveal,onRefresh,notify}:{tab:Extract<PreviewTab,{kind:'file'}>;mode:ViewMode;setMode:(m:ViewMode)=>void;onOpenImage:(src:string,name:string)=>void;onOpenExternal:()=>void;onReveal:()=>void;onRefresh:()=>void;notify:(t:string)=>void}){
 const doc=tab.doc,type=fileType(tab.title,doc?.mime),ext=(extOf(tab.title)||'文件').toUpperCase();
 async function copy(){try{const text=doc?.text??(doc?.blob&&!['image','pdf','docx','binary'].includes(type)?await doc.blob.text():undefined);if(!text){notify('这个文件没有可复制的文字');return;}await navigator.clipboard.writeText(text);notify('已复制文件内容');}catch{notify('复制失败');}}
 return <div className="preview-file">
  <header className="preview-file-head"><div><b title={tab.path||tab.title}>{tab.title}</b><small>{ext}{doc?' · '+fmtSize(doc.size):''}{tab.path&&tab.path!==tab.title?' · '+tab.path:''}{tab.origin==='workspace'?' · 工作区':tab.origin==='local'?' · 本机文件':''}</small></div>
   <span className="preview-file-actions">
    {doc&&HAS_SOURCE.includes(type)&&<span className="preview-segment" role="group" aria-label="显示方式"><button type="button" className={mode==='preview'?'on':''} aria-pressed={mode==='preview'} onClick={()=>setMode('preview')}><Eye size={13}/>预览</button><button type="button" className={mode==='source'?'on':''} aria-pressed={mode==='source'} onClick={()=>setMode('source')}><Code2 size={13}/>源码</button></span>}
    {doc&&!['image','pdf','docx','binary'].includes(type)&&<button type="button" title="复制内容" aria-label="复制内容" onClick={()=>void copy()}><Copy size={15}/></button>}
    {tab.origin==='workspace'&&<button type="button" title="重新读取" aria-label="重新读取" onClick={onRefresh}><RefreshCw size={15}/></button>}
    {tab.origin==='workspace'&&<button type="button" title="在资源管理器中显示" aria-label="在资源管理器中显示" onClick={onReveal}><FolderOpen size={15}/></button>}
    {doc&&<button type="button" title="用默认程序打开" aria-label="用默认程序打开" onClick={onOpenExternal}><ExternalLink size={15}/></button>}
   </span>
  </header>
  <div className="preview-file-meta"><span>{doc?typeLabel(type,doc):tab.loading?'正在读取':'无法预览'}</span>{doc&&type==='pdf'&&!doc.blob&&<span>原文件未保留，显示提取的文字</span>}{doc&&type==='docx'&&!doc.blob&&<span>原文件未保留，显示提取的文字</span>}</div>
  <div className={'preview-file-body fvt-'+type}>{tab.error?<div className="fv-state error">{tab.error}</div>:doc?<FileView doc={doc} mode={mode} onOpenImage={onOpenImage}/>:<div className="fv-state"><LoaderCircle size={18} className="spin"/>正在读取…</div>}</div>
 </div>;
}
function ChangesView({changes,onOpenFile}:{changes?:WorkspaceChangeSet;onOpenFile:(path:string)=>void}){
 const [filter,setFilter]=useState(''),[open,setOpen]=useState<Record<string,boolean>>({});
 const files=useMemo(()=>(changes?.files||[]).filter(f=>f.path.toLowerCase().includes(filter.trim().toLowerCase())),[changes,filter]);
 if(!changes)return <div className="fv-state">这条记录的变更已不可用。</div>;
 return <div className="preview-file preview-changes">
  <header className="preview-file-head"><div><b>本轮变更</b><small>{changes.files.length} 个文件{changes.files.some(file=>!file.unavailable)&&<><span className="added"> +{changes.added}</span><span className="removed"> -{changes.removed}</span></>}{changes.partial?' · 部分跟踪':''}</small></div></header>
  <div className="preview-change-filter"><Search size={14}/><input value={filter} onChange={e=>setFilter(e.target.value)} placeholder="筛选文件…" aria-label="筛选已更改的文件"/></div>
  <div className="preview-file-body">{files.map(file=>{const shown=open[file.path]??files.length<=3;return <section key={file.path} className="preview-change-file"><div className="preview-change-row"><button type="button" className="preview-change-toggle" aria-label={'预览 '+file.path} onClick={()=>onOpenFile(file.path)}><FileCode2 size={14}/><span title={file.path}>{file.path}</span>{file.unavailable?<small>差异未完整记录</small>:<><small className="added">+{file.added}</small><small className="removed">-{file.removed}</small></>}</button><button type="button" className="preview-diff-toggle" aria-expanded={shown} aria-label={'查看差异 '+file.path} onClick={()=>setOpen(v=>({...v,[file.path]:!shown}))}>差异</button><button type="button" title="打开文件预览" aria-label={'打开 '+file.path} onClick={()=>onOpenFile(file.path)}><ExternalLink size={14}/></button></div>
   {shown&&(file.unavailable?<p className="fv-note">未记录完整差异，点击文件名可查看实际文件。<button type="button" className="preview-inline-open" onClick={()=>onOpenFile(file.path)}>预览文件</button></p>:<pre className="preview-diff">{file.patch?.flatMap((part,index)=>part.value.split('\n').filter((line,i,lines)=>!(i===lines.length-1&&!line)).map((line,i)=><span key={index+'-'+i} className={part.added?'added':part.removed?'removed':''}>{(part.added?'+ ':part.removed?'- ':'  ')+line}</span>))}</pre>)}</section>;})}
   {!files.length&&<div className="fv-state">没有匹配的文件。</div>}
   <p className="fv-note">记录本轮工具执行期间工作区内的文本与代码变化，忽略依赖、构建目录和过大文件。</p></div>
 </div>;
}
