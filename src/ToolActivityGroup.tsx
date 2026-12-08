import {useEffect,useState} from 'react';
import {Check,ChevronDown,Clock,ExternalLink,LoaderCircle,Terminal,TriangleAlert} from 'lucide-react';
import type {ToolActivity} from './types';
import type {TeamSetup} from './ext';
import {extToolTitle,parseExperiment} from './extTools';
import {ExperimentChart} from './ExperimentChart';
import {SubAgentCard} from './SubAgentCard';
import {brandOf,teamModels} from './chatKind';
import {PhoneToolCard} from './PhoneToolCard';
const statusText={waiting:'等待确认',running:'正在执行',done:'已完成',error:'执行失败',denied:'未获授权',canceled:'已停止'};
export function toolTitle(tool:ToolActivity,team?:TeamSetup){
 if(tool.name==='ask_helper'){
  const args=tool.args,ref=args.role==='vision'?team?.vision:team?.expert;
  const recorded=typeof args.helper==='string'?args.helper:typeof args.model==='string'?args.model:'';
  const model=ref?.model?brandOf(ref):recorded.trim().slice(0,40)||(args.role==='vision'?'视觉模型':'可用模型');
  return '分派子任务给 '+model+(typeof args.task==='string'&&args.task.trim()?' · '+args.task.trim().slice(0,80):'');
 }
 const ext=extToolTitle(tool,team);if(ext)return ext;if(typeof tool.args.purpose==='string'&&tool.args.purpose.trim())return tool.args.purpose.trim().slice(0,160);const args=tool.args,where=String(args.path||'当前工作区');switch(tool.name){case 'workspace_list':return '查看目录 · '+where;case 'web_search':return '联网搜索 · '+String(args.query||'');case 'web_fetch':return '阅读网页 · '+String(args.url||'').replace(/^https?:\/\//,'').slice(0,80);case 'workspace_read':return '读取文件 · '+where;case 'workspace_write':return '写入文件 · '+where;case 'workspace_search':return '搜索内容 · '+String(args.query||'')+' · '+where;case 'workspace_run':{const command=String(args.command||'').trim(),lines=command.split(/\r?\n/);return lines.length>1?'运行 PowerShell 脚本 · '+lines.length+' 行':'运行命令 · '+command;}case 'computer_automation':return /sldworks|SolidWorks/i.test(String(args.script))?'使用 SolidWorks 执行建模任务':'运行本机软件自动化脚本';case 'computer_screenshot':return '查看当前屏幕';case 'computer_windows':return '查看已打开的窗口';case 'computer_focus':return '切换窗口 · '+String(args.windowId||'');case 'computer_click':return '点击屏幕 · '+args.x+', '+args.y;case 'computer_drag':return '拖动屏幕 · '+args.x+', '+args.y+' → '+args.toX+', '+args.toY;case 'computer_type':return '输入文字 · '+String(args.text||'').length+' 字';case 'computer_key':return '按快捷键 · '+String(args.keys||'');case 'computer_scroll':return '滚动页面';case 'computer_wait':return '等待软件响应';default:return tool.server+' · '+tool.name;}}
const duration=(ms:number)=>{const seconds=Math.max(0,Math.floor(ms/1000));return seconds<60?seconds+' 秒':Math.floor(seconds/60)+' 分 '+seconds%60+' 秒';};
const PATH_TOOLS=new Set(['workspace_read','workspace_write']);
const isAgent=(tool:ToolActivity)=>!!tool.subagent||['agent_run','ask_helper'].includes(tool.name)&&['多模型协作','__team__','协作'].includes(tool.server);
type GroupProps={streamId?:string;team?:TeamSetup;onAnswer:(callId:string,reply:NonNullable<ToolActivity['phoneReply']>)=>void;tools:ToolActivity[];live:boolean;onOpenPath?:(path:string)=>void};
export function ToolActivityGroup(props:GroupProps){
 if(!props.tools.some(isAgent))return <ToolSteps {...props}/>;
 const parts:React.ReactNode[]=[];let steps:ToolActivity[]=[];
 const flush=()=>{if(steps.length){parts.push(<ToolSteps {...props} key={steps[0].callId} tools={steps}/>);steps=[];}};
 for(const tool of props.tools){
  if(!isAgent(tool)){steps.push(tool);continue;}
  flush();
  const team=props.team;
  const storedModel=tool.name==='ask_helper'&&team?((tool.args.role==='vision'?team.vision:team.expert)||teamModels(team).find(ref=>brandOf(ref)===tool.args.helper)):undefined;
  parts.push(<SubAgentCard key={tool.callId} tool={tool} storedModel={storedModel} streamId={props.streamId} renderTools={tools=><ToolSteps {...props} tools={tools} live={!!props.streamId&&tool.subagent?.status==='running'}/>}/>);
 }
 flush();return <>{parts}</>;
}
function ToolSteps({tools,live,team,streamId,onAnswer,onOpenPath}:GroupProps){
 const [open,setOpen]=useState(live),[now,setNow]=useState(Date.now());const active=[...tools].reverse().find(tool=>['running','waiting'].includes(tool.status)),done=tools.filter(tool=>tool.status==='done').length,failed=tools.filter(tool=>['error','denied'].includes(tool.status)).length;
 useEffect(()=>{setOpen(live);if(!live)return;const interval=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(interval);},[live]);
 const started=tools.map(tool=>tool.startedAt).filter((time):time is number=>!!time).sort((a,b)=>a-b)[0],finished=Math.max(0,...tools.map(tool=>tool.finishedAt||0));
 return <section className={'task-activity'+(live?' active':'')} aria-label="任务运行详情"><button className="task-activity-toggle" type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>{live?<LoaderCircle size={15} className="spin"/>:failed?<TriangleAlert size={15}/>:<Check size={15}/>}<span><b>{live?(active?toolTitle(active,team):'正在整理执行结果'):tools.length===1?toolTitle(tools[0],team):'执行记录'}</b><small>{done} 项完成{failed?' · '+failed+' 项未成功':''}{started?' · '+duration((live?now:finished||started)-started):''}</small></span><ChevronDown size={15} className={open?'rotated':''}/></button>{open&&<div className="task-activity-list">{tools.map(tool=>{const phone=tool.name==='phone_capture'||tool.name==='phone_ask',experiment=tool.name==='experiment'?parseExperiment(tool.preview):null;return <details className={'task-activity-step '+tool.status} key={tool.callId} open={['running','waiting'].includes(tool.status)}><summary>{tool.status==='running'?<LoaderCircle className="spin" size={13}/>:tool.status==='done'?<Check size={13}/>:tool.status==='waiting'?<Clock size={13}/>:<TriangleAlert size={13}/>}<span title={toolTitle(tool,team)}>{toolTitle(tool,team)}</span><small>{phone&&tool.status==='running'?'等待回复':statusText[tool.status]}{tool.finishedAt&&tool.startedAt?' · '+duration(tool.finishedAt-tool.startedAt):''}</small></summary><div className="task-step-detail"><small>{tool.server} · {tool.name}</small>{phone?<PhoneToolCard tool={tool} live={live} streamId={streamId} onAnswer={reply=>onAnswer(tool.callId,reply)} onOpenPath={onOpenPath}/>:Object.keys(tool.args).length>0&&<pre className="task-step-command">{String(tool.args.command||tool.args.script||JSON.stringify(tool.args,null,2))}</pre>}
 {experiment&&<ExperimentChart result={experiment}/>}{onOpenPath&&PATH_TOOLS.has(tool.name)&&typeof tool.args.path==='string'&&tool.args.path&&tool.status!=='denied'&&<button type="button" className="task-step-path" onClick={()=>onOpenPath(String(tool.args.path))}><ExternalLink size={12}/>在侧面板中打开 {String(tool.args.path)}</button>}{tool.preview&&!experiment&&!phone?<><p><Terminal size={12}/>{tool.status==='running'?'实时输出':'执行结果'}</p><pre className="task-step-output">{tool.preview}</pre></>:!phone&&tool.status==='running'?<p className="task-step-wait">任务正在运行，尚未返回输出。</p>:null}</div></details>;})}</div>}</section>;
}
