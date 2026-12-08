// 文档缓存按会话隔离，附件上传和首次发送必须共用同一个 chatId。
import {readDocument} from './attachments';
import type {DocPages} from './attachments';
import {estimateTokens} from './protocol';
import {chooseDocMode,DEFAULT_CONTEXT} from './docInfo';
import {extError,extInvoke,isMissing} from './ext';
import type {DocMode} from './ext';
import type {Attachment} from './types';

type Stored={docId:string;tokens:number;mode:DocMode};
const localPages=new WeakMap<Attachment,DocPages>();
async function store(chatId:string,name:string,doc:DocPages){
 return extInvoke<Stored>('doc.store',{chatId,name,pages:doc.pages,outline:doc.outline,scanned:doc.scanned});
}
export async function prepareAttachment(file:File,opts:{chatId:string;signal?:AbortSignal;context?:number;tools?:boolean;onProgress?:(n:number,total:number)=>void;onSample?:(sample:Attachment)=>void}){
 const {attachment,doc}=await readDocument(file,{big:true,signal:opts.signal,onProgress:opts.onProgress,onSample:opts.onSample?sample=>{
  if(estimateTokens(sample.text)<(opts.context||DEFAULT_CONTEXT))opts.onSample!(sample);
 }:undefined});
 opts.signal?.throwIfAborted();if(!doc)return {attachment};
 const tokens=estimateTokens(attachment.text),scannedOnly=doc.scanned.length===doc.pages.length;
 const preferred=scannedOnly?'paged':chooseDocMode(tokens,opts.context);
 const mode=opts.tools===false&&!scannedOnly&&tokens<(opts.context||DEFAULT_CONTEXT)?'inline':preferred;
 const info={tokens,mode,pages:doc.pages.length,outline:doc.outline,scanned:doc.scanned};
 let docId:string|undefined;
 try{
  const stored=await store(opts.chatId,attachment.name,doc);docId=stored.docId;
  // store 没有模型窗口参数，用当前接入的设置校正后端的默认读法。
  if(mode!==stored.mode)await extInvoke('doc.setMode',{chatId:opts.chatId,docId,mode});
  const result={...attachment,doc:{...info,docId}};
  return {attachment:result,note:mode==='paged'&&opts.tools===false?'此模型不能按需翻页，请换支持工具的模型，或选择页码摘录。':undefined};
 }catch(error){
  if(docId)await extInvoke('doc.remove',{chatId:opts.chatId,docId}).catch(()=>{});
  const result:Attachment={...attachment,doc:{...info,mode:'inline'}};
  localPages.set(result,doc);
  return {attachment:result,note:(isMissing(error)?'文档分页功能还在开发':extError(error))+'。可整本发送或选择页码摘录。'};
 }
}
export async function pageText(chatId:string,a:Attachment,n:number){
 if(a.doc?.docId)return (await extInvoke<{text:string}>('doc.page',{chatId,docId:a.doc.docId,n})).text;
 const page=localPages.get(a)?.pages.find(p=>p.n===n);
 if(page)return page.text;
 throw new Error('这份文档的分页缓存不可用，请重新添加原文件。');
}
export async function switchDocMode(a:Attachment,chatId:string,mode:DocMode,copyStored=false):Promise<Attachment>{
 if(!a.doc||a.doc.mode===mode)return a;
 let docId=a.doc.docId,doc=localPages.get(a),text=a.text;
 if(docId&&(copyStored||mode==='inline'&&text===undefined)){
  const pages:DocPages['pages']=[];
  for(let n=1;n<=a.doc.pages;n++)pages.push({n,text:await pageText(chatId,a,n)});
  doc={pages,outline:a.doc.outline||[],scanned:a.doc.scanned||[]};
  if(mode==='inline')text=pages.map(p=>p.text).join('\n');
 }
 // 编辑已发送消息时改读法先另存，取消编辑仍能按原来的方式读历史。
 const create=copyStored||!docId;
 if(create){
  if(!doc)throw new Error('请重新添加原文件后切换读法。');
  docId=(await store(chatId,a.name,doc)).docId;
 }
 try{
  const result=await extInvoke<{mode:DocMode}>('doc.setMode',{chatId,docId,mode});
  return {...a,text,doc:{...a.doc,docId,mode:result.mode}};
 }catch(error){
  if(create)await extInvoke('doc.remove',{chatId,docId}).catch(()=>{});
  throw error;
 }
}
