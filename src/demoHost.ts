// 浏览器里打开 ?demo=1 时，模拟一个电脑版宿主（window.startideDesktop），界面按电脑版的样子显示，
// 新功能（多模型协作、自动调试、大文档、手机互通）都能在浏览器里看到效果。加 &mobile=1 回到旧的手机版演示。
// 必须在 desktop.ts 读取 window.startideDesktop 之前执行，所以由 desktop.ts 第一个导入。
// 调用统一转给 service.ts 的 demoInvoke（动态导入，避免循环依赖时还没初始化）。
type Callback=(value:any)=>void;
const hostListeners=new Map<string,Set<Callback>>();
/** 演示后端向界面发事件（phone、hw 等），相当于主进程的 emit */
export function demoHostEmit(event:string,value:unknown){for(const fn of hostListeners.get(event)||[])fn(value);}
const params=typeof location!=='undefined'?new URLSearchParams(location.search):null;
export const demoDesktop=!!params&&typeof window!=='undefined'&&!window.startideDesktop&&params.get('demo')==='1'&&!params.has('mobile');
if(demoDesktop){
 const host={
  platform:'win32',
  demo:true,
  invoke:<T,>(method:string,input?:unknown)=>import('./service').then(service=>service.demoInvoke(method,input) as Promise<T>),
  listen(event:string,callback:Callback){
   // 流式回答、朗读、更新进度沿用演示桥自己的事件；其余事件由演示后端经 demoHostEmit 发出
   if(event==='stream'||event==='tts'||event==='update'){
    let handle:{remove:()=>Promise<void>}|undefined,removed=false;
    void import('./service').then(service=>service.demoBridgeListen(event,callback)).then(h=>{if(removed)void h.remove();else handle=h;});
    return ()=>{removed=true;void handle?.remove();};
   }
   const set=hostListeners.get(event)||new Set<Callback>();set.add(callback);hostListeners.set(event,set);
   return ()=>{set.delete(callback);};
  },
  pathForFile:()=>'',
 };
 Object.defineProperty(window,'startideDesktop',{value:Object.freeze(host),configurable:true});
}

// ==== 路D ====
if(demoDesktop){
 const host=window.startideDesktop!;
 const invoke=async<T,>(method:string,input?:unknown):Promise<T>=>{
  if(method==='phone.setChatModel'||method==='phone.trackChat')return {} as T;
  if(method==='phone.status'||method==='phone.allowFirewall'){
   await host.invoke('phone.status');
   return (await import('./demo-ext')).demoPhoneStatus(method==='phone.allowFirewall') as T;
  }
  if(method==='phone.startPairing'){
   await host.invoke('phone.status');
   const {demoPhoneInvite}=await import('./demo-ext');
   return await demoPhoneInvite(demoHostEmit) as T;
  }
  if(method==='phone.confirmPairing'&&!crypto.randomUUID){
   await host.invoke('phone.status');
   return (await import('./demo-ext')).demoPhoneConfirm(input as {pairingId:string;ok:boolean},demoHostEmit) as T;
  }
  const result=await host.invoke<T>(method,input);
  if(method==='phone.setEnabled'&&!(result as {enabled:boolean}).enabled)(await import('./demo-ext')).clearDemoPhoneInvites(demoHostEmit);
  if(method==='phone.setEnabled')return (await import('./demo-ext')).demoPhoneStatus() as T;
  return result;
 };
 Object.defineProperty(window,'startideDesktop',{value:Object.freeze({...host,invoke}),configurable:true});
}
// ==== 路D 结束 ====
// ==== 路E ====
import {withDemoTeam} from './demo-ext';
if(demoDesktop&&window.startideDesktop){
 Object.defineProperty(window,'startideDesktop',{value:Object.freeze(withDemoTeam(window.startideDesktop,demoHostEmit)),configurable:true});
}
// ==== 路E 结束 ====

// ==== 路I ====
import {withDemoPhone} from './demo-ext';
if(demoDesktop&&window.startideDesktop){
 Object.defineProperty(window,'startideDesktop',{value:Object.freeze(withDemoPhone(window.startideDesktop,demoHostEmit)),configurable:true});
}
// ==== 路I 结束 ====
// ==== 路K ====
import {withDemoDispatch} from './demo-ext';
if(demoDesktop&&window.startideDesktop){
 Object.defineProperty(window,'startideDesktop',{value:Object.freeze(withDemoDispatch(window.startideDesktop)),configurable:true});
}
// ==== 路K 结束 ====
