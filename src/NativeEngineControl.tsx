import {useEffect,useState} from 'react';
import {Check,Download,LoaderCircle,RefreshCw} from 'lucide-react';
import {desktop} from './desktop';
import {friendlyError} from './protocol';
import type {ProviderKind} from './types';
type Engine='api'|'claude-code';
export function defaultEngine(kind:ProviderKind,url:string):Engine{try{return kind==='anthropic'&&/(^|\.)cubence\.(ai|com)$/i.test(new URL(url).hostname)?'claude-code':'api';}catch{return 'api';}}
type Status={installed:boolean;ready:boolean;version?:string;installing?:boolean;checking?:boolean;latestVersion?:string;updateAvailable?:boolean;pendingVersion?:string;download?:{received:number;total:number};error?:string};
export function NativeEngineControl({value,onChange,notify}:{value:Engine;onChange:(engine:Engine)=>void;notify:(text:string)=>void}){
 const [status,setStatus]=useState<Status|null>(null),[installing,setInstalling]=useState(false),[checking,setChecking]=useState(false);
 useEffect(()=>{if(value!=='claude-code'||!desktop)return;let alive=true;const refresh=()=>void desktop!.invoke<Status>('claudeCode.status').then(result=>{if(alive){setStatus(result);setInstalling(!!result.installing);}}).catch(()=>{if(alive)setStatus(null);});refresh();const remove=desktop.listen('claudeRuntime',refresh);return()=>{alive=false;remove();};},[value]);
 async function install(){if(!desktop)return;setInstalling(true);try{const result=await desktop.invoke<Status>('claudeCode.install');setStatus(result);notify(result.pendingVersion?'新版引擎已下载，当前任务结束后自动启用':'官方 Claude Code 引擎已准备好');}catch(error){notify(friendlyError(error));}finally{setInstalling(false);}}
 async function check(){if(!desktop)return;setChecking(true);try{const result=await desktop.invoke<Status>('claudeCode.check');setStatus(result);notify(result.updateAvailable?'发现官方引擎新版本 '+result.latestVersion:'官方引擎已是最新版本');}catch(error){notify(friendlyError(error));}finally{setChecking(false);}}
 return <div className="native-engine-control"><span className="field-label">Claude 请求引擎</span><div className="segmented kind-seg" role="radiogroup" aria-label="Claude 请求引擎">{([['api','标准 API'],['claude-code','Claude Code']] as const).map(([engine,label])=><button key={engine} type="button" role="radio" aria-checked={value===engine} className={value===engine?'on':''} onClick={()=>onChange(engine)}>{label}</button>)}</div>
  <small className="field-hint">{value==='claude-code'?'使用本机官方 Claude Code 客户端，适用于 Cubence 的 only for CC / Max 分组。工作区、插件和授权继续由 StarTide 管理。':'直接调用 Messages API，适用于支持第三方应用的 API 接入。'}</small>
  {value==='claude-code'&&<>
   <div className="native-engine-status">{installing?<><LoaderCircle size={15} className="spin"/><span>正在下载并校验官方引擎{status?.download?` · ${Math.floor(status.download.received/status.download.total*100)}%（${Math.round(status.download.received/1048576)} / ${Math.round(status.download.total/1048576)} MB）`:'…'}</span></>:status?.ready?<><Check size={15}/><span>官方引擎已就绪 · {status.version}{status.latestVersion&&<> · 最新 {status.latestVersion}</>}</span></>:<span>{status?.installed?'本机版本需要更新':'首次使用需要安装官方引擎'}</span>}
    <div className="native-engine-actions"><button type="button" onClick={()=>void check()} disabled={installing||checking||status?.checking}><RefreshCw size={14} className={checking||status?.checking?'spin':''}/>{checking||status?.checking?'检查中…':'检查更新'}</button>{(!status?.ready||status.updateAvailable)&&!status?.pendingVersion&&<button type="button" onClick={()=>void install()} disabled={installing||checking}><Download size={14}/>{status?.installed?'更新引擎':'安装官方引擎'}</button>}</div>
   </div>
   {status?.pendingVersion&&<small className="field-hint">{status.pendingVersion} 已下载，等待当前任务结束后自动启用。</small>}
   {status?.error&&<small className="native-engine-error">引擎更新未完成：{status.error}{status.ready?' · 当前版本保持可用。':' · 可稍后重试。'}</small>}
   <small className="field-hint">启动时及每 6 小时自动检查，空闲时更新。下载或校验失败保留当前版本，应用内引擎更新不需要重新安装 StarTide。</small>
  </>}
 </div>;
}
