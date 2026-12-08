import {describe,expect,it} from 'vitest';
import {toMarkdown,safeName} from '../src/exportMd';
import {parseChatMarkdown,chatKey,resolvePath} from '../src/importMd';
import type {Chat} from '../src/types';

const PNG='data:image/png;base64,iVBORw0KGgo=';
const JPG='data:image/jpeg;base64,/9j/4AAQ';
const at=(s:number)=>new Date(2026,10,10,9,0,s).getTime();
const chat:Chat={id:'c1',title:'画一只猫',model:'gpt-5',updatedAt:at(40),messages:[
 {id:'1',role:'user',content:'帮我写个函数\n## 这不是消息标题\n```py\nprint(1)\n```',createdAt:at(1),attachments:[{id:'a',name:'截图 (1).jpg',kind:'image',mime:'image/jpeg',size:9,data:JPG},{id:'b',name:'说明.pdf',kind:'document',mime:'application/pdf',size:9}]},
 {id:'2',role:'assistant',model:'claude-opus-5',content:'好的：\n\n## 步骤\n1. 先这样',createdAt:at(2),search:{query:'q',at:at(2),hits:[{title:'文档 [官方]',url:'https://a.example/x',snippet:''}]}},
 {id:'3',role:'user',content:'画一只猫',createdAt:at(3)},
 {id:'4',role:'assistant',model:'gpt-image-2',content:'',createdAt:at(4),draw:{prompt:'一只橘猫 [写实]',size:'1024x1024',quality:'auto',image:PNG}},
]};

function roundTrip(c:Chat,me='小王',withImages=true,archived=false){
 const files=new Map<string,string>();const used=new Set<string>();let k=0;
 const md=toMarkdown(c,me,withImages?(url,hint)=>{const f=safeName(`${hint}-${++k}`,used,url.startsWith('data:image/png')?'.png':'.jpg');files.set('备份/images/'+f,url);return f;}:undefined);
 const path=archived?'备份/已归档/x.md':'备份/x.md';
 const text=archived?md.replace(/\]\(images\//g,'](../images/'):md;
 return parseChatMarkdown(text.replace(/\n/g,'\r\n'),{me,archived,image:rel=>files.get(resolvePath(path,rel))});
}

describe('导入历史对话',()=>{
 it('导出再导入：角色、内容、附件、画图、搜索来源都还原',()=>{
  const r=roundTrip(chat)!;
  expect(r.title).toBe('画一只猫');
  expect(r.messages.map(m=>m.role)).toEqual(['user','assistant','user','assistant']);
  expect(r.messages[0].content).toBe(chat.messages[0].content);
  expect(r.messages[0].attachments?.map(a=>[a.name,a.kind,a.data])).toEqual([['截图 (1).jpg','image',JPG],['说明.pdf','document',undefined]]);
  expect(r.messages[1].content).toBe('好的：\n\n## 步骤\n1. 先这样');
  expect(r.messages[1].model).toBe('claude-opus-5');
  expect(r.messages[1].search?.hits[0]).toMatchObject({title:'文档 [官方]',url:'https://a.example/x'});
  expect(r.messages[3].draw).toMatchObject({prompt:'一只橘猫 [写实]',image:PNG,edit:false});
  expect(r.messages.map(m=>m.createdAt)).toEqual(chat.messages.map(m=>m.createdAt));
  expect(r.titleSource).toBe('manual');
  expect(chatKey(r)).toBe(chatKey(chat));
 });
 it('不带图片导出：图片变成占位附件，不报错',()=>{
  const r=roundTrip(chat,'小王',false)!;
  expect(r.messages[0].attachments?.[0]).toMatchObject({name:'截图 (1).jpg',kind:'image'});
  expect(r.messages[0].attachments?.[0].data).toBeUndefined();
  expect(r.messages[3].draw?.image).toBeUndefined();
 });
 it('已归档文件夹里的对话：../images 路径能找到图，标成已归档',()=>{
  const r=roundTrip(chat,'小王',true,true)!;
  expect(r.archived).toBe(true);
  expect(r.messages[3].draw?.image).toBe(PNG);
 });
 it('不知道昵称时，第一条消息的名字当作「我」',()=>{
  const md=toMarkdown(chat,'阿文');
  const r=parseChatMarkdown(md)!;
  expect(r.messages.map(m=>m.role)).toEqual(['user','assistant','user','assistant']);
 });
 it('不是导出格式的文件返回 null',()=>{
  expect(parseChatMarkdown('随便一段笔记\n## 标题')).toBeNull();
  expect(parseChatMarkdown('# 只有标题')).toBeNull();
 });
 it('零点写成 24 时也能解析',()=>{
  const r=parseChatMarkdown('# t\n\n## 我  ·  2026/11/10 24:05:00\n\n你好\n')!;
  expect(new Date(r.messages[0].createdAt).getHours()).toBe(0);
 });
 it('图片文件名带括号（同名时导出加的「 (2)」）也能找到',()=>{
  const md='# t\n\n## 我  ·  2026/11/10 9:00:00\n\n![a](images/猫-1 (2).png)\n\n看看\n';
  const r=parseChatMarkdown(md,{image:rel=>resolvePath('备份/x.md',rel)==='备份/images/猫-1 (2).png'?PNG:undefined})!;
  expect(r.messages[0].attachments?.[0].data).toBe(PNG);
  expect(r.messages[0].content).toBe('看看');
 });
});
