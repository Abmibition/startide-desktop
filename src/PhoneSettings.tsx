// 设置 → 手机（设计 1.5「设置页手机」、接口约定 2.5、4.1）：开关、配对码 + 6 位数字核对、已配对设备、中转地址。
// 配对时收到 phone 事件 {kind:'pairing'} 弹出 PhonePairingDialog，放在 App 里，任何页面都能弹。
import {useEffect,useMemo,useRef,useState} from 'react';
import {Copy,LoaderCircle,QrCode,Smartphone,Trash2,Wifi,WifiOff,ShieldCheck,RefreshCw} from 'lucide-react';
import type {PhoneDevice,PhoneInvite,PhonePairEvent,PhoneSettingsStatus} from './ext';
import {DEV_NOTE,extError,extInvoke,extListen,isMissing} from './ext';
import {Switch} from './DataSheets';
import {ExtDialog} from './TeamPanel';
import {qrMatrix,qrPath} from './qr';

const via=(d:PhoneDevice)=>!d.online?'离线':d.via==='lan'?'局域网直连':d.via==='relay'?'经中转':'在线';
/** 配对码画成二维码给手机扫。深色主题下也保持白底黑块，扫码器只认这种；四周留 4 格白边。 */
export function PairQr({code}:{code:string}){
 const qr=useMemo(()=>{try{const m=qrMatrix(code,'L');return {size:m.length+8,path:qrPath(m)};}catch{return null;}},[code]);
 if(!qr)return <p className="hw-note warn">这份邀请较长，请使用下方的配对码。</p>;
 return <div className="phone-qr" style={{width:'min(100%, 460px)'}} role="img" aria-label="配对二维码"><svg viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges"><rect width={qr.size} height={qr.size} fill="#fff"/><path d={qr.path} fill="#000"/></svg></div>;
}
/** 配对码倒计时：剩余秒数 → 「4:32」 */
export function countdown(expiresAt:number,now:number){const s=Math.max(0,Math.ceil((expiresAt-now)/1000));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');}
/** 6 位数字分成两组显示，方便人对着手机核对 */
export const formatSas=(sas:string)=>{const d=sas.replace(/\D/g,'');return d.length===6?d.slice(0,3)+' '+d.slice(3):sas;};

export function PhoneInviteCard({invite,now,busy,refresh,copy}:{invite:PhoneInvite;now:number;busy:boolean;refresh:()=>void;copy:(code:string)=>void}){
 const expired=invite.expiresAt<=now;
 return <div className="phone-card" style={{textAlign:'center'}}>
  {expired?<p className="phone-expired" role="status">配对码已过期，请刷新二维码。</p>:<>
   <PairQr code={invite.code}/>
   {invite.shortCode&&<p><code style={{fontSize:'1.25rem',letterSpacing:'.08em'}}>{invite.shortCode}</code></p>}
  </>}
  <p className="ext-intro">约 2 分钟有效，过期后可刷新{!expired&&' · 剩余 '+countdown(invite.expiresAt,now)}</p>
  <div className="phone-actions" style={{justifyContent:'center',flexWrap:'wrap'}}>
   <button type="button" disabled={busy} onClick={refresh}><RefreshCw size={15}/>刷新二维码</button>
   <button type="button" className="primary" disabled={busy||expired||!invite.shortCode} onClick={()=>invite.shortCode&&copy(invite.shortCode)}><Copy size={15}/>复制配对码</button>
  </div>
  {!expired&&<>
   {invite.discoveryError&&<p className="hw-note warn" role="status">{invite.discoveryError}</p>}
   <details style={{margin:'12px 0'}}><summary>查看完整配对码</summary>
    <p className="ext-intro">手机无法在同一 Wi-Fi 下找到电脑时，可以粘贴完整配对码。</p>
    <textarea aria-label="完整配对码" rows={2} style={{width:'95%'}} value={invite.code} readOnly onFocus={e=>e.currentTarget.select()}/>
    <button type="button" disabled={busy} onClick={()=>copy(invite.code)}>复制完整配对码</button>
   </details>
  </>}
  <p className="sheet-note">只把二维码或配对码交给你要授权的手机</p>
 </div>;
}

export function PhoneSettings({notify}:{notify:(s:string)=>void}){
 const [status,setStatus]=useState<PhoneSettingsStatus|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState('');
 const [pairing,setPairing]=useState<PhoneInvite|null>(null),[now,setNow]=useState(Date.now());
 const [relay,setRelay]=useState<string|null>(null),[revoke,setRevoke]=useState<PhoneDevice|null>(null);
 const load=()=>extInvoke<PhoneSettingsStatus>('phone.status').then(s=>{setStatus(s);setError('');}).catch(e=>setError(isMissing(e)?DEV_NOTE:extError(e)));
 useEffect(()=>{
  void load();const off=extListen<PhonePairEvent>('phone',ev=>{
   if(ev.kind==='device')void load();
   if(ev.kind==='status')setStatus(ev);
   if(ev.kind==='inviteUpdated')setPairing(old=>old?.pairingId===ev.invite.pairingId?ev.invite:old);
   if(ev.kind==='pairing'&&'state' in ev){
    if(ev.state==='expired')setNow(Date.now());else setPairing(p=>p?.pairingId===ev.pairingId?null:p);
   }
  });
  // 核对弹窗可能从设置页以外打开，按配对 ID 清掉刚刚用过或拒绝的码。
  const finished=(e:Event)=>setPairing(p=>p?.pairingId===(e as CustomEvent<string>).detail?null:p);
  window.addEventListener('startide-pairing-finished',finished);
  return()=>{off();window.removeEventListener('startide-pairing-finished',finished);};
 },[]);
 useEffect(()=>{if(!pairing)return;const t=setInterval(()=>{const time=Date.now();setNow(time);if(time>=pairing.expiresAt)clearInterval(t);},1000);return()=>clearInterval(t);},[pairing]);
 async function run(key:string,fn:()=>Promise<void>){if(busy)return;setBusy(key);try{await fn();}catch(e){notify(extError(e));}finally{setBusy('');}}
 const relayUrl=relay??status?.relay?.url??'';
 const refreshPair=()=>void run('pair',async()=>{setPairing(await extInvoke<PhoneInvite>('phone.startPairing'));setNow(Date.now());});
 async function copyCode(code:string){
  if(!pairing||Date.now()>=pairing.expiresAt){notify('配对码已过期，请刷新二维码');return;}
  try{await navigator.clipboard.writeText(code);notify('配对码已复制');}catch{notify('无法复制，请手动选择并复制配对码');}
 }
 if(error&&!status)return <div className="phone-settings"><div className="hw-note warn"><Smartphone size={14}/>{error}</div><p className="ext-intro">手机互通让你在手机上看电脑任务的进度、批准操作、拍照给电脑上的 AI 看。</p><button type="button" className="team-link" onClick={()=>void load()}><RefreshCw size={13}/>重试</button></div>;
 if(!status)return <div className="phone-settings"><p className="hw-loading"><LoaderCircle size={16} className="spin"/>正在读取…</p></div>;
 return <div className="phone-settings">
  <div className="profile-group me-group">
   <div className="me-row"><span className="me-ic" style={{background:'#22a55b'}}><Smartphone/></span><span className="me-label">手机互通</span><Switch on={status.enabled} label="手机互通" onChange={on=>void run('enable',async()=>{setStatus(await extInvoke<PhoneSettingsStatus>('phone.setEnabled',{enabled:on}));if(!on)setPairing(null);})}/></div>
   <div className="me-row"><span className="me-ic"><ShieldCheck/></span><span className="me-label">允许手机派完全权限的任务<small>关闭后，从手机发来的新任务一律逐项确认。</small></span><Switch on={status.allowFullPermission===true} label="允许手机派完全权限的任务" onChange={on=>void run('permission',async()=>setStatus(await extInvoke<PhoneSettingsStatus>('phone.setAllowFullPermission',{allowFullPermission:on})))}/></div>
  </div>
  <p className="sheet-note">打开后，配对过的手机能看到电脑上的任务、批准操作、按 AI 的要求拍照。数据只在本机和配对的手机之间传，全程加密。</p>
  {status.enabled&&<>
   {status.firewall&&<div className="phone-card">
    <b>Windows 防火墙</b>
    <p role="status">{status.firewall.detail||(status.firewall.state==='allowed'?'当前网络已允许手机连接。':'正在检查当前网络的入站权限…')}</p>
    {['needed','unknown'].includes(status.firewall.state)&&<button type="button" disabled={!!busy} onClick={()=>void run('firewall',async()=>{
     setStatus(await extInvoke<PhoneSettingsStatus>('phone.allowFirewall'));
    })}><ShieldCheck size={15}/>允许手机连接（需要管理员确认）</button>}
   </div>}
   <div style={{display:'flex',alignItems:'baseline',justifyContent:'space-between'}}>
    <p className="group-title">配对新手机</p>
    {pairing&&now<pairing.expiresAt&&<button type="button" className="team-link" disabled={!!busy} onClick={()=>void run('cancel',async()=>{await extInvoke('phone.confirmPairing',{pairingId:pairing.pairingId,ok:false});setPairing(null);})}>取消配对</button>}
   </div>
   {pairing?<PhoneInviteCard invite={pairing} now={now} busy={!!busy} refresh={refreshPair} copy={code=>void copyCode(code)}/>:<div className="phone-card">
    <p>在手机 StarTide 的「电脑」页扫码，或在同一 Wi-Fi 下输入短码。两端显示的六位数字一致后，再确认配对。</p>
    <button type="button" className="primary" disabled={!!busy} onClick={refreshPair}>{busy==='pair'?<LoaderCircle size={14} className="spin"/>:<QrCode size={14}/>}生成配对二维码</button>
   </div>}
  </>}
   <p className="group-title">已配对的手机</p>
   <div className="profile-group me-group">{status.devices.length?status.devices.map(d=><div key={d.id} className="me-row phone-device"><span className={'me-ic'+(d.online?'':' off')} style={{background:d.online?'#3b82f6':'#8a92a3'}}>{d.online?<Wifi/>:<WifiOff/>}</span><span className="me-label">{d.name}<small>{via(d)} · {new Date(d.pairedAt).toLocaleDateString('zh-CN')} 配对</small></span><button type="button" className="icon-button" aria-label={'撤销 '+d.name} onClick={()=>setRevoke(d)}><Trash2 size={16}/></button></div>):<div className="me-row"><span className="me-label phone-empty">还没有配对的手机</span></div>}</div>
   <p className="group-title">连接方式</p>
   <div className="phone-card">
    {status.enabled&&status.lan&&<><b>局域网监听地址</b>
     {status.lan.bindings&&<p>正在监听 {status.lan.bindings.map(ip=>(ip.includes(':')?'['+ip+']':ip)+':'+status.lan!.port).join('、')}。手机可以尝试以下地址。</p>}
     {(status.lan.addresses??[status.lan.address]).length?<ul>{(status.lan.addresses??[status.lan.address]).map(ip=><li key={ip}><code>{ip.includes(':')?'['+ip+']':ip}:{status.lan!.port}</code></li>)}</ul>:<p>等待连接 Wi-Fi、热点或 USB 共享网络。</p>}</>}
    {status.relay?.url?<p>优先使用局域网直连，连不上时自动使用中转。中转{status.relay.connected?'已连接':'未连接'}。</p>
     :<p>未设置中转，不在同一网络时连不上。填入中转地址（wss://…）后可用流量连接。</p>}
    <details><summary>高级</summary><div className="phone-relay"><label htmlFor="phone-relay-url"><b>中转地址</b><small>留空并保存可恢复默认设置。</small></label><span className="hw-inline"><input id="phone-relay-url" aria-label="中转地址" placeholder="wss://…" value={relayUrl} disabled={busy==='relay'} onChange={e=>setRelay(e.target.value)}/><button type="button" disabled={!!busy} onClick={()=>void run('relay',async()=>{await extInvoke('phone.setRelay',{url:relayUrl.trim()});setStatus(await extInvoke<PhoneSettingsStatus>('phone.status'));setRelay(null);notify('中转地址已保存');})}>保存</button></span></div></details>
   </div>
  {revoke&&<ExtDialog title={'撤销「'+revoke.name+'」？'} onClose={()=>setRevoke(null)} footer={<><button type="button" onClick={()=>setRevoke(null)}>取消</button><button type="button" className="danger primary" onClick={()=>{const d=revoke;setRevoke(null);void run('revoke',async()=>{await extInvoke('phone.revoke',{deviceId:d.id});notify('已撤销');await load();});}}>撤销</button></>}><p className="ext-intro">撤销后这台手机不能再连这台电脑，要用的话需要重新配对。</p></ExtDialog>}
 </div>;
}

/** 配对时核对 6 位数字（接口约定 4.1）：两边显示的一致才点「一致」 */
export function PhonePairingDialog({notify}:{notify:(s:string)=>void}){
 const [requests,setRequests]=useState<{pairingId:string;sas:string}[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false),req=requests[0];
 useEffect(()=>extListen<PhonePairEvent>('phone',ev=>{
  if(ev.kind!=='pairing')return;
  if('state' in ev)setRequests(list=>list.filter(x=>x.pairingId!==ev.pairingId));
  else if(ev.pairingId&&/^\d{6}$/.test(ev.sas))setRequests(list=>[...list.filter(x=>x.pairingId!==ev.pairingId),{pairingId:ev.pairingId,sas:ev.sas}]);
 }),[]);
 if(!req)return null;
 async function answer(ok:boolean){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{
  const r=await extInvoke<{device?:PhoneDevice}>('phone.confirmPairing',{pairingId:req.pairingId,ok});
  window.dispatchEvent(new CustomEvent('startide-pairing-finished',{detail:req.pairingId}));
  notify(ok?(r?.device?`已配对「${r.device.name}」`:'已确认，等手机完成配对'):'已取消配对');
  setRequests(list=>list.filter(x=>x.pairingId!==req.pairingId));
 }catch(e){setError(extError(e));}finally{setBusy(false);lock.current=false;}}
 return <ExtDialog title="核对配对数字" icon={<ShieldCheck size={18}/>} footer={<><button type="button" disabled={busy} onClick={()=>void answer(false)}>拒绝</button><button type="button" className="primary" disabled={busy} onClick={()=>void answer(true)}>允许</button></>}>
  <p className="ext-intro">手机上也显示了一个 6 位数字。两边完全一样才说明连的是你自己的手机，点「允许」完成配对。</p>
  {error&&<p role="alert" className="hw-note warn">{error}</p>}
  <div className="phone-sas" aria-label="配对数字">{formatSas(req.sas)}</div>
 </ExtDialog>;
}
