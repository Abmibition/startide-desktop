import {useId,useRef,useState} from 'react';
import {BookOpen,Braces,Bug,ChevronDown,ClipboardList,FilePenLine,FileSearch,FolderTree,GitPullRequest,Lightbulb,Microchip,SquarePen} from 'lucide-react';
import type {ObserveConfig,ObserveRecord} from './ext';
import type {Chat} from './types';
import type {Workspace} from './WorkspaceControls';
import {Logo} from './Logo';
import './chat-welcome.css';

type ProjectHint=Partial<Pick<ObserveConfig,'kind'|'board'|'flash'|'probe'>>;
const embedded=/嵌入式|单片机|开发板|板卡|固件|Keil|STM32|STC(?:8|12|15|89)|C51|8051|ESP(?:32|8266|-IDF)|Arduino|PlatformIO|MCUXpresso|RP2040|MSP430|NRF5|openocd|pyocd|J-?Link|st-?link|\bfirmware\b/i;
export function isEmbeddedWorkspace(workspace:Workspace|undefined,chats:Chat[],detected?:ProjectHint){
 if(!workspace)return false;
 const configs=chats.filter(c=>c.workspaceId===workspace.id&&c.ext?.autodebug).map(c=>(c.debugRecord as ObserveRecord|undefined)?.plan?.config??c.ext?.autodebug?.projectConfig);
 const config=detected??configs.find(Boolean);
 if(config){
  if(config.board||config.probe||embedded.test([config.kind,config.flash].join(' ')))return true;
  if(config.kind&&config.kind!=='unknown')return false;
 }
 return embedded.test(workspace.path+' '+workspace.name)||chats.some(c=>c.workspaceId===workspace.id&&!!c.ext?.autodebug);
}
export function ChatWelcomeBrand({workspaceName}:{workspaceName?:string}){
 return <div className="chat-welcome-brand">
  <div><Logo small/><h1>StarTide</h1></div>
  <p>workspace · {workspaceName||'未选择工作区'}</p>
 </div>;
}

const firmwareCards=[
 {Icon:FolderTree,label:'看懂工程结构',text:'请帮我梳理这个嵌入式工程，从启动文件、主循环和外设驱动开始，说明关键文件之间的关系。'},
 {Icon:Bug,label:'查编译报错',text:'请帮我定位这个工程的编译错误，解释第一条有效报错的原因，并给出修复办法。'},
 {Icon:Microchip,label:'开自动调试任务',text:'我想为这个工程开一个自动调试任务。请帮我整理板型、编译和烧录方式，以及可以逐条验证的成功标准。'},
 {Icon:FilePenLine,label:'根据代码写实验报告',text:'请根据当前工程的代码和已有实验记录，整理一份包含实验目的、实现、验证结果和待测项的实验报告。'},
];
const projectCards=[
 {Icon:FolderTree,label:'看懂工程结构',text:'请梳理当前工作区的目录、入口和主要模块，说明这个工程如何运行。'},
 {Icon:Bug,label:'排查运行报错',text:'请帮我排查当前工程的运行错误。先核对入口、依赖和报错位置，再给出修复思路。'},
 {Icon:GitPullRequest,label:'检查最近的改动',text:'请查看当前工作区最近的改动，说明行为变化，并指出值得补测的地方。'},
 {Icon:BookOpen,label:'整理项目说明',text:'请根据当前工程整理项目说明，写清用途、运行步骤和主要配置。'},
];
const generalCards=[
 {Icon:Lightbulb,label:'解释一个概念',text:'请帮我理解一个概念，从直观的例子开始，再解释它的原理。'},
 {Icon:FileSearch,label:'总结一份资料',text:'请帮我总结一份资料，提炼主要结论，并列出值得进一步核实的问题。'},
 {Icon:Braces,label:'读一段代码',text:'请帮我读一段代码，说明输入、输出、执行流程和可能的边界情况。'},
 {Icon:ClipboardList,label:'拟一份计划',text:'请帮我把一个目标拆成可以执行的计划，列出第一步和每一步的完成条件。'},
];
export function ChatQuickStarts({embedded,hasWorkspace=false,onPick}:{embedded:boolean;hasWorkspace?:boolean;onPick:(text:string)=>void}){
 const [open,setOpen]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null),panelId=useId();
 const cards=embedded?firmwareCards:hasWorkspace?projectCards:generalCards;
 return <div className="chat-quick-disclosure"
  onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setOpen(false);}}
  onKeyDown={event=>{
   if(!open||event.key!=='Escape')return;
   event.preventDefault();event.stopPropagation();setOpen(false);trigger.current?.focus();
  }}>
  <button type="button" ref={trigger} className="chat-quick-toggle" aria-expanded={open} aria-controls={open?panelId:undefined}
   onClick={()=>setOpen(value=>!value)}>快捷开始<ChevronDown size={14} aria-hidden="true"/></button>
  {open&&<div id={panelId} className="chat-quick-starts" role="group" aria-label="快捷开始">{cards.map(({Icon,label,text})=>
   <button type="button" key={label} onClick={()=>{setOpen(false);onPick(text);}} title={text}><Icon size={16} aria-hidden="true"/><span>{label}</span><SquarePen size={12} aria-hidden="true"/></button>
  )}</div>}
 </div>;
}
