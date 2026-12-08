import {StatusLight} from './StatusLight';
import {useEffect,useRef,useState} from 'react';
import {Cpu,Menu,MessageCircle,Plug,Puzzle,Settings,Smartphone,Users} from 'lucide-react';
import {Avatar} from './Profile';
import type {Me} from './Profile';
import {extInvoke,extListen,reportInvoke} from './ext';
import type {ChatKind,ObserveConfig,PhoneSettingsStatus,ReportPorts} from './ext';
import type {Workspace} from './WorkspaceControls';

export type Activity=ChatKind|'phone'|'providers'|'plugins'|'settings'|'account';
const activities=[
 {id:'autodebug',label:'自动调试',icon:Cpu},{id:'chat',label:'对话',icon:MessageCircle},
 {id:'team',label:'多模型协作',icon:Users},{id:'phone',label:'手机',icon:Smartphone},
 {id:'providers',label:'API 接入',icon:Plug},{id:'plugins',label:'插件市场',icon:Puzzle},
 {id:'settings',label:'设置',icon:Settings},
] as const;
export function ActivityRail({active,onSelect,me,wide,onWidth}:{active:Activity;onSelect:(a:Activity)=>void;me:Me;wide:boolean;onWidth?:(width:number)=>void}){
 const [preferred,setPreferred]=useState(()=>localStorage.getItem('startide-activity-expanded')==='1');
 const [narrowExpanded,setNarrowExpanded]=useState(false);
 useEffect(()=>{setNarrowExpanded(false);},[wide]);
 const expanded=wide?preferred:narrowExpanded;
 useEffect(()=>{onWidth?.(expanded?146:44);},[expanded,onWidth]);
 function toggle(){
  if(!wide){setNarrowExpanded(value=>!value);return;}
  const next=!preferred;
  localStorage.setItem('startide-activity-expanded',next?'1':'0');setPreferred(next);
 }
 return <nav className={'activity-rail'+(expanded?' expanded':'')} aria-label="主导航">
  <button className="rail-menu" type="button" aria-label={expanded?'收起活动栏':'展开活动栏'} title={expanded?'收起活动栏':'展开活动栏'} aria-expanded={expanded} onClick={toggle}><Menu size={19}/>{expanded&&<strong>StarTide</strong>}</button>
  {activities.map(({id,label,icon:Icon})=><button className={'rail-item rail-'+id} key={id} type="button" title={label} aria-label={label} aria-current={active===id?'page':undefined} onClick={()=>onSelect(id)}><Icon size={18}/>{expanded&&<span>{label}</span>}</button>)}
  <button className="rail-item rail-account" type="button" aria-current={active==='account'?'page':undefined} aria-label="个人资料" title={me.name||'个人资料'} onClick={()=>onSelect('account')}><Avatar me={me} className="rail-avatar"/>{expanded&&<span>{me.name||'个人资料'}</span>}</button>
 </nav>;
}

export function useDetectedProjects(workspaces:Workspace[]){
 const [projects,setProjects]=useState<Record<string,ObserveConfig>>({});
 const cache=useRef(new Map<string,Promise<ObserveConfig|undefined>>());
 useEffect(()=>{
  let alive=true;
  async function read(){
   for(const workspace of workspaces){
    if(!alive)return;
    const key=workspace.id+'|'+workspace.path;
    let job=cache.current.get(key);
    if(!job){
     job=extInvoke<{found:boolean;config:ObserveConfig}>('hw.detectProject',{workspaceId:workspace.id})
      .then(result=>result.found?result.config:undefined).catch(()=>{cache.current.delete(key);return undefined;});
     cache.current.set(key,job);
    }
    const config=await job;
    if(alive&&config)setProjects(before=>before[workspace.id]===config?before:{...before,[workspace.id]:config});
   }
  }
  void read();return ()=>{alive=false;};
 },[workspaces]);
 return projects;
}
export function useDeviceStatus(enabled:boolean){
 const [phone,setPhone]=useState<PhoneSettingsStatus>(),[hardware,setHardware]=useState<ReportPorts>();
 useEffect(()=>{
  if(!enabled)return;
  let phoneRevision=0,hwRevision=0;
  function refreshPhone(){
   const revision=++phoneRevision;
   void extInvoke<PhoneSettingsStatus>('phone.status').then(value=>{if(revision===phoneRevision&&typeof value?.enabled==='boolean'&&Array.isArray(value.devices))setPhone(value);}).catch(()=>{});
  }
  function refreshHardware(){
   const revision=++hwRevision;
   void reportInvoke<ReportPorts>('hw.serialPorts').then(value=>{if(revision===hwRevision)setHardware(value);}).catch(()=>{});
  }
  const refresh=()=>{refreshPhone();refreshHardware();};
  const off=extListen<{kind:string}>('phone',event=>{if(event.kind==='status'||event.kind==='device'||event.kind==='capture')refreshPhone();});
  refresh();window.addEventListener('focus',refresh);
  const usb=(navigator as Navigator&{usb?:EventTarget}).usb;
  usb?.addEventListener('connect',refreshHardware);usb?.addEventListener('disconnect',refreshHardware);
  return ()=>{phoneRevision++;hwRevision++;off();window.removeEventListener('focus',refresh);usb?.removeEventListener('connect',refreshHardware);usb?.removeEventListener('disconnect',refreshHardware);};
 },[enabled]);
 return {phone,hardware};
}
export function DeviceStrip({phone,hardware}:{phone?:PhoneSettingsStatus;hardware?:ReportPorts}){
 const connected=phone?.enabled?phone.devices?.find(device=>device.online):undefined;
 const reconnecting=phone?.enabled&&phone.waitingForReconnect;
 const serial=hardware?.ports?.find(p=>p.kind==='usb-serial'||p.kind==='probe-vcp')||hardware?.ports?.find(p=>p.kind!=='bluetooth');
 const probe=hardware?.probes?.[0];
 const showPhone=!!phone?.enabled||!!phone?.devices?.length;
 if(!probe&&!showPhone&&!serial)return null;
 return <div className="device-strip" aria-label="设备状态">
  {probe&&<span title={probe.label}><StatusLight color="green"/><span className="device-label">{({'stlink':'ST-LINK','jlink':'J-LINK','daplink':'DAPLINK','wchlink':'WCH-LINK'})[probe.kind]||probe.label}</span></span>}
  {showPhone&&<span className={reconnecting?'phone-reconnecting':undefined} title={reconnecting?'等待手机重连':connected?connected.name+' · '+(connected.via==='relay'?'中转':'局域网'):'手机未连接'}><StatusLight color={reconnecting?'amber':connected?'green':'gray'}/><span className="device-label">PHONE{reconnecting?' · 重连中':connected?.via?'·'+connected.via:''}</span></span>}
  {serial&&<span title={serial.label}><StatusLight color="green"/><span className="device-label">{serial.path}</span></span>}
 </div>;
}
