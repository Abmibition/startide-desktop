// 新工具（__phone__、__team__、__hw__、__doc__）执行卡片的标题和结果解析。纯逻辑，便于测试。
import type {TeamSetup} from './ext';
import {brandOf} from './chatKind';
import type {ToolActivity} from './types';

const str=(v:unknown,max=80)=>typeof v==='string'?v.trim().slice(0,max):'';
const ROLE:Record<string,string>={vision:'看图帮手',expert:'请教帮手'};

/** 卡片标题；不是新工具时返回 null，交给原来的 toolTitle */
export function extToolTitle(tool:ToolActivity,team?:TeamSetup):string|null{
 const a=tool.args||{},live=tool.status==='running'||tool.status==='waiting';
 switch(tool.name){
  case 'phone_capture':return (live?'等待手机拍照':'手机拍照')+(str(a.request)?' · '+str(a.request):'');
  case 'phone_ask':return (live?'等你做一步':'请你做了一步')+(str(a.title)?' · '+str(a.title):'');
  case 'ask_helper':{const ref=a.role==='vision'?team?.vision:team?.expert;const who=(ref&&brandOf(ref))||str(a.helper,30)||str(a.model,40)||ROLE[String(a.role)]||'帮手';return (live?`正在请教 ${who}`:`请教了 ${who}`)+(str(a.task)?'：'+str(a.task):'');}
  case 'serial_open':return '打开串口'+(str(a.port)?' · '+str(a.port):'')+(a.baud?' @ '+a.baud:'');
  case 'serial_read':return '读串口输出'+(a.since==='last_flash'?' · 本次烧录之后':'');
  case 'serial_write':return '向串口发送'+(str(a.data,40)?' · '+str(a.data,40):'');
  case 'serial_close':return '关闭串口';
  case 'build':return live?'正在编译':'编译';
  case 'flash':return live?'正在烧录':'烧录';
  case 'experiment':return '实验'+(str(a.change)||str(a.analysis)?' · '+(str(a.change)||str(a.analysis)):'');
  case 'notes_update':return '更新调试笔记';
  case 'doc_search':return '在文档里搜索'+(str(a.query)?' · '+str(a.query):'');
  case 'doc_read':return '阅读文档'+(str(a.pages)?' · 第 '+str(a.pages)+' 页':'');
 }
 return null;
}

export interface ExperimentResult {metrics:[string,string][];series:{name:string;values:number[]}[]}
const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:typeof v==='string'&&v.trim()!==''&&Number.isFinite(Number(v))?Number(v):null;
function toValues(list:unknown):number[]|null{
 if(!Array.isArray(list)||list.length<2)return null;
 const values=list.map(item=>num(item)??(item&&typeof item==='object'?num((item as Record<string,unknown>).v??(item as Record<string,unknown>).value??(item as Record<string,unknown>).y):null));
 return values.every(v=>v!==null)?values as number[]:null;
}
/**
 * experiment 工具的结果：后端返回 JSON {metrics:{名称:值}, series?:数组}（整段或 ```json 代码块里），
 * series 可以是数字数组、[{t,v}] 数组，或 [{name, values|points}] 多条曲线。解析不了返回 null，卡片照常显示原文。
 */
export function parseExperiment(preview?:string):ExperimentResult|null{
 if(!preview)return null;
 const candidates=[preview.trim(),/```(?:json)?\s*([\s\S]*?)```/.exec(preview)?.[1]?.trim(),preview.slice(preview.indexOf('{'),preview.lastIndexOf('}')+1)].filter((s):s is string=>!!s&&s.startsWith('{'));
 for(const text of candidates){
  let data:unknown;try{data=JSON.parse(text);}catch{continue;}
  if(!data||typeof data!=='object')continue;const d=data as Record<string,unknown>;
  const metrics:[string,string][]=d.metrics&&typeof d.metrics==='object'?Object.entries(d.metrics as Record<string,unknown>).map(([k,v])=>[k,typeof v==='number'?String(Math.round(v*1000)/1000):String(v)]):[];
  const series:ExperimentResult['series']=[];
  const single=toValues(d.series);if(single)series.push({name:'',values:single});
  else if(Array.isArray(d.series))for(const [i,s] of d.series.entries()){if(!s||typeof s!=='object')continue;const o=s as Record<string,unknown>;const values=toValues(o.values??o.points??o.data);if(values)series.push({name:typeof o.name==='string'?o.name:'曲线 '+(i+1),values});}
  if(metrics.length||series.length)return {metrics,series};
 }
 return null;
}
/** 折线的 SVG 路径：所有曲线共用一个纵轴，方便几次实验叠在一起比 */
export function sparkPaths(series:number[][],width:number,height:number,pad=4){
 let min=Infinity,max=-Infinity;for(const points of series)for(const v of points){min=Math.min(min,v);max=Math.max(max,v);}
 if(!Number.isFinite(min))return [];const span=max-min||1;
 return series.map(values=>values.map((v,i)=>{const x=pad+(values.length<2?0:i*(width-2*pad)/(values.length-1)),y=pad+(height-2*pad)*(1-(v-min)/span);return (i?'L':'M')+x.toFixed(1)+' '+y.toFixed(1);}).join(' '));
}
