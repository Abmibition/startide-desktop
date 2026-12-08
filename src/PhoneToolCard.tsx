import {DebugSelect} from './DebugSelect';
import {useContext,useId,useRef,useState,createContext} from 'react';
import {Camera,Check,TriangleAlert} from 'lucide-react';
import type {Chat,ToolActivity} from './types';
import {extError,extInvoke} from './ext';
import type {PhoneEvent} from './ext';
import {imageAttachment} from './attachments';
import {desktop} from './desktop';

type PhoneRequest=Extract<PhoneEvent,{requestId:string}>;
export const PhoneRequests=createContext<Record<string,PhoneRequest>>({});
export function waitingPhoneAction(chat:Chat,streamId:string|undefined,requests:Record<string,PhoneRequest>){
 if(!streamId)return;
 const tools=chat.messages.at(-1)?.tools??[];
 let action:'录像'|'拍照'|'确认'|undefined;
 for(const request of Object.values(requests)){
  if(request.state!=='waiting'&&request.state!=='reconnecting')continue;
  // 旧宿主没有运行 ID，只能用当前工具的调用编号或请求编号关联。
  const tool=tools.find(t=>t.callId===request.callId||t.args.requestId===request.requestId);
  if(request.taskId?request.taskId!==streamId:!tool||tool.status!=='running'&&tool.status!=='waiting')continue;
  if(request.state==='reconnecting')return '重连';
  action??=request.kind==='ask'?'确认':(request.captureKind??request.body?.kind??tool?.args.kind)==='video'?'录像':'拍照';
 }
 return action;
}
const string=(v:unknown)=>typeof v==='string'?v:'';
const strings=(v:unknown)=>Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'):[];
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
export function askFields(args:ToolActivity['args']){
 const capture=object(args.capture);
 const fields=(Array.isArray(args.inputs)?args.inputs:[]).map(object).filter(f=>string(f.label)).map(f=>({label:string(f.label),type:f.type==='choice'?'choice':f.type==='number'?'number':'text',unit:string(f.unit),options:strings(f.options),optional:f.optional===true}));
 return {steps:strings(args.steps),fields,capture,safety:string(args.safety),why:string(args.why),expect:string(args.expect)};
}
export function validReply(fields:ReturnType<typeof askFields>['fields'],values:Record<string,string>){
 return fields.every(f=>{const value=values[f.label]?.trim();return !value?f.optional:f.type==='choice'?f.options.includes(value):f.type!=='number'||Number.isFinite(Number(value));});
}
const imageData=(s:string)=>/^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(s);
// 手机上的结果也可能通过工具输出回到桌面，恢复历史时仍可显示勾选、读数和照片。
export function phoneResult(preview:string|undefined):ToolActivity['phoneReply']{
 if(!preview)return;
 const start=preview.indexOf('{'),end=preview.lastIndexOf('}');if(start<0||end<start)return;
 try{
  const data=object(JSON.parse(preview.slice(start,end+1)));
  if(data.status!=='done'&&data.status!=='cannot')return;
  const inputs:Record<string,string|number>={};
  for(const [k,v] of Object.entries(object(data.inputs)))if(typeof v==='string'||typeof v==='number')inputs[k]=v;
  const files=strings(data.files);
  if(typeof data.media==='string'&&data.media)files.push(data.media);
  return {status:data.status,inputs,files,checkedSteps:Array.isArray(data.checkedSteps)?data.checkedSteps.filter((n):n is number=>Number.isInteger(n)&&n>=0):[],note:string(data.note),reason:string(data.reason)};
 }catch{return;}
}
export function PhoneToolCard({tool,live,streamId,onAnswer,onOpenPath}:{tool:ToolActivity;live:boolean;streamId?:string;onAnswer:(reply:NonNullable<ToolActivity['phoneReply']>)=>void;onOpenPath?:(p:string)=>void}){
 const fieldId=useId(),states=useContext(PhoneRequests),a=tool.args,ask=tool.name==='phone_ask';
 const active=streamId&&live&&['running','waiting'].includes(tool.status)?states[streamId]:undefined;
 const request=states[tool.callId]||states[string(a.requestId)]||(active?.kind===(ask?'ask':'capture')&&!active.callId?active:undefined);
 const requestId=request?.requestId||string(a.requestId)||tool.callId;
 const {steps,fields,capture,safety,why,expect}=askFields(a),needMedia=!ask||!!capture.kind;
 const video=ask?capture.kind==='video':a.kind==='video';
 const [checked,setChecked]=useState<number[]>([]),[values,setValues]=useState<Record<string,string>>({}),[note,setNote]=useState(''),[reason,setReason]=useState(''),[cannot,setCannot]=useState(false);
 const [media,setMedia]=useState(''),[filename,setFilename]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false);
 const waiting=live&&['running','waiting'].includes(tool.status)&&!tool.phoneReply&&!['done','cannot','timeout','expired','canceled','cancelled'].includes(request?.state||'');
 const ready=checked.length===steps.length&&validReply(fields,values)&&(!needMedia||!!media);
 async function read(file?:File){
  if(!file)return;setBusy(true);setError('');setMedia('');setFilename('');
  try{
   if(video&&(ask||file.type.startsWith('video/'))){if(!file.type.startsWith('video/'))throw new Error('请选择视频文件');const path=desktop?.pathForFile?.(file);
    if(path)setMedia(path);
    else setMedia(await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('视频读取失败'));reader.readAsDataURL(file);}));
   }else setMedia((await imageAttachment(file)).data!);
   setFilename(file.name);
  }catch(e){setError(extError(e));}finally{setBusy(false);}
 }
 async function submit(){
  if(!waiting||lock.current||busy||(cannot?!reason.trim():!ready))return;
  lock.current=true;setBusy(true);setError('');
  const inputs=Object.fromEntries(fields.filter(f=>values[f.label]?.trim()).map(f=>[f.label,f.type==='number'?Number(values[f.label]):values[f.label]]));
  const reply={status:cannot?'cannot' as const:'done' as const,checkedSteps:checked,inputs,files:media?[media]:[],note:note.trim(),...(cannot?{reason:reason.trim()}:{})};
  try{await extInvoke(ask?'phone.submitAsk':'phone.submitCapture',ask?{requestId,...reply}:{requestId,status:'done',files:reply.files,note:reply.note});onAnswer(reply);}
  catch(e){setError(extError(e));}finally{setBusy(false);lock.current=false;}
 }
 const result=tool.phoneReply||phoneResult(tool.preview);
 return <div className="phone-tool">
  {request?.state==='reconnecting'&&<p role="status"><b>等待手机重连</b> · 连回后会自动发送拍摄请求。</p>}
  {safety&&<p className="phone-safety"><TriangleAlert size={15}/>{safety}</p>}
  <b>{ask?string(a.title):string(a.request)}</b>{why&&<p>{why}</p>}
  {string(a.reference)&&imageData(string(a.reference))&&<img className="phone-thumb" alt="操作参考图" src={string(a.reference)}/>}
  {string(a.reference)&&!imageData(string(a.reference))&&onOpenPath&&<button onClick={()=>onOpenPath(string(a.reference))}>查看参考图</button>}
  {!!steps.length&&<ol className="phone-steps">{steps.map((step,i)=><li key={i}><label><input type="checkbox" disabled={!waiting} checked={(result?.checkedSteps||checked).includes(i)} onChange={e=>setChecked(list=>e.target.checked?[...list,i]:list.filter(v=>v!==i))}/>{step}</label></li>)}</ol>}
  {needMedia&&<div className="phone-shot"><b><Camera size={14}/>{ask?(video?'录像':'拍照'):a.kind==='video'?'视频要求':'拍摄要求'}</b>
   <p>{string(capture.target)||string(a.question)||(!ask&&a.kind==='video'?'请按要求录像':'')}</p>
   {!!capture.when&&<p>{capture.when==='during'?'操作时拍摄':'完成步骤后拍摄'}</p>}
   {Number(capture.seconds||a.seconds)>0&&<p>时长 {Number(capture.seconds||a.seconds)} 秒</p>}
   {strings(capture.mustShow).length>0&&<p>必须拍到 {strings(capture.mustShow).join('、')}</p>}
   {string(capture.framing)&&<p>{string(capture.framing)}</p>}{string(capture.avoid)&&<p>{string(capture.avoid)}</p>}
   {waiting&&!cannot&&<label className="phone-upload">{filename|| (video?(ask?'从电脑选择视频':'从电脑上传视频或图片代替'):'从电脑上传图片代替')}<input type="file" disabled={busy} accept={video?(ask?'video/*':'video/*,image/*'):'image/*'} onChange={e=>{void read(e.target.files?.[0]);e.target.value='';}}/></label>}
  </div>}
  {(result?.files||[media]).filter(Boolean).map((src,i)=>imageData(src)?<img className="phone-thumb" alt={'提交的照片 '+(i+1)} key={i} src={src}/>:onOpenPath&&!src.startsWith('data:')?<button key={i} onClick={()=>onOpenPath(src)}>查看{video||a.kind==='video'?'视频':'照片'}</button>:<span key={i}>已附视频</span>)}
  {fields.map((f,i)=><div className="phone-field" key={f.label}>
   <label htmlFor={fieldId+i}>{f.label}{f.unit&&'（'+f.unit+'）'}{f.optional&&' · 可选'}</label>
   {waiting?(f.type==='choice'?<DebugSelect id={fieldId+i} label={f.label} value={values[f.label]||''} onChange={value=>setValues({...values,[f.label]:value})} options={[{id:'',title:'请选择'},...f.options.map(s=>({id:s,title:s}))]}/>
    :<input id={fieldId+i} aria-label={f.label} type={f.type} step="any" value={values[f.label]||''} onChange={e=>setValues({...values,[f.label]:e.target.value})}/>):<b>{String(result?.inputs[f.label]??'—')}</b>}
  </div>)}
  {expect&&<p>预期现象 · {expect}</p>}
  {waiting?<><label className="phone-field">{cannot?'做不了的原因':'补充说明（可选）'}<input value={cannot?reason:note} onChange={e=>(cannot?setReason:setNote)(e.target.value)}/></label>
   <div className="phone-actions">{ask&&<button disabled={busy} onClick={()=>setCannot(v=>!v)}>{cannot?'返回填写':'做不了'}</button>}<button className="ext-primary" disabled={busy||(cannot?!reason.trim():!ready)} onClick={()=>void submit()}>{busy?'处理中…':cannot?'提交原因':ask?'做好了':'提交照片'}</button></div>
  </>:result&&<p className="phone-received"><Check size={14}/>{result.status==='done'?'已提交':'做不了'} {result.reason||result.note}</p>}
  {!result&&tool.preview&&<pre className="task-step-output">{tool.preview}</pre>}
  {!result&&request?.state&&['timeout','expired','canceled','cancelled'].includes(request.state)&&<p className="hw-note">{request.message||(['timeout','expired'].includes(request.state)?'请求已超时':'请求已取消')}</p>}
  {error&&<p role="alert" className="hw-note warn">{error}</p>}
 </div>;
}
