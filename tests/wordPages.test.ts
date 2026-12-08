import {describe,expect,it} from 'vitest';
import JSZip from 'jszip';
import {DOMParser} from '@xmldom/xmldom';
import {nonPdfDocument,wordPages} from '../desktop/doc/formats.mjs';

const W='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const para=(inner:string)=>`<w:p>${inner}</w:p>`;
const run=(text:string)=>`<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
async function docx(body:string,pages?:number){
 const zip=new JSZip();
 zip.file('word/document.xml',`<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`);
 if(pages!==undefined)zip.file('docProps/app.xml',`<?xml version="1.0"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Pages>${pages}</Pages></Properties>`);
 return new File([await zip.generateAsync({type:'arraybuffer'})],'测试.docx');
}
const parser=()=>new DOMParser() as unknown as globalThis.DOMParser;

describe('Word 页数',()=>{
 it('按 Word 保存时记下的分页位置分页：短文字的多页文档不再算成 1 页',async()=>{
  // 10 页，每页只有一行字和一张图：总字数远少于 3000，旧逻辑会算成 1 页
  const body=Array.from({length:10},(_,i)=>para((i?'<w:r><w:lastRenderedPageBreak/></w:r>':'')+run('第'+(i+1)+'页标题')+'<w:r><w:drawing/></w:r>')).join('');
  const word=(await wordPages(await docx(body,10),parser()))!;
  expect(word.pages).toHaveLength(10);
  expect(word.pages[0]).toBe('第1页标题［图片］');
  expect(word.pages[9]).toContain('第10页标题');
  const {doc}=await nonPdfDocument(await docx(body,10),parser,async()=>{throw Error('不该退回纯文字提取');});
  expect(doc.pages.map(p=>p.n)).toEqual([1,2,3,4,5,6,7,8,9,10]);
 });
 it('手动分页符后面紧跟的分页记录只算一次，段中分页把前后文字分到两页',async()=>{
  const body=para(run('甲')+'<w:r><w:br w:type="page"/></w:r>')+para('<w:r><w:lastRenderedPageBreak/></w:r>'+run('乙'))+para(run('丙前')+'<w:r><w:lastRenderedPageBreak/></w:r>'+run('丙后'));
  expect((await wordPages(await docx(body),parser()))!.pages).toEqual(['甲','乙\n丙前','丙后']);
 });
 it('段前分页和分节符换页，连续分节不换页；换行、制表符保留，删除的修订文字不计入',async()=>{
  const body=para(run('一')+'<w:r><w:br/></w:r>'+run('a')+'<w:r><w:tab/></w:r>'+run('b'))+
   para('<w:pPr><w:pageBreakBefore/></w:pPr>'+run('二')+'<w:del><w:r><w:delText>删掉的</w:delText></w:r></w:del>')+
   para('<w:pPr><w:sectPr><w:type w:val="continuous"/></w:sectPr></w:pPr>'+run('二续'))+
   para('<w:pPr><w:sectPr/></w:pPr>'+run('二末'))+para(run('三'));
  expect((await wordPages(await docx(body),parser()))!.pages).toEqual(['一\na\tb','二\n二续\n二末','三']);
 });
 it('没有分页记录时按文件记的页数分段，表格里的文字也读到',async()=>{
  const body=Array.from({length:8},(_,i)=>para(run('段落'+i+'内容'.repeat(10)))).join('')+'<w:tbl><w:tr><w:tc>'+para(run('表格单元格'))+'</w:tc></w:tr></w:tbl>';
  const word=(await wordPages(await docx(body,4),parser()))!;
  expect(word.pages).toHaveLength(4);
  expect(word.text).toContain('表格单元格');
  expect(word.pages.join('\n')).toBe(word.text.split('\n').filter(Boolean).join('\n'));
 });
 it('什么记录都没有时退回按约 3000 字切，读不了的文件交给原来的提取',async()=>{
  const body=Array.from({length:5},()=>para(run('字'.repeat(1000)))).join('');
  // 5 段各 1000 字：按段落凑满约 3000 字一块，和改动前一样是 3 块
  expect((await wordPages(await docx(body),parser()))!.pages.length).toBe(3);
  expect(await wordPages(new File([new Uint8Array([1,2,3]).buffer],'坏.docx'),parser())).toBeNull();
  const {text}=await nonPdfDocument(new File([new Uint8Array([1,2,3]).buffer],'坏.docx'),parser,async()=>'原来的提取');
  expect(text).toBe('原来的提取');
 });
});
