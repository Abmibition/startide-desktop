import {useCallback,useEffect,useRef,useState} from 'react';
import {Download,FolderOpen,LoaderCircle,RefreshCw,Sparkles,X} from 'lucide-react';
import {api,isDemo,isNative,isAndroid,isDesktop} from './service';
import {desktop} from './desktop';
import type {UpdateInfo} from './service';
import {friendlyError} from './protocol';

const CHECKED='startide-update-checked',SNOOZE='startide-update-snooze';
// 每次打开都查；从后台切回来时，距上次检查超过 10 分钟才再查
const CHECK_EVERY=10*60_000,SNOOZE_FOR=24*3_600_000;
const mb=(n:number)=>(n/1048576).toFixed(n>104857600?0:1)+' MB';
export interface DesktopUpdateState{phase:'idle'|'available'|'downloading'|'ready'|'error'|'installing';received:number;total:number;info:UpdateInfo|null;error?:string}

/** 启动时和从后台切回来时静默检查，有新版本就弹窗（点「稍后」的版本 24 小时内不再弹）；设置页可手动检查 */
export function useUpdater(notify:(s:string)=>void){
 const [info,setInfo]=useState<UpdateInfo|null>(null);
 const [checking,setChecking]=useState(false);
 // 最近一次检查的结果：「关于」页显示「已是最新 / 有新版本」
 const [latest,setLatest]=useState<UpdateInfo|null>(null);
 const [desktopState,setDesktopState]=useState<DesktopUpdateState>({phase:'idle',received:0,total:0,info:null});
 useEffect(()=>{if(!desktop)return;let alive=true;const update=(value:DesktopUpdateState)=>{if(!alive)return;setDesktopState(value);if(value.info)setLatest(value.info);};const remove=desktop.listen('desktopUpdate',update);void desktop.invoke<DesktopUpdateState>('updates.status').then(update).catch(()=>{});return()=>{alive=false;remove();};},[]);
 const say=useRef(notify);say.current=notify;
 const check=useCallback(async(manual:boolean)=>{
  if(!isNative&&!isDemo)return;
  if(manual)setChecking(true);
  try{
   const r=await api.checkUpdate();localStorage.setItem(CHECKED,String(Date.now()));setLatest(r);
   if(!r.available){if(manual)say.current(`已是最新版本 ${r.currentName}`);return;}
   if(isDesktop){void desktop!.invoke('updates.download').catch(()=>{});return;}
   if(!manual){const s=JSON.parse(localStorage.getItem(SNOOZE)||'{}');if(s.code===r.latestCode&&Date.now()-s.at<SNOOZE_FOR)return;}
   setInfo(r);
  }catch(e){if(manual)say.current('检查更新失败：'+friendlyError(e));}
  finally{if(manual)setChecking(false);}
 },[]);
 // 冷启动：每次都查（原来 6 小时内只查一次，刚发的新版要等很久才弹）
 useEffect(()=>{const t=setTimeout(()=>void check(false),1500);return()=>clearTimeout(t);},[check]);
 // 从后台切回前台：距上次检查超过 10 分钟就再查一次
 useEffect(()=>{if(!isAndroid)return;let off:(()=>void)|undefined,gone=false;
  void import('@capacitor/app').then(async({App})=>{const h=await App.addListener('appStateChange',({isActive})=>{if(!isActive)return;const last=Number(localStorage.getItem(CHECKED)||0);if(Date.now()-last>=CHECK_EVERY)void check(false);});if(gone)void h.remove();else off=()=>void h.remove();});
  return()=>{gone=true;off?.();};},[check]);
 useEffect(()=>{if(!isDesktop)return;const periodic=()=>{if(navigator.onLine&&Date.now()-Number(localStorage.getItem(CHECKED)||0)>=CHECK_EVERY)void check(false);};const interval=setInterval(periodic,CHECK_EVERY);document.addEventListener('visibilitychange',periodic);window.addEventListener('online',periodic);return()=>{clearInterval(interval);document.removeEventListener('visibilitychange',periodic);window.removeEventListener('online',periodic);};},[check]);
 const later=()=>{if(info)localStorage.setItem(SNOOZE,JSON.stringify({code:info.latestCode,at:Date.now()}));setInfo(null);};
 return {info,latest,checking,desktopState,retryDownload:()=>{void desktop?.invoke('updates.download').catch(error=>say.current(friendlyError(error)));},install:(allowInterrupt=false)=>desktop!.invoke('updates.install',{allowInterrupt}),reveal:()=>{void desktop?.invoke('updates.reveal').catch(error=>say.current(friendlyError(error)));},check:()=>void check(true),open:()=>{if(isDesktop){if(desktopState.phase==='ready')say.current('新版本已下载，请在左下角点击重启并更新');else void desktop?.invoke('updates.download').catch(()=>{});}else if(latest?.available)setInfo(latest);},later,close:()=>setInfo(null)};
}

export function DesktopUpdateNotice({state,onInstall,onRetry,onReveal}:{state:DesktopUpdateState;onInstall:()=>void;onRetry:()=>void;onReveal:()=>void}){
 if(!state.info?.available||state.phase==='idle')return null;
 const pct=state.total>0?Math.min(100,Math.floor(state.received/state.total*100)):0;
 return <section className="desktop-update-notice" aria-label="版本更新" role="status"><div><Download size={15}/><b>新版本 {state.info.latestName}{state.info.delivery?.kind==='patch'?' · 增量补丁':''}</b></div>{state.phase==='downloading'?<><p>正在自动下载 · {pct}%</p><progress max={state.total||1} value={state.received}/><small>{mb(state.received)} / {mb(state.total)}</small></>:state.phase==='ready'?<><p>{state.error||'已下载并校验，将保留配置和会话，更新后自动打开。'}</p><div><button type="button" onClick={onInstall}>重启并更新</button><button type="button" aria-label="查看更新安装包" title="打开所在文件夹" onClick={onReveal}><FolderOpen size={15}/></button></div></>:state.phase==='error'?<><p>{state.error||'下载失败'}</p><button type="button" onClick={onRetry}><RefreshCw size={13}/>重试下载</button></>:<p><LoaderCircle className="spin" size={13}/>{state.phase==='installing'?'正在保存并准备更新…':'准备下载…'}</p>}</section>;
}

export function UpdateDialog({info,onLater,onClose}:{info:UpdateInfo;onLater:()=>void;onClose:()=>void}){
 const [phase,setPhase]=useState<'idle'|'downloading'|'permission'|'installing'|'saved'>('idle');
 const [progress,setProgress]=useState({received:0,total:info.size});
 const [error,setError]=useState('');
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;let h:{remove:()=>Promise<void>}|undefined;void api.addListener('update',e=>{if(alive.current)setProgress(e);}).then(x=>{h=x;});return()=>{alive.current=false;void h?.remove();};},[]);
 async function start(){
  setError('');setPhase('downloading');
  try{const r=await api.downloadUpdate({url:info.url,sha256:info.sha256,size:info.size});if(!alive.current)return;setPhase(r.state);}
  catch(e){if(!alive.current)return;setPhase('idle');const m=friendlyError(e);if(m!=='已取消下载')setError(m);}
 }
 function cancel(){void api.cancelUpdate();}
 const pct=progress.total>0?Math.min(100,Math.round(progress.received/progress.total*100)):0;
 return <div className="confirm-backdrop update-backdrop"><div className="confirm-box update-box" role="alertdialog" aria-modal="true" aria-label="发现新版本">
  {phase!=='downloading'&&<button className="update-x" aria-label="关闭" onClick={onClose}><X size={18}/></button>}
  <span className="update-badge"><Sparkles size={22}/></span>
  <h3>发现新版本 {info.latestName}</h3>
  <p className="update-sub">当前 {info.currentName}{info.size?` · 安装包 ${mb(info.size)}`:''}{info.date?` · ${info.date}`:''}</p>
  {info.notes.length>0&&<ul className="update-notes">{info.notes.map((n,i)=><li key={i}>{n}</li>)}</ul>}
  {phase==='downloading'&&<div className="update-progress"><div><i style={{width:pct+'%'}}/></div><small>{progress.received?`${mb(progress.received)} / ${mb(progress.total||info.size)} · ${pct}%`:'正在连接…'}</small></div>}
  {phase==='permission'&&<p className="update-tip">请在刚打开的设置页允许 StarTide「安装未知应用」，返回后点「继续安装」。</p>}
  {phase==='saved'&&<p className="update-tip">Windows 更新包已校验并保存，文件所在位置已打开。关闭程序后解压新版本即可更新。</p>}
  {phase==='installing'&&<p className="update-tip">已交给系统安装器。若没有弹出安装界面，点「继续安装」重试。聊天记录不会丢失。</p>}
  {error&&<p className="update-error">{error}</p>}
  <div>
   {phase==='downloading'?<><button onClick={cancel}>取消下载</button><button className="primary" disabled><LoaderCircle size={16} className="spin"/>下载中</button></>
    :phase==='idle'?<><button onClick={onLater}>稍后</button><button className="primary" onClick={()=>void start()}><Download size={16}/>{error?'重试':'立即更新'}</button></>
    :phase==='saved'?<button className="primary" onClick={onClose}>完成</button>:<><button onClick={onClose}>关闭</button><button className="primary" onClick={()=>void start()}>继续安装</button></>}
  </div>
 </div></div>;
}
