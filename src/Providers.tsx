import {useMemo,useState} from 'react';
import {isDesktop} from './service';
import {NativeEngineControl,defaultEngine} from './NativeEngineControl';
import {ArrowLeft,Check,ChevronRight,Eye,EyeOff,Globe,KeyRound,LoaderCircle,Plus,RefreshCw,Search,SlidersHorizontal,Tag,Trash2} from 'lucide-react';
import {api} from './service';
import {BrandIcon,brandOf} from './BrandIcon';
import {friendlyError} from './protocol';
import {isChatModel,guessCaps,EFFORTS,CONTEXTS,ctxLabel} from './models';
import type {ModelCaps,Provider,ProviderKind} from './types';

/** 常用服务商：点一下填好名称、协议和接口地址，只差 API Key */
export const PRESETS:{name:string;kind:ProviderKind;baseUrl:string;hint?:string}[]=[
 {name:'OpenAI',kind:'openai',baseUrl:'https://api.openai.com/v1'},
 {name:'Claude',kind:'anthropic',baseUrl:'https://api.anthropic.com/v1'},
 {name:'Gemini',kind:'openai',baseUrl:'https://generativelanguage.googleapis.com/v1beta/openai',hint:'Google 官方的 OpenAI 兼容接口'},
 {name:'DeepSeek',kind:'openai',baseUrl:'https://api.deepseek.com/v1'},
 {name:'通义千问',kind:'openai',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1'},
 {name:'Kimi',kind:'openai',baseUrl:'https://api.moonshot.cn/v1'},
 {name:'智谱 GLM',kind:'openai',baseUrl:'https://open.bigmodel.cn/api/paas/v4'},
 {name:'硅基流动',kind:'openai',baseUrl:'https://api.siliconflow.cn/v1'},
 {name:'火山方舟',kind:'openai',baseUrl:'https://ark.cn-beijing.volces.com/api/v3',hint:'模型名填推理接入点 ID 或模型 ID'},
 {name:'OpenRouter',kind:'openai',baseUrl:'https://openrouter.ai/api/v1'},
 {name:'xAI Grok',kind:'openai',baseUrl:'https://api.x.ai/v1'},
];
export const KIND_LABEL:Record<ProviderKind,string>={openai:'OpenAI 兼容',anthropic:'Claude 协议',responses:'Responses'};
const host=(u:string)=>{try{return new URL(u).host;}catch{return u;}};

export function ProviderPage({providers,start,leaving,onClose,onChanged,notify}:{providers:Provider[];start?:string;leaving:boolean;onClose:()=>void;onChanged:(saved?:Provider)=>Promise<void>|void;notify:(s:string)=>void}){
 // start: undefined=列表；'new'=直接新建；其它=直接编辑该接入。直接进编辑的，保存/返回后关闭整页
 const [edit,setEdit]=useState<string|null>(start??null);
 const direct=start!==undefined;
 const back=()=>{if(direct||edit===null)onClose();else setEdit(null);};
 const target=edit&&edit!=='new'?providers.find(p=>p.id===edit):undefined;
 return <section className={'profile-page provider-page'+(leaving?' leaving':'')} role="dialog" aria-modal="true" aria-label="API 接入">
  <header className="profile-top"><button type="button" className="icon-button" aria-label="返回" onClick={back}><ArrowLeft size={22}/></button><h2>{edit===null?'API 接入':target?'编辑接入':'添加接入'}</h2><span className="icon-button" aria-hidden="true"/></header>
  <div className="profile-scroll">
   {edit===null?<>
    <p className="provider-lead">填上服务商的接口地址和 API Key 就能用。可以添加多个，在输入框上方的模型按钮里随时切换。</p>
    {providers.length>0&&<div className="profile-group">{providers.map(p=><button key={p.id} type="button" className="profile-row" onClick={()=>setEdit(p.id)}><span className="row-icon provider-logo"><BrandIcon name={brandOf(p.name,p.baseUrl)} size={22}/></span><span className="row-text"><b>{p.name}<em className="kind-tag">{KIND_LABEL[p.kind]}</em></b><small>{host(p.baseUrl)} · {p.models.filter(isChatModel).length} 个聊天模型</small></span><ChevronRight size={17} className="row-chevron"/></button>)}</div>}
    <button type="button" className="provider-add" onClick={()=>setEdit('new')}><Plus size={18}/>添加接入</button>
    <p className="sheet-note">API Key 使用系统加密保存在本机，界面上只显示首尾几位。消息会直接发给你填的服务商，费用也由服务商结算。</p>
   </>:edit!=='new'&&!target?<div className="empty-list"><LoaderCircle className="spin"/>读取中…</div>:<ProviderEditor key={edit} initial={target} notify={notify} onSaved={async p=>{await onChanged(p);notify(target?'已保存':'已添加「'+p.name+'」');if(direct)onClose();else setEdit(null);}} onDeleted={async()=>{await onChanged();notify('已删除');if(direct)onClose();else setEdit(null);}}/>}
  </div>
 </section>;
}

function ProviderEditor({initial,onSaved,onDeleted,notify}:{initial?:Provider;onSaved:(p:Provider)=>Promise<void>;onDeleted:()=>Promise<void>;notify:(s:string)=>void}){
 const [name,setName]=useState(initial?.name||''),[kind,setKind]=useState<ProviderKind>(initial?.kind||'openai'),[baseUrl,setBaseUrl]=useState(initial?.baseUrl||''),[apiKey,setApiKey]=useState(''),[showKey,setShowKey]=useState(false);
 const [selected,setSelected]=useState<string[]>(initial?.models||[]),[fetched,setFetched]=useState<string[]|null>(null),[probing,setProbing]=useState(false),[probeError,setProbeError]=useState('');
 const [manual,setManual]=useState(''),[filter,setFilter]=useState(''),[saving,setSaving]=useState(false),[confirmDelete,setConfirmDelete]=useState(false);
 const [preset,setPreset]=useState('');
 const [engine,setEngine]=useState<'api'|'claude-code'|''>(initial?.engine||'');
 const [cacheTtl,setCacheTtl]=useState<'5m'|'1h'>(initial?.cacheTtl==='1h'?'1h':'5m');
 const [settings,setSettings]=useState<Record<string,ModelCaps>>(initial?.modelSettings||{}),[tuning,setTuning]=useState('');
 const all=useMemo(()=>{const s=new Set([...(fetched||[]),...selected]);return [...s];},[fetched,selected]);
 const shown=all.filter(m=>m.toLowerCase().includes(filter.toLowerCase()));
 const pick=(p:typeof PRESETS[number])=>{setPreset(p.name);setName(p.name);setKind(p.kind);setBaseUrl(p.baseUrl);setFetched(null);setProbeError('');};
 const toggle=(m:string)=>setSelected(s=>s.includes(m)?s.filter(x=>x!==m):[...s,m]);
 async function probe(){if(probing)return;setProbing(true);setProbeError('');try{const r=await api.probeModels({id:initial?.id,kind,baseUrl,apiKey:apiKey.trim()||undefined});setBaseUrl(r.baseUrl);setFetched(r.models);
   // 第一次获取：默认全选聊天模型；之前选过的保持不动
   if(!selected.length)setSelected(r.models.filter(isChatModel));
   if(!r.models.length)setProbeError('连接成功，但服务商没有列出模型，请在下面手动添加模型名');}catch(e){setProbeError(friendlyError(e));}finally{setProbing(false);}}
 function addManual(){const v=manual.trim();if(!v)return;if(!selected.includes(v))setSelected(s=>[...s,v]);setManual('');}
 async function save(){if(saving)return;if(!name.trim()){notify('给这个接入起个名字');return;}if(!baseUrl.trim()){notify('请填写接口地址');return;}if(!initial&&!apiKey.trim()&&!window.confirm('没有填 API Key，确定保存吗？（本地或免密接口可以不填）'))return;if(!selected.length){notify('至少选择或添加一个模型');return;}
  setSaving(true);try{const {provider}=await api.saveProvider({engine:isDesktop?(kind==='anthropic'?(engine||defaultEngine(kind,baseUrl)):'api'):undefined,cacheTtl:isDesktop&&kind==='anthropic'?cacheTtl:undefined,id:initial?.id,name:name.trim(),kind,baseUrl:baseUrl.trim(),apiKey:apiKey.trim()||undefined,models:selected,modelSettings:Object.fromEntries(Object.entries(settings).filter(([m])=>selected.includes(m)))});await onSaved(provider);}catch(e){notify(friendlyError(e));}finally{setSaving(false);}}
 async function remove(){try{await api.deleteProvider({id:initial!.id});await onDeleted();}catch(e){notify(friendlyError(e));}}
 const presetHint=PRESETS.find(p=>p.name===preset)?.hint;
 return <div className="provider-editor">
  {!initial&&<><p className="group-title">常用服务商</p><div className="preset-grid">{PRESETS.map(p=><button key={p.name} type="button" className={preset===p.name?'on':''} onClick={()=>pick(p)}><BrandIcon name={p.name} size={20}/>{p.name}</button>)}<button type="button" className={preset==='custom'?'on':''} onClick={()=>{setPreset('custom');setName('');setBaseUrl('');setKind('openai');}}><span>+</span>自定义</button></div>{presetHint&&<p className="sheet-note compact">{presetHint}</p>}</>}
  <p className="group-title">连接</p>
  <label className="field"><span className="field-label">名称</span><span className="field-box"><Tag size={18}/><input value={name} maxLength={40} onChange={e=>setName(e.target.value)} placeholder="比如：DeepSeek、公司中转"/></span></label>
  <div className="field"><span className="field-label">协议</span><div className="segmented kind-seg" role="radiogroup" aria-label="协议">{([['openai','OpenAI 兼容'],['anthropic','Claude'],['responses','Responses']] as const).map(([v,l])=><button key={v} type="button" role="radio" aria-checked={kind===v} className={kind===v?'on':''} onClick={()=>{setKind(v);setFetched(null);}}>{l}</button>)}</div><small className="field-hint">绝大多数服务商、中转站选 OpenAI 兼容；直连 Anthropic 官方或 Claude 原生中转选 Claude；只开放 /v1/responses 的（OpenAI 新接口、部分 Codex 中转）选 Responses。</small></div>
  <label className="field"><span className="field-label">接口地址（Base URL）</span><span className="field-box"><Globe size={18}/><input value={baseUrl} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={e=>{setBaseUrl(e.target.value);setFetched(null);}} placeholder="https://api.example.com/v1"/></span><small className="field-hint">一般以 /v1 结尾；粘贴完整的 …/chat/completions 也行，会自动去掉。</small></label>
  {isDesktop&&kind==='anthropic'&&<NativeEngineControl value={engine||defaultEngine(kind,baseUrl)} onChange={setEngine} notify={notify}/>}
  {isDesktop&&kind==='anthropic'&&(engine||defaultEngine(kind,baseUrl))==='claude-code'&&<div className="field"><span className="field-label">缓存保留时间</span><div className="segmented kind-seg" role="radiogroup" aria-label="缓存保留时间">{([['5m','5 分钟'],['1h','1 小时']] as const).map(([v,l])=><button key={v} type="button" role="radio" aria-checked={cacheTtl===v} className={cacheTtl===v?'on':''} onClick={()=>setCacheTtl(v)}>{l}</button>)}</div><small className="field-hint">{cacheTtl==='1h'?'离开一小时内回来接着问，前面的对话仍能命中缓存。写入缓存的单价约为普通输入的 2 倍（5 分钟档约 1.25 倍），读取都只要 0.1 倍。':'与官方 Claude Code 默认一致。连续提问时最省；离开超过 5 分钟再问，整段对话要重新写入缓存，经常中途离开可改为 1 小时。'}</small></div>}
  <label className="field"><span className="field-label">API Key</span><span className="field-box"><KeyRound size={18}/><input value={apiKey} type={showKey?'text':'password'} autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" onChange={e=>setApiKey(e.target.value)} placeholder={initial?.keyHint?`已保存 ${initial.keyHint}，留空不修改`:'sk-...'}/><button type="button" className="icon-button" aria-label={showKey?'隐藏':'显示'} onClick={()=>setShowKey(v=>!v)}>{showKey?<EyeOff size={17}/>:<Eye size={17}/>}</button></span></label>
  <button type="button" className="provider-probe" onClick={()=>void probe()} disabled={probing||!baseUrl.trim()}>{probing?<LoaderCircle size={16} className="spin"/>:<RefreshCw size={16}/>}{fetched?'重新获取模型':'测试连接并获取模型'}</button>
  {probeError&&<p className="provider-error">{probeError}</p>}
  <p className="group-title">模型 <small>已选 {selected.length}{fetched?` / ${fetched.length}`:''}</small>{all.length>0&&<span className="model-bulk"><button type="button" onClick={()=>setSelected(s=>[...new Set([...s,...shown])])}>全选</button><button type="button" onClick={()=>setSelected(s=>s.filter(m=>!shown.includes(m)))}>全不选</button></span>}</p>
  {all.length>8&&<div className="search-input"><Search size={18}/><input aria-label="筛选模型" placeholder="筛选模型" value={filter} onChange={e=>setFilter(e.target.value)}/></div>}
  <div className="model-checks">{shown.map(m=><div key={m} className={'model-check-row'+(tuning===m?' tuning':'')}><div className="model-check-line"><button type="button" className={selected.includes(m)?'on':''} onClick={()=>toggle(m)}><span className="check-box">{selected.includes(m)&&<Check size={13}/>}</span><span className="check-name">{m}</span>{!isChatModel(m)?<em>画图/其它</em>:<CapsTags caps={{...guessCaps(m),...settings[m]}}/>}</button>{selected.includes(m)&&isChatModel(m)&&<button type="button" className="model-tune" aria-label={'设置 '+m} onClick={()=>setTuning(t=>t===m?'':m)}><SlidersHorizontal size={15}/></button>}</div>{tuning===m&&<CapsEditor model={m} value={settings[m]||{}} onChange={v=>setSettings(s=>({...s,[m]:v}))}/>}</div>)}{!all.length&&<p className="sheet-note compact">点上面的按钮自动获取，或在下面手动添加模型名。</p>}</div>
  <div className="manual-model"><input value={manual} autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={e=>setManual(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addManual();}}} placeholder="手动添加模型名，如 deepseek-chat"/><button type="button" onClick={addManual} disabled={!manual.trim()}><Plus size={16}/>添加</button></div>
  <button type="button" className="provider-save" onClick={()=>void save()} disabled={saving}>{saving?<LoaderCircle size={17} className="spin"/>:<Check size={17}/>}保存</button>
  {initial&&(confirmDelete?<div className="provider-delete-confirm"><span>删除后，用它的旧对话还在，但需要换个模型才能继续。</span><button type="button" onClick={()=>setConfirmDelete(false)}>取消</button><button type="button" className="danger" onClick={()=>void remove()}>确认删除</button></div>:<button type="button" className="provider-delete" onClick={()=>setConfirmDelete(true)}><Trash2 size={16}/>删除这个接入</button>)}
 </div>;
}

function CapsTags({caps}:{caps:ModelCaps}){return <span className="caps-tags">{caps.vision&&<i>识图</i>}{caps.reasoning&&<i>思考</i>}{caps.context?<i>{ctxLabel(caps.context)}</i>:null}</span>;}
/** 单个模型的能力：不改的项沿用按模型名推测的默认值 */
function CapsEditor({model,value,onChange}:{model:string;value:ModelCaps;onChange:(v:ModelCaps)=>void}){
 const g=guessCaps(model);const v={vision:value.vision??g.vision,reasoning:value.reasoning??g.reasoning,efforts:value.efforts?.length?value.efforts:g.efforts,context:value.context||g.context};
 const set=(p:Partial<ModelCaps>)=>onChange({...value,...p});
 const yesNo=(on:boolean,f:(b:boolean)=>void)=><div className="caps-seg">{[true,false].map(b=><button key={String(b)} type="button" className={on===b?'on':''} onClick={()=>f(b)}>{b?'是':'否'}</button>)}</div>;
 return <div className="caps-editor">
  <div className="caps-row"><span><b>能看图</b><small>否：图片不发给模型，只附一句说明</small></span>{yesNo(v.vision,b=>set({vision:b}))}</div>
  <div className="caps-row"><span><b>支持思考</b><small>是：选模型时出现「思考深度」</small></span>{yesNo(v.reasoning,b=>set({reasoning:b}))}</div>
  {v.reasoning&&<div className="caps-row col"><span><b>可选档位</b><small>按模型和协议发送原生强度或思考预算；仅勾选服务商支持的档位</small></span><div className="caps-chips">{EFFORTS.map(e=><button key={e.id} type="button" className={v.efforts.includes(e.id)?'on':''} onClick={()=>{const next=v.efforts.includes(e.id)?v.efforts.filter(x=>x!==e.id):[...v.efforts,e.id];set({efforts:EFFORTS.map(x=>x.id).filter(x=>next.includes(x))});}}>{e.label}<small>{e.id}</small></button>)}</div></div>}
  <div className="caps-row col"><span><b>上下文长度</b><small>超出时自动丢掉最早的消息</small></span><div className="caps-chips">{CONTEXTS.map(c=><button key={c} type="button" className={v.context===c?'on':''} onClick={()=>set({context:c})}>{ctxLabel(c)}</button>)}</div></div>
  <div className="caps-row"><span><b>最大输出</b><small>留空用服务商默认（Claude 默认 8K）</small></span><input className="caps-num" inputMode="numeric" placeholder="默认" value={value.maxOutput?String(value.maxOutput):''} onChange={e=>{const n=parseInt(e.target.value.replace(/\D/g,''),10);set({maxOutput:n>0?n:undefined});}}/></div>
  {Object.keys(value).length>0&&<button type="button" className="caps-reset" onClick={()=>onChange({})}>恢复自动推测</button>}
 </div>;
}
