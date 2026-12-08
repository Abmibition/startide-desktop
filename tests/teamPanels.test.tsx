import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,useRef,useState} from 'react';
import type {Root} from 'react-dom/client';
import {DOMImplementation} from '@xmldom/xmldom';
import {ModelPicker,ModelMultiPicker,modelGroups} from '../src/ModelPicker';
import {ToolActivityGroup} from '../src/ToolActivityGroup';
import {TeamDialog,TeamSetupEditor,emptyTeam} from '../src/TeamPanel';
import type {ModelRef} from '../src/ext';
import {chatTeam} from '../src/chatKind';
import {dispatchModes} from '../desktop/team/dispatch.mjs';
import type {Chat,WorkspaceChangeSet,Provider,StreamEvent,ToolActivity} from '../src/types';

const host=vi.hoisted(()=>{vi.stubGlobal('window',{});vi.stubGlobal('location',new URL('https://demo.invalid/'));return {invoke:vi.fn(),streams:new Set<(event:StreamEvent)=>void>()};});
vi.mock('../src/ext',()=>({extInvoke:host.invoke,extError:String,extListen:(_name:string,cb:(event:StreamEvent)=>void)=>{host.streams.add(cb);return ()=>host.streams.delete(cb);}}));
const ref={provider:'a',model:'visual'},providers:Provider[]=[
 {id:'a',name:'课堂接入',kind:'openai',keyHint:'',baseUrl:'',models:['visual','gpt-image-2'],modelSettings:{visual:{vision:true,tools:true,reasoning:true,context:256000}}},
 {id:'b',name:'本地',kind:'openai',keyHint:'',baseUrl:'',models:['visual','shop/gpt-image-1','text','no-tools'],modelSettings:{'no-tools':{tools:false}}},
];
let root:Root,box:HTMLElement;
type Click=(e:{type:string;target:Element;button:number;stopPropagation:()=>void;preventDefault:()=>void})=>void;
const values=new WeakMap<object,string>();
const writeValue=function(this:object,v:string){values.set(this,String(v));};
let listeners:Map<string,Click[]>;
beforeEach(async()=>{
 // 现有的 XML DOM 提供节点，补上 React 委托点击和焦点所需的浏览器接口，离线也能测实际状态更新。
 const store=new Map<string,string>();
 vi.stubGlobal('localStorage',{getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>store.set(k,v)});
 const doc=new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml','html',null) as unknown as Document;
 const win={document:doc,location:new URL('https://demo.invalid/'),HTMLIFrameElement:class {},addEventListener(){},removeEventListener(){}};
 vi.stubGlobal('window',win);vi.stubGlobal('location',win.location);vi.stubGlobal('document',doc);vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 Object.defineProperty(doc,'defaultView',{value:win});
 Object.defineProperty(doc,'activeElement',{writable:true,value:doc.documentElement});
 const proto=Object.getPrototypeOf(doc.documentElement);
 Object.assign(proto,{focus(this:Element){Object.assign(doc,{activeElement:this});},addEventListener(){},removeEventListener(){},
  showModal(this:Element){this.setAttribute('open','');},close(this:Element){this.removeAttribute('open');}});
 Object.assign(doc,{compatMode:'CSS1Compat',oninput:null,addEventListener(){},removeEventListener(){},querySelectorAll(selector:string){
  const radio=/^input\[name="(.+)"\]\[type="radio"\]$/.exec(selector);
  return radio?Array.from(doc.getElementsByTagName('input')).filter(el=>el.type==='radio'&&el.name===radio[1]):[];
 }});
 Object.defineProperties(proto,{
  style:{configurable:true,get(){return this._style??={};}},
  value:{configurable:true,get(){return values.get(this)??'';},set:writeValue},
  options:{configurable:true,get(){return Array.from(this.getElementsByTagName('option'));}},
  type:{configurable:true,get(){return this.getAttribute('type')||'text';},set(v:string){this.setAttribute('type',v);}},
 });
 box=doc.createElement('div');doc.documentElement.appendChild(box);
 Object.defineProperty(doc,'body',{value:box});
 listeners=new Map();
 box.addEventListener=((type:string,listener:Click,options?:boolean)=>{if(!options)listeners.set(type,[...listeners.get(type)||[],listener]);}) as typeof box.addEventListener;
 const {createRoot}=await import('react-dom/client');
 root=createRoot(box);host.invoke.mockReset().mockResolvedValue({stopped:true});
});
afterEach(async()=>{await act(()=>root.unmount());vi.unstubAllGlobals();});
const all=<K extends keyof HTMLElementTagNameMap,>(name:K)=>Array.from(box.getElementsByTagName(name));
const button=(label:string)=>all('button').find(el=>el.getAttribute('aria-label')===label||el.textContent===label)!;
const dispatch=async(el:Element,type:string)=>{expect(el).toBeTruthy();await act(async()=>{for(const fn of listeners.get(type)||[])fn({type,target:el,button:0,stopPropagation(){},preventDefault(){}});});};
const click=(el:Element)=>dispatch(el,'click');
it('主模型可搜索两组接入、显示能力、过滤生图型号并选择同名模型的正确接入',async()=>{
 const change=vi.fn();
 await act(()=>root.render(<ModelPicker providers={providers} requireTools label="主模型" onChange={change}/>));
 await click(button('主模型'));
 expect(all('input')[0].getAttribute('aria-label')).toBe('搜索主模型');
 expect(all('div').filter(el=>el.getAttribute('role')==='group').map(el=>el.getAttribute('aria-label'))).toEqual(['课堂接入','本地']);
 expect(all('span').map(s=>s.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['看图','推理','上下文 256K']));
 expect(all('p').map(p=>p.textContent)).toEqual(['课堂接入1','本地3']);
 expect(box.textContent).not.toMatch(/gpt-image|工具待确认/);
 expect(all('button').find(b=>b.textContent?.startsWith('no-tools'))?.hasAttribute('disabled')).toBe(true);
 expect(box.textContent).toContain('不能调用工具');
 expect(modelGroups(providers,'课').map(g=>g.models)).toEqual([['visual']]);
 expect(modelGroups(providers,'VISuAl').map(g=>g.models)).toEqual([['visual'],['visual']]);
 const options=all('button').filter(el=>el.getAttribute('role')==='option');
 await click(options[1]);expect(change).toHaveBeenCalledWith({provider:'b',model:'visual'});expect(all('input')).toHaveLength(0);
});
it('协作配置和多选框都能添加不支持工具的视觉模型，主模型仍须支持工具',async()=>{
 const change=vi.fn(),viewer={provider:'b',model:'no-tools'};
 const choices=providers.map(p=>p.id==='b'?{...p,modelSettings:{'no-tools':{vision:true,tools:false}}}:p);
 const option=()=>all('button').find(b=>b.getAttribute('role')==='option'&&b.textContent?.startsWith('no-tools'))!;
 await act(async()=>root.render(<TeamSetupEditor providers={choices} value={emptyTeam()} onChange={change}/>));
 await click(button('主模型'));expect(option().hasAttribute('disabled')).toBe(true);await click(button('主模型'));
 await click(button('添加模型'));expect(option().textContent).toContain('不能调用工具');
 expect(option().hasAttribute('disabled')).toBe(false);await click(option());
 expect(change.mock.lastCall?.[0].models).toEqual([viewer]);
 await act(()=>root.render(<ModelMultiPicker providers={choices} value={[]} onChange={change}/>));
 await click(button('＋ 添加模型'));expect(option().hasAttribute('disabled')).toBe(false);await click(option());
 expect(change).toHaveBeenLastCalledWith([viewer]);
});
it('下次打开时按接入置顶最近选择，未知工具能力仍可选，当前行带勾',async()=>{
 function Pick(){const [use,set]=useState<ModelRef>(ref);return <ModelPicker providers={providers} value={use} onChange={set}/>;}
 await act(()=>root.render(<Pick/>));await click(button('模型'));
 let opts=all('button').filter(el=>el.getAttribute('role')==='option');
 expect(opts[0].getAttribute('aria-selected')).toBe('true');
 const unknown=opts.find(el=>el.textContent?.startsWith('text'))!;
 expect(unknown.hasAttribute('disabled')).toBe(false);await click(unknown);
 await click(button('模型'));opts=all('button').filter(el=>el.getAttribute('role')==='option');
 expect(all('p')[0].textContent).toBe('最近用过');expect(all('p')[1].textContent).toBe('本地1');
 expect(opts[0].textContent).toMatch(/^text/);expect(opts[0].getAttribute('aria-selected')).toBe('true');
 expect(opts[0].getElementsByTagName('svg').length).toBeGreaterThan(0);
 expect(opts.filter(o=>o.textContent?.startsWith('text'))).toHaveLength(1);
});
it('多选可反复添加同一个模型，也可只移除其中一个',async()=>{
 function Pick(){const [models,setModels]=useState<ModelRef[]>([]);return <ModelMultiPicker providers={providers} value={models} onChange={setModels}/>;}
 await act(()=>root.render(<Pick/>));
 for(const _ of [1,2]){
  await click(button('＋ 添加模型'));await click(all('button').find(el=>el.getAttribute('role')==='option')!);
 }
 expect(all('button').filter(el=>el.getAttribute('aria-label')?.startsWith('移除'))).toHaveLength(2);
 await click(button('移除 visual（第 1 个）'));
 expect(all('button').filter(el=>el.getAttribute('aria-label')?.startsWith('移除'))).toHaveLength(1);
});
it('旧的超长最近列表只置顶六个，重新选择会移到最前并淘汰最久未用的模型',async()=>{
 const models=Array.from({length:12},(_,i)=>'model-'+i),refs=models.map(model=>({provider:'a',model}));
 localStorage.setItem('startide-recent-models',JSON.stringify(refs));
 await act(()=>root.render(<ModelPicker providers={[{...providers[0],models}]} onChange={()=>{}}/>));
 await click(button('模型'));
 const recent=()=>{
  const section=all('p').find(p=>p.textContent==='最近用过')!.parentNode as Element;
  return Array.from(section.getElementsByTagName('button')).map(b=>b.getElementsByTagName('span')[0].textContent);
 };
 expect(recent()).toEqual(models.slice(0,6));
 const pick=async(model:string)=>{await click(all('button').find(b=>b.getAttribute('role')==='option'&&b.getElementsByTagName('span')[0].textContent===model)!);await click(button('模型'));};
 await pick('model-9');await pick('model-1');
 const latest=[refs[1],refs[9],refs[0],...refs.slice(2,5)];
 expect(JSON.parse(localStorage.getItem('startide-recent-models')!)).toEqual(latest);
 expect(recent()).toEqual(latest.map(r=>r.model));
 expect(all('button').filter(b=>b.getAttribute('role')==='option')).toHaveLength(models.length);
});
it('每个帮手有独立卡片，可展开步骤、费用、验证，停止按钮只发送本卡调用编号',async()=>{
 const step:ToolActivity={callId:'read',server:'工作区',name:'workspace_read',args:{path:'a.txt'},status:'done',preview:'ok'};
 const card=(callId:string,name:string):ToolActivity=>({callId,name:'agent_run',server:'协作',args:{model:ref,name,task:'核对文件'},status:'running',
  subagent:{callId,name,model:ref,status:'running',phase:'working',startedAt:Date.now()-3000,text:'打开了说明',tools:[step],usage:{cost:0.031,currency:'USD',totalTokens:23}}});
 const a=card('a','校对'),b=card('b','验证');
 await act(()=>root.render(<ToolActivityGroup tools={[a,b]} streamId="请求" live onAnswer={()=>{}}/>));
 expect(all('section').map(r=>r.getAttribute('aria-label'))).toEqual(['子任务 校对','子任务 验证']);
 await click(all('button').find(el=>el.getAttribute('aria-expanded')==='false')!);
 expect(box.textContent).toContain('花费 US$0.031');expect(box.textContent).toMatch(/用时 3 秒/);
 expect(box.textContent).toContain('打开了说明');expect(box.textContent).toContain('读取文件 · a.txt');
 await act(()=>{for(const send of host.streams){
  send({id:'其他请求',subagent:{callId:'a',name:'校对',model:ref,status:'running',text:'无关输出'}});
  send({id:'请求',subagent:{callId:'a',name:'校对',model:ref,status:'running',text:'已逐行校对'}});
 }});
 expect(box.textContent).toContain('已逐行校对');expect(box.textContent).not.toContain('无关输出');
 await click(button('停止 验证'));expect(host.invoke).toHaveBeenCalledWith('team.stopAgent',{id:'请求',callId:'b'});
 const ended:ToolActivity={...a,status:'done',subagent:{...a.subagent!,status:'done',finishedAt:Date.now(),report:{summary:'已核对',changedFiles:['a.txt'],tests:[{command:'node --test',ok:true,output:'pass 1'}]}}};
 await act(()=>root.render(<ToolActivityGroup tools={[ended]} live={false} onAnswer={()=>{}}/>));
 expect(box.textContent).toContain('已完成');expect(box.textContent).toContain('改动文件');expect(box.textContent).toContain('pass 1');expect(button('停止 校对')).toBeUndefined();
});
it('帮手卡片副标题显示模型名，接入 UUID 只用于定位接入',async()=>{
 const model={provider:'f47ac10b-58cc-4372-a567-0e02b2c3d479',model:'gpt-5.4'};
 const tool:ToolActivity={callId:'校对',name:'agent_run',server:'多模型协作',args:{name:'核对',model},status:'done',subagent:{callId:'校对',name:'核对',model,status:'done'}};
 await act(()=>root.render(<ToolActivityGroup tools={[tool]} live={false} onAnswer={()=>{}}/>));
 expect(box.textContent).toContain(model.model);expect(box.textContent).not.toContain(model.provider);
});
it('三种分派方式只显示当前说明，分派前确认和最大并行数随配置更改',async()=>{
 const changes=vi.fn();
 function Editor(){
  const [team,setTeam]=useState(emptyTeam);
  return <TeamSetupEditor providers={providers} value={team} onChange={t=>{changes(t);setTeam(t);}}/>;
 }
 await act(async()=>root.render(<Editor/>));
 const radios=all('input').filter(el=>el.type==='radio');
 expect(radios.map(el=>el.value)).toEqual(['auto','prefer','manual']);expect(radios[0].checked).toBe(true);
 for(const radio of radios.slice(1)){
  radio.checked=true;await click(radio);
  expect(changes.mock.lastCall?.[0].dispatch).toBe(radio.value);
  expect(Object.entries(dispatchModes).filter(([,note])=>box.textContent?.includes(note)).map(([mode])=>mode)).toEqual([radio.value]);
 }
 const toggle=all('input').find(el=>el.getAttribute('role')==='switch')!;
 toggle.checked=true;await click(toggle);expect(changes.mock.lastCall?.[0].askBeforeHelp).toBe(true);
 const field=button('最大并行数'),options=()=>all('button').filter(b=>b.getAttribute('role')==='option');
 for(const value of ['2','5','']){
  await click(field);
  expect(options().map(o=>o.textContent)).toEqual(['不限','1','2','3','5']);
  expect(all('input').some(el=>el.getAttribute('role')==='combobox')).toBe(false);
  await click(options().find(o=>o.getAttribute('data-value')===value)!);
  expect(changes.mock.lastCall?.[0].maxConcurrent).toBe(value?Number(value):null);
 }
 await click(button('添加模型'));await click(all('button').find(el=>el.getAttribute('role')==='option')!);
 expect(changes.mock.lastCall?.[0].models).toEqual([ref]);
 await click(button('移除 visual（第 1 个）'));expect(changes.mock.lastCall?.[0].models).toEqual([]);
});
it('锁定后只允许切换分派方式，保留旧方案的自定义并行数',async()=>{
 const initial=chatTeam({main:ref,models:[ref,ref],dispatch:'prefer',maxConcurrent:12,askBeforeHelp:true,preset:'原方案'});
 const change=vi.fn();
 await act(async()=>root.render(<TeamSetupEditor locked providers={providers} value={initial} onChange={change}/>));
 expect(button('主模型').hasAttribute('disabled')).toBe(true);
 expect(button('添加模型')).toBeUndefined();expect(button('移除 visual（第 1 个）')).toBeUndefined();
 expect(button('最大并行数').hasAttribute('disabled')).toBe(true);expect(box.textContent).toContain('12（原配置）');
 expect(all('input').find(el=>el.getAttribute('role')==='switch')?.hasAttribute('disabled')).toBe(true);
 const radio=all('input').find(el=>el.value==='manual')!;radio.checked=true;await click(radio);
 expect(change.mock.lastCall?.[0]).toEqual({...initial,dispatch:'manual'});
});
it('协作配置用所选方式新建对话，再打开锁定弹窗可提交分派方式或以此配置新建',async()=>{
 const save=vi.fn(),create=vi.fn(),close=vi.fn();
 host.invoke.mockImplementation(async method=>method==='team.probeTools'?{tools:true}:{presets:[]});
 await act(async()=>root.render(<TeamDialog providers={providers} onStart={save} onClose={close}/>));
 expect(all('dialog')[0].getAttribute('aria-label')).toBe('协作配置');
 await click(button('主模型'));await click(all('button').find(el=>el.getAttribute('role')==='option')!);
 const choose=async(mode:string)=>{const radio=all('input').find(el=>el.value===mode)!;radio.checked=true;await click(radio);};
 await choose('manual');await click(button('以此配置新建对话'));
 const team=save.mock.lastCall?.[0];expect(team).toMatchObject({main:ref,models:[],dispatch:'manual',maxConcurrent:null});
 await act(async()=>root.render(<TeamDialog key="locked" locked initial={team} providers={providers} onStart={save} onNewChat={create} onClose={close}/>));
 expect(button('保存分派方式').hasAttribute('disabled')).toBe(true);
 await choose('prefer');await click(button('保存分派方式'));expect(save).toHaveBeenLastCalledWith({...team,dispatch:'prefer'});
 await click(button('以此配置新建对话'));expect(create).toHaveBeenCalledWith({...team,dispatch:'prefer'});
 expect(team.dispatch).toBe('manual');
});

it('活动栏偏好跨重挂载保留，窄窗收起，头像接受名字或用户图片',async()=>{
 const {ActivityRail}=await import('../src/ActivityRail');
 const select=vi.fn(),rail=(key:string,wide:boolean,avatar?:string)=><ActivityRail key={key} active="chat" me={{name:'闻星',avatar}} onSelect={select} wide={wide}/>;
 await act(()=>root.render(rail('initial',true)));
 expect(button('个人资料').textContent).toBe('闻');expect(button('对话').getAttribute('aria-current')).toBe('page');
 await click(button('展开活动栏'));expect(button('收起活动栏').getAttribute('aria-expanded')).toBe('true');
 await act(()=>root.render(rail('restored',true,'data:image/png;base64,AA==')));
 expect(button('个人资料').getElementsByTagName('img')[0].getAttribute('src')).toContain('image/png');
 await click(button('手机'));expect(select).toHaveBeenCalledWith('phone');
 await act(()=>root.render(rail('restored',false)));
 expect(button('展开活动栏').getAttribute('aria-expanded')).toBe('false');expect(button('对话').textContent).toBe('');
 await act(()=>root.render(rail('restored',true)));await click(button('收起活动栏'));
 await act(()=>root.render(rail('again',true)));expect(button('展开活动栏')).toBeTruthy();
});

it('工具栏仅有上下文圆环，点击查看整轮用量并可收起',async()=>{
 const {SessionStats}=await import('../src/SessionStats');
 await act(()=>root.render(<SessionStats limit={1000} tokens={40} messages={[
  {id:'u',role:'user',content:'test',createdAt:1},
  {id:'a',role:'assistant',content:'ok',createdAt:2,tools:[{callId:'t',name:'read',server:'s',status:'done',args:{}}],usage:{inputTokens:100,outputTokens:50,totalTokens:150,cachedTokens:25,reasoningTokens:10,durationMs:1000,generationMs:500}}
 ]}/>));
 expect(box.textContent).toBe('4%');const circle=button('会话用量，上下文已用 4%');await click(circle);
 for(const text of ['轮数1','工具次数1','50.0 tok/s','150 tok','思考10 tok','缓存命中25%','40 / 1K · 4%','费用按服务商结算'])expect(box.textContent).toContain(text);
 await click(circle);expect(box.textContent).toBe('4%');
});

it('权限说明在普通和调试下拉中可读，默认工具栏不显示单独的信息按钮',async()=>{
 const {ComposerPermissions}=await import('../src/App');
 for(const debugTask of [false,true]){
  await act(()=>root.render(<ComposerPermissions key={String(debugTask)} debugTask={debugTask} mode="workspace" onMode={()=>{}} disabled={false}/>));
  expect(all('button')).toHaveLength(1);
  await click(button('工具执行权限'));expect(box.textContent).toContain('只读查询在任何档位都不弹窗');
  expect(box.textContent?.includes('烧录、危险参数、改构建配置仍会问你')).toBe(debugTask);
  expect(all('button').filter(b=>b.getAttribute('aria-checked')==='true')).toHaveLength(1);
 }
});

it('文件卡在正文可见时不重复，未查看卡离屏时才提示，打开或滚入视口后消去',async()=>{
 const {WorkspaceChanges,useChangeDock,ChangeTotals}=await import('../src/WorkspaceChanges');
 const change:WorkspaceChangeSet={files:[{path:'a.c',kind:'modify',added:7,removed:3}],added:7,removed:3,partial:false};
 let visible=false,notify:()=>void=()=>{};
 vi.stubGlobal('IntersectionObserver',class{constructor(callback:()=>void){notify=callback;}observe(){}disconnect(){}});
 function Render({id}:{id:string}){
  const scroll=useRef<HTMLDivElement|null>(null),dock=useChangeDock(scroll,id,change);
  return <><div ref={node=>{
   scroll.current=node;if(!node)return;
   node.getBoundingClientRect=()=>({top:0,bottom:200,height:200} as DOMRect);
   const msg=node.getElementsByTagName('article')[0];
   msg.querySelector=()=>({getBoundingClientRect:()=>({top:visible?90:300,bottom:visible?110:320,height:20})} as unknown as HTMLElement);
   document.getElementById=()=>msg;
  }}><article id={'msg-'+id}><WorkspaceChanges changes={change} onOpen={dock.markRead}/></article></div>
   {dock.visible&&<button aria-label="打开未读改动" onClick={dock.markRead}><ChangeTotals changes={change}/></button>}</>;
 }
 await act(()=>root.render(<Render id="a"/>));expect(button('打开未读改动')).toBeTruthy();
 await click(button('打开未读改动'));expect(button('打开未读改动')).toBeUndefined();
 await act(()=>root.render(<Render id="b"/>));expect(button('打开未读改动')).toBeTruthy();
 visible=true;await act(()=>notify());expect(button('打开未读改动')).toBeUndefined();expect(box.textContent?.match(/1 files/g)).toHaveLength(1);
 visible=false;await act(()=>notify());expect(button('打开未读改动')).toBeUndefined();
});

it('协作指示灯、实际并行数和每个模型用量来自当前轮的子任务记录',async()=>{
 const {TeamStatus,TeamMonitor}=await import('../src/TeamMonitor');
 const model={provider:'b',model:'worker'},team=chatTeam({main:ref,models:[model],dispatch:'manual',askBeforeHelp:false,maxConcurrent:3});
 const tool:ToolActivity={callId:'j',name:'agent_run',server:'协作',args:{},status:'running',subagent:{callId:'j',name:'整理',model,status:'running',phase:'working',usage:{totalTokens:45}}};
 const chat:Chat={id:'t',title:'测试',ext:{team},updatedAt:3100,model:ref.model,messages:[{id:'u',role:'user',createdAt:100,content:'做任务'},{id:'a',role:'assistant',createdAt:100,content:'',tools:[tool],usage:{inputTokens:20,outputTokens:10,totalTokens:30,durationMs:3,generationMs:2}}]};
 const view=(live:boolean)=><><TeamStatus chat={chat} live={live} panelOpen onToggle={()=>{}}/><TeamMonitor chat={chat} live={live} onEdit={()=>{}} onClose={()=>{}} onSave={()=>{}}/></>;
 await act(()=>root.render(view(true)));
 expect(box.textContent).toContain('RUNTASKS 0/1PAR 1');expect(box.textContent).toContain('worker1 跑');expect(box.textContent).toContain('45 tok');expect(box.textContent).toContain('30 tok');
 expect(all('strong')[0].getElementsByTagName('i')[0].getAttribute('class')).toContain('blue');
 tool.subagent!.phase='approval';await act(()=>root.render(view(true)));expect(box.textContent).toContain('WAITTASKS 0/1PAR 0');
 expect(all('strong')[0].getElementsByTagName('i')[0].getAttribute('class')).toContain('amber');
 tool.status='done';tool.subagent!.status='done';await act(()=>root.render(view(false)));expect(box.textContent).toContain('DONETASKS 1/1PAR 0');
 expect(all('strong')[0].getElementsByTagName('i')[0].getAttribute('class')).toContain('green');
});

it('设备栏在未启用且没有配对时隐藏手机灯，启用后显示',async()=>{
 const {DeviceStrip}=await import('../src/ActivityRail');
 await act(()=>root.render(<DeviceStrip phone={{enabled:false,devices:[]}}/>));
 expect(box.textContent).not.toContain('PHONE');
 await act(()=>root.render(<DeviceStrip phone={{enabled:true,devices:[]}}/>));
 expect(box.textContent).toContain('PHONE');
});
