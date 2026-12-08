import {DebugSelect} from './DebugSelect';
import {useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {Check,ChevronRight,Film,FolderOpen,Image,LoaderCircle,Palette,Play,RotateCcw,Settings2,Trash2,Upload,X} from 'lucide-react';
import {desktop} from './desktop';
import {Switch} from './DataSheets';
import {useBack} from './back';
import {friendlyError} from './protocol';
import {useAppearance} from './appearance';
import type {AppearanceOption,AppearanceOptionValue,AppearanceSettings,AppearanceState} from './appearance';
import {AppearanceBackground} from './AppearanceRuntime';
export function AppearanceSection({notify}:{notify:(text:string)=>void}){
 const state=useAppearance(),[open,setOpen]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState(''),[source,setSource]=useState(''),[registry,setRegistry]=useState('official');
 async function run(id:string,method:string,input?:unknown){setBusy(id);setError('');try{const result=await desktop!.invoke<{canceled?:boolean;version?:string}>(method,input);if(result?.version)notify('外观插件已安装 · '+result.version);return result;}catch(error){setError(friendlyError(error));return null;}finally{setBusy('');}}
 if(!desktop)return null;
 return <section className="plugins-section appearance-market" aria-label="外观插件">
  <div className="appearance-section-heading"><div><h2>外观插件 <small>{state?.plugins.length||0}</small></h2><p>图片、视频或 HTML / JavaScript 动画，按自己的喜好设置开场和背景。安装后可随时切换。</p></div><button className="plugin-install" disabled={!!busy} onClick={()=>void run('package','appearance.choosePackage')}>{busy==='package'?<LoaderCircle size={15} className="spin"/>:<Upload size={15}/>}安装外观包</button></div>
  {error&&<p className="provider-error" role="alert">{error}</p>}
  <div className="plugin-settings-list">{state?.plugins.map(plugin=><div className="plugin-setting-row" key={plugin.id}>
   <span className="plugin-symbol appearance"><Palette size={26}/></span><span className="plugin-row-main"><b>{plugin.name}<em>{plugin.builtin?'内置':plugin.version}</em></b><small>{plugin.description}{plugin.author?' · '+plugin.author:''}</small></span>
   <button className="plugin-configure" disabled={!!busy} onClick={async()=>{if(state.activeId!==plugin.id&&!await run(plugin.id,'appearance.update',{activeId:plugin.id,enabled:true}))return;setOpen(true);}}>配置</button>
   <Switch on={state.enabled&&state.activeId===plugin.id} label={'启用外观 '+plugin.name} onChange={enabled=>{if(!busy)void run(plugin.id,'appearance.update',{activeId:plugin.id,enabled});}}/>
   {!plugin.builtin&&<button className="icon-button" aria-label={'卸载外观 '+plugin.name} disabled={!!busy} onClick={()=>void run(plugin.id,'appearance.remove',{id:plugin.id})}><Trash2 size={16}/></button>}
  </div>)}</div>
  <details className="appearance-install-options"><summary>从 npm、GitHub 或本地目录安装</summary><div><input aria-label="外观插件安装来源" value={source} onChange={event=>setSource(event.target.value)} placeholder="npm 包名、GitHub 仓库根地址或本地目录"/><DebugSelect label="外观插件安装源" value={registry} onChange={setRegistry} options={[{id:'official',title:'npm 官方源'},{id:'mirror',title:'中国大陆镜像源'}]}/><button disabled={!!busy||!source.trim()} onClick={()=>void run('source','appearance.install',{source,registry})}>{busy==='source'?<LoaderCircle size={15} className="spin"/>:null}安装</button><button disabled={!!busy} onClick={()=>void run('folder','appearance.chooseFolder')}><FolderOpen size={15}/>选择目录</button></div><p>外观包使用 StarTide 外观格式（startide-plugin.json）；MCP 工具插件继续在“添加插件”中安装。DSH 专用包需要适配后使用。</p></details>
  {open&&state&&<AppearanceDialog state={state} onClose={()=>setOpen(false)} notify={notify}/>}
 </section>;
}
function AppearanceDialog({state,onClose,notify}:{state:AppearanceState;onClose:()=>void;notify:(text:string)=>void}){
 const [form,setForm]=useState(state.settings),[options,setOptions]=useState(state.optionValues||{}),[busy,setBusy]=useState(false),[error,setError]=useState('');useBack(true,onClose);
 const change=(value:Partial<AppearanceSettings>)=>setForm(previous=>({...previous,...value}));
 useEffect(()=>setForm(state.settings),[state.settings]);
 useEffect(()=>setOptions(state.optionValues||{}),[state.optionValues]);
 async function act(method:string,input?:unknown){setBusy(true);setError('');try{return await desktop!.invoke<AppearanceState|{canceled?:boolean}>(method,input);}catch(error){setError(friendlyError(error));return null;}finally{setBusy(false);}}
 const save=()=>act('appearance.update',{enabled:true,settings:form,...(state.options?.length?{options}:{})});
 const pick=async(kind:'background'|'intro')=>{if(await save())await act('appearance.chooseMedia',{kind});};
 const range=(name:keyof AppearanceSettings,label:string,min:number,max:number,suffix:string)=><label className="appearance-slider"><span>{label}<b>{String(form[name])}{suffix}</b></span><input type="range" aria-label={label} min={min} max={max} value={Number(form[name])} onChange={event=>change({[name]:Number(event.target.value)})}/></label>;
 return createPortal(<div className="confirm-backdrop appearance-backdrop"><section className="appearance-dialog" role="dialog" aria-modal="true" aria-label="配置外观插件">
  <header><div><span>APPEARANCE STUDIO</span><h2>你的工作台，你来定义。</h2></div><button className="icon-button" aria-label="关闭外观设置" onClick={onClose}><X size={20}/></button></header>
  {error&&<p className="provider-error" role="alert">{error}</p>}
  <div className="appearance-config-preview"><AppearanceBackground media={state.background}/><div/><strong>{form.watermark||'StarTide'}</strong><span>聊天壁纸 · 应用设置后查看实际效果</span></div>
  <div className="appearance-config-columns"><section><h3><Image size={17}/>聊天背景</h3>
   <button className="appearance-media-pick" disabled={busy} onClick={()=>void pick('background')}><Upload size={16}/>选择背景图片、视频或 HTML<small>图片 / 视频 / 自包含 HTML · 最大 256 MB</small></button>
   {range('strength','背景显示强度',5,100,'%')}{range('blur','背景模糊',0,30,' px')}{range('panelOpacity','侧边栏不透明度',20,100,'%')}
   <label className="appearance-text-input">背景大字<input aria-label="背景大字" maxLength={80} value={form.watermark} onChange={event=>change({watermark:event.target.value})} placeholder="留空隐藏背景文字"/></label>
   {range('watermarkOpacity','背景文字不透明度',0,50,'%')}
   {range('veil','纱的浓度',0,100,'%')}
   <label className="appearance-switch-line"><span>聊天文字按壁纸明暗自动变深浅</span><Switch on={form.textAdapt!==false} label="聊天文字按壁纸明暗自动变深浅" onChange={textAdapt=>change({textAdapt})}/></label>
  </section><section><h3><Film size={17}/>开场与转场</h3>
   <label className="appearance-switch-line"><span>启动软件时播放开场</span><Switch on={form.introEnabled} label="启动时播放开场" onChange={introEnabled=>change({introEnabled})}/></label>
   <p className="appearance-sequence">开场图片、视频或 HTML <ChevronRight size={13}/> 淡入工作台</p>
   <button className="appearance-media-pick" disabled={busy} onClick={()=>void pick('intro')}><Upload size={16}/>选择开场图片、视频或 HTML<small>{state.intro?'正在使用自定义'+(state.intro.kind==='html'?'HTML 动画':state.intro.kind==='video'?'视频':'图片'):'默认使用 StarTide 原创极光动画'}</small></button>
   {range('introDuration','开场最长播放时间',1,600,' 秒')}
   <label className="appearance-switch-line"><span>HTML 开场透出磨砂工作台</span><Switch on={!!form.introGlass} label="HTML 开场透出磨砂工作台" onChange={introGlass=>change({introGlass})}/></label>
   <label className="appearance-switch-line"><span>开场声音（视频 / HTML 动画）</span><Switch on={form.sound} label="开场视频声音" onChange={sound=>change({sound})}/></label>
   <button className="appearance-preview-button" disabled={busy} onClick={async()=>{if(await save())window.dispatchEvent(new Event('startide:preview-opening'));}}><Play size={16}/>预览完整开场</button>
   <p className="appearance-help">开场期间随时按 Esc 或点击“跳过”进入工作台；开场结束后工作台从黑色渐显约 1 秒。按 F11 切换全屏和窗口。背景视频默认静音循环，配置会保存在本机。</p>
  </section></div>
  {!!state.options?.length&&<AppearanceOptions schema={state.options} values={options} onChange={(key,value)=>setOptions(previous=>({...previous,[key]:value}))}/>}
  <footer><button disabled={busy} onClick={async()=>{if(await act('appearance.reset'))notify('已恢复此外观插件的默认配置');}}><RotateCcw size={15}/>恢复默认</button><button className="appearance-apply" disabled={busy} onClick={async()=>{if(await save())notify('外观设置已应用并保存');}}>{busy?<LoaderCircle className="spin" size={16}/>:<Check size={16}/>}应用设置</button></footer>
 </section></div>,document.body);
}

// 外观包在 startide-plugin.json 的 options 中声明的选项，按分组生成控件；应用设置后下次开场（或「预览完整开场」）生效
function AppearanceOptions({schema,values,onChange}:{schema:AppearanceOption[];values:Record<string,AppearanceOptionValue>;onChange:(key:string,value:AppearanceOptionValue)=>void}){
 const groups:[string,AppearanceOption[]][]=[];for(const option of schema){const name=option.group||'选项';let group=groups.find(item=>item[0]===name);if(!group){group=[name,[]];groups.push(group);}group[1].push(option);}
 const value=(option:AppearanceOption)=>values[option.key]??option.default;
 const control=(option:AppearanceOption)=>{
  const id='appearance-option-'+option.key,current=value(option);
  if(option.type==='boolean')return <label className="appearance-switch-line" key={option.key}><span>{option.label}{option.help&&<small>{option.help}</small>}</span><Switch on={!!current} label={option.label} onChange={on=>onChange(option.key,on)}/></label>;
  if(option.type==='number')return <label className="appearance-slider" key={option.key}><span>{option.label}<b>{String(current)}{option.unit||''}</b></span><input type="range" aria-label={option.label} min={option.min} max={option.max} step={option.step} value={Number(current)} onChange={event=>onChange(option.key,Number(event.target.value))}/>{option.help&&<small>{option.help}</small>}</label>;
  if(option.type==='select')return <div className="appearance-text-input" key={option.key}><label htmlFor={id}>{option.label}</label><DebugSelect id={id} label={option.label} value={String(current)} onChange={v=>onChange(option.key,v)} options={(option.choices||[]).map(c=>({id:c.value,title:c.label}))}/>{option.help&&<small>{option.help}</small>}</div>;
  if(option.type==='color')return <label className="appearance-color-input" key={option.key}><span>{option.label}</span><input type="color" aria-label={option.label} value={String(current)} onChange={event=>onChange(option.key,event.target.value)}/><code>{String(current)}</code></label>;
  return <label className="appearance-text-input" key={option.key}>{option.label}<input aria-label={option.label} maxLength={option.maxLength} value={String(current)} onChange={event=>onChange(option.key,event.target.value)}/>{option.help&&<small>{option.help}</small>}</label>;
 };
 return <section className="appearance-plugin-options" aria-label="插件选项"><h3><Settings2 size={17}/>插件选项 <small>由当前外观包提供，应用设置后下次开场生效</small></h3>
  {groups.map(([name,items])=><details key={name} open={groups.length<=2||name===groups[0][0]}><summary>{name}<em>{items.length} 项</em></summary><div className="appearance-option-grid">{items.map(control)}</div></details>)}
 </section>;
}
