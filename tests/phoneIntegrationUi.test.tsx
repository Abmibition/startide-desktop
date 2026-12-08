import {act} from 'react';
import {DOMImplementation} from '@xmldom/xmldom';
import {mkdtemp,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import type {Root} from 'react-dom/client';
import type {Chat} from '../src/types';
import type {PhoneLinkStatus,PhoneSettingsStatus,PhoneTaskEvent} from '../src/ext';

const doc=new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml','html',null),body=doc.createElement('body');
const proto=Object.getPrototypeOf(body),original=Object.getOwnPropertyDescriptors(proto),noop=()=>{};
const domEvents=new WeakMap<object,Map<string,EventListener[]>>();
function listen(this:object,type:string,fn:EventListener){const events=domEvents.get(this)||new Map();events.set(type,[...(events.get(type)||[]),fn]);domEvents.set(this,events);}
const inputValues=new WeakMap<object,string>();
const value={get(this:object){return inputValues.get(this)||'';},set(this:object,v:string){inputValues.set(this,String(v));}};
const properties:PropertyDescriptorMap={addEventListener:{value:listen},removeEventListener:{value:noop},scrollTo:{value:noop},focus:{value:noop},showModal:{value:noop},close:{value:noop},
 value,type:{get(this:Element){return this.getAttribute('type')||'text';},set(this:Element,v:string){this.setAttribute('type',v);}},
 style:{get(this:{_style?:object}){return this._style??={setProperty:noop};}},dataset:{get(this:{_data?:object}){return this._data??={};}},
 firstElementChild:{get(this:Element){return Array.from(this.childNodes).find(n=>n.nodeType===1);}},options:{get(this:Element){return this.getElementsByTagName('option');}}};
const invoke=vi.fn(),listeners=new Map<string,Set<(value:unknown)=>void>>(),storage=new Map<string,string>();
function emit(type:string,value:unknown){for(const cb of listeners.get(type)||[])cb(value);}
let root:Root,App:typeof import('../src/App')['default'],PhoneSettings:typeof import('../src/PhoneSettings')['PhoneSettings'];
beforeAll(async()=>{
 for(const [k,v] of Object.entries(properties))Object.defineProperty(proto,k,{...v,configurable:true});
 doc.documentElement.appendChild(body);
 const win={document:doc,innerWidth:1440,location:new URL('https://startide.invalid/'),HTMLIFrameElement:class{},dispatchEvent:noop,addEventListener:listen,removeEventListener:noop,
  startideDesktop:{invoke,platform:'win32',listen(type:string,fn:(value:unknown)=>void){const list=listeners.get(type)||new Set();list.add(fn);listeners.set(type,list);return ()=>list.delete(fn);}}};
 Object.assign(doc,{body,defaultView:win,querySelector:()=>null,compatMode:'CSS1Compat',oninput:null,addEventListener:listen,removeEventListener:noop});
 for(const [k,v] of Object.entries({window:win,location:win.location,document:doc,navigator:{onLine:true,userAgent:'StarTide test'},
  localStorage:{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)},
  IS_REACT_ACT_ENVIRONMENT:true,requestAnimationFrame:():number=>1,cancelAnimationFrame:noop,ResizeObserver:class{observe(){}disconnect(){}},
  matchMedia:()=>({matches:false,addEventListener:noop,removeEventListener:noop})}))vi.stubGlobal(k,v);
 App=(await import('../src/App')).default;PhoneSettings=(await import('../src/PhoneSettings')).PhoneSettings;
});
beforeEach(async()=>{listeners.clear();storage.clear();invoke.mockReset();root=(await import('react-dom/client')).createRoot(body);});
afterEach(async()=>{await act(async()=>root.unmount());vi.useRealTimers();});
afterAll(()=>{for(const key of Object.keys(properties)){if(original[key])Object.defineProperty(proto,key,original[key]);else delete proto[key];}vi.unstubAllGlobals();});
function dispatch(el:Element,type='click',extra:Record<string,unknown>={}){return act(async()=>{
 const ev={type,target:el,button:0,bubbles:true,stopPropagation:noop,preventDefault:noop,...extra} as unknown as Event;
 for(let n:Node|null=el;n;n=n.parentNode)for(const cb of domEvents.get(n)?.get(type)||[])cb(ev);
});}
const click=(el:Element)=>dispatch(el);

it('手机派工在历史加载期间到达，重开历史仍能读出正文、工具、会话标题和工作区',async({onTestFinished})=>{
 const {Vault}=createRequire(import.meta.url)('../desktop/vault.cjs');
 const dir=await mkdtemp(join(process.cwd(),'.phone-history-'));
 onTestFinished(()=>rm(dir,{recursive:true,force:true}));
 const openHistory=()=>new Vault(dir,Buffer.from,Buffer.from).initialize(),vault=await openHistory();
 const old={id:'old',messages:[],model:'对话模型',title:'已有记录',updatedAt:1};
 await vault.saveChats({chats:[old],order:['old']});const originalHistory=await vault.history();
 let written=Promise.resolve();
 vi.useFakeTimers();let restore!:(r:unknown)=>void;
 storage.set('startide-consent','2026-12-01');storage.set('startide-provider','p');storage.set('startide-model','对话模型');
 invoke.mockImplementation(async(method:string,args)=>{
  if(method==='restore')return {user:{id:7,username:'本机'}};
  if(method==='loadHistory')return new Promise(resolve=>{restore=resolve;});
  if(method==='saveChats')return written=vault.saveChats(args);
  if(method==='listProviders')return {providers:[{id:'p',name:'接入',kind:'openai',baseUrl:'',models:['gpt-image-1','对话模型']}]};
  if(method==='workspace.list')return {workspaces:[{id:'w',name:'手机工程',path:'C:/work'}]};
  return {};
 });
 await act(async()=>root.render(<App/>));
 const newTask:PhoneTaskEvent={kind:'newTask',taskId:'run-phone',chatId:'chat-phone',workspaceId:'w',title:'温度记录任务',provider:'p',model:'对话模型',
  message:{role:'user',content:[{type:'text',text:'读出今天的温度'},{type:'image_url',image_url:{url:'data:image/png;base64,YQ=='}}]}};
 await act(async()=>{
  emit('phone',newTask);emit('phone',newTask);
  emit('stream',{id:newTask.taskId,line:'data: {"choices":[{"delta":{"content":"实测温度"}}]}\n\n'});
  emit('stream',{id:newTask.taskId,tool:{callId:'measure',server:'__hw__',name:'read',status:'done',args:{}}});
  restore({history:originalHistory});
 });
 expect(invoke).toHaveBeenCalledWith('phone.setChatModel',expect.objectContaining({provider:'p',model:'对话模型'}));
 expect(body.textContent).toContain('温度记录任务');
 await act(async()=>{emit('stream',{id:newTask.taskId,line:'data: {"choices":[{"delta":{"content":"为 25 度。"}}]}\n\n'});emit('stream',{id:newTask.taskId,done:true});});
 await act(async()=>{await vi.advanceTimersByTimeAsync(650);});
 const save=invoke.mock.calls.filter(c=>c[0]==='saveChats').at(-1)?.[1];
 expect(save.order).toEqual(['chat-phone','old']);expect(save.userId).toBe(7);
 const chat:Chat=save.chats.find((c:Chat)=>c.id===newTask.chatId);
 expect(chat).toMatchObject({title:newTask.title,workspaceId:'w',model:'对话模型',provider:'p'});
 expect(chat.messages).toHaveLength(2);expect(chat.messages[0]).toMatchObject({role:'user',content:'读出今天的温度',attachments:[{kind:'image'}]});
 expect(chat.messages[1]).toMatchObject({role:'assistant',content:'实测温度为 25 度。',tools:[{callId:'measure'}]});
 await written;
 const reopened=await openHistory();expect((await reopened.history()).chats).toEqual([chat,old]);
 expect(invoke.mock.calls.some(c=>c[0]==='startChat')).toBe(false);
});

it('手机设置列出所有监听地址，只有点击按钮才申请防火墙权限，取消原因可见',async()=>{
 const status:PhoneLinkStatus={enabled:true,devices:[],lan:{address:'10.1.0.7',addresses:['10.1.0.7','10.22.1.8','fd12::9'],port:4567},firewall:{state:'needed',detail:'公用网络尚未放行'}};
 const declined='已取消管理员确认。Windows 防火墙可能继续阻止手机直连和短码发现。',notify=vi.fn();
 invoke.mockImplementation(async(method:string)=>{if(method==='phone.status')return status;if(method==='phone.allowFirewall')throw Error(declined);});
 await act(async()=>root.render(<PhoneSettings notify={notify}/>));
 for(const ip of ['10.1.0.7:4567','10.22.1.8:4567','[fd12::9]:4567'])expect(body.textContent).toContain(ip);
 expect(invoke.mock.calls.some(c=>c[0]==='phone.allowFirewall')).toBe(false);
 const button=Array.from(body.getElementsByTagName('button')).find(b=>b.textContent?.includes('允许手机连接（需要管理员确认）'))!;
 await click(button);expect(notify).toHaveBeenCalledWith(declined);
 await act(async()=>emit('phone',{kind:'status',...status,lan:{address:'10.2.1.2',addresses:['10.2.1.2'],port:4567},firewall:{state:'allowed'}}));
 expect(body.textContent).toContain('10.2.1.2:4567');expect(body.textContent).not.toContain('10.22.1.8:4567');expect(body.textContent).toContain('当前网络已允许手机连接');
 await act(async()=>emit('phone',{kind:'status',enabled:true,devices:[],lan:{address:'',addresses:[],port:4567}}));
 expect(body.textContent).toContain('等待连接 Wi-Fi');expect(body.textContent).not.toContain('Windows 防火墙');
 expect(Array.from(body.getElementsByTagName('button')).some(b=>b.textContent?.includes('管理员确认'))).toBe(false);
});

it.each(['chat','team'] as const)('手机 %s 的原文件名、可查看图片和文档读法都写入电脑历史',async kind=>{
 vi.useFakeTimers();
 storage.set('startide-consent','2026-12-01');
 invoke.mockImplementation(async(method:string)=>method==='restore'?{user:{id:7,username:'本机'}}:method==='loadHistory'?{history:{chats:[]}}:
  method==='listProviders'?{providers:[{id:'p',name:'接入',kind:'openai',baseUrl:'',models:['v']}]}:method==='workspace.list'?{workspaces:[]}:{});
 await act(async()=>root.render(<App/>));
 const data='data:image/png;base64,YQ==',doc={mode:'inline',docId:'d',pages:1,tokens:5,scanned:[],outline:[]};
 await act(async()=>emit('phone',{kind:'newTask',taskId:'up',chatId:'up',provider:'p',model:'v',title:'任务',taskKind:kind,
  prompt:'检查灯色',message:{role:'user',content:[{type:'text',text:'检查灯色\n电脑提取的文字'},{type:'image_url',image_url:{url:data}}]},
  attachments:[{id:'p',name:'现场.png',mime:'image/png',size:1,kind:'image'},{id:'f',name:'说明.docx',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',size:50,kind:'document',text:'电脑提取的文字',doc}]}));
 await act(async()=>{emit('stream',{id:'up',done:true});await vi.advanceTimersByTimeAsync(800);});
 const save=invoke.mock.calls.filter(c=>c[0]==='saveChats').at(-1)?.[1];
 expect(save.chats.find((c:Chat)=>c.id==='up').messages[0]).toMatchObject({role:'user',content:'检查灯色',
  attachments:[{kind:'image',name:'现场.png',data},{kind:'document',name:'说明.docx',text:'电脑提取的文字',doc}]});
});

it('从手机收到的协作和调试分别写入对应会话，保留已核准权限与任务参数',async()=>{
 vi.useFakeTimers();storage.set('startide-consent','2026-12-01');
 invoke.mockImplementation(async(method:string)=>{
  if(method==='restore')return {user:{id:8,username:'本机'}};
  if(method==='loadHistory')return {history:{version:1,chats:[]}};
  if(method==='listProviders')return {providers:[{id:'p',name:'接入',kind:'openai',baseUrl:'',models:['主模型']}]};
  if(method==='workspace.list')return {workspaces:[]};
  return {};
 });
 await act(async()=>root.render(<App/>));
 const team={main:{provider:'p',model:'主模型'},models:[],dispatch:'prefer',askBeforeHelp:false,maxConcurrent:null};
 const observe={methods:['video','confirm'],notes:'录像后核对显示值'};
 const autodebug={taskId:'debug',goal:'看输出',criteria:[],observe,mode:'semi',hoursLimit:null,fixedDevice:false};
 await act(async()=>{
  for(const [id,ext,permission] of [['team',{team},'workspace'],['autodebug',{autodebug},'ask']] as const){
   emit('phone',{kind:'newTask',taskId:id,chatId:id,taskKind:id,model:'主模型',provider:'p',title:'来自手机',ext,permission,message:{role:'user',content:'核对结果'}});
   emit('stream',{id,done:true});
  }
 });
 await act(async()=>{await vi.advanceTimersByTimeAsync(800);});
 const chats=invoke.mock.calls.filter(c=>c[0]==='saveChats').at(-1)?.[1]?.chats;
 expect(chats).toEqual(expect.arrayContaining([expect.objectContaining({kind:'team',ext:{team},permissionMode:'workspace'}),
  expect.objectContaining({kind:'autodebug',ext:{autodebug:expect.objectContaining(autodebug)},phonePermission:'ask',permissionMode:'readonly'})]));
 const {normalizeChat,buildExt}=await import('../src/chatKind'),{restoreTaskObservation}=await import('../src/autodebugRules');
 const reopened=normalizeChat(JSON.parse(JSON.stringify(chats.find((c:Chat)=>c.kind==='autodebug'))));
 const saved=reopened.ext!.autodebug!,resumed=restoreTaskObservation(saved)??saved;
 expect(buildExt({ext:{autodebug:resumed}},[])?.autodebug).toMatchObject({observe});
 expect(invoke.mock.calls.some(c=>c[0]==='startChat')).toBe(false);
});

it('默认无中转时可在高级里填写和清空地址，保存后立即显示实际连接状态',async()=>{
 let status:PhoneSettingsStatus={enabled:true,devices:[],relay:null,allowFullPermission:false};
 const notify=vi.fn();
 invoke.mockImplementation(async(method:string,args)=>{
  if(method==='phone.setRelay'){status={...status,relay:args.url?{url:args.url,connected:true}:null};return {};}
  if(method==='phone.setAllowFullPermission')status={...status,...args};
  return status;
 });
 await act(async()=>root.render(<PhoneSettings notify={notify}/>));
 expect(body.textContent).toContain('未设置中转，不在同一网络时连不上');
 const details=body.getElementsByTagName('details')[0];
 expect(details.getElementsByTagName('summary')[0].textContent).toBe('高级');
 const input=details.getElementsByTagName('input')[0],save=details.getElementsByTagName('button')[0];
 expect(input.getAttribute('aria-label')).toBe('中转地址');expect(value.get.call(input)).toBe('');
 value.set.call(input,'  wss://example.invalid/link  ');await dispatch(input,'input');await click(save);
 expect(invoke).toHaveBeenCalledWith('phone.setRelay',{url:'wss://example.invalid/link'});
 expect(value.get.call(input)).toBe('wss://example.invalid/link');expect(body.textContent).toContain('中转已连接');
 value.set.call(input,'');await dispatch(input,'input');await click(save);
 expect(invoke).toHaveBeenCalledWith('phone.setRelay',{url:''});expect(body.textContent).toContain('未设置中转');
 expect(notify).toHaveBeenCalledWith('中转地址已保存');expect(details.getElementsByTagName('input')[0]).toBe(input);
 const toggle=Array.from(body.getElementsByTagName('button')).find(b=>b.getAttribute('aria-label')==='允许手机派完全权限的任务')!;
 expect(toggle.getAttribute('aria-checked')).toBe('false');
 await click(toggle);
 expect(invoke).toHaveBeenCalledWith('phone.setAllowFullPermission',{allowFullPermission:true});
 expect(toggle.getAttribute('aria-checked')).toBe('true');
 await act(async()=>emit('phone',{kind:'status',...status,relay:{url:'wss://example.invalid/link',connected:true}}));
 expect(value.get.call(input)).toBe('wss://example.invalid/link');
});

it.each([[false,'拒绝'],[true,'允许']] as const)('点配对弹窗外、按 Esc 均保持配对，只有按下「%s / %s」才答复',async(ok,label)=>{
 const {PhonePairingDialog}=await import('../src/PhoneSettings');
 await act(async()=>root.render(<PhonePairingDialog notify={noop}/>));
 await act(async()=>emit('phone',{kind:'pairing',pairingId:'pair',sas:'000042'}));
 const dialog=body.getElementsByTagName('dialog')[0];
 Object.assign(dialog,{getBoundingClientRect:()=>({left:20,top:20,right:100,bottom:100})});
 await dispatch(dialog,'click',{clientX:0,clientY:0});await dispatch(dialog,'keydown',{key:'Escape'});
 const preventDefault=vi.fn();await dispatch(dialog,'cancel',{preventDefault});
 expect(preventDefault).toHaveBeenCalled();expect(invoke).not.toHaveBeenCalled();
 expect(body.getElementsByTagName('dialog')[0]).toBe(dialog);
 const buttons=Array.from(dialog.getElementsByTagName('button'));expect(buttons.map(b=>b.textContent)).toEqual(['拒绝','允许']);
 invoke.mockResolvedValue({});await click(buttons.find(b=>b.textContent===label)!);
 expect(invoke).toHaveBeenCalledExactlyOnceWith('phone.confirmPairing',{pairingId:'pair',ok});
 expect(body.getElementsByTagName('dialog').length).toBe(0);
});
