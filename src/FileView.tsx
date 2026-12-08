import {useEffect,useMemo,useRef,useState} from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {LoaderCircle} from 'lucide-react';
import {highlight} from './highlight';
import {decodeText,extOf,fileType} from './fileSources';
import type {FileType} from './fileSources';

/** 侧边预览中的一个文件：附件、工作区文件或本机临时打开的文件 */
export interface PreviewDoc {name:string;size:number;mime?:string;text?:string;dataUrl?:string;blob?:Blob;path?:string;modifiedAt?:number}
export type ViewMode='preview'|'source';
/** 能在「预览 / 源码」之间切换的类型 */
export const HAS_SOURCE:FileType[]=['markdown','html','csv','svg','json'];
export function typeLabel(t:FileType,doc:PreviewDoc){
 if(t==='pdf')return doc.blob?'PDF 原版预览':'PDF 文字预览';if(t==='docx')return doc.blob?'Word 排版预览':'Word 文字预览';
 return {image:'图片预览',markdown:'Markdown 预览',html:'网页预览（隔离运行）',csv:'表格预览',svg:'矢量图预览',json:'JSON 预览',code:'代码预览',text:'文字预览',binary:'不支持预览'}[t as string]||'预览';
}
function useText(doc:PreviewDoc){
 const [text,setText]=useState<string|null|undefined>(doc.text);
 useEffect(()=>{let alive=true;if(doc.text!==undefined){setText(doc.text);return;}if(!doc.blob){setText(undefined);return;}setText(undefined);void doc.blob.arrayBuffer().then(b=>{if(alive)setText(decodeText(new Uint8Array(b)));}).catch(()=>{if(alive)setText(null);});return()=>{alive=false;};},[doc]);
 return text;
}
// 图片统一转成 data URL：看图页的下载、打开和改图都需要拿到原始字节（页面 CSP 不允许 fetch blob:）
function useDataUrl(blob?:Blob,type?:string){
 const [url,setUrl]=useState('');
 useEffect(()=>{let alive=true;setUrl('');if(!blob)return;const reader=new FileReader();reader.onload=()=>{if(alive)setUrl(String(reader.result||''));};reader.readAsDataURL(type&&blob.type!==type?new Blob([blob],{type}):blob);return()=>{alive=false;reader.abort();};},[blob,type]);
 return url;
}
const IMAGE_MIME:Record<string,string>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',bmp:'image/bmp',ico:'image/x-icon',avif:'image/avif'};
const Loading=({label='正在读取…'}:{label?:string})=><div className="fv-state"><LoaderCircle size={18} className="spin"/>{label}</div>;
const Empty=({children}:{children:React.ReactNode})=><div className="fv-state">{children}</div>;

export function FileView({doc,mode,onOpenImage}:{doc:PreviewDoc;mode:ViewMode;onOpenImage?:(src:string,name:string)=>void}){
 const type=fileType(doc.name,doc.mime);
 if(type==='image')return <ImageView doc={doc} onOpen={onOpenImage}/>;
 if(type==='pdf'&&doc.blob)return <PdfView blob={doc.blob} fallback={doc.text}/>;
 if(type==='docx'&&doc.blob)return <DocxView blob={doc.blob} fallback={doc.text}/>;
 return <TextualView doc={doc} type={type} mode={HAS_SOURCE.includes(type)?mode:'preview'} onOpenImage={onOpenImage}/>;
}
function ImageView({doc,onOpen}:{doc:PreviewDoc;onOpen?:(src:string,name:string)=>void}){
 const blobUrl=useDataUrl(doc.dataUrl?undefined:doc.blob,IMAGE_MIME[extOf(doc.name)]);const src=doc.dataUrl||blobUrl;
 const [size,setSize]=useState('');
 if(!src)return doc.blob?<Loading/>:<Empty>历史记录未包含这张图片的数据。</Empty>;
 return <div className="fv-image"><button type="button" title="点击查看大图" onClick={()=>onOpen?.(src,doc.name)}><img src={src} alt={doc.name} draggable={false} onLoad={e=>setSize(e.currentTarget.naturalWidth+' × '+e.currentTarget.naturalHeight)}/></button>{size&&<small>{size} 像素 · 点击图片查看大图</small>}</div>;
}
function TextualView({doc,type,mode,onOpenImage}:{doc:PreviewDoc;type:FileType;mode:ViewMode;onOpenImage?:(src:string,name:string)=>void}){
 const text=useText(doc);const svgUrl=useDataUrl(type==='svg'&&doc.blob&&mode==='preview'?doc.blob:undefined,'image/svg+xml');
 if(text===undefined&&(doc.blob||doc.text!==undefined))return <Loading/>;
 if(type==='binary'||text===null)return <Empty>这类文件暂不支持在侧边预览，可以用「打开」交给 Windows 默认程序查看。</Empty>;
 if(text===undefined)return <Empty>历史备份未包含文件正文，请重新添加原文件。</Empty>;
 if(mode==='source')return <CodeView code={text} lang={extOf(doc.name)||'txt'}/>;
 if(type==='markdown')return <div className="fv-markdown markdown"><Markdown remarkPlugins={[remarkGfm]} components={{a:({href,children})=><a href={href} title={href} onClick={e=>e.preventDefault()}>{children}</a>,img:({src,alt})=>typeof src==='string'&&/^(data:image\/|https?:)/.test(src)?<img src={src} alt={alt||''} onClick={()=>onOpenImage?.(src,alt||'图片')}/>:<span className="fv-missing">［图片 {alt||src}］</span>}}>{text}</Markdown></div>;
 if(type==='html')return <HtmlView html={text}/>;
 if(type==='csv')return <CsvView text={text} tab={extOf(doc.name)==='tsv'}/>;
 if(type==='svg')return svgUrl?<div className="fv-image"><button type="button" onClick={()=>onOpenImage?.(svgUrl,doc.name)}><img src={svgUrl} alt={doc.name}/></button></div>:<div className="fv-image"><img src={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(text)} alt={doc.name}/></div>;
 if(type==='json'){let pretty=text;try{pretty=JSON.stringify(JSON.parse(text),null,2);}catch{}return <CodeView code={pretty} lang="json"/>;}
 if(type==='code')return <CodeView code={text} lang={extOf(doc.name)||doc.name.toLowerCase()}/>;
 return <pre className="fv-plain">{text}</pre>;
}
export function CodeView({code,lang}:{code:string;lang:string}){
 const [html,setHtml]=useState<string|null>(null);
 useEffect(()=>{let alive=true;setHtml(null);void highlight(code,lang).then(v=>{if(alive)setHtml(v);}).catch(()=>{});return()=>{alive=false;};},[code,lang]);
 const lines=useMemo(()=>{const n=code.split('\n').length;return Array.from({length:n},(_,i)=>i+1).join('\n');},[code]);
 return <div className="fv-code"><pre className="fv-gutter" aria-hidden="true">{lines}</pre>{html!==null?<pre className="hljs" dangerouslySetInnerHTML={{__html:html}}/>:<pre className="hljs">{code}</pre>}</div>;
}
// Word 等静态文档预览：不运行脚本、不联网，只显示排版
const CSP=`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:">`;
// 网页预览在 runner.html 隔离页面中运行（sandbox 无同源权限，拿不到应用存储和桌面接口），脚本与动画可正常执行
function HtmlView({html}:{html:string}){
 const frame=useRef<HTMLIFrameElement>(null),[run,setRun]=useState(0);
 useEffect(()=>{
  const onMessage=(event:MessageEvent)=>{const data=event.data;if(!frame.current||event.source!==frame.current.contentWindow||!data||data.stRunner!==1)return;if(data.type==='boot')frame.current.contentWindow?.postMessage({stRunner:1,type:'run',kind:'html',code:html},'*');};
  window.addEventListener('message',onMessage);return()=>window.removeEventListener('message',onMessage);
 },[html,run]);
 return <div className="fv-html"><button type="button" className="fv-rerun" title="重新运行" onClick={()=>setRun(value=>value+1)}>重新运行</button><iframe key={run} ref={frame} className="fv-frame" title="网页预览" src="/runner.html" sandbox="allow-scripts allow-modals allow-pointer-lock" referrerPolicy="no-referrer"/></div>;
}
function parseCsv(text:string,sep:string,limit:number){
 const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=c;continue;}
  if(c==='"'&&!cell)quoted=true;else if(c===sep){row.push(cell);cell='';}else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';if(rows.length>=limit)return {rows,more:true};}else cell+=c;}
 if(cell||row.length){row.push(cell);rows.push(row);}
 return {rows,more:false};
}
function CsvView({text,tab}:{text:string;tab:boolean}){
 const {rows,more}=useMemo(()=>{const first=text.split('\n',1)[0];const sep=tab?'\t':(first.split(';').length>first.split(',').length?';':',');return parseCsv(text,sep,1001);},[text,tab]);
 if(!rows.length)return <Empty>表格为空。</Empty>;
 const [head,...body]=rows;
 return <div className="fv-table"><table><thead><tr><th className="fv-row-no"/>{head.map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{body.map((r,i)=><tr key={i}><td className="fv-row-no">{i+1}</td>{head.map((_,j)=><td key={j}>{r[j]??''}</td>)}</tr>)}</tbody></table>{more&&<p className="fv-note">仅显示前 1000 行，完整内容请切换到源码或用默认程序打开。</p>}</div>;
}
function DocxView({blob,fallback}:{blob:Blob;fallback?:string}){
 const [html,setHtml]=useState<string|null|undefined>(undefined);
 useEffect(()=>{let alive=true;setHtml(undefined);void (async()=>{try{const mammoth=await import('mammoth/mammoth.browser');const result=await mammoth.convertToHtml({arrayBuffer:await blob.arrayBuffer()});if(alive)setHtml(result.value);}catch{if(alive)setHtml(null);}})();return()=>{alive=false;};},[blob]);
 if(html===undefined)return <Loading label="正在排版 Word 文档…"/>;
 if(html===null)return fallback?<pre className="fv-plain">{fallback}</pre>:<Empty>无法解析这个 Word 文档。</Empty>;
 const page=`<!doctype html><html><head>${CSP.replace("script-src 'unsafe-inline'; ","")}<style>body{margin:0;background:#eef1f5;font:15px/1.75 "Microsoft YaHei","PingFang SC",sans-serif;color:#1f2633}.page{max-width:760px;margin:18px auto;background:#fff;padding:48px 56px;box-shadow:0 1px 6px #0002;min-height:900px;box-sizing:border-box}img{max-width:100%}table{border-collapse:collapse;margin:10px 0}td,th{border:1px solid #c9d0da;padding:5px 8px}h1,h2,h3{line-height:1.4}</style></head><body><div class="page">${html}</div></body></html>`;
 return <iframe className="fv-frame fv-docx" title="Word 预览" sandbox="" srcDoc={page}/>;
}
type PdfDoc={numPages:number;getPage:(n:number)=>Promise<{getViewport:(o:{scale:number})=>{width:number;height:number};render:(o:unknown)=>{promise:Promise<void>;cancel:()=>void}}>;destroy:()=>Promise<void>};
function PdfView({blob,fallback}:{blob:Blob;fallback?:string}){
 const box=useRef<HTMLDivElement>(null);const [pdf,setPdf]=useState<PdfDoc|null|undefined>(undefined);const [width,setWidth]=useState(0);
 useEffect(()=>{let alive=true,doc:PdfDoc|undefined;setPdf(undefined);void (async()=>{try{const pdfjs=await import('pdfjs-dist');pdfjs.GlobalWorkerOptions.workerSrc=new URL('pdfjs-dist/build/pdf.worker.min.mjs',import.meta.url).href;doc=await pdfjs.getDocument({data:new Uint8Array(await blob.arrayBuffer()),isEvalSupported:false}).promise as unknown as PdfDoc;if(alive)setPdf(doc);else void doc.destroy();}catch{if(alive)setPdf(null);}})();return()=>{alive=false;if(doc)void doc.destroy();};},[blob]);
 useEffect(()=>{const el=box.current;if(!el)return;let t=0;const ro=new ResizeObserver(()=>{clearTimeout(t);t=window.setTimeout(()=>setWidth(Math.floor(el.clientWidth)),120);});ro.observe(el);setWidth(Math.floor(el.clientWidth));return()=>{ro.disconnect();clearTimeout(t);};},[pdf]);
 if(pdf===undefined)return <Loading label="正在打开 PDF…"/>;
 if(pdf===null)return fallback?<pre className="fv-plain">{fallback}</pre>:<Empty>无法解析这个 PDF。</Empty>;
 const pages=Math.min(pdf.numPages,200);
 return <div className="fv-pdf" ref={box}>{width>0&&Array.from({length:pages},(_,i)=><PdfPage key={i} pdf={pdf} n={i+1} width={width-32}/>)}{pdf.numPages>pages&&<p className="fv-note">仅显示前 200 页。</p>}</div>;
}
function PdfPage({pdf,n,width}:{pdf:PdfDoc;n:number;width:number}){
 const canvas=useRef<HTMLCanvasElement>(null),wrap=useRef<HTMLDivElement>(null);const [visible,setVisible]=useState(n<=2);const [ratio,setRatio]=useState(1.414);
 useEffect(()=>{const el=wrap.current;if(!el||visible)return;const io=new IntersectionObserver(e=>{if(e.some(x=>x.isIntersecting)){setVisible(true);io.disconnect();}},{rootMargin:'600px'});io.observe(el);return()=>io.disconnect();},[visible]);
 useEffect(()=>{if(!visible||width<50)return;let task:{cancel:()=>void}|undefined,alive=true;void (async()=>{const page=await pdf.getPage(n);const base=page.getViewport({scale:1});setRatio(base.height/base.width);const dpr=window.devicePixelRatio||1;const vp=page.getViewport({scale:width/base.width*dpr});const c=canvas.current;if(!c||!alive)return;c.width=Math.floor(vp.width);c.height=Math.floor(vp.height);const r=page.render({canvasContext:c.getContext('2d'),viewport:vp});task=r;await r.promise.catch(()=>{});})();return()=>{alive=false;task?.cancel();};},[visible,width,pdf,n]);
 return <div className="fv-pdf-page" ref={wrap} style={{width,height:width*ratio}}><canvas ref={canvas} style={{width,height:width*ratio}}/><small>{n}</small></div>;
}
