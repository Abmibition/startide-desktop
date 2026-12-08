import {describe,expect,it} from 'vitest';
import {interleave} from '../src/interleave';
import type {ToolActivity} from '../src/types';
const tool=(callId:string,at?:number):ToolActivity=>({callId,server:'s',name:'n',args:{},status:'done',at});
describe('interleave',()=>{
 it('旧消息没有 at：工具整体放在正文前',()=>{expect(interleave('abc',[tool('1')]).map(p=>p.kind)).toEqual(['tools','text']);});
 it('按 at 切开正文，相邻工具合并成一组',()=>{
  const parts=interleave('我先看目录。再写文件。完成。',[tool('1',6),tool('2',6),tool('3',11)]);
  expect(parts).toEqual([{kind:'text',text:'我先看目录。'},{kind:'tools',tools:[tool('1',6),tool('2',6)]},{kind:'text',text:'再写文件。'},{kind:'tools',tools:[tool('3',11)]},{kind:'text',text:'完成。'}]);
 });
 it('开头就调用工具、at 越界都能处理',()=>{expect(interleave('结果',[tool('1',0),tool('2',99)]).map(p=>p.kind)).toEqual(['tools','text','tools']);});
 it('没有工具时原样返回',()=>{expect(interleave('x')).toEqual([{kind:'text',text:'x'}]);});
});
