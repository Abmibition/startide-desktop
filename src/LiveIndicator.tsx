import {useEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {Search,Sparkles} from 'lucide-react';
import type {Message} from './types';
import {effortLabel} from './models';
import {estimateTokens} from './protocol';
const fmtTokens=(n:number)=>n>=1000?(n/1000).toFixed(1)+'k':String(n);

const elapsed=(ms:number)=>{const s=Math.max(0,Math.floor(ms/1000));return s<60?s+' 秒':Math.floor(s/60)+' 分 '+s%60+' 秒';};
/**
 * 回答生成中的状态行：显示阶段与累计用时，秒数持续变化；联网搜索时额外显示搜索行。
 * 超过 8 秒没有任何新内容时改为「等待模型响应」。
 */
export function LiveIndicator({m,searching}:{m:Message;searching?:boolean}){
 const size=(m.content?.length||0)+(m.reasoning?.length||0)+(m.tools?.length||0);
 const last=useRef({size,at:Date.now()});const [now,setNow]=useState(Date.now());
 if(size!==last.current.size)last.current={size,at:Date.now()};
 useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t);},[]);
 const active=[...(m.tools||[])].reverse().find(t=>t.status==='running'||t.status==='waiting');
 // 工具运行时由执行记录卡片显示当前步骤与用时，这里不再重复
 if(active)return null;
 const line=searching?{icon:<Search size={15}/>,verb:'正在联网搜索',detail:''}:null;
 const idle=now-last.current.at,took=elapsed(now-m.createdAt);
 // 生成中按已收到的正文和思考文字估算输出量（和 Claude Code 状态栏的 ↓ 一样是估算），结束后以服务商返回的用量为准
 const tokens=estimateTokens((m.content||'')+(m.reasoning||''));
 const phase=m.runStatus?.phase==='compacting'?m.runStatus.message:m.engine==='claude-code'&&!m.content&&!m.reasoning&&m.runStatus?.message?m.runStatus.message:idle>8000&&!searching?'等待模型响应':m.content?'输出中':'思考中';
 return <div className="live-status" role="status" aria-live="off">
  {line&&<div className="live-status-tool">{line.icon}<span><b>{line.verb}</b>{line.detail&&<> · <em title={line.detail}>{line.detail}</em></>}</span></div>}
  <div className="live-status-phase"><Sparkles size={15}/><span>{phase}，用时 {took}{tokens>0?' · ↓ 约 '+fmtTokens(tokens)+' tokens':''}{m.effort?' · 强度 '+effortLabel(m.effort):''}</span><i className="live-dots"><b/><b/><b/></i></div>
 </div>;
}
/** 思考内容：默认收起，需要时点击展开 */
export function ReasoningBlock({live,thinking,children}:{live:boolean;thinking:boolean;text?:string;children:ReactNode}){
 return <details className="reasoning"><summary>{live&&thinking?'思考过程（进行中）':'思考过程'}</summary><div className="reasoning-body">{children}</div></details>;
}
