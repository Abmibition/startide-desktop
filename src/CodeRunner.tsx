import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowLeft,Copy,Download,LoaderCircle,Maximize2,Minimize2,Play,Share2,Square,WrapText,X} from 'lucide-react';
import {highlight} from './highlight';
import {useBack} from './back';
import {api,isNative,isDesktop} from './service';
import {shareFile,saveText} from './desktop';
import type React from 'react';

export type RunKind='html'|'js'|'python';
/** 从代码块的 language-xxx 判断能不能运行 */
export function runKind(lang:string,code:string):RunKind|null{
 const l=lang.toLowerCase();
 if(['python','py','python3'].includes(l))return 'python';
 if(['html','htm','xhtml'].includes(l))return 'html';
 if(['js','javascript','jsx','mjs'].includes(l))return /\b(import|export)\s+[\w{*]/.test(code)&&!/<script/i.test(code)?null:'js';
 if(!l&&/^\s*<(!doctype|html)/i.test(code))return 'html';
 return null;
}
interface Line{level:'log'|'warn'|'error'|'out'|'err'|'status';text:string}
const PY_TIMEOUT=30_000;
let pyWorker:Worker|null=null;
function worker(){pyWorker??=new Worker(new URL('/py-worker.mjs',location.href),{type:'module'});return pyWorker;}

export function CodeRunner({kind,code,onClose,page=false}:{kind:RunKind;code:string;onClose:()=>void;page?:boolean}){
 const [lines,setLines]=useState<Line[]>([]),[running,setRunning]=useState(true),[full,setFull]=useState(false),[runId,setRunId]=useState(0);
 const frame=useRef<HTMLIFrameElement>(null);
 const add=(l:Line)=>setLines(ls=>ls.length>500?ls:[...ls,l]);
 // HTML / JS：交给沙箱页面
 useEffect(()=>{
  if(kind==='python')return;
  setLines([]);setRunning(true);
  const onMsg=(e:MessageEvent)=>{
   const d=e.data;if(!frame.current||e.source!==frame.current.contentWindow||!d||d.stRunner!==1)return;
   if(d.type==='boot')frame.current.contentWindow?.postMessage({stRunner:1,type:'run',kind,code},'*');
   else if(d.type==='ready')setRunning(false);
   else if(d.type==='log')add({level:d.level==='error'?'error':d.level==='warn'?'warn':'log',text:String(d.text)});
  };
  window.addEventListener('message',onMsg);
  return()=>window.removeEventListener('message',onMsg);
 },[kind,code,runId]);
 // Python：后台线程，超时就整个结束掉再建新的
 useEffect(()=>{
  if(kind!=='python')return;
  setLines([]);setRunning(true);
  const w=worker();let done=false;
  const timer=setTimeout(()=>{if(done)return;done=true;w.terminate();pyWorker=null;add({level:'err',text:`运行超过 ${PY_TIMEOUT/1000} 秒，已强制停止（可能有死循环）`});setRunning(false);},PY_TIMEOUT);
  const onMsg=(e:MessageEvent)=>{const d=e.data;if(done)return;if(d.type==='done'){done=true;clearTimeout(timer);setRunning(false);}else add({level:d.type,text:String(d.text)});};
  const onErr=(e:ErrorEvent)=>{if(done)return;done=true;clearTimeout(timer);add({level:'err',text:'Python 运行环境出错：'+(e.message||'未知错误')});w.terminate();pyWorker=null;setRunning(false);};
  w.addEventListener('message',onMsg);w.addEventListener('error',onErr);
  w.postMessage({code});
  return()=>{clearTimeout(timer);w.removeEventListener('message',onMsg);w.removeEventListener('error',onErr);if(!done){w.terminate();pyWorker=null;}};
 },[kind,code,runId]);
 function stop(){if(kind==='python'){pyWorker?.terminate();pyWorker=null;add({level:'status',text:'已停止'});setRunning(false);}else onClose();}
 const visible=lines.filter(l=>l.level!=='status'||running);
 return <div className={'runner'+(full?' full':'')+(page?' in-page':'')} onClick={e=>e.stopPropagation()}>
  <div className="runner-bar">
   <span className="runner-title">{running?<LoaderCircle size={14} className="spin"/>:<Play size={13}/>}{kind==='python'?'Python 输出':kind==='html'?'网页预览':'运行结果'}</span>
   <span className="runner-tools">
    {kind==='python'&&running&&<button onClick={stop} aria-label="停止运行"><Square size={13} fill="currentColor"/></button>}
    {!running&&<button onClick={()=>setRunId(n=>n+1)} aria-label="重新运行"><Play size={14}/></button>}
    {!page&&kind!=='python'&&<button onClick={()=>setFull(f=>!f)} aria-label={full?'退出全屏':'全屏'}>{full?<Minimize2 size={14}/>:<Maximize2 size={14}/>}</button>}
    {!page&&<button onClick={onClose} aria-label="关闭运行结果"><X size={15}/></button>}
   </span>
  </div>
  {kind!=='python'&&<iframe key={runId} ref={frame} className={'runner-frame '+kind} src="/runner.html" sandbox="allow-scripts allow-modals allow-pointer-lock" referrerPolicy="no-referrer" title="代码运行结果"/>}
  {(kind==='python'||visible.length>0)&&<pre className={'runner-out'+(kind==='python'?' py':'')}>{visible.length?visible.map((l,i)=><span key={i} className={'ro-'+l.level}>{l.text}{/\n$/.test(l.text)?'':'\n'}</span>):running?<span className="ro-status">正在运行…</span>:<span className="ro-status">（没有输出）</span>}</pre>}
  <p className="runner-note">{kind==='python'?'在本机运行 · 支持标准库和 numpy · 不能 input() 和读写文件':'在隔离沙箱中运行 · 读不到你的账号和对话'}</p>
 </div>;
}

const FOLD=12;
const EXT:Record<string,string>={python:'py',py:'py',javascript:'js',js:'js',typescript:'ts',ts:'ts',html:'html',css:'css',json:'json',bash:'sh',sh:'sh',shell:'sh',java:'java',c:'c',cpp:'cpp','c++':'cpp',go:'go',rust:'rs',kotlin:'kt',sql:'sql',yaml:'yaml',yml:'yaml',markdown:'md',md:'md',xml:'xml',php:'php',ruby:'rb',swift:'swift',lua:'lua'};
const fileName=(lang:string)=>`code-${new Date().toISOString().slice(0,10).replace(/-/g,'')}.${EXT[lang.toLowerCase()]||'txt'}`;
function useHighlight(code:string,lang:string,enabled:boolean){const [html,setHtml]=useState<string|null>(null);
 useEffect(()=>{if(!enabled){setHtml(null);return;}let alive=true;void highlight(code,lang).then(h=>{if(alive)setHtml(h);}).catch(()=>{});return()=>{alive=false;};},[code,lang,enabled]);return html;}
async function shareCode(code:string,lang:string,notify:(s:string)=>void){
 try{if(isDesktop){const name=fileName(lang);const extension=/\.[^.]+$/.exec(name)?.[0]||'.txt';const result=await saveText(name.slice(0,-extension.length),code,extension);if(result.saved)notify('代码已保存');return;}const {uri}=await api.exportText({name:fileName(lang).replace(/\.[^.]+$/,''),text:code});if(!isNative){notify('分享请在安卓 App 中使用');return;}const {Share}=await import('@capacitor/share');await Share.share({files:[uri],dialogTitle:'分享代码'});}
 catch(e){if(!/cancel|取消/i.test(String(e)))notify(String(e instanceof Error?e.message:e));}}

/** 对话里的代码块：头部「语言 · 运行 复制 下载 全屏」，语法高亮，超过 12 行折叠 */
export function CodeBlock({children,streaming,onCopy,notify}:{children:React.ReactNode;streaming:boolean;onCopy:(code:string)=>void;notify:(s:string)=>void}){
 const child=(Array.isArray(children)?children[0]:children) as {props?:{className?:string;children?:unknown}}|undefined;
 const lang=/language-([\w+#-]+)/.exec(child?.props?.className||'')?.[1]||'';
 const raw=(typeof child?.props?.children==='string'?child.props.children:Array.isArray(child?.props?.children)?(child!.props!.children as unknown[]).join(''):'').replace(/\n$/,'');
 const lines=raw.split('\n').length;
 const [page,setPage]=useState<null|'preview'|'code'>(null);
 const html=useHighlight(raw,lang,!streaming);
 const kind=streaming?null:runKind(lang,raw);
 const folded=lines>FOLD&&!streaming;
 return <div className={'code-block'+(folded?' folded':'')}>
  <div className="code-head"><span className="code-lang">{lang||'代码'}</span><span className="code-tools">
   {kind&&<button aria-label="运行" onClick={()=>setPage('preview')}><Play size={15}/></button>}
   <button aria-label="复制代码" onClick={()=>onCopy(raw)}><Copy size={15}/></button>
   <button aria-label="下载" disabled={streaming} onClick={()=>void shareCode(raw,lang,notify)}><Download size={15}/></button>
   <button aria-label="全屏" disabled={streaming} onClick={()=>setPage('code')}><Maximize2 size={15}/></button>
  </span></div>
  <pre onClick={()=>{if(folded&&!window.getSelection()?.toString())setPage('code');}}>{html!==null?<code className={'hljs language-'+lang} dangerouslySetInnerHTML={{__html:html}}/>:children}</pre>
  {folded&&<div className="code-more" onClick={()=>setPage('code')}>查看完整内容</div>}
  {page&&createPortal(<CodePage code={raw} lang={lang} kind={kind} start={page} onClose={()=>setPage(null)} notify={notify}/>,document.body)}
 </div>;
}

/** 二级页面：顶栏「← · 预览 | 代码 · 自动换行 · 分享」；代码页带行号（续行不编号），预览页运行代码 */
function CodePage({code,lang,kind,start,onClose,notify}:{code:string;lang:string;kind:RunKind|null;start:'preview'|'code';onClose:()=>void;notify:(s:string)=>void}){
 const [tab,setTab]=useState<'preview'|'code'>(kind?start:'code'),[wrap,setWrap]=useState(true);
 useBack(true,onClose);
 const html=useHighlight(code,lang,true);
 // 按行切开高亮结果：跨行的 <span> 在每行末尾补上闭合、下一行开头重新打开
 const rows=useMemo(()=>{if(html===null)return code.split('\n').map(l=>({html:null as string|null,text:l}));const out:{html:string|null;text:string}[]=[];let open:string[]=[];
  for(const line of html.split('\n')){const pre=open.join('');const tags=line.match(/<span[^>]*>|<\/span>/g)||[];for(const t of tags){if(t==='</span>')open.pop();else open.push(t);}out.push({html:pre+line+'</span>'.repeat(open.length),text:''});}return out;},[html,code]);
 return <div className="code-page" role="dialog" aria-modal="true" aria-label="代码">
  <header className="cp-top"><button className="icon-button" aria-label="返回" onClick={onClose}><ArrowLeft size={22}/></button>
   {kind?<div className="cp-tabs" role="tablist"><button role="tab" aria-selected={tab==='preview'} className={tab==='preview'?'on':''} onClick={()=>setTab('preview')}>预览</button><button role="tab" aria-selected={tab==='code'} className={tab==='code'?'on':''} onClick={()=>setTab('code')}>代码</button></div>:<span className="cp-lang">{lang||'代码'}</span>}
   <span className="cp-actions"><button className={'icon-button'+(wrap&&tab==='code'?' on':'')} aria-label="自动换行" aria-pressed={wrap} disabled={tab!=='code'} onClick={()=>setWrap(w=>!w)}><WrapText size={20}/></button><button className="icon-button" aria-label="分享" onClick={()=>void shareCode(code,lang,notify)}><Share2 size={19}/></button></span></header>
  <div className="cp-body">{tab==='code'?<div className={'cp-code hljs'+(wrap?' wrap':'')}>{rows.map((r,i)=><div key={i} className="cp-line"><span className="cp-no">{i+1}</span>{r.html!==null?<code dangerouslySetInnerHTML={{__html:r.html||'\u200b'}}/>:<code>{r.text||'\u200b'}</code>}</div>)}</div>
   :kind&&<CodeRunner kind={kind} code={code} onClose={()=>setTab('code')} page/>}</div>
  <p className="cp-foot">内容由 AI 生成</p>
 </div>;
}
