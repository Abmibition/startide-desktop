import {useLayoutEffect,useMemo,useState} from 'react';
import type {RefObject} from 'react';
import {ExternalLink,FileCode2} from 'lucide-react';
import type {WorkspaceChangeSet} from './types';
export function ChangeTotals({changes}:{changes:WorkspaceChangeSet}){
 return <><span>{changes.files.length} files</span>{changes.files.some(file=>!file.unavailable)&&<><b className="added">+{changes.added}</b><b className="removed">−{changes.removed}</b></>}{changes.partial&&<small>部分跟踪</small>}</>;
}
export function useChangeDock(scroll:RefObject<HTMLDivElement|null>,id?:string,changes?:WorkspaceChangeSet){
 const [unseen,setUnseen]=useState('');
 const key=useMemo(()=>{
  if(!id||!changes)return '';
  // 同一条消息里可能连续改同一行；仅比较文件数与增删数会把新结果误当成已读。
  const content=JSON.stringify(changes);
  let hash=2166136261;
  for(let i=0;i<content.length;i++)hash=Math.imul(hash^content.charCodeAt(i),16777619);
  return id+':'+content.length+':'+(hash>>>0).toString(36);
 },[id,changes]);
 function markRead(){
  if(!key)return;
  try{localStorage.setItem('startide-viewed-change:'+id,key);}catch{}
  setUnseen('');
 }
 useLayoutEffect(()=>{
  if(!key||!scroll.current||localStorage.getItem('startide-viewed-change:'+id)===key){setUnseen('');return;}
  const root=scroll.current,target=document.getElementById('msg-'+id)?.querySelector('.workspace-change-summary>summary');
  if(!target){setUnseen('');return;}
  // 隐藏的历史卡仍保留在所属消息。用户看到卡片摘要或主动打开差异以后就视为已读。
  let read=false;
  function measure(){
   if(read)return;
   const view=root.getBoundingClientRect(),rect=target!.getBoundingClientRect();
   if(rect.height&&rect.bottom>view.top&&rect.top<view.bottom){read=true;markRead();}
   else setUnseen(key);
  }
  measure();
  const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(measure,{root});
  observer?.observe(target);root.addEventListener('scroll',measure,{passive:true});window.addEventListener('resize',measure);
  return ()=>{observer?.disconnect();root.removeEventListener('scroll',measure);window.removeEventListener('resize',measure);};
 },[key,scroll]);
 return {visible:!!key&&unseen===key,markRead};
}
export function WorkspaceChanges({changes,onOpen,onOpenFile}:{changes:WorkspaceChangeSet;onOpen?:()=>void;onOpenFile?:(path:string)=>void}){
 if(!changes.files.length)return null;
 return <details className="workspace-change-summary"><summary><FileCode2 size={14}/><ChangeTotals changes={changes}/>{onOpen&&<button type="button" className="workspace-change-open" aria-label="在侧面板中查看本轮增删" onClick={e=>{e.preventDefault();onOpen();}}>diff →</button>}</summary><div>{changes.files.map(file=><details key={file.path} className="workspace-file-diff"><summary>{onOpenFile?<button type="button" className="workspace-file-open" onClick={e=>{e.preventDefault();e.stopPropagation();onOpenFile(file.path);}}>{file.path}</button>:<span>{file.path}</span>}{!file.unavailable&&<><small className="added">+{file.added}</small><small className="removed">-{file.removed}</small></>}{onOpenFile&&<button type="button" className="diff-open" title="在侧面板中打开文件" aria-label={'预览 '+file.path} onClick={e=>{e.preventDefault();onOpenFile(file.path);}}><ExternalLink size={13}/></button>}</summary>{file.unavailable?<p>未记录完整的修改前内容，或差异过大。请检查实际文件。</p>:<pre>{file.patch?.map((part,index)=><span key={index} className={part.added?'added':part.removed?'removed':'unchanged'}>{part.value.split('\n').map((line,i,lines)=>i===lines.length-1&&!line?'':(part.added?'+ ':part.removed?'- ':'  ')+line+'\n').join('')}</span>)}</pre>}</details>)}<p>记录本轮工具执行期间工作区内的文本与代码变化。忽略依赖、构建目录和过大文件；部分跟踪时仅显示已记录的差异。</p></div></details>;
}
