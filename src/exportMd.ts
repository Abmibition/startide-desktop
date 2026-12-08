import {chatKind} from './chatKind';
import type {Attachment,Chat,ToolActivity} from './types';
import type {ModelRef,ReportFile,ReportRecord} from './ext';
import type JSZip from 'jszip';
import {planSummary,reportCriteria,SERIAL_HISTORY_LIMIT,serialHighlights,statusText} from './autodebugRules';
const t=(n:number)=>new Date(n).toLocaleString('zh-CN',{hour12:false});
/**
 * 一个对话转成 Markdown。images 给了时（导出全部对话 + 包含图片），图片用相对路径引用，
 * 回调负责把 data URL 存成 images/ 下的文件并返回文件名；不给时只写「［图片］」占位。
 */
type ImageWriter=(dataUrl:string,hint:string)=>string;
export function toMarkdown(c:Chat,me:string,...archive:[]|[ImageWriter|undefined]){
 const [images]=archive;
 // 单篇导出没有第三个参数。旧 ZIP 入口关闭“包含图片”时会显式传入 undefined。
 if(c.ext?.autodebug)return debugMarkdown(c,me,{images,includeImages:!archive.length||!!images});
 const lines=[`# ${c.title}`,'',`> 导出自 StarTide · ${t(Date.now())} · ${c.messages.length} 条消息`,''];
 if(chatKind(c)!=='chat'){
  // 元数据只放在消息前。旧版本会跳过，不影响原来的 Markdown 阅读和导入。
  const data={kind:chatKind(c),ext:c.ext,model:c.model,provider:c.provider,updatedAt:c.updatedAt,record:c.debugRecord};
  lines.push('<!-- StarTide-session-v1 '+JSON.stringify(data).replace(/</g,'\\u003c').replace(/>/g,'\\u003e')+' -->','');

 }
 if(c.summary)lines.push('<details><summary>压缩摘要</summary>','',c.summary.text,'','</details>','');
 for(const m of c.messages){
  lines.push(`## ${m.role==='user'?(me||'我'):(m.model||'AI')}  ·  ${t(m.createdAt)}`,'');
  for(const a of m.attachments||[]){
   if(a.kind==='image')lines.push(images&&a.data?`![${a.name}](images/${images(a.data,c.title)})`:`*［图片：${a.name}］*`);
   else lines.push(`*［文件：${a.name}］*`);
  }
  if(m.attachments?.length)lines.push('');
  if(m.draw){lines.push(`*［${m.draw.edit?'改图':'画图'}：${m.draw.prompt}］*`,'');if(images&&m.draw.image)lines.push(`![${m.draw.prompt.slice(0,40)}](images/${images(m.draw.image,c.title)})`,'');}
  if(m.content)lines.push(m.content,'');
  if(m.search?.hits.length)lines.push('参考来源：',...m.search.hits.map((h,i)=>`${i+1}. [${h.title}](${h.url})`),'');
 }
 return lines.join('\n');
}
/** 文件名里的非法字符换成 _，同名加 (2)(3)… */
export function safeName(name:string,used:Set<string>,ext:string){
 const clean=wellFormed(name).replace(/[\\/:*?"<>|\r\n\t]+/g,'_').replace(/\s+/g,' ').trim();
 const base=Array.from(clean).slice(0,60).join('')||'未命名';
 let n=base,i=2;while(used.has((n+ext).toLowerCase()))n=`${base} (${i++})`;used.add((n+ext).toLowerCase());return n+ext;
}

export const isReportImage=(value:unknown):value is `data:image/${string}`=>typeof value==='string'&&/^data:image\/(?:jpeg|png|webp|gif|bmp|avif);base64,[\w+/=\s]+$/i.test(value);
const embeddedImage=/(data:image\/(?:jpeg|png|webp|gif|bmp|avif);base64,[A-Za-z0-9+/]+={0,2})/gi;
const cell=(s:string)=>s.replace(/\\/g,'\\\\').replace(/\|/g,'\\|').replace(/\r?\n/g,'<br>')||'—';
// 旧会话标题可能截在表情中间。Unicode 模式只替换孤立的代理项，文件名和链接使用相同的文字。
const wellFormed=(s:string)=>s.replace(/[\uD800-\uDFFF]/gu,'\uFFFD');
const destination=(s:string)=>encodeURI(wellFormed(s)).replace(/[()#?<>]/g,ch=>'%'+ch.charCodeAt(0).toString(16));
const caption=(s:string)=>s.replace(/[\r\n]/g,' ').replace(/[[\]\\]/g,'\\$&');
const jsonLine=(tag:string,data:unknown)=>'<!-- StarTide-'+tag+' '+JSON.stringify(data).replace(/</g,'\\u003c').replace(/>/g,'\\u003e')+' -->';
function code(text:string){
 let length=3;for(const m of text.matchAll(/^~+/gm))length=Math.max(length,m[0].length+1);
 const fence='~'.repeat(length);
 return [fence,text,fence].join('\n');
}

type Section={title:string;body:string;start:number;end:number};
function noteSections(text:string):Section[]{
 const lines=text.split(/\r?\n/),headings:{title:string;level:number;start:number;end:number}[]=[];
 const parents:typeof headings=[];let fence='';
 for(const [i,line] of lines.entries()){
  const marker=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
  if(marker){
   if(!fence)fence=marker[1];
   else if(marker[1][0]===fence[0]&&marker[1].length>=fence.length&&!marker[2].trim())fence='';
   continue;
  }
  const heading=!fence&&/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);if(!heading)continue;
  const level=heading[1].length;
  while(parents.length&&parents.at(-1)!.level>=level)parents.pop()!.end=i;
  const node={title:heading[2],level,start:i,end:lines.length};headings.push(node);parents.push(node);
 }
 return headings.map(h=>({...h,body:lines.slice(h.start+1,h.end).join('\n').trim()})).filter(h=>h.body);
}
function noteFindings(c:Chat){
 const notes=noteSections(c.debugRecord?.notes||'');
 const groups:[string,RegExp][]=[
  ['根因与修复',/根因|原因分析|最终修复|修复方案|修复措施|本轮结论/],
  ['已排除假设',/已[经]?排除|排除的假设/],['接线表',/接线|引脚对应/],['硬件现状',/硬件现状|硬件状态|当前硬件|设备现状/],['下一步',/下一步|后续计划|待办/],
 ];
 const sections=groups.map(([title,pattern])=>{
  const found:Section[]=[];
  for(const s of notes){
   if(s.start<(found.at(-1)?.end??0)||!pattern.test(s.title))continue;
   if(/本轮结论/.test(s.title)&&!/根因|修复/.test(s.body))continue;
   found.push(s);
  }
  if(title==='接线表'&&!found.length){
   // 老备份把接线方案写在回答里，保留原来的“默认方案”等限定语，避免当作实测接线。
   for(const m of [...c.messages].reverse())if(m.role==='assistant'){
    const s=noteSections(m.content).find(s=>pattern.test(s.title)&&/^\s*\|.+\|/m.test(s.body));
    if(s){found.push({...s,title:'对话中的方案 · '+s.title});break;}
   }
  }
  return {title,found};
 });
 return sections.filter(s=>s.found.length);
}
function jsonResult(preview?:string):Record<string,unknown>|undefined{
 if(!preview)return;
 const start=preview.indexOf('{'),end=preview.lastIndexOf('}');
 try{if(start>=0&&end>=start)return JSON.parse(preview.slice(start,end+1));}catch{/* 工具预览被截断时，从轮次指向的原文件取数据。 */}
}
function toolPhotos(tool:ToolActivity){
 const refs:unknown[]=[...(tool.phoneReply?.files||[])];
 if(['phone_ask','phone_capture','experiment'].includes(tool.name)){
  const result=jsonResult(tool.preview);
  for(const value of [result?.photos,result?.files,result?.media])if(Array.isArray(value))refs.push(...value);
 }
 return [...new Set(refs.map(ref=>typeof ref==='string'?ref:ref&&typeof ref==='object'&&'path' in ref?ref.path:undefined)
  .filter((v):v is string=>typeof v==='string'&&(isReportImage(v)||/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(v))))];
}
export function reportPhotoData(c:Chat,ref:string):string|undefined{
 if(isReportImage(ref))return ref;
 const cached=(c.debugRecord as ReportRecord|undefined)?.photoData;
 const data=cached?.[ref]??cached?.[ref.replace(/\\/g,'/')]??cached?.[ref.replace(/\//g,'\\')];
 return isReportImage(data)?data:undefined;
}
type ReadAsset=(workspaceId:string,path:string)=>Promise<Uint8Array>;
async function readAsset(workspaceId:string,path:string){
 const {extInvoke}=await import('./ext');
 return (await extInvoke<{data:Uint8Array}>('workspace.preview',{id:workspaceId,path})).data;
}
export async function readReportPhoto(c:Chat,ref:string,read:ReadAsset=readAsset){
 const ext=/\.(png|jpe?g|gif|webp|avif|bmp)$/i.exec(ref)?.[1].toLowerCase();
 if(!c.workspaceId||!ext)throw Error('照片没有可用的本地来源');
 let bytes:Uint8Array|undefined;
 const taskId=c.ext?.autodebug?.taskId,path=ref.replace(/\\/g,'/');
 if(/^(?:[a-z][\w+.-]*:\/\/|\/\/)/i.test(path)&&!/^file:\/\/\//i.test(path))throw Error('照片没有可用的本地来源');
 // 旧备份可能只有工作区文件，较早的手机回执则需要按任务核对接收记录。
 if(read!==readAsset||!taskId||path.startsWith('.startide/runs/')){
  try{bytes=await read(c.workspaceId,path);}catch(e){if(read!==readAsset||!taskId)throw e;}
 }
 if(!bytes?.length&&taskId){
  const {extInvoke}=await import('./ext');
  try{bytes=(await extInvoke<{data:Uint8Array}>('hw.reportPhoto',{workspaceId:c.workspaceId,taskId,ref})).data;}
  catch(e){if(path.startsWith('.startide/runs/')||/^file:/i.test(path))throw e;bytes=await read(c.workspaceId,path);}
 }
 if(!bytes?.length)throw Error('照片内容为空');
 let binary='';
 for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
 return 'data:image/'+(ext==='jpg'?'jpeg':ext)+';base64,'+btoa(binary);
}
export async function loadReportPhotos(c:Chat,read:ReadAsset=readAsset){
 const refs=new Set([...(c.debugRecord?.rounds||[]).flatMap(r=>r.photos),...c.messages.flatMap(m=>(m.tools||[]).flatMap(toolPhotos))]);
 const photos:Record<string,string>={},missing:string[]=[];
 for(const ref of refs){
  if(reportPhotoData(c,ref))continue;
  try{photos[ref]=await readReportPhoto(c,ref,read);}catch{missing.push(ref);}
 }
 return {photos,missing};
}
function portableAttachment(a:Attachment){
 // 另一台电脑上的文件授权和分页缓存不通用，备份只携带可独立阅读的内容。
 const {path:_path,doc,...rest}=a;
 return {...rest,...(doc?{doc:{...doc,docId:undefined}}:{})};
}
function debugMarkdown(c:Chat,me:string,options:{images?:ImageWriter;includeImages?:boolean;files?:{name:string;path:string}[];warnings?:string[]}){
 const setup=c.ext!.autodebug!,record:ReportRecord=c.debugRecord||{rounds:[]},rows=reportCriteria(c);
 const images=new Map<string,{id:string;url:string}>();
 function photoId(data:string){
  if(options.includeImages===false)return undefined;
  let item=images.get(data);
  if(!item){
   const url=options.images?(c.archived?'../images/':'images/')+destination(options.images(data,c.title)):data;
   item={id:'startide-photo-'+(images.size+1),url};images.set(data,item);
  }
  return item.id;
 }
 function picture(ref:string,label:string){
  const data=reportPhotoData(c,ref),id=data&&photoId(data);
  return id?'!['+caption(label)+']['+id+']':'*［'+label+(data?'':' · 缺少照片文件')+'］*';
 }
 // 同一张照片可能同时是附件、轮次证据和手机工具结果，Markdown 与还原数据共用一份图像。
 function pack(tag:string,data:unknown){
  const packed=JSON.stringify(data,(key,v)=>{
   if(isReportImage(v))return {$photo:photoId(v)??null};
   if(key==='preview'&&typeof v==='string'&&v.includes('data:image/')){
    const parts=v.split(embeddedImage);if(parts.length>1)return {$preview:parts.map((part,i)=>i%2?{$photo:photoId(part)??null}:part)};
   }
   return v;
  });
  return jsonLine(tag,JSON.parse(packed));
 }
 const start=setup.startedAt??c.messages[0]?.createdAt;
 const ms=setup.elapsedMs??(start===undefined?undefined:Math.max(0,c.updatedAt-start));
 const seconds=ms===undefined?null:Math.floor(ms/1000);
 const team=c.ext?.team;
 const helpers=team?((team as {models?:ModelRef[]}).models??[team.vision,team.expert]):[];
 const models=[...new Set([team?.main.model||c.model,...helpers.map(ref=>ref?.model),...c.messages.filter(m=>m.role==='assistant').map(m=>m.model)].filter(Boolean))];
 const {dataFiles:_files,serialLog,...rest}=record;
 const portableRecord=serialLog?.length&&!options.files?.some(f=>f.name==='串口接收.jsonl')?{...rest,serialLog:serialLog.slice(-SERIAL_HISTORY_LIMIT)}:rest;
 const intro=['# '+c.title,'','> 导出自 StarTide · '+t(Date.now())+' · '+c.messages.length+' 条消息','',
  '## 调试报告','','| 总结 | 记录 |','| --- | --- |','| 目标 | '+cell(setup.goal)+' |',
  '| 结果 | 通过 '+rows.filter(r=>r.status==='pass').length+'/'+rows.length+' 条标准'+(rows.length?'':'（尚无已确认标准）')+' |',
  '| 用时 | '+(seconds===null?'未记录':(Math.floor(seconds/3600)?Math.floor(seconds/3600)+' 小时 ':'')+Math.floor(seconds%3600/60)+' 分 '+seconds%60+' 秒')+' |',
  '| 轮数 | '+record.rounds.length+' 轮 |','| 模型 | '+cell(models.join('、'))+' |', ''];
 if(record.plan){intro.push('### 已确认的工程与观察方案','','| 项目 | 设置 |','| --- | --- |',...planSummary(record.plan).map(([k,v])=>'| '+k+' | '+cell(v)+' |'),'');}
 intro.push('## 成功标准表','',
  '| 成功标准 | 验证方法 | 状态 | 证据 | 轮次 |','| --- | --- | --- | --- | --- |',
  ...rows.map(r=>'| '+[r.text,r.how,statusText[r.status],r.evidence||'',r.round===undefined?'':'第 '+r.round+' 轮'].map(cell).join(' | ')+' |'),'');
 if(!rows.length){
  intro.push('尚无已确认的成功标准。','');
  // 旧版的需求任务只有文字方案，把其中明确列出的标准带出来，不据此判定通过。
  for(const m of [...c.messages].reverse())if(m.role==='assistant'){
   const candidate=noteSections(m.content).find(s=>/成功标准/.test(s.title));
   if(candidate){intro.push('### 对话中提出的标准（待确认）','',candidate.body,'');break;}
  }
 }
 intro.push('## 时间线','');
 if(!record.rounds.length)intro.push('尚无轮次记录。','');
 for(const r of [...record.rounds].sort((a,b)=>a.n-b.n)){
  intro.push('### 第 '+r.n+' 轮 · '+t(r.at),'','- 改动文件　'+(r.changes.join('、')||'无记录'),
   '- 编译　'+(r.build?.ok?'成功':'未通过')+(r.build?.summary?' · '+r.build.summary:''),
   '- 烧录　'+(r.flash?.ok?'成功':'未通过')+(r.flash?.summary?' · '+r.flash.summary:''),
   '- 判断　'+(r.verdict||'待判断'),'');
  if(r.milestone)intro.push('已完成步骤　'+r.milestone,'');
  if(r.serial)intro.push('串口关键行','',code(serialHighlights(r.serial)),'');
  if(r.observation)intro.push(r.observation,'');
  r.photos.forEach((ref,i)=>intro.push(picture(ref,'第 '+r.n+' 轮照片 '+(i+1)),''));
 }
 if(options.files?.length)intro.push('### 原始数据','',...options.files.map(f=>'- ['+caption(f.name)+'](<'+destination(f.path)+'>)'),'');
 if(options.warnings?.length)intro.push('以下文件未能读取：','',...options.warnings.map(w=>'- '+w),'');
 for(const {title,found} of noteFindings(c)){
  intro.push('## '+title,'');for(const s of found){if(s.title!==title)intro.push('### '+s.title,'');intro.push(s.body,'');}
 }
 intro.push('## 附录 · 完整对话','');
 if(c.summary)intro.push('<details><summary>压缩摘要</summary>','',c.summary.text,'','</details>','');
 intro.push('<!-- StarTide-dialogue -->','');
 for(const m of c.messages){
  const {content,attachments,tools,...meta}=m;
  const body=content.replace(/\r\n?/g,'\n').split('\n'),extra:string[]=[];
  for(const a of attachments||[])extra.push(a.kind==='image'?picture(a.data||'','附件 · '+a.name):'*［文件：'+a.name+'］*','');
  if(m.draw){extra.push('*［'+(m.draw.edit?'改图':'画图')+'：'+m.draw.prompt+'］*','');if(m.draw.image)extra.push(picture(m.draw.image,'生成的图片'),'');}
  if(m.reasoning)extra.push('<details><summary>思考过程</summary>','',m.reasoning,'','</details>','');
  if(m.error)extra.push('运行出错　'+m.error,'');
  if(m.search?.hits.length)extra.push('参考来源：',...m.search.hits.map((h,i)=>(i+1)+'. ['+h.title+']('+h.url+')'),'');
  for(const tool of tools||[]){
   const status={waiting:'等待',running:'运行中',done:'完成',error:'出错',denied:'已拒绝',canceled:'已取消'}[tool.status];
   const title=tool.name.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
   extra.push('<details><summary>工具调用 · '+title+' · '+status+'</summary>','','参数','',code(JSON.stringify(tool.args,null,2)),'');
   if(tool.preview)extra.push('输出','',code(tool.preview.replace(embeddedImage,'［照片］')),'');
   if(tool.phoneReply)extra.push('手机回复','',code(JSON.stringify({...tool.phoneReply,files:undefined},null,2)),'');
   toolPhotos(tool).forEach((ref,i)=>extra.push(picture(ref,'工具照片 '+(i+1)),''));
   extra.push('</details>','');
  }
  const formatted=extra.join('\n').replace(/\r\n?/g,'\n');
  intro.push('## '+(m.role==='user'?(me||'我'):(m.model||'AI'))+'  ·  '+t(m.createdAt),'',
   pack('message-v1',{meta:{...meta,attachments:attachments?.map(portableAttachment),tools:tools?.map(({spill:_spill,...tool})=>tool)},lines:body.length,after:formatted.split('\n').length}),'',body.join('\n'),'',formatted,'');
 }
 const metadata=pack('session-v1',{report:1,kind:'autodebug',ext:c.ext,model:c.model,provider:c.provider,updatedAt:c.updatedAt,record:portableRecord,summary:c.summary,files:options.files});
 for(const {id,url} of images.values())intro.push('['+id+']: <'+url+'>');
 intro.push('',metadata,'<!-- StarTide-report-end-v1 -->','');
 return intro.join('\n');
}

/** 用户直接保存 .md 时，先取工作区照片；已导入的报告直接使用备份里的照片。 */
export async function prepareReportMarkdown(c:Chat,me:string,read?:ReadAsset){
 if(!c.ext?.autodebug)return toMarkdown(c,me);
 const {photos}=await loadReportPhotos(c,read);
 const record:ReportRecord={rounds:[],...c.debugRecord,photoData:{...(c.debugRecord as ReportRecord)?.photoData,...photos}};
 return debugMarkdown({...c,debugRecord:record},me,{});
}

async function reportFiles(c:Chat,read:ReadAsset){
 const record:ReportRecord=c.debugRecord||{rounds:[]},files:ReportFile[]=[],warnings:string[]=[];
 if(record.dataFiles?.length&&!c.workspaceId)return {files:record.dataFiles,warnings};
 const used=new Set<string>();
 function add(stem:string,ext:string,text:string){files.push({name:safeName(stem,used,ext),text});}
 if(record.serialLog?.length)add('串口接收','.jsonl',record.serialLog.map(s=>JSON.stringify(s)).join('\n')+'\n');
 for(const r of record.rounds)if(r.serial)add('第 '+r.n+' 轮-串口摘录','.txt',r.serial);
 const reports=new Map<string,string>(),raw=new Map<string,string>();
 const normalized=(path:string)=>path.replace(/\\/g,'/');
 const prefix='.startide/runs/'+c.ext!.autodebug!.taskId+'/';
 function asset(list:Map<string,string>,value:unknown,stem:string,extension:string){
  if(typeof value==='string'){const path=normalized(value);if(path.startsWith(prefix)&&!path.split('/').includes('..')&&path.endsWith(extension)&&!list.has(path))list.set(path,stem);}
 }
 for(const r of record.rounds)for(const file of r.experiments||[])asset(reports,file,'第 '+r.n+' 轮-实验','.json');
 for(const m of c.messages)for(const tool of m.tools||[])if(tool.name==='experiment'){
  const item=jsonResult(tool.preview);if(!item)continue;
  const stem='实验 '+(tool.args.change||tool.args.analysis||tool.callId);
  asset(reports,item.report,stem,'.json');asset(raw,item.raw,stem+'-串口原始数据','.jsonl');
  if(item.chart||item.series)add(stem+'-曲线','.json',JSON.stringify({metrics:item.metrics,chart:item.chart,series:item.series},null,2));
 }
 for(const [path,stem] of reports){
  if(!c.workspaceId){warnings.push(path);continue;}
  try{const text=new TextDecoder().decode(await read(c.workspaceId,path));add(stem,'.json',text);asset(raw,jsonResult(text)?.raw,stem+'-串口原始数据','.jsonl');}
  catch{warnings.push(path);}
 }
 for(const [path,stem] of raw){
  if(!c.workspaceId){warnings.push(path);continue;}
  try{add(stem,'.jsonl',new TextDecoder().decode(await read(c.workspaceId,path)));}
  catch{warnings.push(path);}
 }
 return {files,warnings};
}

function archiveFileText(file:ReportFile,withImages:boolean){
 if(withImages||!/\.(?:json|jsonl)$/i.test(file.name))return file.text;
 const remove=(line:string)=>{
  if(!line.includes('"media"')&&!line.includes('data:image/'))return line;
  try{
   return JSON.stringify(JSON.parse(line),(key,value)=>{
    // 实验 JSONL 在串口样本间也可能夹有拍摄字节。关闭图片时保留采样与媒体时间戳。
    if(key==='media'&&Array.isArray(value))return value.map(item=>{
     if(item&&typeof item==='object'){const {data:_bytes,...info}=item;return info;}
     return isReportImage(item)?undefined:item;
    });
    return isReportImage(value)?undefined:value;
   });
  }catch{return line;}
 };
 return file.name.endsWith('.jsonl')?file.text.split('\n').map(remove).join('\n'):remove(file.text);
}

/** name 是调用方已去重的 Markdown 文件名；证据目录随该文件归档。 */
export async function writeChatArchiveEntry(root:JSZip,c:Chat,me:string,name:string,withImages:boolean,usedImages:Set<string>,read:ReadAsset=readAsset){
 const dir=c.archived?root.folder('已归档')!:root;
 let k=0;
 const images:ImageWriter|undefined=withImages?(url,hint)=>{
  const mime=url.slice(11,url.indexOf(';'));
  const ext=mime==='png'||mime==='webp'||c.ext?.autodebug&&['gif','bmp','avif'].includes(mime)?'.'+mime:'.jpg';
  const file=safeName(hint+'-'+(++k),usedImages,ext);
  root.file('images/'+file,url.slice(url.indexOf(',')+1),{base64:true});return file;
 }:undefined;
 if(!c.ext?.autodebug){const md=toMarkdown(c,me,images);dir.file(name,c.archived?md.replace(/\]\(images\//g,'](../images/'):md);return;}
 const {files,warnings}=await reportFiles(c,read);
 const {photos,missing}=withImages?await loadReportPhotos(c,read):{photos:{},missing:[]};
 const folder='调试数据/'+name.replace(/\.md$/i,'')+'/';
 const refs=files.map(f=>{const path=folder+f.name;dir.file(path,archiveFileText(f,withImages));return {name:f.name,path};});
 const record:ReportRecord={rounds:[],...c.debugRecord,photoData:{...(c.debugRecord as ReportRecord)?.photoData,...photos}};
 dir.file(name,debugMarkdown({...c,debugRecord:record},me,{includeImages:withImages,images,files:refs,warnings:[...warnings,...missing]}));
}
