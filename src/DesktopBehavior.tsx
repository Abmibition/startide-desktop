import {DebugSelect} from './DebugSelect';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Maximize,Monitor,X} from 'lucide-react';
import {desktop} from './desktop';
import {Switch} from './DataSheets';
type CloseAction='ask'|'background'|'quit';
export function DesktopBehaviorRow(){
 const [action,setAction]=useState<CloseAction>('ask');
 useEffect(()=>{void desktop?.invoke<{close:CloseAction}>('desktop.behavior').then(value=>setAction(value.close));},[]);
 return <div className="me-row desktop-behavior-row"><span className="me-ic"><Monitor/></span><label className="me-label" htmlFor="desktop-close-action">关闭窗口时</label><DebugSelect id="desktop-close-action" label="关闭窗口时" value={action} onChange={close=>{void desktop?.invoke('desktop.behavior',{close}).then(()=>setAction(close as CloseAction));}} options={[{id:'ask',title:'每次询问'},{id:'background',title:'留在后台'},{id:'quit',title:'完全退出'}]}/></div>;
}
// 启动时全屏：与 F11 共用同一状态，按 F11 后下次启动沿用
export function DesktopFullscreenRow(){
 const [on,setOn]=useState(false);
 useEffect(()=>{if(!desktop)return;void desktop.invoke<{startFullscreen:boolean}>('desktop.fullscreen').then(value=>setOn(value.startFullscreen)).catch(()=>{});return desktop.listen('windowState',(value)=>setOn(!!(value as {startFullscreen?:boolean})?.startFullscreen));},[]);
 if(!desktop)return null;
 return <div className="me-row desktop-behavior-row"><span className="me-ic"><Maximize/></span><span className="me-label">启动时全屏<small style={{display:'block',opacity:.6,fontSize:12}}>F11 切换全屏 / 窗口</small></span><Switch on={on} label="启动时全屏" onChange={fullscreen=>{setOn(fullscreen);void desktop?.invoke('desktop.fullscreen',{fullscreen});}}/></div>;
}
export function DesktopCloseDialog(){
 const [prompt,setPrompt]=useState<{tasks:number}|null>(null),[choice,setChoice]=useState<'background'|'quit'>('background'),[remember,setRemember]=useState(false),[busy,setBusy]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(!desktop)return;const remove=desktop.listen('closePrompt',value=>{setChoice('background');setRemember(false);setPrompt(value);});void desktop.invoke('desktop.registerClosePrompt');return remove;},[]);
 useEffect(()=>{if(prompt&&!dialog.current?.open)dialog.current?.showModal();},[prompt]);
 const respond=async(action:'background'|'quit'|'cancel')=>{setBusy(true);try{await desktop!.invoke('desktop.closeResponse',{action,remember});setPrompt(null);}finally{setBusy(false);}};
 if(!prompt)return null;
 return createPortal(<dialog ref={dialog} className="desktop-close-dialog" aria-labelledby="close-dialog-title" onCancel={event=>{event.preventDefault();void respond('cancel');}}><button type="button" className="close-dialog-x" aria-label="取消关闭" onClick={()=>void respond('cancel')} disabled={busy}><X size={20}/></button><h2 id="close-dialog-title">点击关闭按钮以后</h2><div className="close-choices"><label><input type="radio" name="close-choice" checked={choice==='background'} onChange={()=>setChoice('background')}/>最小化到系统托盘</label><label><input type="radio" name="close-choice" checked={choice==='quit'} onChange={()=>setChoice('quit')}/>完全退出应用</label></div><p>{choice==='background'?'窗口关闭后任务继续运行，可从系统托盘重新打开。':prompt.tasks?'当前任务会中断，退出前将保存会话。':'退出前会保存会话。'}</p><label className="remember-close"><input type="checkbox" checked={remember} onChange={event=>setRemember(event.target.checked)}/>记住选择，不再询问</label><div className="close-dialog-actions"><button type="button" autoFocus onClick={()=>void respond('cancel')} disabled={busy}>取消</button><button type="button" className="primary" onClick={()=>void respond(choice)} disabled={busy}>确定</button></div></dialog>,document.body);
}
