import {describe,it,expect} from 'vitest';
import {referenceAttachment,referenceBlock,referencePaths,insideFolder} from '../src/references';
import {toRequestMessages} from '../src/protocol';
import type {Message} from '../src/types';
const W='D:\\work\\DeepSeek Working';
describe('拖入路径引用',()=>{
 it('工作区内的文件夹显示相对路径并以 / 结尾',()=>{
  const ref=referenceAttachment(W+'\\.cage-tools\\',true,0,W);
  expect(ref.label).toBe('.cage-tools/');expect(ref.path).toBe(W+'\\.cage-tools');expect(ref.kind).toBe('reference');
  expect(referenceAttachment(W+'\\src\\lib',true,0,W).label).toBe('src/lib/');
 });
 it('工作区外或工作区本身只显示名字，完整路径留给模型',()=>{
  expect(referenceAttachment('E:\\备份\\资料',true,0,W).label).toBe('资料/');
  expect(referenceAttachment(W,true,0,W).label).toBe('DeepSeek Working/');
  expect(referenceAttachment('E:\\a\\b.zip',false,10,W).label).toBe('b.zip');
 });
 it('判断是否在文件夹内时不区分大小写，也不会把同前缀的兄弟目录算进去',()=>{
  expect(insideFolder('d:\\WORK\\deepseek working\\x',W)).toBe('x');
  expect(insideFolder('D:\\work\\DeepSeek Working2\\x',W)).toBe('');
 });
 it('发给模型的文字带完整路径，且只由引用本身决定（同一条消息每次生成都一样）',()=>{
  const refs=[referenceAttachment(W+'\\.cage-tools',true,0,W),referenceAttachment('E:\\a\\b.zip',false,10,W)];
  const block=referenceBlock(refs);
  expect(block).toContain('文件夹：'+W+'\\.cage-tools\n');
  expect(referenceBlock([referenceAttachment(W+'\\src\\lib',true,0,W)])).toContain('（工作区内路径 src/lib/）');
  expect(block).toContain('文件：E:\\a\\b.zip');expect(block).not.toContain('工作区内路径 b.zip');
  expect(referenceBlock(refs)).toBe(block);expect(referenceBlock([])).toBe('');
 });
 it('请求消息把引用附在正文后面，只有引用没有文字也能发出',()=>{
  const ref=referenceAttachment(W+'\\docs',true,0,W);
  const messages:Message[]=[{id:'1',role:'user',content:'看看这个目录',attachments:[ref],createdAt:1},{id:'2',role:'user',content:'',attachments:[ref],createdAt:2}];
  const out=toRequestMessages(messages);
  expect(String(out[0].content)).toMatch(/^看看这个目录\n\n<referenced_paths>/);expect(String(out[1].content)).toContain('<referenced_paths>');
 });
 it('readRoots 汇总整段对话里引用过的路径并去重',()=>{
  const a=referenceAttachment('E:\\a',true),b=referenceAttachment('E:\\b.zip',false);
  expect(referencePaths([{attachments:[a]},{attachments:[a,b]},{}])).toEqual(['E:\\a','E:\\b.zip']);
 });
});
