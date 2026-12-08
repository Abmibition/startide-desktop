import {useEffect,useMemo,useState} from 'react';
import {ArrowLeft,ChevronRight,ExternalLink,LoaderCircle,Search} from 'lucide-react';
import {isAndroid} from './service';
import {openExternal} from './desktop';
import {readBundledText} from './files';
import {useBack} from './back';
import {reflow} from './licenseText';

interface Entry {name:string;version?:string;license:string;url:string;group:'native'|'web';notice?:string;text?:string}
interface Data {generated:string;app:{name:string;license:string;text:string};entries:Entry[];texts:Record<string,string>}

function open(url:string){if(!/^https?:\/\//.test(url))return;void import('@capacitor/browser').then(async({Browser})=>{if(isAndroid)await Browser.open({url});else await openExternal(url);});}

/** 「开源许可」：StarTide 使用的第三方开源组件。数据由 scripts/gen-licenses.mjs 在构建时生成 */
export function LicensesPage({leaving,onClose}:{leaving:boolean;onClose:()=>void}){
 const [data,setData]=useState<Data|null>(null),[err,setErr]=useState(''),[q,setQ]=useState(''),[pick,setPick]=useState<Entry|'app'|null>(null);
 useEffect(()=>{readBundledText('licenses.json').then(text=>JSON.parse(text)).then(setData).catch(()=>setErr('许可信息读取失败'));},[]);
 const list=useMemo(()=>data?data.entries.filter(e=>!q||(e.name+' '+e.license).toLowerCase().includes(q.toLowerCase())):[],[data,q]);
 const native=list.filter(e=>e.group==='native'),web=list.filter(e=>e.group==='web');
 const row=(e:Entry)=><button key={e.name+e.version} type="button" className="profile-row lic-row" onClick={()=>setPick(e)}><span className="row-text"><b>{e.name}{e.version&&<small className="lic-ver"> {e.version}</small>}</b><small>{e.license}</small></span><ChevronRight size={17} className="row-chevron"/></button>;
 const back=()=>{if(pick)setPick(null);else onClose();};
 useBack(true,back);
 const title=pick==='app'?'StarTide':pick?pick.name:'开源许可';
 return <section className={'profile-page provider-page'+(leaving?' leaving':'')} role="dialog" aria-modal="true" aria-label="开源许可">
  <header className="profile-top"><button type="button" className="icon-button" aria-label="返回" onClick={back}><ArrowLeft size={22}/></button><h2 className="lic-title">{title}</h2><span className="icon-button" aria-hidden="true"/></header>
  <div className="profile-scroll">
   {err?<div className="empty-list">{err}</div>:!data?<div className="empty-list"><LoaderCircle className="spin"/>读取中…</div>
   :pick?<div className="lic-detail">
     {pick==='app'?null:<>
      <p className="lic-meta"><span>{pick.license}</span>{pick.version&&<span>版本 {pick.version}</span>}</p>
      {pick.notice&&<p className="provider-lead">{pick.notice}</p>}
      {/^https?:\/\//.test(pick.url)&&<button type="button" className="lic-link" onClick={()=>open(pick.url)}><ExternalLink size={14}/>{pick.url.replace(/^https?:\/\//,'')}</button>}
     </>}
     <pre className="lic-text">{reflow(pick==='app'?data.texts[data.app.text]:pick.text?data.texts[pick.text]:'（该组件未附带许可文本，请见项目主页）')}</pre>
    </div>
   :<>
    <p className="provider-lead">StarTide 使用了下面这些开源组件，感谢它们的作者。点开可以看到完整的许可证文本。</p>
    <div className="profile-group"><button type="button" className="profile-row lic-row" onClick={()=>setPick('app')}><span className="row-text"><b>StarTide</b><small>{data.app.license} · 本 App</small></span><ChevronRight size={17} className="row-chevron"/></button></div>
    <div className="search-input lic-search"><Search size={18}/><input aria-label="搜索组件" placeholder={`搜索 ${data.entries.length} 个组件`} value={q} onChange={e=>setQ(e.target.value)}/></div>
    {native.length>0&&<><p className="group-title">原生库与模型 · {native.length}</p><div className="profile-group">{native.map(row)}</div></>}
    {web.length>0&&<><p className="group-title">界面与网页组件 · {web.length}</p><div className="profile-group">{web.map(row)}</div></>}
    {!list.length&&<div className="empty-list">没有找到</div>}
    <p className="sheet-note">清单生成于 {data.generated}。</p>
   </>}
  </div>
 </section>;
}
