import {useContext,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Archive,ArrowDownUp,Check,ChevronDown,ChevronRight,Clock,Folder,FolderOpen,FolderPlus,List,MessageCircle,MoreHorizontal,MessageCirclePlus,Pin,PinOff,Pencil,Trash2,Plus,Search,SlidersHorizontal,X} from 'lucide-react';
import type {Chat} from './types';
import type {ChatKind,ObserveConfig,ObserveRecord} from './ext';
import {StatusLight} from './StatusLight';
import {PhoneRequests} from './PhoneToolCard';
import {waitingPhoneAction} from './AutoDebug';
import {debugState} from './DebugTelemetry';
import {teamRun} from './TeamMonitor';
import {KINDS,chatKind} from './chatKind';
import type {Workspace} from './WorkspaceControls';
import {useBack} from './back';

type View='workspace'|'tree'|'list';
type Sort='manual'|'recent';
type Filter='hide'|'all'|'archived';
type Preferences={view:View;sort:Sort;filter:Filter;workspaceOrder:string[];chatOrder:string[]};
const defaults:Preferences={view:'workspace',sort:'recent',filter:'hide',workspaceOrder:[],chatOrder:[]};
function WorkspaceActionDialog({action,onClose,onRename,onRemove}:{action:{workspace:Workspace;kind:'rename'|'remove'};onClose:()=>void;onRename:(workspace:Workspace,name:string)=>Promise<void>;onRemove:(workspace:Workspace)=>Promise<void>}){
 const dialog=useRef<HTMLDialogElement>(null),[name,setName]=useState(action.workspace.name),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{dialog.current?.showModal();return()=>dialog.current?.close();},[]);
 const submit=async(event:React.FormEvent)=>{event.preventDefault();if(busy)return;setBusy(true);setError('');try{if(action.kind==='rename')await onRename(action.workspace,name);else await onRemove(action.workspace);onClose();}catch(error){setError(error instanceof Error?error.message:String(error));setBusy(false);}};
 return createPortal(<dialog ref={dialog} className="workspace-action-dialog" aria-label={action.kind==='rename'?'重命名工作区':'删除工作区'} onCancel={event=>{event.preventDefault();if(!busy)onClose();}}><form onSubmit={event=>void submit(event)}><h2>{action.kind==='rename'?'重命名工作区':'删除工作区？'}</h2>{action.kind==='rename'?<label>显示名称<input autoFocus aria-label="工作区名称" maxLength={80} value={name} disabled={busy} onChange={event=>setName(event.target.value)}/></label>:<p>将“{action.workspace.name}”从列表中移除。<br/>原文件夹和历史会话都会保留，会话仍可在侧栏搜索和查看。</p>}<small title={action.workspace.path}>{action.workspace.path}</small>{error&&<p className="workspace-action-error" role="alert">{error}</p>}<div><button type="button" disabled={busy} onClick={onClose}>取消</button><button className={action.kind==='remove'?'danger primary':'primary'} type="submit" disabled={busy||!name.trim()}>{busy?'正在保存…':action.kind==='rename'?'保存':'删除工作区'}</button></div></form></dialog>,document.body);
}
function preferences():Preferences{try{const value=JSON.parse(localStorage.getItem('startide-workspace-sidebar')||'{}');return {...defaults,...value,view:['workspace','tree','list'].includes(value.view)?value.view:'workspace',sort:value.sort==='manual'?'manual':'recent',filter:['hide','all','archived'].includes(value.filter)?value.filter:'hide'};}catch{return defaults;}}
export function shortAge(time:number,now=Date.now()){
 const minutes=Math.max(0,Math.floor((now-time)/60000));
 return minutes<1?'now':minutes<60?minutes+'m':minutes<1440?Math.floor(minutes/60)+'h':Math.floor(minutes/1440)+'d';
}
export function boardLabel(config?:ObserveConfig){
 const text=config?.board||config?.kind||'';
 return text.match(/STM32([A-Z]\d{3})/i)?.[1]?.toUpperCase()||text.match(/ESP32(?:-[A-Z]\d+)?|C51|STC[0-9a-z]+|RP2040/i)?.[0].toUpperCase()||config?.board||'—';
}
type Running=Record<string,{id:string;paused?:boolean}>;
export function WorkspaceSidebar({kind='chat',projects,canCreate,onNew,workspaces,chats:allChats,workspaceId,currentId,running={},onChoose,onWorkspace,onNewWorkspace,onRenameWorkspace,onRemoveWorkspace,onChat,onPin,onRename,onArchive,onDelete}:{workspaces:Workspace[];chats:Chat[];workspaceId:string;currentId:string;running?:Running;onChoose:()=>void;onWorkspace:(id:string)=>void;onNewWorkspace:(id:string)=>void;onRenameWorkspace:(workspace:Workspace,name:string)=>Promise<void>;onRemoveWorkspace:(workspace:Workspace)=>Promise<void>;onChat:(chat:Chat)=>void;onPin:(chat:Chat)=>void;onRename:(chat:Chat)=>void;onArchive:(chat:Chat)=>void;onDelete:(chat:Chat)=>void;kind?:ChatKind;projects:Record<string,ObserveConfig>;canCreate:boolean;onNew:()=>void}){
 const phone=useContext(PhoneRequests);
 const chats=kind?allChats.filter(chat=>chatKind(chat)===kind):allChats;
 const [prefs,setPrefs]=useState(preferences),[searching,setSearching]=useState(false),[query,setQuery]=useState(''),[options,setOptions]=useState(false),[expanded,setExpanded]=useState<string[]>(workspaceId?[workspaceId]:[]);
 const [workspaceMenu,setWorkspaceMenu]=useState<Workspace|null>(null),[workspaceAction,setWorkspaceAction]=useState<{workspace:Workspace;kind:'rename'|'remove'}|null>(null);useBack(!!workspaceMenu,()=>setWorkspaceMenu(null));
 const [chatMenu,setChatMenu]=useState<Chat|null>(null),[chatPosition,setChatPosition]=useState({left:0,top:0});useBack(!!chatMenu,()=>setChatMenu(null));
 const [position,setPosition]=useState({left:0,top:0});const input=useRef<HTMLInputElement>(null),optionsButton=useRef<HTMLButtonElement>(null);
 useBack(options,()=>setOptions(false));useBack(searching,()=>{setSearching(false);setQuery('');});
 useEffect(()=>{localStorage.setItem('startide-workspace-sidebar',JSON.stringify(prefs));},[prefs]);
 useEffect(()=>{setExpanded(workspaceId?[workspaceId]:[]);},[workspaceId]);
 useEffect(()=>{if(searching)input.current?.focus();},[searching]);
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();setSearching(true);input.current?.focus();}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[]);
 useEffect(()=>{if(!options)return;const update=()=>{const box=optionsButton.current?.getBoundingClientRect();if(box)setPosition({left:Math.max(10,box.right-250),top:Math.max(12,Math.min(box.bottom+7,innerHeight-430))});};update();window.addEventListener('resize',update);return()=>window.removeEventListener('resize',update);},[options]);
 const q=query.trim().toLowerCase();
 const filtered=chats.filter(chat=>(prefs.filter==='all'||(prefs.filter==='archived'?chat.archived:!chat.archived))&&(!q||(chat.title+' '+chat.messages.map(message=>message.content).join(' ')).toLowerCase().includes(q)));
 const recent=(id:string)=>Math.max(0,...chats.filter(chat=>chat.workspaceId===id).map(chat=>chat.updatedAt));
 const orderedWorkspaces=[...workspaces].sort((a,b)=>prefs.sort==='recent'?recent(b.id)-recent(a.id):rank(prefs.workspaceOrder,a.id)-rank(prefs.workspaceOrder,b.id));
 const orderedChats=[...filtered].sort((a,b)=>prefs.sort==='recent'?b.updatedAt-a.updatedAt:rank(prefs.chatOrder,a.id)-rank(prefs.chatOrder,b.id));
 function rank(order:string[],id:string){const index=order.indexOf(id);return index<0?1e9:index;}
 function reorder(kind:'workspace'|'chat',from:string,to:string){
  if(from===to)return;const key=kind==='workspace'?'workspaceOrder':'chatOrder';
  const order=(kind==='workspace'?orderedWorkspaces:orderedChats).map(item=>item.id),start=order.indexOf(from),end=order.indexOf(to);if(start<0||end<0)return;
  order.splice(start,1);order.splice(end,0,from);setPrefs(previous=>({...previous,[key]:order}));
 }
 const drop=(event:React.DragEvent,kind:'workspace'|'chat',id:string)=>{event.preventDefault();const [type,from]=event.dataTransfer.getData('text/x-startide-order').split(':');if(type===kind)reorder(kind,from,id);};
 const manualKeys=(event:React.KeyboardEvent,kind:'workspace'|'chat',id:string)=>{if(prefs.sort!=='manual'||!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key))return;const order=kind==='workspace'?orderedWorkspaces:orderedChats,index=order.findIndex(item=>item.id===id),target=order[index+(event.key==='ArrowUp'?-1:1)];if(target){event.preventDefault();reorder(kind,id,target.id);}};
 const runChats=orderedChats.filter(c=>!!running[c.id]);
 const today=new Date().setHours(0,0,0,0);
 const history=orderedChats.filter(c=>!running[c.id]);
 const looseChats=history.filter(c=>!c.pinned&&(prefs.view==='list'||!workspaces.some(w=>w.id===c.workspaceId)));
 function chatItem(chat:Chat){
  const live=running[chat.id],record=chat.debugRecord as ObserveRecord|undefined;
  const team=kind==='team'?teamRun(chat,!!live):undefined,last=chat.messages.at(-1);
  const round=record?.rounds.at(-1)?.n;
  const debug=kind==='autodebug'?debugState(chat,!!live,!!live?.paused,undefined,record?.state):undefined;
  const failed=debug?.code==='FAIL'||!!last?.error;
  const passed=debug?.code==='PASS';
  const color=live?(team?'blue':'amber'):failed?'red':passed||team?.status==='DONE'&&chat.updatedAt>=today?'green':'gray';
  const phoneAction=live&&kind==='autodebug'?waitingPhoneAction(chat,live.id,phone):undefined;
  const tool=last?.tools?.slice().reverse().find(t=>t.status==='running'||t.status==='waiting');
  const phase=live&&(phoneAction==='重连'?'等待手机重连':phoneAction?'等你在手机上'+phoneAction:live.paused?'已暂停':team?.phase||
    (tool?.status==='waiting'?'等待确认':String(tool?.args.purpose||tool?.args.title||tool?.args.command||tool?.name||last?.runStatus?.message||'运行中')));
  const metric=live&&kind==='autodebug'?'R'+String(round||0).padStart(2,'0'):team?.total?team.completed+'/'+team.total:shortAge(chat.updatedAt);
  return <div className="workspace-chat-row" key={chat.id}><button className={'workspace-chat'+(chat.id===currentId?' active':'')+(chat.archived?' archived':'')} title={chat.title} aria-current={chat.id===currentId?'page':undefined} onClick={()=>onChat(chat)} draggable={prefs.sort==='manual'} onDragStart={event=>event.dataTransfer.setData('text/x-startide-order','chat:'+chat.id)} onDragOver={event=>{if(prefs.sort==='manual')event.preventDefault();}} onDrop={event=>drop(event,'chat',chat.id)} onKeyDown={event=>manualKeys(event,'chat',chat.id)}><StatusLight color={color} label={live?'任务运行中':failed?'失败':passed?'通过':undefined}/><span className="workspace-chat-titles"><span>{chat.title}</span>{phase&&<small title={phase}>{phase}</small>}</span>{chat.pinned&&<Pin size={11}/>}{chat.archived&&<Archive size={11}/>}<time>{metric}</time></button><button className="workspace-chat-more" aria-label={'会话操作 '+chat.title} onClick={event=>{const box=event.currentTarget.getBoundingClientRect();setChatPosition({left:Math.max(12,box.right-190),top:Math.max(12,Math.min(box.bottom+5,innerHeight-190))});setChatMenu(chat);}}><MoreHorizontal size={15}/></button></div>;
 }

 const parents=new Map<string,string>();
 if(prefs.view==='tree')for(const child of workspaces){const parent=workspaces.filter(item=>item.id!==child.id&&child.path.toLowerCase().startsWith(item.path.toLowerCase().replace(/[\\/]+$/,'')+'\\')).sort((a,b)=>b.path.length-a.path.length)[0];if(parent)parents.set(child.id,parent.id);}
 const workspaceNode=(workspace:Workspace,depth=0):React.ReactNode=>{
  const items=history.filter(chat=>!chat.pinned&&chat.workspaceId===workspace.id),children=orderedWorkspaces.filter(item=>parents.get(item.id)===workspace.id);
  if(q&&!items.length&&!workspace.name.toLowerCase().includes(q)&&!children.some(child=>orderedChats.some(chat=>chat.workspaceId===child.id)))return null;
  const open=expanded.includes(workspace.id)||!!q;
  const associated=allChats.filter(c=>c.workspaceId===workspace.id&&chatKind(c)===kind);
  const debug=allChats.filter(c=>c.workspaceId===workspace.id&&c.ext?.autodebug).sort((a,b)=>b.updatedAt-a.updatedAt);
  const saved=debug.map(c=>(c.debugRecord as ObserveRecord|undefined)?.plan?.config||c.ext?.autodebug?.projectConfig).find(c=>c?.board);
  const board=boardLabel(saved||projects[workspace.id]);
  return <div className="workspace-node" key={workspace.id} style={{'--workspace-depth':Math.min(depth,5)} as React.CSSProperties}><div className={'workspace-folder-row'+(workspaceId===workspace.id?' current':'')+(workspaceId===workspace.id&&!currentId?' active':'')+(workspaceMenu?.id===workspace.id?' menu-open':'')} draggable={prefs.sort==='manual'} onDragStart={event=>event.dataTransfer.setData('text/x-startide-order','workspace:'+workspace.id)} onDragOver={event=>{if(prefs.sort==='manual')event.preventDefault();}} onDrop={event=>{event.stopPropagation();drop(event,'workspace',workspace.id);}} onKeyDown={event=>manualKeys(event,'workspace',workspace.id)}><button className="folder-expand" aria-label={(open?'收起 ':'展开 ')+workspace.name} aria-expanded={open} onClick={()=>setExpanded(previous=>open?previous.filter(id=>id!==workspace.id):[...previous,workspace.id])}>{open?<ChevronDown size={12}/>:<ChevronRight size={12}/>}</button><button className="workspace-folder-select" onClick={()=>onWorkspace(workspace.id)} title={workspace.path}>{workspaceId===workspace.id?<FolderOpen size={17}/>:<Folder size={17}/>}<span>{workspace.name}</span></button><span className="folder-facts"><span title={saved?.board||projects[workspace.id]?.board||'芯片或板型'}>{board}</span><small title={associated.length+' 个会话'}>{associated.length}</small></span><button className="workspace-folder-more" aria-label={'工作区操作 '+workspace.name} aria-haspopup="menu" aria-expanded={workspaceMenu?.id===workspace.id} onClick={event=>{const box=event.currentTarget.getBoundingClientRect();setChatPosition({left:Math.max(12,Math.min(innerWidth-202,box.left)),top:Math.max(12,Math.min(box.bottom+5,innerHeight-115))});setWorkspaceMenu(workspace);}}><MoreHorizontal size={16}/></button><button className="workspace-folder-new" aria-label={'在工作区新建会话 '+workspace.name} onClick={()=>onNewWorkspace(workspace.id)}><MessageCirclePlus size={16}/></button></div>{open&&<><div className="desktop-chats workspace-chat-group">{items.map(chatItem)}</div>{children.map(child=>workspaceNode(child,depth+1))}</>}</div>;
 };
 const option=(key:'view'|'sort'|'filter',value:string,label:string,Icon:typeof List)=><button role="menuitemradio" aria-checked={prefs[key]===value} onClick={()=>{setPrefs(previous=>({...previous,[key]:value}));setOptions(false);}}><Icon size={16}/><span>{label}</span>{prefs[key]===value&&<Check size={15}/>}</button>;
 return <section className="workspace-sidebar" aria-label="工作区与会话">
  <div className="workspace-heading"><strong>{kind==='autodebug'?'AUTODEBUG':kind.toUpperCase()}</strong><div><button className={'icon-button'+(searching?' on':'')} aria-label="搜索工作区与会话" title="搜索会话 Ctrl+K" onClick={()=>{if(searching)setQuery('');setSearching(value=>!value);}}><Search size={15}/></button><button ref={optionsButton} className={'icon-button'+(options?' on':'')} aria-label="工作区显示选项" title="显示选项" aria-expanded={options} onClick={()=>setOptions(value=>!value)}><SlidersHorizontal size={14}/></button><button className="icon-button" aria-label="选择工作区文件夹" title="添加工作区" onClick={onChoose}><FolderPlus size={16}/></button></div></div>
  <button type="button" className="new-task-button" disabled={!canCreate} onClick={onNew}><Plus size={15}/>{KINDS.find(k=>k.id===kind)?.newLabel}<kbd>Ctrl N</kbd></button>
  {searching&&<div className="desktop-history-search"><Search size={13}/><input ref={input} aria-label="搜索历史会话" placeholder="搜索标题或聊天内容" value={query} onChange={event=>setQuery(event.target.value)}/><button aria-label="关闭历史搜索" onClick={()=>{setSearching(false);setQuery('');}}><X size={13}/></button></div>}
  <div className="workspace-scroll">
   {!!runChats.length&&<><p className="workspace-section-title">RUNNING · {runChats.length}</p>
   <div className="desktop-chats workspace-running">{runChats.map(chatItem)}</div></>}
   {kind==='team'?<>{(['TODAY','EARLIER'] as const).map(label=>{
    const items=history.filter(c=>label==='TODAY'?c.updatedAt>=today:c.updatedAt<today);
    return items.length>0&&<div key={label}><p className="workspace-section-title">{label}</p><div className="desktop-chats">{items.map(chatItem)}</div></div>;
   })}</>:<>
    {history.some(chat=>chat.pinned)&&<><p className="workspace-section-title"><Pin size={11}/>置顶</p><div className="desktop-chats workspace-pinned">{history.filter(chat=>chat.pinned).map(chatItem)}</div></>}
    <p className="workspace-section-title">WORKSPACES</p><div className="workspace-folders">{prefs.view!=='list'&&orderedWorkspaces.filter(workspace=>!parents.has(workspace.id)).map(workspace=>workspaceNode(workspace))}</div>
    {!!looseChats.length&&<><p className="workspace-section-title">{prefs.view==='list'?'RECENT':'OTHER'}</p><div className="desktop-chats workspace-loose-chats">{looseChats.map(chatItem)}</div></>}
   </>}
   {!orderedChats.length&&<p className="workspace-empty">{q?'没有找到相关会话':prefs.filter==='archived'?'没有已归档会话':'暂无会话'}</p>}
  </div>
  {workspaceMenu&&createPortal(<><button className="workspace-options-scrim" aria-label="关闭工作区操作" onClick={()=>setWorkspaceMenu(null)}/><div className="workspace-options-menu workspace-folder-menu" role="menu" aria-label="工作区操作" style={chatPosition}><button role="menuitem" onClick={()=>{setWorkspaceAction({workspace:workspaceMenu,kind:'rename'});setWorkspaceMenu(null);}}><Pencil size={16}/>重命名</button><button role="menuitem" className="danger" onClick={()=>{setWorkspaceAction({workspace:workspaceMenu,kind:'remove'});setWorkspaceMenu(null);}}><Trash2 size={16}/>删除工作区</button></div></>,document.body)}
  {workspaceAction&&<WorkspaceActionDialog action={workspaceAction} onClose={()=>setWorkspaceAction(null)} onRename={onRenameWorkspace} onRemove={onRemoveWorkspace}/>}
  {chatMenu&&createPortal(<><button className="workspace-options-scrim" aria-label="关闭会话操作" onClick={()=>setChatMenu(null)}/><div className="workspace-options-menu workspace-chat-menu" role="menu" aria-label="会话操作" style={chatPosition}><button role="menuitem" onClick={()=>{onPin(chatMenu);setChatMenu(null);}}>{chatMenu.pinned?<PinOff size={16}/>:<Pin size={16}/>}{chatMenu.pinned?'取消置顶':'置顶会话'}</button><button role="menuitem" onClick={()=>{onRename(chatMenu);setChatMenu(null);}}><Pencil size={16}/>重命名</button><button role="menuitem" onClick={()=>{onArchive(chatMenu);setChatMenu(null);}}><Archive size={16}/>{chatMenu.archived?'取消归档':'归档'}</button><button role="menuitem" className="danger" onClick={()=>{onDelete(chatMenu);setChatMenu(null);}}><Trash2 size={16}/>删除</button></div></>,document.body)}
  {options&&createPortal(<><button className="workspace-options-scrim" aria-label="关闭工作区显示选项" onClick={()=>setOptions(false)}/><div className="workspace-options-menu" role="menu" aria-label="工作区显示选项" style={position}><p>分组方式</p>{option('view','workspace','按工作区',Folder)}{option('view','tree','按工作区树',FolderOpen)}{option('view','list','单列表',List)}<hr/><p>排序方式</p>{option('sort','manual','手动排序',ArrowDownUp)}{option('sort','recent','最近更新',Clock)}{prefs.sort==='manual'&&<small>拖动项目排序，或按 Alt + ↑ / ↓。</small>}<hr/><p>筛选会话</p>{option('filter','hide','隐藏已归档',Archive)}{option('filter','all','全部对话（显示已归档）',MessageCircle)}{option('filter','archived','仅显示已归档',Archive)}</div></>,document.body)}
 </section>;
}
