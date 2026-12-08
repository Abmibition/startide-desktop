import {useEffect,useRef,useState} from 'react';
import type {RefObject} from 'react';
import {ChevronDown,ChevronUp} from 'lucide-react';
import type {Message} from './types';

// 每页最多显示的刻度数；轮次多了用上下箭头（或在刻度上滚轮）翻页，不再把整列拉满窗口高度
const PAGE_MAX=12,TICK=13;
export function ConversationTimeline({messages,scrollRef,onJump}:{messages:Message[];scrollRef:RefObject<HTMLDivElement|null>;onJump:()=>void}){
 const turns=messages.filter(message=>message.role==='user');
 const [active,setActive]=useState(''),[bounds,setBounds]=useState({top:80,height:250}),[start,setStart]=useState(0);
 const wheel=useRef(0);
 useEffect(()=>{
  const root=scrollRef.current;if(!root)return;
  let frame=0;
  const update=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
   const box=root.getBoundingClientRect();setBounds({top:box.top+14,height:Math.max(40,box.height-28)});
   let current=turns[0]?.id||'';
   for(const turn of turns){const element=document.getElementById('msg-'+turn.id);if(element&&element.getBoundingClientRect().top<box.top+box.height*.35)current=turn.id;else break;}
   setActive(current);
  });};
  const observer=new ResizeObserver(update);observer.observe(root);root.addEventListener('scroll',update,{passive:true});window.addEventListener('resize',update);update();
  return()=>{cancelAnimationFrame(frame);observer.disconnect();root.removeEventListener('scroll',update);window.removeEventListener('resize',update);};
 },[messages.length,scrollRef]);
 // 窗口太矮时每页少放几个，留出两个箭头的位置
 const page=Math.max(3,Math.min(PAGE_MAX,Math.floor((bounds.height-48)/TICK)));
 const paged=turns.length>page,last=Math.max(0,turns.length-page);
 const activeIndex=turns.findIndex(turn=>turn.id===active);
 // 当前轮滚出这一页时，自动翻到它所在的位置（手动翻页后，只要当前轮不变就不会被拉回来）
 useEffect(()=>{if(activeIndex<0)return;setStart(previous=>{const begin=Math.min(previous,last);return activeIndex<begin||activeIndex>=begin+page?Math.max(0,Math.min(last,activeIndex-Math.floor(page/2))):begin;});},[activeIndex,page,last]);
 if(turns.length<2)return null;
 const begin=Math.min(start,last);
 const jump=(id:string)=>{const root=scrollRef.current,element=document.getElementById('msg-'+id);if(!root||!element)return;onJump();setActive(id);root.scrollTo({top:element.getBoundingClientRect().top-root.getBoundingClientRect().top+root.scrollTop-18,behavior:'instant'});};
 const move=(delta:number)=>setStart(Math.max(0,Math.min(last,begin+delta)));
 const onWheel=(event:React.WheelEvent)=>{if(!paged)return;wheel.current+=event.deltaY;if(Math.abs(wheel.current)<40)return;move(wheel.current>0?3:-3);wheel.current=0;};
 return <nav className={'conversation-timeline'+(paged?' paged':'')} aria-label="对话快速定位" style={{top:bounds.top,height:bounds.height}}>
  <div className="timeline-ticks" onWheel={onWheel}>
   {paged&&<button type="button" className="timeline-page" aria-label="上一页轮次" title={`第 ${begin+1}–${begin+page} 轮 / 共 ${turns.length} 轮`} disabled={begin===0} onClick={()=>move(-page)}><ChevronUp size={13}/></button>}
   {turns.slice(begin,begin+page).map((turn,offset)=>{const index=begin+offset;const text=turn.content.replace(/[#*`>]/g,'').replace(/\s+/g,' ').trim()||turn.attachments?.[0]?.name||'图片消息';return <button type="button" key={turn.id} className={'timeline-tick'+(turn.id===active?' active':'')} aria-label={`第 ${index+1} 轮：${text.slice(0,60)}`} aria-current={turn.id===active?'step':undefined} onClick={()=>jump(turn.id)}><i/><span className="timeline-tip"><b>第 {index+1} 轮</b>{text.slice(0,100)}</span></button>;})}
   {paged&&<button type="button" className="timeline-page" aria-label="下一页轮次" title={`第 ${begin+1}–${begin+page} 轮 / 共 ${turns.length} 轮`} disabled={begin>=last} onClick={()=>move(page)}><ChevronDown size={13}/></button>}
  </div>
 </nav>;
}
