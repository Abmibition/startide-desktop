import {describe,it,expect} from 'vitest';
import {toRequestMessages,estimateTokens} from '../src/protocol';
import {guessCaps,capsOf} from '../src/models';
import type {Message,Provider} from '../src/types';
const msg=(id:string,role:'user'|'assistant',content:string,extra:Partial<Message>={}):Message=>({id,role,content,createdAt:1,...extra});
describe('context budget',()=>{
 it('drops oldest messages but keeps the last one',()=>{
  const long='字'.repeat(6000);const ms=[msg('1','user',long),msg('2','assistant',long),msg('3','user',long),msg('4','assistant',long),msg('5','user','最后一问')];
  const out=toRequestMessages(ms,{context:16000,reserve:2000});
  expect(out.at(-1)!.content).toBe('最后一问');expect(out.length).toBeLessThan(5);expect(out[0].role).toBe('user');
 });
 it('keeps everything when it fits',()=>{expect(toRequestMessages([msg('1','user','a'),msg('2','assistant','b'),msg('3','user','c')],{context:128000}).length).toBe(3);});
 it('estimates CJK as one token per char',()=>{expect(estimateTokens('你好世界')).toBe(8);});
});
describe('summary',()=>{
 it('replaces messages up to the summary with the summary text',()=>{
  const out=toRequestMessages([msg('1','user','旧问题'),msg('2','assistant','旧回答'),msg('3','user','新问题')],{summary:{upto:'2',text:'- 之前聊了 X'}});
  expect(out.length).toBe(3);expect(String(out[0].content)).toContain('之前聊了 X');expect(out[2].content).toBe('新问题');
  expect(JSON.stringify(out)).not.toContain('旧回答');
 });
});
describe('search and vision',()=>{
 it('prepends search results only to the last user message',()=>{
  const hits=[{title:'T',url:'https://a.com',snippet:'S'}];
  const out=toRequestMessages([msg('1','user','早先',{search:{query:'早先',hits,at:1}}),msg('2','assistant','答'),msg('3','user','现在',{search:{query:'现在',hits,at:1}})]);
  expect(String(out[0].content)).toBe('早先');expect(String(out[2].content)).toContain('[1] T');expect(String(out[2].content)).toContain('现在');
 });
 it('replaces images with a note when the model cannot see',()=>{
  const out=toRequestMessages([msg('1','user','看图',{attachments:[{id:'a',name:'p.jpg',kind:'image',mime:'image/jpeg',size:1,data:'data:image/jpeg;base64,AA'}]})],{noVision:true});
  expect(typeof out[0].content).toBe('string');expect(String(out[0].content)).toContain('不能看图');
 });
});
describe('model caps',()=>{
 it('guesses common models',()=>{
  expect(guessCaps('deepseek-reasoner')).toMatchObject({reasoning:true,vision:false});
  expect(guessCaps('deepseek-chat')).toMatchObject({reasoning:false,vision:false});
  expect(guessCaps('claude-opus-5-5')).toMatchObject({reasoning:true,vision:true,context:200000});
  expect(guessCaps('gpt-5.4').efforts).toContain('xhigh');
  expect(guessCaps('qwen-vl-max').vision).toBe(true);
  expect(guessCaps('deepseek-flash')).toMatchObject({reasoning:true,vision:true,efforts:['none','low','high','max']});
  expect(guessCaps('gemini-3-flash').efforts).toContain('minimal');
  expect(guessCaps('qwen3.5-plus')).toMatchObject({reasoning:true,efforts:['none','low','medium','high']});
  expect(guessCaps('qwen3.8-max').efforts).toContain('xhigh');
  expect(guessCaps('glm-5.3').efforts).toEqual(['low','high','max']);
  expect(guessCaps('kimi-k3.1-pro').efforts).toEqual(['low','high','max']);
  expect(guessCaps('kimi-k2.6').efforts).toEqual(['none','enabled']);
 });
 it('user settings override guesses',()=>{
  const p={id:'p',name:'x',kind:'openai',baseUrl:'',keyHint:'',models:['deepseek-chat'],modelSettings:{'deepseek-chat':{vision:true,context:64000}}} as Provider;
  expect(capsOf(p,'deepseek-chat')).toMatchObject({vision:true,context:64000,reasoning:false});
 });
});
describe('context trimming keeps a stable prefix for prompt caching',()=>{
 it('does not move the start on every new turn',()=>{
  const chunk='字'.repeat(500);const ms:Message[]=[];for(let i=0;i<60;i++)ms.push(msg(String(i),i%2?'assistant':'user',chunk+i));
  const starts:string[]=[];
  for(let n=41;n<=59;n+=2){const out=toRequestMessages(ms.slice(0,n),{context:16000,reserve:2000});expect(out[0].role).toBe('user');expect(out.at(-1)!.content).toBe(chunk+(n-1));starts.push(String(out[0].content));}
  expect(starts.length).toBe(10);expect(new Set(starts).size).toBeLessThanOrEqual(4);
 });
});
