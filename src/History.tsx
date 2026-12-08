import {useState} from 'react';
import {Archive,ChevronRight,Plug,Puzzle,Image as ImageIcon,MoreHorizontal,Pencil,Plus,Search,Trash2} from 'lucide-react';
import type {Chat,User} from './types';
import {Logo} from './Logo';

const DAY=86_400_000;
function startOfDay(t:number){const d=new Date(t);d.setHours(0,0,0,0);return d.getTime();}
function groupOf(t:number,now=Date.now()){const today=startOfDay(now);if(t>=today)return '今天';if(t>=today-DAY)return '昨天';if(t>=today-6*DAY)return '近 7 天';if(t>=today-29*DAY)return '近 30 天';return '更早';}
function when(t:number,now=Date.now()){const d=new Date(t);if(t>=startOfDay(now))return d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});if(t>=startOfDay(now)-DAY)return '昨天';if(d.getFullYear()===new Date(now).getFullYear())return `${d.getMonth()+1}/${d.getDate()}`;return `${d.getFullYear()}/${d.getMonth()+1}/${d.getDate()}`;}
function preview(c:Chat){
 for(let i=c.messages.length-1;i>=0;i--){const m=c.messages[i];
  if(m.draw?.image)return '［图片］'+m.draw.prompt;
  const t=m.content.replace(/```[\s\S]*?(```|$)/g,'［代码］').replace(/\$\$?[^$]*\$\$?/g,'［公式］').replace(/[#>*_`|\\]/g,'').replace(/\s+/g,' ').trim();
  if(t)return (m.role==='user'?'你：':'')+t;
  if(m.attachments?.length)return '［附件］'+m.attachments[0].name;}
 return '还没有消息';
}
const TONES=['blue','violet','green','orange','pink','cyan'];
function tone(s:string){let h=0;for(const ch of s)h=(h*31+ch.charCodeAt(0))|0;return TONES[Math.abs(h)%TONES.length];}

export function HistoryPanel({subtitle,newLabel,chats,currentId,user,avatar,live,search,setSearch,onNew,onSelect,onRename,onDelete,onArchive,onSettings,onProviders,onPlugins }:{subtitle?:(c:Chat)=>string;newLabel?:string;chats:Chat[];currentId:string;user:User;avatar?:string;live:Record<string,unknown>;search:string;setSearch:(s:string)=>void;onNew:()=>void;onSelect:(c:Chat)=>void;onRename:(c:Chat)=>void;onDelete:(c:Chat)=>void;onArchive:(c:Chat,archived:boolean)=>void;onSettings:()=>void;onProviders?:()=>void;onPlugins?:()=>void}){
 const [menu,setMenu]=useState<string|null>(null);
 const q=search.trim().toLowerCase();
 const list=chats.filter(c=>!q||(c.title+' '+c.messages.map(m=>m.content).join(' ')).toLowerCase().includes(q)).sort((a,b)=>b.updatedAt-a.updatedAt);
 const groups:[string,Chat[]][]=[];for(const c of list.filter(c=>!c.archived)){const g=groupOf(c.updatedAt);const last=groups[groups.length-1];if(last&&last[0]===g)last[1].push(c);else groups.push([g,[c]]);}
 const name=user.display_name||user.username;
  const item=(c:Chat)=>{const open=menu===c.id,img=c.messages.some(m=>m.draw?.image);return <div key={c.id} className={'history-item'+(c.id===currentId?' active':'')+(open?' menu-open':'')+(c.archived?' is-archived':'')}>
     <button className="hi-main" onClick={()=>{setMenu(null);onSelect(c);}}>
      <span className={'hi-avatar '+tone(c.title)}>{img?<ImageIcon size={16}/>:(c.title.replace(/^画图：/,'').trim()[0]||'对')}</span>
      <span className="hi-text"><span className="hi-top"><b>{!!live[c.id]&&<i className="live-dot" aria-label="生成中"/>}{c.title}</b><time>{when(c.updatedAt)}</time></span><small>{subtitle?.(c)||preview(c)}</small></span>
     </button>
     <button className="hi-more" aria-label={'更多操作 '+c.title} aria-expanded={open} onClick={()=>setMenu(open?null:c.id)}><MoreHorizontal size={18}/></button>
     {open&&<div className="hi-menu" role="menu"><button role="menuitem" onClick={()=>{setMenu(null);onRename(c);}}><Pencil size={15}/>重命名</button><button role="menuitem" onClick={()=>{setMenu(null);onArchive(c,true);}}><Archive size={15}/>归档</button><button role="menuitem" className="danger" onClick={()=>{setMenu(null);onDelete(c);}}><Trash2 size={15}/>删除</button></div>}
    </div>;};
 return <>
  <div className="side-brand"><Logo small/><b>StarTide</b></div>
  <button className="new-chat new-chat-hero" onClick={onNew}><span><Plus size={18}/></span>{newLabel||'开启新对话'}</button>
  {(onProviders||onPlugins)&&<nav className="desktop-navigation">{onProviders&&<button onClick={onProviders}><Plug size={18}/>API 接入</button>}{onPlugins&&<button onClick={onPlugins}><Puzzle size={18}/>插件市场</button>}</nav>}
  <div className="search-input"><Search size={18}/><input aria-label="搜索会话" placeholder="搜索标题或对话内容" value={search} onChange={e=>setSearch(e.target.value)}/></div>
  <div className="history-list" onScroll={()=>menu&&setMenu(null)} onClickCapture={e=>{if(menu&&!(e.target as HTMLElement).closest('.hi-menu,.hi-more'))setMenu(null);}}>
   {groups.map(([g,items],gi)=><section key={g} className="history-group" style={{animationDelay:`${Math.min(gi,4)*40}ms`}}>
    <h4>{g}<span>{items.length}</span></h4>
    {items.map(item)}
   </section>)}
   {!chats.length&&<div className="empty-list"><span className="empty-art"><Plus size={22}/></span><b>你的想法，值得留住</b><span>开始聊天后，会话会保存在这里</span></div>}
   {chats.length>0&&!list.length&&<div className="empty-list"><Search size={26}/><b>没有找到相关对话</b><span>换个关键词试试</span></div>}
  </div>
  <button className="settings-link me-card" onClick={onSettings}><span className={"me-avatar"+(avatar?" has-img":"")}>{avatar?<img src={avatar} alt=""/>:name.slice(0,1)}</span><span className="me-text"><b>{name}</b><small>{chats.length} 个对话 · 个人与设置</small></span><ChevronRight size={17}/></button>
 </>;
}
