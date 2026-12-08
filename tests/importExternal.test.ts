import {describe,expect,it} from 'vitest';
import {parseExternalExport} from '../src/importExternal';

// 结构按 ChatGPT「导出数据」里的 conversations.json：消息树 + current_node，含被编辑掉的旧分支、系统消息、工具调用、思考、图片
const chatgpt=[{
 title:'树莓派串口',create_time:1794400000.5,update_time:1794400300.1,current_node:'a2',
 mapping:{
  root:{id:'root',message:null,parent:null,children:['sys']},
  sys:{id:'sys',message:{author:{role:'system'},content:{content_type:'text',parts:['']},metadata:{is_visually_hidden_from_conversation:true}},parent:'root',children:['u1old','u1']},
  u1old:{id:'u1old',message:{author:{role:'user'},create_time:1794400001,content:{content_type:'text',parts:['旧问题（已编辑）']}},parent:'sys',children:[]},
  u1:{id:'u1',message:{author:{role:'user'},create_time:1794400010,content:{content_type:'multimodal_text',parts:[{content_type:'image_asset_pointer',asset_pointer:'file-service://x'},'这个接线对吗？']}},parent:'sys',children:['th']},
  th:{id:'th',message:{author:{role:'assistant'},create_time:1794400011,content:{content_type:'thoughts',thoughts:[{summary:'看接线',content:'TX 接 RX'}]},metadata:{model_slug:'gpt-6.1'}},parent:'u1',children:['call']},
  call:{id:'call',message:{author:{role:'assistant'},recipient:'web.run',create_time:1794400012,content:{content_type:'code',language:'json',text:'{"q":"x"}'}},parent:'th',children:['tool']},
  tool:{id:'tool',message:{author:{role:'tool'},create_time:1794400013,content:{content_type:'text',parts:['搜索结果']}},parent:'call',children:['a1']},
  a1:{id:'a1',message:{author:{role:'assistant'},recipient:'all',create_time:1794400020,content:{content_type:'text',parts:['TX 要接 RX。']},metadata:{model_slug:'gpt-6.1'}},parent:'tool',children:['u2']},
  u2:{id:'u2',message:{author:{role:'user'},create_time:1794400100,content:{content_type:'text',parts:['波特率呢']}},parent:'a1',children:['a2']},
  a2:{id:'a2',message:{author:{role:'assistant'},create_time:1794400110,content:{content_type:'text',parts:['115200。']},metadata:{model_slug:'gpt-6.1'}},parent:'u2',children:[]},
 },
}];

// 结构按 claude.ai「Export data」里的 conversations.json
const claude=[{
 uuid:'c1',name:'论文摘要',created_at:'2026-11-10T08:00:00.000Z',updated_at:'2026-11-10T08:05:00.000Z',
 chat_messages:[
  {uuid:'m1',sender:'human',text:'帮我改摘要',content:[{type:'text',text:'帮我改摘要'}],created_at:'2026-11-10T08:00:00.000Z',attachments:[{file_name:'abstract.txt',file_type:'txt',file_size:12,extracted_content:'原摘要内容'}],files:[]},
  {uuid:'m2',sender:'assistant',text:'',content:[{type:'thinking',thinking:'先看结构'},{type:'text',text:'改好了：……'}],created_at:'2026-11-10T08:01:00.000Z',attachments:[],files:[]},
  {uuid:'m3',sender:'human',text:'',content:[],created_at:'2026-11-10T08:02:00.000Z',attachments:[],files:[]},
 ],
},{uuid:'c2',name:'空对话',created_at:'2026-11-10T09:00:00.000Z',updated_at:'2026-11-10T09:00:00.000Z',chat_messages:[]}];

describe('ChatGPT 导出',()=>{
 const result=parseExternalExport(JSON.stringify(chatgpt))!;
 const chat=result.chats[0];
 it('识别来源并只取当前分支',()=>{
  expect(result.source).toBe('chatgpt');
  expect(chat.messages.map(m=>m.role+':'+m.content)).toEqual(['user:这个接线对吗？','assistant:TX 要接 RX。','user:波特率呢','assistant:115200。']);
 });
 it('图片记为占位、思考归到助手消息、时间换成毫秒、带模型名',()=>{
  expect(chat.messages[0].attachments?.[0].kind).toBe('image');
  expect(chat.messages[1].reasoning).toContain('TX 接 RX');
  expect(chat.messages[1].model).toBe('gpt-6.1');
  expect(chat.messages[0].createdAt).toBe(1794400010000);
  expect(chat.title).toBe('树莓派串口');
 });
});

describe('Claude 导出',()=>{
 const result=parseExternalExport(JSON.stringify(claude))!;
 it('识别来源，跳过空对话和空消息',()=>{
  expect(result.source).toBe('claude');
  expect(result.chats).toHaveLength(1);
  expect(result.skipped).toBe(1);
  expect(result.chats[0].messages.map(m=>m.role)).toEqual(['user','assistant']);
 });
 it('附件文字保留为文档附件，思考单独存放',()=>{
  const [user,assistant]=result.chats[0].messages;
  expect(user.attachments?.[0]).toMatchObject({name:'abstract.txt',kind:'document',text:'原摘要内容'});
  expect(assistant.content).toBe('改好了：……');
  expect(assistant.reasoning).toBe('先看结构');
  expect(user.createdAt).toBe(Date.parse('2026-11-10T08:00:00.000Z'));
 });
});

describe('其他文件',()=>{
 it('不是导出格式返回 null',()=>{
  expect(parseExternalExport('{"a":1}')).toBeNull();
  expect(parseExternalExport('不是 json')).toBeNull();
  expect(parseExternalExport('[]')).toBeNull();
 });
});
