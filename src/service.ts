import {Capacitor,registerPlugin} from '@capacitor/core';
import type {PluginListenerHandle} from '@capacitor/core';
import type {Chat,History,ModelCaps,Provider,ProviderKind,SearchConfig,SearchHit,SearchKind,StreamEvent,User} from './types';
import type {SpeechEvent} from './speech';
import {MATH_DEMO,CODE_DEMO,CJK_DEMO} from './demo-math';
import {desktop,desktopApi} from './desktop';
import {createDemoExt,demoExtChats} from './demo-ext';
import {demoHostEmit} from './demoHost';
export interface LoginResult {user?:User}
export interface UpdateInfo {available:boolean;currentCode:number;currentName:string;latestCode:number;latestName:string;date:string;size:number;url:string;sha256:string;notes:string[];/** 桌面端：本机版本可用增量补丁时为 patch */delivery?:{kind:'patch'|'full';url:string;size:number;sha256:string}}
export interface DrawRequest {mask?:string;id:string;provider:string;model:string;prompt:string;size:string;quality:string;image?:string;refs?:string[]}
export interface StarTideBridge {
 listProviders():Promise<{providers:Provider[]}>;
 probeModels(input:{id?:string;kind:ProviderKind;baseUrl:string;apiKey?:string}):Promise<{baseUrl:string;models:string[]}>;
 saveProvider(input:{engine?:'api'|'claude-code';cacheTtl?:'5m'|'1h';id?:string;name:string;kind:ProviderKind;baseUrl:string;apiKey?:string;models:string[];modelSettings?:Record<string,ModelCaps>}):Promise<{provider:Provider}>;
 complete(input:{provider:string;model:string;messages:unknown[];maxTokens?:number}):Promise<{text:string}>;
 getSearch():Promise<{config:SearchConfig|null}>;
 saveSearch(input:{kind:SearchKind;apiKey?:string;baseUrl?:string;count?:number}):Promise<{config:SearchConfig}>;
 deleteSearch():Promise<void>;
 webSearch(input:{query:string;provider?:string;model?:string}):Promise<{hits:SearchHit[]}>;
 exportText(input:{name:string;text:string}):Promise<{uri:string}>;
 notifyStatus():Promise<{enabled:boolean}>;
 requestNotify():Promise<{enabled:boolean}>;
 openNotifySettings():Promise<void>;
 deleteProvider(input:{id:string}):Promise<void>;
 generateImage(input:DrawRequest):Promise<{image:string;revised?:string}>;
 saveImage(input:{image:string;mode:'gallery'|'share'}):Promise<{uri:string}>;
 checkUpdate():Promise<UpdateInfo>;
 downloadUpdate(input:{url:string;sha256:string;size:number}):Promise<{state:'installing'|'permission'|'saved'}>;
 cancelUpdate():Promise<void>;
 hapticTick():Promise<void>;
 setHoldGuard(input:{on:boolean}):Promise<void>;
 restore():Promise<LoginResult>;
 startChat(input:{compactUpto?:string;contextPolicy?:{automatic:boolean;threshold:number;keep:number;context:number;reserve:number};historyTools?:unknown[];/** Claude Code 引擎接不回会话、需要重建历史时用：带工具记录的完整历史 */rebuildMessages?:unknown[];chatId?:string;id:string;provider:string;title?:string;body:unknown;workspaceId?:string;permissionMode?:string;computerEnabled?:boolean;computerVision?:boolean;webTools?:boolean;readRoots?:string[];/** 新功能参数（多模型搭配 team、自动调试任务 autodebug、按需翻页文档 docs 等），后端见 desktop/extensions.cjs */ext?:Record<string,unknown>}):Promise<void>;
 summarize(input:{provider:string;model:string;messages:unknown[]}):Promise<{title:string}>;
 cancel(input:{id:string}):Promise<void>;
 /** 运行中追加指示：accepted 为 false 表示当前请求已不能接收，由界面改为排队 */
 steer(input:{id:string;steerId:string;message:unknown}):Promise<{accepted:boolean}>;
 loadHistory(input:{userId:number}):Promise<{history:History|null}>;
 saveHistory(input:{userId:number;history:History}):Promise<void>;
 saveChats(input:{userId:number;chats:Chat[];removed:string[];order:string[]}):Promise<void>;
 prepareSpeech():Promise<void>;
 recognize(input:{id:string}):Promise<{text:string}>;
 stopRecognition(input:{id:string}):Promise<void>;
 cancelRecognition(input:{id:string}):Promise<void>;
 speak(input:{id:string;text:string}):Promise<void>;
 getCacheSize():Promise<{web:number;temp:number}>;
 clearCache(input:{web:boolean;temp:boolean}):Promise<{freed:number}>;
 /** 导航条/任务栏后面的窗口底色：旧版 WebView 不在系统栏下面绘制网页，那块露出的是窗口背景 */
 setBackdrop(input:{color:string}):Promise<void>;
 writeExport(input:{name:string;base64:string;append?:boolean}):Promise<{uri:string;size:number}>;
 saveExport(input:{name:string}):Promise<{saved:boolean}>;
 deleteExport():Promise<void>;
 exitApp():Promise<void>;
 stopSpeaking():Promise<void>;
 addListener(event:'stream',listener:(event:StreamEvent)=>void):Promise<PluginListenerHandle>;
 addListener(event:'speech',listener:(event:SpeechEvent)=>void):Promise<PluginListenerHandle>;
 addListener(event:'update',listener:(event:{received:number;total:number})=>void):Promise<PluginListenerHandle>;
 addListener(event:'tts',listener:(event:{id:string;state:'start'|'done'|'error'|'stopped'})=>void):Promise<PluginListenerHandle>;
}
const native=registerPlugin<StarTideBridge>('StarTide');
export const isDesktop=!!desktop;
export const isAndroid=Capacitor.isNativePlatform();
export const isNative=isAndroid||isDesktop;
// ?demo=1 在浏览器里模拟电脑版宿主（demoHost.ts），这时 isDesktop 也为真，但仍是演示
export const isDemo=(!isNative||!!desktop?.demo)&&new URLSearchParams(location.search).get('demo')==='1';
const demoUser:User={id:0,username:'本机'};
let demoSearch:SearchConfig|null=new URLSearchParams(location.search).has('fresh')?null:{kind:'tavily',baseUrl:'',keyHint:'tvl…3f9a',count:6};
let demoProviders:Provider[]=new URLSearchParams(location.search).has('fresh')?[]:[{id:'demo-ds',name:'DeepSeek',kind:'openai',baseUrl:'https://api.deepseek.com/v1',keyHint:'sk-…a1b2',models:['deepseek-chat','deepseek-reasoner'],modelSettings:{'deepseek-reasoner':{reasoning:true}}},{id:'demo-claude',name:'Claude',kind:'anthropic',baseUrl:'https://api.anthropic.com/v1',keyHint:'sk-…9f3c',models:['claude-sonnet-5-5','claude-haiku-5-5']},{id:'demo-oa',name:'OpenAI',kind:'openai',baseUrl:'https://api.openai.com/v1',keyHint:'sk-…77d0',models:['gpt-5.4','gpt-5.4-mini','gpt-image-2']}];
const listeners=new Set<(e:StreamEvent)=>void>();
function demoEmit(event:StreamEvent){for(const fn of listeners)fn(event);}
function seedChats(){const now=Date.now(),H=3_600_000,mk=(id:string,title:string,ago:number,model:string,u:string,a:string)=>({id,title,model,group:'gpt',updatedAt:now-ago,titleSource:'auto' as const,messages:[{id:id+'u',role:'user' as const,content:u,createdAt:now-ago},{id:id+'a',role:'assistant' as const,content:a,model,createdAt:now-ago}]});
 return [mk('1','分区需求确认',0.3*H,'gpt-6.1-sol','帮我确认一下分区需求','好的，先确认三点：分区数量、每个分区的用途，以及是否需要预留扩展空间。'),mk('2','洗洁精驱散胡椒粉的原理',2*H,'gpt-6.1-sol','为什么洗洁精能把胡椒粉推开','因为洗洁精降低了水的表面张力，周围表面张力更大的水把胡椒粉拉向四周。'),mk('3','现代控制理论考前复习梳理',5*H,'gpt-6.1-sol','帮我梳理现代控制理论','一、状态空间模型 $\\dot x=Ax+Bu$ ……'),mk('4','画图：帮我将这个屋子填满',26*H,'gpt-6.1-sol','帮我将这个屋子填满','这是生成的图片。'),mk('5','询问助手正在做什么',30*H,'gpt-6.1-sol','你在干嘛','我在这里随时准备帮你。'),mk('6','请用生活中的例子解释一个有趣的科学知识',3*24*H,'gpt-6.1-sol','请用生活中的例子解释一个有趣的科学知识','比如：为什么冬天摸铁比摸木头更冷？'),mk('7','日常问候与交流',5*24*H,'gpt-6-astra','晚上好','晚上好！今天过得怎么样？'),mk('8','登录时遇到问题',40*24*H,'gpt-6-sol','登录报错了','你是说登录时还是会报错，对吗？')];}
let demoHistory:History={version:1,chats:new URLSearchParams(location.search).has('seed')?[...demoExtChats(),...seedChats()]:[]};
const cancellations=new Set<string>();
const speechListeners=new Set<(event:SpeechEvent)=>void>();
const speechSessions=new Map<string,{timer:ReturnType<typeof setInterval>;resolve:(value:{text:string})=>void;reject:(e:Error)=>void}>();
function speechEmit(event:SpeechEvent){for(const fn of speechListeners)fn(event);}
function finishDemoSpeech(id:string,cancel=false){const s=speechSessions.get(id);if(!s)return;clearInterval(s.timer);speechSessions.delete(id);if(cancel)s.reject(new Error('已取消语音输入'));else s.resolve({text:'帮我安排一下今天的学习计划。'});}

function demoPicture(prompt:string,size:string){const [w,h]=size.split('x').map(Number);const c=document.createElement('canvas');c.width=w/4;c.height=h/4;const g=c.getContext('2d')!;const grad=g.createLinearGradient(0,0,c.width,c.height);grad.addColorStop(0,'#8fd3ff');grad.addColorStop(1,'#f9d7a8');g.fillStyle=grad;g.fillRect(0,0,c.width,c.height);g.fillStyle='#ffd25e';g.beginPath();g.arc(c.width*.72,c.height*.3,c.width*.12,0,7);g.fill();g.fillStyle='#5fb879';g.beginPath();g.ellipse(c.width*.5,c.height*1.05,c.width*.8,c.height*.35,0,0,7);g.fill();g.fillStyle='#1c2a3a';g.font=`600 ${Math.round(c.width/16)}px sans-serif`;g.fillText(prompt.slice(0,12),c.width*.08,c.height*.18);return c.toDataURL('image/jpeg',.9);}
const ttsListeners=new Set<(e:{id:string;state:'start'|'done'|'error'|'stopped'})=>void>();let ttsTimer:ReturnType<typeof setTimeout>|undefined,ttsId='';
const demoUpdate=new Set<(e:{received:number;total:number})=>void>();
const drawTimers=new Map<string,{t:ReturnType<typeof setTimeout>;reject:(e:Error)=>void}>();
const demo:StarTideBridge={
 async generateImage({id,prompt,size}){return new Promise((resolve,reject)=>{const t=setTimeout(()=>{drawTimers.delete(id);resolve({image:demoPicture(prompt,size)});},2600);drawTimers.set(id,{t,reject});});},
 async saveImage(){return {uri:'demo'};},
 async checkUpdate(){await new Promise(r=>setTimeout(r,500));const q=new URLSearchParams(location.search).has('update');return {available:q,currentCode:22,currentName:__APP_VERSION__,latestCode:q?23:22,latestName:q?'1.1.0':__APP_VERSION__,date:'2026-11-02',size:232_537_371,url:'',sha256:'',notes:q?['App 内检查更新','画图新增 8 种比例','公式显示修复']:[]};},
 async downloadUpdate(){for(let i=1;i<=20;i++){await new Promise(r=>setTimeout(r,120));demoUpdate.forEach(fn=>fn({received:i*11_626_868,total:232_537_371}));}return {state:'installing'};},
 async cancelUpdate(){},
 async hapticTick(){},
 async setHoldGuard(){},
 async restore(){return {user:demoUser};},
 async addListener(event:'stream'|'speech'|'update'|'tts',fn:((event:StreamEvent)=>void)|((event:SpeechEvent)=>void)|((event:{received:number;total:number})=>void)|((event:{id:string;state:'start'|'done'|'error'|'stopped'})=>void)){
  if(event==='tts'){const cb=fn as unknown as (e:{id:string;state:'start'|'done'|'error'|'stopped'})=>void;ttsListeners.add(cb);return {remove:async()=>{ttsListeners.delete(cb);}};}
  if(event==='update'){const cb=fn as (e:{received:number;total:number})=>void;demoUpdate.add(cb);return {remove:async()=>{demoUpdate.delete(cb);}};}
  if(event==='speech'){const callback=fn as (e:SpeechEvent)=>void;speechListeners.add(callback);return {remove:async()=>{speechListeners.delete(callback);}};}
  const callback=fn as (e:StreamEvent)=>void;listeners.add(callback);return {remove:async()=>{listeners.delete(callback);}};
 },
 async startChat(input){const {id}=input;cancellations.delete(id);
  // 带新功能参数（协作搭配、调试任务、大文档）时走演示剧本，展示各种执行卡片
  if(input.ext&&Object.keys(input.ext).length){setTimeout(async()=>{try{await demoExt.run(input,demoEmit,()=>cancellations.has(id));demoEmit({id,done:true});}catch(e){if(!cancellations.has(id))demoEmit({id,error:e instanceof Error?e.message:String(e)});}finally{demoExt.stop(id);cancellations.delete(id);}},120);return;}
  setTimeout(async()=>{const answer=new URLSearchParams(location.search).has('cjk')?CJK_DEMO:new URLSearchParams(location.search).has('code')?CODE_DEMO:new URLSearchParams(location.search).has('math')?MATH_DEMO:'这是 **StarTide 的界面演示**，没有向服务器发送请求。\n\n正式安装后，添加你自己的 API 接入（OpenAI 兼容、Claude、Gemini、DeepSeek 等），随时切换模型连续对话。\n\n- 拍照、从相册选择图片\n- 读取 PDF、Word 和文本附件\n- 保存会话，随时接着聊\n\n有想法，就和 StarTide 聊聊。';for(const char of answer){if(cancellations.has(id))break;demoEmit({id,line:`data: ${JSON.stringify({choices:[{delta:{content:char}}]})}\n\n`});await new Promise(r=>setTimeout(r,12));}demoEmit({id,done:true});},120);},
 async summarize(){return {title:'认识你的 AI 伙伴'};},
 async listProviders(){return {providers:demoProviders};},
 async probeModels({baseUrl}){await new Promise(r=>setTimeout(r,700));if(!/^https:\/\//.test(baseUrl))throw new Error('接口地址需要以 https:// 开头');return {baseUrl:baseUrl.replace(/\/+$/,''),models:['demo-large','demo-mini','demo-vision','demo-image-1']};},
 async saveProvider({id,name,kind,baseUrl,apiKey,models,modelSettings}){const old=demoProviders.find(p=>p.id===id);const p:Provider={id:old?.id||crypto.randomUUID(),name,kind,baseUrl:baseUrl.replace(/\/+$/,''),keyHint:apiKey?apiKey.slice(0,3)+'…'+apiKey.slice(-4):old?.keyHint||'',models,modelSettings};demoProviders=old?demoProviders.map(x=>x.id===p.id?p:x):[...demoProviders,p];return {provider:p};},
 async deleteProvider({id}){demoProviders=demoProviders.filter(p=>p.id!==id);},
 async complete(){await new Promise(r=>setTimeout(r,900));return {text:'- 演示摘要：讨论了界面演示的功能\n- 用户想了解如何添加接入'};},
 async getSearch(){return {config:demoSearch};},
 async saveSearch({kind,apiKey,baseUrl,count}){demoSearch={kind,baseUrl:baseUrl||'',keyHint:apiKey?apiKey.slice(0,3)+'…'+apiKey.slice(-4):demoSearch?.keyHint||'',count:count||6};return {config:demoSearch};},
 async deleteSearch(){demoSearch=null;},
 async webSearch({query}){await new Promise(r=>setTimeout(r,700));return {hits:[1,2,3].map(i=>({title:`演示结果 ${i}：${query.slice(0,20)}`,url:`https://example.com/${i}`,snippet:'这是界面演示里的搜索摘要，不是真实网页内容。'}))};},
 async exportText(){return {uri:'demo'};},
 async notifyStatus(){return {enabled:true};},async requestNotify(){return {enabled:true};},async openNotifySettings(){},
 async steer(){return {accepted:false};},
 async cancel({id}){cancellations.add(id);demoExt.stop(id);const d=drawTimers.get(id);if(d){clearTimeout(d.t);drawTimers.delete(id);d.reject(new Error('已停止画图'));}},async loadHistory(){return {history:demoHistory};},async saveHistory({history}){demoHistory=history;},async saveChats({chats,removed,order}){const m=new Map(demoHistory.chats.map(c=>[c.id,c]));for(const c of chats)m.set(c.id,c);for(const id of removed)m.delete(id);demoHistory={version:1,chats:order.map(id=>m.get(id)).filter((c):c is Chat=>!!c)};},
 async prepareSpeech(){},
 async recognize({id}){return new Promise<{text:string}>((resolve,reject)=>{const start=Date.now();speechEmit({id,state:'recording'});const timer=setInterval(()=>{speechEmit({id,state:'level',level:Math.max(.03,.5+Math.sin((Date.now()-start)/230)*.4)});},140);speechSessions.set(id,{timer,resolve,reject});});},
 async stopRecognition({id}){const s=speechSessions.get(id);if(s)clearInterval(s.timer);speechEmit({id,state:'processing'});setTimeout(()=>finishDemoSpeech(id),600);},
 async cancelRecognition({id}){finishDemoSpeech(id,true);},async speak({id}){if(ttsId)ttsListeners.forEach(f=>f({id:ttsId,state:'stopped'}));clearTimeout(ttsTimer);ttsId=id;ttsListeners.forEach(f=>f({id,state:'start'}));ttsTimer=setTimeout(()=>{ttsId='';ttsListeners.forEach(f=>f({id,state:'done'}));},6000);},
 async stopSpeaking(){clearTimeout(ttsTimer);if(ttsId){const id=ttsId;ttsId='';ttsListeners.forEach(f=>f({id,state:'stopped'}));}},
 async getCacheSize(){await new Promise(r=>setTimeout(r,500));return {web:28_400_000,temp:7_800_000};},
 async setBackdrop(){},async clearCache({web,temp}){await new Promise(r=>setTimeout(r,600));return {freed:(web?28_400_000:0)+(temp?7_800_000:0)};},
 async writeExport({name,base64}){return {uri:'demo:'+name,size:Math.round(base64.length*.75)};},async saveExport(){return {saved:true};},async deleteExport(){},async exitApp(){}
};
const demoExt=createDemoExt(demoHostEmit);
// 演示里的电脑版宿主会用到的其他接口：给最小的假数据，其余一律按正式版「操作未授权」处理，顺带检验界面的降级
let demoComputerEnabled=false;
const demoDesktopStubs:Record<string,(input:any)=>unknown>={
 'workspace.list':()=>({workspaces:[{id:'demo-ws',name:'oled-demo',path:'D:\\Projects\\oled-demo'}]}),
 'workspace.choose':()=>({workspace:null}),
 'computer.status':()=>({enabled:demoComputerEnabled}),
 'computer.enable':({enabled})=>{demoComputerEnabled=!!enabled;demoHostEmit('computerState',{enabled:demoComputerEnabled});return {enabled:demoComputerEnabled};},
 'desktop.fullscreen':()=>({fullscreen:false,startFullscreen:false}),
 'desktop.behavior':()=>({close:'background'}),
 'desktop.titlebar':()=>({}),'desktop.registerClosePrompt':()=>({}),'desktop.notify':()=>({}),'desktop.openExternal':({url}:{url:string})=>{window.open(url,'_blank','noopener,noreferrer');return {};},
 'mcp.list':()=>({servers:[]}),'mcp.starters':()=>({starters:[]}),
};
/** 演示宿主的 invoke：先找演示桥（聊天、接入等），再找新功能的模拟后端，再找桌面杂项 */
export async function demoInvoke(method:string,input?:unknown):Promise<unknown>{
 const bridge=(demo as unknown as Record<string,unknown>)[method];
 if(typeof bridge==='function'&&method!=='addListener')return (bridge as (input?:unknown)=>Promise<unknown>).call(demo,input);
 const ext=demoExt.handlers[method];if(ext){if(new URLSearchParams(location.search).has('missing'))throw new Error('操作未授权。');return ext(input||{});}
 const stub=demoDesktopStubs[method];if(stub)return stub(input||{});
 throw new Error('操作未授权。');
}
export function demoBridgeListen(event:string,callback:(value:any)=>void){return demo.addListener(event as 'stream',callback);}
export const api:StarTideBridge=isDesktop?desktopApi():isDemo?demo:native;
