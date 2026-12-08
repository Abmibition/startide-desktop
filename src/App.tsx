import {createContext,memo,useCallback,useContext,useEffect,useId,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {createPortal,flushSync} from 'react-dom';
import {Shield,Upload,Menu,Plus,ArrowUp,Square,ChevronDown,Search,X,Camera,Image,Paperclip,Mic,Keyboard,MessageCircle,LogOut,Sun,Moon,Check,Copy,RotateCcw,Volume2,ExternalLink,ArrowLeft,Trash2,Pencil,FileText,Sparkles,BookOpen,Code2,Lightbulb,Compass,LoaderCircle,Send,Download,ShieldCheck,WifiOff,Palette,Plug,Globe,Archive,Share2,ListPlus,Brain,FolderOpen,FolderPlus,Folder,File as FileIcon} from 'lucide-react';
import Markdown,{defaultUrlTransform} from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkCjkFriendly from 'remark-cjk-friendly';
import {normalizeMath} from './math';
// remark-cjk-friendly：修中文标点紧贴 ** 时粗体不生效（如「**单片机：**外设」）
const mdRemark=[remarkGfm,remarkCjkFriendly,[remarkMath,{singleDollarTextMath:false}]] as const;
// throwOnError:false：公式写错时显示红色原文，不会让整条回答渲染失败
// KaTeX 只在出现公式时才加载（约 300KB），加载完成后通过 useKatex 触发一次重渲染
let katexPlugin:unknown[]|null=null,katexLoading:Promise<void>|null=null;const katexWaiters=new Set<()=>void>();
function loadKatex(){katexLoading??=Promise.all([import('rehype-katex'),import('katex/dist/katex.min.css')]).then(([m])=>{katexPlugin=[[m.default,{throwOnError:false,strict:'ignore',output:'html'}]];katexWaiters.forEach(f=>f());katexWaiters.clear();});return katexLoading;}
const hasMath=(t:string)=>t.includes('$$');
function useKatex(text:string){const need=hasMath(text);const [,tick]=useState(0);useEffect(()=>{if(need&&!katexPlugin){const f=()=>tick(n=>n+1);katexWaiters.add(f);void loadKatex();return()=>{katexWaiters.delete(f);};}},[need]);return need&&katexPlugin?katexPlugin:EMPTY;}
const EMPTY:unknown[]=[];
import {Camera as NativeCamera,CameraResultType,CameraSource} from '@capacitor/camera';
import {api,isDemo,isNative,isAndroid,isDesktop} from './service';
import {desktop,openExternal,shareFile,saveText} from './desktop';
import {defaultEngine} from './NativeEngineControl';
import {PluginMarket,ToolApproval} from './Plugins';
import {compressContext,contextTokens,loadCompactPrefs,pruneTarget,saveCompactPrefs,shouldCompact} from './compact';
import {StreamDecoder,friendlyError,toRequestMessages,CONTINUE_PROMPT} from './protocol';
import {KINDS,buildExt,chatKind,chatSubtitle,normalizeChats,updateTeamConfig,teamModels,teamLocked,LOCK_NOTE} from './chatKind';
import {extError,extInvoke,extListen} from './ext';
import type {ChatKind,PhoneEvent,PhoneIncomingTask,TeamSetup} from './ext';
import {TeamDialog} from './TeamPanel';
import {AutoDebugBar,AutoDebugDialog,AutoDebugPanel,DebugOrigin} from './AutoDebug';
import {hasVerifiedRound,withObservation} from './autodebugRules';
import {clearProposal,useHwTask} from './useHwTask';
import type {AutoDebugStart} from './AutoDebug';
import {PhoneRequests} from './PhoneToolCard';
import {PhonePairingDialog} from './PhoneSettings';
import {DocumentMode,DocumentPanel} from './DocumentPanel';
import type {PageSelection} from './DocumentPanel';
import {prepareAttachment,switchDocMode} from './bigdoc';
import {modeLabel,pageFromHref,linkPages,stripPagedText,DEFAULT_CONTEXT} from './docInfo';
import './extensions.css';
import {extractAttachment,UnreadableFileError} from './attachments';
import {referenceAttachment,referencePaths} from './references';
import {uid} from './types';
import {isChatModel,capsOf,effortLabel} from './models';
import HoldToTalk from './HoldToTalk';
import {pickDesktopFiles} from './files';
import {SessionStats} from './SessionStats';
import {PERMISSIONS} from './WorkspaceControls';
import {WorkspaceSidebar} from './WorkspaceSidebar';
import {ConversationTimeline} from './ConversationTimeline';
import {DesktopCommandMenu} from './DesktopCommandMenu';
import {DesktopCloseDialog} from './DesktopBehavior';
import {ComputerAccess} from './ComputerAccess';
import {ReasoningControl} from './ReasoningControl';
import {DesktopModelControl} from './DesktopModelControl';
import {DesktopImageOptions} from './DesktopImageOptions';
import {PreviewPanel} from './PreviewPanel';
import {PanelResize,usePanelLayout} from './PanelResize';
import type {PreviewTab} from './PreviewPanel';
import type {PreviewDoc} from './FileView';
import {ImageViewer} from './ImageViewer';
import {LiveIndicator,ReasoningBlock} from './LiveIndicator';
import {sourceOf,extOf} from './fileSources';
import './preview-desktop.css';
import {CornerDownRight,FileDiff} from 'lucide-react';
import './attachments-desktop.css';
import {useFileDrop} from './useFileDrop';
import {ToolActivityGroup} from './ToolActivityGroup';
import {interleave} from './interleave';
import {ActivityRail,DeviceStrip,useDetectedProjects,useDeviceStatus} from './ActivityRail';
import type {Activity} from './ActivityRail';
import {TeamMonitor,TeamStatus,teamMessagePhase} from './TeamMonitor';
import {ChatWelcomeBrand,ChatQuickStarts,isEmbeddedWorkspace} from './ChatWelcome';
import {DebugConsole,DebugEvidence} from './DebugTelemetry';
import {ChangeTotals,useChangeDock,WorkspaceChanges} from './WorkspaceChanges';
import type {PermissionMode,Workspace} from './WorkspaceControls';
import {CodeBlock} from './CodeRunner';
import {HistoryPanel} from './History';
import {Gallery} from './Gallery';
import type {GalleryImage} from './Gallery';
import {Logo} from './Logo';
import {DesktopWelcome} from './SectionIcons';
import {ProviderPage} from './Providers';
import {Profile,loadMe,saveMe,LegalPage,loadFont,saveFont} from './Profile';
import {CacheSheet,ExportSheet,ImportSheet} from './DataSheets';
import {useBack,handleBack} from './back';
import type {Me} from './Profile';
import {SearchPage,searchName,autoSearchOn} from './Search';
import {LicensesPage} from './Licenses';
import {prepareReportMarkdown} from './exportMd';
import {fixToolCalls} from './toolcall';
import {fmtMB} from './DataSheets';
import {useUpdater,UpdateDialog,DesktopUpdateNotice} from './Update';
import {appendDictation} from './speech';
import type {Attachment,Chat,Message,Provider,SearchConfig,User} from './types';
import {DrawSettings,DrawPending,DrawResult,loadPrefs,savePrefs,reconcile,compactImage,canEdit,sizeLabel,QUALITIES} from './Draw';
import type {DrawPrefs} from './Draw';
type Panel='models'|'history'|'settings'|'attach'|'draw'|null;
/** 一次进行中的生成。pt/pr 是还没刷到界面上的文字，最多每 50ms 刷一次 */
type SteerItem={id:string;streamId:string;chatId:string;text:string;attachments:Attachment[];selection:QueuedSelection;message:Message};
type Stream={id:string;chatId:string;messageId:string;decoder:StreamDecoder;error?:string;done:boolean;pt:string;pr:string;timer?:ReturnType<typeof setTimeout>};
type Live=Record<string,{id:string;messageId:string;paused?:boolean}>;
const MAX_ATTACH=9;
const SLASH=[{cmd:'/compact',label:'压缩上下文',hint:'把前面的对话压成摘要，腾出上下文'},{cmd:'/export',label:'导出对话',hint:'存成 Markdown 文件分享出去'},{cmd:'/search',label:'联网搜索开关',hint:'下一条消息先搜再答'},{cmd:'/model',label:'选择模型',hint:'切换接入、模型和思考深度'},{cmd:'/new',label:'新对话',hint:'开一个新对话'}];
const suggestions=isDesktop?[{icon:Code2,title:'分析项目',hint:'理解目录、代码结构和依赖',prompt:'请先查看当前工作区的目录和项目配置，帮我理解这个项目的结构、启动方式和主要模块。',color:'blue'},{icon:FileText,title:'修改文件',hint:'在工作区中完成具体改动',prompt:'帮我检查当前工作区的代码和文档，先列出你需要确认的需求，再按我的说明修改文件。',color:'violet'},{icon:BookOpen,title:'整理资料',hint:'检索文件并汇总关键信息',prompt:'请查看当前工作区的文本资料，整理主要内容、关键结论和待办事项。',color:'orange'},{icon:Compass,title:'执行检查',hint:'运行构建、测试和批量任务',prompt:'请先读取当前工作区的项目配置，找出合适的构建或测试命令，并在需要时请求我的执行授权。',color:'green'}]:[{icon:Lightbulb,title:'一起想个好点子',hint:'把灵感变成具体的计划',prompt:'帮我一起想一个有创意、可以实际执行的周末计划。请先问我几个问题。',color:'orange'},{icon:BookOpen,title:'把复杂的讲简单',hint:'学习、工作，都能问一问',prompt:'请用生活中的例子解释一个有趣的科学知识，讲得简单易懂。',color:'blue'},{icon:Code2,title:'写作与代码助手',hint:'从第一句话到最后一行',prompt:'我想让你帮我优化一段文字或代码，接下来我会发给你。',color:'violet'},{icon:Compass,title:'发现生活新可能',hint:'旅行攻略、日常大小事',prompt:'我想规划一次短途旅行，请先帮我梳理需要考虑的问题。',color:'green'}];
import {RingVoice,RingKeyboard,RingPlus} from './rings';
function IconButton({label,children,onClick,disabled=false,className=''}:{label:string;children:ReactNode;onClick:()=>void;disabled?:boolean;className?:string}){return <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className={'icon-button '+className}>{children}</button>;}
// Keeps a closing layer mounted long enough to play its exit animation.
// 打开时当帧就返回新值(原先等 effect 下一轮才挂上，切页中间会露出一帧对话页)；关闭时保留旧值 ms 毫秒供离场
function usePresence<T>(value:T|null|undefined,ms=240){const on=value!==null&&value!==undefined&&value!==(false as unknown as T);const [shown,setShown]=useState<T|null>(value??null),[leaving,setLeaving]=useState(false);useEffect(()=>{if(on){setShown(value as T);setLeaving(false);return;}setLeaving(true);const t=setTimeout(()=>{setShown(null);setLeaving(false);},ms);return()=>clearTimeout(t);},[value]);return [on?value as T:shown,on?false:leaving] as const;}
// Markdown 渲染组件必须是稳定的引用：每次渲染新建会让代码块整个重建、「运行」面板被收起
const MdCtx=createContext<{streaming:boolean;notify:(s:string)=>void;openFile?:(path:string)=>void;openPage?:(n:number)=>void}>({streaming:false,notify:()=>{}});
// 回复里指向本地文件的链接（相对路径、盘符绝对路径、file:///）在桌面端打开侧边预览
function localPath(href:string){
 let value=href.trim();if(!value||value.startsWith('#'))return null;
 if(/^file:/i.test(value)){try{value=decodeURIComponent(new URL(value).pathname).replace(/^\/([a-zA-Z]:)/,'$1');}catch{return null;}}
 else if(/^[a-zA-Z][\w+.-]*:/.test(value)&&!/^[a-zA-Z]:[\\/]/.test(value))return null;
 else{value=value.replace(/[?#].*$/,'');try{value=decodeURIComponent(value);}catch{}}
 return value||null;
}
const mdUrl=(url:string)=>/^file:/i.test(url)||/^[a-zA-Z]:[\\/]/.test(url)?url:defaultUrlTransform(url);
function MdLink({href,children}:{href?:string;children?:ReactNode}){const {openFile,openPage}=useContext(MdCtx);const n=pageFromHref(href);
 if(n&&openPage)return <a href={href} className="doc-citation" onClick={e=>{e.preventDefault();openPage(n);}}>{children}</a>;
 return <a href={href} target="_blank" rel="noopener noreferrer" onClick={e=>{e.preventDefault();const local=href&&!/^https?:\/\//i.test(href)?localPath(href):null;if(local){if(openFile)openFile(local);return;}if(href&&/^https:\/\//.test(href))void import('@capacitor/browser').then(async({Browser})=>{if(isAndroid)await Browser.open({url:href});else await openExternal(href);});}}>{children}<ExternalLink size={12}/></a>;}
function MdPre({children}:{children?:ReactNode}){const {streaming,notify}=useContext(MdCtx);return <CodeBlock streaming={streaming} notify={notify} onCopy={code=>void navigator.clipboard.writeText(code).then(()=>notify('代码已复制')).catch(()=>notify('无法复制'))}>{children}</CodeBlock>;}
const mdComponents={a:MdLink,img:({alt}:{alt?:string})=><span className="remote-image">[图片链接：{alt||'远程图片'}]</span>,pre:MdPre};

/** 一条消息。用 memo 包起来：流式输出时只有正在写的那一条重新渲染，写完的消息不再重新解析 Markdown */
interface QueuedSelection{providerId:string;model:string;effort:string}
interface MsgActs{phoneAnswer:(chatId:string,messageId:string,callId:string,reply:NonNullable<import('./types').ToolActivity['phoneReply']>)=>void;openPage:(messageId:string,n:number)=>void;openWorkspaceFile:(path:string)=>void;openChanges:(messageId:string)=>void;previewAttachment:(file:Attachment)=>void;openImage:(id:string)=>void;saveImage:(src:string)=>void;shareImage:(src:string)=>void;drawSend:(p:string,m:Message)=>void;startEdit:(m:Message)=>void;send:(r?:boolean,v?:string,exact?:string)=>Promise<void>;notify:(s:string)=>void}
// 少数模型会把进度说明写成 <thinking>…</thinking> 放进正文；显示时归入思考区，代码块里的原样保留
function splitThinking(text:string){
 const notes:string[]=[];
 const parts=text.split(/(```[\s\S]*?(?:```|$))/);
 for(let i=0;i<parts.length;i+=2){
  let part=parts[i].replace(/<thinking>([\s\S]*?)<\/thinking>[ \t]*\n?/g,(_,note:string)=>{notes.push(note.trim());return '';});
  if(i===parts.length-1){const open=part.lastIndexOf('<thinking>');if(open>=0){notes.push(part.slice(open+10).trim());part=part.slice(0,open);}}
  parts[i]=part;
 }
 return {text:parts.join(''),notes:notes.filter(Boolean).join('\n\n')};
}
const MsgView=memo(function MsgView({m,chatId,streamId,last,live,busy,editing,searching,speaking,hasDocs,team,act}:{chatId:string;streamId?:string;hasDocs:boolean;team?:TeamSetup;m:Message;last:boolean;live:boolean;busy:boolean;editing:boolean;searching:boolean;speaking:boolean;act:{current:MsgActs}}){
 const notes:string[]=[],parts=(m.role==='assistant'?interleave(m.content,m.tools):[{kind:'text' as const,text:m.content}]).map(part=>{if(part.kind!=='text'||m.role!=='assistant')return part;const split=splitThinking(fixToolCalls(part.text));if(split.notes)notes.push(split.notes);return {kind:'text' as const,text:normalizeMath(split.text)};});const body=parts.map(part=>part.kind==='text'?part.text:'').join(''),thinkRaw=[m.reasoning||'',...notes].filter(Boolean).join('\n\n'),think=thinkRaw?normalizeMath(thinkRaw):'';const mdRehype=useKatex(body+think);const lastTools=parts.map(part=>part.kind).lastIndexOf('tools');
 return <article id={'msg-'+m.id} className={'message '+m.role+(editing?' editing':'')}>
 {m.role==='user'&&m.search&&<details className={'search-card'+(m.search.error?' err':'')}><summary><Globe size={13}/>{m.search.error?'联网搜索失败：'+m.search.error:`已搜索「${m.search.query.slice(0,24)}」· ${m.search.hits.length} 个网页`}</summary>{m.search.hits.map((h,i)=><a key={i} href={h.url} onClick={e=>{e.preventDefault();void import('@capacitor/browser').then(async({Browser})=>{if(isAndroid)await Browser.open({url:h.url});else await openExternal(h.url);});}}><b>[{i+1}] {h.title}</b><small>{(()=>{try{return decodeURI(h.url);}catch{return h.url;}})().replace(/^https?:\/\//,'')}</small></a>)}</details>}
 {m.role==='user'&&m.steer&&<div className="steer-tag"><CornerDownRight size={12}/>运行中补充</div>}{m.role==='assistant'&&<div className="assistant-label"><Sparkles size={14}/><span>{team?'主模型 · '+(m.model||team.main.model)+' · '+teamMessagePhase(m,live):m.model||'AI'}</span>{m.engine==='claude-code'&&<small className="native-engine-label">Claude Code</small>}</div>}
 {m.attachments?.some(a=>a.kind==='reference')?<div className="sent-refs">{m.attachments.filter(a=>a.kind==='reference').map(a=><span key={a.id} className="composer-ref" title={[a.path,a.note].filter(Boolean).join('\n')}>{a.folder?<Folder size={14}/>:<FileIcon size={14}/>}<span>{a.label}</span>{a.note&&<small>{a.note}</small>}</span>)}</div>:null}
 {m.attachments?.some(a=>a.kind!=='reference')?<div className="sent-attachments">{m.attachments.filter(a=>a.kind!=='reference').map(a=>a.kind==='image'?<button key={a.id} type="button" className="sent-image" aria-label={'查看图片 '+a.name} onClick={()=>act.current.openImage(a.id)}><img src={a.data} alt={a.name}/></button>:(isDesktop?<button type="button" className="sent-file" key={a.id} aria-label={'预览附件 '+a.name} onClick={()=>act.current.previewAttachment(a)}><FileText size={24}/><span>{a.name}<small>{a.doc?`${modeLabel(a.doc.mode)} · ${a.doc.pages} 页`:`已提取文字 · ${(a.text?.length||0).toLocaleString()} 字符`}</small></span></button>:<div className="sent-file" key={a.id}><FileText size={24}/><span>{a.name}<small>{a.doc?`${modeLabel(a.doc.mode)} · ${a.doc.pages} 页`:`已提取文字 · ${(a.text?.length||0).toLocaleString()} 字符`}</small></span></div>))}</div>:null}
 {think&&<ReasoningBlock live={live} thinking={live&&!body.trim()} text={thinkRaw}><Markdown remarkPlugins={mdRemark as never} rehypePlugins={mdRehype as never}>{think}</Markdown></ReasoningBlock>}
 <MdCtx.Provider value={{streaming:live,openPage:hasDocs?n=>act.current.openPage(m.id,n):undefined,notify:(t:string)=>act.current.notify(t),openFile:isDesktop?(p:string)=>act.current.openWorkspaceFile(p):undefined}}>{parts.map((part,index)=>part.kind==='tools'?<ToolActivityGroup key={'t'+part.tools[0].callId} tools={part.tools} team={team} streamId={streamId} onAnswer={(callId,reply)=>act.current.phoneAnswer(chatId,m.id,callId,reply)} live={live&&(index===lastTools&&index===parts.length-1||part.tools.some(tool=>['running','waiting'].includes(tool.status)))} onOpenPath={isDesktop?p=>act.current.openWorkspaceFile(p):undefined}/>:(part.text.trim()||parts.length===1)?<div key={'c'+index} className={'message-content '+(m.role==='assistant'?'markdown':'')}>{m.role==='assistant'?<Markdown remarkPlugins={mdRemark as never} rehypePlugins={mdRehype as never} components={mdComponents} urlTransform={mdUrl}>{hasDocs?linkPages(part.text):part.text}</Markdown>:m.content}</div>:null)}</MdCtx.Provider>
 {m.compaction&&<div className="context-compaction-note"><Archive size={13}/>{m.compaction.pruned?'已精简较早的工具结果':'已自动压缩上下文'}{m.compaction.beforeTokens&&m.compaction.afterTokens?' · 约 '+Math.round(m.compaction.beforeTokens/1000)+'K → '+Math.round(m.compaction.afterTokens/1000)+'K':''}</div>}
 {m.changes&&<WorkspaceChanges changes={m.changes} onOpen={isDesktop?()=>act.current.openChanges(m.id):undefined} onOpenFile={isDesktop?p=>act.current.openWorkspaceFile(p):undefined}/>}
 {!m.draw&&live&&m.runStatus?.phase==='reconnecting'&&<div className="task-connection-status" role="status"><LoaderCircle size={14} className="spin"/>{m.runStatus.message}</div>}
 {m.draw&&m.role==='assistant'&&(live?<DrawPending since={m.createdAt}/>:<DrawResult m={m} busy={busy} onOpen={()=>act.current.openImage(m.id+'-draw')} onSave={()=>void act.current.saveImage(m.draw!.image!)} onShare={()=>void act.current.shareImage(m.draw!.image!)} onAgain={()=>void act.current.drawSend('',m)}/>)}
 {isDesktop&&!m.draw&&live?<LiveIndicator m={m} searching={searching}/>:null}{!isDesktop&&!m.draw&&live&&!m.content&&!m.reasoning&&!m.tools?.length&&<div className="thinking"><span/><span/><span/><small>{searching?'正在联网搜索':m.effort?'正在思考 · '+effortLabel(m.effort):'正在想一想'}</small></div>}
 {m.role==='user'&&!busy&&(m.content||m.attachments?.length)&&<div className="message-actions user-actions"><IconButton label="复制" disabled={!m.content} onClick={()=>void navigator.clipboard.writeText(m.content).then(()=>act.current.notify('已复制')).catch(()=>act.current.notify('无法复制，请长按文字复制'))}><Copy size={16}/></IconButton><IconButton label="编辑后重新发送" onClick={()=>act.current.startEdit(m)}><Pencil size={15}/></IconButton></div>}
 {m.error&&<div className="message-error">{m.content?'回答未完成：'+m.error+' 已生成的内容已保留。':m.error}</div>}{m.interrupted&&<div className="interrupted">已停止生成</div>}
 {m.role==='assistant'&&!m.draw&&m.content&&(m.error||m.interrupted)&&last&&!busy&&<button className="continue-btn" onClick={()=>void act.current.send(false,undefined,CONTINUE_PROMPT)}><RotateCcw size={14}/>继续生成</button>}
 {m.role==='assistant'&&!m.draw&&!(live)&&<div className="message-actions"><IconButton label="复制回答" disabled={!m.content} onClick={()=>void navigator.clipboard.writeText(m.content).then(()=>act.current.notify('回答已复制')).catch(()=>act.current.notify('无法复制，请长按文字复制'))}><Copy size={17}/></IconButton>{speaking?<button type="button" className="speak-stop" onClick={()=>void api.stopSpeaking()}><Square size={11} fill="currentColor"/>停止<i className="wave"><b/><b/><b/><b/></i></button>:<IconButton label="朗读回答" disabled={!m.content} onClick={()=>void api.speak({id:m.id,text:m.content.replace(/[`#*]/g,'')}).catch(e=>act.current.notify(friendlyError(e)))}><Volume2 size={18}/></IconButton>}{last&&<IconButton label="重新生成（将消耗额度）" onClick={()=>void act.current.send(true)} disabled={busy}><RotateCcw size={17}/></IconButton>}</div>}
 </article>;
});
/** 画图模型名太长时去掉常见前缀，胶囊里放得下 */
const shortModel=(m:string)=>m.replace(/^(openai|google|black-forest-labs|stabilityai|bytedance|qwen|zhipu)\//i,'').replace(/-(preview|latest)$/,'');
function App(){
 const [user,setUser]=useState<User|null>(null),[boot,setBoot]=useState(true),[bootError,setBootError]=useState('');
 const [chats,setChats]=useState<Chat[]>([]),[currentId,setCurrentId]=useState(''),[historyReady,setHistoryReady]=useState(false);
 const [kind,setKind]=useState<ChatKind>('chat'),[setupDialog,setSetupDialog]=useState<'team'|'editTeam'|'autodebug'|null>(null),[newTeam,setNewTeam]=useState<TeamSetup>();
 const [teamPanel,setTeamPanel]=useState(()=>!matchMedia('(max-width:700px)').matches),[accountEdit,setAccountEdit]=useState(false),[effortMenuRequest,setEffortMenuRequest]=useState(0);
 const [debugPanel,setDebugPanel]=useState(()=>!matchMedia('(max-width:700px)').matches),[pageSelection,setPageSelection]=useState<PageSelection|null>(null);
 const [profileSection,setProfileSection]=useState<'phone'|'settings'|'account'>('settings');
 const [earlySend,setEarlySend]=useState<{epoch:number;selection:QueuedSelection}|null>(null);
 const [sample,setSample]=useState<Attachment|null>(null);
 const [progress,setProgress]=useState<{name:string;n:number;total:number}|null>(null),[changingDoc,setChangingDoc]=useState('');
 const [phoneRequests,setPhoneRequests]=useState<React.ContextType<typeof PhoneRequests>>({});
 useEffect(()=>extListen<PhoneEvent>('phone',ev=>{if(ev.kind==='ask'||ev.kind==='capture')setPhoneRequests(prev=>({...prev,[ev.callId||ev.requestId]:ev}));}),[]);
 const incomingChats=useRef(new Set<string>()),historyLoaded=useRef(false);
 historyLoaded.current=historyReady;
 useEffect(()=>{if(historyReady)incomingChats.current.clear();},[historyReady]);
 useEffect(()=>extListen<PhoneIncomingTask>('phone',ev=>{
  if(ev.kind!=='newTask'||streams.current.has(ev.taskId)||incomingChats.current.has(ev.chatId)||historyRef.current.some(c=>c.id===ev.chatId))return;
  if(!historyLoaded.current)incomingChats.current.add(ev.chatId);
  const now=Date.now(),parts=ev.message.content;
  const content=ev.prompt??(typeof parts==='string'?parts:parts.filter(p=>p.type==='text').map(p=>p.text||'').join('\n'));
  const images:Attachment[]=typeof parts==='string'?[]:parts.flatMap(p=>{
   const data=p.image_url?.url,mime=data?.match(/^data:(image\/[\w.+-]+);base64,/i)?.[1];
   return p.type==='image_url'&&data&&mime?[{id:uid(),kind:'image' as const,name:'手机图片',mime,data,size:Math.floor((data.length-data.indexOf(',')-1)*3/4)}]:[];
  });
  let imageIndex=0;
  const files=ev.attachments?.map(a=>a.kind==='image'?{...a,data:images[imageIndex++]?.data}:a)??images;
  const answer:Message={id:ev.taskId+'-answer',role:'assistant',content:'',model:ev.model,createdAt:now};
  const {autodebug,...otherExt}=ev.ext||{};
  let ext:Chat['ext']=ev.ext&&otherExt;
  if(autodebug){
   const {observe}=autodebug;
   ext={...otherExt,autodebug:typeof observe==='string'?{...autodebug,observe}:withObservation(autodebug,observe)};
  }
  const task:Chat={id:ev.chatId,kind:ev.taskKind??'chat',ext,title:ev.title,titleSource:'fallback',provider:ev.provider,model:ev.model,
   // 这次请求实际按手机回执执行。电脑继续对话时，逐项确认不能继承前一个会话的完全权限。
   ...(ev.permission&&{phonePermission:ev.permission,permissionMode:ev.permission==='ask'?'readonly':ev.permission}),
   workspaceId:ev.workspaceId,updatedAt:now,messages:[{id:ev.taskId+'-user',role:'user',content,createdAt:now,...(files.length?{attachments:files}:{})},answer]};
  setChats(list=>[task,...list]);
  beginAnswer(ev.taskId,ev.chatId,answer.id);
 }),[]);
 // 电脑新建的调试会话也可在手机查看。硬件记录按调试 ID 保存，遥控和流事件使用本轮请求 ID。
 const trackedDebug=useRef(new WeakSet<Stream>());
 useEffect(()=>{
  for(const stream of streams.current.values()){
   const setup=chats.find(c=>c.id===stream.chatId)?.ext?.autodebug;
   if(!setup||trackedDebug.current.has(stream))continue;
   trackedDebug.current.add(stream);
   void extInvoke('phone.trackDebug',{id:stream.id,autodebug:setup}).catch(()=>{trackedDebug.current.delete(stream);});
  }
 },[chats]);
 const [draftId,setDraftId]=useState(uid);
 const [providers,setProviders]=useState<Provider[]>([]),[provId,setProvIdRaw]=useState(()=>localStorage.getItem('startide-provider')||''),[model,setModelRaw]=useState(()=>localStorage.getItem('startide-model')||''),[modelLoading,setModelLoading]=useState(true),[modelError,setModelError]=useState(''),[provPage,setProvPage]=useState<{edit?:string}|null>(()=>{const q=isDemo?new URLSearchParams(location.search).get('prov'):null;return q?{edit:q==='list'?undefined:q}:null;}),[browse,setBrowse]=useState('');
 const provider=providers.find(p=>p.id===provId);
 const models=(provider?.models||[]).filter(isChatModel);
 const browseP=providers.find(p=>p.id===browse)||provider;
 const setModel=(m:string)=>{setModelRaw(m);localStorage.setItem('startide-model',m);};
 const caps=capsOf(provider,model);
 // 思考深度按「接入+模型」记住；空字符串=不传，用服务商默认
 const [efforts,setEfforts]=useState<Record<string,string>>(()=>{try{return JSON.parse(localStorage.getItem('startide-effort')||'{}');}catch{return {};}});
 const effortKey=provId+'::'+model,effort=caps.reasoning&&caps.efforts.includes(efforts[effortKey]||'')?efforts[effortKey]:'';
 const setEffort=(e:string)=>setEfforts(m=>{const n={...m,[effortKey]:e};localStorage.setItem('startide-effort',JSON.stringify(n));return n;});
 const [me,setMeRaw]=useState<Me>(loadMe);const setMe=(m:Me)=>{setMeRaw(m);saveMe(m);};
 const [searchCfg,setSearchCfg]=useState<SearchConfig|null>(null),[searchOn,setSearchOnRaw]=useState(()=>localStorage.getItem('startide-search-on')==='1'),[searchPage,setSearchPage]=useState(()=>isDemo&&new URLSearchParams(location.search).has('searchpage'));
 const setSearchOn=(b:boolean)=>{setSearchOnRaw(b);localStorage.setItem('startide-search-on',b?'1':'0');};
 const [notifyOn,setNotifyOn]=useState(false);
 const [speaking,setSpeaking]=useState(''),[speakVisible,setSpeakVisible]=useState(true);
 const [cacheSize,setCacheSize]=useState<{web:number;temp:number}|null>(null),[cacheOpen,setCacheOpen]=useState(false),[exportOpen,setExportOpen]=useState(false),[importOpen,setImportOpen]=useState(false),[profileStart,setProfileStart]=useState<'phone'|'archived'|'compact'|undefined>(undefined);
 const refreshCache=()=>{setCacheSize(null);void api.getCacheSize().then(setCacheSize).catch(()=>setCacheSize({web:0,temp:0}));};
 /** 完成通知开关：打开时没有权限就先申请，被拒绝弹回关闭 */
 async function toggleNotify(on:boolean){if(!on){setNotifyOn(false);localStorage.setItem('startide-notify','off');return;}
  try{const r=await api.requestNotify();setNotifyOn(r.enabled);localStorage.setItem('startide-notify',r.enabled?'on':'off');
   if(!r.enabled)notify('需要在系统设置里允许通知',{label:'去设置',fn:()=>void api.openNotifySettings()});else if(!localStorage.getItem('startide-notify-tip')){localStorage.setItem('startide-notify-tip','1');notify('切到后台也会继续生成，写完提醒你');}}catch(e){notify(friendlyError(e));}}
 const [queue,setQueue]=useState<{id:string;chatId:string;text:string;attachments:Attachment[];selection:QueuedSelection}[]>([]);
 const [compacting,setCompacting]=useState(false);
 const [compactPrefs,setCompactPrefs]=useState(loadCompactPrefs),[pluginPage,setPluginPage]=useState(false);
 const compactLocks=useRef(new Set<string>()),autoCompactTried=useRef(new Set<string>());
 const [compactActivity,setCompactActivity]=useState<{chatId:string;current?:number;total?:number}|null>(null);
 const [permissionMenuRequest,setPermissionMenuRequest]=useState(0),[exportScope,setExportScope]=useState<Chat[]|null>(null);
 const [workspaces,setWorkspaces]=useState<Workspace[]>([]),[workspaceId,setWorkspaceId]=useState(()=>localStorage.getItem('startide-workspace')||''),[permissionMode,setPermissionMode]=useState<PermissionMode>(()=>{const mode=localStorage.getItem('startide-permission');return ['ask','readonly','workspace','full','review'].includes(mode||'')?mode as PermissionMode:'workspace';});
 const projects=useDetectedProjects(workspaces),devices=useDeviceStatus(isDesktop);
 const activeWorkspace=workspaces.find(item=>item.id===workspaceId);
 const [computerEnabled,setComputerEnabled]=useState(false);
 useEffect(()=>{if(!desktop)return;const remove=desktop.listen('computerState',value=>setComputerEnabled(value.enabled));void desktop.invoke<{enabled:boolean}>('computer.status').then(value=>setComputerEnabled(value.enabled));return remove;},[]);
 useEffect(()=>{if(isDesktop)void desktop!.invoke<{workspaces:Workspace[]}>('workspace.list').then(result=>setWorkspaces(result.workspaces)).catch(error=>notify(friendlyError(error)));},[]);
 async function chooseWorkspace(keepDraft=false){try{const {workspace}=await desktop!.invoke<{workspace:Workspace|null}>('workspace.choose');if(workspace){setWorkspaces(previous=>previous.some(item=>item.id===workspace.id)?previous:[...previous,workspace]);if(keepDraft)assignWorkspace(workspace.id);else selectWorkspace(workspace.id);}}catch(error){notify(friendlyError(error));}}
 async function renameWorkspace(workspace:Workspace,name:string){const result=await desktop!.invoke<{workspace:Workspace}>('workspace.rename',{id:workspace.id,name});setWorkspaces(previous=>previous.map(item=>item.id===workspace.id?result.workspace:item));}
 async function removeWorkspace(workspace:Workspace){await desktop!.invoke('workspace.remove',{id:workspace.id});setWorkspaces(previous=>previous.filter(item=>item.id!==workspace.id));if(workspaceId===workspace.id){setWorkspaceId('');localStorage.removeItem('startide-workspace');}notify('已从列表删除工作区，文件夹和会话保留');}
 /** 拖入文件夹：有工作区时作为「路径引用」放进输入框（工作区内显示相对路径，工作区外模型可只读访问）；
  * 没有工作区时沿用旧行为——把它加成工作区并切过去，同时在输入框里放上它的引用 */
 function addReferences(paths:{path:string;folder:boolean;size?:number}[],workspacePath?:string){
  setAttachments(previous=>{const have=new Set(previous.filter(a=>a.kind==='reference').map(a=>a.path!.toLowerCase()));const fresh=paths.filter(item=>!have.has(item.path.replace(/[\\/]+$/,'').toLowerCase())).map(item=>referenceAttachment(item.path,item.folder,item.size,workspacePath));const room=Math.max(0,20-previous.filter(a=>a.kind==='reference').length);if(fresh.length>room)notify('每条消息最多引用 20 个路径');return [...previous,...fresh.slice(0,room)];});
  inputRef.current?.focus();
 }
 async function addDroppedFolders(folders:File[]){
  if(activeWorkspace){const paths=folders.map(folder=>desktop?.pathForFile?.(folder)).filter((value):value is string=>!!value);if(!paths.length){notify('无法识别拖入的文件夹');return;}setPanel(null);addReferences(paths.map(path=>({path,folder:true})),activeWorkspace.path);return;}
  const added:Workspace[]=[];for(const folder of folders){const folderPath=desktop?.pathForFile?.(folder);if(!folderPath)continue;const {workspace}=await desktop!.invoke<{workspace:Workspace|null}>('workspace.addPath',{path:folderPath});if(workspace)added.push(workspace);}if(!added.length){notify('无法识别拖入的文件夹，请通过侧边栏添加为工作区');return;}setWorkspaces(previous=>[...previous,...added.filter(item=>!previous.some(old=>old.id===item.id))]);selectWorkspace(added[0].id);addReferences([{path:added[0].path,folder:true}],added[0].path);notify(added.length>1?`已添加 ${added.length} 个工作区，已切换到「${added[0].name}」`:`已切换到工作区「${added[0].name}」`);}
 function assignWorkspace(id:string){setWorkspaceId(id);localStorage.setItem('startide-workspace',id);}
 function selectWorkspace(id:string){assignWorkspace(id);setPluginPage(false);setProvPage(null);void newChat();}
 function setPermissions(mode:ComposerMode){
  // 旧会话类型尚未列出 ask，宿主已支持该值；写盘和发给宿主都要保留所选档位。
  const stored=mode as PermissionMode;setPermissionMode(stored);localStorage.setItem('startide-permission',mode);
  if(currentId)setChats(previous=>previous.map(item=>item.id===currentId?{...item,permissionMode:stored}:item));
 }
 async function pickAttachments(kind:'image'|'document'){setPanel(null);try{if(isDesktop&&!isDemo&&kind==='image'){const files=await pickDesktopFiles(kind);if(files.length)await addFiles(files);}else(kind==='image'?galleryRef:fileRef).current?.click();}catch(error){notify(friendlyError(error));}}
 const openProviderManager=()=>{setPanel(null);setPluginPage(false);setSide(false);setProvPage({});};
 const openPluginManager=()=>{setPanel(null);setProvPage(null);setSide(false);setPluginPage(true);};
 const setProvId=(id:string)=>{setProvIdRaw(id);localStorage.setItem('startide-provider',id);};
 // GPT 型号走「OpenAI 兼容」做工作区任务时，试探中转站是否支持 Responses：支持就提示切换（工具调用之间保留推理）
 const [responsesTip,setResponsesTip]=useState(''),[responsesBusy,setResponsesBusy]=useState(false);
 const responsesDismissed=()=>{try{return JSON.parse(localStorage.getItem('startide-responses-dismiss')||'[]') as string[];}catch{return [];}};
 const openModels=()=>{if(voiceBusy)return;if(chat?.ext?.team){setSetupDialog('editTeam');return;}if(chat?.ext?.autodebug){notify(LOCK_NOTE);return;}if(!providers.length&&!modelLoading){setProvPage({edit:'new'});return;}setSearch('');setBrowse(provId);setPanel('models');};
 const [draft,setDraft]=useState(''),[attachments,setAttachments]=useState<Attachment[]>([]),[attaching,setAttaching]=useState(false),[panel,setPanel]=useState<Panel>(()=>isDemo?(new URLSearchParams(location.search).get('panel') as Panel)||null:null),[search,setSearch]=useState(''),[toast,setToast]=useState('');
 const [live,setLive]=useState<Live>({}),[voiceOpen,setVoiceOpen]=useState(false),[theme,setTheme]=useState(()=>localStorage.getItem('startide-theme')||'system'),[fontSize,setSelectedFont]=useState<string>(()=>loadFont());
 function setFontSize(size:string){saveFont(size);setSelectedFont(size);}
 const [atBottom,setAtBottom]=useState(true),[online,setOnline]=useState(navigator.onLine),[editChat,setEditChat]=useState<Chat|null>(null),[rename,setRename]=useState(''),[deleteChat,setDeleteChat]=useState<Chat|null>(null);
 const [historyError,setHistoryError]=useState('');
 const [previewTabs,setPreviewTabs]=useState<PreviewTab[]>([]),[previewActive,setPreviewActive]=useState(''),[steers,setSteers]=useState<SteerItem[]>([]),steersRef=useRef<SteerItem[]>([]),attachmentImport=useRef<AbortController|null>(null),attachmentEpoch=useRef(0);
 const [drawMode,setDrawMode]=useState(false),[drawPrefs,setDrawPrefsRaw]=useState<DrawPrefs>(loadPrefs),[viewer,setViewer]=useState<{images:GalleryImage[];start:number}|null>(null);
 const setDrawPrefs=(p:DrawPrefs)=>{setDrawPrefsRaw(p);savePrefs(p);};
 const [shownViewer,viewerLeaving]=usePresence(viewer,200);
 const titleJobs=useRef(new Set<string>()),closingRef=useRef(false);
 const historyRef=useRef(chats),userRef=useRef(user),saveRef=useRef<Promise<unknown>>(Promise.resolve()),streams=useRef(new Map<string,Stream>()),byChat=useRef(new Map<string,string>()),locks=useRef(new Set<string>()),scrollRef=useRef<HTMLDivElement>(null),fileRef=useRef<HTMLInputElement>(null),galleryRef=useRef<HTMLInputElement>(null),inputRef=useRef<HTMLTextAreaElement>(null),ownerRef=useRef<number|null>(null);
 historyRef.current=chats;userRef.current=user;
 const chat=chats.find(c=>c.id===currentId),messages=chat?.messages||[];
 // 只有当前会话在生成时才算「生成中」；别的会话在后台照常写完
 const hwTask=useHwTask(chat?.workspaceId?chat?.ext?.autodebug?.taskId:undefined,setChats,chat?.debugRecord);
 const docChatId=currentId||draftId;
 const lastKindChat=useRef<Partial<Record<ChatKind,string>>>({});
 const [noBase,setNoBase]=useState('');
 const liveMsg=live[currentId]?.messageId,generating=!!liveMsg;
 // 不预启动 Claude Code 引擎：用 Claude 模型真正发出第一条消息时才启动，之后在 StarTide 运行期间一直保留
 useEffect(()=>{setResponsesTip('');if(!isDesktop||!desktop||!provider||provider.kind!=='openai'||!workspaceId||!/^(.*\/)?(gpt|o\d|codex|chatgpt)/i.test(model)||responsesDismissed().includes(provider.id))return;let alive=true;const id=provider.id;void desktop.invoke<{supported:boolean}>('providers.responsesSupport',{id,model}).then(result=>{if(alive&&result.supported)setResponsesTip(id);}).catch(()=>{});return()=>{alive=false;};},[provider?.id,provider?.kind,model,workspaceId]);
 async function switchToResponses(){if(!provider||!desktop)return;setResponsesBusy(true);try{const result=await desktop.invoke<{provider:Provider;existed?:boolean}>('providers.cloneAsResponses',{id:provider.id});await reloadProviders();setProvId(result.provider.id);setResponsesTip('');notify(result.existed?'已切换到「'+result.provider.name+'」':'已新建并切换到「'+result.provider.name+'」，原接入保留不变');}catch(error){notify(friendlyError(error));}finally{setResponsesBusy(false);}}
 const turnStart=messages.map(item=>item.role==='user'&&!item.steer).lastIndexOf(true),latestChanges=messages.slice(Math.max(0,turnStart)).reverse().find(item=>item.role==='assistant'&&!!item.changes?.files.length);
 const changeDock=useChangeDock(scrollRef,isDesktop?latestChanges?.id:undefined,latestChanges?.changes);
 const queuedHere=queue.filter(item=>item.chatId===currentId),steersHere=steers.filter(item=>item.chatId===currentId);
 const lastDraw=[...messages].reverse().find(m=>m.role==='assistant'&&(m.draw?.image||!m.draw));
 const baseImg=drawMode&&lastDraw?.draw?.image&&lastDraw.id!==noBase&&canEdit(drawPrefs.model)?lastDraw:undefined;
 const [side,setSide]=useState(false),[sideDrag,setSideDrag]=useState<number|null>(null);
 // 宽屏（>800，侧栏常驻）：不用侧滑层；侧栏宽度可拖动，存在 startide-side-w
 const [railWide,setRailWide]=useState(()=>matchMedia('(min-width:1101px)').matches);
 useEffect(()=>{const m=matchMedia('(min-width:1101px)');const update=()=>setRailWide(m.matches);m.addEventListener('change',update);return()=>m.removeEventListener('change',update);},[]);
 const [wide,setWide]=useState(()=>typeof window!=='undefined'&&matchMedia('(min-width:801px)').matches);
 useEffect(()=>{const m=matchMedia('(min-width:801px)');const f=()=>{setWide(m.matches);if(m.matches){setSide(false);setSideDrag(null);}};m.addEventListener('change',f);return()=>m.removeEventListener('change',f);},[]);
 const [railWidth,setRailWidth]=useState(44);
 const sideRef=useRef<{x:number;y:number;t:number;base:number;axis:''|'x'|'y'}|null>(null);
 const [consent,setConsent]=useState(()=>!!localStorage.getItem('startide-consent')||(isDemo&&!new URLSearchParams(location.search).has('consent'))),[legal,setLegal]=useState<'privacy'|'agreement'|null>(null);
 const [toastAct,setToastAct]=useState<{label:string;fn:()=>void}|null>(null);
 const notify=(s:string,act?:{label:string;fn:()=>void})=>{setToast(s);setToastAct(act||null);};
 const updater=useUpdater(notify);
 const [updateInstallPrompt,setUpdateInstallPrompt]=useState(false);useBack(updateInstallPrompt,()=>setUpdateInstallPrompt(false));
 const installUpdate=(confirmed=false)=>{if(!confirmed&&(Object.keys(live).length>0||queue.length>0||compacting||attaching)){setUpdateInstallPrompt(true);return;}setUpdateInstallPrompt(false);void updater.install(confirmed).catch(error=>{if(/中断当前任务/.test(String(error)))setUpdateInstallPrompt(true);else notify(friendlyError(error));});};
 const updateDialog=updater.info&&<UpdateDialog key={updater.info.latestCode} info={updater.info} onLater={updater.later} onClose={updater.close}/>;
 const [voiceBusy,setVoiceBusy]=useState(false);
 const nearBottomRef=useRef(true),lastScrollTopRef=useRef(0);
 // 恢复「跟随到底部」：发送、切换会话、点「回到底部」时用；ref 与 state 一起设，避免两者不一致
 const stickBottom=()=>{nearBottomRef.current=true;setAtBottom(true);};
 const [kbOpen,setKbOpen]=useState(false);
 const [editing,setEditing]=useState<string|null>(null);
 const voiceBusyChanged=useCallback((busy:boolean)=>setVoiceBusy(busy),[]);
 const [shownPanel,panelLeaving]=usePresence(panel),[shownToast,toastLeaving]=usePresence(toast||null,200),[shownProv,provLeaving]=usePresence(provPage,240),[shownSearch,searchLeaving]=usePresence(searchPage||null,240),[licPage,setLicPage]=useState(()=>isDemo&&new URLSearchParams(location.search).has('licenses')),[shownLic,licLeaving]=usePresence(licPage||null,240),[shownDelete,deleteLeaving]=usePresence(deleteChat,200),[shownEdit,editLeaving]=usePresence(editChat,200);
 useEffect(()=>{if(!toast)return;const t=setTimeout(()=>{setToast('');setToastAct(null);},toastAct?4000:3000);return()=>clearTimeout(t);},[toast,toastAct]);
 useEffect(()=>{document.documentElement.dataset.font=fontSize;},[fontSize]);
 // 系统栏后面的窗口底色跟着页面走（看图页黑色，否则主题背景），避免旧 WebView 上导航条/平板任务栏那块露白
 useEffect(()=>{if(!isNative)return;const t=setTimeout(()=>{const el=shownViewer?null:document.querySelector('.app-shell');const rgb=el?getComputedStyle(el).backgroundColor:'rgb(0, 0, 0)';const m=rgb.match(/\d+/g);if(!m||m.length<3)return;const hex='#'+m.slice(0,3).map(n=>(+n).toString(16).padStart(2,'0')).join('');void api.setBackdrop({color:hex}).catch(()=>{});},shownViewer?0:260);return()=>clearTimeout(t);},[!!shownViewer,theme]);
 useEffect(()=>{const media=matchMedia('(prefers-color-scheme: dark)');const update=()=>document.documentElement.dataset.theme=theme==='system'?(media.matches?'dark':'light'):theme;update();media.addEventListener('change',update);localStorage.setItem('startide-theme',theme);return()=>media.removeEventListener('change',update);},[theme]);
 useEffect(()=>{const fn=()=>setOnline(navigator.onLine);window.addEventListener('online',fn);window.addEventListener('offline',fn);return()=>{window.removeEventListener('online',fn);window.removeEventListener('offline',fn);};},[]);
 async function bootstrap(){setBoot(true);setBootError('');try{if(!isNative&&!isDemo){setBoot(false);return;}const result=await api.restore();if(result.user)setUser(result.user);}catch(e){setBootError(friendlyError(e));}finally{setBoot(false);}}
 useEffect(()=>{void bootstrap();},[]);
 useEffect(()=>{if(!user)return;let active=true;setHistoryReady(false);setChats(list=>list.filter(c=>incomingChats.current.has(c.id)));setCurrentId('');setHistoryError('');ownerRef.current=user.id;
 api.loadHistory({userId:user.id}).then(({history})=>{if(active){const c=history?.version===1&&Array.isArray(history.chats)?normalizeChats(history.chats):[];setChats(list=>{
  const incoming=list.filter(chat=>incomingChats.current.has(chat.id));
  return [...incoming,...c.filter(chat=>!incoming.some(live=>live.id===chat.id))];
 });savedRef.current=new Map(c.map(x=>[x.id,x]));setHistoryReady(true);}}).catch(e=>{if(active){setHistoryError('读取本机会话失败：'+friendlyError(e));setHistoryReady(false);}});
 return()=>{active=false;ownerRef.current=null;};},[user?.id]);
 async function reloadProviders(){try{const {providers:list}=await api.listProviders();setProviders(list);setModelError('');}catch(e){setModelError('读取 API 接入失败：'+friendlyError(e));}finally{setModelLoading(false);}}
 useEffect(()=>{if(user)void reloadProviders();},[user?.id]);
 useEffect(()=>{let h:{remove:()=>Promise<void>}|undefined,alive=true;void api.addListener('tts',e=>{setSpeaking(cur=>e.state==='start'?e.id:cur===e.id?'':cur);if(e.state==='error')notify('朗读失败，请检查 Windows 语音包和音频设备。');}).then(x=>{if(alive)h=x;else void x.remove();}).catch(()=>{});return()=>{alive=false;void h?.remove();};},[]);
 // 正在朗读的消息滚出屏幕或不在当前对话时，顶部浮出「正在朗读 ■ 停止」
 useEffect(()=>{if(!speaking){setSpeakVisible(true);return;}const el=document.getElementById('msg-'+speaking);if(!el){setSpeakVisible(false);return;}const io=new IntersectionObserver(([e])=>setSpeakVisible(e.isIntersecting),{root:scrollRef.current});io.observe(el);return()=>io.disconnect();},[speaking,currentId,messages.length]);
 useEffect(()=>{if(!user)return;void api.getSearch().then(({config})=>setSearchCfg(config)).catch(()=>{});void api.notifyStatus().then(r=>setNotifyOn(r.enabled&&localStorage.getItem('startide-notify')!=='off')).catch(()=>{});},[user?.id]);
 useEffect(()=>{if(panel==='settings')void api.notifyStatus().then(r=>setNotifyOn(r.enabled&&localStorage.getItem('startide-notify')!=='off')).catch(()=>{});},[panel]);
 // 排队的消息：本轮结束后按顺序发出
 useEffect(()=>{if(closingRef.current||generating||compacting||!historyReady||!online||attaching||locks.current.has(currentId)||compactLocks.current.has(currentId))return;const next=queue.find(item=>item.chatId===currentId),nextProvider=providers.find(item=>item.id===next?.selection.providerId);if(!next||!nextProvider||!nextProvider.models.includes(next.selection.model))return;setQueue(previous=>previous.filter(item=>item.id!==next.id));void send(false,undefined,next.text,next.attachments,next.selection);},[currentId,generating,compacting,queue,historyReady,online,attaching,providers]);
 // 当前接入被删、或它的模型列表里没有当前模型了：换成一个还能用的
 useEffect(()=>{if(modelLoading||!providers.length)return;
  const pinned=chat?.ext?.team?.main||(chat?.ext?.autodebug&&chat.provider?{provider:chat.provider,model:chat.model}:undefined);
  if(pinned){setProvId(pinned.provider);setModel(pinned.model);setModelError(providers.some(p=>p.id===pinned.provider&&p.models.includes(pinned.model))?'':'搭配里的模型已移除，请恢复接入或新建对话');return;}
  if(!historyReady)return;
  let p=provider;if(!p){
   const recent=[...historyRef.current].sort((a,b)=>b.updatedAt-a.updatedAt).find(c=>isChatModel(c.model)&&providers.some(x=>x.id===c.provider&&x.models.includes(c.model)));
   p=providers.find(x=>x.id===recent?.provider)||providers.find(x=>x.models.some(isChatModel))||providers[0];setProvId(p.id);
   if(recent){setModel(recent.model);setModelError('');return;}
  }
  const list=p.models.filter(isChatModel);if(!list.includes(model))setModel(list[0]||'');
  setModelError(list.length?'':`「${p.name}」还没有聊天模型，点这里去添加`);
 },[providers,provId,modelLoading,historyReady,chat?.id,chat?.ext?.team?.main.model,chat?.ext?.team?.main.provider]);

 useEffect(()=>{
  if(!desktop||modelLoading||!historyReady)return;
  const recent=[...historyRef.current].sort((a,b)=>b.updatedAt-a.updatedAt).find(c=>isChatModel(c.model)&&providers.some(p=>p.id===c.provider&&p.models.includes(c.model)));
  void extInvoke('phone.setChatModel',{provider:provId,model,...(recent&&{recent:{provider:recent.provider,model:recent.model}})}).catch(()=>{});
 },[providers,provId,model,modelLoading,historyReady]);
 const savedRef=useRef(new Map<string,Chat>()),saveTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 /** 只把有改动的会话交给原生层存（各存一个加密文件）；删掉的会话一并删文件 */
 function persistNow(){const owner=userRef.current?.id;if(owner===undefined||!historyLoaded.current||ownerRef.current!==owner)return;const cur=historyRef.current,prev=savedRef.current;
  const changed=cur.filter(c=>prev.get(c.id)!==c),removed=[...prev.keys()].filter(id=>!cur.some(c=>c.id===id));if(!changed.length&&!removed.length)return;
  savedRef.current=new Map(cur.map(c=>[c.id,c]));
  saveRef.current=saveRef.current.catch(()=>{}).then(()=>api.saveChats({userId:owner,chats:changed,removed,order:cur.map(c=>c.id)})).catch(e=>{savedRef.current=prev;notify('会话保存失败：'+friendlyError(e));});}
 function saveSoon(){clearTimeout(saveTimer.current);saveTimer.current=setTimeout(persistNow,600);}
 useEffect(()=>{if(!user||!historyReady||ownerRef.current!==user.id)return;if(byChat.current.size)return;saveSoon();},[chats,historyReady,user?.id]);
 // 键盘开合：原生用 Keyboard 插件事件，网页预览用可视区高度判断
 useEffect(()=>{if(isDesktop)return;let off:(()=>void)|undefined;
  if(isAndroid){void import('@capacitor/keyboard').then(async({Keyboard})=>{const a=await Keyboard.addListener('keyboardWillShow',()=>setKbOpen(true));const b=await Keyboard.addListener('keyboardWillHide',()=>setKbOpen(false));off=()=>{void a.remove();void b.remove();};}).catch(()=>{});}
  else{const vv=window.visualViewport;const base=window.innerHeight;const f=()=>setKbOpen(!!vv&&vv.height<base*0.75);vv?.addEventListener('resize',f);off=()=>vv?.removeEventListener('resize',f);}
  return()=>off?.();},[]);
 // 打开对话直接定位到最底部；图片等内容后加载撑高页面时，只要用户还停在底部就继续贴底
 useEffect(()=>{const el=scrollRef.current;if(!el)return;nearBottomRef.current=true;setAtBottom(true);
  let pinnedHeight=-1;const pin=(force?:boolean)=>{if(!nearBottomRef.current)return;const h=el.scrollHeight;if(!force&&h<=pinnedHeight)return;pinnedHeight=h;el.scrollTop=h;};
  pin(true);const raf=requestAnimationFrame(()=>pin(true));
  const onLoad=(e:Event)=>{if((e.target as HTMLElement).tagName==='IMG')pin();};
  el.addEventListener('load',onLoad,true);
  const inner=el.firstElementChild;const ro=inner?new ResizeObserver(()=>pin()):null;if(inner&&ro)ro.observe(inner);
  return()=>{cancelAnimationFrame(raf);el.removeEventListener('load',onLoad,true);ro?.disconnect();};
 },[currentId]);
 // 键盘弹出或输入框变高时聊天区会变矮：原本停在底部就跟着贴底，让最新消息留在输入框上方
 useEffect(()=>{const el=scrollRef.current;if(!el)return;nearBottomRef.current=true;let h=el.clientHeight;const ro=new ResizeObserver(()=>{const nh=el.clientHeight;if(nh<h&&nearBottomRef.current)el.scrollTop=el.scrollHeight;h=nh;});ro.observe(el);return()=>ro.disconnect();},[currentId]);
 useEffect(()=>{const el=scrollRef.current;if(el&&atBottom&&nearBottomRef.current)el.scrollTo({top:el.scrollHeight,behavior:'instant'});},[messages.at(-1)?.content,messages.at(-1)?.reasoning,messages.length,atBottom,generating]);
 useEffect(()=>{let mounted=true;let handle:{remove:()=>Promise<void>}|undefined;void api.addListener('stream',ev=>{const s=streams.current.get(ev.id);if(!s||s.done)return;if(typeof ev.paused==='boolean')setLive(l=>l[s.chatId]?.id===s.id?{...l,[s.chatId]:{...l[s.chatId],paused:ev.paused}}:l);if(ev.steered)applySteered(s,ev.steered.steerId);if(ev.changes)updateMessage(s.chatId,s.messageId,message=>({...message,changes:ev.changes}));if(ev.replace){s.pt='';s.pr='';const replacement=ev.replace;updateMessage(s.chatId,s.messageId,message=>({...message,...replacement}));}if(ev.summary){const summary=ev.summary;setChats(chats=>chats.map(chat=>chat.id===s.chatId&&chat.messages.some(message=>message.id===summary.upto)?{...chat,summary}:chat));}if(ev.compaction)updateMessage(s.chatId,s.messageId,message=>({...message,compaction:ev.compaction}));if(ev.runStatus)updateMessage(s.chatId,s.messageId,message=>({...message,runStatus:ev.runStatus}));if(ev.usage)updateMessage(s.chatId,s.messageId,message=>({...message,usage:ev.usage}));if(ev.engine)updateMessage(s.chatId,s.messageId,message=>({...message,engine:ev.engine}));if(ev.context){const context=ev.context;updateMessage(s.chatId,s.messageId,message=>({...message,context}));}if(ev.tool){const tool=ev.tool;flush(s);updateMessage(s.chatId,s.messageId,m=>{const list=m.tools||[],old=list.find(item=>item.callId===tool.callId);return {...m,tools:old?list.map(item=>item.callId===tool.callId?{...old,...tool,at:old.at}:item):[...list,{...tool,at:m.content.length}]};});}if(ev.line)s.decoder.push(ev.line);if(ev.error){s.error=ev.error;finishStream(s);}else if(ev.done){s.decoder.finish();finishStream(s);}}).then(h=>{if(!mounted)void h.remove();else handle=h;}).catch(()=>{});return()=>{mounted=false;void handle?.remove();};},[]);
 useEffect(()=>{if(!isDesktop)return;const key=(event:KeyboardEvent)=>{if(event.key==='Escape')handleBack();if(event.ctrlKey&&event.key.toLowerCase()==='n'){event.preventDefault();beginNew();}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[kind,workspaceId,historyReady]);
 const exitAt=useRef(0);
 useEffect(()=>{if(!isAndroid)return;let cleanup:(()=>void)|undefined;void import('@capacitor/app').then(async({App})=>{const listener=await App.addListener('backButton',()=>{
  if(handleBack())return;
  const now=Date.now();if(now-exitAt.current<2000){void App.minimizeApp();exitAt.current=0;return;}
  exitAt.current=now;notify('再按一次退出');});cleanup=()=>void listener.remove();});return()=>cleanup?.();},[]);
 useBack(side,()=>setSide(false));
 useBack(voiceOpen,()=>setVoiceOpen(false));
 useBack(drawMode,()=>setDrawMode(false));
 useBack(!!editing,()=>{setEditing(null);setDraft('');setAttachments([]);});
 useBack(!!panel&&panel!=='settings',()=>setPanel(null));
 useBack(!!viewer,()=>setViewer(null));
 useBack(!!provPage,()=>setProvPage(null));
 useBack(searchPage,()=>setSearchPage(false));
 useBack(pluginPage,()=>setPluginPage(false));
 useBack(!!deleteChat,()=>setDeleteChat(null));
 useBack(!!editChat,()=>setEditChat(null));
 useEffect(()=>{if(Object.keys(live).length||compacting||!user||!historyReady)return;const pending=chats.find(c=>!c.titleSource&&!titleJobs.current.has(c.id)&&c.messages.some(m=>m.role==='assistant'&&m.content&&!m.error&&!m.interrupted));if(!pending)return;titleJobs.current.add(pending.id);const owner=user.id;const samples=pending.messages.filter(m=>m.content).slice(0,2).map(m=>({role:m.role,content:m.content.slice(0,1800)}));void (pending.provider?api.summarize({provider:pending.provider,model:pending.model,messages:samples}):Promise.reject(new Error('no provider'))).then(({title})=>{if(userRef.current?.id===owner)setChats(cs=>cs.map(c=>c.id===pending.id&&c.titleSource!=='manual'?{...c,title:title.trim().slice(0,40)||c.title,titleSource:'auto'}:c));}).catch(error=>{if(/TITLE_DEFERRED/.test(String(error))){titleJobs.current.delete(pending.id);return;}if(userRef.current?.id===owner)setChats(cs=>cs.map(c=>c.id===pending.id&&!c.titleSource?{...c,titleSource:'fallback'}:c));});},[live,compacting,chats,user?.id,historyReady]);
 useEffect(()=>{if(!user||!historyReady)return;const hidden=()=>{if(document.hidden)persistNow();};document.addEventListener('visibilitychange',hidden);return()=>document.removeEventListener('visibilitychange',hidden);},[user?.id,historyReady]);
 useEffect(()=>{const host=desktop;if(!host)return;const removeCanceled=host.listen('closeCanceled',()=>{closingRef.current=false;setQueue(previous=>[...previous]);});const removeClosing=host.listen('closing',()=>{void(async()=>{
  closingRef.current=true;
  clearTimeout(saveTimer.current);
  flushSync(()=>{for(const stream of streams.current.values()){flush(stream);updateMessage(stream.chatId,stream.messageId,message=>({...message,interrupted:true}));void api.cancel({id:stream.id});}});
  try{await saveRef.current;if(historyReady)await api.saveHistory({userId:userRef.current?.id||0,history:{version:1,chats:historyRef.current}});await host.invoke('desktop.readyToClose');}
  catch(error){await host.invoke('desktop.readyToClose',{error:friendlyError(error)});}
 })();});return()=>{removeClosing();removeCanceled();};},[historyReady]);
 function updateMessage(chatId:string,messageId:string,fn:(m:Message)=>Message){setChats(cs=>cs.map(c=>c.id===chatId?{...c,messages:c.messages.map(m=>m.id===messageId?fn(m):m),updatedAt:Date.now()}:c));}
 function flush(s:Stream){if(s.timer){clearTimeout(s.timer);s.timer=undefined;}if(!s.pt&&!s.pr)return;const t=s.pt,r=s.pr;s.pt='';s.pr='';updateMessage(s.chatId,s.messageId,m=>({...m,content:m.content+t,reasoning:(m.reasoning||'')+r}));}
 function push(s:Stream,t:string,r:string){s.pt+=t;s.pr+=r;if(!s.timer)s.timer=setTimeout(()=>{s.timer=undefined;flush(s);},50);}
 function beginAnswer(id:string,chatId:string,messageId:string){
 const stream:Stream={id,chatId,messageId,done:false,pt:'',pr:'',decoder:new StreamDecoder(delta=>{const s=streams.current.get(id);if(!s||s.done)return;if(delta.error){s.error=delta.error;void api.cancel({id});finishStream(s);return;}if(delta.text||delta.reasoning)push(s,delta.text||'',delta.reasoning||'');})};begin(stream);
  return stream;
 }
 function begin(s:Stream){streams.current.set(s.id,s);byChat.current.set(s.chatId,s.id);locks.current.add(s.chatId);setLive(l=>({...l,[s.chatId]:{id:s.id,messageId:s.messageId}}));}
 function end(s:Stream){flush(s);const finished=Date.now();
  const taskId=historyRef.current.find(c=>c.id===s.chatId)?.ext?.autodebug?.taskId;
  if(taskId)clearProposal(taskId);
  setChats(list=>list.map(c=>{const setup=c.id===s.chatId&&c.ext?.autodebug;if(!setup)return c;const start=c.messages.find(m=>m.id===s.messageId)?.createdAt||finished;return {...c,ext:{...c.ext,autodebug:{...setup,elapsedMs:(setup.elapsedMs||0)+Math.max(0,finished-start)}}};}));s.done=true;releaseSteers(s.id);streams.current.delete(s.id);if(byChat.current.get(s.chatId)===s.id)byChat.current.delete(s.chatId);locks.current.delete(s.chatId);setLive(l=>{if(l[s.chatId]?.id!==s.id)return l;const n={...l};delete n[s.chatId];return n;});saveSoon();}
 function finishStream(s:Stream){if(s.done)return;end(s);if(isDesktop&&!s.error&&localStorage.getItem('startide-notify')!=='off')void desktop?.invoke('desktop.notify',{title:'StarTide · 回答完成',body:historyRef.current.find(c=>c.id===s.chatId)?.title||'对话已生成'});updateMessage(s.chatId,s.messageId,m=>({...m,error:s.error||(!m.content&&!m.reasoning&&!m.draw?'模型未返回内容，请重试或更换模型。':undefined)}));}

 // ===== 侧边预览（多标签） =====
 const previewShown=previewTabs.length>0&&!provPage&&!pluginPage&&panel!=='settings';
 const showReports=!previewShown&&!provPage&&!pluginPage&&panel!=='settings';
 const showDebug=!!chat?.ext?.autodebug&&debugPanel&&showReports;
 const showTeam=kind==='team'&&!!chat?.ext?.team&&teamPanel&&showReports;
 const panels=usePanelLayout(previewShown?'preview':showDebug?'report':showTeam?'team':null,railWidth);
 const sideW=panels.listWidth;
 useEffect(()=>{if(isDesktop){setDebugPanel(panels.reportFits);setTeamPanel(panels.reportFits);}},[panels.reportFits]);
 useEffect(()=>{if(panels.listDocked)setSide(false);},[panels.listDocked]);
 const openReportPhoto=(src:string,alt:string)=>setViewer({images:[{id:'debug-photo',src,alt}],start:0});
 function openTab(tab:PreviewTab){setPreviewTabs(ts=>{const at=ts.findIndex(t=>t.id===tab.id);if(at>=0){const n=[...ts];n[at]=tab;return n;}const n=[...ts,tab];return n.length>12?n.slice(-12):n;});setPreviewActive(tab.id);}
 function updateTab(id:string,patch:Partial<Extract<PreviewTab,{kind:'file'}>>){setPreviewTabs(ts=>ts.map(t=>t.id===id&&t.kind==='file'?{...t,...patch}:t));}
 function closeTab(id:string){const i=previewTabs.findIndex(t=>t.id===id);const n=previewTabs.filter(t=>t.id!==id);setPreviewTabs(n);if(previewActive===id||!n.some(t=>t.id===previewActive))setPreviewActive(n[Math.min(Math.max(i,0),n.length-1)]?.id||'');}
 function previewAttachment(a:Attachment){if(a.doc?.docId||a.doc&&attachments.includes(a)){setPageSelection({chatId:docChatId,files:[a],page:1,editable:attachments.includes(a)});return;}if(a.kind==='image'&&a.data){setViewer({images:[{id:a.id,src:a.data,alt:a.name}],start:0});return;}const doc:PreviewDoc={name:a.name,size:a.size,mime:a.mime,text:a.text,blob:sourceOf(a.id)};openTab({id:'att:'+a.id,kind:'file',title:a.name,origin:'attachment',doc});}
 function openImageTab(img:GalleryImage){const mime=img.src.startsWith('data:')?img.src.slice(5,img.src.indexOf(';')):'image/png';const ext=(mime.split('/')[1]||'png').replace('jpeg','jpg').replace('svg+xml','svg');const name=/\.(png|jpe?g|webp|gif|bmp)$/i.test(img.alt)?img.alt:(img.alt||'图片').slice(0,40)+'.'+ext;openTab({id:'img:'+img.id,kind:'file',title:name,origin:'attachment',doc:{name,size:Math.round(img.src.length*.75),mime,dataUrl:img.src}});}
 async function openWorkspaceFile(path:string,ws?:string){
  const workspace=ws||chat?.workspaceId||workspaceId;if(!desktop)return;
  if(!workspace){notify('这段对话没有关联工作区，无法读取文件');return;}
  const norm=path.split(String.fromCharCode(92)).join('/');const id='ws:'+workspace+':'+norm.toLowerCase();const title=norm.split('/').filter(Boolean).pop()||norm;
  openTab({id,kind:'file',title,origin:'workspace',workspaceId:workspace,path,loading:true});
  try{const r=await desktop.invoke<{name:string;path:string;size:number;modifiedAt:number;data:Uint8Array}>('workspace.preview',{id:workspace,path});updateTab(id,{loading:false,error:undefined,title:r.name,path:r.path,doc:{name:r.name,size:r.size,path:r.path,modifiedAt:r.modifiedAt,blob:new Blob([new Uint8Array(r.data)])}});}
  catch(e){updateTab(id,{loading:false,doc:undefined,error:friendlyError(e).replace(/^Error invoking remote method '[^']+': (Error: )?/,'')});}
 }
 async function openLocalPreview(){try{const files=await pickDesktopFiles('preview');for(const f of files)openTab({id:'local:'+uid(),kind:'file',title:f.name,origin:'local',doc:{name:f.name,size:f.size,mime:f.type,blob:f}});}catch(e){notify(friendlyError(e));}}
 function openChangesTab(messageId:string){if(messageId===latestChanges?.id)changeDock.markRead();const c=messages.find(item=>item.id===messageId)?.changes;openTab({id:'chg:'+messageId,kind:'changes',title:c&&c.files.some(file=>!file.unavailable)?`变更 +${c.added} -${c.removed}`:'变更',chatId:currentId,messageId});}
 function dataBytes(src:string){const i=src.indexOf(',');const meta=src.slice(5,i),body=src.slice(i+1);if(/;base64$/.test(meta)){const bin=atob(body);const out=new Uint8Array(bin.length);for(let k=0;k<bin.length;k++)out[k]=bin.charCodeAt(k);return {bytes:out,mime:meta.replace(/;base64$/,'')};}return {bytes:new TextEncoder().encode(decodeURIComponent(body)),mime:meta.split(';')[0]};}
 async function openBytes(name:string,src?:string|Blob,text?:string){
  try{let bytes:Uint8Array,mime='';
   if(src instanceof Blob){bytes=new Uint8Array(await src.arrayBuffer());mime=src.type;}
   else if(typeof src==='string'&&src.startsWith('data:')){const d=dataBytes(src);bytes=d.bytes;mime=d.mime;}
   else if(text!==undefined)bytes=new TextEncoder().encode(text);
   else{notify('没有可打开的文件数据');return;}
   let file=name.slice(0,80);if(!extOf(file)||(src&&typeof src==='string'&&!/\.(png|jpe?g|webp|gif|bmp)$/i.test(file))){const ext=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/bmp':'bmp'} as Record<string,string>)[mime];if(ext)file=(file||'StarTide').slice(0,60)+'.'+ext;else if(!extOf(file))file=(file||'StarTide')+'.txt';}
   await desktop?.invoke('desktop.openTempFile',{name:file,data:bytes});
  }catch(e){notify(friendlyError(e).replace(/^Error invoking remote method '[^']+': (Error: )?/,''));}
 }
 function tabOpenExternal(tab:Extract<PreviewTab,{kind:'file'}>){
  if(tab.origin==='workspace'&&tab.workspaceId&&tab.path){void desktop?.invoke<{opened:boolean}>('workspace.open',{id:tab.workspaceId,path:tab.path}).then(r=>{if(!r?.opened)notify('此类文件不直接运行，已在资源管理器中显示');}).catch(e=>notify(friendlyError(e)));return;}
  const doc=tab.doc;if(!doc)return;
  if(doc.blob){void openBytes(doc.name,doc.blob);return;}
  if(doc.dataUrl){void openBytes(doc.name,doc.dataUrl);return;}
  if(doc.text!==undefined)void openBytes(/\.(pdf|docx)$/i.test(doc.name)?doc.name+'.txt':doc.name,undefined,doc.text);
 }
 function commentImage(img:GalleryImage,text:string,marked?:string,mask?:string|null){
  // 有标注：按改图处理(与手机端一致，标注保存提示也是这么承诺的)；没标注才是带图问聊天模型
  if(marked){if(generating){notify('请等当前任务完成后再修改图片');return;}setViewer(null);setTimeout(()=>void drawSend(text,undefined,{source:img.src,mask:mask??null,marked,refs:[]}),220);return;}
  const data=img.src;const a:Attachment={id:uid(),name:(img.alt||'图片').slice(0,40),kind:'image',mime:data.slice(5,data.indexOf(';'))||'image/png',size:Math.round(data.length*.75),data};setViewer(null);if(generating&&isDesktop&&!drawMode){void steerRun(text,[a],{providerId:provId,model,effort});return;}if(generating){setQueue(q=>[...q,{id:uid(),chatId:currentId,text,attachments:[a],selection:{providerId:provId,model,effort}}]);notify('已排队，本轮回答结束后发送');return;}setTimeout(()=>void send(false,undefined,text,[a]),220);}
 function editImage(img:GalleryImage,prompt:string,mask:string|null,marked?:string,note?:string){if(generating){notify('请等当前任务完成后再修改图片');return;}setViewer(null);setTimeout(()=>void drawSend(prompt,undefined,{source:img.src,mask,marked:marked||img.src,refs:[],note}),220);}
 // ===== 运行中补充指示（引导） =====
 function removeSteer(id:string){steersRef.current=steersRef.current.filter(x=>x.id!==id);setSteers(steersRef.current);}
 /** 任务结束但补充指示还没插入（出错或停止）：转为排队消息，不丢失 */
 function releaseSteers(streamId:string){const left=steersRef.current.filter(x=>x.streamId===streamId);if(!left.length)return;steersRef.current=steersRef.current.filter(x=>x.streamId!==streamId);setSteers(steersRef.current);setQueue(q=>[...left.map(x=>({id:x.id,chatId:x.chatId,text:x.text,attachments:x.attachments,selection:x.selection})),...q]);}
 /** 后端已把补充指示插入上下文：当前回答到此为止，插入用户消息，后续输出写到新的回答里 */
 function applySteered(s:Stream,steerId:string){
  const item=steersRef.current.find(x=>x.id===steerId);removeSteer(steerId);flush(s);
  const oldId=s.messageId,newId=uid();const userMsg:Message={...(item?.message||{id:steerId,role:'user',content:'（运行中补充的指示）',steer:true}),createdAt:Date.now()} as Message;
  setChats(cs=>cs.map(c=>{if(c.id!==s.chatId)return c;const i=c.messages.findIndex(m=>m.id===oldId);if(i<0)return c;const old=c.messages[i];const empty=!old.content&&!old.reasoning&&!old.tools?.length&&!old.changes;const next:Message={id:newId,role:'assistant',content:'',model:old.model,effort:old.effort,createdAt:Date.now(),usage:old.usage};return {...c,messages:[...c.messages.slice(0,i),...(empty?[]:[{...old,runStatus:undefined}]),userMsg,next,...c.messages.slice(i+1)],updatedAt:Date.now()};}));
  s.messageId=newId;s.pt='';s.pr='';
  setLive(l=>l[s.chatId]?.id===s.id?{...l,[s.chatId]:{id:s.id,messageId:newId}}:l);
 }
 async function steerRun(text:string,atts:Attachment[],selection:QueuedSelection){
  const chatId=currentId,sid=byChat.current.get(chatId),s=sid?streams.current.get(sid):undefined;
  const enqueue=(note:string)=>{setQueue(q=>[...q,{id:uid(),chatId,text,attachments:atts,selection}]);notify(note);};
  if(atts.some(a=>a.doc?.mode==='paged')){enqueue('文档已排队，本轮结束后启用按需翻页');return;}
  if(!s||s.done||!isDesktop){enqueue('已排队，本轮回答结束后发送');return;}
  const runMsg=chat?.messages.find(m=>m.id===s.messageId),runCaps=capsOf(providers.find(p=>p.id===chat?.provider),runMsg?.model||model);
  const message:Message={id:uid(),role:'user',content:text,attachments:atts,createdAt:Date.now(),steer:true};
  const request=toRequestMessages([message],{noVision:!runCaps.vision}).at(-1);
  if(!request){enqueue('已排队，本轮回答结束后发送');return;}
  const item:SteerItem={id:message.id,streamId:s.id,chatId,text,attachments:atts,selection,message};
  steersRef.current=[...steersRef.current,item];setSteers(steersRef.current);
  let note='当前步骤无法插入，已排队到本轮结束后发送';
  try{const r=await api.steer({id:s.id,steerId:item.id,message:request});if(r.accepted){if(steersRef.current.some(x=>x.id===item.id))notify('已发送，当前步骤完成后插入任务');return;}}catch(e){note='插入失败，已排队：'+friendlyError(e).replace(/^Error invoking remote method '[^']+': (Error: )?/,'');}
  if(steersRef.current.some(x=>x.id===item.id)){removeSteer(item.id);enqueue(note);}
 }
 // 立即发送：停止当前回答后马上发送这条（与 Claude Code 的 send now 一致）
 async function sendQueuedNow(id:string){const item=queue.find(x=>x.id===id);if(!item)return;setQueue(q=>[item,...q.filter(x=>x.id!==id)]);await stop(item.chatId);}
 async function sendSteerNow(){await stop();}
 async function interruptSend(){if(!draft.trim()&&!attachments.length)return;const text=draft.trim(),atts=[...attachments];setDraft('');setAttachments([]);await stop();setQueue(q=>[{id:uid(),chatId:currentId,text,attachments:atts,selection:{providerId:provId,model,effort}},...q]);}
 async function stop(chatId=currentId){const id=byChat.current.get(chatId);const s=id?streams.current.get(id):undefined;if(!s||s.done)return;const hw=historyRef.current.some(c=>c.id===chatId&&c.ext?.autodebug);if(hw){try{await api.cancel({id:s.id});}catch(e){notify(extError(e));return;}if(s.done)return;}end(s);updateMessage(s.chatId,s.messageId,m=>({...m,interrupted:true,tools:m.tools?.map(tool=>['waiting','running'].includes(tool.status)?{...tool,status:'canceled' as const,finishedAt:Date.now()}:tool)}));if(!hw)try{await api.cancel({id:s.id});}catch{}}
 async function newChat(){discardDraft();attachmentEpoch.current++;setEarlySend(null);setDraftId(uid());setDrawMode(false);setPageSelection(null);setSide(false);setVoiceOpen(false);setEditing(null);setCurrentId('');setDraft('');setAttachments([]);setPanel(null);stickBottom();}
 useEffect(()=>{const el=inputRef.current;if(!el)return;el.style.height='auto';el.style.height=Math.min(el.scrollHeight,150)+'px';},[draft,voiceOpen]);
 function discardDraft(){
  attachmentImport.current?.abort();attachmentImport.current=null;setAttaching(false);
  setSample(null);setEarlySend(null);setProgress(null);
  for(const a of attachments)discardDocument(a,docChatId);
 }
 function selectKind(next:ChatKind){
  if(next===kind)return;
  if(currentId)lastKindChat.current[kind]=currentId;
  const available=chats.filter(c=>!c.archived&&chatKind(c)===next);
  const dest=available.find(c=>c.id===lastKindChat.current[next])||available.sort((a,b)=>b.updatedAt-a.updatedAt)[0];
  setKind(next);setPluginPage(false);setProvPage(null);
  if(dest)selectChat(dest);else void newChat();
 }
 function beginNew(next=kind){
  setPluginPage(false);setProvPage(null);setPanel(null);setSide(false);
  if(next==='chat'){void newChat();return;}
  setNewTeam(undefined);setSetupDialog(next);
 }
 function editCurrentTeam(team:TeamSetup){
  if(!chat)return;
  setChats(list=>list.map(c=>c.id===chat.id?updateTeamConfig(c,team):c));
  if(!teamLocked(chat)){setProvId(team.main.provider);setModel(team.main.model);}
 }
 function saveTeam(team:TeamSetup){
  if(setupDialog==='editTeam'&&chat){
   editCurrentTeam(team);
  }else{
   const c:Chat={id:uid(),kind:'team',ext:{team},provider:team.main.provider,model:team.main.model,workspaceId:workspaceId||undefined,title:'新协作对话',updatedAt:Date.now(),messages:[]};
   setChats(list=>[c,...list]);selectChat(c);
  }
  setSetupDialog(null);
 }
 function startDebug({setup,workspaceId:ws,single,team,chatId,firstMessage}:AutoDebugStart,onStarted:()=>void,onBlocked:(message:string)=>void){
  if(!online||!historyReady||attaching){onBlocked(!online?'当前离线，联网后可开始调试':'本机数据正在读取，请稍后开始');return;}
  const main=team?.main||single!;
  const c:Chat={id:chatId,kind:'autodebug',ext:{autodebug:setup,team},provider:main.provider,model:main.model,workspaceId:ws,title:Array.from(setup.goal).slice(0,50).join(''),titleSource:'manual',updatedAt:Date.now(),messages:[]};
  void send(false,undefined,firstMessage.content,firstMessage.attachments,{providerId:main.provider,model:main.model,effort:''},false,{chat:c,onBlocked,onStarted:()=>{
   onStarted();selectChat(c);setSetupDialog(null);setDebugPanel(panels.reportFits);
  }});
 }
 function pickModel(id:string,name:string){
  if(chat?.ext?.team){setSetupDialog('editTeam');return;}
  if(chat?.ext?.autodebug&&teamLocked(chat)){notify(LOCK_NOTE);return;}
  setProvId(id);setModel(name);
 }
 async function send(regenerate=false,voiceText?:string,exact?:string,withImages?:Attachment[],selection:QueuedSelection={providerId:provId,model,effort},queueOnly=false,start?:{chat:Chat;onStarted:()=>void;onBlocked:(message:string)=>void}){
 const fresh=start?.chat,blocked=start?.onBlocked||notify;
 const old=fresh||chat,main=old?.ext?.team?.main||(old?.ext?.autodebug&&old.provider?{provider:old.provider,model:old.model}:null);
 if(main)selection={...selection,providerId:main.provider,model:main.model};
 const model=selection.model,provider=providers.find(item=>item.id===selection.providerId),caps=capsOf(provider,model),effort=selection.effort;
 if(closingRef.current||changingDoc){start?.onBlocked(closingRef.current?'应用正在关闭。':'正在切换文档读法，请稍后开始。');return;}
 if(attaching&&isDesktop&&progress&&progress.n>=20&&!fresh&&!regenerate&&exact===undefined){setEarlySend({epoch:attachmentEpoch.current,selection});return;}
 if(!fresh&&!old&&kind!=='chat'){beginNew();return;}
 if(main&&!provider?.models.includes(model)){blocked('搭配里的模型已不在接入中。请恢复该接入，或新建对话选择其他模型。');return;}
 const sendingSample=!!sample&&withImages?.includes(sample);
 const outgoing=exact!==undefined?exact:voiceText===undefined?draft:appendDictation(draft,voiceText);
 if(exact===undefined&&!regenerate&&runSlash(outgoing.trim()))return;
 // 生成中再发：排到本轮结束后（必须在 sendLock 检查之前，生成期间锁是关着的）
 // 桌面版默认把这条消息作为补充指示插入当前任务（引导）；Alt+Enter 或任务不能接收时排队
 if(generating&&!regenerate&&exact===undefined&&!drawMode){if(!outgoing.trim()&&!attachments.length)return;const text=outgoing.trim(),atts=[...attachments];setDraft('');setAttachments([]);setVoiceOpen(false);if(queueOnly||!isDesktop){setQueue(q=>[...q,{id:uid(),chatId:currentId,text,attachments:atts,selection}]);notify('已排队，本轮回答结束后发送');return;}void steerRun(text,atts,selection);return;}
 if(locks.current.has(old?.id||draftId)||compactLocks.current.has(old?.id||draftId))return;
 if(drawMode&&!regenerate&&exact===undefined){await drawSend(outgoing);return;}
 if((!fresh&&generating)||!user||!historyReady||attaching&&!sendingSample)return;if(!model||!provider){openModels();return;}if(!regenerate&&!outgoing.trim()&&!(exact===undefined?attachments.length:withImages?.length))return;
 if(old?.ext?.autodebug&&(!old.workspaceId||!workspaces.some(w=>w.id===old.workspaceId))){
  if(fresh)blocked('所选工作区已移除，请返回上一步重新选择。');
  else{beginNew('autodebug');notify('请先为导入的任务确认本机工作区与执行方式');}return;
 }
 if(!online){blocked('当前网络不可用，请联网后发送。');return;}
 const chatId=old?.id||draftId;const requestWorkspace=fresh?fresh.workspaceId:workspaceId;let base:Message[]=old?.messages||[];
 if(!fresh&&!regenerate&&editing){const at=base.findIndex(m=>m.id===editing);if(at>=0)base=base.slice(0,at);}
 if(regenerate){const index=base.map(m=>m.role).lastIndexOf('user');if(index<0)return;base=base.slice(0,index+1);}else{base=[...base,{id:uid(),role:'user',content:outgoing.trim(),attachments:(exact!==undefined?(withImages||[]):attachments).map(stripPagedText),createdAt:Date.now()}];}
 const allDocs=base.flatMap(m=>m.attachments||[]).filter(a=>a.doc);
 if(allDocs.some(a=>a.doc!.mode==='paged')&&provider.modelSettings?.[model]?.tools===false){blocked(fresh?'这个模型不能按需翻页，请返回上一步，选择支持工具的模型或移除该附件。':'这个模型不能按需翻页，请换支持工具的模型，或在附件卡片上选择页码摘录。');return;}
 if(base.at(-1)?.attachments?.some(a=>a.doc?.mode==='inline'&&(a.doc.tokens>=caps.context||a.doc.scanned?.length===a.doc.pages))){blocked(fresh?'整本发送缺少可用文字或超出模型窗口，请返回上一步，更换附件或模型。':'整本发送缺少可用文字或超出模型窗口，请切换读法或选择页码摘录。');return;}
 const sendImages=base.at(-1)?.attachments?.some(a=>a.kind==='image');
 if(sendImages&&!caps.vision)notify(`${model} 设为不能看图，图片不会发给它`);
 const doSearch=searchOn&&!regenerate&&outgoing.trim()!==CONTINUE_PROMPT&&!!outgoing.trim();
 const messageId=uid(),id=uid();const assistant:Message={id:messageId,role:'assistant',content:'',model,effort:effort||undefined,createdAt:Date.now()};
 const updated:Chat={...old,id:chatId,kind:old?.kind||'chat',title:(old?.messages.length||old?.titleSource==='manual'?old?.title:'')||base[0].content.slice(0,28)||base[0].attachments?.[0]?.name||'新对话',messages:[...base,assistant],model,provider:provider.id,workspaceId:requestWorkspace||undefined,permissionMode,updatedAt:Date.now()};
 setChats(cs=>old&&!fresh?cs.map(c=>c.id===chatId?updated:c):[updated,...cs]);setCurrentId(chatId);if(sendingSample)setSample(null);if(exact===undefined||sendingSample){setDraft('');setAttachments([]);setEditing(null);}stickBottom();
 const stream=beginAnswer(id,chatId,messageId);
 start?.onStarted();
 askNotifyOnce();
 if(doSearch){setSearching(messageId);const userMsg=base[base.length-1];const query=outgoing.trim().slice(0,300);
  let info:Message['search'];try{const {hits}=await api.webSearch({query,provider:provider.id,model});info={query,hits,at:Date.now()};}catch(e){info={query,hits:[],error:friendlyError(e),at:Date.now()};}
  setSearching('');if(stream.done)return;
  base=base.map(m=>m.id===userMsg.id?{...m,search:info}:m);updateMessage(chatId,userMsg.id,m=>({...m,search:info}));}
 let summary=old?.summary,pruneUpto=old?.toolsPrunedUpto;
 // Claude Code 引擎自己保存完整记录并自动压缩；其余模型由 StarTide 跨轮附上工具记录
 const claudeEngine=isDesktop&&provider.kind==='anthropic'&&/claude|anthropic/i.test(model)&&(provider.engine||defaultEngine(provider.kind,provider.baseUrl))==='claude-code',reserve=caps.maxOutput||8000;
 if(old&&!claudeEngine&&shouldCompact(base,summary,caps.context,reserve,compactPrefs,pruneUpto)){
  // 先剪旧的工具结果（不调用模型、对话原文不动），剪完够用就不摘要
  const upto=pruneTarget(base,summary,caps.context,reserve,compactPrefs,pruneUpto);
  if(upto){pruneUpto=upto;setChats(cs=>cs.map(c=>c.id===chatId?{...c,toolsPrunedUpto:upto,updatedAt:Date.now()}:c));notify('较早的工具结果已精简，对话原文保留');}
  else{
   setCompacting(true);setCompactActivity({chatId});notify('正在自动压缩上下文…');
   try{
    summary=await compressContext({messages:base.slice(0,-1),summary,provider:provider.id,model,context:caps.context,keep:compactPrefs.keep,maxOutput:caps.maxOutput||undefined});
    if(stream.done)return;
    const next=summary;setChats(cs=>cs.map(c=>c.id===chatId?{...c,summary:next,updatedAt:Date.now()}:c));notify('上下文已自动压缩');
   }catch(error){stream.error='自动压缩失败 · '+friendlyError(error);finishStream(stream);return;}
   finally{setCompacting(false);setCompactActivity(null);}
  }
 }
 const requestMessages=toRequestMessages(base,{context:caps.context,reserve,summary,noVision:!caps.vision,reasoningModel:isDesktop?model:undefined,toolHistory:!claudeEngine,pruneUpto});
 if(JSON.stringify(requestMessages).length>12_000_000){stream.error='本轮附件过多，请新建会话后发送。';finishStream(stream);return;}
 const body:Record<string,unknown>={model,messages:requestMessages,stream:true};if(effort)body.reasoning_effort=effort;if(caps.maxOutput)body.max_tokens=caps.maxOutput;
 if(desktop){
  const last=base.at(-1);
  void extInvoke('phone.trackChat',{id,title:updated.title,workspace:workspaces.find(w=>w.id===requestWorkspace)?.name,userText:last?.content||last?.attachments?.map(a=>a.name).join('、')||''}).catch(()=>{});
 }
 try{await api.startChat({id,chatId,ext:buildExt(updated,base),compactUpto:base.at(-1)?.id,contextPolicy:{...compactPrefs,context:caps.context,reserve},rebuildMessages:claudeEngine?toRequestMessages(base,{context:caps.context,reserve,summary,noVision:!caps.vision,toolHistory:true,pruneUpto}):undefined,provider:provider.id,title:updated.title,body,workspaceId:requestWorkspace||undefined,permissionMode,computerEnabled,computerVision:caps.vision,webTools:isDesktop&&autoSearchOn(),readRoots:isDesktop?referencePaths(base):undefined});}catch(e){if(!stream.done){stream.error=friendlyError(e);finishStream(stream);}}
 }
 useEffect(()=>{
  if(!earlySend||attaching)return;
  setEarlySend(null);
  if(earlySend.epoch===attachmentEpoch.current)void send(false,undefined,undefined,undefined,earlySend.selection);
 },[earlySend,attaching]);
 const [searching,setSearching]=useState('');
 function askNotifyOnce(){if(!isNative||localStorage.getItem('startide-notify-asked')||localStorage.getItem('startide-notify')==='off')return;localStorage.setItem('startide-notify-asked','1');void api.requestNotify().then(r=>setNotifyOn(r.enabled)).catch(()=>{});}
 function runSlash(text:string){if(!/^\/[a-z]+$/.test(text))return false;const c=SLASH.find(x=>x.cmd===text);if(!c)return false;setDraft('');
  if(c.cmd==='/compact')void compact();else if(c.cmd==='/export')void exportChat();else if(c.cmd==='/search')toggleSearch();else if(c.cmd==='/model')openModels();else beginNew();return true;}
 function toggleSearch(){const b=!searchOn;setSearchOn(b);notify(b?'已打开联网搜索：先搜再答':'已关闭联网搜索');}
 async function compact(){if(!chat||generating||compacting)return;const last=chat.messages.filter(m=>!(m.error&&!m.content)).at(-1);if(!last||chat.messages.length<3){notify('对话太短，不用压缩');return;}if(!provider||!model){openModels();return;}
  const cid=chat.id;compactLocks.current.add(cid);setCompacting(true);notify('正在压缩前面的对话…');
  try{const summary=await compressContext({messages:chat.messages,summary:chat.summary,provider:provider.id,model,context:caps.context,keep:compactPrefs.keep,maxOutput:caps.maxOutput||undefined});
   setChats(cs=>cs.map(c=>c.id===cid?{...c,summary,updatedAt:Date.now()}:c));notify('已压缩，完整记录保留，后续对话使用摘要');}
  catch(e){notify('压缩失败：'+friendlyError(e));}finally{compactLocks.current.delete(cid);setCompacting(false);}}

 // Idle check is cheap. A summary request only starts near the configured limit, once per finished turn.
 useEffect(()=>{
  if(!isDesktop||!chat||generating||compacting||!historyReady||!online||!provider||!model||queue.some(item=>item.chatId===chat.id))return;
  if(provider.kind==='anthropic'&&/claude|anthropic/i.test(model)&&(provider.engine||defaultEngine(provider.kind,provider.baseUrl))==='claude-code')return;
  const last=chat.messages.at(-1),key=chat.id+':'+last?.id;
  if(!last||last.role!=='assistant'||last.error||last.interrupted||autoCompactTried.current.has(key)||!shouldCompact(chat.messages,chat.summary,caps.context,caps.maxOutput||8000,compactPrefs,chat.toolsPrunedUpto))return;
  const candidate=chat,cid=chat.id,owner=userRef.current?.id;
  // 先剪旧的工具结果：不调用模型，够用就不摘要
  const upto=pruneTarget(chat.messages,chat.summary,caps.context,caps.maxOutput||8000,compactPrefs,chat.toolsPrunedUpto);
  if(upto){autoCompactTried.current.add(key);setChats(chats=>chats.map(item=>item.id===cid?{...item,toolsPrunedUpto:upto,updatedAt:Date.now()}:item));notify('上下文接近上限，已先精简较早的工具结果；对话原文保留');return;}
  const timer=setTimeout(()=>{
   if(closingRef.current||locks.current.has(cid)||compactLocks.current.has(cid))return;
   autoCompactTried.current.add(key);compactLocks.current.add(cid);setCompacting(true);setCompactActivity({chatId:cid});
   void compressContext({messages:candidate.messages,summary:candidate.summary,provider:provider.id,model,context:caps.context,keep:compactPrefs.keep,maxOutput:caps.maxOutput||undefined,progress:(current,total)=>setCompactActivity({chatId:cid,current,total})})
    .then(summary=>{if(!closingRef.current&&userRef.current?.id===owner){setChats(chats=>chats.map(chat=>chat.id===cid?{...chat,summary,updatedAt:Date.now()}:chat));notify('上下文接近上限，已自动压缩；完整记录保留');}})
    .catch(error=>{if(!closingRef.current)notify('自动压缩暂未完成：'+friendlyError(error));})
    .finally(()=>{compactLocks.current.delete(cid);setCompacting(false);setCompactActivity(null);});
  },600);return()=>clearTimeout(timer);
 },[chat?.id,chat?.messages.at(-1)?.id,chat?.summary?.at,chat?.toolsPrunedUpto,generating,compacting,historyReady,online,model,provId,compactPrefs,queue]);
 async function exportChat(){if(!chat?.messages.length){notify('先聊几句再导出');return;}
  try{const text=await prepareReportMarkdown(chat,me.name);if(isDesktop){const result=await saveText(chat.title,text);if(result.saved)notify('对话已保存');return;}const {uri}=await api.exportText({name:chat.title,text});if(!isNative){notify('导出请在安卓 App 中使用');return;}const {Share}=await import('@capacitor/share');await Share.share({files:[uri],dialogTitle:'导出对话'});}
  catch(e){if(!/cancel|取消/i.test(String(e)))notify(friendlyError(e));}}
 function enterDraw(){if(kind!=='chat'){notify('图像创作请在「对话」栏新建任务');return;}setEditing(null);setPanel(null);setVoiceOpen(false);setDrawMode(true);setDrawPrefsRaw(p=>{const next=reconcile(p,providers);savePrefs(next);return next;});setTimeout(()=>inputRef.current?.focus(),80);}
 // 画图：一次一张，不自动重试；带一张图片就是改图
 async function drawSend(prompt:string,again?:Message,mark?:{source:string;mask:string|null;marked:string;refs?:Attachment[];note?:string}){
  if(locks.current.has(currentId)||generating||!user||!historyReady||attaching)return;
  const text=(again?.draw?.prompt||prompt).trim();
  if(!text){notify('先描述一下想画的画面');return;}
  if(!online){notify('当前网络不可用，请联网后再画。');return;}
  const prefs={...drawPrefs,...(providers.some(p=>p.id===drawPrefs.provider&&p.kind==='openai')?{}:reconcile(drawPrefs,providers))};
  if(!prefs.provider||!prefs.model){setPanel('draw');notify('先在画图设置里选好接入和画图模型');return;}
  // 看图页标注改图（mark）：图片来自看图页，不用输入框里的附件
  const images=again||mark?[]:attachments.filter(a=>a.kind==='image'&&a.data);
  if(!again&&!mark&&attachments.some(a=>a.kind!=='image')){notify('画图模式只能带图片，请先移除文件附件');return;}
  if(images.length>1){notify('改图一次只能带一张图片');return;}
  const refs=(mark?.refs||[]).filter(a=>a.data).map(a=>a.data!);
  const base0=!again&&!images.length?baseImg:undefined;
  const source=mark?.source||(again?again.draw?.source:images[0]?.data||base0?.draw?.image);
  if(source&&!canEdit(prefs.model)){notify(`${prefs.model} 不支持改图，请在画图设置里换一个模型`);return;}
  const old=chat,chatId=old?.id||draftId;const base:Message[]=old?.messages||[];
  const markedAtt:Attachment|null=mark?{id:uid(),name:'标注-图片',kind:'image',mime:'image/png',size:Math.round(mark.marked.length*.75),data:mark.marked}:null;
  const userMsg:Message|null=again?null:{id:uid(),role:'user',content:text,attachments:markedAtt?[markedAtt,...(mark?.refs||[])]:[...attachments],createdAt:Date.now()};
  const messageId=uid(),id=uid();
  const assistant:Message={id:messageId,role:'assistant',content:'',model:prefs.model,createdAt:Date.now(),draw:{prompt:text,size:prefs.size,quality:prefs.quality,edit:!!source,provider:prefs.provider,source}};
  const nextMessages=[...base,...(userMsg?[userMsg]:[]),assistant];
  const updated:Chat={...old,id:chatId,kind:old?.kind||'chat',title:(old?.messages.length||old?.titleSource==='manual'?old?.title:'')||'画图：'+text.slice(0,24),messages:nextMessages,model:old?.model||model,provider:old?.provider||provider?.id,updatedAt:Date.now()};
  setChats(cs=>old?cs.map(c=>c.id===chatId?updated:c):[updated,...cs]);setCurrentId(chatId);if(!again&&!mark){setDraft('');setAttachments([]);}stickBottom();
  const job:Stream={id,chatId,messageId,done:false,pt:'',pr:'',decoder:new StreamDecoder(()=>{})};begin(job);
  try{
   // 对话里已有前文：先用当前聊天模型把前文和这次的要求合成一段完整的画面描述（多一次调用）
   let prompt=again?.draw?.revised||text,composed='';
   const ctx=base.filter(m=>m.content||m.draw?.prompt).slice(-8);
   // 看图页改图(擦除/标注)是针对这张图的局部指令，不拿前文改写，否则会被写成整张画面的描述
   if(!again&&!mark&&ctx.length&&provider&&model){
    try{const hist=ctx.map(m=>m.draw?`（画图）${m.draw.revised||m.draw.prompt}`:`${m.role==='user'?'用户':'助手'}：${m.content.slice(0,600)}`).join('\n');
     const {text:out}=await api.complete({provider:provider.id,model,maxTokens:600,messages:[{role:'system',content:'你是画图提示词助手。根据对话前文和用户这次的要求，写出一段完整、具体、可以直接交给画图模型的画面描述：保留前文里已经确定的主体、风格、构图和细节，把这次的修改融合进去。只输出画面描述本身，不要解释，不超过 300 字。'},{role:'user',content:`对话前文：\n${hist}\n\n这次的要求：${text}`}]});
     if(out.trim()){prompt=out.trim();composed=prompt;}}
    catch{const prev=ctx.filter(m=>m.draw).map(m=>m.draw!.revised||m.draw!.prompt).slice(-2);if(prev.length){prompt=[...prev,text].join('；');composed=prompt;}}
    if(composed)updateMessage(chatId,messageId,m=>({...m,draw:{...m.draw!,revised:composed}}));
   }
   if(job.done)return;
   let r;
   // 有标注/涂抹：发「原图+红色标记」并附 mask。很多中转会静默忽略 mask，只给干净原图模型看不出改哪里
   const marks=!!mark&&mark.marked!==mark.source,editImg=marks?mark!.marked:source,editPrompt=marks?prompt+'。'+(mark!.note||'图中红色笔迹只用来标出要修改的位置：只修改标出的地方，其余部分保持原样；最终图片里不要保留任何红色标注。'):prompt;
   try{r=await api.generateImage({id,provider:prefs.provider,model:prefs.model,prompt:editPrompt,size:prefs.size,quality:prefs.quality,image:editImg,mask:mark?.mask||undefined,refs:refs.length?refs:undefined});}
   catch(e){if(!mark?.mask||job.done||!/mask/i.test(String(e)))throw e;
    // 明确报不支持 mask：去掉 mask 重试，靠图上的红色标记定位
    r=await api.generateImage({id,provider:prefs.provider,model:prefs.model,prompt:editPrompt,size:prefs.size,quality:prefs.quality,image:editImg,refs:refs.length?refs:undefined});}
   if(job.done)return;
   const image=await compactImage(r.image);
   updateMessage(chatId,messageId,m=>({...m,draw:{...m.draw!,image,revised:r.revised||m.draw!.revised}}));
  }catch(e){if(!job.done)updateMessage(chatId,messageId,m=>({...m,error:'没有画成：'+friendlyError(e)+'（失败一般不扣费，可到服务商后台核对）'}));}
  finally{if(!job.done)end(job);}
 }
 async function saveImage(src:string){try{await api.saveImage({image:src,mode:'gallery'});notify(isDesktop?'图片已保存':'已保存到相册 · Pictures/StarTide');}catch(e){notify(friendlyError(e));}}
 async function shareImage(src:string){try{if(!isNative){notify('分享请在安卓 App 中使用');return;}const {uri}=await api.saveImage({image:src,mode:'share'});await shareFile(uri,'分享图片');if(isDesktop)notify('图片文件已复制，可粘贴到聊天软件');}catch(e){if(!/cancel|取消/i.test(String(e)))notify(friendlyError(e));}}
 function chatImages():GalleryImage[]{const out:GalleryImage[]=[];for(const m of messages){for(const a of m.attachments||[])if(a.kind==='image'&&a.data)out.push({id:a.id,src:a.data,alt:a.name});if(m.draw?.image)out.push({id:m.id+'-draw',src:m.draw.image,alt:m.draw.prompt});}return out;}
 function openImage(id:string){const images=chatImages();const start=images.findIndex(i=>i.id===id);if(start>=0)setViewer({images,start});}
 function startEdit(m:Message){if(generating||voiceBusy)return;discardDraft();attachmentEpoch.current++;setVoiceOpen(false);setDrawMode(false);setPanel(null);setEditing(m.id);setDraft(m.content);setAttachments(m.attachments||[]);setTimeout(()=>{const t=inputRef.current;if(t){t.focus();t.setSelectionRange(t.value.length,t.value.length);}},60);}
 function cancelEdit(){discardDraft();attachmentEpoch.current++;setEditing(null);setDraft('');setAttachments([]);}
 async function addFiles(files:File[]){if(!files.length)return;if(attachmentImport.current){notify('附件正在读取，请稍后再添加');return;}setPanel(null);if(attachments.filter(a=>a.kind!=='reference').length+files.length>MAX_ATTACH){notify(`每条消息最多添加 ${MAX_ATTACH} 个附件`);return;}const epoch=attachmentEpoch.current,reader=new AbortController();attachmentImport.current=reader;setSample(null);setProgress(null);setAttaching(true);const accepted:Attachment[]=[],errors:string[]=[],referenced:{path:string;folder:boolean;size:number}[]=[];try{for(const file of files){if(reader.signal.aborted)break;try{if(isDesktop){
   const result=await prepareAttachment(file,{chatId:docChatId,signal:reader.signal,context:provider?.modelSettings?.[model]?.context||DEFAULT_CONTEXT,tools:provider?.modelSettings?.[model]?.tools,onSample:files.length===1?s=>{if(epoch===attachmentEpoch.current)setSample(s);}:undefined,onProgress:(n,total)=>{if(epoch===attachmentEpoch.current)setProgress({name:file.name,n,total});}});
   accepted.push(result.attachment);if(result.note)errors.push(result.note);
  }else accepted.push(await extractAttachment(file));}catch(error){
  // 电脑端：读不出文字的文件（压缩包、音视频、可执行文件、超 15 MB 等）改为路径引用，由模型按需用工具查看
  const filePath=isDesktop&&!drawMode&&error instanceof UnreadableFileError?desktop?.pathForFile?.(file):'';if(filePath)referenced.push({path:filePath,folder:false,size:file.size});else errors.push(file.name+'：'+friendlyError(error));}}if(epoch!==attachmentEpoch.current){for(const a of accepted)discardDocument(a,docChatId);return;}if(accepted.length){setAttachments(previous=>[...previous,...accepted]);inputRef.current?.focus();}if(referenced.length){addReferences(referenced,activeWorkspace?.path);if(!activeWorkspace)notify('已作为路径引用添加。当前没有工作区，模型只能看到路径；要让模型查看文件，请先选择工作区');}if(errors.length&&!accepted.length)setEarlySend(null);if(errors.length)notify(errors.slice(0,2).join('；')+(errors.length>2?'；另有 '+(errors.length-2)+' 个文件未添加':''));}finally{if(attachmentImport.current===reader){attachmentImport.current=null;setAttaching(false);setSample(null);setProgress(null);}}}
 function discardDocument(a:Attachment,id:string){
  if(a.doc?.docId&&!queue.some(q=>q.attachments.some(x=>x.doc?.docId===a.doc?.docId))&&!steersRef.current.some(q=>q.attachments.some(x=>x.doc?.docId===a.doc?.docId))&&!historyRef.current.some(c=>c.messages.some(m=>m.attachments?.some(x=>x.doc?.docId===a.doc?.docId))))void extInvoke('doc.remove',{chatId:id,docId:a.doc.docId}).catch(e=>notify(extError(e)));
 }
 async function changeDoc(a:Attachment){
  if(!a.doc||changingDoc)return;setChangingDoc(a.id);const epoch=attachmentEpoch.current;
  const storedInHistory=!!a.doc.docId&&historyRef.current.some(c=>c.messages.some(m=>m.attachments?.some(x=>x.doc?.docId===a.doc?.docId)));
  try{
   const next=await switchDocMode(a,docChatId,a.doc.mode==='inline'?'paged':'inline',storedInHistory);
   if(epoch!==attachmentEpoch.current){discardDocument(next,docChatId);return;}
   setAttachments(list=>list.map(item=>item.id===a.id?next:item));
  }
  catch(e){notify(extError(e));}finally{setChangingDoc('');}
 }
 async function takePhoto():Promise<File|null>{if(!isNative){notify('拍照请在安卓 App 中使用');return null;}try{const photo=await NativeCamera.getPhoto({resultType:CameraResultType.Uri,source:CameraSource.Camera,quality:85,correctOrientation:true,saveToGallery:false});if(!photo.webPath)return null;const blob=await (await fetch(photo.webPath)).blob();return new File([blob],'拍摄照片.jpg',{type:blob.type||'image/jpeg'});}catch(e){if(!/cancel|取消/i.test(String(e)))notify('无法打开相机，请检查相机应用及授权。');return null;}}
 async function camera(){setPanel(null);const f=await takePhoto();if(f)await addFiles([f]);}
 function voice(){if(!generating&&!voiceBusy){inputRef.current?.blur();setPanel(null);if(voiceOpen)setTimeout(()=>inputRef.current?.focus(),60);setVoiceOpen(v=>!v);}}
 function selectChat(c:Chat){discardDraft();attachmentEpoch.current++;setEarlySend(null);setKind(chatKind(c));setPageSelection(null);setDrawMode(false);setWorkspaceId(workspaces.some(item=>item.id===c.workspaceId)?c.workspaceId||'':'');if(c.permissionMode)setPermissionMode(c.permissionMode);setPluginPage(false);setProvPage(null);setSide(false);setVoiceOpen(false);setEditing(null);setCurrentId(c.id);setDraft('');setAttachments([]);{const p=providers.find(x=>x.id===c.provider);if(p&&p.models.includes(c.model)){setProvId(p.id);setModel(c.model);}}setPanel(null);stickBottom();}
 function openPage(messageId:string,n:number){
  const upto=messages.findIndex(m=>m.id===messageId),files=messages.slice(0,upto+1).flatMap(m=>m.attachments||[]).filter(a=>a.doc&&a.doc.pages>=n);
  if(!files.length){notify('引用的页码超出了文档范围');return;}
  const called=[...(messages[upto]?.tools||[])].reverse().find(t=>t.name==='doc_read')?.args.doc;
  const unique=[...new Map(files.map(a=>[a.id,a])).values()].sort((a,b)=>Number(b.doc?.docId===called)-Number(a.doc?.docId===called));
  setPageSelection({chatId:currentId,files:unique,page:n});
 }
 const acts=useRef<MsgActs>(null as unknown as MsgActs);acts.current={phoneAnswer:(cid,mid,callId,phoneReply)=>updateMessage(cid,mid,m=>({...m,tools:m.tools?.map(t=>t.callId===callId?{...t,phoneReply}:t)})),openPage,openImage,saveImage:s=>void saveImage(s),shareImage:s=>void shareImage(s),drawSend:(p,m)=>void drawSend(p,m),startEdit,send:(r,v,e)=>send(r,v,e),previewAttachment,openWorkspaceFile:p=>void openWorkspaceFile(p),openChanges:openChangesTab,notify};
 /** 语音识别在本机离线完成，不需要模型；没有可用模型或离线时，识别结果放进输入框 */
 function sendVoice(text:string){if(!model||!provider||!online||!historyReady){setDraft(d=>appendDictation(d,text));setVoiceOpen(false);notify(!providers.length?'识别好了，已放进输入框；先添加一个 API 接入才能发送':!online?'当前离线，识别文字已放入输入框':'识别文字已放入输入框');return;}void send(false,text);}
 const dragActive=useFileDrop({enabled:isDesktop,ready:historyReady&&!provPage&&!pluginPage&&!panel&&!viewer,busy:attaching,imagesOnly:drawMode,onFiles:addFiles,onFolders:addDroppedFolders,onNotice:notify});
 // 粘贴：剪贴板里有图片或文件（截图、复制的图片、资源管理器里复制的文件）时作为附件加入；纯文字照常粘贴
 const pasteState=useRef({ready:false,imagesOnly:false,add:addFiles,folders:addDroppedFolders,notice:notify});
 pasteState.current={ready:historyReady&&!provPage&&!pluginPage&&!panel&&!viewer,imagesOnly:drawMode,add:addFiles,folders:addDroppedFolders,notice:notify};
 useEffect(()=>{const onPaste=(event:ClipboardEvent)=>{const data=event.clipboardData;if(!data)return;
  let files=Array.from(data.files||[]);
  if(!files.length)files=Array.from(data.items||[]).filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter((file):file is File=>!!file);
  if(!files.length)return;
  const target=event.target as HTMLElement|null;if(target&&target.closest('input,[contenteditable="true"]'))return;
  const state=pasteState.current;if(!state.ready)return;
  event.preventDefault();
  // 从资源管理器复制的文件夹：与拖入相同，作为路径引用（不当成空文件去读）
  {const folders=Array.from(data.items||[]).filter(item=>item.kind==='file'&&item.webkitGetAsEntry?.()?.isDirectory).map(item=>item.getAsFile()).filter((file):file is File=>!!file);
   if(folders.length){if(state.imagesOnly){state.notice('画图模式下只能粘贴图片');return;}void state.folders(folders).catch(error=>state.notice(error instanceof Error?error.message:String(error)));const names=new Set(folders.map(folder=>folder.name));files=files.filter(file=>!(names.has(file.name)&&!file.type));if(!files.length)return;}}
  const stamp=new Date().toTimeString().slice(0,8).split(':').join('');
  let named=files.map((file,index)=>{const generic=!file.name||file.name.toLowerCase().startsWith('image.');if(!generic||!file.type.startsWith('image/'))return file;const ext=(file.type.split('/')[1]||'png').replace('jpeg','jpg');return new File([file],'粘贴的图片-'+stamp+(files.length>1?'-'+(index+1):'')+'.'+ext,{type:file.type,lastModified:Date.now()});});
  if(state.imagesOnly){const images=named.filter(file=>file.type.startsWith('image/'));if(!images.length){state.notice('画图模式下只能粘贴图片');return;}named=images;}
  void state.add(named);
 };document.addEventListener('paste',onPaste);return()=>document.removeEventListener('paste',onPaste);},[]);

 if(boot)return <div className="boot"><Logo/><strong>StarTide</strong><LoaderCircle className="spin"/><p>连接你的 AI 世界</p></div>;
 if(!user)return <div className="boot"><Logo/><strong>StarTide</strong><p>{bootError||'正在启动…'}</p>{bootError&&<button className="retry-models" onClick={()=>void bootstrap()}>重试</button>}</div>;
 if(!consent)return <div className="consent-page"><div className="consent-box"><Logo/><h2>欢迎使用 StarTide</h2>
  <p>使用前，请阅读并同意<button onClick={()=>setLegal('agreement')}>《用户协议》</button>和<button onClick={()=>setLegal('privacy')}>《隐私政策》</button>。</p>
  <ul><li>聊天记录和 API Key 保存在本机</li><li>消息只发给你添加的服务商，不经过我们</li></ul>
  <div className="consent-btns"><button onClick={()=>void api.exitApp()}>不同意</button><button className="primary" onClick={()=>{localStorage.setItem('startide-consent',new Date().toISOString().slice(0,10));setConsent(true);}}>同意并继续</button></div></div>
  {legal&&<LegalPage kind={legal} onBack={()=>setLegal(null)}/>}{shownToast&&<div className="toast" role="status"><span>{shownToast}</span></div>}</div>;
 const debugTask=!!chat?.ext?.autodebug;
 const landing=isDesktop&&kind==='chat'&&!messages.length;
 const activeActivity:Activity=provPage?'providers':pluginPage?'plugins':panel==='settings'?profileSection:kind;
 function openActivity(next:Activity){
  setAccountEdit(false);setSide(false);setSearchPage(false);setLicPage(false);
  if(next==='providers'){openProviderManager();return;}if(next==='plugins'){openPluginManager();return;}
  setProvPage(null);setPluginPage(false);
  if(next==='settings'||next==='phone'||next==='account'){
   setProfileStart(next==='phone'?'phone':undefined);setProfileSection(next);setAccountEdit(next==='account');setPanel('settings');return;
  }
  setPanel(null);selectKind(next);if(!wide)setSide(true);
 }
 const composerPermissions=<ComposerPermissions debugTask={debugTask} mode={permissionMode} onMode={setPermissions} disabled={generating||voiceBusy} requestOpen={permissionMenuRequest}/>;
 const docStart=messages.findIndex(m=>m.attachments?.some(a=>a.doc?.docId));
 const W=typeof window==='undefined'?400:window.innerWidth,openX=Math.round(W*0.75);
 const cardX=isDesktop?0:sideDrag!==null?sideDrag:side?openX:0;
 /** 侧栏手势：从左边缘右滑打开，开着时左滑卡片关闭；跟手，松手按位置和速度决定 */
 const sideDown=(e:React.PointerEvent)=>{if(isDesktop||wide||voiceBusy||viewer||e.pointerType==='mouse')return;
  // 屏幕最边缘的滑动在全面屏手势里是系统返回，所以从左半边任意位置右滑都能打开；能横向滚动的地方（代码、表格、公式）不算
  if(!side&&(e.clientX>W*0.5||(e.target as HTMLElement).closest('.code-block,pre,table,.katex-display,textarea,input,.attachment-previews,.quick-chips,.composer-zone,.overlay,.profile-page,.code-page')))return;sideRef.current={x:e.clientX,y:e.clientY,t:Date.now(),base:side?openX:0,axis:''};};
 const sideMove=(e:React.PointerEvent)=>{const g=sideRef.current;if(!g)return;const dx=e.clientX-g.x,dy=e.clientY-g.y;if(!g.axis){if(Math.abs(dx)<10&&Math.abs(dy)<10)return;g.axis=Math.abs(dx)>Math.abs(dy)*1.5&&(side?dx<0:dx>0)?'x':'y';if(g.axis==='x')(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);}
  if(g.axis!=='x'){sideRef.current=null;return;}setSideDrag(Math.max(0,Math.min(openX,g.base+dx)));};
 const sideUp=(e:React.PointerEvent)=>{const g=sideRef.current;sideRef.current=null;if(!g||g.axis!=='x'){return;}const dx=e.clientX-g.x,v=dx/Math.max(1,Date.now()-g.t);const x=Math.max(0,Math.min(openX,g.base+dx));setSideDrag(null);
  const open=Math.abs(v)>0.45?v>0:x>openX/2;if(open!==side){if(open){setSearch('');}setSide(open);}};
 return <PhoneRequests.Provider value={phoneRequests}><div style={{'--desktop-sidebar-width':isDesktop?'calc(var(--activity-w, 44px) + '+(panels.listDocked?sideW:0)+'px)':wide?sideW+'px':'0px','--list-width':sideW+'px','--right-width':panels.rightWidth+'px'} as React.CSSProperties} className={'app-shell'+(isDesktop&&!panels.listDocked?' list-drawer':'')+(isDesktop&&!panels.rightDocked?' right-drawer':'')+(side?' side-open':'')+(sideDrag!==null?' side-dragging':'')+(isDesktop&&previewShown?' attachment-preview-open':'')} onPointerDown={sideDown} onPointerMove={sideMove} onPointerUp={sideUp} onPointerCancel={()=>{sideRef.current=null;setSideDrag(null);}}>
 {isDesktop&&<ActivityRail active={activeActivity} onSelect={openActivity} me={me} wide={railWide} onWidth={setRailWidth}/>}
 <div className="side-layer" aria-hidden={!side&&sideDrag===null}><div className="side-inner sheet history">{isDesktop&&!wide&&<div className="side-kinds">{KINDS.map(k=><button key={k.id} className={kind===k.id?'on':''} onClick={()=>selectKind(k.id)}>{k.label}</button>)}</div>}<HistoryPanel subtitle={c=>chatSubtitle(c,providers)} newLabel={isDesktop?KINDS.find(k=>k.id===kind)?.newLabel:undefined} onProviders={isDesktop?openProviderManager:undefined} onPlugins={isDesktop?openPluginManager:undefined} live={live} chats={isDesktop?chats.filter(c=>chatKind(c)===kind):chats} currentId={currentId} user={{...user,display_name:me.name||'我的'}} avatar={me.avatar} search={search} setSearch={setSearch} onNew={()=>beginNew()} onSelect={selectChat} onRename={c=>{setEditChat(c);setRename(c.title);}} onDelete={c=>setDeleteChat(c)} onArchive={(c,arch)=>{if(arch&&c.id===currentId)void newChat();setChats(cs=>cs.map(x=>x.id===c.id?{...x,archived:arch||undefined}:x));if(arch)notify('已归档，可在「我的 → 已归档对话」中找到',{label:'查看',fn:()=>{setProfileStart('archived');setPanel('settings');}});else notify('已取消归档');}} onSettings={()=>{setSide(false);setPanel('settings');}}/></div></div>
 <aside className="desktop-sidebar" style={{'--side-w':sideW+'px'} as React.CSSProperties}><WorkspaceSidebar kind={kind} projects={projects} canCreate={historyReady} onNew={()=>beginNew()} workspaces={workspaces} chats={chats} workspaceId={workspaceId} currentId={currentId} running={live} onChoose={()=>void chooseWorkspace()} onWorkspace={selectWorkspace} onNewWorkspace={id=>{selectWorkspace(id);beginNew();}} onRenameWorkspace={renameWorkspace} onRemoveWorkspace={removeWorkspace} onChat={selectChat} onPin={c=>{setChats(previous=>previous.map(item=>item.id===c.id?{...item,pinned:!c.pinned}:item));notify(c.pinned?'已取消置顶':'会话已置顶');}} onRename={c=>{setEditChat(c);setRename(c.title);}} onArchive={c=>{if(!c.archived&&c.id===currentId)void newChat();setChats(previous=>previous.map(item=>item.id===c.id?{...item,archived:!c.archived}:item));}} onDelete={c=>setDeleteChat(c)}/><div className="desktop-sidebar-footer"><DesktopUpdateNotice state={updater.desktopState} onInstall={()=>installUpdate()} onRetry={updater.retryDownload} onReveal={updater.reveal}/><DeviceStrip {...devices}/></div><PanelResize {...panels.handle('list')}/></aside>
 {isDesktop&&<header className="instrument-breadcrumb"><button type="button" className="narrow-list-toggle" aria-label="会话列表" onClick={()=>setSide(v=>!v)}><Menu size={16}/></button><b>StarTide</b><span>/</span><span>{activeWorkspace?.name||'未选择工作区'}</span><span>/</span><strong title={chat?.title}>{chat?.title||KINDS.find(k=>k.id===kind)?.newLabel}</strong></header>}
 <main className={'main card-main '+(!messages.length?'home-main ':'')+(debugTask?'debug-task-main ':'')+(landing?'chat-landing':'')} style={{transform:cardX?`translate3d(${cardX}px,0,0)`:undefined}}>
 {(side||sideDrag!==null)&&<button className="card-shield" aria-label="关闭侧栏" onClick={()=>setSide(false)}/>}
 {dragActive&&<div className="file-drop-overlay" role="status"><Upload size={32}/><b>{attaching?'正在读取附件…':'松开以添加文件'}</b><span>图片、文档和代码 · PDF 与 Office 文档最大 1 GB</span></div>}{!isDesktop&&<header className="topbar"><IconButton label="历史会话" onClick={()=>{if(voiceBusy||wide)return;setSearch('');setSide(true);}}><Menu size={23}/></IconButton><div className="model-switch topic-only">{chat?<span className="chat-topic">{chat.title}</span>:<span className="brand-title">{isDesktop?activeWorkspace?.name||'新任务':'StarTide'}</span>}</div><IconButton label="新建对话" onClick={()=>beginNew()}><Plus size={24}/></IconButton></header>}
 {isDesktop&&chat?.ext?.autodebug&&<section aria-label="自动调试面板" style={{display:'contents'}}><AutoDebugBar key={'hw-bar-'+chat.id} chat={chat} streamId={live[currentId]?.id} paused={!!live[currentId]?.paused} phoneOnline={devices.phone?!!(devices.phone.enabled&&devices.phone.devices?.some(d=>d.online)):undefined} state={hwTask.state} rounds={hwTask.rounds.at(-1)?.n||0} onStop={()=>void stop()} onTogglePanel={()=>setDebugPanel(v=>!v)} panelOpen={debugPanel}/><DebugOrigin chat={chat} chats={chats} onOpen={selectChat}/></section>}
 {isDesktop&&kind==='team'&&chat?.ext?.team&&<TeamStatus chat={chat} live={generating} panelOpen={teamPanel} onToggle={()=>setTeamPanel(v=>!v)}/>}
 {isDemo&&<div className="demo-banner">界面演示 · 不调用真实模型，不计费</div>}
 {speaking&&!speakVisible&&<button className="speak-capsule" onClick={()=>void api.stopSpeaking()}><i className="wave"><b/><b/><b/><b/></i>正在朗读<span><Square size={10} fill="currentColor"/>停止</span></button>}
 {!online&&<div className="network-banner"><WifiOff size={14}/> 当前离线，联网后可以继续对话</div>}
 {historyError&&<div className="inline-alert">{historyError}<button onClick={()=>location.reload()}>重新加载</button></div>}
 <div className="conversation-frame"><div key={currentId||'home'} className="conversation" ref={scrollRef} onScroll={e=>{const el=e.currentTarget;const dist=el.scrollHeight-el.scrollTop-el.clientHeight;const up=el.scrollTop<lastScrollTopRef.current-1;lastScrollTopRef.current=el.scrollTop;let near=nearBottomRef.current;if(up&&dist>2)near=false;else if(dist<40)near=true;if(near!==nearBottomRef.current||near!==atBottom){nearBottomRef.current=near;setAtBottom(near);}}}>
 {!messages.length?(isDesktop?landing&&!(isDemo&&new URLSearchParams(location.search).get('icons')==='1')?<ChatWelcomeBrand workspaceName={activeWorkspace?.name}/>:<DesktopWelcome kind={kind} onNew={chat?undefined:()=>beginNew()} preview={isDemo&&new URLSearchParams(location.search).get('icons')==='1'}/>:<div className={'home-welcome'+(kbOpen?' kb-hidden':'')}><div className="home-intro"><p className="home-greet">{greeting()}{me.name?'，'+me.name:''}</p><h1>{isDesktop?'开始一项新任务':'今天，想聊些什么？'}</h1><p>{isDesktop?(activeWorkspace?'工作区已就绪，可以分析文件、修改项目或运行任务。':'选择工作区文件夹，或直接描述需要完成的任务。'):'从一个问题，开始新的想法'}</p>{isDesktop&&!activeWorkspace&&<button className="workspace-home-choose" onClick={()=>void chooseWorkspace()}><FolderOpen size={18}/>选择工作区文件夹</button>}{!isDesktop&&!modelLoading&&!providers.length&&<button className="provider-cta" onClick={()=>setProvPage({edit:'new'})}><Plug size={20}/><span><b>先添加一个 API 接入</b><small>OpenAI 兼容接口、Claude、Gemini、DeepSeek、通义、Kimi…填上 Key 就能聊</small></span></button>}</div><div className="home-recommendations"><p>灵感起点</p><div className="home-cards">{suggestions.map((s,i)=><button key={s.title} style={{animationDelay:`${120+i*60}ms`}} onClick={e=>{const el=e.currentTarget;el.classList.remove('picked');void el.offsetWidth;el.classList.add('picked');setDraft(s.prompt);if(voiceOpen&&!voiceBusy)setVoiceOpen(false);setTimeout(()=>{const t=inputRef.current;if(t){t.focus();t.setSelectionRange(t.value.length,t.value.length);}},voiceOpen?80:0);}}><span className={'suggest-icon '+s.color}><s.icon size={20}/></span><strong>{s.title}</strong><small>{s.hint}</small></button>)}</div></div></div>):<div className="messages">{messages.map((m,index)=><MsgView key={m.id} m={m} chatId={currentId} streamId={m.id===liveMsg?live[currentId]?.id:undefined} team={chat?.ext?.team} hasDocs={docStart>=0&&index>docStart} last={index===messages.length-1} live={m.id===liveMsg} busy={generating} editing={m.id===editing} searching={searching===m.id} speaking={speaking===m.id} act={acts}/>).flatMap((el,i)=>chat?.summary&&messages[i].id===chat.summary.upto?[el,<details key="summary" className="compact-mark"><summary><Archive size={13}/>以上对话已压缩成摘要 · 点开查看</summary><div className="markdown"><Markdown remarkPlugins={mdRemark as never}>{chat.summary.text}</Markdown></div><button onClick={()=>{const cid=chat.id;setChats(cs=>cs.map(c=>c.id===cid?{...c,summary:undefined}:c));notify('已撤销压缩，之后按原文发送');}}>撤销压缩</button></details>]:[el])}<div className="conversation-end"/></div>}
 {isDesktop&&chat?.ext?.autodebug&&<DebugEvidence key={chat.id} chat={chat} savePhotos={hwTask.savePhotos} onOpenPhoto={openReportPhoto}/>}
 </div>
 {isDesktop&&chat?.ext?.autodebug&&!atBottom&&messages.length>0&&<button type="button" className="dock-to-bottom debug-to-bottom" aria-label="滚动到底部" title="回到底部" onClick={stickBottom}><ArrowUp size={15}/></button>}</div>
 {isDesktop&&chat?.ext?.autodebug&&<DebugConsole key={'console-'+chat.id} chat={chat} running={generating} streamId={live[currentId]?.id}/>}
 <div className="composer-zone" hidden={isDesktop&&kind!=='chat'&&!chat}>{earlySend&&<button className="team-link" onClick={()=>setEarlySend(null)}>取消待发送问题</button>}{attaching&&<div className="doc-progress" role="status"><LoaderCircle size={14} className="spin"/>{progress?`${progress.name} · 已读取 ${progress.n} / ${progress.total} 页${earlySend?' · 问题已排队，索引完成后发送':''}`:'正在读取附件…'}{sample&&!earlySend&&!generating&&!editing&&!drawMode&&<button className="team-link" disabled={!draft.trim()||!model||!online} onClick={()=>void send(false,undefined,draft,[...attachments,sample])}>先问前 20 页</button>}</div>}{compacting&&compactActivity?.chatId===currentId&&<div className="context-compaction-running" role="status"><LoaderCircle size={14} className="spin"/>正在压缩上下文{compactActivity.total?` · ${compactActivity.current}/${compactActivity.total}`:' · '} 完整记录会保留</div>}{!isDesktop&&!atBottom&&messages.length>0&&<button className="scroll-down" onClick={stickBottom} aria-label="滚动到底部"><ArrowUp size={19}/></button>}
 {modelError&&<button className="model-error" onClick={()=>{if(!voiceBusy)setProvPage(provider?{edit:provider.id}:{});}}>{modelError}</button>}{kind==='chat'&&responsesTip&&responsesTip===provider?.id&&<div className="responses-tip" role="note"><span>这个中转站支持 Responses 协议。工作区任务用它，模型每次调用工具后不会丢掉前面的思考，答得更连贯。</span><button type="button" className="provider-save" disabled={responsesBusy} onClick={()=>void switchToResponses()}>{responsesBusy?<LoaderCircle size={14} className="spin"/>:null}新建 Responses 接入并切换</button><button type="button" className="provider-probe" onClick={()=>{localStorage.setItem('startide-responses-dismiss',JSON.stringify([...responsesDismissed(),provider!.id]));setResponsesTip('');}}>不再提示</button></div>}
 {!isDesktop&&!drawMode&&!editing&&<div className="draw-bar model-bar"><button className="model-pick" onClick={openModels} disabled={voiceBusy}><Sparkles size={14}/><span>{modelLoading?'读取接入…':!providers.length?'添加 API 接入':model?(providers.length>1&&provider?provider.name+' · ':'')+model+(effort?' · '+effortLabel(effort):''):'选择模型'}</span><ChevronDown size={13}/></button><button className="draw-chip draw-entry" onClick={enterDraw} disabled={generating||voiceBusy}><Palette size={15}/><b>画图</b></button><button className={'draw-chip search-chip'+(searchOn?' on':'')} onClick={toggleSearch} aria-pressed={searchOn}><Globe size={15}/><b>联网</b></button></div>}
 {(isDesktop?queuedHere.length>0||steersHere.length>0:queuedHere.length>0)&&(isDesktop?<section className="pending-messages" aria-label="待发送消息">{steersHere.length>0&&<><div><CornerDownRight size={16}/><span>引导 {steersHere.length} 条 · 当前步骤完成后插入（普通问答要等这段回答结束），等不及就点「立即发送」</span></div><ol>{steersHere.map((item,index)=><li key={item.id} className="steer-item"><span>{index+1}. {item.text||item.attachments.map(a=>a.name).join('、')}<em> · 等待插入</em></span><LoaderCircle size={13} className="spin"/><button type="button" className="queue-now" title="停止当前回答，马上发送这条" onClick={()=>void sendSteerNow()}><Send size={12}/>立即发送</button></li>)}</ol></>}{queuedHere.length>0&&<><div><ListPlus size={16}/><span>已排队 {queuedHere.length} 条 · 当前回复结束后依次发送</span><button type="button" aria-label="取消当前会话全部排队消息" onClick={()=>setQueue(previous=>previous.filter(item=>item.chatId!==currentId))}>取消全部</button></div><ol>{queuedHere.map((item,index)=><li key={item.id}><span>{index+1}. {item.text||item.attachments.map(attachment=>attachment.name).join('、')}<em> · {item.selection.model}{item.selection.effort?' · '+effortLabel(item.selection.effort):''}</em></span>{generating&&!drawMode&&<button type="button" className="queue-now" title="停止当前回答，马上发送这条" onClick={()=>void sendQueuedNow(item.id)}><Send size={12}/>立即发送</button>}{generating&&!drawMode&&<button type="button" className="queue-steer" title="插入当前任务，立即调整方向" onClick={()=>{setQueue(previous=>previous.filter(entry=>entry.id!==item.id));void steerRun(item.text,item.attachments,item.selection);}}><CornerDownRight size={12}/>引导</button>}<button type="button" aria-label={'取消待发送消息 '+(index+1)} onClick={()=>setQueue(previous=>previous.filter(entry=>entry.id!==item.id))}><X size={13}/></button></li>)}</ol></>}</section>:<div className="draw-bar edit-bar"><span className="edit-chip"><ListPlus size={14}/><b>已排队 {queuedHere.length} 条</b><span>{queuedHere[0].text.slice(0,30)||'附件'}</span></span><button className="draw-exit" aria-label="取消排队" onClick={()=>setQueue(previous=>previous.filter(item=>item.chatId!==currentId))}><X size={15}/></button></div>)}
 {draft.startsWith('/')&&!draft.includes(' ')&&!drawMode&&(()=>{const list=SLASH.filter(c=>c.cmd.startsWith(draft.trim()));return list.length?<div className="slash-menu" role="listbox">{list.map(c=><button key={c.cmd} role="option" onPointerDown={e=>e.preventDefault()} onClick={()=>runSlash(c.cmd)}><code>{c.cmd}</code><b>{c.label}</b><small>{c.hint}</small></button>)}</div>:null;})()}
 {kbOpen&&!messages.length&&!draft&&!drawMode&&!editing&&<div className="quick-chips" role="list">{suggestions.map(s=><button key={s.title} role="listitem" onPointerDown={e=>e.preventDefault()} onClick={()=>{setDraft(s.prompt);setTimeout(()=>{const t=inputRef.current;if(t){t.focus();t.setSelectionRange(t.value.length,t.value.length);}},0);}}><span className={'suggest-icon '+s.color}><s.icon size={14}/></span>{s.title}</button>)}</div>}
 {editing&&<div className="draw-bar edit-bar"><span className="edit-chip"><Pencil size={14}/><b>编辑消息</b><span>发送后会替换这条及之后的回答</span></span><button className="draw-exit" aria-label="取消编辑" onClick={cancelEdit}><X size={15}/></button></div>}
 {drawMode&&<div className="draw-bar draw-row">{!isDesktop&&<span className="draw-chip draw-mode-chip"><Palette size={15}/><b>{attachments.some(a=>a.kind==='image')||baseImg?'改图':'画图'}</b><button aria-label="退出画图" disabled={generating} onClick={()=>setDrawMode(false)}><X size={14}/></button></span>}{isDesktop?<DesktopImageOptions prefs={drawPrefs} onChange={setDrawPrefs} disabled={generating||voiceBusy}/>:<button className="draw-chip draw-opts" onClick={()=>{if(!voiceBusy)setPanel('draw');}}><span>{shortModel(drawPrefs.model)||'选择模型'} · {sizeLabel(drawPrefs.size).split(' ').pop()} · {QUALITIES.find(q=>q.id===drawPrefs.quality)?.label}</span><ChevronDown size={13}/></button>}{baseImg&&!attachments.some(a=>a.kind==='image')&&<span className="draw-chip base-chip"><img src={baseImg.draw!.image} alt=""/>基于上一张<button aria-label="改回重新画" onClick={()=>setNoBase(baseImg.id)}><X size={13}/></button></span>}</div>}
 {isDesktop&&(changeDock.visible||!chat?.ext?.autodebug&&!atBottom&&messages.length>0)&&<div className="composer-dock">
  {changeDock.visible&&latestChanges?.changes&&<button type="button" className="change-bar" title="在侧面板中查看本轮增删" onClick={()=>openChangesTab(latestChanges.id)}><FileDiff size={14}/><ChangeTotals changes={latestChanges.changes}/><span>diff →</span></button>}
  {!chat?.ext?.autodebug&&!atBottom&&messages.length>0&&<button type="button" className="dock-to-bottom" aria-label="滚动到底部" title="回到底部" onClick={stickBottom}><ArrowUp size={15}/></button>}
 </div>}
 <div className={'composer composer-pill '+(generating?'busy ':'')+(voiceOpen?'voice-mode ':'')+(drawMode?'draw-mode':'')}>
 {attachments.some(a=>a.kind!=='reference')&&<div className="attachment-previews">{attachments.filter(a=>a.kind!=='reference').map(a=>isDesktop?<div key={a.id} className="attachment-preview"><button type="button" className="attachment-open" aria-label={'预览附件 '+a.name} title={a.name} onClick={()=>previewAttachment(a)}>{a.kind==='image'?<img src={a.data} alt=""/>:<FileText size={24}/>}<span>{a.name}</span></button>{a.doc&&<DocumentMode file={a} disabled={!!changingDoc} onChange={()=>void changeDoc(a)} onPreview={()=>previewAttachment(a)}/>}<button type="button" aria-label={'移除 '+a.name} disabled={!!changingDoc} onClick={()=>{discardDocument(a,docChatId);setAttachments(previous=>previous.filter(item=>item.id!==a.id));setPreviewTabs(ts=>ts.filter(t=>t.id!=='att:'+a.id));}}><X size={13}/></button></div>:<div key={a.id} className="attachment-preview">{a.kind==='image'?<img src={a.data} alt={a.name} onClick={()=>{const images=attachments.filter(x=>x.kind==='image'&&x.data).map(x=>({id:x.id,src:x.data!,alt:x.name}));setViewer({images,start:Math.max(0,images.findIndex(x=>x.id===a.id))});}}/>:<FileText size={23}/>}<span>{a.name}</span><button aria-label={'移除 '+a.name} onClick={()=>setAttachments(as=>as.filter(x=>x.id!==a.id))}><X size={13}/></button></div>)}</div>}
 {isDesktop?<><div className="desktop-editor">{attachments.some(a=>a.kind==='reference')&&<div className="composer-refs" aria-label="引用的路径">{attachments.filter(a=>a.kind==='reference').map(a=><span key={a.id} className="composer-ref" title={a.path}>{a.folder?<Folder size={15}/>:<FileIcon size={15}/>}<span>{a.label}</span><button type="button" aria-label={'移除引用 '+a.label} onClick={()=>setAttachments(previous=>previous.filter(item=>item.id!==a.id))}><X size={12}/></button></span>)}</div>}<span aria-hidden="true" className="composer-prompt">›</span><textarea ref={inputRef} aria-label="消息内容" readOnly={!!earlySend} placeholder={drawMode?(attachments.some(a=>a.kind==='image')?'说说想怎么改这张图…':'描述你想画的画面…'):(kind==='autodebug'?'给 AI 下一步指示…':kind==='team'?'给主模型补充要求…':generating?'补充指示 · Enter 引导当前任务，Ctrl+Enter 立即发送，Alt+Enter 排队':'描述任务，或添加文件…')} value={draft} rows={1} onChange={e=>setDraft(e.target.value)} maxLength={80000} onKeyDown={e=>{if(e.key==='Backspace'&&!draft&&!e.nativeEvent.isComposing&&attachments.some(a=>a.kind==='reference')){e.preventDefault();const last=[...attachments].reverse().find(a=>a.kind==='reference');if(last)setAttachments(previous=>previous.filter(item=>item.id!==last.id));return;}if(e.key==='Enter'&&!e.nativeEvent.isComposing&&((isDesktop&&!e.shiftKey)||e.ctrlKey||e.metaKey)){e.preventDefault();if(generating&&isDesktop&&(e.ctrlKey||e.metaKey)&&!drawMode){void interruptSend();return;}void send(false,undefined,undefined,undefined,undefined,e.altKey);}}}/></div><div className="desktop-composer-toolbar">
    <button type="button" data-attachment-trigger aria-label="添加文件与指令" title="添加文件与指令" className="composer-add" onClick={()=>setPanel(panel==='attach'?null:'attach')} disabled={voiceBusy}><Plus size={17}/></button>
    <ComputerAccess enabled={computerEnabled} vision={caps.vision} onChange={setComputerEnabled} notify={notify}/>
    {composerPermissions}
    <button type="button" className={'desktop-search-toggle'+(searchOn?' active':'')} aria-label="联网搜索" aria-pressed={searchOn} title={searchOn?'关闭联网搜索':'开启联网搜索'} onClick={toggleSearch}><Globe size={16}/></button>
    <i className="toolbar-divider" aria-hidden="true"/>
    {(!messages.length||activeWorkspace)&&<div className="workspace-tag"><button type="button" onClick={()=>void chooseWorkspace(true)} disabled={generating||voiceBusy||debugTask} aria-label="选择工作区" title={activeWorkspace?.name||'选择工作区'}><FolderOpen size={14}/><span>{activeWorkspace?.name||'工作区'}</span></button>{activeWorkspace&&!debugTask&&<button type="button" disabled={generating||voiceBusy} aria-label="取消选择工作区" title="取消选择工作区" onClick={()=>assignWorkspace('')}><X size={11}/></button>}</div>}
    {chat?.ext?.team?<button type="button" className="desktop-model-select" title={chat.ext.team.main.model} aria-label="协作配置" onClick={()=>setSetupDialog('editTeam')}><span>{kind==='team'?chat.ext.team.main.model.split('/').at(-1)+' +'+teamModels(chat.ext.team).length:chat.ext.team.main.model}</span></button>:<DesktopModelControl providers={providers} providerId={drawMode?drawPrefs.provider:provId} model={drawMode?drawPrefs.model:model} image={drawMode} disabled={voiceBusy} onSelect={(id,name)=>{if(drawMode)setDrawPrefs({...drawPrefs,provider:id,model:name});else pickModel(id,name);}} onManage={openProviderManager}/>}
    {caps.reasoning&&!drawMode&&<ReasoningControl model={model} value={effort} options={caps.efforts} onChange={setEffort} disabled={voiceBusy} requestOpen={effortMenuRequest}/>}
    <SessionStats messages={messages} summaryAt={chat?.summary?.at} tokens={contextTokens(messages,chat?.summary,chat?.toolsPrunedUpto)} limit={caps.context}/>
    {generating&&<button type="button" aria-label="停止生成" title="停止当前回复" className="desktop-stop" onClick={()=>void stop()}><Square size={14} fill="currentColor"/></button>}<button type="button" aria-label={generating?'加入发送队列':'发送消息'} title={generating?'加入队列，当前回复结束后发送':'发送消息'} className="desktop-send" disabled={voiceBusy||(!drawMode&&!model)||(attaching&&(progress?.n||0)<20)||!!earlySend||!!changingDoc||!historyReady||(generating&&drawMode)||(!draft.trim()&&!attachments.length)} onClick={()=>void send()}>{generating?<ListPlus size={19}/>:<ArrowUp size={20}/>}</button></div></>:( <div className="pill-row">
 {!isDesktop&&<IconButton label="拍照" className="pill-cam" onClick={()=>void camera()} disabled={voiceBusy||attaching||attachments.length>=MAX_ATTACH}>{attaching?<LoaderCircle size={22} className="spin"/>:<Camera size={25} strokeWidth={2.1}/>}</IconButton>}
 {isDesktop&&<IconButton label="添加附件" className="pill-ring" onClick={()=>setPanel('attach')} disabled={attaching||voiceBusy}><Paperclip size={21}/></IconButton>}
 <div className="pill-center" key={voiceOpen?'voice':'keyboard'}>{voiceOpen?<HoldToTalk disabled={attaching||!historyReady} onSend={sendVoice} onBusy={voiceBusyChanged}/>:<textarea ref={inputRef} aria-label="消息内容" readOnly={!!earlySend} placeholder={drawMode?(attachments.some(a=>a.kind==='image')?'说说想怎么改这张图…':'描述你想画的画面…'):(isDesktop?(generating?'补充指示 · Enter 引导当前任务，Ctrl+Enter 立即发送，Alt+Enter 排队':'描述任务，或添加文件…'):'发消息…')} value={draft} rows={1} onChange={e=>setDraft(e.target.value)} maxLength={80000} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&((isDesktop&&!e.shiftKey)||e.ctrlKey||e.metaKey)){e.preventDefault();if(generating&&isDesktop&&(e.ctrlKey||e.metaKey)&&!drawMode){void interruptSend();return;}void send(false,undefined,undefined,undefined,undefined,e.altKey);}}}/>}</div>
 {generating&&(draft.trim()||attachments.length)?<IconButton key="stop2" label="停止生成" onClick={()=>void stop()} className="pill-ring pill-stop"><Square size={14} fill="currentColor"/></IconButton>:<IconButton label={voiceOpen?'切换键盘':isDesktop?'点击开始说话':'切换按住说话'} className="pill-ring" onClick={()=>void voice()} disabled={voiceBusy||generating}><span className="pill-swap" key={voiceOpen?'k':'v'}>{voiceOpen?<RingKeyboard/>:<RingVoice/>}</span></IconButton>}
 {generating&&(draft.trim()||attachments.length)?<button key="queue" type="button" aria-label={isDesktop?'引导当前任务（Ctrl+Enter 或右键：立即发送）':'排队发送（长按：中断并发送）'} title={isDesktop?'插入当前任务以调整方向；Ctrl+Enter 或右键：停止当前回答并立即发送；Alt+Enter 排队':'排队发送，长按中断并发送'} className="icon-button pill-send" onClick={()=>void send()} onContextMenu={e=>{e.preventDefault();void interruptSend();}}><ArrowUp size={22} strokeWidth={2.4}/></button>:generating?<IconButton key="stop" label="停止生成" onClick={()=>void stop()} className="pill-send"><Square size={15} fill="currentColor"/></IconButton>:(!voiceOpen&&(draft.trim()||attachments.length))?<IconButton key="send" label="发送消息" onClick={()=>void send()} disabled={voiceBusy||!model||attaching||!historyReady} className="pill-send"><ArrowUp size={22} strokeWidth={2.4}/></IconButton>:<IconButton key="plus" label="添加附件" className="pill-ring pill-plus" onClick={()=>setPanel('attach')} disabled={voiceBusy||attaching||attachments.length>=MAX_ATTACH}><RingPlus/></IconButton>}
 </div>) }

 </div><p className="footer-note">内容由 AI 生成，请核实重要信息{!isDesktop&&' · 费用由你接入的服务商结算'}</p>
 {landing&&<ChatQuickStarts key={currentId||draftId} embedded={isEmbeddedWorkspace(activeWorkspace,chats,projects[workspaceId])} hasWorkspace={!!activeWorkspace} onPick={text=>{setDraft(text);inputRef.current?.focus();}}/>}</div>
 {isDesktop&&messages.length>0&&<ConversationTimeline key={'timeline-'+currentId} messages={messages} scrollRef={scrollRef} onJump={()=>{nearBottomRef.current=false;setAtBottom(false);}}/>}</main>{isDesktop&&showTeam&&chat&&<TeamMonitor resize={<PanelResize {...panels.handle('team')}/>} chat={chat} live={generating} onEdit={()=>setSetupDialog('editTeam')} onSave={editCurrentTeam} onClose={()=>setTeamPanel(false)}/>}
 {isDesktop&&showDebug&&chat&&<AutoDebugPanel resize={<PanelResize {...panels.handle('report')}/>} key={chat.id} chat={chat} task={hwTask} onOpenPhoto={openReportPhoto} onClose={()=>setDebugPanel(false)}/>}{isDesktop&&previewShown&&<PreviewPanel tabs={previewTabs} activeId={previewActive} resize={<PanelResize {...panels.handle('preview')}/>} onActivate={setPreviewActive} onClose={closeTab} onCloseAll={()=>{setPreviewTabs([]);setPreviewActive('');}} onOpenLocal={()=>void openLocalPreview()} changesOf={tab=>chats.find(c=>c.id===tab.chatId)?.messages.find(m=>m.id===tab.messageId)?.changes} onOpenWorkspaceFile={p=>{const t=previewTabs.find(x=>x.id===previewActive);void openWorkspaceFile(p,t&&t.kind==='changes'?chats.find(c=>c.id===t.chatId)?.workspaceId:undefined);}} onOpenImage={(src,name)=>setViewer({images:[{id:'preview-'+name,src,alt:name}],start:0})} onOpenExternal={tabOpenExternal} onReveal={tab=>{if(tab.workspaceId&&tab.path)void desktop?.invoke('workspace.reveal',{id:tab.workspaceId,path:tab.path}).catch(e=>notify(friendlyError(e)));}} onRefresh={tab=>{if(tab.path)void openWorkspaceFile(tab.path,tab.workspaceId);}} notify={notify}/>}
 {isDesktop&&viewer&&<ImageViewer key={(viewer.images[viewer.start]?.id||'')+viewer.images.length} images={viewer.images} start={viewer.start} onClose={()=>setViewer(null)} onSave={src=>void saveImage(src)} onSide={img=>{setViewer(null);openImageTab(img);}} onOpenExternal={(src,name)=>void openBytes(name,src)} onComment={commentImage} onEdit={editImage} notify={notify}/>}{!isDesktop&&shownViewer&&<Gallery images={shownViewer.images} start={shownViewer.start} leaving={viewerLeaving||!viewer} onClose={()=>setViewer(null)} onSave={src=>void saveImage(src)} onShare={src=>void shareImage(src)} onCamera={isAndroid?takePhoto:undefined} notify={notify} onAsk={(img,text,extra)=>{setViewer(null);
   // 有标注：不管在不在画图模式，都按改图处理——圈出的区域做 mask，输入框里另选的图一起作参考图；服务商不支持 mask 时，再用带标注的图当参考图
   if(extra.marked){const marked=extra.marked;setTimeout(()=>void drawSend(text,undefined,{source:img.src,mask:extra.mask??null,marked,refs:extra.refs}),220);return;}
   const data=img.src;const a:Attachment={id:uid(),name:img.alt.slice(0,40)||'图片',kind:'image',mime:data.slice(5,data.indexOf(';'))||'image/jpeg',size:Math.round(data.length*.75),data};
   setTimeout(()=>void send(false,undefined,text,[a,...extra.refs]),220);}}/>}
 <input type="file" ref={fileRef} hidden multiple accept={isDesktop?undefined:".pdf,.docx,.txt,.md,.csv,.json,.log,.py,.js,.ts,.html,.css,.xml,.yaml,.yml"} onChange={e=>{void addFiles(Array.from(e.target.files||[]));e.target.value='';}}/><input type="file" ref={galleryRef} hidden multiple accept="image/*" onChange={e=>{void addFiles(Array.from(e.target.files||[]));e.target.value='';}}/>
 {isDesktop&&<PhonePairingDialog notify={notify}/>}
 {isDesktop&&(setupDialog==='team'||setupDialog==='editTeam')&&<TeamDialog key={setupDialog} initial={setupDialog==='editTeam'?chat?.ext?.team:newTeam} locked={setupDialog==='editTeam'&&teamLocked(chat)} providers={providers} onClose={()=>setSetupDialog(null)} onStart={saveTeam} onNewChat={t=>{setNewTeam(t);setSetupDialog(chat?.ext?.autodebug?'autodebug':'team');}}/>}
 {setupDialog==='autodebug'&&<AutoDebugDialog chats={chats} initialTeam={newTeam} previous={newTeam?chat?.ext?.autodebug:undefined} verifiedProjects={chats.filter(hasVerifiedRound).map(c=>({workspaceId:c.workspaceId,key:c.ext?.autodebug?.projectKey}))} providers={providers} workspaces={workspaces} workspaceId={workspaceId} current={{provider:provId,model}} onChooseWorkspace={()=>void chooseWorkspace()} onClose={()=>setSetupDialog(null)} onStart={startDebug}/>}
 {pageSelection&&<DocumentPanel selection={pageSelection} onClose={()=>setPageSelection(null)} onExcerpt={(a,text,range)=>{discardDocument(a,docChatId);setAttachments(list=>list.map(x=>x.id===a.id?{...a,id:uid(),name:a.name+'（第 '+range+' 页）',text,doc:undefined}:x));setPageSelection(null);}}/>}
 {shownPanel==='settings'&&<Profile key={[profileStart,accountEdit].join('-')} editInitially={accountEdit} onSection={setProfileSection} compactPrefs={compactPrefs} onCompactPrefs={value=>{setCompactPrefs(value);saveCompactPrefs(value);}} contextUsage={{tokens:contextTokens(messages,chat?.summary,chat?.toolsPrunedUpto),limit:caps.context}} onCompact={()=>{setPanel(null);void compact();}} canCompact={!!chat&&!generating&&!compacting} onPlugins={isDesktop?openPluginManager:undefined} me={me} setMe={setMe} chats={chats} providers={providers} model={model} providerOk={!!provider&&!modelError} searchLabel={searchName(searchCfg?.kind)} notifyOn={notifyOn} onNotify={on=>void toggleNotify(on)} theme={theme} setTheme={setTheme} fontSize={fontSize} setFontSize={setFontSize} onProviders={openProviderManager} onSearch={()=>setSearchPage(true)} onSwitchModel={()=>{setPanel(null);setTimeout(openModels,260);}} providerId={provId} onSelectModel={pickModel} onOpenChat={c=>{selectChat(c);}} onUnarchive={c=>{setChats(cs=>cs.map(x=>x.id===c.id?{...x,archived:undefined}:x));notify('已取消归档');}} onDeleteChat={c=>setDeleteChat(c)} cache={cacheSize} onRefreshCache={refreshCache} onCache={()=>setCacheOpen(true)} onExport={()=>{setExportScope(null);setExportOpen(true);}} onImport={()=>setImportOpen(true)} update={updater} start={profileStart} onClose={()=>{setPanel(null);setProfileStart(undefined);setAccountEdit(false);}} leaving={panelLeaving||panel!=='settings'} demo={isDemo} notify={notify}/>}
 {windowLayer(<>
 {cacheOpen&&cacheSize&&<CacheSheet size={cacheSize} blocked={generating||Object.keys(live).length?'请等当前任务完成后再清理':''} onClose={()=>setCacheOpen(false)} onCleared={n=>{setCacheOpen(false);notify('已清理 '+fmtMB(n));refreshCache();}}/>}
 {exportOpen&&<ExportSheet single={!!exportScope} chats={exportScope||chats} me={me.name} notify={notify} onClose={()=>setExportOpen(false)}/>}
 {importOpen&&<ImportSheet chats={chats} me={me.name} notify={notify} onClose={()=>setImportOpen(false)} onImport={found=>setChats(cs=>[...normalizeChats(found),...cs])}/>}
 </>)}
 {shownLic&&<LicensesPage leaving={licLeaving||!licPage} onClose={()=>setLicPage(false)}/>}
 {shownSearch&&<SearchPage leaving={searchLeaving||!searchPage} notify={notify} onClose={()=>setSearchPage(false)} onChanged={c=>setSearchCfg(c)}/>}
 {shownProv&&<ProviderPage key={shownProv.edit||'list'} providers={providers} start={shownProv.edit} leaving={provLeaving||!provPage} notify={notify} onClose={()=>setProvPage(null)} onChanged={async saved=>{await reloadProviders();if(saved&&(!provider||saved.id===provider.id||!providers.length)){setProvId(saved.id);if(!saved.models.includes(model))setModel(saved.models.filter(isChatModel)[0]||'');}}}/>}
 {windowLayer(<>
 {shownPanel&&shownPanel!=='settings'&&(!isDesktop||shownPanel!=='attach')&&<div className={'overlay '+(shownPanel==='history'?'drawer-overlay':'')+(panelLeaving||panel!==shownPanel?' leaving':'')} onClick={()=>setPanel(null)}><section role="dialog" aria-modal="true" aria-label={{history:'历史会话',models:'选择模型',settings:'个人设置',attach:'添加附件',draw:'画图设置'}[shownPanel]} className={'sheet '+shownPanel} onClick={e=>e.stopPropagation()}><div className="sheet-handle"/><div className="sheet-header"><h2>{{history:'对话记录',models:'选择模型',settings:'我的',attach:'添加附件',draw:'画图设置'}[shownPanel]}</h2><IconButton label="关闭" onClick={()=>setPanel(null)}><X size={21}/></IconButton></div>
 {shownPanel==='draw'&&<><DrawSettings providers={providers} prefs={drawPrefs} setPrefs={setDrawPrefs} disabled={generating} onManage={()=>{setPanel(null);setProvPage({});}}/><button className="draw-done" onClick={()=>setPanel(null)}>完成</button></>}
 {shownPanel==='attach'&&<><div className="attach-options">{!isDesktop&&<button onClick={()=>void camera()}><span className="orange"><Camera size={26}/></span><b>拍照</b><small>看到什么，就问什么</small></button>}<button onClick={()=>void pickAttachments('image')}><span className="blue"><Image size={26}/></span><b>{isDesktop?'选择图片':'相册'}</b><small>图片识别与分析</small></button><button onClick={()=>void pickAttachments('document')}><span className="violet"><Paperclip size={26}/></span><b>文件</b><small>阅读、总结与问答</small></button><button onClick={enterDraw}><span className="pink"><Palette size={26}/></span><b>画图</b><small>文字生成图片</small></button><button onClick={()=>{setPanel(null);toggleSearch();}}><span className="blue"><Globe size={26}/></span><b>联网搜索{searchOn?' · 开':''}</b><small>先搜再答，标出来源</small></button><button disabled={!chat||generating||compacting} onClick={()=>{setPanel(null);void compact();}}><span className="orange"><Archive size={26}/></span><b>压缩上下文</b><small>长对话省 token</small></button><button disabled={!chat} onClick={()=>{setPanel(null);void exportChat();}}><span className="violet"><Share2 size={26}/></span><b>导出对话</b><small>Markdown 文件</small></button></div><p className="sheet-note">每次最多 9 个附件，单个不超过 15 MB。图片发送给所选模型；文件提取文字后发送，暂不识别扫描 PDF。图片问答需要模型支持识图。</p></>}
 {shownPanel==='models'&&<>{providers.length>0&&<div className="group-pick"><span>API 接入</span><div>{providers.map(p=><button key={p.id} className={p.id===browseP?.id?'on':''} onClick={()=>{setBrowse(p.id);setSearch('');}}><b>{p.name}</b><small>{p.models.filter(isChatModel).length}</small></button>)}<button onClick={()=>{setPanel(null);setProvPage({});}}><Plus size={13}/><b>管理</b></button></div></div>}{(browseP?.models.filter(isChatModel).length||0)>8&&<div className="search-input"><Search size={18}/><input aria-label="搜索模型" placeholder="搜索模型" value={search} onChange={e=>setSearch(e.target.value)}/></div>}<div className="model-list">{modelLoading?<div className="empty-list"><LoaderCircle className="spin"/>读取接入…</div>:(browseP?.models||[]).filter(isChatModel).filter(m=>m.toLowerCase().includes(search.toLowerCase())).map(m=><button disabled={!isDesktop&&generating} key={m} onClick={()=>{if(browseP){setProvId(browseP.id);setModel(m);}setModelError('');setPanel(null);}}><span className="model-avatar">{m.slice(0,1).toUpperCase()}</span><span><b>{m}</b><small>{browseP?.name}{(()=>{const c=capsOf(browseP,m);return (c.vision?' · 识图':'')+(c.reasoning?' · 思考':'');})()}</small></span>{m===model&&browseP?.id===provId&&<Check className="selected" size={20}/>}</button>)}{!modelLoading&&browseP&&!browseP.models.some(isChatModel)&&<div className="empty-list">这个接入还没有聊天模型<button className="retry-models" onClick={()=>{setPanel(null);setProvPage({edit:browseP.id});}}>去获取模型</button></div>}{!modelLoading&&!providers.length&&<div className="empty-list">还没有 API 接入<button className="retry-models" onClick={()=>{setPanel(null);setProvPage({edit:'new'});}}>添加接入</button></div>}</div>{caps.reasoning&&browseP?.id===provId&&<div className="effort-pick"><span><Brain size={15}/>思考</span><div className="caps-seg">{['',...caps.efforts].map(e=><button key={e||'def'} className={effort===e?'on':''} onClick={()=>setEffort(e)}>{e?effortLabel(e):'默认'}</button>)}</div></div>}{generating&&<p className="sheet-note">{isDesktop?'当前回复继续使用原模型，下一条消息使用新选择。':'请先停止当前回答，再切换模型。'}</p>}</>}
 </section></div>}
 {shownDelete&&<Confirm leaving={deleteLeaving||!deleteChat} title="删除这段对话？" text="删除后无法恢复。" confirm="删除" onCancel={()=>setDeleteChat(null)} onConfirm={()=>{if(!deleteChat)return;if(deleteChat.id===currentId)void newChat();setChats(cs=>cs.filter(c=>c.id!==deleteChat.id));setDeleteChat(null);}}/>}
 {shownEdit&&<div className={'confirm-backdrop'+(editLeaving||!editChat?' leaving':'')}><div className="confirm-box"><h3>重命名对话</h3><input aria-label="新的会话标题" autoFocus value={rename} maxLength={60} onChange={e=>setRename(e.target.value)}/><div><button onClick={()=>setEditChat(null)}>取消</button><button className="primary" disabled={!rename.trim()} onClick={()=>{if(!editChat)return;setChats(cs=>cs.map(c=>c.id===editChat.id?{...c,title:rename.trim(),titleSource:'manual' as const}:c));setEditChat(null);}}>保存</button></div></div></div>}
 
 </>)}
 {isDesktop&&pluginPage&&<PluginMarket onSearch={()=>{setPluginPage(false);setSearchPage(true);}} onCompact={()=>{setPluginPage(false);setProfileStart('compact');setPanel('settings');}} onClose={()=>setPluginPage(false)} notify={notify}/>}
 {isDesktop&&windowLayer(<><ToolApproval/><DesktopCloseDialog/></>)}
 {isDesktop&&panel==='attach'&&<DesktopCommandMenu onClose={()=>setPanel(null)} onFile={()=>void pickAttachments('document')} onImage={()=>void pickAttachments('image')} drawMode={drawMode} onDraw={()=>drawMode?setDrawMode(false):enterDraw()} onEffort={caps.reasoning&&!drawMode?()=>setEffortMenuRequest(n=>n+1):undefined} onSearch={toggleSearch} onCompact={()=>void compact()} onPermission={()=>setPermissionMenuRequest(value=>value+1)} onModel={openModels} onExport={()=>{if(chat){setExportScope([chat]);setExportOpen(true);}}} searchOn={searchOn} canCompact={!!chat&&!generating&&!compacting} canExport={!!chat}/>}
 {windowLayer(<>
 {updateInstallPrompt&&<Confirm title="更新将中断当前任务" text="当前运行中的对话、工具任务和排队消息将被停止。继续后会先保存会话，再启动新版本安装器。" confirm="保存并更新" onCancel={()=>setUpdateInstallPrompt(false)} onConfirm={()=>installUpdate(true)}/>}
 {updateDialog}
 {shownToast&&<div className={'toast'+(toastLeaving||!toast?' leaving':'')+(toastAct?' with-act':'')} role="status"><span>{shownToast}</span>{toastAct&&<button onClick={()=>{const f=toastAct.fn;setToast('');setToastAct(null);f();}}>{toastAct.label}</button>}</div>}
 </>)}
 </div></PhoneRequests.Provider>;
}
function greeting(){const h=new Date().getHours();return h<6?'夜深了':h<11?'早上好':h<14?'中午好':h<18?'下午好':'晚上好';}
export function Confirm({title,text,confirm,onCancel,onConfirm,leaving=false}:{title:string;text:string;confirm:string;onCancel:()=>void;onConfirm:()=>void;leaving?:boolean}){return <div className={'confirm-backdrop'+(leaving?' leaving':'')}><div className="confirm-box" role="alertdialog" aria-modal="true" aria-label={title}><h3>{title}</h3><p>{text}</p><div><button onClick={onCancel}>取消</button><button className="danger" onClick={onConfirm}>{confirm}</button></div></div></div>;}
function windowLayer(children:ReactNode){
 // 壁纸和侧栏都可能创建独立层叠上下文，窗口级弹窗要和它们共用窗口边界。
 return isDesktop?createPortal(children,document.body):children;
}

type ComposerMode=PermissionMode|'ask';
export function ComposerPermissions({debugTask,mode,onMode,disabled,requestOpen=0}:{debugTask:boolean;mode:ComposerMode;onMode:(next:ComposerMode)=>void;disabled:boolean;requestOpen?:number}){
 const [open,setOpen]=useState(false),[fullPrompt,setFullPrompt]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null),dialog=useRef<HTMLDialogElement>(null),heading=useId(),menuId=useId();
 const [position,setPosition]=useState({left:0,bottom:0});
 const choices=[
  {id:'ask',name:'询问',description:'每次执行前问你'},
  {id:'workspace',name:'工作区',description:'工作区内读写直接执行，其余问你'},
  {id:'full',name:'完全权限',description:'直接执行'+(debugTask?'，烧录、危险参数、改构建配置仍会问你':'')},
 ] as const;
 const selected=choices.find(item=>item.id===mode)??PERMISSIONS.find(item=>item.id===mode);
 function show(){
  if(disabled)return;
  const rect=trigger.current?.getBoundingClientRect?.();
  if(rect)setPosition({left:Math.max(8,Math.min(rect.left,window.innerWidth-318)),bottom:window.innerHeight-rect.top+6});
  setOpen(true);
 }
 function close(){setOpen(false);trigger.current?.focus();}
 useEffect(()=>{if(requestOpen)show();},[requestOpen]);
 useEffect(()=>{
  if(!open)return;
  const active=menu.current?.querySelector?.<HTMLButtonElement>('[aria-checked=true]')??menu.current?.querySelector?.<HTMLButtonElement>('button');
  active?.focus();window.addEventListener('resize',close);return ()=>window.removeEventListener('resize',close);
 },[open]);
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 useEffect(()=>{if(fullPrompt)dialog.current?.showModal();},[fullPrompt]);
 useBack(open,close);useBack(fullPrompt,()=>setFullPrompt(false));
 return <div className="workspace-controls composer-permissions" role="group" aria-label="执行权限">
  <button ref={trigger} type="button" aria-label="工具执行权限" aria-haspopup="menu" aria-expanded={open} aria-controls={open?menuId:undefined} className={'permission-current'+(mode==='full'?' full':'')} title={'执行权限：'+selected?.name} disabled={disabled} onClick={()=>open?close():show()}>
   <Shield size={16}/></button>
  {open&&createPortal(<><button type="button" className="permission-scrim" aria-label="关闭权限菜单" onClick={close}/>
   <div ref={menu} id={menuId} role="menu" className="permission-menu" aria-label="执行权限" style={position}
    onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))setOpen(false);}}
    onKeyDown={e=>{
     if(e.key==='Escape'){e.stopPropagation();close();}
     if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();const items=Array.from(e.currentTarget.querySelectorAll('button')),i=items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i+items.length+(e.key==='ArrowDown'?1:-1))%items.length]?.focus();
     }
    }}>
    {choices.map(item=><button key={item.id} type="button" role="menuitemradio" aria-checked={mode===item.id} onClick={()=>{
     close();if(item.id==='full'&&mode!=='full')setFullPrompt(true);else onMode(item.id);
    }}><span><b>{item.name}</b><small>{item.description}</small></span>{mode===item.id&&<Check size={15}/>}</button>)}
   <p className="permission-hint">只读查询在任何档位都不弹窗</p></div></>,document.body)}
  {fullPrompt&&createPortal(<dialog ref={dialog} className="full-permission-dialog" role="alertdialog" aria-labelledby={heading} onCancel={e=>{e.preventDefault();setFullPrompt(false);}}>
   <h2 id={heading}><Shield size={22}/>启用完全权限？</h2><p>模型可以自动执行已启用插件的工具和命令，并可读取、修改工作区以外的文件。请确认你信任当前模型、插件来源和正在执行的任务。</p>
   <div className="full-permission-actions"><button autoFocus type="button" onClick={()=>setFullPrompt(false)}>取消</button><button type="button" className="confirm-full-permission" onClick={()=>{setFullPrompt(false);onMode('full');}}>确认启用</button></div>
  </dialog>,document.body)}
 </div>;
}
export default App;
