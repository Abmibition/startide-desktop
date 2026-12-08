import type {Attachment,Chat,Message,SearchHit} from './types';
import {normalizeChat} from './chatKind';
import type {ConfirmedPlan,ListenPort,ReportCriterion,ReportRecord,ReportRound,SerialSample} from './ext';
import type JSZip from 'jszip';
import {isReportImage} from './exportMd';
import {SERIAL_HISTORY_LIMIT} from './autodebugRules';
import {uid} from './types';

/**
 * 导入历史对话：读回 exportMd.ts 的 toMarkdown 写出的 Markdown（单个对话导出，或「导出全部对话」zip 里的每个 .md）。
 * 也兼容旧版 awen 的导出（第二行写的是「导出自 awen」）。
 * 格式：# 标题 → > 导出自 … → [压缩摘要 details] → 每条消息「## 名字  ·  2026/11/10 10:08:11」开头。
 */
const HEAD=/^## (.+?)  ·  (\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2}):(\d{2})\s*$/;
// 图片文件名可能带括号（同名时加的「 (2)」），提示词里可能有 ]，所以两边都按贪婪匹配到 images/ 路径
const IMG=/^!\[(.*)\]\(((?:\.\.\/)?images\/.+)\)\s*$/;
const PH_IMG=/^\*［图片：(.*)］\*\s*$/,PH_FILE=/^\*［文件：(.*)］\*\s*$/,DRAW=/^\*［(画图|改图)：([\s\S]*)］\*\s*$/;

function when(m:RegExpMatchArray){const [y,mo,d,h,mi,s]=m.slice(2,8).map(Number);
 // 有的引擎 hour12:false 会把零点写成 24
 return new Date(y,mo-1,d,h===24?0:h,mi,s).getTime();}

export interface ImportOptions {
 /** 图片相对路径 → data URL；zip 导入时从 images/ 里取，单个 .md 导入时没有图片 */
 image?:(path:string)=>string|undefined;
 archived?:boolean;
 /** 自己的昵称：标题行名字等于它的就是「我」 */
 me?:string;
}

/** 解析一个导出的 Markdown 对话；不是导出格式时返回 null */
export function parseChatMarkdown(text:string,opt:ImportOptions={}):Chat|null{
 const lines=text.replace(/\r\n?/g,'\n').replace(/^﻿/,'').split('\n');
 const t0=lines.findIndex(l=>l.startsWith('# '));if(t0<0)return null;
 const title=lines[t0].slice(2).trim()||'导入的对话';
 const report=reportHeader(lines);
 if(report){
  // 旧报告按 LF 计算消息边界，工具进度里的裸回车属于同一行。
  if(text.includes('\n')&&/\r(?!\n)/.test(text)){
   const original=text.split(/\r?\n/),header=reportHeader(original);
   if(header)try{const chat=parseReport(original,title,header,opt);if(chat)return chat;}catch{/* 混用行尾的文件仍可按统一换行读取。 */}
  }
  try{return parseReport(lines,title,report,opt);}catch{return null;}
 }
 const first=lines.findIndex((l,i)=>i>t0&&HEAD.test(l));
 const meta=lines.slice(t0+1,first<0?undefined:first).find(l=>SESSION.test(l))?.match(SESSION);
 // 消息块：按「## 名字  ·  时间」切开
 const blocks:{who:string;at:number;body:string[]}[]=[];
 for(let i=t0+1;i<lines.length;i++){const m=lines[i].match(HEAD);if(m){blocks.push({who:m[1].trim(),at:when(m),body:[]});continue;}if(blocks.length)blocks[blocks.length-1].body.push(lines[i]);}
 if(!blocks.length&&!meta)return null;
 // 谁是「我」：昵称对得上的；否则第一条消息的名字（对话总是我先说）
 const meName=opt.me&&blocks.some(b=>b.who===opt.me)?opt.me:blocks[0]?.who;
 const messages:Message[]=[];
 for(const b of blocks){
  const role=b.who===meName?'user':'assistant';
  const body=[...b.body];while(body.length&&!body[0].trim())body.shift();while(body.length&&!body[body.length-1].trim())body.pop();
  const attachments:Attachment[]=[];let draw:Message['draw'];let i=0;
  // 开头的附件行：图片 / 图片占位 / 文件占位
  for(;i<body.length;i++){const l=body[i];if(!l.trim())continue;
   const im=l.match(IMG);if(im&&!draw){const data=opt.image?.(im[2]);if(data)attachments.push({id:uid(),name:im[1]||'图片',kind:'image',mime:data.slice(5,data.indexOf(';'))||'image/jpeg',size:Math.round(data.length*.75),data});else attachments.push({id:uid(),name:im[1]||'图片',kind:'image',mime:'image/jpeg',size:0});continue;}
   const ph=l.match(PH_IMG);if(ph){attachments.push({id:uid(),name:ph[1]||'图片',kind:'image',mime:'image/jpeg',size:0});continue;}
   const pf=l.match(PH_FILE);if(pf){attachments.push({id:uid(),name:pf[1]||'文件',kind:'document',mime:'application/octet-stream',size:0});continue;}
   break;}
  // 画图记录：「*［画图：提示词］*」，下一行可能是生成的图
  const dm=body[i]?.match(DRAW);
  if(dm){draw={prompt:dm[2],size:'1024x1024',quality:'auto',edit:dm[1]==='改图'};i++;
   while(i<body.length&&!body[i].trim())i++;
   const im=body[i]?.match(IMG);if(im){const data=opt.image?.(im[2]);if(data)draw.image=data;i++;}}
  let rest=body.slice(i);
  // 末尾的「参考来源：」列表还原成搜索结果
  let search:Message['search'];
  const src=rest.lastIndexOf('参考来源：');
  if(src>=0){const hits:SearchHit[]=[];let ok=true;for(const l of rest.slice(src+1)){if(!l.trim())continue;const h=l.match(/^\d+\. \[(.*)\]\((.*)\)$/);if(!h){ok=false;break;}hits.push({title:h[1],url:h[2],snippet:''});}
   if(ok&&hits.length){search={query:'',hits,at:b.at};rest=rest.slice(0,src);}}
  while(rest.length&&!rest[0].trim())rest.shift();while(rest.length&&!rest[rest.length-1].trim())rest.pop();
  const content=rest.join('\n');
  if(!content&&!attachments.length&&!draw)continue;
  const m:Message={id:uid(),role,content,createdAt:b.at};
  if(attachments.length)m.attachments=attachments;if(draw)m.draw=draw;if(search)m.search=search;
  if(role==='assistant'&&b.who!=='AI')m.model=b.who;
  messages.push(m);
 }
 if(!messages.length&&!meta)return null;
 const model=[...messages].reverse().find(m=>m.role==='assistant'&&m.model)?.model||'';
 const chat:Chat={id:uid(),kind:'chat',title,messages,model,updatedAt:messages.at(-1)?.createdAt??Date.now(),titleSource:'manual',...(opt.archived?{archived:true}:{})};
 if(!meta)return chat;
 try{
  const data=JSON.parse(meta[1]);if(!data||typeof data!=='object')return messages.length?chat:null;
  const restored=normalizeChat({...chat,kind:data.kind,ext:data.ext,model:typeof data.model==='string'?data.model:model,provider:typeof data.provider==='string'?data.provider:undefined});
  if(!messages.length){if(!restored.ext)return null;if(Number.isFinite(data.updatedAt))restored.updatedAt=data.updatedAt;}
  if(restored.ext?.autodebug){
   // 备份在另一台电脑导入时不能复用原任务的工作区授权和笔记目录。
   restored.ext.autodebug={...restored.ext.autodebug,taskId:uid()};
   const record=restoreRecord(data.record);if(record)restored.debugRecord=record;
  }
  return restored;
 }catch{return messages.length?chat:null;}
}

/** 同一个对话导两次时不重复：标题、消息数、第一条和最后一条的时间（到秒）都一样就算重复 */
export const chatKey=(c:Chat)=>{const sec=(n?:number)=>n?Math.floor(n/1000):0;return [c.title,c.messages.length,sec(c.messages[0]?.createdAt),sec(c.messages[c.messages.length-1]?.createdAt)].join('|');};

/** 把 zip 里 md 文件里写的相对路径（images/x.png、../images/x.png）换成 zip 内的完整路径 */
export function resolvePath(mdPath:string,rel:string){
 const parts=mdPath.split('/').slice(0,-1);
 for(const segment of rel.split('/')){
  let p=segment;try{const decoded=decodeURIComponent(segment);if(!/[\\/]/.test(decoded))p=decoded;}catch{/* 旧备份可能直接使用带百分号的文件名。 */}
  if(p==='..')parts.pop();else if(p&&p!=='.')parts.push(p);
 }
 return parts.join('/');
}

const SESSION=/^<!-- StarTide-session-v1 (.+) -->$/;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const strings=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(s=>typeof s==='string');
function serialSample(s:unknown):SerialSample|undefined{
 if(object(s)&&typeof s.text==='string')return {text:s.text,...(typeof s.port==='string'?{port:s.port}:{}),...(typeof s.at==='number'&&Number.isFinite(s.at)?{at:s.at}:{})};
}
function archivedSerialTail(text:string){
 const samples:SerialSample[]=[];
 // 原文件随备份保留。倒序取最近的读数，避免把长实验的每一行都拆成对象。
 let end=text.length;
 while(end>0&&samples.length<SERIAL_HISTORY_LIMIT){
  const start=text.lastIndexOf('\n',end-1)+1,line=text.slice(start,end).trim();
  if(line)try{const s=serialSample(JSON.parse(line));if(s)samples.push(s);}catch{/* 忽略残缺的采样行。 */}
  end=start-1;
 }
 return samples.reverse();
}
function restoreRecord(value:unknown):ReportRecord|undefined{
 if(!object(value)||!Array.isArray(value.rounds))return;
 const rounds:ReportRound[]=value.rounds.filter((v:ReportRound)=>v&&Number.isInteger(v.n)&&Number.isFinite(v.at)&&typeof v.verdict==='string'&&typeof v.serial==='string'&&strings(v.changes)&&Array.isArray(v.photos))
  .map((v:ReportRound)=>({...v,photos:v.photos.filter((f):f is string=>typeof f==='string'),build:{...v.build,ok:v.build?.ok===true,summary:String(v.build?.summary||'')},flash:{...v.flash,ok:v.flash?.ok===true},milestone:typeof v.milestone==='string'?v.milestone:undefined,...(v.experiments&&!strings(v.experiments)?{experiments:undefined}:{})}));
 const r:ReportRecord={rounds,notes:typeof value.notes==='string'?value.notes:undefined,state:typeof value.state==='string'?value.state:undefined};
 if(object(value.plan)&&object(value.plan.config)){
  const cfg=value.plan.config,plan=value.plan;
  const ports=(v:unknown):v is ListenPort[]=>Array.isArray(v)&&v.every(p=>object(p)&&typeof p.port==='string'&&Number.isFinite(p.baud)&&typeof p.purpose==='string');
  if(typeof cfg.build==='string'&&typeof cfg.flash==='string'&&typeof cfg.kind==='string'&&(!cfg.listen||ports(cfg.listen))){
   r.plan={config:cfg as ConfirmedPlan['config']};
   if(object(plan.observe)&&ports(plan.observe.listen)&&typeof plan.observe.notes==='string'&&['never','ask','auto'].includes(String(plan.observe.photo)))r.plan.observe=plan.observe as ConfirmedPlan['observe'];
  }
 }
 if(Array.isArray(value.criteria))r.criteria=value.criteria.filter((c:ReportCriterion)=>c&&typeof c.id==='string'&&typeof c.text==='string'&&typeof c.how==='string'&&['pass','fail','untested'].includes(c.status))
  .map(({id,text,how,status,evidence,round})=>({id,text,how,status,...(typeof evidence==='string'?{evidence}:{}),...(Number.isInteger(round)?{round}:{})}));
 if(Array.isArray(value.serialLog))r.serialLog=value.serialLog.slice(-SERIAL_HISTORY_LIMIT).flatMap(s=>serialSample(s)??[]);
 if(object(value.photoData))r.photoData=Object.fromEntries(Object.entries(value.photoData).filter((e):e is [string,string]=>isReportImage(e[1])));
 return r;
}
type ReportHeader={ext?:Chat['ext'];updatedAt?:number;model?:string;provider?:string;summary?:Chat['summary'];record?:unknown;files?:{name:string;path:string}[]};
function reportHeader(lines:string[]):ReportHeader|undefined{
 let end=lines.length-1;while(end>0&&!lines[end].trim())end--;
 if(lines[end]!=='<!-- StarTide-report-end-v1 -->')return;
 const match=lines[end-1]?.match(SESSION);if(!match)return;
 try{const data=JSON.parse(match[1]);if(data?.report===1&&data.kind==='autodebug')return data;}catch{/* 残缺报告仍可按旧版消息格式读取。 */}
}
function parseReport(lines:string[],title:string,data:ReportHeader,opt:ImportOptions):Chat|null{
 const photos=new Map<string,string>();
 for(const line of lines){
  const m=/^\[(startide-photo-\d+)\]: <(.+)>$/.exec(line);if(!m)continue;
  const url=isReportImage(m[2])?m[2]:/^(?:\.\.\/)?images\//.test(m[2])?opt.image?.(m[2]):undefined;
  if(url&&isReportImage(url))photos.set(m[1],url);
 }
 const unpack=(s:string)=>JSON.parse(s,(_key,v)=>{
  if(object(v)&&Object.keys(v).length===1){
   if('$photo' in v)return typeof v.$photo==='string'?photos.get(v.$photo):undefined;
   if(Array.isArray(v.$preview))return v.$preview.join('');
  }
  return v;
 });
 const messages:Message[]=[],marker=lines.indexOf('<!-- StarTide-dialogue -->');
 if(marker<0)return null;
 for(let i=marker+1;i<lines.length;i++){
  const row=/^<!-- StarTide-message-v1 (.+) -->$/.exec(lines[i]);if(!row)continue;
  const item=unpack(row[1]),m=item?.meta;
  if(!object(m)||!['user','assistant'].includes(String(m.role))||!Number.isFinite(m.createdAt)||!Number.isSafeInteger(item.lines)||item.lines<1||!Number.isSafeInteger(item.after)||item.after<0)return null;
  const start=i+2,end=start+item.lines;if(end>lines.length)return null;
  const message:Message={id:uid(),role:m.role as Message['role'],createdAt:Number(m.createdAt),content:lines.slice(start,end).join('\n')};
  for(const k of ['model','reasoning','error','effort'] as const)if(typeof m[k]==='string')message[k]=m[k];
  if(m.interrupted===true)message.interrupted=true;
  if(m.engine==='claude-code')message.engine=m.engine;
  if(m.steer===true)message.steer=true;
  if(object(m.compaction)&&Number.isFinite(m.compaction.at))message.compaction=m.compaction as unknown as Message['compaction'];
  if(object(m.context)&&Number.isFinite(m.context.limit))message.context=m.context as unknown as Message['context'];
  if(object(m.runStatus)&&typeof m.runStatus.message==='string'&&Number.isFinite(m.runStatus.at))message.runStatus=m.runStatus as unknown as Message['runStatus'];
  if(Array.isArray(m.attachments))message.attachments=m.attachments.filter((a:Attachment)=>a&&typeof a.name==='string'&&['image','document','reference'].includes(a.kind)).map((a:Attachment)=>{
   const {path:_path,doc,...rest}=a;
   return {...rest,id:uid(),...(doc?{doc:{...doc,docId:undefined}}:{})};
  });
  if(Array.isArray(m.tools))message.tools=m.tools.filter(tool=>object(tool)&&typeof tool.name==='string'&&typeof tool.callId==='string'&&object(tool.args)&&['done','running','waiting','error','denied','canceled'].includes(String(tool.status)));
  if(object(m.draw)&&typeof m.draw.prompt==='string')message.draw=m.draw as unknown as Message['draw'];
  if(object(m.search)&&Array.isArray(m.search.hits))message.search=m.search as unknown as Message['search'];
  if(object(m.usage))message.usage=m.usage as unknown as Message['usage'];
  if(object(m.changes)&&Array.isArray(m.changes.files))message.changes=m.changes as unknown as Message['changes'];
  // 压缩摘要按消息 ID 截断，需要随导入生成的新 ID 一起迁移。
  if(data.summary?.upto===m.id&&data.summary)data.summary={...data.summary,upto:message.id};
  messages.push(message);i=end+item.after;
 }
 const chat=normalizeChat({id:uid(),title,kind:'autodebug',titleSource:'manual',ext:data.ext,model:typeof data.model==='string'?data.model:'',provider:typeof data.provider==='string'?data.provider:undefined,
  updatedAt:Number.isFinite(data.updatedAt)?data.updatedAt!:messages.at(-1)?.createdAt??Date.now(),messages,...(opt.archived?{archived:true}:{})});
 if(!chat.ext?.autodebug)return null;
 chat.ext={...chat.ext,autodebug:{...chat.ext.autodebug,taskId:uid()}};
 if(data.summary&&typeof data.summary.text==='string')chat.summary=data.summary;
 const record=restoreRecord(unpack(JSON.stringify(data.record??null)));
 if(record)chat.debugRecord=record;
 return chat;
}

/** ZIP 中的原始采样与 .md 同目录下的证据路径绑定，换工作区后仍可再次导出。 */
export async function readChatArchiveEntry(zip:JSZip,mdPath:string,text:string,opt:ImportOptions={}){
 const lines=text.replace(/\r\n?/g,'\n').split('\n'),data=reportHeader(lines);
 if(!data)return parseChatMarkdown(text,opt);
 const images=new Map<string,string>();
 for(const line of lines){
  const ref=/^\[startide-photo-\d+\]: <((?:\.\.\/)?images\/[^/<>]+)>$/.exec(line)?.[1];
  if(!ref||images.has(ref))continue;
  const present=opt.image?.(ref);if(present){images.set(ref,present);continue;}
  const path=resolvePath(mdPath,ref),ext=/\.(png|jpe?g|webp|gif|bmp|avif)$/i.exec(path)?.[1].toLowerCase(),entry=zip.file(path);
  if(ext&&entry)images.set(ref,'data:image/'+(ext==='jpg'?'jpeg':ext)+';base64,'+await entry.async('base64'));
 }
 const chat=parseChatMarkdown(text,{...opt,image:rel=>images.get(rel)});if(!chat?.ext?.autodebug)return chat;
 const files:ReportRecord['dataFiles']=[];
 const folder='调试数据/'+mdPath.split('/').at(-1)!.replace(/\.md$/i,'')+'/';
 for(const ref of Array.isArray(data.files)?data.files:[]){
  if(!ref||typeof ref.path!=='string'||typeof ref.name!=='string'||/[\\/\0]/.test(ref.name)||!/^调试数据\/[^/\\]+\/[^/\\]+\.(?:txt|json|jsonl)$/i.test(ref.path)||ref.path!==folder+ref.name)continue;
  const entry=zip.file(mdPath.split('/').slice(0,-1).concat(ref.path).join('/'));
  if(entry)files.push({name:ref.name,text:await entry.async('string')});
 }
 if(files.length){
  const record:ReportRecord={...chat.debugRecord,rounds:chat.debugRecord?.rounds||[],dataFiles:files};
  const serial=files.find(f=>f.name==='串口接收.jsonl');
  if(serial)record.serialLog=archivedSerialTail(serial.text);
  chat.debugRecord=record;
 }
 return chat;
}
