import {beforeEach,describe,expect,it,vi} from 'vitest';
import {chooseDocMode,compactPages,docInfoBlock,linkPages,pageFromHref,stripPagedText} from '../src/docInfo';
import {buildExt} from '../src/chatKind';
import {toRequestMessages} from '../src/protocol';
import type {Attachment,Message} from '../src/types';
import {prepareAttachment,switchDocMode,pageText} from '../src/bigdoc';
import {validateFile} from '../src/attachments';

const invoke=vi.hoisted(()=>vi.fn());
vi.mock('../src/ext',()=>({extInvoke:invoke,extError:(e:Error)=>e.message,isMissing:()=>true}));
const ref:Attachment={id:'a1',kind:'document',name:'讲义.pdf',mime:'application/pdf',size:30,text:'不能进入请求的全文',doc:{docId:'d1',mode:'paged',tokens:64000,pages:320,outline:[{title:'反馈',page:200}],scanned:[8,9,10]}};
const message:Message={id:'m1',role:'user',content:'介绍反馈',createdAt:1,attachments:[ref]};
beforeEach(()=>{invoke.mockReset();});
describe('附件读法与引用',()=>{
 it('按当前窗口四分之一、默认 128K 与最高 50K 的边界选读法',()=>{
  expect(chooseDocMode(32_000)).toBe('inline');expect(chooseDocMode(32_001)).toBe('paged');
  expect(chooseDocMode(8001,32_000)).toBe('paged');expect(chooseDocMode(50_001,1_000_000)).toBe('paged');
 });
 it('按需读只有稳定的书目信息，整本读保留正文，书籍引用去重',()=>{
  expect(docInfoBlock(ref)).toContain('反馈 → 第 200 页');expect(compactPages([8,10,9,10])).toBe('8-10');
  expect(stripPagedText(ref)).not.toHaveProperty('text');const body=toRequestMessages([message]);expect(body[0].content).toContain('doc_read');expect(body[0].content).not.toContain(ref.text);
  expect(buildExt({},[message,message])).toEqual({docs:[{docId:'d1',mode:'paged',name:ref.name}]});
  const inline={...ref,doc:{...ref.doc!,mode:'inline' as const}};expect(stripPagedText(inline)).toBe(inline);expect(toRequestMessages([{...message,attachments:[inline]}])[0].content).toContain(ref.text);
 });
 it('页码和区间可点，已有链接和代码原样保留',()=>{
  const md='见第 200 页或第 7–9 页，`第 8 页`，[第 3 页](a.md)\n\n```\n第 12 页\n```';
  expect(linkPages(md)).toBe(md.replace('第 200 页','[第 200 页](#stpage-200)').replace('第 7–9 页','[第 7–9 页](#stpage-7)'));
  expect(pageFromHref('#stpage-200')).toBe(200);expect(pageFromHref('#stpage-0')).toBeNull();
 });
 it('完整缓存用同一 chatId，校正默认读法，编辑已发送的分页附件能恢复全文',async()=>{
  const file=new File(['字'.repeat(34_000)],'教材.txt');
  invoke.mockImplementation(async(m:string,p:{mode?:string;n?:number})=>m==='doc.store'?{docId:'real',mode:'inline',tokens:34000}:m==='doc.page'?{text:'页'+p.n}:{mode:p.mode});
  const {attachment}=await prepareAttachment(file,{chatId:'draft',context:128_000});const store=invoke.mock.calls[0];
  expect(store[0]).toBe('doc.store');expect(store[1].chatId).toBe('draft');expect(store[1].pages.map((p:{text:string})=>p.text).join('')).toBe(await file.text());
  expect(invoke).toHaveBeenCalledWith('doc.setMode',{chatId:'draft',docId:'real',mode:'paged'});
  const again=await switchDocMode(stripPagedText(attachment),'draft','inline');expect(again.text).toContain('页2');expect(again.doc?.mode).toBe('inline');
 });
 it('缓存接口缺席时保留可读的本地附件和分页摘录，允许重试',async()=>{
  invoke.mockRejectedValue(new Error('操作未授权。'));const {attachment,note}=await prepareAttachment(new File(['短文'],'a.txt'),{chatId:'c'});
  expect(note).toContain('还在开发');expect(attachment.doc?.mode).toBe('inline');expect(await pageText('c',attachment,1)).toBe('短文');
  await expect(switchDocMode(attachment,'c','paged')).rejects.toThrow('操作未授权');
 });
 it('编辑历史里的读法只更新副本，切换失败会移除副本',async()=>{
  invoke.mockImplementation(async(m:string,p:{n?:number;mode?:string})=>m==='doc.page'?{text:'内容'+p.n}:m==='doc.store'?{docId:'copy',mode:'paged'}:{mode:p.mode});
  const old={...ref,text:undefined,doc:{...ref.doc!,pages:2}};
  const result=await switchDocMode(old,'c','inline',true);
  expect(result.text).toBe('内容1\n内容2');expect(result.doc?.docId).toBe('copy');expect(old.doc.mode).toBe('paged');
  expect(invoke).not.toHaveBeenCalledWith('doc.setMode',expect.objectContaining({docId:'d1'}));
  invoke.mockImplementation(async(m:string)=>{if(m==='doc.setMode')throw new Error('写入失败');return m==='doc.store'?{docId:'again'}:{text:'原文'};});
  await expect(switchDocMode(old,'c','inline',true)).rejects.toThrow('写入失败');
  expect(invoke).toHaveBeenCalledWith('doc.remove',{chatId:'c',docId:'again'});
 });
 it('大文件入口容许超过旧的 15 MB，保留 1 GB 的内存保护',()=>{
  const pdf={name:'book.pdf',type:'application/pdf',size:20*1024**2};expect(()=>validateFile(pdf,true)).not.toThrow();expect(()=>validateFile({...pdf,size:1024**3+1},true)).toThrow('1 GB');
 });
});

// 构造带有效页树、xref 和文字流的 PDF，覆盖实际 pdf.js 逐页读取及无文字页。
function makePdf(count:number,scanned=false){
 const objects:string[]=[];
 const add=(body:string)=>objects.push(body);
 add('<< /Type /Catalog /Pages 2 0 R >>');
 const children=Array.from({length:count},(_,i)=>(4+i*2)+' 0 R').join(' ');
 add('<< /Type /Pages /Count '+count+' /Kids ['+children+'] >>');
 add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
 for(let n=1;n<=count;n++){
  const stream=!scanned&&n!==2?'BT /F1 12 Tf 10 50 Td (Page '+n+') Tj ET':'';
  add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(5+(n-1)*2)+' 0 R >>');
  add('<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream');
 }
 let pdf='%PDF-1.4\n';const offsets=['0000000000 65535 f '];
 objects.forEach((o,i)=>{offsets.push(String(pdf.length).padStart(10,'0')+' 00000 n ');pdf+=(i+1)+' 0 obj\n'+o+'\nendobj\n';});
 const xref=pdf.length;pdf+='xref\n0 '+offsets.length+'\n'+offsets.join('\n')+'\ntrailer\n<< /Root 1 0 R /Size '+offsets.length+' >>\nstartxref\n'+xref+'\n%%EOF';
 return new File([pdf],'book.pdf',{type:'application/pdf'});
}
it('121 页小 PDF 仍整本读，扫描页保留页码且纯扫描本按需读',async()=>{
 const worker='pdfjs-dist/build/pdf.worker.mjs';
 vi.stubGlobal('pdfjsWorker',await import(worker));const progress=vi.fn();
 invoke.mockImplementation(async(m:string,p:{mode?:string})=>m==='doc.store'?{docId:'book',mode:'inline',tokens:400}:{mode:p.mode});
 try{
  const onSample=vi.fn((sample:Attachment)=>{
   expect(progress).toHaveBeenLastCalledWith(20,121);expect(invoke).not.toHaveBeenCalled();
   expect(sample.text).toContain('第 20 页\nPage 20');expect(sample.text).not.toContain('Page 21');expect(sample.doc).toBeUndefined();
  });
  const {attachment}=await prepareAttachment(makePdf(121),{chatId:'a',onProgress:progress,onSample});expect(onSample).toHaveBeenCalledTimes(1);
  expect(attachment.doc).toMatchObject({mode:'inline',pages:121,scanned:[2]});expect(attachment.text).toContain('Page 121');expect(progress).toHaveBeenCalledWith(20,121);
  const scanned=await prepareAttachment(makePdf(3,true),{chatId:'b'});expect(scanned.attachment.doc).toMatchObject({mode:'paged',scanned:[1,2,3]});
  const controller=new AbortController();
  await expect(prepareAttachment(makePdf(45),{chatId:'离开的会话',signal:controller.signal,onProgress:n=>{if(n===7)controller.abort();}})).rejects.toMatchObject({name:'AbortError'});
  expect(invoke).not.toHaveBeenCalledWith('doc.store',expect.objectContaining({chatId:'离开的会话'}));
 }finally{vi.unstubAllGlobals();}
});
