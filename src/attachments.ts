import type {Attachment} from './types';
import {uid} from './types';
import {rememberSource} from './fileSources';
import {estimateTokens} from './protocol';
import {nonPdfDocument,pdfPages,validateFile,UnreadableFileError} from '../desktop/doc/formats.mjs';
import type {DocPages} from '../desktop/doc/formats.mjs';
export {chunkText,validateFile,UnreadableFileError} from '../desktop/doc/formats.mjs';
export type {DocPages} from '../desktop/doc/formats.mjs';
// 单个文档的文字上限按估算 token 计（与上下文用量同一估算法），英文/代码文件不再因字符多被误拒
const MAX_DOC_TOKENS=200_000;
export function checkDocSize(text:string){const tokens=estimateTokens(text);if(tokens>MAX_DOC_TOKENS)throw new Error(`文件文字约 ${Math.round(tokens/10000)} 万 token，超过单个文件 20 万 token 的上限，请拆分后上传`);}
const IMAGE_RE=/\.(png|jpe?g|webp|gif|bmp|avif|ico|heic|heif)$/i;
export async function imageAttachment(file:File):Promise<Attachment>{
 validateFile(file);const bitmap=await createImageBitmap(file).catch(()=>{throw new UnreadableFileError('无法读取图片，请转换为 JPG 或 PNG 后重试');});
 const ratio=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
 let data=canvas.toDataURL('image/jpeg',.82);if(data.length>2_000_000)data=canvas.toDataURL('image/jpeg',.6);if(data.length>2_500_000)throw new Error('图片压缩后仍然过大，请裁剪后再试');
 return {id:uid(),name:file.name,kind:'image',mime:'image/jpeg',size:Math.round(data.length*.75),data};
}
type Progress=(done:number,total:number)=>void;
type ReadOptions={big?:boolean;signal?:AbortSignal;onProgress?:Progress;onSample?:(sample:Attachment)=>void};
async function pdfDocument(id:string,file:File,{onProgress,onSample,signal}:ReadOptions):Promise<DocPages>{
 const pdfjs=await import('pdfjs-dist');pdfjs.GlobalWorkerOptions.workerSrc=new URL('pdfjs-dist/build/pdf.worker.min.mjs',import.meta.url).href;
 rememberSource(id,file);
 // 用文件切片满足 pdf.js 的范围请求，遵守桌面端禁止外部网络的 CSP。
 const block=256*1024,initial=new Uint8Array(await file.slice(0,block).arrayBuffer());
 const range=new pdfjs.PDFDataRangeTransport(file.size,initial,true);
 let rejectRead!:(e:unknown)=>void;
 const failed=new Promise<never>((_,reject)=>{rejectRead=reject;});
 range.requestDataRange=(from,to)=>{void file.slice(from,to).arrayBuffer().then(bytes=>range.onDataRange(from,new Uint8Array(bytes))).catch(rejectRead);};
 const loading=pdfjs.getDocument({range,rangeChunkSize:block,disableStream:true,disableAutoFetch:true,isEvalSupported:false});
 const extract=loading.promise.then(pdf=>pdfPages(pdf,{signal,onProgress,onSample:onSample?excerpt=>onSample({
  id:uid(),name:file.name+'（前 20 页摘录）',kind:'document',mime:'text/plain',size:new Blob([excerpt]).size,text:excerpt
 }):undefined}));
 try{return await Promise.race([extract,failed]);}finally{await loading.destroy();}
}
/** 读一个文件：返回附件，文档类另外返回按页切好的文字（大文档按需翻页用）。big=true 时文档放宽到 1 GB、不按文字量拒收 */
export async function readDocument(file:File,opts:ReadOptions={}):Promise<{attachment:Attachment;doc?:DocPages}>{
 opts.signal?.throwIfAborted();validateFile(file,opts.big);const id=uid();if((file.type.startsWith('image/')&&!file.type.includes('svg'))||IMAGE_RE.test(file.name))return {attachment:await imageAttachment(file)};
 let text='',doc:DocPages|undefined;
 if(/\.pdf$/i.test(file.name)){doc=await pdfDocument(id,file,opts);text=doc.pages.map(page=>page.text).join('\n')+'\n';}
 else {
  rememberSource(id,file);
  ({text,doc}=await nonPdfDocument(file,()=>new DOMParser(),async source=>{
   const mammoth=await import('mammoth/mammoth.browser');return (await mammoth.extractRawText({arrayBuffer:await source.arrayBuffer()})).value;
  }));
 }
 if(!text.trim()&&!(opts.big&&doc?.scanned.length))throw new UnreadableFileError('文件中没有可读取的文字');
 return {attachment:{id,name:file.name,kind:'document',mime:file.type||'text/plain',size:file.size,text},doc};
}
/** 旧入口：没有大文档后端时用，文字量仍按单个文件 20 万 token 卡住（整本放进对话，放不下就没法问） */
export async function extractAttachment(file:File):Promise<Attachment>{
 const {attachment}=await readDocument(file);if(attachment.text)checkDocSize(attachment.text);
 return attachment;
}
