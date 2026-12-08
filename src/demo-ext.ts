// 界面演示（?demo=1）里新功能接口的模拟实现：team.* / doc.* / hw.* / phone.* / pause / resume，
// 以及带工具执行卡片的演示回答。只在浏览器演示里用，正式版走 desktop/ext/*.cjs。
import type {Chat,Message,StreamEvent,ToolActivity} from './types';
import {chooseDocMode} from './docInfo';
import {projectKey} from './autodebugRules';
import type {HwRound,PhoneStatus,ProjectConfig,TeamPreset} from './ext';

type Emit=(event:StreamEvent)=>void;
type HostEmit=(event:string,value:unknown)=>void;
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const id=()=>crypto.randomUUID();
const q=()=>new URLSearchParams(typeof location!=='undefined'?location.search:'');

let presets:TeamPreset[]=[{id:'p1',name:'调板子用',main:{provider:'demo-ds',model:'deepseek-chat'},vision:{provider:'demo-oa',model:'gpt-5.4'},askBeforeHelp:false,maxExpert:5},{id:'p2',name:'写报告用',main:{provider:'demo-claude',model:'claude-sonnet-5-5'},expert:{provider:'demo-oa',model:'gpt-5.4'},askBeforeHelp:true,maxExpert:3}];
const docs=new Map<string,{chatId:string;name:string;pages:{n:number;text:string}[];mode:'inline'|'paged';tokens:number}>();
const notes=new Map<string,string>(),timelines=new Map<string,HwRound[]>();
let phone:PhoneStatus={enabled:true,lan:{address:'192.168.1.23',port:47821},relay:{url:'wss://relay.main-domain.invalid',connected:false},devices:[{id:'d1',name:'小米 14',pairedAt:Date.now()-3*86400000,online:true,via:'lan'}]};
let driverInstalled=false;
const configs=new Map<string,ProjectConfig>();
const projectsVerified=new Map<string,string>();
const pairings=new Map<string,ReturnType<typeof setTimeout>>();
const paused=new Set<string>();
// 等手机的工具：requestId → 收到电脑上代替提交的结果
const waiting=new Map<string,(result:Record<string,unknown>)=>void>();

const DEFAULT_NOTES=`## 现在的判断
- OLED 不亮，最可能是 I2C 地址不对（六成把握），其次是接线（三成）。

## 证据
- 串口正常打印 \`DHT11 OK 23.5C 61%\`，说明编译、烧录、串口都通。
- 初始化代码里地址写的是 0x3C。

## 已经排除
- 供电：3.3V 引脚实测 3.29V。

## 下一步
- 写一个 I2C 扫描程序，看 OLED 实际地址。`;

function tokensOf(text:string){let cjk=0;for(const ch of text)if(ch.charCodeAt(0)>0x2e7f)cjk++;return cjk+Math.ceil((text.length-cjk)/4);}

export function createDemoExt(hostEmit:HostEmit){
 const handlers:Record<string,(input:any)=>Promise<unknown>>={
  async 'team.presets'(){return {presets};},
  async 'team.savePreset'(p:TeamPreset){const preset={...p,id:p.id||id()};presets=p.id?presets.map(x=>x.id===p.id?preset:x):[...presets,preset];return {preset};},
  async 'team.deletePreset'({id:pid}:{id:string}){presets=presets.filter(x=>x.id!==pid);return {};},
  // 演示：名字里带 reasoner / r1 的当作不会调用工具，方便看「请换一个主力」的提示
  async 'team.probeTools'({model}:{model:string}){await wait(700);return {tools:!/reasoner|(^|-)r1\b|image/i.test(model)};},
  async 'doc.store'({chatId,name,pages}:{chatId:string;name:string;pages:{n:number;text:string}[]}){await wait(500);const tokens=tokensOf(pages.map(p=>p.text).join('\n'));const docId=id();const mode=chooseDocMode(tokens);docs.set(docId,{chatId,name,pages,mode,tokens});return {docId,tokens,mode};},
  async 'doc.list'({chatId}:{chatId:string}){return {docs:[...docs.entries()].filter(([,d])=>d.chatId===chatId).map(([docId,d])=>({docId,name:d.name,pages:d.pages.length,tokens:d.tokens,mode:d.mode}))};},
  async 'doc.page'({chatId,docId,n}:{chatId:string;docId:string;n:number}){await wait(60);const d=docs.get(docId),page=d?.pages.find(p=>p.n===n);if(!d||d.chatId!==chatId||!page)throw new Error('本地缓存里找不到这份文档或页码。');return {text:page.text};},
  async 'doc.setMode'({chatId,docId,mode}:{chatId:string;docId:string;mode:'inline'|'paged'}){const d=docs.get(docId);if(!d||d.chatId!==chatId)throw new Error('未找到文档');d.mode=mode;return {mode};},
  async 'doc.remove'({chatId,docId}:{chatId:string;docId:string}){if(docs.get(docId)?.chatId===chatId)docs.delete(docId);return {};},
  async 'hw.detectProject'({workspaceId}:{workspaceId:string}){await wait(220);const saved=configs.get(workspaceId);
   if(saved)return {found:true,config:{...saved,verified:projectsVerified.get(workspaceId)===projectKey(saved),moving:q().has('motor')||saved.moving},notes:['已读取这个工作区保存的配置']};
   if(q().has('noproject'))return {found:false,config:{kind:'',build:'',flash:''},notes:['工作区里没有找到能识别的工程文件']};
   const config:ProjectConfig={kind:'Keil MDK（STM32F103）',build:'UV4 -b oled.uvprojx -j0 -o build.log',flash:'STM32_Programmer_CLI -c port=SWD -w Objects/oled.hex -v -rst',serial:{port:'COM5',baud:115200},board:'STM32F103C8T6',humanSteps:[],criteria:['OLED 第一行显示温度','OLED 第二行显示湿度，和串口打印的一致','串口没有报错'],dangerous:[],verified:q().has('verified')||projectsVerified.has(workspaceId),moving:q().has('motor')};
   if(config.verified)projectsVerified.set(workspaceId,projectKey(config));
   return {found:true,config,notes:['从 oled.uvprojx 识别为 Keil MDK 工程，芯片 STM32F103C8','从 usart.c 的 USART1 初始化读到波特率 115200','接着的设备：CH340 串口（COM5）、ST-Link V2']};},
  async 'hw.saveProject'({workspaceId,config}:{workspaceId:string;config:ProjectConfig}){configs.set(workspaceId,config);return {};},
  async 'hw.serialPorts'(){return {ports:[{path:'COM5',vid:'1A86',pid:'7523',label:'COM5 · CH340'},{path:'COM3',label:'COM3 · 蓝牙串口'}]};},
  async 'hw.envCheck'(){await wait(900);return {items:[
   {key:'probe',label:'烧录器',ok:true,detail:'ST-Link V2（0483:3748）已连接'},
   {key:'ch340',label:'CH340 串口驱动',ok:driverInstalled,detail:driverInstalled?'驱动已安装，COM5 可用':'检测到串口芯片 1A86:7523，但没有装驱动',...(driverInstalled?{}:{fix:{kind:'driver',id:'ch340',source:'https://www.wch.cn/downloads/CH341SER_EXE.html'}})},
   {key:'keil',label:'编译工具 Keil MDK',ok:true,detail:'C:\\Keil_v5\\UV4\\UV4.exe'},
   {key:'cli',label:'烧录工具 STM32_Programmer_CLI',ok:true,detail:'版本 2.17.0'},
   {key:'serial',label:'串口 COM5 @ 115200',ok:driverInstalled,detail:driverInstalled?'能打开，3 秒内收到 12 行':'要先装好串口驱动'},
  ]};},
  async 'hw.installDriver'(){await wait(1800);driverInstalled=true;return {ok:true,detail:'已从沁恒官网下载，数字签名正确（Nanjing Qinheng Microelectronics），安装完成'};},
  async 'hw.notes'({taskId}:{taskId:string}){return {text:notes.get(taskId)??DEFAULT_NOTES};},
  async 'hw.saveNotes'({taskId,text}:{taskId:string;text:string}){notes.set(taskId,text);return {};},
  async 'hw.reportPhoto'({ref,taskId}:{ref:string;taskId:string}){
   if(!timelines.get(taskId)?.some(r=>r.photos.includes(ref)))throw Error('演示任务没有这张照片');
   const canvas=document.createElement('canvas');canvas.width=512;canvas.height=320;
   const ctx=canvas.getContext('2d')!;ctx.fillStyle='#273a4b';ctx.fillRect(0,0,512,320);ctx.fillStyle='#0a1722';ctx.fillRect(24,28,464,230);
   ctx.fillStyle='#a9edf1';ctx.font='44px Consolas, monospace';ctx.fillText('TEMP  23.5 C',49,112);ctx.fillText('RH    61.0 %',49,198);
   ctx.font='17px Consolas, monospace';ctx.fillText('OLED   /   DEMO',30,296);
   const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('演示图生成失败')),'image/png'));
   return {data:new Uint8Array(await blob.arrayBuffer())};
  },
  async 'hw.timeline'({taskId}:{taskId:string}){return {rounds:timelines.get(taskId)||[]};},
  async pause({id:rid}:{id:string}){paused.add(rid);return {paused:true};},
  async resume({id:rid}:{id:string}){paused.delete(rid);return {resumed:true};},
  async 'phone.status'(){return phone;},
  async 'phone.setEnabled'({enabled}:{enabled:boolean}){phone={...phone,enabled};return phone;},
  async 'phone.startPairing'(){
   const pairingId=id();pairings.set(pairingId,setTimeout(()=>{if(phone.enabled)hostEmit('phone',{kind:'pairing',pairingId,sas:'058247'});},2500));
   return {pairingId,code:'STL1-MFRGG-ZDFMZ-TGQ3T-EMRXG-Q4DAN',expiresAt:Date.now()+5*60_000};
  },
  async 'phone.confirmPairing'({pairingId,ok}:{pairingId:string;ok:boolean}){
   if(!pairings.has(pairingId))throw new Error('配对码已失效。');clearTimeout(pairings.get(pairingId));pairings.delete(pairingId);
   if(!ok)return {};const device={id:id(),name:'演示手机',pairedAt:Date.now(),online:true,via:'lan' as const};
   phone={...phone,devices:[...phone.devices,device]};hostEmit('phone',{kind:'device',device});return {device};
  },
  async 'phone.revoke'({deviceId}:{deviceId:string}){phone={...phone,devices:phone.devices.filter(d=>d.id!==deviceId)};return {};},
  async 'phone.setRelay'({url}:{url:string}){phone={...phone,relay:{url,connected:false}};return {};},
  async 'phone.submitCapture'(input:{requestId:string}){const send=waiting.get(input.requestId);if(!send)throw new Error('这次请求已结束。');send(input);return {};},
  async 'phone.submitAsk'(input:{requestId:string}){const send=waiting.get(input.requestId);if(!send)throw new Error('这次请求已结束。');send(input);return {};},
 };

 /** 带 ext 的演示回答：按搭配、调试任务、大文档走不同的剧本，展示各种执行卡片 */
 async function run(input:{id:string;workspaceId?:string;body?:unknown;ext?:Record<string,any>},emit:Emit,cancelled:()=>boolean){
  const rid=input.id,ext=input.ext||{};
  const say=async(text:string)=>{for(const ch of text){if(cancelled())return;emit({id:rid,line:`data: ${JSON.stringify({choices:[{delta:{content:ch}}]})}\n\n`});await wait(8);}};
  // 暂停：做完当前这一步再停（与 2.1 的 pause 一致）
  const check=()=>{if(cancelled())throw new Error('已停止');};
  const gate=async()=>{check();if(!paused.has(rid))return;emit({id:rid,paused:true} as StreamEvent);while(paused.has(rid)&&!cancelled())await wait(200);check();emit({id:rid,paused:false} as StreamEvent);};
  const tool=async(server:string,name:string,args:Record<string,unknown>,preview:string,ms=900,status:ToolActivity['status']='done')=>{
   await gate();if(cancelled())return;const callId=id(),startedAt=Date.now();
   emit({id:rid,tool:{callId,server,name,args,status:'running',startedAt}});await wait(ms);check();
   emit({id:rid,tool:{callId,server,name,args,status,preview,startedAt,finishedAt:Date.now()}});
  };
  const waitHuman=async(server:string,name:string,args:Record<string,unknown>,done:(r:Record<string,unknown>)=>string)=>{
   await gate();if(cancelled())return;const callId=id(),requestId='req-'+callId.slice(0,8),startedAt=Date.now();
   emit({id:rid,tool:{callId,server,name,args:{...args,requestId},status:'running',startedAt}});
   hostEmit('phone',{kind:name==='phone_ask'?'ask':'capture',requestId,callId,state:'waiting'});
   let stop:ReturnType<typeof setInterval>|undefined;
   const result=await new Promise<Record<string,unknown>|null>(resolve=>{
    waiting.set(requestId,resolve);stop=setInterval(()=>{if(cancelled())resolve(null);},250);
   }).finally(()=>{clearInterval(stop);waiting.delete(requestId);});
   check();if(!result)return;
   hostEmit('phone',{kind:name==='phone_ask'?'ask':'capture',requestId,callId,state:'done'});
   emit({id:rid,tool:{callId,server,name,args:{...args,requestId},status:'done',preview:done(result),startedAt,finishedAt:Date.now()}});
   return result;
  };
  if(ext.autodebug){
   const task=ext.autodebug,taskId=String(task.taskId);const rounds=timelines.get(taskId)||[];timelines.set(taskId,rounds);
   const round=(r:Omit<HwRound,'n'|'at'>)=>{check();const cfg=input.workspaceId&&configs.get(input.workspaceId);if(cfg&&task.mode==='semi'&&r.build.ok&&r.flash.ok&&r.serial)projectsVerified.set(input.workspaceId!,projectKey(cfg));const item={...r,n:rounds.length+1,at:Date.now()};rounds.push(item);hostEmit('hw',{taskId,kind:'round',round:item});};
   hostEmit('hw',{taskId,kind:'state',state:'running'});
   const last=(input.body as {messages?:{content?:unknown}[]})?.messages?.at(-1)?.content;
   if(typeof last==='string'&&last.includes('从需求开始。请先确认硬件')){
    await say('### 工程方案\n\n演示工作台使用 STM32F103、ST-Link 和 I²C OLED。工具链采用已安装的 Keil MDK。\n\n| 模块 | 开发板 |\n|---|---|\n| OLED VCC / GND | 3.3 V / GND |\n| OLED SCL / SDA | PB6 / PB7 |\n\n1. 烧录最小工程，串口应打印 hello。\n2. 显示固定文字，确认两行都看得清。\n3. 读传感器，逐项核对串口温湿度。\n4. 每秒刷新 OLED，显示值应与串口一致。\n\n');
    const choice=await waitHuman('__phone__','phone_ask',{title:'确认工程方案',why:'确认硬件和接线后才开始建工程',steps:['我的硬件与接线符合上面的方案，并同意按这些成功标准开始。']},r=>r.status==='done'?'方案已确认':'已记录需要调整的地方');
    if(choice?.status!=='done'){await say('已暂停建工程，可以在对话里补充需要调整的地方。');hostEmit('hw',{taskId,kind:'state',state:'waiting'});return;}
   }
   await say('先按项目配置编译、烧录一次，确认整条链路是通的。\n\n');
   await tool('__hw__','build',{},'编译成功 · 0 错误 2 警告\nmain.c(41): warning: unused variable \'t\'\n用时 6.2 秒',1200);
   await tool('__hw__','flash',{},'烧录成功 · 校验通过 · 已复位\n下载 18.4 KB，用时 3.1 秒',1100);
   await tool('__hw__','serial_open',{port:'COM5',baud:115200},'已打开 COM5 @ 115200，后台持续接收',400);
   await tool('__hw__','serial_read',{since:'last_flash',lines:20},'[00:00.012] boot ok\n[00:00.105] DHT11 OK 23.5C 61%\n[00:01.106] DHT11 OK 23.5C 61%\n[00:01.110] OLED init ret=-1',700);
   round({changes:[],build:{ok:true,summary:'0 错误 2 警告'},flash:{ok:true},serial:'DHT11 OK 23.5C 61%\nOLED init ret=-1',photos:[],verdict:'串口正常，OLED 初始化返回 -1',criteria:[false,false,true]});
   hostEmit('hw',{taskId,kind:'notes'});
   if(ext.team?.expert)await tool('__team__','ask_helper',{role:'expert',task:'OLED 初始化返回 -1，I2C 地址 0x3C，可能原因按概率排序',context:'STM32F103 + SSD1306 0.96 寸 I2C'},'最可能是地址：不少 SSD1306 模块地址是 0x3D（背面电阻焊在另一边）。其次检查 SCL/SDA 是否接反、是否缺上拉。建议先跑 I2C 扫描。',1600);
   await say('串口正常，但 OLED 初始化失败。先写一个 I2C 扫描程序确认地址。\n\n');
   await tool('__hw__','experiment',{change:'烧录 I2C 扫描程序',capture:'serial',seconds:3,analysis:'统计应答地址'},JSON.stringify({metrics:{'应答地址':'0x3D','扫描用时':'0.8 秒','重复次数':3}}),1500);
   if(task.observe==='serial+autophoto'&&task.mode==='full')await tool('__phone__','phone_capture',{request:'本任务自动拍摄 OLED 屏幕',kind:'photo'},'演示架设手机已回传屏幕照片');
   else if(task.observe==='serial+photo')await waitHuman('__phone__','phone_capture',{request:'请拍一下 OLED 屏，看两行字是否都显示出来',kind:'photo',question:'第二行显示的湿度是多少？'},r=>`收到照片 ${Array.isArray(r.files)?r.files.length:0} 张${r.note?`；补充：${r.note}`:''}`);
   await tool('__hw__','experiment',{change:'SET KP 1.2',stimulus:'目标转速 300 rpm',capture:'serial',seconds:3,analysis:'阶跃响应指标'},JSON.stringify({metrics:{'超调量':'8.2%','上升时间':'0.21 s','稳定时间':'0.46 s','稳态误差':'1.1%'},series:[0,40,120,210,268,305,324,318,306,299,301,300,300,299,300]}),1500);
   round({changes:['Core/Src/oled.c'],build:{ok:true,summary:'0 错误 0 警告'},flash:{ok:true},serial:'OLED init ret=0\nT=23.5 H=61',photos:task.observe!=='serial'?['photo-1.png']:[],verdict:'OLED 地址改为 0x3D 后两行都显示了',criteria:[true,true,true],milestone:'第 2 步完成'});
   if(q().has('ask')||task.observe==='serial+photo')await waitHuman('__phone__','phone_ask',{title:'量一下 OLED 模块 VCC 的电压',why:'确认供电正常，排除屏幕偶尔闪烁是电压不足',safety:'万用表打到直流电压档，表笔别碰到相邻引脚',steps:['万用表打到 20V 直流档','黑表笔接板子上标着 GND 的排针','红表笔接 OLED 模块上标着 VCC 的引脚'],inputs:[{label:'VCC 电压',type:'number',unit:'V'},{label:'屏幕有没有闪',type:'choice',options:['不闪','偶尔闪','一直闪']}],expect:'读数在 3.2～3.4 V 之间'},r=>`做好了 · ${JSON.stringify(r.inputs||{})}`);
   await say('调通了：OLED 地址是 **0x3D** 不是 0x3C，已经写进调试笔记和项目笔记。两行都和串口一致，三条成功标准都满足。');
   hostEmit('hw',{taskId,kind:'state',state:'done'});
   return;
  }
  if(ext.team){
   await say(ext.team.vision?'我先请看图帮手读一下这张电路图。\n\n':ext.team.expert?'我向请教帮手核对一下接线。\n\n':'这条消息由所选主力模型处理。\n\n');
   if(ext.team.vision)await tool('__team__','ask_helper',{role:'vision',task:'读出这张电路图里 U3 的型号和 SDA/SCL 接在哪两个引脚',context:'用户在问 OLED 接线'},'U3 是 SSD1306 模块；SDA 接 PB7，SCL 接 PB6，各有一个 4.7k 上拉到 3.3V。',1500);
   if(ext.team.expert)await tool('__team__','ask_helper',{role:'expert',task:'这种接法有没有问题',context:'PB6/PB7 是 I2C1 默认引脚'},'接法正确，PB6/PB7 正是 I2C1 的默认引脚，上拉阻值也合适。',1300);
   await say(ext.team.vision||ext.team.expert?'SDA 接 PB7、SCL 接 PB6，和这个示例的 I2C1 引脚一致。':'演示回答已完成。');
   return;
  }
  if(ext.docs?.length){
   const ref=ext.docs[0],book=docs.get(ref.docId);if(!book)throw new Error('演示文档已移除，请重新添加。');
   const n=Math.min(132,book.pages.length),page=book.pages[n-1];
   await tool('__doc__','doc_search',{doc:ref.docId,query:ref.name},'第 '+n+' 页：'+page.text.slice(0,80),400);
   await tool('__doc__','doc_read',{doc:ref.docId,pages:String(n)},page.text.slice(0,240)||'扫描页',500);
   await say('《'+ref.name+'》第 '+n+' 页'+(page.text?'写到「'+page.text.slice(0,90)+'」。':'是扫描页，尚无可提取文字。'));return;
  }
 }
 return {handlers,run,stop:(rid:string)=>paused.delete(rid)};
}

/** ?demo=1&seed=1：除了普通对话，再放一个协作对话和一个调试任务，侧栏三栏都有东西看 */
export function demoExtChats(now=Date.now()):Chat[]{
 const H=3_600_000,msg=(cid:string,role:'user'|'assistant',content:string,ago:number,extra:Partial<Message>={}):Message=>({id:cid+role+ago,role,content,createdAt:now-ago,...extra});
 const done=(server:string,name:string,args:Record<string,unknown>,preview:string):ToolActivity=>({callId:id(),server,name,args,status:'done',preview,startedAt:now-H,finishedAt:now-H+3000,at:0});
 const pages=Array.from({length:160},(_,i)=>({n:i+1,text:i===131?'第七章 频率响应法。频率响应描述系统对不同频率输入的稳态输出。':'控制理论讲义，第 '+(i+1)+' 页的课堂笔记。'}));
 docs.set('demo-book',{chatId:'doc-1',name:'控制理论讲义.pdf',pages,mode:'paged',tokens:52000});
 const fixture:HwRound={n:1,at:now-2*H,changes:['Core/Src/oled.c'],build:{ok:true,summary:'0 错误'},flash:{ok:true},serial:'OLED OK · T=23.5 H=61',photos:['.startide/runs/demo-task/oled.png'],verdict:'显示值与串口一致',criteria:[true,true,true],milestone:'显示验证通过'};
 timelines.set('demo-task',[fixture]);
 return [
  {id:'doc-1',kind:'chat',title:'控制理论讲义 · 按页阅读',model:'gpt-5.4',provider:'demo-oa',updatedAt:now-H,titleSource:'manual',
   messages:[msg('doc-1','user','解释讲义中的频率响应。',H,{attachments:[{id:'demo-book-att',name:'控制理论讲义.pdf',kind:'document',mime:'application/pdf',size:327680,doc:{docId:'demo-book',mode:'paged',pages:160,tokens:52000,outline:[{title:'第七章 频率响应法',page:132}]}}]}),msg('doc-1','assistant','见第 132 页。频率响应描述系统对不同频率输入的稳态输出。',H)]},
  {id:'team-1',kind:'team',title:'看电路图找 OLED 接线',model:'deepseek-chat',provider:'demo-ds',updatedAt:now-0.5*H,titleSource:'auto',ext:{team:{main:{provider:'demo-ds',model:'deepseek-chat'},vision:{provider:'demo-oa',model:'gpt-5.4'},askBeforeHelp:false,maxExpert:5}},
   messages:[msg('team-1','user','这张电路图里 OLED 的 SDA、SCL 接在哪？',0.5*H),msg('team-1','assistant','看图帮手确认：SDA 接 PB7、SCL 接 PB6，接法没问题。',0.5*H,{model:'deepseek-chat',tools:[done('__team__','ask_helper',{role:'vision',task:'读出电路图里 SDA/SCL 接在哪两个引脚'},'SDA 接 PB7，SCL 接 PB6，各有一个 4.7k 上拉。')]})]},
  {id:'hw-1',kind:'autodebug',title:'OLED 显示温湿度',model:'deepseek-chat',provider:'demo-ds',workspaceId:'demo-ws',updatedAt:now-2*H,titleSource:'manual',ext:{autodebug:{taskId:'demo-task',goal:'OLED 第一行显示温度，第二行显示湿度',criteria:['OLED 第一行显示温度','第二行显示湿度，和串口一致','串口没有报错'],observe:'serial+photo',mode:'semi',hoursLimit:8,fixedDevice:false,startedAt:now-2*H,elapsedMs:85000}},debugRecord:{rounds:[fixture],notes:DEFAULT_NOTES,state:'done'},
   messages:[msg('hw-1','user','目标：OLED 第一行显示温度，第二行显示湿度',2*H),msg('hw-1','assistant','调通了：OLED 地址是 0x3D。',2*H,{model:'deepseek-chat',tools:[done('__hw__','build',{},'编译成功 · 0 错误'),done('__hw__','flash',{},'烧录成功'),done('__hw__','serial_read',{since:'last_flash'},'T=23.5 H=61'),done('__hw__','experiment',{analysis:'阶跃响应'},JSON.stringify({metrics:{'超调量':'8.2%','稳定时间':'0.46 s'},series:[0,120,268,324,306,299,300,300]}))]})]},
 ];
}

// ==== 路C ====
import type {BlockerFix,DebugProposal,ProposalAnswer,ReportConfig,ReportCriterion,ReportEnvironment,ReportPorts} from './ext';
import {demoHostEmit} from './demoHost';
const reportPorts:ReportPorts={ports:[
 {path:'COM5',label:'COM5 · CH340 USB 转串口',kind:'usb-serial'},
 {path:'COM7',label:'COM7 · ST-Link 虚拟串口',kind:'probe-vcp'},
 {path:'COM3',label:'COM3 · 蓝牙虚拟串口（不是板子）',kind:'bluetooth'},
],probes:[{kind:'stlink',label:'ST-Link V2-1 烧录器'}]};
const demoCriteria=[
 {id:'temp',text:'OLED 第一行显示温度',how:'对照手机照片与串口温度'},
 {id:'humid',text:'第二行显示湿度，和串口一致',how:'核对同一次采样的湿度'},
 {id:'serial',text:'串口没有报错',how:'检查采样窗口内的日志'},
];
const proposed=new Map<string,{proposal:DebugProposal;workspaceId:string;requestId?:string}>();
const answered=new Set<string>(),acceptedCriteria=new Map<string,ReportCriterion[]>();
export function presentDemoProposal(taskId:string,workspaceId:string,proposalId:string,requestId?:string){
 if(answered.has(proposalId)||proposed.get(taskId)?.proposal.proposalId===proposalId)return;
 const config:ReportConfig=configs.get(workspaceId)||{kind:'Keil MDK',build:'UV4 -b oled.uvprojx',flash:'STM32_Programmer_CLI -c port=SWD -w Objects/oled.hex -v -rst',serial:{port:'COM5',baud:115200}};
 const proposal:DebugProposal={taskId,proposalId,config,criteria:demoCriteria,observe:{serial:true,listen:config.listen||[],photo:'ask',notes:'先读串口，再用一张照片核对 OLED 的两行读数。'}};
 proposed.set(taskId,{proposal,workspaceId,requestId});demoHostEmit('hw',{kind:'proposal',...proposal});
}
export async function demoReportInvoke(method:string,input:unknown,invoke:<T>(method:string,input?:unknown)=>Promise<T>){
 if(q().has('missing'))throw new Error('操作未授权。');
 if(method==='hw.serialPorts')return reportPorts;
 if(method==='hw.envCheck'){
  const {config,workspaceId}=input as {config:ReportConfig;workspaceId:string};
  const env=await invoke<ReportEnvironment>(method,input),blockers:{text:string;fix:BlockerFix}[]=[];
  for(const [index,step] of (config.humanSteps||[]).entries())blockers.push({text:'烧录仍需要人工操作：'+step,fix:{kind:'removeHumanStep',index}});
  if(!config.build||!q().has('verified')&&projectsVerified.get(workspaceId)!==projectKey(config))blockers.push({text:'先用半自动完成一次编译、烧录并收到串口输出。',fix:{kind:'runSemi'}});
  const items:ReportEnvironment['items']=env.items.map(i=>!config.build&&['keil','cli'].includes(i.key)?{...i,ok:false,state:'later',detail:'确认工程后再检查工具。'}:i.key==='serial'&&driverInstalled?{...i,state:'later',ok:false,detail:'串口能打开；烧录后再检查是否收到数据。'}:{...i,state:i.ok?'ok':'fail'});
  items.push({key:'full',label:'全自动执行',ok:!blockers.length,state:blockers.length?'fail':'ok',detail:blockers.length?'请处理以下条件。':'工程与设备已验证。',blockers});
  return {...reportPorts,items};
 }
 if(method==='hw.answerProposal'){
  const a=input as ProposalAnswer,request=proposed.get(a.taskId);
  if(!request||request.proposal.proposalId!==a.proposalId)throw new Error('这份方案已失效。');
  if(request.requestId)await invoke('phone.submitAsk',{requestId:request.requestId,status:a.accept?'done':'cannot',checkedSteps:a.accept?[0]:[]});
  answered.add(a.proposalId);proposed.delete(a.taskId);
  if(a.accept){
   configs.set(request.workspaceId,a.config||request.proposal.config);
   const criteria=(a.criteria||request.proposal.criteria).map(c=>({...c,status:'untested' as const}));
   acceptedCriteria.set(a.taskId,criteria);demoHostEmit('hw',{taskId:a.taskId,kind:'criteria',criteria});
  }
  return {ok:true};
 }
 if(method==='hw.timeline'){
  const {taskId}=input as {taskId:string};
  const result=await invoke<{rounds:HwRound[]}>(method,input),round=result.rounds.at(-1);
  if(taskId==='demo-task'&&q().has('proposal'))presentDemoProposal(taskId,'demo-ws','seed-proposal');
  const criteria=acceptedCriteria.get(taskId)??(taskId==='demo-task'?demoCriteria:undefined);
  if(!criteria)return result;
  return {...result,criteria:criteria.map(c=>{
   const i=demoCriteria.findIndex(seed=>seed.id===c.id&&seed.text===c.text&&seed.how===c.how);
   const pass=i>=0?round?.criteria?.[i]:null;
   return {...c,status:typeof pass==='boolean'?(pass?'pass':'fail'):'untested',...(typeof pass==='boolean'&&round?{round:round.n,evidence:round.verdict+' · '+round.serial}:{})};
  })};
 }
 return invoke(method,input);
}
// ==== 路C 结束 ====
// ==== 路D ====
let demoFirewallAllowed=false;
export function demoPhoneStatus(allow=false){
 if(allow)demoFirewallAllowed=true;
 if(!phone.enabled||!phone.lan)return phone;
 return {...phone,lan:{...phone.lan,addresses:[phone.lan.address,'10.22.1.8']},firewall:demoFirewallAllowed?{state:'allowed'}:{state:'needed',detail:'公用网络尚未放行手机直连。'}};
}
export function clearDemoPhoneInvites(emit:HostEmit){
 for(const [pairingId,timer] of pairings){clearTimeout(timer);pairings.delete(pairingId);emit('phone',{kind:'pairing',pairingId,state:'replaced'});}
}
const demoBytes=(n:number)=>crypto.getRandomValues(new Uint8Array(n));
const demoB64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes));
const demoHex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
function demoPairId(){
 if(crypto.randomUUID)return crypto.randomUUID();
 const bytes=demoBytes(16);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 const hex=demoHex(bytes);
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
async function demoIdentity(){
 // 局域网 HTTP 仍提供 getRandomValues。仅演示邀请使用预生成的公钥，口令和短码每次重新生成。
 if(!crypto.subtle)return {pub:'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEAEByoiuoSYw7SAmw7IiSVznE5mwz687lTe7Xj/pirJeTyys4Kvu2ZXdAJumVqjUQ/omZoFH6Hq1kSb30BZyFdQ==',
  fp:'f6858288be6907e3',pin:demoB64(demoBytes(32))};
 const keys=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
 const der=await crypto.subtle.exportKey('spki',keys.publicKey),hash=new Uint8Array(await crypto.subtle.digest('SHA-256',der));
 return {pub:demoB64(new Uint8Array(der)),fp:demoHex(hash.slice(0,8)),pin:demoB64(demoBytes(32))};
}
let demoKeys:ReturnType<typeof demoIdentity>|undefined;
export async function demoPhoneInvite(emit:HostEmit){
 const keys=await (demoKeys??=demoIdentity().catch(e=>{demoKeys=undefined;throw e;}));
 if(!phone.enabled)throw new Error('请先开启手机互通');
 clearDemoPhoneInvites(emit);
 const pairingId=demoPairId(),expiresAt=Date.now()+120000;
 const s=Array.from(demoBytes(8),b=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b&31]).join('');
 const invitation={pairingId,expiresAt,...keys,token:demoB64(demoBytes(24)),name:'演示电脑',address:phone.lan!.address+':'+phone.lan!.port,addresses:[phone.lan!.address,'10.22.1.8'].map(ip=>ip+':'+phone.lan!.port),relay:phone.relay?.url||''};
 // 演示二维码也要能被手机按完整邀请解读，两端的浏览器演示才能连贯地试扫码和粘贴。
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let code='STL1-',bits=0,value=0;
 for(const b of new TextEncoder().encode(JSON.stringify(invitation))){
  value=(value<<8)|b;bits+=8;while(bits>=5){bits-=5;code+=alphabet[(value>>>bits)&31];}
 }
 if(bits)code+=alphabet[(value<<(5-bits))&31];
 pairings.set(pairingId,setTimeout(()=>{
  pairings.set(pairingId,setTimeout(()=>{pairings.delete(pairingId);emit('phone',{kind:'pairing',pairingId,state:'expired'});},expiresAt-Date.now()));
  emit('phone',{kind:'pairing',pairingId,sas:'058247'});
 },2500));
 return {pairingId,code,shortCode:'STL-'+s.slice(0,4)+'-'+s.slice(4),expiresAt};
}
export function demoPhoneConfirm(input:{pairingId:string;ok:boolean},emit:HostEmit){
 if(!pairings.has(input.pairingId))throw new Error('配对码已失效。');
 clearTimeout(pairings.get(input.pairingId));pairings.delete(input.pairingId);
 if(!input.ok)return {};
 const device={id:demoPairId(),name:'演示手机',pairedAt:Date.now(),online:true,via:'lan' as const};
 phone={...phone,devices:[...phone.devices,device]};emit('phone',{kind:'device',device});return {device};
}
// ==== 路D 结束 ====
// ==== 路E ====
import type {AgentTeam,AgentUsage,SubAgentRecord,TeamInput} from './ext';
import type {DesktopHost} from './desktop';
import {cleanTeam} from './chatKind';

// 宿主只接管协作请求，其他演示接口继续使用原有数据和事件。
export function withDemoTeam(host:DesktopHost,hostEmit:HostEmit):DesktopHost{
 const listeners=new Set<Emit>(),runs=new Map<string,AbortController>(),agents=new Map<string,AbortController>();
 const approvals=new Map<string,(allow:boolean)=>void>();
 const key=(rid:string,callId:string)=>JSON.stringify([rid,callId]);
 const publish=(event:StreamEvent)=>{for(const send of listeners)send(event);};
 async function simulate(rid:string,team:AgentTeam,signal:AbortSignal){
  const refs=team.models.length?team.models:[team.main];
  const tasks=refs.map((model,i)=>{
   const callId=id(),name=i===0?'核对接线':'检查第 '+(i+1)+' 份资料',task=i===0?'核对项目里的引脚分配':'核对工作区说明里的接线记录';
   const controller=new AbortController(),stop=AbortSignal.any([signal,controller.signal]);
   const startedAt=Date.now(),record:SubAgentRecord={callId,name,model,status:'running',phase:'queued',startedAt,tools:[]};
   agents.set(key(rid,callId),controller);
   const update=()=>{
    const snapshot={...record,tools:[...record.tools||[]]};
    publish({id:rid,subagent:snapshot,tool:{callId,server:'多模型协作',name:'agent_run',args:{model,name,task},startedAt,finishedAt:record.finishedAt,
     status:record.status==='stopped'?'canceled':record.status,subagent:snapshot,preview:record.report?.summary}});
   };
   const cancelQueued=()=>{
    record.status='stopped';record.finishedAt=Date.now();
    record.report={summary:'已停止这个帮手。',changedFiles:[],tests:[]};
    agents.delete(key(rid,callId));update();
   };
   stop.addEventListener('abort',cancelQueued,{once:true});
   update();
   if(stop.aborted&&record.status==='running')cancelQueued();
   const work=async()=>{
    stop.removeEventListener('abort',cancelQueued);
    if(record.status==='stopped')return false;
    try {
     stop.throwIfAborted();
     if(team.askBeforeHelp){
      record.phase='approval';update();
      const allow=await new Promise<boolean>(resolve=>{
       const finish=(ok:boolean)=>{stop.removeEventListener('abort',cancel);approvals.delete(callId);hostEmit('toolApproval',{callId,closed:true});resolve(ok);};
       const cancel=()=>finish(false);approvals.set(callId,finish);stop.addEventListener('abort',cancel,{once:true});
       hostEmit('toolApproval',{requestId:rid,callId,server:'多模型协作 · 帮手「'+name+'」',name:'agent_run',args:{model,name,task}});
      });
      stop.throwIfAborted();if(!allow)throw new Error('用户拒绝了此次派工。');
     }
     record.phase='working';record.text='正在读取工作区说明。';update();
     const step:ToolActivity={callId:id(),name:'workspace_read',server:'工作区',args:{path:'README.md'},startedAt:Date.now(),status:'running'};
     record.tools=[step];update();
     await new Promise<void>((resolve,reject)=>{
      const cancel=()=>{clearTimeout(timer);reject(stop.reason);};
      const timer=setTimeout(()=>{stop.removeEventListener('abort',cancel);resolve();},1200);
      stop.addEventListener('abort',cancel,{once:true});if(stop.aborted)cancel();
     });
     const summary='说明中 SDA 接 PB7，SCL 接 PB6。';
     record.tools=[{...step,status:'done',finishedAt:Date.now(),preview:summary}];
     record.status='done';record.usage={inputTokens:132,outputTokens:28,totalTokens:160} satisfies AgentUsage;
     record.report={summary,changedFiles:[],tests:[]};
    }catch(e){
     record.status=stop.aborted?'stopped':'error';record.report={summary:stop.aborted?'已停止这个帮手。':String(e instanceof Error?e.message:e),changedFiles:[],tests:[]};
    }finally{record.finishedAt=Date.now();agents.delete(key(rid,callId));update();}
    return record.status==='done';
   };
   return work;
  });
  let next=0,done=0;
  const worker=async()=>{while(next<tasks.length){if(await tasks[next++]())done++;}};
  await Promise.all(Array.from({length:Math.min(team.maxConcurrent??tasks.length,tasks.length)},worker));
  return done;
 }
 async function invoke(method:string,input?:unknown):Promise<unknown>{
  const p=(input||{}) as {id:string;callId:string;allow:boolean;ext?:{team?:TeamInput;autodebug?:unknown}};
  if(method==='team.stopAgent'){const ctrl=agents.get(key(p.id,p.callId));ctrl?.abort();return {stopped:!!ctrl};}
  if((method==='mcp.approve'||method==='approve')&&approvals.has(p.callId)){approvals.get(p.callId)!(p.allow);return {};}
  if(method==='cancel'&&runs.has(p.id)){runs.get(p.id)!.abort();return {};}
  if(method==='team.presets'){
   const {presets:items}=await host.invoke<{presets:TeamPreset[]}>(method,input);
   return {presets:items.flatMap(p=>{const t=cleanTeam(p);return t?[{...t,id:p.id,name:p.name}]:[];})};
  }
  if(method==='team.savePreset'){
   const t=cleanTeam(input),meta=input as {id?:string;name:string};
   if(!t)throw new Error('请选择主力模型。');
   return host.invoke(method,{...t,id:meta.id,name:meta.name});
  }
  const team=method==='startChat'&&cleanTeam(p.ext?.team);
  if(team){
   const controller=new AbortController();runs.set(p.id,controller);
   setTimeout(()=>void simulate(p.id,team,controller.signal).then(async done=>{
    if(controller.signal.aborted){publish({id:p.id,error:'已停止生成'});return;}
    if(p.ext?.autodebug){await host.invoke(method,{...p,ext:{...p.ext,team}});return;}
    const content=done?'核对结果见各帮手的记录。':'本轮帮手均已停止或未获批准。';
    publish({id:p.id,line:'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n'});publish({id:p.id,done:true});
   }).catch(e=>publish({id:p.id,error:String(e)})).finally(()=>runs.delete(p.id)),0);
   return {};
  }
  return host.invoke(method,input);
 }
 return {...host,invoke:<T,>(method:string,input?:unknown)=>invoke(method,input) as Promise<T>,listen:(event,callback)=>{
  const off=host.listen(event,callback);if(event==='stream')listeners.add(callback);
  return ()=>{listeners.delete(callback);off();};
 }};
}
// ==== 路E 结束 ====

// ==== 路G ====
import type {AutoDebugSetup,MethodObservation,ObserveConfig} from './ext';
import {observationConfig,observationLabel,setupObservation} from './autodebugRules';

export function presentTaskDemoProposal(setup:AutoDebugSetup,workspaceId:string,requestId:string){
 if(answered.has(requestId)||proposed.get(setup.taskId)?.proposal.proposalId===requestId)return;
 const observe:MethodObservation=setupObservation(setup);
 const project:ObserveConfig=configs.get(workspaceId)??{kind:'Keil MDK',build:'UV4 -b oled.uvprojx',flash:'STM32_Programmer_CLI -c port=SWD -w Objects/oled.hex -v -rst'};
 const config=observationConfig(project,observe);
 const criteria=(setup.criteria.length?setup.criteria:[setup.goal]).map((text,i)=>({id:'S'+(i+1),text,how:observe.methods.length?'按选定的方式核对（'+observationLabel(observe)+'）':''}));
 const proposal={taskId:setup.taskId,proposalId:requestId,config,criteria};
 // 沿用演示任务已有的确认请求，确认或退回这张卡后才继续对应的任务。
 proposed.set(setup.taskId,{proposal,workspaceId,requestId});demoHostEmit('hw',{kind:'proposal',...proposal,observe});
}
// ==== 路G 结束 ====
// ==== 路I ====
import type {PhoneSettingsStatus} from './ext';
export function withDemoPhone(host:DesktopHost,emit:HostEmit):DesktopHost{
 let allowFullPermission=false;
 // 演示安装与新安装都从未部署中转的状态开始，配对码也应使用同一地址。
 phone={...phone,relay:undefined};
 return {...host,async invoke<T>(method:string,input?:unknown):Promise<T>{
  if(method==='phone.trackDebug')return {} as T;
  const change=method==='phone.setAllowFullPermission';
  const result=await host.invoke<T>(change?'phone.status':method,input);
  if(!change&&!['phone.status','phone.setEnabled','phone.allowFirewall'].includes(method))return result;
  if(change)allowFullPermission=(input as {allowFullPermission:boolean}).allowFullPermission===true;
  const status=result as PhoneSettingsStatus;
  const next={...status,allowFullPermission,relay:status.relay?.url?status.relay:null};
  if(change)emit('phone',{kind:'status',...next});
  return next as T;
 }};
}
// ==== 路I 结束 ====
// ==== 路K ====
import {dispatchRequested} from '../desktop/team/dispatch.mjs';
import type {DispatchTeamInput} from './ext';

export function withDemoDispatch(host:DesktopHost):DesktopHost {
 return {...host,invoke<T>(method:string,input?:unknown){
  const request=input as {ext?:{team?:DispatchTeamInput};body?:{messages?:unknown[]}}|undefined;
  const team=request?.ext?.team;
  if(method==='startChat'&&team?.dispatch==='manual'&&!dispatchRequested(request?.body?.messages,[team.main,...(cleanTeam(team)?.models||[])])){
   // 跳过演示中的子任务后，文档和自动调试仍按自己的流程运行。
   const ext={...request?.ext};delete ext.team;
   return host.invoke<T>(method,{...request,ext});
  }
  return host.invoke<T>(method,input);
 }};
}
// ==== 路K 结束 ====
