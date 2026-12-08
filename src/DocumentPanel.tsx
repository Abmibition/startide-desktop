import {DebugSelect} from './DebugSelect';
import {useEffect,useState} from 'react';
import {BookOpen,ChevronLeft,ChevronRight,LoaderCircle} from 'lucide-react';
import type {Attachment} from './types';
import {ExtDialog} from './TeamPanel';
import {pageText} from './bigdoc';
import {extError} from './ext';
import {modeLabel} from './docInfo';

export function DocumentMode({file,disabled,onChange,onPreview}:{file:Attachment;disabled:boolean;onChange:()=>void;onPreview:()=>void}){
 const d=file.doc!;
 return <div className="doc-mode"><button type="button" title="按页预览或摘录" onClick={onPreview}>{d.pages} 页</button><button type="button" disabled={disabled} aria-label={'切换 '+file.name+' 的读法，当前'+modeLabel(d.mode)} onClick={onChange}>{modeLabel(d.mode)} ⇄</button></div>;
}
export type PageSelection={chatId:string;files:Attachment[];page:number;editable?:boolean};
export function DocumentPanel({selection,onClose,onExcerpt}:{selection:PageSelection;onClose:()=>void;onExcerpt:(file:Attachment,text:string,range:string)=>void}){
 const [id,setId]=useState(selection.files[0].id),[n,setN]=useState(selection.page),[text,setText]=useState<string|null>(null),[error,setError]=useState(''),[range,setRange]=useState(''),[reading,setReading]=useState(false);
 const file=selection.files.find(a=>a.id===id)!,pages=file.doc!.pages;
 useEffect(()=>{let active=true;setError('');setText(null);pageText(selection.chatId,file,n).then(v=>{if(active)setText(v);}).catch(e=>{if(active)setError(extError(e));});return()=>{active=false;};},[file,n,selection.chatId]);
 async function excerpt(){
  const match=/^(\d+)\s*(?:[-至]\s*(\d+))?$/.exec(range.trim()),first=Number(match?.[1]),last=Number(match?.[2]||first);
  if(!first||last<first||last>pages){setError('请输入文档内的页码，例如 3 或 3-7。');return;}
  setReading(true);setError('');
  try{const parts=[];for(let page=first;page<=last;page++)parts.push('第 '+page+' 页\n'+(await pageText(selection.chatId,file,page)||'（扫描页）'));onExcerpt(file,parts.join('\n\n'),range.trim());}
  catch(e){setError(extError(e));}finally{setReading(false);}
 }
 return <ExtDialog title="文档页预览" icon={<BookOpen size={18}/>} onClose={onClose} wide>
  <div className="doc-page-nav"><DebugSelect label="预览文档" value={id} options={selection.files.map(a=>({id:a.id,title:a.name}))} onChange={next=>{const a=selection.files.find(f=>f.id===next)!;setId(a.id);setN(Math.min(n,a.doc!.pages));}}/>
   <button type="button" aria-label="上一页" disabled={n<=1} onClick={()=>setN(n-1)}><ChevronLeft size={15}/></button><label>第 <input aria-label="预览页码" type="number" min={1} max={pages} value={n} onChange={e=>setN(Math.min(pages,Math.max(1,Number(e.target.value)||1)))}/> / {pages} 页</label><button type="button" aria-label="下一页" disabled={n>=pages} onClick={()=>setN(n+1)}><ChevronRight size={15}/></button></div>
  {error&&<p role="alert" className="hw-note warn">{error}</p>}{text===null?!error&&<LoaderCircle className="spin"/>:<pre className="doc-page-text">{text||'这是扫描页，尚无可提取的文字。'}</pre>}
  {selection.editable&&<div className="doc-excerpt"><label>只发送指定页 <input placeholder="例如 3-7" value={range} onChange={e=>setRange(e.target.value)}/></label><button type="button" disabled={!range||reading} onClick={()=>void excerpt()}>使用摘录</button></div>}
 </ExtDialog>;
}
