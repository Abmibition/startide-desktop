import {DebugSelect} from './DebugSelect';
import {useEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {ArrowLeft,ChevronRight,ChevronDown,Check,Pencil,Camera,X,SunMoon,ALargeSmall,Vibrate,BellRing,Plug,Globe,Archive,Download,FileUp,Eraser,ShieldCheck,Info,Smartphone,Send,ArchiveRestore,Trash2,LoaderCircle,MessageCircle} from 'lucide-react';
import type {Chat,Provider} from './types';
import type {UpdateInfo} from './service';
import {useBack} from './back';
import {buzz,hapticsOn,setHaptics} from './haptics';
import {Logo} from './Logo';
import {LicensesPage} from './Licenses';
import {Switch,fmtMB} from './DataSheets';
import {isDesktop} from './service';
import type {CompactPrefs} from './compact';
import {readBundledText} from './files';
import {DesktopBehaviorRow,DesktopFullscreenRow} from './DesktopBehavior';
import {PhoneSettings} from './PhoneSettings';
import {DesktopModelControl} from './DesktopModelControl';
export interface Me {name:string; avatar?:string; bio?:string}
export function loadMe():Me{try{const m=JSON.parse(localStorage.getItem('startide-me')||'{}');return {name:String(m.name||'').slice(0,20),avatar:typeof m.avatar==='string'&&m.avatar.startsWith('data:image/')?m.avatar:undefined,bio:String(m.bio||'').slice(0,40)};}catch{return {name:''};}}
export function saveMe(m:Me){localStorage.setItem('startide-me',JSON.stringify(m));}
export function Avatar({me,className}:{me:Me;className:string}){return <span className={className+(me.avatar?' has-img':'')}>{me.avatar?<img src={me.avatar} alt=""/>:Array.from(me.name.trim()||'S')[0]}</span>;}
/** 相册图片居中裁成正方形，缩到 192px 存进本机 */
async function squareAvatar(file:File):Promise<string>{const url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();const side=Math.min(img.naturalWidth,img.naturalHeight);const c=document.createElement('canvas');c.width=c.height=192;c.getContext('2d')!.drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,192,192);return c.toDataURL('image/jpeg',.88);}finally{URL.revokeObjectURL(url);}}
function MeEditor({me,onSave,onClose}:{me:Me;onSave:(m:Me)=>void;onClose:()=>void}){
 const [draft,setDraft]=useState<Me>(me);const file=useRef<HTMLInputElement>(null);const [err,setErr]=useState('');
 return <div className="confirm-backdrop" onClick={onClose}><div className="confirm-box me-editor" onClick={e=>e.stopPropagation()}>
  <button type="button" className="icon-button me-close" aria-label="关闭" onClick={onClose}><X size={18}/></button>
  <h3>编辑资料</h3>
  <div className="me-avatar-pick"><Avatar me={draft} className="hero-avatar big"/><div><button type="button" onClick={()=>file.current?.click()}><Camera size={15}/>从相册选择</button>{draft.avatar&&<button type="button" onClick={()=>setDraft(d=>({...d,avatar:undefined}))}>用名字首字</button>}</div></div>
  {err&&<p className="provider-error">{err}</p>}
  <input ref={file} type="file" accept="image/*" hidden onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;try{const a=await squareAvatar(f);setDraft(d=>({...d,avatar:a}));setErr('');}catch{setErr('这张图片读不出来，换一张试试');}}}/>
  <label className="field"><span className="field-label">昵称</span><span className="field-box"><input value={draft.name} maxLength={20} onChange={e=>setDraft(d=>({...d,name:e.target.value}))} placeholder="StarTide"/></span></label>
  <label className="field"><span className="field-label">签名</span><span className="field-box"><input value={draft.bio||''} maxLength={40} onChange={e=>setDraft(d=>({...d,bio:e.target.value}))} placeholder="一句话介绍自己（可不填）"/></span></label>
  <div><button onClick={onClose}>取消</button><button className="primary" onClick={()=>onSave({name:draft.name.trim(),avatar:draft.avatar,bio:draft.bio?.trim()})}>保存</button></div>
 </div></div>;
}

const ICON:Record<string,[ReactNode,string]>={
 phone:[<Smartphone/>,'var(--accent)'],theme:[<SunMoon/>,'#7c5cff'],font:[<ALargeSmall/>,'#6b7385'],haptics:[<Vibrate/>,'#14b8a6'],notify:[<BellRing/>,'#f97316'],
 providers:[<Plug/>,'#22a55b'],search:[<Globe/>,'#3b82f6'],archived:[<Archive/>,'#10b981'],export:[<Download/>,'#0ea5e9'],import:[<FileUp/>,'#8b5cf6'],
 cache:[<Eraser/>,'#eab308'],privacy:[<ShieldCheck/>,'#3b82f6'],about:[<Info/>,'#5a7cf2'],plugins:[<Plug/>,'#8b5cf6'],compact:[<Archive/>,'#f97316']};
function Icon({k}:{k:string}){const [ic,bg]=ICON[k];return <span className="me-ic" style={{background:bg}}>{ic}</span>;}
/** 统一的设置行：图标 · 名称 · 右侧当前值 + › 或开关；不再放说明小字 */
function Row({k,label,value,onClick,trailing,warn,dot,menu}:{k:string;label:string;value?:ReactNode;onClick?:()=>void;trailing?:ReactNode;warn?:boolean;dot?:boolean;menu?:boolean}){
 const inner=<><Icon k={k}/><span className="me-label">{label}</span>{trailing??<span className={'me-value'+(warn?' warn':'')}>{dot&&<i className="red-dot"/>}{value}{onClick&&!menu&&<ChevronRight size={17}/>}</span>}</>;
 return onClick?<button type="button" className="me-row" onClick={onClick}>{inner}</button>:<div className="me-row">{inner}</div>;
}
export function Page({title,onBack,children,className=''}:{title:string;onBack:()=>void;children:ReactNode;className?:string}){
 useBack(true,onBack);
 return <section className={'profile-page sub-page '+className} role="dialog" aria-modal="true" aria-label={title}><header className="profile-top"><button type="button" className="icon-button" aria-label="返回" onClick={onBack}><ArrowLeft size={22}/></button><h2>{title}</h2><span className="icon-button" aria-hidden="true"/></header><div className="profile-scroll">{children}</div></section>;
}
export const THEMES=[['light','浅色'],['dark','深色'],['system','跟随系统']] as const;
export const FONTS=[['xs','特小',14],['s','小',16],['m','标准',18],['l','大',20],['xl','特大',22],['xxl','超大',24]] as const;
export function preferredFont(stored:string|null,_desktop=isDesktop){
 return FONTS.find(([key])=>key===stored)?.[0]??'m';
}
export function loadFont(desktop=isDesktop){
 const legacy=localStorage.getItem('startide-font');
 if(!desktop)return preferredFont(legacy);
 // 1204 只有手选紧凑档（或在字号页返回）会写入 default，自动迁移只在读取时生效。
 const explicit=localStorage.getItem('startide-desktop-font');
 return explicit==='default'?'xs':preferredFont(explicit??legacy);
}
export function saveFont(size:string,desktop=isDesktop){
 localStorage.setItem(desktop?'startide-desktop-font':'startide-font',size);
}
export const fontName=(f:string)=>isDesktop&&f==='xs'?'紧凑':FONTS.find(x=>x[0]===f)?.[1]||'标准';
const greetNow=()=>{const h=new Date().getHours();return h<6?'夜深了':h<11?'早上好':h<14?'中午好':h<18?'下午好':'晚上好';};

type Sub=null|'phone'|'font'|'archived'|'privacy'|'about'|'agreement'|'policy'|'licenses'|'compact';
export interface ProfileProps{
 compactPrefs:CompactPrefs;onCompactPrefs:(value:CompactPrefs)=>void;contextUsage:{tokens:number;limit:number};onCompact:()=>void;canCompact:boolean;onPlugins?:()=>void;
 me:Me;setMe:(m:Me)=>void;chats:Chat[];providers:Provider[];model:string;providerOk:boolean;searchLabel:string;
 notifyOn:boolean;onNotify:(on:boolean)=>void;theme:string;setTheme:(t:string)=>void;fontSize:string;setFontSize:(f:string)=>void;
 onProviders:()=>void;onSearch:()=>void;onSwitchModel:()=>void;providerId?:string;onSelectModel?:(provider:string,model:string)=>void;onOpenChat:(c:Chat)=>void;onUnarchive:(c:Chat)=>void;onDeleteChat:(c:Chat)=>void;
 cache:{web:number;temp:number}|null;onRefreshCache:()=>void;onCache:()=>void;onExport:()=>void;onImport:()=>void;
 update:{latest:UpdateInfo|null;checking:boolean;check:()=>void;open:()=>void};
 onClose:()=>void;leaving:boolean;demo:boolean;notify:(s:string)=>void;start?:Sub;editInitially?:boolean;onSection?:(section:'phone'|'settings'|'account')=>void;
}
export function Profile(p:ProfileProps){
 const [editMe,setEditMe]=useState(!!p.editInitially),[stack,setStack]=useState<Exclude<Sub,null>[]>(p.start?[p.start]:[]),[themeMenu,setThemeMenu]=useState(false),[hap,setHap]=useState(hapticsOn);
 useBack(true,p.onClose);
 useEffect(()=>{p.onSection?.(editMe?'account':stack.at(-1)==='phone'?'phone':'settings');},[editMe,stack,p.onSection]);
 const push=(x:Exclude<Sub,null>)=>setStack(st=>[...st,x]);
 const pop=()=>setStack(st=>st.slice(0,-1));
 const shown=(x:Exclude<Sub,null>)=>stack.includes(x);
 useBack(themeMenu,()=>setThemeMenu(false));
 useEffect(()=>{p.onRefreshCache();},[]);
 const all=p.chats.length,msgs=p.chats.reduce((n,c)=>n+c.messages.length,0),archived=p.chats.filter(c=>c.archived);
 const cacheTotal=p.cache?p.cache.web+p.cache.temp:-1;
 const upd=p.update.latest?.available;
 return <section className={'profile-page me-page'+(p.leaving?' leaving':'')} role="dialog" aria-modal="true" aria-label="我的">
  <header className="profile-top"><button type="button" className="icon-button" aria-label="返回" onClick={p.onClose}><ArrowLeft size={22}/></button><h2>我的</h2><span className="icon-button" aria-hidden="true"/></header>
  <div className="profile-scroll">
   <button type="button" className="me-head" onClick={()=>setEditMe(true)} aria-label="编辑资料"><Avatar me={p.me} className="me-avatar-big"/><span><b>{p.me.name||'StarTide'}<Pencil size={14}/></b><small>{[p.me.bio,greetNow()].filter(Boolean).join(' · ')}</small></span></button>
   <div className="me-overview">
    <div className="me-stats"><div><b>{all}</b><small>本机对话</small></div><div><b>{msgs}</b><small>消息</small></div><button type="button" onClick={p.onProviders}><b>{p.providers.length}</b><small>API 接入 ›</small></button></div>
    {isDesktop&&p.onSelectModel?<div className="me-model desktop"><i className={'dot'+(p.providerOk?' ok':'')}/><span>当前模型</span><DesktopModelControl providers={p.providers} providerId={p.providerId||''} model={p.model} disabled={false} placement="below" onSelect={p.onSelectModel} onManage={p.onProviders}/></div>:<button type="button" className="me-model" onClick={p.onSwitchModel}><i className={'dot'+(p.providerOk?' ok':'')}/><span>当前模型</span><code>{p.model||'未选择'}</code><em>切换 ›</em></button>}
   </div>
   <p className="group-title">偏好</p>
   <div className="profile-group me-group">
    <div className="theme-anchor"><Row k="theme" label="外观" menu value={<>{THEMES.find(t=>t[0]===p.theme)?.[1]}<ChevronDown size={15}/></>} onClick={()=>setThemeMenu(v=>!v)}/>
     {themeMenu&&<><div className="menu-scrim" onClick={()=>setThemeMenu(false)}/><div className="theme-menu" role="menu">{THEMES.map(([v,l])=><button key={v} role="menuitemradio" aria-checked={p.theme===v} onClick={()=>{p.setTheme(v);setThemeMenu(false);}}>{l}{p.theme===v&&<Check size={16}/>}</button>)}</div></>}</div>
    <Row k="font" label="字体大小" value={fontName(p.fontSize)} onClick={()=>push('font')}/>
    {isDesktop&&<DesktopBehaviorRow/>}
    {isDesktop&&<DesktopFullscreenRow/>}
    {!isDesktop&&<Row k="haptics" label="震动反馈" trailing={<Switch on={hap} label="震动反馈" onChange={b=>{setHap(b);setHaptics(b);}}/>}/>}
    <Row k="notify" label="完成通知" trailing={<Switch on={p.notifyOn} label="完成通知" onChange={p.onNotify}/>}/>
   </div>
   <p className="group-title">接入</p>
   <div className="profile-group me-group">
    <Row k="providers" label="API 接入" value={p.providers.length?`${p.providers.length} 个`:'未添加'} warn={!p.providers.length} onClick={p.onProviders}/>
    {isDesktop&&<Row k="phone" label="手机" onClick={()=>push('phone')}/>}
    <Row k="search" label="联网搜索" value={p.searchLabel} onClick={p.onSearch}/>
    {p.onPlugins&&<Row k="plugins" label="插件市场" value="MCP 工具" onClick={p.onPlugins}/>}
   </div>
   <p className="group-title">对话与数据</p>
   <div className="profile-group me-group">
    <Row k="compact" label="上下文压缩" value={p.compactPrefs.automatic?'自动':'手动'} onClick={()=>push('compact')}/>
    <Row k="archived" label="已归档对话" value={archived.length||'无'} onClick={()=>push('archived')}/>
    <Row k="export" label="导出全部对话" value={all?`${all} 个`:'无'} onClick={()=>{if(!all){p.notify('还没有对话');return;}p.onExport();}}/>
    <Row k="import" label="导入历史对话" onClick={p.onImport}/>
    <Row k="cache" label="清理缓存" value={cacheTotal<0?'计算中…':cacheTotal<0.1*1048576?'无需清理':fmtMB(cacheTotal)} onClick={()=>{if(cacheTotal<0)return;if(cacheTotal<0.1*1048576){p.notify('缓存很少，无需清理');return;}p.onCache();}}/>
    <Row k="privacy" label="隐私与数据" onClick={()=>push('privacy')}/>
   </div>
   <div className="profile-group me-group me-about"><Row k="about" label="关于 StarTide" value={upd?'有新版本':''} dot={upd} onClick={()=>push('about')}/></div>
   <div className="me-foot"><p>StarTide {__APP_VERSION__}{p.demo?' · 界面演示':''}</p><p><button type="button" onClick={()=>push('agreement')}>《用户协议》</button><button type="button" onClick={()=>push('policy')}>《隐私政策》</button></p></div>
  </div>
  {editMe&&<MeEditor me={p.me} onClose={()=>setEditMe(false)} onSave={m=>{p.setMe(m);setEditMe(false);}}/>}
  {stack.map((x,i)=><div key={x+i} className="sub-stack" style={{zIndex:33+i}}>
   {x==='phone'&&<Page title="手机" onBack={pop}><PhoneSettings notify={p.notify}/></Page>}
   {x==='font'&&<FontPage value={p.fontSize} onChange={p.setFontSize} onBack={pop}/>}
   {x==='compact'&&<Page title="上下文压缩" onBack={pop} className="compact-settings"><div className="profile-group me-group"><Row k="compact" label="自动压缩" trailing={<Switch on={p.compactPrefs.automatic} label="自动压缩" onChange={automatic=>p.onCompactPrefs({...p.compactPrefs,automatic})}/>}/></div><p className="sheet-note">上下文用到所选比例时，先精简较早的工具结果（不调用模型），还不够再把较早内容整理为摘要，最近约 16% 上下文保留原文；日常短对话不会触发。桌面长任务也会在工具步骤结束后检查。完整聊天记录继续保存在本机，摘要可在对话中查看和撤销。压缩会调用当前模型并消耗服务商额度。</p><div className="compact-options"><div className="field"><label className="field-label" htmlFor="compact-threshold">上下文用到多少时自动压缩</label><DebugSelect id="compact-threshold" label="自动压缩触发阈值" value={String(p.compactPrefs.threshold)} onChange={v=>p.onCompactPrefs({...p.compactPrefs,threshold:Number(v)})} options={[50,60,70,80,85,90,95].map(v=>({id:String(v),title:'用到 '+v+'%'+(v===80?'（推荐）':v<=60?'（较早压缩）':v>=90?'（接近用满）':'')}))}/></div><div className="field"><label className="field-label" htmlFor="compact-keep">至少保留最近消息原文</label><DebugSelect id="compact-keep" label="至少保留最近消息原文" value={String(p.compactPrefs.keep)} onChange={v=>p.onCompactPrefs({...p.compactPrefs,keep:Number(v)})} options={[2,4,6,8].map(v=>({id:String(v),title:v+' 条'}))}/></div><p className="compact-trigger-help">百分比越大，越接近用满才压缩。建议选 80%；完整聊天记录保留，不会每次回复都压缩。</p><p>当前对话约 {p.contextUsage.tokens.toLocaleString()} token · 模型窗口 {p.contextUsage.limit.toLocaleString()} token</p><p className="sheet-note compact">token 为估算值，模型实际计费以服务商为准。为回答预留的额度会先从窗口中扣除。</p><button type="button" className="provider-save" disabled={!p.canCompact} onClick={p.onCompact}><Archive size={17}/>立即压缩当前对话</button><p className="sheet-note compact">也可在聊天框输入 /compact，或点附件菜单中的「压缩上下文」。</p></div></Page>}
   {x==='archived'&&<ArchivedPage chats={archived} onBack={pop} onOpen={p.onOpenChat} onUnarchive={p.onUnarchive} onDelete={p.onDeleteChat}/>}
   {x==='privacy'&&<Page title="隐私与数据" onBack={pop}><div className="profile-group me-group privacy-lines"><div className="me-row"><span className="me-ic" style={{background:'#22a55b'}}><Smartphone/></span><span className="me-label">聊天记录和 Key 保存在本机</span></div><div className="me-row"><span className="me-ic" style={{background:'#3b82f6'}}><Send/></span><span className="me-label">消息只发给你添加的服务商，不经过我们</span></div></div><div className="profile-group me-group"><button type="button" className="me-row" onClick={()=>push('policy')}><span className="me-label">查看完整隐私政策</span><span className="me-value"><ChevronRight size={17}/></span></button></div></Page>}
   {x==='about'&&<AboutPage update={p.update} onBack={pop} open={y=>{if(y)push(y);}}/>}
   {(x==='agreement'||x==='policy')&&<LegalPage kind={x==='agreement'?'agreement':'privacy'} onBack={pop}/>}
   {x==='licenses'&&<LicensesPage leaving={false} onClose={pop}/>}
  </div>)}
 </section>;
}

function AboutPage({update,onBack,open}:{update:ProfileProps['update'];onBack:()=>void;open:(s:Sub)=>void}){
 const [n,setN]=useState<number|null>(null);
 useEffect(()=>{readBundledText('licenses.json').then(text=>JSON.parse(text)).then(d=>setN(d.entries.length)).catch(()=>{});},[]);
 const l=update.latest;
 return <Page title="关于 StarTide" onBack={onBack} className="about-page">
  <div className="about-head"><Logo/><b>StarTide</b><small>版本 {__APP_VERSION__}{l?`（${l.currentCode}）`:''}</small></div>
  <div className="profile-group me-group">
   <button type="button" className="me-row" onClick={()=>{if(update.checking)return;if(l?.available)update.open();else update.check();}}><span className="me-label">检查更新</span><span className="me-value">{update.checking?<LoaderCircle size={16} className="spin"/>:l?.available?<><i className="red-dot"/>新版本 {l.latestName}<ChevronRight size={17}/></>:l?'已是最新':<ChevronRight size={17}/>}</span></button>
   <button type="button" className="me-row" onClick={()=>open('agreement')}><span className="me-label">用户协议</span><span className="me-value"><ChevronRight size={17}/></span></button>
   <button type="button" className="me-row" onClick={()=>open('policy')}><span className="me-label">隐私政策</span><span className="me-value"><ChevronRight size={17}/></span></button>
   <button type="button" className="me-row" onClick={()=>open('licenses')}><span className="me-label">开源许可</span><span className="me-value">{n!==null?`${n} 个组件`:''}<ChevronRight size={17}/></span></button>
  </div>
  <div className="about-foot"><p>联系我们：admin@awenapi.cn</p><p>© 2026 StarTide</p></div>
 </Page>;
}

export function LegalPage({kind,onBack}:{kind:'privacy'|'agreement';onBack:()=>void}){
 const [text,setText]=useState<string|null>(null);
 useEffect(()=>{readBundledText(`legal/${kind}.md`).then(setText).catch(()=>setText('读取失败'));},[kind]);
 return <Page title={kind==='privacy'?'隐私政策':'用户协议'} onBack={onBack} className="legal-page">{text===null?<div className="empty-list"><LoaderCircle className="spin"/></div>:<div className="markdown legal-body"><Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown></div>}</Page>;
}

function ArchivedPage({chats,onBack,onOpen,onUnarchive,onDelete}:{chats:Chat[];onBack:()=>void;onOpen:(c:Chat)=>void;onUnarchive:(c:Chat)=>void;onDelete:(c:Chat)=>void}){
 const list=[...chats].sort((a,b)=>b.updatedAt-a.updatedAt);
 return <Page title="已归档对话" onBack={onBack}>
  {!list.length?<div className="empty-list"><Archive size={26}/><b>没有已归档的对话</b><span>在对话记录里点「⋯ → 归档」，对话会收到这里</span></div>
  :<div className="profile-group me-group">{list.map(c=><div key={c.id} className="me-row arch-row"><button type="button" className="arch-main" onClick={()=>onOpen(c)}><MessageCircle size={17}/><span><b>{c.title}</b><small>{new Date(c.updatedAt).toLocaleDateString('zh-CN')} · {c.messages.length} 条消息</small></span></button><button type="button" className="icon-button" aria-label={'取消归档 '+c.title} onClick={()=>onUnarchive(c)}><ArchiveRestore size={18}/></button><button type="button" className="icon-button danger" aria-label={'删除 '+c.title} onClick={()=>onDelete(c)}><Trash2 size={17}/></button></div>)}</div>}
 </Page>;
}

/** 字体大小：上面是对话预览（复用对话页的气泡样式），下面是 6 档滑条，拖动时预览即时变化、松手保存 */
function FontPage({value,onChange,onBack}:{value:string;onChange:(f:string)=>void;onBack:()=>void}){
 const defaultSize=preferredFont(null);
 const idx0=FONTS.findIndex(f=>f[0]===preferredFont(value));const [idx,setIdx]=useState(idx0);const track=useRef<HTMLDivElement>(null);const drag=useRef(false);const last=useRef(idx0);
 useEffect(()=>{document.documentElement.dataset.font=FONTS[idx][0];if(idx!==last.current){last.current=idx;buzz('tick');}},[idx]);
 const commit=(i:number)=>{onChange(FONTS[i][0]);};
 const at=(x:number)=>{const r=track.current!.getBoundingClientRect();return Math.round(Math.min(1,Math.max(0,(x-r.left)/r.width))*(FONTS.length-1));};
 const pct=idx/(FONTS.length-1)*100;
 return <Page title="字体大小" onBack={()=>{if(!isDesktop)commit(idx);onBack();}} className="font-page">
  <div className="font-preview-area messages">
   <article className="message user"><div className="message-content">预览字体大小</div></article>
   <article className="message assistant"><div className="message-content markdown"><p>拖动或点击下方的滑条，可以调整对话里的字号。<strong>加粗</strong>、<code>代码</code>和公式会一起变大变小。</p></div></article>
  </div>
  {isDesktop&&<><p className="font-settings-hint">同时调整消息、输入框、侧栏和界面文字，修改后立即保存。</p><textarea className="font-settings-input" readOnly aria-label="字号输入预览" value="这里是输入框文字的大小预览"/></>}
  <div className="font-card">
   <div className="font-card-top"><b>{fontName(FONTS[idx][0])}{isDesktop&&' · 正文 '+FONTS[idx][2]+' px'}{isDesktop&&FONTS[idx][0]===defaultSize&&'（默认）'}</b><button type="button" disabled={FONTS[idx][0]===defaultSize} onClick={()=>{const i=FONTS.findIndex(f=>f[0]===defaultSize);setIdx(i);commit(i);}}>恢复默认</button></div>
   <div className="font-slider"><span className="a-sm">小</span>
    {isDesktop?<input className="desktop-font-range" type="range" aria-label="字体大小" min={0} max={FONTS.length-1} step={1} value={idx} aria-valuetext={fontName(FONTS[idx][0])+'，正文 '+FONTS[idx][2]+' 像素'} onChange={event=>{const next=Number(event.target.value);setIdx(next);commit(next);}}/>:<div className="font-track" ref={track} onPointerDown={e=>{drag.current=true;(e.target as HTMLElement).setPointerCapture?.(e.pointerId);setIdx(at(e.clientX));}} onPointerMove={e=>{if(drag.current)setIdx(at(e.clientX));}} onPointerUp={e=>{drag.current=false;const i=at(e.clientX);setIdx(i);commit(i);}} onPointerCancel={()=>{drag.current=false;commit(idx);}}>
     <i className="font-fill" style={{width:pct+'%'}}/>{FONTS.map((f,i)=><i key={f[0]} className={'font-dot'+(i<=idx?' on':'')} style={{left:i/(FONTS.length-1)*100+'%'}}/>)}<i className="font-knob" style={{left:pct+'%'}}/>
    </div>}<span className="a-lg">大</span></div>
   <div className="font-names">{FONTS.map((f,i)=><button key={f[0]} type="button" aria-pressed={i===idx} className={i===idx?'on':''} onClick={()=>{setIdx(i);commit(i);}} title={isDesktop?fontName(f[0])+' · 正文 '+f[2]+' px':undefined}>{fontName(f[0])}{isDesktop&&<small>{f[2]} px{f[0]===defaultSize?' · 默认':''}</small>}</button>)}</div>
  </div>
 </Page>;
}
