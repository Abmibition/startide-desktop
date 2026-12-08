import {DebugSelect} from './DebugSelect';
import {useEffect,useState} from 'react';
import {ArrowLeft,Plus,RefreshCw,Puzzle,Search,FolderOpen,LoaderCircle,Trash2,Pencil,Check,Plug,ShieldCheck,X,ChevronDown,ChevronRight,Globe,Archive,MoreHorizontal,Package,FileCode2,Clapperboard} from 'lucide-react';
import {desktop,openExternal} from './desktop';
import {Switch} from './DataSheets';
import {friendlyError} from './protocol';
import {useBack} from './back';
import {AppearanceSection} from './AppearanceStudio';
type Tool={name:string;description:string;inputSchema:unknown};
interface Server{id?:string;name:string;description?:string;version?:string;source?:string;transport:'stdio'|'http'|'sse';command?:string;args?:string[];cwd?:string;url?:string;env?:Record<string,string>;headers?:Record<string,string>;enabled:boolean;permission:'ask'|'always';connected?:boolean;tools?:Tool[]}
type CatalogEntry={id:string;name:string;description:string;website?:string;package?:string;folder?:boolean;version?:string;remotes?:{type:string;url:string}[];packages?:{registryType:string;identifier:string;version?:string}[]};
const EMPTY:Server={name:'',transport:'http',url:'',command:'node',args:[],env:{},headers:{},enabled:false,permission:'ask'};
const invoke=<T,>(method:string,input?:unknown)=>desktop!.invoke<T>('mcp.'+method,input);
// B 站视频字幕：登录后模型可通过 video_transcript 读取视频字幕
function BilibiliRow({notify}:{notify:(text:string)=>void}){
 const [state,setState]=useState<{loggedIn:boolean;verified?:boolean;name?:string;error?:string}|null>(null),[busy,setBusy]=useState(false),[checking,setChecking]=useState(false);
 const refresh=async()=>{setChecking(true);try{setState(await desktop!.invoke('bilibili.status'));}catch{setState({loggedIn:false,error:'暂时无法检查登录状态，请刷新重试。'});}finally{setChecking(false);}};
 useEffect(()=>{void refresh();const focus=()=>void refresh();window.addEventListener('focus',focus);return()=>window.removeEventListener('focus',focus);},[]);
 const act=async(method:'login'|'logout')=>{setBusy(true);try{const next=await desktop!.invoke<{loggedIn:boolean;verified?:boolean;name?:string;error?:string}>('bilibili.'+method);setState(next);notify(method==='logout'?'已退出 B 站登录':next.loggedIn?next.verified?'B 站已登录'+(next.name?'：'+next.name:''):'本机登录已保存，可刷新验证':'未完成登录');}catch(error){notify(String((error as Error)?.message||error).replace(/^Error invoking remote method '[^']+': (Error: )?/,''));}finally{setBusy(false);}};
 return <div className="plugin-setting-row"><span className="plugin-symbol video"><Clapperboard size={27}/></span><span className="plugin-row-main"><b>B 站视频字幕</b><small>{state===null?'正在检查登录状态…':state.error|| (state.loggedIn?'已登录'+(state.name?' · '+state.name:'')+'。发送 B 站视频链接，模型会读取字幕了解视频内容。':'登录 B 站后，模型可读取视频字幕（UP 主字幕或 B 站 AI 字幕）。登录信息只保存在本机。')}</small></span><button className="icon-button" aria-label="刷新 B 站登录状态" title="刷新登录状态" disabled={busy||checking} onClick={()=>void refresh()}><RefreshCw size={17} className={checking?'spin':''}/></button><button className="plugin-configure" disabled={busy||state===null} onClick={()=>void act(state?.loggedIn?'logout':'login')}>{busy?<LoaderCircle size={15} className="spin"/>:state?.loggedIn?'退出登录':'登录'}</button></div>;
}
export function PluginMarket({onClose,notify,onSearch,onCompact}:{onClose:()=>void;notify:(text:string)=>void;onSearch?:()=>void;onCompact?:()=>void}){
 const [servers,setServers]=useState<Server[]>([]),[starters,setStarters]=useState<CatalogEntry[]>([]),[entries,setEntries]=useState<CatalogEntry[]>([]),[edit,setEdit]=useState<Server|null>(null),[busy,setBusy]=useState(''),[error,setError]=useState(''),[query,setQuery]=useState(''),[cursor,setCursor]=useState(''),[confirm,setConfirm]=useState<Server|null>(null),[importing,setImporting]=useState(false),[json,setJson]=useState(''),[details,setDetails]=useState<string|null>(null),[adding,setAdding]=useState(false),[addMenu,setAddMenu]=useState(false),[source,setSource]=useState(''),[registry,setRegistry]=useState('official');
 const reload=async()=>{const result=await invoke<{servers:Server[]}>('list');setServers(result.servers);};
 useEffect(()=>{void reload().catch(error=>setError(friendlyError(error)));void invoke<{starters:CatalogEntry[]}>('starters').then(result=>setStarters(result.starters));},[]);
 useBack(true,onClose);useBack(!!edit,()=>setEdit(null));useBack(importing,()=>setImporting(false));useBack(!!confirm,()=>setConfirm(null));useBack(adding,()=>{if(!busy)setAdding(false);});useBack(addMenu,()=>setAddMenu(false));
 async function run(id:string,work:()=>Promise<void>){setBusy(id);setError('');try{await work();}catch(error){setError(friendlyError(error));}finally{await reload().catch(()=>{});setBusy('');}}
 async function catalog(more=false){await run('catalog',async()=>{const result=await invoke<{entries:CatalogEntry[];cursor:string}>('catalog',{query,cursor:more?cursor:''});setEntries(previous=>more?[...previous,...result.entries]:result.entries);setCursor(result.cursor);});}
 async function importJson(){await run('import',async()=>{let value;try{value=JSON.parse(json);}catch{throw new Error('JSON 格式有误。');}const map=value.mcpServers||value.servers||value;if(!map||typeof map!=='object'||Array.isArray(map))throw new Error('请粘贴包含 mcpServers 的配置。');const inputs=Object.entries(map).map(([name,config])=>{const item=config as Record<string,any>;return{...EMPTY,name,transport:item.command?'stdio':item.type==='sse'||item.transport==='sse'?'sse':'http',command:item.command,args:item.args||[],cwd:item.cwd||'',url:item.url,env:item.env||{},headers:item.headers||{},enabled:false};});await invoke('import',{servers:inputs});setImporting(false);setJson('');notify(`已导入 ${inputs.length} 个插件`);});}
 const install=(input:unknown,key:string)=>void run(key,async()=>{const result=await invoke<{version:string}>('install',input);setAdding(false);setSource('');notify('插件已安装 · '+result.version+' · 启用后可供模型调用');});
 return <section className="profile-page plugin-page desktop-page" role="dialog" aria-label="插件市场"><div className="plugin-scroll">
  <header className="plugins-header"><button type="button" className="icon-button plugins-back" aria-label="返回对话" title="返回对话" onClick={onClose}><ArrowLeft size={20}/></button><div><h1>插件市场</h1><p>安装、启用和配置工具与外观插件</p></div><div className="plugins-top-actions"><button className="icon-button" aria-label="刷新插件" disabled={!!busy} onClick={()=>void run('refresh',reload)}><RefreshCw size={20} className={busy==='refresh'?'spin':''}/></button><div className="add-plugin-anchor"><button className="add-plugin-main" onClick={()=>{setError('');setAdding(true);}}><Plus size={18}/>添加插件</button><button className="add-plugin-drop" aria-label="更多添加方式" onClick={()=>setAddMenu(value=>!value)}><ChevronDown size={15}/></button>{addMenu&&<div className="plugin-add-menu"><button onClick={()=>{setAddMenu(false);setEdit({...EMPTY});}}>连接 MCP 服务</button><button onClick={()=>{setAddMenu(false);setImporting(true);}}>导入 JSON 配置</button></div>}</div></div></header>
  {error&&!adding&&!edit&&!importing&&<p className="provider-error" role="alert">{error}</p>}
  <AppearanceSection notify={notify}/>
  <section className="plugins-section"><h2>内置功能配置</h2><div className="plugin-settings-list">{onSearch&&<button className="plugin-setting-row" onClick={onSearch}><span className="plugin-symbol search"><Globe size={27}/></span><span><b>联网搜索</b><small>选择网页搜索服务，配置搜索接口和结果数量。</small></span><ChevronRight size={18}/></button>}{onCompact&&<button className="plugin-setting-row" onClick={onCompact}><span className="plugin-symbol compact"><Archive size={27}/></span><span><b>上下文压缩</b><small>长任务使用摘要继续，设置自动触发阈值和近期消息保留数量。</small></span><ChevronRight size={18}/></button>}<BilibiliRow notify={notify}/></div></section>
  <section className="plugins-section"><h2>已安装插件 <small>{servers.length}</small></h2>{!servers.length?<div className="plugin-empty"><Puzzle size={26}/><span>添加 MCP 插件，让模型连接文件、搜索和其他工具。</span><button onClick={()=>setAdding(true)}>添加插件</button></div>:<div className="plugin-settings-list">{servers.map(server=><div className="installed-plugin" key={server.id}><div className="plugin-setting-row"><span className="plugin-symbol"><Puzzle size={27}/></span><span className="plugin-row-main"><b>{server.name}{server.version&&<em>{server.version}</em>}</b><small>{server.description||`${server.transport==='stdio'?'本地 stdio':server.transport==='http'?'Streamable HTTP':'SSE'} · ${server.connected?'已连接':server.enabled?'待连接':'已停用'}${server.tools?.length?' · '+server.tools.length+' 个工具':''}`}</small></span><button className="plugin-configure" aria-label={'配置 '+server.name} onClick={()=>setEdit(server)}>配置</button><Switch on={server.enabled} label={'启用 '+server.name} onChange={enabled=>{if(!busy)void run(server.id!,async()=>{await invoke('toggle',{id:server.id,enabled});});}}/><button className="icon-button" aria-label={'插件操作 '+server.name} onClick={()=>setDetails(details===server.id?null:server.id!)}><MoreHorizontal size={19}/></button></div>{details===server.id&&<div className="plugin-expanded"><div className="plugin-actions"><button disabled={!!busy} onClick={()=>void run(server.id!,async()=>{await invoke('connect',{id:server.id});notify('连接成功，已获取工具列表');})}><Plug size={15}/>测试连接</button><button className="danger" onClick={()=>setConfirm(server)}><Trash2 size={15}/>卸载</button></div><div className="plugin-tools">{server.tools?.map(tool=><details key={tool.name}><summary>{tool.name}</summary><p>{tool.description}</p><pre>{JSON.stringify(tool.inputSchema,null,2)}</pre></details>)}</div></div>}</div>)}</div>}</section>
  <section className="plugins-section"><h2>推荐插件</h2><div className="plugin-settings-list">{starters.map((item,index)=><div className="plugin-setting-row" key={item.id}><span className={'plugin-symbol tone-'+index}><Package size={27}/></span><span className="plugin-row-main"><b>{item.name}</b><small>{item.description}</small></span><button className="plugin-configure" onClick={()=>void openExternal(item.website!)}>项目页面</button><button className="plugin-install" disabled={!!busy} onClick={()=>install({starter:item.id,registry},item.id)}>{busy===item.id?<LoaderCircle size={17} className="spin"/>:<Plus size={16}/>}安装</button></div>)}</div></section>
  <section className="plugins-section"><h2>MCP 在线目录</h2><form className="plugin-search" onSubmit={event=>{event.preventDefault();void catalog();}}><span className="field-box"><Search size={17}/><input placeholder="搜索文件、数据库、搜索等工具" aria-label="搜索 MCP 官方目录" value={query} onChange={event=>setQuery(event.target.value)}/></span><button className="plugin-configure" disabled={!!busy} type="submit">{busy==='catalog'?<LoaderCircle size={17} className="spin"/>:'搜索目录'}</button></form><div className="plugin-settings-list">{entries.map((item,index)=><div className="plugin-setting-row" key={item.id+index}><span className="plugin-symbol"><Puzzle size={25}/></span><span className="plugin-row-main"><b>{item.name}</b><small>{item.description}</small></span>{item.remotes?.[0]?<button className="plugin-install" onClick={()=>setEdit({...EMPTY,name:item.name,transport:item.remotes![0].type==='sse'?'sse':'http',url:item.remotes![0].url})}>连接</button>:item.packages?.find(pkg=>pkg.registryType==='npm')?<button className="plugin-install" disabled={!!busy} onClick={()=>{const pkg=item.packages!.find(pkg=>pkg.registryType==='npm')!;install({packageName:pkg.identifier,version:pkg.version||'latest',registry},item.id);}}>安装</button>:<button className="plugin-configure" onClick={()=>void openExternal(item.website||'https://registry.modelcontextprotocol.io')}>查看</button>}</div>)}</div>{cursor&&<button className="plugin-configure" disabled={!!busy} onClick={()=>void catalog(true)}>加载更多</button>}</section>
 </div>
 {adding&&<div className="confirm-backdrop plugin-source-backdrop"><form className="plugin-source-modal" role="dialog" aria-modal="true" aria-label="添加插件" onSubmit={event=>{event.preventDefault();install({source,registry},'source');}}><button type="button" className="icon-button source-close" aria-label="关闭添加插件" disabled={!!busy} onClick={()=>setAdding(false)}><X size={20}/></button><h2>添加插件</h2><p>输入 MCP 插件包名、GitHub 仓库地址或本地目录路径。</p><div className="plugin-source-input"><input autoFocus aria-label="插件来源" value={source} onChange={event=>setSource(event.target.value)} placeholder="例如 @modelcontextprotocol/server-memory"/><button type="button" className="icon-button" aria-label="选择本地插件目录" onClick={()=>void desktop!.invoke<{path:string|null}>('desktop.chooseFolder',{title:'选择本地 MCP 插件目录'}).then(result=>{if(result.path)setSource(result.path);})}><FolderOpen size={19}/></button></div><div className="plugin-source-options"><details><summary>插件安装引导和示例</summary><p>支持 npm 包名、GitHub 仓库根地址，以及包含 package.json 和 MCP 启动入口的本地项目。源码项目按需安装依赖并运行构建脚本。</p><code>@modelcontextprotocol/server-filesystem</code><code>https://github.com/组织/仓库</code><code>C:\tools\my-mcp-server</code><button type="button" className="plugin-configure" onClick={()=>{setAdding(false);setEdit({...EMPTY});}}>已有命令或远程 URL，配置 MCP 服务</button></details><div className="plugin-registry-field"><label htmlFor="mcp-registry">安装源</label><DebugSelect id="mcp-registry" label="插件安装源" value={registry} onChange={setRegistry} options={[{id:'official',title:'npm 官方源'},{id:'mirror',title:'中国大陆镜像源'}]}/></div></div><p className="plugin-source-note">插件以当前用户权限运行，模型执行工具时遵循你选择的权限模式。安装前请核对项目来源和启动说明。</p>{error&&<p className="provider-error" role="alert">{error}</p>}<button className="plugin-source-submit" disabled={!!busy||!source.trim()}>{busy==='source'?<><LoaderCircle className="spin" size={18}/>正在安装…</>:'安装'}</button></form></div>}
 {edit&&<ServerEditor externalError={error} value={edit} busy={busy==='save'} onClose={()=>setEdit(null)} onSave={server=>void run('save',async()=>{await invoke('save',server);setEdit(null);notify('插件配置已保存');})}/>}
 {importing&&<div className="confirm-backdrop"><div className="confirm-box plugin-editor"><h3>导入 MCP 配置</h3><textarea aria-label="MCP JSON 配置" value={json} onChange={event=>setJson(event.target.value)} placeholder='{"mcpServers":{"工具":{"command":"node","args":["server.js"]}}}'/>{error&&<p className="provider-error">{error}</p>}<div><button onClick={()=>setImporting(false)}>取消</button><button className="primary" disabled={!!busy||!json.trim()} onClick={()=>void importJson()}>导入</button></div></div></div>}
 {confirm&&<div className="confirm-backdrop"><div className="confirm-box"><h3>卸载「{confirm.name}」？</h3><p>本机安装的插件目录及其数据会一起移除。</p><div><button onClick={()=>setConfirm(null)}>取消</button><button className="danger" disabled={!!busy} onClick={()=>void run('remove',async()=>{await invoke('remove',{id:confirm.id});setConfirm(null);})}>卸载</button></div></div></div>}
 </section>;
}
function ServerEditor({
  value,
  busy,
  onClose,
  onSave,
  externalError,
}: {
  value: Server;
  busy: boolean;
  externalError: string;
  onClose: () => void;
  onSave: (server: Server) => void;
}) {
  const [server, setServer] = useState(value),
    [args, setArgs] = useState(JSON.stringify(value.args || [], null, 2)),
    [env, setEnv] = useState(JSON.stringify(value.env || {}, null, 2)),
    [headers, setHeaders] = useState(
      JSON.stringify(value.headers || {}, null, 2),
    ),
    [error, setError] = useState("");
  const update = (key: keyof Server, value: unknown) =>
    setServer((server) => ({ ...server, [key]: value }));
  function submit() {
    try {
      const object = (text: string) => {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
          throw new Error("环境变量和请求头需要是 JSON 对象。");
        return parsed;
      };
      onSave({
        ...server,
        args: JSON.parse(args),
        env: object(env),
        headers: object(headers),
      });
      setError("");
    } catch (error) {
      setError(friendlyError(error));
    }
  }
  return (
    <div className="confirm-backdrop">
      <div
        className="confirm-box plugin-editor"
        role="dialog"
        aria-modal="true"
        aria-label="配置 MCP 插件"
      >
        <h3>{value.id ? "配置插件" : "添加 MCP 插件"}</h3>
        <label className="field">
          <span className="field-label">名称</span>
          <span className="field-box">
            <input
              value={server.name}
              onChange={(event) => update("name", event.target.value)}
              maxLength={80}
            />
          </span>
        </label>
        <div className="field">
          <label className="field-label" htmlFor="mcp-transport">连接方式</label>
          <DebugSelect id="mcp-transport" label="连接方式" value={server.transport} onChange={value=>update("transport",value)}
            options={[{id:"http",title:"Streamable HTTP"},{id:"sse",title:"SSE"},{id:"stdio",title:"本地 stdio"}]}/>
        </div>
        {server.transport === "stdio" ? (
          <>
            <label className="field">
              <span className="field-label">启动命令</span>
              <span className="field-box">
                <input
                  value={server.command || ""}
                  onChange={(event) => update("command", event.target.value)}
                  placeholder="node / npx / uvx / 可执行文件完整路径"
                />
              </span>
            </label>
            <label className="field">
              <span className="field-label">参数 JSON 数组</span>
              <textarea
                value={args}
                onChange={(event) => setArgs(event.target.value)}
                placeholder='["C:/tools/server.js"]'
              />
            </label>
            <label className="field">
              <span className="field-label">工作目录（可留空）</span>
              <span className="field-box">
                <input
                  value={server.cwd || ""}
                  onChange={(event) => update("cwd", event.target.value)}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label="选择工作目录"
                  onClick={() =>
                    void desktop!
                      .invoke<{ path: string | null }>("desktop.chooseFolder")
                      .then((result) => {
                        if (result.path) update("cwd", result.path);
                      })
                  }
                >
                  <FolderOpen size={17} />
                </button>
              </span>
            </label>
            <label className="field">
              <span className="field-label">环境变量 JSON 对象</span>
              <textarea
                value={env}
                onChange={(event) => setEnv(event.target.value)}
              />
            </label>
          </>
        ) : (
          <>
            <label className="field">
              <span className="field-label">服务 URL</span>
              <span className="field-box">
                <input
                  value={server.url || ""}
                  onChange={(event) => update("url", event.target.value)}
                  placeholder="https://example.com/mcp"
                />
              </span>
            </label>
            <label className="field">
              <span className="field-label">请求头 JSON 对象</span>
              <textarea
                value={headers}
                onChange={(event) => setHeaders(event.target.value)}
                placeholder='{"Authorization":"Bearer ..."}'
              />
            </label>
          </>
        )}
        <p className="sheet-note compact">
          凭据使用 Windows
          系统加密保存。已保存的值显示为「已保存」，保留该文字或留空会沿用原值。删除对应字段可移除该凭据。
        </p>
        <div className="field">
          <label className="field-label" htmlFor="mcp-permission">工具执行权限</label>
          <DebugSelect id="mcp-permission" label="工具执行权限" value={server.permission} onChange={value=>update("permission",value)}
            options={[{id:"ask",title:"每次调用前确认"},{id:"always",title:"允许此插件自动执行"}]}/>
        </div>
        {(error || externalError) && (
          <p className="provider-error">{error || externalError}</p>
        )}
        <div>
          <button disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            className="primary"
            disabled={busy || !server.name.trim()}
            onClick={submit}
          >
            {busy ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <Check size={16} />
            )}
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
interface Approval {
  callId: string;
  server: string;
  name: string;
  args: unknown;
  closed?: boolean;
}
export function ToolApproval() {
  const [requests, setRequests] = useState<Approval[]>([]);
  useEffect(
    () =>
      desktop?.listen("toolApproval", (event: Approval) =>
        setRequests((previous) =>
          event.closed
            ? previous.filter((item) => item.callId !== event.callId)
            : [
                ...previous.filter((item) => item.callId !== event.callId),
                event,
              ],
        ),
      ),
    [],
  );
  const request = requests[0];
  if (!request) return null;
  const answer = (allow: boolean) => {
    void invoke("approve", { callId: request.callId, allow });
    setRequests((previous) =>
      previous.filter((item) => item.callId !== request.callId),
    );
  };
  return (
    <div className="confirm-backdrop tool-approval">
      <div
        className="confirm-box"
        role="alertdialog"
        aria-modal="true"
        aria-label="确认工具调用"
      >
        <h3>
          <ShieldCheck size={20} />
          允许工具调用？
        </h3>
        <p>
          {request.server} · {request.name}
        </p>
        <pre>{JSON.stringify(request.args, null, 2)}</pre>
        <div>
          <button onClick={() => answer(false)}>
            <X size={15} />
            拒绝
          </button>
          <button className="primary" onClick={() => answer(true)}>
            <Check size={15} />
            允许此次调用
          </button>
        </div>
      </div>
    </div>
  );
}
