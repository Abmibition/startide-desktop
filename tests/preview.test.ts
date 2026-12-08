import {describe,expect,it} from 'vitest';
import {decodeText,fileType,fmtSize,rememberSource,sourceOf} from '../src/fileSources';
import {validateFile} from '../src/attachments';

describe('侧边预览文件类型',()=>{
 it('按扩展名识别可预览类型',()=>{
  expect(fileType('a.PNG')).toBe('image');expect(fileType('报告.pdf')).toBe('pdf');expect(fileType('文档.docx')).toBe('docx');
  expect(fileType('README.md')).toBe('markdown');expect(fileType('index.htm')).toBe('html');expect(fileType('data.tsv')).toBe('csv');
  expect(fileType('logo.svg','image/svg+xml')).toBe('svg');expect(fileType('cfg.json')).toBe('json');
  for(const name of ['main.c','driver.h','App.tsx','build.ps1','query.sql','Dockerfile','config.toml'])expect(fileType(name)).toBe('code');
  expect(fileType('setup.exe')).toBe('binary');expect(fileType('notes.txt')).toBe('text');
 });
 it('UTF-8、GB18030 与二进制内容',()=>{
  expect(decodeText(new TextEncoder().encode('﻿你好'))).toBe('你好');
  expect(decodeText(new Uint8Array([0xc4,0xe3,0xba,0xc3]))).toBe('你好');
  expect(decodeText(new Uint8Array([0x4d,0x5a,0x00,0x01]))).toBeNull();
 });
 it('附件可接收代码文件，拒绝可执行文件',()=>{
  expect(()=>validateFile({name:'main.c',size:10,type:''})).not.toThrow();
  expect(()=>validateFile({name:'logo.svg',size:10,type:'image/svg+xml'})).not.toThrow();
  expect(()=>validateFile({name:'setup.exe',size:10,type:'application/octet-stream'})).toThrow(/不能直接读取文字/);
 });
 it('原始文件只在内存保留最近 40 个',()=>{
  for(let i=0;i<45;i++)rememberSource('f'+i,new Blob([String(i)]));
  expect(sourceOf('f0')).toBeUndefined();expect(sourceOf('f44')).toBeInstanceOf(Blob);
  expect(fmtSize(2048)).toBe('2 KB');expect(fmtSize(3*1048576)).toBe('3.0 MB');
 });
});
import {guessCaps} from '../src/models';
describe('上下文长度默认值',()=>{
 it('DeepSeek V4 默认 1M，旧 DeepSeek 保持 128K',()=>{
  expect(guessCaps('deepseek-v4-pro').context).toBe(1_000_000);expect(guessCaps('deepseek-v4-flash').context).toBe(1_000_000);
  expect(guessCaps('deepseek-chat').context).toBe(128_000);expect(guessCaps('deepseek-flash').context).toBe(128_000);
 });
});
