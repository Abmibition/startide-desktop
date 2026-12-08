import {useEffect,useState} from 'react';
import {ArrowLeft,Check,Eye,EyeOff,Globe,KeyRound,LoaderCircle,Trash2} from 'lucide-react';
import {api,isDesktop} from './service';
import {BrandIcon} from './BrandIcon';
import {friendlyError} from './protocol';
import type {SearchConfig,SearchKind} from './types';

export const SEARCH_KINDS:{id:SearchKind;name:string;hint:string}[]=[
 {id:'bing',name:'必应（免 Key）',hint:'默认。直接用必应网页搜索，国内可用，不用申请任何 Key；会顺带读取前 3 个网页的正文。搜得太频繁偶尔会要求验证，换成下面带 Key 的服务更稳。'},
 {id:'bocha',name:'博查',hint:'国内可直连，中文结果好，带长摘要。open.bochaai.com 申请 Key'},
 {id:'tavily',name:'Tavily',hint:'为 AI 设计的搜索，每月有免费额度。tavily.com 申请 Key'},
 {id:'brave',name:'Brave',hint:'英文结果好，有免费档。api-dashboard.search.brave.com 申请 Key'},
 {id:'searxng',name:'SearXNG',hint:'自己部署的开源搜索，需要在设置里打开 json 格式；Key 可不填'},
];
export const searchName=(k?:string)=>SEARCH_KINDS.find(x=>x.id===(k||'bing'))?.name||'';

/** 模型自动联网（web_search / web_fetch 工具），默认开启 */
export const autoSearchOn=()=>localStorage.getItem('startide-auto-search')!=='off';
export function SearchPage({leaving,onClose,onChanged,notify}:{leaving:boolean;onClose:()=>void;onChanged:(c:SearchConfig|null)=>void;notify:(s:string)=>void}){
 const [loaded,setLoaded]=useState(false),[current,setCurrent]=useState<SearchConfig|null>(null);
 const [kind,setKind]=useState<SearchKind>('bing'),[apiKey,setApiKey]=useState(''),[baseUrl,setBaseUrl]=useState(''),[count,setCount]=useState(6),[show,setShow]=useState(false);
 const [auto,setAuto]=useState(autoSearchOn());
 const [busy,setBusy]=useState(false),[result,setResult]=useState<{ok:boolean;text:string}|null>(null);
 useEffect(()=>{void api.getSearch().then(({config})=>{setCurrent(config);if(config){setKind(config.kind);setBaseUrl(config.baseUrl);setCount(config.count);}}).catch(e=>notify(friendlyError(e))).finally(()=>setLoaded(true));},[]);
 const sameKind=current?.kind===kind;
 async function save(){if(busy)return;setBusy(true);setResult(null);
  try{const {config}=await api.saveSearch({kind,apiKey:apiKey.trim()||undefined,baseUrl,count});setCurrent(config);setApiKey('');onChanged(config);
   const {hits}=await api.webSearch({query:'今天的天气'});setResult({ok:true,text:`已保存，测试搜到 ${hits.length} 条结果${hits[0]?'：'+hits[0].title:''}`});}
  catch(e){setResult({ok:false,text:friendlyError(e)});}finally{setBusy(false);}}
 async function remove(){try{await api.deleteSearch();setCurrent(null);onChanged(null);notify('已改回必应（免 Key）');}catch(e){notify(friendlyError(e));}}
 return <section className={'profile-page provider-page'+(leaving?' leaving':'')} role="dialog" aria-modal="true" aria-label="联网搜索">
  <header className="profile-top"><button type="button" className="icon-button" aria-label="返回" onClick={onClose}><ArrowLeft size={22}/></button><h2>联网搜索</h2><span className="icon-button" aria-hidden="true"/></header>
  <div className="profile-scroll">{!loaded?<div className="empty-list"><LoaderCircle className="spin"/>读取中…</div>:<div className="provider-editor">
   <p className="provider-lead">{isDesktop?'模型会在需要时自己联网搜索；点输入框里的「联网」则每次强制先用你的问题搜一次。':'点输入框上方的「联网」打开后，每次先用你的问题搜一次，把结果连同问题一起发给模型。'}回答里会标出来源。默认用必应，不用填任何东西。</p>
   <p className="group-title">搜索服务</p>
   <div className="preset-grid two">{SEARCH_KINDS.map(k=><button key={k.id} type="button" className={kind===k.id?'on':''} onClick={()=>{setKind(k.id);setResult(null);}}><BrandIcon name={k.id} size={20}/>{k.name}{(current?.kind||'bing')===k.id&&<Check size={14}/>}</button>)}</div>
   <p className="sheet-note compact">{SEARCH_KINDS.find(k=>k.id===kind)?.hint}</p>
   {isDesktop&&<div className="caps-row"><span><b>允许模型自动联网</b><small>模型判断需要最新信息时自己搜索、打开网页阅读；只读，不需要确认。模型需支持工具调用</small></span><div className="caps-seg">{[['on','开'],['off','关']].map(([v,l])=><button key={v} type="button" className={(auto?'on':'off')===v?'on':''} onClick={()=>{localStorage.setItem('startide-auto-search',v);setAuto(v==='on');}}>{l}</button>)}</div></div>}
   {kind==='searxng'&&<label className="field"><span className="field-label">SearXNG 地址</span><span className="field-box"><Globe size={18}/><input value={baseUrl} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={e=>setBaseUrl(e.target.value)} placeholder="https://search.example.com"/></span></label>}
   {kind!=='bing'&&<label className="field"><span className="field-label">API Key{kind==='searxng'?'（可不填）':''}</span><span className="field-box"><KeyRound size={18}/><input value={apiKey} type={show?'text':'password'} autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" onChange={e=>setApiKey(e.target.value)} placeholder={sameKind&&current?.keyHint?`已保存 ${current.keyHint}，留空不修改`:'粘贴 API Key'}/><button type="button" className="icon-button" aria-label={show?'隐藏':'显示'} onClick={()=>setShow(v=>!v)}>{show?<EyeOff size={17}/>:<Eye size={17}/>}</button></span></label>}
   <div className="caps-row"><span><b>每次取几条结果</b><small>越多越全，也越耗 token</small></span><div className="caps-seg">{[4,6,8,10].map(n=><button key={n} type="button" className={count===n?'on':''} onClick={()=>setCount(n)}>{n}</button>)}</div></div>
   <button type="button" className="provider-save" onClick={()=>void save()} disabled={busy}>{busy?<LoaderCircle size={17} className="spin"/>:<Check size={17}/>}保存并测试</button>
   {result&&<p className={result.ok?'provider-ok':'provider-error'}>{result.text}</p>}
   {current&&current.kind!=='bing'&&<button type="button" className="provider-delete" onClick={()=>void remove()}><Trash2 size={16}/>删除 Key，改回必应</button>}
   <p className="sheet-note">带 Key 的服务：Key 用手机系统密钥加密后只存在本机，每次联网搜索消耗一次额度。</p>
  </div>}</div>
 </section>;
}
