import {useEffect,useRef,useState} from 'react';
import type {Message,UsageStats} from './types';
import {usageDisplay} from './usageDisplay';
const number=(value:number)=>value>=1e6?(value/1e6).toFixed(1)+'M':value>=1e3?(value/1e3).toFixed(1)+'K':value.toLocaleString();
const short=(value:number)=>value>=1e6?(+(value/1e6).toFixed(value%1e6?1:0))+'M':value>=1e3?Math.round(value/1e3)+'K':String(value);
const usageTitle=(usage:UsageStats)=>{const requests=usage.requests||usage.cacheDetails?.rounds;const cache=[usage.cachedTokens!==undefined?'缓存读取 '+number(usage.cachedTokens):'',usage.cacheWriteTokens!==undefined?'写入 '+number(usage.cacheWriteTokens):''].filter(Boolean).join('、');return '本轮'+(requests?'共 '+requests+' 次模型请求':'')+'\n输出 '+number(usage.outputTokens)+(usage.reasoningTokens?'（含思考 '+number(usage.reasoningTokens)+'）':'')+'\n输入累计 '+number(usage.inputTokens)+(cache?'（其中'+cache+'）':'')+'\n合计 = 本轮每次模型请求的输入（含缓存）+ 输出，与服务商按请求计费的口径一致';};
/** 圆环：上下文占用 */
function Ring({percent}:{percent:number}){const r=7,c=2*Math.PI*r;return <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="2.2"/><circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeWidth="2.2" strokeDasharray={c} strokeDashoffset={c*(1-Math.min(100,percent)/100)} strokeLinecap="round" transform="rotate(-90 9 9)"/></svg>;}
export function SessionStats({messages,tokens,limit,summaryAt}:{messages:Message[];tokens:number;limit:number;summaryAt?:number}){
 const usage=[...messages].reverse().find(message=>message.usage)?.usage;
 const rounds=messages.filter(message=>message.role==='user'&&!message.steer).length,steps=messages.reduce((total,message)=>total+(message.tools?.length||0),0);
 const display=usageDisplay(usage),speed=display.speed?.toFixed(1);
 // 最近一次请求的明细（系统提示词 / 工具定义 / 对话消息）；还没发送过时只按本地对话估算
 const last=[...messages].reverse().find(message=>message.context&&(!summaryAt||message.context.at>summaryAt))?.context;
 const contextLimit=last?.limit||limit;
 const parts=last?.engine==='claude-code'?[{key:'engine',label:'Claude Code 输入',value:last.actual||last.messages,color:'var(--accent)'}]:last?[{key:'system',label:'系统提示词',value:last.system,color:'var(--muted)'},{key:'tools',label:'工具定义',value:last.tools,color:'var(--instrument-violet)'},{key:'messages',label:'对话消息',value:last.messages,color:'var(--accent)'}]:[{key:'messages',label:'对话消息',value:tokens,color:'var(--accent)'}];
 const used=parts.reduce((n,p)=>n+p.value,0),percent=contextLimit>0?Math.min(100,Math.round(used/contextLimit*100)):0;
 const [open,setOpen]=useState(false),[pinned,setPinned]=useState(false);const box=useRef<HTMLSpanElement>(null),timer=useRef(0);
 useEffect(()=>{
  if(!pinned)return;
  const close=(event:MouseEvent)=>{if(!box.current?.contains(event.target as Node)){setPinned(false);setOpen(false);}};
  document.addEventListener('mousedown',close);return ()=>document.removeEventListener('mousedown',close);
 },[pinned]);
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 const show=()=>{clearTimeout(timer.current);setOpen(true);},hide=()=>{clearTimeout(timer.current);if(!pinned)timer.current=window.setTimeout(()=>setOpen(false),160);};
 return <span className="session-stats context-meter" ref={box} onMouseEnter={show} onMouseLeave={hide} onKeyDown={e=>{if(e.key==='Escape'){setPinned(false);setOpen(false);}}}>
  <button type="button" className={'context-chip'+(percent>=80?' warn':'')} aria-label={'会话用量，上下文已用 '+percent+'%'} aria-expanded={open} onClick={()=>{clearTimeout(timer.current);setPinned(!pinned);setOpen(!pinned);}}><Ring percent={percent}/>{percent}%</button>
  {open&&<div className="context-pop" role="dialog" aria-label="会话用量">
   <div className="context-pop-head"><strong>会话用量</strong><b>{percent}%</b></div>
   <dl className="usage-details">
    <div><dt>轮数</dt><dd>{rounds}</dd></div><div><dt>工具次数</dt><dd>{steps}</dd></div>
    <div title={display.rateBasis}><dt>平均速度</dt><dd>{speed?speed+' tok/s':'未提供'}</dd></div>
    <div title={usage?usageTitle(usage):undefined}><dt>本轮用量</dt><dd>{usage?number(usage.totalTokens)+' tok':'未提供'}</dd></div>
    <div><dt>思考</dt><dd>{usage?.reasoningTokens!=null?number(usage.reasoningTokens)+' tok':'未提供'}</dd></div>
    <div><dt>缓存命中</dt><dd>{display.cacheLabel.replace(/^缓存命中 /,'')}</dd></div>
    <div><dt>上下文</dt><dd>{short(used)} / {short(contextLimit)} · {percent}%</dd></div>
   </dl>
   <div className="context-bar">{parts.map(p=><i key={p.key} style={{width:Math.max(p.value?0.6:0,contextLimit>0?p.value/contextLimit*100:0)+'%',background:p.color}}/>)}</div>
   <details><summary>上下文与缓存明细</summary>
    <ul>{parts.map(p=><li key={p.key}><span><i style={{background:p.color}}/>{p.label}</span><b>~{number(p.value)}</b></li>)}</ul>
    {last?.actual?<p>服务商返回最近一次输入 {number(last.actual)} token。</p>:<p>上下文由本机估算。</p>}
    {usage&&<p title={usageTitle(usage)}>本轮输入 {number(usage.inputTokens)}，输出 {number(usage.outputTokens)}，缓存读取 {usage.cachedTokens==null?'未完整返回':number(usage.cachedTokens)}，写入 {usage.cacheWriteTokens==null?'未返回':number(usage.cacheWriteTokens)}。</p>}
    {usage?.cacheDetails&&<p>已返回缓存数据 {usage.cacheDetails.reportedRounds} / {usage.cacheDetails.rounds} 次。最近一次输入 {number(usage.cacheDetails.lastInputTokens)}，读取 {usage.cacheDetails.lastCachedTokens==null?'未返回':number(usage.cacheDetails.lastCachedTokens)}，写入 {usage.cacheDetails.lastCacheWriteTokens==null?'未返回':number(usage.cacheDetails.lastCacheWriteTokens)}。</p>}
    {usage?.cacheHint&&<p>缓存协议 {usage.cacheHint.kind} · {usage.cacheHint.marked?['完整发送','已退让为末条标记','已移除标记'][usage.cacheHint.level]:'无需标记'}。</p>}
    <p>可在「API 接入 → 模型能力」中调整上下文长度。</p>
   </details><p>费用按服务商结算</p>
  </div>}
 </span>;
}
