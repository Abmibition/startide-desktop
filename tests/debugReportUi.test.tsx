import {act,useState} from 'react';
import type {ReactNode} from 'react';
import {DOMImplementation} from '@xmldom/xmldom';
import JSZip from 'jszip';
import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import type {Root} from 'react-dom/client';
import type {Chat,Provider} from '../src/types';
import type {DebugProposal,MethodObservation,ObserveAnswer,ObserveConfig,ObserveRecord,ReportCriterion,ReportHwEvent,ReportRecord,ReportRound} from '../src/ext';
import type {AutoDebugStart} from '../src/AutoDebug';
import {buildExt,normalizeChats} from '../src/chatKind';
import {projectKey,withObservation} from '../src/autodebugRules';

const api=vi.fn(),listeners=new Map<string,Set<(ev:unknown)=>void>>(),storage=new Map<string,string>();
const provider:Provider={id:'p',name:'测试接入',modelSettings:{m:{vision:true}},models:['m'],keyHint:'',baseUrl:'',kind:'openai'};
const config={kind:'Keil',build:'build',flash:'flash',serial:{port:'COM5',baud:115200},humanSteps:['按复位']};
const setup={taskId:'mine',goal:'核对屏幕',criteria:[],observe:'serial+photo' as const,mode:'semi' as const,hoursLimit:null,fixedDevice:false};
const initial:Chat={id:'c',workspaceId:'w',kind:'autodebug',title:'读数',ext:{autodebug:setup},messages:[],updatedAt:1,model:'m'};
const proposal:DebugProposal={taskId:'mine',proposalId:'plan',config,criteria:[{id:'stable',text:'温度稳定',how:'读串口'}],observe:{serial:true,listen:[],photo:'ask',notes:'拍下本轮屏幕'}};
const round:ReportRound={n:8,at:1,changes:['oled.c'],build:{ok:true,summary:'编译无错误'},flash:{ok:true,summary:'下载已校验'},serial:'24°C',photos:[],verdict:'显示正常'};

// 沿用手机端交互测试的 XML DOM，点击、文件选择和 IPC 都经过真实 React 组件。
const doc=new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml','html',null);
const body=doc.createElement('body'),target=doc.createElement('div');
const proto=Object.getPrototypeOf(body),original=Object.getOwnPropertyDescriptors(proto);
const events=new WeakMap<object,Map<string,EventListener[]>>(),noop=()=>{};
function listen(this:object,key:string,fn:EventListener){const map=events.get(this)||new Map<string,EventListener[]>();map.set(key,[...map.get(key)||[],fn]);events.set(this,map);}
const values=new WeakMap<object,string>();
const value={get(this:object){return values.get(this)||'';},set(this:object,v:string){values.set(this,String(v));}};
const checks=new WeakMap<object,boolean>();
const checked={get(this:object){return checks.get(this)??false;},set(this:object,v:boolean){checks.set(this,v);}};
const properties:PropertyDescriptorMap={addEventListener:{value:listen},removeEventListener:{value:noop},focus:{value:noop},showModal:{value:noop},close:{value:noop},scrollTo:{value:noop},value,checked,
 getContext:{value:()=>({drawImage:noop})},toDataURL:{value:()=>'data:image/jpeg;base64,AQID'},
 dataset:{get(this:{_dataset?:object}){return this._dataset??={};}},firstElementChild:{get(this:Element){return Array.from(this.childNodes).find(n=>n.nodeType===1);}},
 type:{get(this:Element){return this.getAttribute('type')||'text';},set(this:Element,v:string){this.setAttribute('type',v);}},
 options:{get(this:Element){return this.getElementsByTagName('option');}},style:{get(this:{_style?:object}){return this._style??={setProperty:noop};}}};
let root:Root,AutoDebug:typeof import('../src/AutoDebug'),hardware:typeof import('../src/useHwTask');
beforeAll(async()=>{
 for(const [k,v] of Object.entries(properties))Object.defineProperty(proto,k,{...v,configurable:true});
 body.appendChild(target);doc.documentElement.appendChild(body);
 const host={invoke:api,listen(event:string,fn:(v:unknown)=>void){const bucket=listeners.get(event)||new Set();bucket.add(fn);listeners.set(event,bucket);return ()=>bucket.delete(fn);}};
 const win={document:doc,innerWidth:1440,location:new URL('https://startide.invalid/'),HTMLIFrameElement:class{},startideDesktop:host,addEventListener:listen,removeEventListener:noop};
 Object.assign(doc,{defaultView:win,body,compatMode:'CSS1Compat',querySelector:()=>null,
  querySelectorAll:(selector:string)=>Array.from(body.getElementsByTagName('input')).filter(el=>el.getAttribute('type')==='radio'&&selector.includes('name="'+(el as HTMLInputElement).name+'"')),
  oninput:null,addEventListener:listen,removeEventListener:noop});
 vi.stubGlobal('window',win);vi.stubGlobal('document',doc);vi.stubGlobal('location',win.location);vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.stubGlobal('navigator',{onLine:true,userAgent:'StarTide test'});
 vi.stubGlobal('localStorage',{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)});
 vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:noop,removeEventListener:noop}));
 vi.stubGlobal('requestAnimationFrame',()=>1);vi.stubGlobal('cancelAnimationFrame',noop);
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
 vi.stubGlobal('createImageBitmap',async()=>({width:1,height:1,close:noop}));
 AutoDebug=await import('../src/AutoDebug');hardware=await import('../src/useHwTask');
});
beforeEach(async()=>{api.mockReset();listeners.clear();storage.clear();const {createRoot}=await import('react-dom/client');root=createRoot(target);});
afterEach(async()=>{await act(async()=>root.unmount());hardware.clearProposal('mine');hardware.clearProposal('background');});
afterAll(()=>{for(const k of Object.keys(properties)){if(original[k])Object.defineProperty(proto,k,original[k]);else delete proto[k];}vi.unstubAllGlobals();});
const all=(tag:string)=>Array.from(body.getElementsByTagName(tag));
function button(name:string){const b=all('button').find(el=>el.textContent?.trim()===name||el.getAttribute('aria-label')===name);if(!b)throw Error('未找到按钮 '+name);return b;}
async function dispatch(el:Element,type='click'){
 const ev={type,target:el,button:0,bubbles:true,preventDefault:noop,stopPropagation:noop};
 await act(async()=>{for(let p:Node|null=el;p;p=p.parentNode)for(const fn of events.get(p)?.get(type)||[])fn(ev as unknown as Event);});
}
const click=(name:string)=>dispatch(button(name));
const mount=(el:ReactNode)=>act(async()=>{root.render(el);});
const emit=(ev:ReportHwEvent)=>act(async()=>{for(const fn of listeners.get('hw')||[])fn(ev);});
function field(label:string,index=0){
 const element=all('label').filter(el=>el.textContent?.startsWith(label))[index]?.getElementsByTagName('input')[0];
 if(!element)throw Error('未找到输入框 '+label);
 return element as HTMLInputElement;
}
async function typeInto(el:Element,text:string){value.set.call(el,text);await dispatch(el,'input');}
async function choose(el:HTMLInputElement){checked.set.call(el,true);await dispatch(el);}
const workspace={id:'w',name:'工程',path:'C:/dev'};

it('状态栏按当前运行显示拍照、录像和确认，断线重连和结束请求立即更新',async()=>{
 const {PhoneRequests}=await import('../src/PhoneToolCard');
 let online=true;
 api.mockImplementation(async m=>m==='phone.status'?{enabled:true,devices:[{online}]}:{});
 const render=(kind:'capture'|'ask',media:'photo'|'video',state='waiting',taskId='run')=>{
  const request={kind,state,requestId:'request',taskId,body:{kind:media}};
  return mount(<PhoneRequests.Provider value={{request}}><AutoDebug.AutoDebugBar chat={initial} streamId="run" paused={false} rounds={3} panelOpen={false} onStop={noop} onTogglePanel={noop}/></PhoneRequests.Provider>);
 };
 const status=()=>all('strong').find(el=>el.getAttribute('role')==='status')!;
 const phone=()=>all('span').find(el=>el.getAttribute('aria-label')?.startsWith('PHONE · '))!;
 await render('capture','photo','waiting','elsewhere');expect(status().getAttribute('title')).toBe('运行中');expect(api).not.toHaveBeenCalled();
 await render('capture','photo');expect(status().textContent).toBe('WAIT');expect(status().getAttribute('title')).toContain('等你在手机上拍照');expect(all('span').some(el=>el.getAttribute('title')==='第 3 轮')).toBe(true);
 expect(phone().getElementsByTagName('i')[0].getAttribute('class')).toContain('amber');
 const device=async(value:boolean)=>{online=value;await act(async()=>{for(const fn of listeners.get('phone')||[])fn({kind:'device'});});};
 await device(false);expect(status().getAttribute('title')).toContain('等待手机重连');
 await render('capture','photo','reconnecting');expect(phone().getAttribute('aria-label')).toContain('等待手机重连');
 expect(all('section').some(el=>el.textContent?.includes('连接恢复后会自动发送这次拍摄请求'))).toBe(true);
 await render('capture','photo');
 await device(true);await render('capture','video');expect(status().getAttribute('title')).toContain('等你在手机上录像');
 await render('ask','photo');expect(status().getAttribute('title')).toContain('等你在手机上确认');
 await render('ask','photo','timeout');expect(status().getAttribute('title')).toBe('运行中');expect(status().getAttribute('title')).not.toContain('等你在手机上');
});

const wizardProps={providers:[provider],current:{provider:'p',model:'m'},workspaces:[workspace],workspaceId:'w',verifiedProjects:[],onStart:noop,onClose:noop,onChooseWorkspace:noop};
const labeled=(tag:string,label:string)=>all(tag).find(el=>el.getAttribute('aria-label')===label)!;
async function openOptions(label:string){
 if(button(label).getAttribute('aria-expanded')!=='true')await click(label);
 return all('button').filter(el=>el.getAttribute('role')==='option');
}
async function selectValue(label:string,id:string){
 const option=(await openOptions(label)).find(o=>o.getAttribute('data-value')===id);
 if(!option)throw Error('找不到选项 '+id);await dispatch(option);
}

it('从同工作区的对话预填已确认的方案，编辑后用新的任务编号发送',async()=>{
 const observe:MethodObservation={methods:['photo','confirm'],notes:'拍清刻度'};
 const lastConfig={...config,build:'编译旧工程',board:'旧板',observe,criteria:['刻度清晰']};
 const record:ObserveRecord={rounds:[round],plan:{config:lastConfig,observe}};
 const source:Chat={...initial,title:'仪表读数',updatedAt:Date.UTC(2026,10,30),provider:'p',debugRecord:record,
  ext:{autodebug:{...setup,goal:'读取上一版仪表',hoursLimit:null,projectConfig:{...config,build:'尚未确认的配置'}}}};
 const older={...source,id:'older',title:'旧记录',updatedAt:1,ext:{autodebug:{...setup,taskId:'oldest'}}};
 const chats=[older,{...source,id:'foreign',workspaceId:'elsewhere'},{...source,id:'chat',ext:undefined},source];
 const start=vi.fn<(s:AutoDebugStart)=>void>();
 api.mockImplementation(async m=>m==='hw.detectProject'?{found:true,config:{...config,criteria:['工作区标准']},notes:[]}:m==='hw.envCheck'?{items:[{key:'build',ok:true}]}:m==='phone.status'?{devices:[]}:m==='hw.serialPorts'?{ports:[]}:{});
 await mount(<AutoDebug.AutoDebugDialog {...wizardProps} chats={chats} onStart={start}/>);
 const choices=await openOptions('从以前的任务继续');
 expect(choices.map(c=>c.getAttribute('data-value'))).toEqual(['',source.id,older.id]);
 expect(choices[1].getElementsByTagName('span')[0].textContent).toBe('仪表读数');
 const date=new Date(source.updatedAt);expect(choices[1].textContent).toContain((date.getMonth()+1)+'/'+date.getDate()+' · R8');expect(choices[1].textContent).toContain('读取上一版仪表');
 expect(value.get.call(labeled('textarea','调试目标'))).toBe('');
 await selectValue('从以前的任务继续',source.id);
 expect(value.get.call(labeled('textarea','调试目标'))).toBe(source.ext!.autodebug!.goal);
 expect(value.get.call(labeled('input','成功标准 1'))).toBe('刻度清晰');
 expect(field('编译命令').value).toBe(lastConfig.build);expect(field('板子 / 芯片').value).toBe('旧板');
 expect(button('拍照').getAttribute('aria-pressed')).toBe('true');
 expect(value.get.call(labeled('textarea','观察说明'))).toBe('拍清刻度');expect(field('不限').checked).toBe(true);
 await typeInto(labeled('textarea','调试目标'),'读取新仪表');await typeInto(labeled('input','成功标准 1'),'误差小于一格');
 await typeInto(field('编译命令'),'编译新工程');await typeInto(labeled('textarea','观察说明'),'加上参照物');await click('拍照');
 await click('下一步：环境检查');await click('开始调试');
 const packet=start.mock.calls[0][0],expected={methods:['confirm'],notes:'加上参照物'};
 expect(packet.setup.taskId).not.toBe(setup.taskId);expect(packet.chatId).not.toBe(source.id);
 expect(packet.setup).toMatchObject({continueFrom:setup.taskId,continueFromTitle:source.title,goal:'读取新仪表',criteria:['误差小于一格'],hoursLimit:null,observe:expected,projectConfig:{build:'编译新工程',board:'旧板',observe:expected}});
 const reopened=normalizeChats([{...initial,ext:{autodebug:packet.setup}}])[0],wire=buildExt(reopened,[])!.autodebug;
 expect(wire).toMatchObject({continueFrom:setup.taskId,taskId:packet.setup.taskId,goal:'读取新仪表',observe:expected});
 expect(wire).not.toHaveProperty('projectConfig');expect(wire).not.toHaveProperty('continueFromTitle');
});

it('取消接续或切换工作区会清空草稿，迟到的识别结果不会盖过历史设置',async()=>{
 const oldProject:ObserveConfig={...config,build:'旧版构建',board:'旧板',observe:{methods:['probe']}};
 const old:Chat={...initial,ext:{autodebug:{...setup,projectKey:projectKey(oldProject),criteria:['历史标准'],hoursLimit:3,mode:'full'}}};
 let finish!:(r:unknown)=>void;
 api.mockImplementation(async(m,args)=>m==='hw.detectProject'?(args.workspaceId==='w'?new Promise(resolve=>{finish=resolve;}):{found:true,config:{...config,build:'另一工程'},notes:[]}):m==='phone.status'?{devices:[]}:m==='hw.serialPorts'?{ports:[]}:{});
 await mount(<AutoDebug.AutoDebugDialog {...wizardProps} chats={[old]} workspaces={[workspace,{...workspace,id:'w2',name:'另一工程'}]}/>);
 await selectValue('从以前的任务继续',old.id);
 expect(field('编译命令').value).toBe('旧版构建');await typeInto(field('编译命令'),'用户刚编辑的命令');
 await act(async()=>finish({found:true,config:{...config,verified:true,criteria:['工作区标准']},notes:[]}));
 expect(field('编译命令').value).toBe('用户刚编辑的命令');expect(field('全自动执行').hasAttribute('disabled')).toBe(true);
 expect(value.get.call(labeled('input','总时长（小时）'))).toBe('3');
 await selectValue('从以前的任务继续','');expect(value.get.call(labeled('textarea','调试目标'))).toBe('');
 expect(value.get.call(labeled('input','成功标准 1'))).toBe('');expect(field('编译命令').value).toBe(config.build);
 expect(value.get.call(labeled('input','总时长（小时）'))).toBe('8');
 await selectValue('从以前的任务继续',old.id);await selectValue('工作区','w2');
 expect(await openOptions('从以前的任务继续')).toHaveLength(1);await click('从以前的任务继续');
 expect(value.get.call(labeled('textarea','调试目标'))).toBe('');expect(field('编译命令').value).toBe('另一工程');
 await selectValue('工作区','w');expect(value.get.call(labeled('textarea','调试目标'))).toBe('');
});

it('接续全自动任务保留模式和时长，仍须本次确认并通过环境检查',async()=>{
 const snapshot={...config,humanSteps:[],observe:{methods:['confirm'] as MethodObservation['methods']}};
 const old={...initial,ext:{autodebug:withObservation({...setup,projectConfig:{...snapshot,verified:true},mode:'full',hoursLimit:2},snapshot.observe)}};
 const start=vi.fn();
 api.mockImplementation(async m=>m==='hw.detectProject'?{found:true,config:{...snapshot,verified:true},notes:[]}:m==='hw.envCheck'?{items:[{key:'full',ok:false,label:'全自动',detail:'设备已更换'}]}:m==='phone.status'?{devices:[]}:{});
 await mount(<AutoDebug.AutoDebugDialog {...wizardProps} chats={[old]} onStart={start}/>);
 await selectValue('从以前的任务继续',old.id);expect(field('全自动执行').checked).toBe(true);
 expect(value.get.call(labeled('input','总时长（小时）'))).toBe('2');
 await click('下一步：环境检查');expect(button('我明白，打开全自动')).toBeDefined();
 await click('我明白，打开全自动');expect(button('开始全自动调试').hasAttribute('disabled')).toBe(true);expect(start).not.toHaveBeenCalled();
});

it('接续来源可打开同工作区的原对话，移除原对话后仍显示保存的标题',async()=>{
 const child={...initial,id:'child',ext:{autodebug:{...setup,taskId:'new',continueFrom:setup.taskId,continueFromTitle:'原来的标题'}}};
 const open=vi.fn(),other={...initial,id:'foreign',workspaceId:'other'};
 await mount(<AutoDebug.DebugOrigin chat={child} chats={[other,initial,child]} onOpen={open}/>);
 await click(initial.title);expect(open).toHaveBeenCalledWith(initial);
 await mount(<AutoDebug.DebugOrigin chat={child} chats={[other,child]} onOpen={open}/>);
 expect(body.textContent).toContain('接续自：原来的标题');expect(all('button')).toHaveLength(0);
});
function LiveReport({first=initial}:{first?:Chat}={}){
 const [chats,setChats]=useState([first,{...initial,id:'other',ext:{autodebug:{...setup,taskId:'background'}}}]),[open,setOpen]=useState(false);
 const chat=chats[0],task=hardware.useHwTask('mine',setChats,chat.debugRecord);
 return <><AutoDebug.AutoDebugBar chat={chat} streamId="s" paused={false} rounds={task.rounds.length} onStop={noop} panelOpen={open} onTogglePanel={()=>setOpen(!open)}/>
  {open&&<AutoDebug.AutoDebugPanel chat={chat} task={task} onClose={()=>setOpen(false)}/>}</>;
}

it('按任务显示方案，编辑后确认；提交失败保留草稿，较早的时间线只更新轮次',async()=>{
 let release!:(r:unknown)=>void,shouldFail=true;
 api.mockImplementation(async(method:string)=>{
  if(method==='hw.timeline')return new Promise(resolve=>{release=resolve;});
  if(method==='hw.notes')return {text:'笔记'};
  if(method==='hw.answerProposal'&&shouldFail){shouldFail=false;throw Error('暂时无法保存');}
  return {ok:true};
 });
 await mount(<LiveReport/>);
 await emit({kind:'proposal',...proposal,taskId:'background',proposalId:'elsewhere'});expect(body.textContent).not.toContain('确认调试方案');
 await emit({kind:'proposal',...proposal});expect(body.textContent).toContain('确认调试方案');expect(body.textContent).toContain('监听串口');
 const build=all('input').find(el=>(el as HTMLInputElement).value==='build')!;
 value.set.call(build,'编译新工程');await dispatch(build,'input');
 await click('拍照');
 await click('添加只读串口');await click('删除监听串口 1');
 await click('确认');expect(body.textContent).toContain('暂时无法保存');await click('确认');
 const observe={methods:['serial'],notes:proposal.observe!.notes};
 expect(api).toHaveBeenCalledWith('hw.answerProposal',{taskId:'mine',proposalId:'plan',accept:true,config:{...config,build:'编译新工程',listen:[],observe},criteria:proposal.criteria,observe});
 expect(body.textContent).not.toContain('确认调试方案');
 const criteria:ReportCriterion[]=[{...proposal.criteria[0],status:'pass',round:8,evidence:'照片与串口都是 24°C'}];
 await emit({taskId:'mine',kind:'criteria',criteria});await act(async()=>release({rounds:[round],criteria:[]}));
 await click('成功标准 1/1');await click('温度稳定 · 通过');for(const term of ['照片与串口都是 24°C','第 8 轮','oled.c','下载已校验'])expect(body.textContent).toContain(term);
 await emit({taskId:'mine',kind:'serial',lines:[{port:'COM7',text:'实测 24',at:2}]});expect(body.textContent).toContain('COM7 · 实测 24');
 await emit({kind:'proposal',...proposal,proposalId:'next'});await click('请 AI 调整');
 expect(api).toHaveBeenCalledWith('hw.answerProposal',{taskId:'mine',proposalId:'next',accept:false});
});

it('取消选择需求文件保留新建任务草稿，任务窗口自身仍可取消',async()=>{
 const close=vi.fn();
 await mount(<AutoDebug.AutoDebugDialog providers={[provider]} current={{provider:'p',model:'m'}} workspaces={[]} workspaceId="" verifiedProjects={[]} onStart={noop} onChooseWorkspace={noop} onClose={close}/>);
 const goal=all('textarea').find(e=>e.getAttribute('aria-label')==='调试目标')!;
 const file=all('input').find(e=>e.getAttribute('aria-label')==='上传目标附件')!;
 const criterion=all('input').find(e=>e.getAttribute('placeholder')?.includes('第二行'))!;
 await typeInto(goal,'显示温度');await typeInto(criterion,'每秒刷新');
 await dispatch(file,'cancel');
 expect(close).not.toHaveBeenCalled();
 expect((goal as HTMLTextAreaElement).value).toBe('显示温度');
 expect((criterion as HTMLInputElement).value).toBe('每秒刷新');
 await dispatch(all('dialog').at(-1)!,'cancel');
 expect(close).toHaveBeenCalled();
});

it('目标文件使用同一个会话存储和发件参数，环境解锁后携带附件与出处要求',async()=>{
 const start=vi.fn<(s:AutoDebugStart)=>void>();
 const long='目标读数每秒刷新。'.repeat(900);
 api.mockImplementation(async(method:string,input:{config:typeof config})=>{
  if(method==='hw.detectProject')return {config,found:true,notes:[]};
  if(method==='hw.serialPorts')return {ports:[{path:'COM5',label:'COM5 · CH340 USB 转串口',kind:'usb-serial'}]};
  if(method==='phone.status')return {enabled:true,devices:[{online:true}]};
  if(method==='doc.store')return {docId:'book',mode:'paged',tokens:3000};
  if(method==='hw.envCheck')return {items:[{key:'data',label:'串口接收',detail:'能打开，烧录后再检查数据',ok:false,state:'later'},
   {key:'full',label:'全自动执行',detail:'先解决人工步骤',ok:false,state:'fail',blockers:input.config.humanSteps.length?[{text:'按复位',fix:{kind:'removeHumanStep',index:0}},{text:'需要验证',fix:{kind:'runSemi'}}]:[]}]};
  return {};
 });
 await mount(<AutoDebug.AutoDebugDialog providers={[{...provider,modelSettings:{m:{vision:true,context:4000}}}]} current={{provider:'p',model:'m'}} workspaces={[{id:'w',name:'工程',path:'C:/dev'}]} workspaceId="w" verifiedProjects={[]} onStart={start} onChooseWorkspace={noop} onClose={noop}/>);
 expect(body.textContent).toContain('AI 推荐');await click('拍照');expect(body.textContent).toContain('手机已配对');
 const input=all('input').find(e=>e.getAttribute('aria-label')==='上传目标附件')!;
 expect(input.getAttribute('accept')).toMatch(/\.pdf.*\.docx.*\.xlsx.*\.pptx.*image/);
 Object.defineProperty(input,'files',{value:[new File([long],'需求.txt',{type:'text/plain'})]});await dispatch(input,'change');
 expect(body.textContent).toContain('需求.txt');await click('下一步：环境检查');expect(body.textContent).toContain('稍后再看');
 await click('去掉人工步骤');expect(api).toHaveBeenCalledWith('hw.saveProject',expect.objectContaining({config:expect.objectContaining({humanSteps:[]})}));
 await click('开始调试');expect(start).toHaveBeenCalledTimes(1);
 const packet=start.mock.calls[0][0],file=packet.firstMessage.attachments[0];
 expect(packet.setup.goal).toContain('需求.txt');expect(packet.firstMessage.content).toContain('从文件里拆出逐条可判定的成功标准，注明出处页码');
 expect(api).toHaveBeenCalledWith('doc.store',expect.objectContaining({chatId:packet.chatId,name:'需求.txt'}));expect(file.doc).toMatchObject({docId:'book',mode:'paged'});
 const ext=buildExt({ext:{autodebug:packet.setup}},[{id:'m',createdAt:1,role:'user',...packet.firstMessage}]);
 expect(ext?.docs).toEqual([{docId:'book',name:'需求.txt',mode:'paged'}]);
});

it('稍后检查的数据不会拦住全自动，实际阻塞项可切换到半自动',async()=>{
 let blocked=false;
 api.mockImplementation(async()=>({ports:[{path:'COM7',label:'COM7 · ST-Link 虚拟串口',kind:'probe-vcp'}],items:[
  {key:'serial-data',label:'接收数据',ok:false,state:'later',detail:'还没烧录'},
  {key:'full',label:'全自动资格',ok:!blocked,state:blocked?'fail':'ok',detail:'',blockers:blocked?[{text:'需验证工程'}]:[]},
 ]}));
 function Environment(){
  const [mode,setMode]=useState<'semi'|'full'>('full');
  return <AutoDebug.EnvCheck workspaceId="w" config={config} mode={mode} observe="serial" fixed onSemi={()=>setMode('semi')} onRemoveStep={async()=>config} onFixDevice={noop} onBack={noop} onClose={noop} onStart={noop}/>;
 }
 await mount(<Environment/>);expect(body.textContent).toContain('COM7 · ST-Link 虚拟串口');
 expect(button('开始全自动调试').hasAttribute('disabled')).toBe(false);
 blocked=true;await click('重新检查');expect(button('开始全自动调试').hasAttribute('disabled')).toBe(true);
 await click('去半自动');expect(button('开始调试').hasAttribute('disabled')).toBe(false);
});

it('不限时任务连续接收串口时，会话历史只保留最近 2000 条，实时窗口仍可查看最新值',async()=>{
 api.mockImplementation(async m=>m==='hw.timeline'?{rounds:[],criteria:[]}:{text:''});
 let saved:ReportRecord|undefined;
 function Recorder(){
  const [chats,setChats]=useState([initial]);
  saved=chats[0].debugRecord;
  const task=hardware.useHwTask('mine',setChats,saved);
  return <pre>{task.serial.join('\n')}</pre>;
 }
 await mount(<Recorder/>);
 for(let at=0;at<5000;at+=50)await emit({kind:'serial',taskId:'mine',port:'COM5',lines:Array.from({length:50},(_,i)=>String(at+i))});
 expect(saved?.serialLog).toHaveLength(2000);
 expect(saved!.serialLog![0]).toMatchObject({text:'3000',port:'COM5'});
 expect(body.textContent?.split('\n')).toHaveLength(60);expect(body.textContent).toContain('COM5 · 4999');
});

it.each(['历史标准','旧版轮次'])('打开%s后，后端空标准清单仍保留证据与状态条',async version=>{
 const saved:ReportRecord={rounds:[{...round,criteria:[true]}],criteria:version==='历史标准'?[{id:'A',text:'当前标准',how:'读串口',status:'pass',evidence:'读数为 24'}]:[]};
 const old:Chat={...initial,ext:{autodebug:{...setup,criteria:['旧版标准']}},debugRecord:saved};
 api.mockImplementation(async m=>m==='hw.timeline'?{rounds:[],criteria:[]}:{text:''});
 function History(){
  const [chats,setChats]=useState([old]),chat=chats[0];
  const task=hardware.useHwTask('mine',setChats,chat.debugRecord);
  return <><AutoDebug.AutoDebugBar chat={chat} paused={false} rounds={1} panelOpen onTogglePanel={noop} onStop={noop}/>
   <AutoDebug.AutoDebugPanel chat={chat} task={task} onClose={noop}/></>;
 }
 await mount(<History/>);
 expect(button('成功标准 1/1')).toBeDefined();
 await click((version==='历史标准'?'当前标准':'旧版标准')+' · 通过');
 expect(body.textContent).toContain(version==='历史标准'?'读数为 24':'旧版标准');
});

it('用户明确删去最后一条标准并确认后，空快照仍显示零条',async()=>{
 api.mockImplementation(async m=>m==='hw.timeline'?{rounds:[],criteria:[]}:{text:''});
 await mount(<LiveReport first={{...initial,ext:{autodebug:{...setup,criteria:['早期标准']}}}}/>);
 await emit({kind:'proposal',...proposal,config:{...config,criteria:['早期标准']}});
 await click('删除标准 1');await click('确认');expect(button('成功标准 0/0')).toBeDefined();
});

it('去掉人工步骤后返回上一步，以重新检查的全自动资格为准',async()=>{
 api.mockImplementation(async(method,input)=>{
  if(method==='hw.detectProject')return {config:{...config,verified:true},found:true};
  if(method==='phone.status')return {enabled:false,devices:[]};
  if(method==='hw.envCheck'){const steps=input.config.humanSteps;return {items:[{key:'full',ok:!steps.length,state:steps.length?'fail':'ok',label:'全自动',detail:'',blockers:steps.map((text:string,index:number)=>({text,fix:{kind:'removeHumanStep',index}}))}]};}
  return {};
 });
 await mount(<AutoDebug.AutoDebugDialog {...wizardProps} previous={setup}/>);
 await click('下一步：环境检查');await click('去掉人工步骤');await click('上一步');
 expect(field('全自动执行').hasAttribute('disabled')).toBe(false);
 expect(button('下一步：环境检查').hasAttribute('disabled')).toBe(false);
});

it('全自动环境检查去掉步骤后仍需半自动验证时，返回上一步可以继续',async()=>{
 let checked=false;
 api.mockImplementation(async method=>{
  if(method==='hw.detectProject')return {config:{...config,humanSteps:[],verified:true},found:true};
  if(method==='phone.status')return {enabled:false,devices:[]};
  if(method==='hw.envCheck'){
   const fix=checked?{kind:'runSemi'}:{kind:'removeHumanStep',index:0};checked=true;
   return {items:[{key:'full',ok:false,state:'fail',label:'全自动',detail:'',blockers:[{text:'工程配置有更新',fix}]}]};
  }
  return {};
 });
 await mount(<AutoDebug.AutoDebugDialog {...wizardProps} previous={setup}/>);
 await choose(field('全自动执行'));await click('我明白，打开全自动');
 await click('下一步：环境检查');await click('去掉人工步骤');await click('上一步');
 expect(field('半自动（默认）').checked).toBe(true);expect(field('全自动执行').hasAttribute('disabled')).toBe(true);
 expect(button('下一步：环境检查').hasAttribute('disabled')).toBe(false);
});

it('半自动模式下只给可执行的阻塞项显示修复按钮',async()=>{
 api.mockResolvedValue({items:[{key:'full',label:'全自动',ok:false,state:'fail',blockers:[
  {text:'先跑通一轮',fix:{kind:'runSemi'}},{text:'设备暂时离线'},{text:'请固定设备',fix:{kind:'fixDevice'}},
 ]}]});
 await mount(<AutoDebug.EnvCheck workspaceId="w" config={config} observe="serial" mode="semi" fixed={false}
  onSemi={noop} onRemoveStep={async()=>config} onFixDevice={noop} onBack={noop} onClose={noop} onStart={noop}/>);
 expect(body.textContent).toContain('设备暂时离线');expect(button('去确认设备固定情况')).toBeDefined();
 expect(all('button').some(el=>el.textContent==='去半自动')).toBe(false);
});

it('任务在其他对话中断且没有硬件终态，回到空闲对话再发送时不会重新显示旧方案',async()=>{
 const bar=(streamId?:string)=><AutoDebug.AutoDebugBar chat={initial} streamId={streamId} paused={false} rounds={0} onStop={noop} onTogglePanel={noop} panelOpen={false}/>;
 await mount(bar('previous'));await act(async()=>hardware.receiveProposal(proposal));
 expect(body.textContent).toContain('确认调试方案');
 await mount(<div>其他对话</div>);
 await mount(bar());await mount(bar('new'));
 expect(body.textContent).not.toContain('确认调试方案');
 await act(async()=>hardware.receiveProposal({...proposal,proposalId:'new-plan'}));expect(body.textContent).toContain('确认调试方案');
});

it('方案中的重复或缺失编号均可独立编辑，删除后保留其他标准及其编号',async()=>{
 const {ProposalCard}=await import('../src/DebugReport'),onAnswer=vi.fn<(a:ObserveAnswer)=>Promise<void>>().mockResolvedValue();
 const criteria=['stable','stable',undefined,undefined].map((id,i)=>({id,text:'标准内容'+i,how:'读取日志'})) as DebugProposal['criteria'];
 await mount(<ProposalCard proposal={{...proposal,criteria}} mode="semi" onAnswer={onAnswer}/>);
 await typeInto(field('标准 2'),'仅修改第二条');expect(field('标准 1').value).toBe('标准内容0');
 await click('删除标准 3');await click('确认');
 const submitted=onAnswer.mock.calls[0][0].criteria!;
 expect(submitted.map(c=>c.text)).toEqual(['标准内容0','仅修改第二条','标准内容3']);
 expect(submitted[0].id).toBe('stable');expect(new Set(submitted.map(c=>c.id).filter(Boolean)).size).toBe(3);
});

it('全自动收到手动拍照方案时默认不拍照',async()=>{
 const {ProposalCard}=await import('../src/DebugReport'),onAnswer=vi.fn<(a:ObserveAnswer)=>Promise<void>>().mockResolvedValue();
 await mount(<ProposalCard proposal={proposal} mode="full" onAnswer={onAnswer}/>);
 expect(button('确认').hasAttribute('disabled')).toBe(false);
 await click('确认');expect(onAnswer.mock.calls[0][0].observe?.methods).toEqual(['serial']);
});

it('清空主串口波特率可以继续输入有效值，空监听口也能看到校验原因',async()=>{
 const {ProposalCard}=await import('../src/DebugReport');
 await mount(<ProposalCard proposal={proposal} mode="semi"/>);
 const baud=field('主串口波特率');await typeInto(baud,'');
 expect(baud.value).toBe('');expect(button('确认').hasAttribute('disabled')).toBe(true);
 expect(all('p').some(p=>p.textContent?.includes('波特率'))).toBe(true);
 await typeInto(baud,'9600');await click('添加只读串口');
 expect(button('确认').hasAttribute('disabled')).toBe(true);
 expect(all('p').some(p=>p.textContent?.includes('监听串口'))).toBe(true);
});

it('新增成功标准只填描述和空白验证方法时无法确认，补全方法后才能提交',async()=>{
 const {ProposalCard}=await import('../src/DebugReport'),onAnswer=vi.fn<(a:ObserveAnswer)=>Promise<void>>().mockResolvedValue();
 await mount(<ProposalCard proposal={proposal} mode="semi" onAnswer={onAnswer}/>);
 await click('添加成功标准');await typeInto(field('标准 2'),'每秒更新');
 const how=field('验证方法',1);await typeInto(how,'   ');
 expect(button('确认').hasAttribute('disabled')).toBe(true);expect(how.hasAttribute('required')).toBe(true);
 expect(body.textContent).toContain('必填');await click('确认');expect(onAnswer).not.toHaveBeenCalled();
 await typeInto(how,'核对串口时间戳');await click('确认');
 expect(onAnswer.mock.calls[0][0].criteria?.at(-1)).toMatchObject({text:'每秒更新',how:'核对串口时间戳'});
});

it('多串口方案保留所有监听口，观察方式采用新的结构',async()=>{
 const {ProposalCard}=await import('../src/DebugReport'),onAnswer=vi.fn<(a:ObserveAnswer)=>Promise<void>>().mockResolvedValue();
 const first={port:'COM6',baud:9600,purpose:'原始读数'};
 await mount(<ProposalCard proposal={{...proposal,config:{...config,listen:[first]},observe:{...proposal.observe!,listen:[first]}}} mode="semi" onAnswer={onAnswer}/>);
 await click('添加只读串口');await typeInto(field('端口',1),'COM7');
 await typeInto(field('监听用途'),'校验传感器');await click('确认');
 const answer=onAnswer.mock.calls[0][0];
 expect(answer.config?.listen).toEqual([{...first,purpose:'校验传感器'},{port:'COM7',baud:115200,purpose:''}]);
 expect(answer.observe).toEqual({methods:['photo','serial'],notes:proposal.observe!.notes});
 expect(answer.config?.observe).toEqual(answer.observe);
});

it('接口缺席时按目标推荐，无串口任务从勾选到环境检查和首轮都用同一组合',async()=>{
 const start=vi.fn<(s:AutoDebugStart)=>void>();
 api.mockImplementation(async method=>{
  if(method==='hw.detectProject')return {config,found:true,notes:['COM5 · 串口已连接']};
  if(method==='hw.recommendObserve')throw Error('操作未授权');
  if(method==='hw.serialPorts')return {ports:[{path:'COM5',label:'CH340'}]};
  if(method==='hw.envCheck')return {items:[{key:'serial',ok:false,label:'串口驱动',detail:'缺少驱动'},{key:'probe',ok:true,label:'烧录器',detail:'已连接'}],ports:[{path:'COM5',label:'CH340'}]};
  if(method==='phone.status')return {enabled:false,devices:[]};
  return {};
 });
 await mount(<AutoDebug.AutoDebugDialog {...wizardProps} onStart={start}/>);
 await typeInto(all('textarea').find(e=>e.getAttribute('aria-label')==='调试目标')!,'舵机现象不对');
 await act(async()=>{await vi.waitFor(()=>expect(api).toHaveBeenCalledWith('hw.recommendObserve',expect.objectContaining({workspaceId:'w',goal:'舵机现象不对',config:expect.objectContaining({kind:'Keil'})})));});
 expect(body.textContent).toContain('AI 推荐 · 录像、请我确认、调试器读变量');
 expect(api.mock.calls.some(([m])=>m==='hw.serialPorts')).toBe(false);
 expect(body.textContent).not.toContain('COM5');
 await click('串口');expect(api.mock.calls.filter(([m])=>m==='hw.serialPorts')).toHaveLength(1);
 expect(all('button').some(e=>e.getAttribute('aria-label')==='串口'&&e.getAttribute('aria-haspopup')==='listbox')).toBe(true);
 await click('串口');await click('录像');
 expect(all('button').some(e=>e.getAttribute('aria-label')==='串口'&&e.getAttribute('aria-haspopup')==='listbox')).toBe(false);
 expect(button('采用推荐')).toBeDefined();
 await click('下一步：环境检查');expect(body.textContent).not.toMatch(/CH340|串口驱动/);
 const observed={methods:['confirm','probe']};
 const saved=api.mock.calls.find(([m])=>m==='hw.saveProject')![1].config;
 expect(saved.observe).toEqual(observed);expect(saved.serial).toEqual(config.serial);
 expect(api).toHaveBeenCalledWith('hw.envCheck',expect.objectContaining({config:saved,observe:observed}));
 await click('开始调试');expect(start.mock.calls[0][0].setup.observe).toEqual(observed);
});

it('后端建议晚到也不会覆盖手选或更新的目标，采用推荐可恢复自动跟随',async()=>{
 const pending=new Map<string,(v:unknown)=>void>();
 api.mockImplementation(async(method,input)=>{
  if(method==='hw.detectProject')return {config:{...config,serial:undefined,observe:{methods:['confirm'],notes:'对照计数器初始值'}},found:true};
  if(method==='hw.recommendObserve')return new Promise(resolve=>pending.set(input.goal,resolve));
  if(method==='hw.envCheck')return {items:[]};
  if(method==='phone.status')return {enabled:false,devices:[]};return {};
 });
 await mount(<AutoDebug.AutoDebugDialog {...wizardProps}/>);
 const goal=all('textarea').find(e=>e.getAttribute('aria-label')==='调试目标')!;
 await typeInto(goal,'第一个目标');await vi.waitFor(()=>expect(pending.has('第一个目标')).toBe(true));
 await click('拍照');await typeInto(goal,'第二个目标');await vi.waitFor(()=>expect(pending.has('第二个目标')).toBe(true));
 await act(async()=>pending.get('第二个目标')!({methods:['probe'],reason:'读出计数器来验证。'}));
 await act(async()=>pending.get('第一个目标')!({methods:['serial'],reason:'过时的回复'}));
 expect(body.textContent).toContain('读出计数器来验证。');expect(body.textContent).not.toContain('过时的回复');
 expect(button('拍照').getAttribute('aria-pressed')).toBe('true');expect(button('调试器读变量').getAttribute('aria-pressed')).toBe('false');
 await click('采用推荐');expect(button('调试器读变量').getAttribute('aria-pressed')).toBe('true');
 expect(api.mock.calls.some(([m])=>m==='hw.serialPorts')).toBe(false);
 await click('下一步：环境检查');const saved=api.mock.calls.find(([method])=>method==='hw.saveProject')![1].config;
 expect(saved.observe).toEqual({methods:['probe'],notes:'对照计数器初始值'});expect(saved.serial).toBeUndefined();
});

it('修改新格式方案后状态条与报告立即同步，关闭串口会跳过隐藏的端口校验',async()=>{
 api.mockImplementation(async m=>m==='hw.timeline'?{rounds:[]}:m==='hw.notes'?{text:''}:{ok:true});
 await mount(<LiveReport/>);
 const observe:MethodObservation={methods:['photo','serial'],notes:'看停止位置'};
 await act(async()=>{for(const fn of listeners.get('hw')||[])fn({kind:'proposal',...proposal,observe});});
 await typeInto(field('主串口波特率'),'');expect(button('确认').hasAttribute('disabled')).toBe(true);
 await click('串口');await click('录像');await click('调试器读变量');await click('确认');
 const reply=api.mock.calls.find(([m])=>m==='hw.answerProposal')![1];
 expect(reply.observe).toEqual({methods:['video','photo','probe'],notes:'看停止位置'});expect(reply.config.observe).toEqual(reply.observe);
 expect(reply.config.serial).toEqual(config.serial);
 await click('成功标准 0/1');
 const aside=all('aside')[0];expect(aside.textContent).toContain('OBSERVE录像、拍照、调试器读变量');
 expect(aside.textContent).not.toContain('主串口');
});

it('本机重开由旧整理器读过的新任务，续聊仍发送原选择',async()=>{
 const observe:MethodObservation={methods:['video','confirm']},chat={...initial,ext:{autodebug:{...setup,observe:'serial' as const,config:{observe}}}};
 let wire:unknown;
 function Reopened(){
  const [chats,setChats]=useState(()=>normalizeChats([chat]) as Chat[]);
  hardware.useHwTask('mine',setChats,chats[0].debugRecord as ObserveRecord);
  wire=buildExt(chats[0],[])?.autodebug;return null;
 }
 api.mockImplementation(async m=>m==='hw.timeline'?{rounds:[]}:{text:''});
 await mount(<Reopened/>);expect(wire).toMatchObject({observe});
});

function appHost(chats:Chat[]=[],tools=true,workspaces=[workspace],detected?:ObserveConfig){
 storage.set('startide-consent','2026-12-01');storage.set('startide-workspace','w');
 storage.set('startide-provider','p');storage.set('startide-model','m');
 api.mockImplementation(async(method:string,input)=>{
  switch(method){
   case 'restore':return {user:{id:7,username:'本机'}};
   case 'loadHistory':return {history:{version:1,chats}};
   case 'workspace.list':return {workspaces};
   case 'listProviders':return {providers:[{...provider,modelSettings:{m:{vision:true,context:4000,maxOutput:512,tools}}}]};
   case 'hw.detectProject':return {config:detected??config,found:!!detected,notes:[]};
   case 'hw.serialPorts':return {ports:[]};
   case 'phone.status':return {enabled:false,devices:[]};
   case 'hw.envCheck':return {items:[{key:'serial',ok:true,label:'已连接',detail:''}]};
   case 'hw.timeline':return {rounds:[],criteria:[]};
   case 'hw.notes':return {text:''};
   case 'doc.store':return {docId:'requirements',mode:'paged',tokens:8000};
   case 'workspace.preview':return {data:new Uint8Array([1,2,3])};
   case 'exportText':return {uri:input.name};
   default:return {};
  }
 });
}
async function fillFromFiles(workspaceId?:string){
 const App=(await import('../src/App')).default;
 await mount(<App/>);await click('自动调试');await click('新建调试任务');
 if(workspaceId)await selectValue('工作区',workspaceId);
 const target=all('textarea').find(e=>e.getAttribute('aria-label')==='调试目标')!;
 await typeInto(target,'测'.repeat(49)+'🧪的温度');
 const picker=all('input').find(e=>e.getAttribute('aria-label')==='上传目标附件')!;
 Object.defineProperty(picker,'files',{value:[new File(['每秒刷新读数。'.repeat(3000)],'要求.txt',{type:'text/plain'}),new File(['pic'],'板子.png',{type:'image/png'})]});
 await dispatch(picker,'change');
}
async function startFromFiles(workspaceId?:string){
 await fillFromFiles(workspaceId);await click('下一步：环境检查');await click('开始调试');
}
it('从侧栏新建接续任务，首条请求保留需求阶段的标准，调试面板可以返回原对话',async()=>{
 const old:Chat={...initial,title:'传感器选型',provider:'p',ext:{autodebug:{...setup,fromIdea:true,criteria:['每秒读一次']}},messages:[{id:'first',role:'user',content:'以前的讨论',createdAt:1}]};
 appHost([old]);const App=(await import('../src/App')).default;await mount(<App/>);
 await click('自动调试');await click('新建调试任务');await selectValue('从以前的任务继续',old.id);
 expect(field('从需求开始').checked).toBe(true);await typeInto(labeled('input','成功标准 1'),'每秒读两次');
 await click('下一步：环境检查');await click('开始调试');
 const request=api.mock.calls.find(([method])=>method==='startChat')![1];
 expect(request.ext.autodebug).toMatchObject({continueFrom:setup.taskId,criteria:['每秒读两次']});
 const origin=()=>all('div').find(e=>e.getAttribute('aria-label')==='任务来源');
 expect(origin()?.textContent).toBe('接续自：传感器选型');
 await emit({kind:'state',taskId:request.ext.autodebug.taskId,state:'continuationIgnored',detail:'未登记在当前工作区'});
 expect(body.textContent).toContain('未能接续所选任务');expect(origin()).toBeUndefined();
 await emit({kind:'state',taskId:request.ext.autodebug.taskId,state:'continued'});
 await dispatch(origin()!.getElementsByTagName('button')[0]);
 expect(body.textContent).toContain('以前的讨论');expect(origin()).toBeUndefined();
});
it.each([undefined,false,true])('新建任务按后端标记选择全自动，缺少标记时使用无串口半自动记录（标记=%s）',async verified=>{
 const observe:MethodObservation={methods:['probe']},detected={kind:'虚拟板',build:'build',flash:'flash',observe,verified};
 const saved=withObservation({...setup,projectKey:projectKey(detected)},observe);
 const measured={...round,serial:'',probe:{values:[0]}};
 appHost([{...initial,ext:{autodebug:saved},debugRecord:{rounds:[measured]}}],true,[workspace],detected);
 const App=(await import('../src/App')).default;await mount(<App/>);await click('自动调试');await click('新建调试任务');
 expect(field('全自动执行').hasAttribute('disabled')).toBe(verified===false);
 if(verified!==false){
  await choose(field('全自动执行'));await click('我明白，打开全自动');expect(field('全自动执行').checked).toBe(true);
 }
});
it('弹窗切换工作区后，手机任务卡和模型首轮请求一致，目标附件仍归同一会话',async()=>{
 const second={id:'w2',name:'温度工程',path:'C:/temp-board'};
 appHost([],true,[workspace,second]);await startFromFiles(second.id);
 const cached=api.mock.calls.find(([method])=>method==='doc.store')![1];
 const request=api.mock.calls.find(([method])=>method==='startChat')?.[1];
 expect(request,body.textContent?.slice(-1800)).toBeDefined();
 expect(request.chatId).toBe(cached.chatId);
 expect(request.workspaceId).toBe(second.id);
 expect(api).toHaveBeenCalledWith('phone.trackChat',expect.objectContaining({id:request.id,workspace:second.name}));
 expect(request.ext.docs).toEqual([{docId:'requirements',name:'要求.txt',mode:'paged'}]);
 const message=request.body.messages.at(-1);
 expect(JSON.stringify(message.content)).toContain('project_propose');expect(JSON.stringify(message.content)).toContain('页码');
 expect(message.content).toContainEqual({type:'image_url',image_url:{url:'data:image/jpeg;base64,AQID'}});
 expect(request.title).toBe('测'.repeat(49)+'🧪');
 expect(api.mock.calls.some(([m])=>m==='doc.remove')).toBe(false);
});

it('权限菜单逐档说明，调试例外仅在调试任务显示，询问按真实档位发送',async()=>{
 appHost();const App=(await import('../src/App')).default;await mount(<App/>);
 await click('工具执行权限');
 const menu=()=>all('div').find(e=>e.getAttribute('role')==='menu')!;
 expect(menu().textContent).toContain('询问每次执行前问你');expect(menu().textContent).toContain('工作区工作区内读写直接执行，其余问你');
 expect(menu().textContent).toContain('完全权限直接执行');expect(menu().textContent).not.toContain('烧录');
 await click('询问每次执行前问你');expect(storage.get('startide-permission')).toBe('ask');
 await typeInto(all('textarea').find(e=>e.getAttribute('aria-label')==='消息内容')!,'普通任务');await click('发送消息');
 expect(api.mock.calls.find(([m])=>m==='startChat')![1].permissionMode).toBe('ask');
});

it('完全权限保留启用确认，取消后保留原档，调试例外只在展开菜单时出现',async()=>{
 const {ComposerPermissions}=await import('../src/App'),onMode=vi.fn();
 await mount(<ComposerPermissions mode="workspace" debugTask onMode={onMode} disabled={false}/>);
 expect(body.textContent).not.toContain('烧录');await click('工具执行权限');
 const full='完全权限直接执行，烧录、危险参数、改构建配置仍会问你';
 await click(full);expect(onMode).not.toHaveBeenCalled();await click('取消');expect(onMode).not.toHaveBeenCalled();
 await click('工具执行权限');await click(full);await click('确认启用');expect(onMode).toHaveBeenCalledWith('full');
});

it('切到闲置对话打开权限菜单时，后台调试的工具审批仍可应答',async()=>{
 appHost();await startFromFiles();await click('对话');await click('工具执行权限');
 await act(async()=>{for(const cb of listeners.get('toolApproval')||[])cb({callId:'background-call',server:'__hw__',name:'build',args:{}});});
 expect(all('div').some(el=>el.getAttribute('class')==='permission-menu')).toBe(true);
 expect(all('div').some(el=>el.getAttribute('class')==='confirm-backdrop tool-approval')).toBe(true);
 await click('允许此次调用');expect(api).toHaveBeenCalledWith('mcp.approve',{callId:'background-call',allow:true});
});

it('有左右侧栏时协作配置、删除确认、新建调试、环境检查和配对弹窗均挂在窗口根部',async()=>{
 const team={main:{provider:'p',model:'m'},askBeforeHelp:false,maxExpert:1};
 appHost([{...initial,ext:{...initial.ext,team}}]);const App=(await import('../src/App')).default;await mount(<App/>);await click('自动调试');
 expect(all('aside').some(el=>el.getAttribute('aria-label')==='调试记录')).toBe(true);
 await click('协作配置');
 const edit=all('dialog').find(el=>el.getAttribute('aria-label')==='协作配置');expect(edit?.parentNode).toBe(body);
 await dispatch(Array.from(edit!.getElementsByTagName('button')).find(el=>el.getAttribute('aria-label')==='关闭')!);
 const more=button('会话操作 '+initial.title);
 Object.assign(more,{getBoundingClientRect:()=>({right:200,bottom:120})});vi.stubGlobal('innerHeight',900);vi.stubGlobal('innerWidth',1440);
 await dispatch(more);await click('删除');
 const box=all('div').find(el=>el.getAttribute('aria-label')==='删除这段对话？')!;
 expect(box.parentNode?.parentNode).toBe(body);await click('取消');
 await click('新建调试任务');const wizard=all('dialog').at(-1)!;expect(wizard.parentNode).toBe(body);
 await typeInto(all('textarea').find(el=>el.getAttribute('aria-label')==='调试目标')!,'验证舵机位置');
 await click('下一步：环境检查');
 const env=all('dialog').find(el=>el.getAttribute('aria-label')==='开跑前的环境检查')!;expect(env.parentNode).toBe(body);
 await act(async()=>{for(const cb of listeners.get('phone')||[])cb({kind:'pairing',pairingId:'pair',sas:'123456'});});
 expect(all('dialog').find(el=>el.getAttribute('aria-label')==='核对配对数字')?.parentNode).toBe(body);
});

it('已选模型确定不能调用工具时，阻止进入环境检查，取消会释放分页文档',async()=>{
 appHost([],false);await fillFromFiles();
 expect(api.mock.calls.some(([m])=>m==='startChat')).toBe(false);
 expect(all('dialog').at(-1)?.textContent).toContain('不能调用工具');
 await click('模型');
 expect(all('button').find(el=>el.getAttribute('role')==='option'&&el.textContent?.includes('不能调用工具'))?.hasAttribute('disabled')).toBe(true);
 expect(button('下一步：环境检查').hasAttribute('disabled')).toBe(true);await click('取消');
 const cached=api.mock.calls.find(([m])=>m==='doc.store')![1];
 expect(api).toHaveBeenCalledWith('doc.remove',{docId:'requirements',chatId:cached.chatId});
});

it('环境检查中离线时在弹窗内显示原因，恢复联网可直接重试',async()=>{
 appHost();Object.assign(navigator,{onLine:false});
 try{
  await startFromFiles();
  expect(all('dialog').at(-1)?.textContent).toContain('当前离线');
  expect(api.mock.calls.some(([m])=>m==='startChat')).toBe(false);
 }finally{Object.assign(navigator,{onLine:true});}
 await act(async()=>{events.get(window)?.get('online')?.at(-1)?.(new Event('online'));});
 await click('开始调试');
 expect(api.mock.calls.filter(([m])=>m==='startChat')).toHaveLength(1);
});

it('历史仍在读取时弹窗说明等待原因，读取完成后保留原设置',async()=>{
 appHost();const original=api.getMockImplementation()!;
 let loaded!:(reply:unknown)=>void;
 api.mockImplementation((method,input)=>method==='loadHistory'?new Promise(resolve=>{loaded=resolve;}):original(method,input));
 await startFromFiles();
 expect(all('dialog').at(-1)?.textContent).toContain('本机数据正在读取');
 expect(api.mock.calls.some(([m])=>m==='startChat')).toBe(false);
 await act(async()=>loaded({history:{version:1,chats:[]}}));await click('开始调试');
 expect(api.mock.calls.filter(([m])=>m==='startChat')).toHaveLength(1);
});

it('分页缓存暂不可用且整本超窗时，环境检查弹窗内提供可操作的说明',async()=>{
 appHost();const original=api.getMockImplementation()!;
 api.mockImplementation((method,input)=>{if(method==='doc.store')throw Error('暂时无法缓存');return original(method,input);});
 await startFromFiles();
 expect(api.mock.calls.some(([m])=>m==='startChat')).toBe(false);
 expect(all('dialog').at(-1)?.textContent).toContain('超出模型窗口');
});

const reportPhoto='.startide/runs/mine/board.png',reportFile='.startide/runs/mine/sample.json',rawFile='.startide/runs/mine/sample.jsonl';
const archiveChat:Chat={...initial,messages:[{id:'reply',role:'assistant',content:'已采样',createdAt:1,tools:[
 {name:'phone_capture',server:'phone',callId:'pic',status:'done',args:{},preview:JSON.stringify({files:[reportPhoto]})},
]}],debugRecord:{rounds:[{...round,experiments:[reportFile]}],serialLog:[{at:1,text:'T=24'}]} as ReportRecord};

it('在应用中用 /export 导出单篇报告时能读到未缓存的工作区照片',async()=>{
 appHost([archiveChat]);
 const App=(await import('../src/App')).default;await mount(<App/>);await click('自动调试');
 await typeInto(all('textarea').find(e=>e.getAttribute('aria-label')==='消息内容')!,'/export');await click('发送消息');
 const output=api.mock.calls.find(([m])=>m==='exportText')![1];
 expect(output.text).toContain('data:image/png;base64,AQID');
 expect(api).toHaveBeenCalledWith('workspace.preview',{id:'w',path:reportPhoto});
});

it('导出窗口生成的 ZIP 内含独立实验、串口文件和未缓存的照片',async()=>{
 const {ExportSheet}=await import('../src/DataSheets');
 api.mockImplementation(async(method:string,input)=>{
  if(method==='workspace.preview')return {data:input.path===reportPhoto?new Uint8Array([1,2,3]):new TextEncoder().encode(input.path===reportFile?JSON.stringify({raw:rawFile}):'{"sample":24}\n')};
  if(method==='writeExport')return {uri:'backup.zip',size:input.base64.length};
 });
 await mount(<ExportSheet chats={[{...archiveChat,archived:true}]} me="我" notify={noop} onClose={noop}/>);
 await click('导出');await act(async()=>{await vi.waitFor(()=>expect(api.mock.calls.some(([m])=>m==='writeExport')).toBe(true));});
 const disk=await JSZip.loadAsync(api.mock.calls.find(([m])=>m==='writeExport')![1].base64,{base64:true});
 const entries=Object.values(disk.files).filter(f=>!f.dir);
 expect(entries.some(f=>f.name.includes('/已归档/调试数据/')&&f.name.endsWith('/串口接收.jsonl'))).toBe(true);
 const raw=entries.find(f=>f.name.endsWith('-串口原始数据.jsonl'));expect(await raw?.async('string')).toBe('{"sample":24}\n');
 expect(entries.some(f=>f.name.endsWith('-实验.json'))).toBe(true);expect(entries.some(f=>f.name.endsWith('.png'))).toBe(true);
});

it('在导入窗口读回调试 ZIP 后保留随包的原始数据',async()=>{
 const {ImportSheet}=await import('../src/DataSheets'),{writeChatArchiveEntry}=await import('../src/exportMd');
 const zip=new JSZip();await writeChatArchiveEntry(zip,{...archiveChat,archived:true},'我','报告.md',true,new Set(),async(_ws,path)=>path===reportPhoto?new Uint8Array([1,2,3]):new TextEncoder().encode('{}'));
 const data=await zip.generateAsync({type:'uint8array'});
 api.mockImplementation(async(method:string)=>method==='desktop.chooseFiles'?{files:[{name:'备份.zip',token:'zip',size:data.length,type:'application/zip'}]}:{data});
 const onImport=vi.fn<(chats:Chat[])=>void>();
 await mount(<ImportSheet chats={[]} me="我" onClose={noop} notify={noop} onImport={onImport}/>);
 await click('选择文件');await vi.waitFor(async()=>{
  await act(()=>new Promise<void>(resolve=>setTimeout(resolve,5)));
  expect(button('导入 1 个对话')).toBeDefined();
 },{interval:0});
 await click('导入 1 个对话');
 const imported=onImport.mock.calls[0][0][0];
 expect(imported.archived).toBe(true);
 expect((imported.debugRecord as ReportRecord).dataFiles?.find(f=>f.name==='串口接收.jsonl')?.text).toBe('{"at":1,"text":"T=24"}\n');
});

it('仪表状态按本轮证据区分通过、失败、运行、暂停和未开始，尚未烧录保持灰灯',async()=>{
 const state=()=>all('strong').find(el=>el.getAttribute('role')==='status')!;
 const render=(chat:Chat,streamId?:string,paused=false)=>
  mount(<AutoDebug.AutoDebugBar chat={chat} streamId={streamId} paused={paused} rounds={chat.debugRecord?.rounds.length||0} panelOpen={false} onStop={noop} onTogglePanel={noop}/>);
 const status=(code:string,tone:string)=>{expect(state().textContent).toBe(code);expect(state().getElementsByTagName('i')[0].getAttribute('class')).toContain(tone);};
 const old={...initial,ext:{autodebug:{...setup,criteria:['屏幕清晰'],elapsedMs:312000}},debugRecord:{rounds:[{...round,criteria:[true]}]}};
 await render(old);status('PASS','green');expect(body.textContent).toContain('00:05:12');
 const pendingFlash={ok:false,pending:true};
 await render({...old,debugRecord:{rounds:[{...round,build:{ok:false,summary:'编译错误'},flash:pendingFlash}]}});status('FAIL','red');
 const lamp=(name:string)=>all('span').find(el=>el.getAttribute('aria-label')?.startsWith(name+' · '))?.getElementsByTagName('i')[0].getAttribute('class');
 expect(lamp('BUILD')).toContain('red');expect(lamp('FLASH')).toContain('gray');
 await render(old,'run');status('RUNNING','amber');await render(old,'run',true);status('WAIT','amber');
 await render(initial);status('WAIT','gray');
});

it('标准行可独立展开验证方法与证据并收起，已通过的证据关联正确轮次',async()=>{
 const {CriteriaTable}=await import('../src/DebugReport');
 const rows:ReportCriterion[]=[{id:'screen',text:'屏幕清晰',how:'比较读数',evidence:'照片显示 24',round:2,status:'pass'},{id:'serial',text:'串口有读数',how:'查看日志',status:'untested'}];
 await mount(<CriteriaTable rows={rows}/>);
 expect(all('table')).toHaveLength(0);expect(body.textContent).toContain('CRITERIA · 1/2');expect(body.textContent).toContain('R2');
 expect(body.textContent).not.toContain('照片显示 24');await click('屏幕清晰 · 通过');expect(button('屏幕清晰 · 通过').getAttribute('aria-expanded')).toBe('true');
 expect(body.textContent).toContain('比较读数');expect(body.textContent).toContain('照片显示 24');expect(body.textContent).not.toContain('查看日志');
 await click('屏幕清晰 · 通过');expect(body.textContent).not.toContain('照片显示 24');
});

it('收起控制台在运行时只预览最后一行原始输出，结束后显示条数，迟到的串口日志仍可见',async()=>{
 const {DebugConsole}=await import('../src/DebugTelemetry');
 const chat:Chat={...initial,debugRecord:{rounds:[{...round,serial:'',verdict:'本轮标准全部通过'}]},messages:[{
  id:'result',createdAt:2,role:'assistant',content:'最终总结',tools:[{callId:'cmd',name:'shell',server:'工作区',args:{command:'pio run'},status:'done',preview:'pio run'}]
 }]};
 const preview=()=>all('span').find(el=>el.getAttribute('class')?.includes('debug-console-preview'))!;
 await mount(<DebugConsole chat={chat} running/>);
 expect(preview().textContent).toBe('pio run');expect(preview().getAttribute('class')).toContain('command');
 await mount(<DebugConsole chat={chat} running={false}/>);
 expect(preview().textContent).toBe('· 4 条记录');
 const late={...chat,debugRecord:{...chat.debugRecord!,serialLog:[{at:Date.now()+100,text:'收到 hello world 0'}]}};
 await mount(<DebugConsole chat={late} running={false}/>);
 expect(preview().textContent).toBe('收到 hello world 0');expect(preview().getAttribute('class')).not.toContain('command');
 await click('展开控制台');expect(body.textContent).toContain('本轮标准全部通过');
});

it('控制台按已有通道筛选编译、烧录、带时间的串口输出，证据卡保留对应轮次的照片和判定',async()=>{
 const {DebugConsole,DebugEvidence}=await import('../src/DebugTelemetry');
 await mount(<DebugConsole chat={initial} running/>);expect(all('button').some(el=>el.textContent==='FLASH')).toBe(false);
 const photo='data:image/jpeg;base64,AQID',at=Date.now();
 const record:ObserveRecord={rounds:[{...round,at,build:{ok:true,summary:'build ok'},flash:{ok:false,summary:'flash error'},serial:'sample\nolder sample',photos:[photo]}],criteria:[{id:'display',text:'屏幕清晰',how:'看照片',round:8,status:'pass'}],serialLog:[{text:'sample',at:at+600,port:'COM5'}]};
 const chat={...initial,debugRecord:record};
 await mount(<><DebugConsole chat={chat} running/><DebugEvidence chat={chat}/></>);
 expect(body.textContent).toContain('SRC phone · 拍照');expect(body.textContent).toContain('C1 屏幕清晰 ✓');expect(all('img')[0].getAttribute('src')).toBe(photo);
 expect(body.textContent).toContain('COM5 · sample');expect(all('button').some(b=>b.textContent==='BUILD')).toBe(false);
 await click('展开控制台');await click('BUILD');expect(body.textContent).toContain('build ok');expect(body.textContent).not.toContain('flash error');
 await click('FLASH');expect(body.textContent).toContain('flash error');expect(body.textContent).not.toContain('build ok');
 await click('SERIAL');expect(body.textContent).toContain('COM5 · sample');expect(body.textContent).toContain('older sample');expect(all('time').length).toBeGreaterThan(0);
 await click('折叠控制台');expect(body.textContent).toContain('COM5 · sample');expect(body.textContent).not.toContain('older sample');
});

it('新对话默认收起快捷开始，展开后显示当前工程的四项建议，选中只填草稿并收起',async()=>{
 const {ChatQuickStarts,ChatWelcomeBrand,isEmbeddedWorkspace}=await import('../src/ChatWelcome');
 const embedded={id:'board',name:'实验',path:'D:/实验'},normal={id:'web',name:'网页',path:'D:/网页'};
 const old:Chat={...initial,workspaceId:'board',ext:{autodebug:{...setup,projectConfig:{kind:'Keil MDK',build:'build',flash:'flash',board:'F103'}}}};
 expect(isEmbeddedWorkspace(embedded,[old])).toBe(true);expect(isEmbeddedWorkspace(normal,[old])).toBe(false);
 expect(isEmbeddedWorkspace(normal,[],{kind:'Node.js',flash:'npm start'})).toBe(false);
 expect(isEmbeddedWorkspace(normal,[],{kind:'PlatformIO'})).toBe(true);expect(isEmbeddedWorkspace(undefined,[old])).toBe(false);
 const draft=vi.fn();
 await mount(<><ChatWelcomeBrand workspaceName={embedded.name}/><ChatQuickStarts embedded onPick={draft}/></>);
 const toggle=()=>button('快捷开始');
 const groups=()=>all('div').filter(el=>el.getAttribute('role')==='group'&&el.getAttribute('aria-label')==='快捷开始');
 expect(body.textContent).toContain('workspace · 实验');expect(toggle().getAttribute('aria-expanded')).toBe('false');expect(groups()).toHaveLength(0);
 await click('快捷开始');expect(toggle().getAttribute('aria-expanded')).toBe('true');
 expect(groups()[0].getAttribute('id')).toBe(toggle().getAttribute('aria-controls'));expect(groups()[0].getElementsByTagName('button')).toHaveLength(4);
 await click('快捷开始');expect(groups()).toHaveLength(0);expect(draft).not.toHaveBeenCalled();
 await click('快捷开始');await click('开自动调试任务');
 expect(draft).toHaveBeenCalledOnce();expect(draft.mock.calls[0][0]).toContain('成功标准');expect(api).not.toHaveBeenCalled();expect(groups()).toHaveLength(0);
 await mount(<ChatQuickStarts embedded={false} onPick={draft}/>);await click('快捷开始');expect(body.textContent).toContain('解释一个概念');expect(groups()[0].getElementsByTagName('button')).toHaveLength(4);
 await mount(<ChatQuickStarts hasWorkspace embedded={false} onPick={draft}/>);expect(body.textContent).toContain('检查最近的改动');
});

it('桌面首次使用 18px 正文，已有六档偏好可直接恢复',async()=>{
 const {preferredFont,FONTS}=await import('../src/Profile');
 expect(preferredFont(null,true)).toBe('m');expect(preferredFont('unknown',true)).toBe('m');
 expect(preferredFont(null,false)).toBe('m');
 for(const [key] of FONTS)expect(preferredFont(key,true)).toBe(key);
 expect(FONTS.map(([, ,px])=>px)).toEqual([14,16,18,20,22,24]);
});

it('升级时采用新的桌面默认字号，保留旧非默认档和重新选择的 18px',async()=>{
 const {loadFont,saveFont}=await import('../src/Profile');
 localStorage.setItem('startide-font','m');
 expect(loadFont(true)).toBe('m');
 localStorage.setItem('startide-desktop-font','default');expect(loadFont(true)).toBe('xs');
 localStorage.removeItem('startide-desktop-font');
 expect(loadFont(false)).toBe('m');
 localStorage.setItem('startide-font','xl');
 expect(loadFont(true)).toBe('xl');
 saveFont('m',true);
 expect(loadFont(true)).toBe('m');
 saveFont('xs',true);
 expect(loadFont(true)).toBe('xs');
 expect(loadFont(false)).toBe('xl');
});
