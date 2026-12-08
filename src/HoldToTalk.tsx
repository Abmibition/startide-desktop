import {useEffect,useRef,useState} from 'react';
import {AudioLines,LoaderCircle,Mic,X} from 'lucide-react';
import {api,isDemo} from './service';
import {friendlyError} from './protocol';
import {HoldDelivery} from './speech';
import {uid} from './types';
import {buzz} from './haptics';
interface Props{disabled:boolean;onSend:(text:string)=>void;onBusy:(busy:boolean)=>void}
interface Session{id:string;delivery:HoldDelivery;released:boolean;cancelled:boolean;started:boolean;remove?:()=>Promise<void>}
export default function HoldToTalk({disabled,onSend,onBusy}:Props){
 const [ready,setReady]=useState(false),[attempt,setAttempt]=useState(0),[error,setError]=useState('');
 const [phase,setPhase]=useState<'idle'|'starting'|'recording'|'processing'|'limit'>('idle'),[cancelHint,setCancelHint]=useState(false),[level,setLevel]=useState(0),[seconds,setSeconds]=useState(0);
 const session=useRef<Session|null>(null),pointer=useRef<number|null>(null),startY=useRef(0),cancelRef=useRef(false),mounted=useRef(true),sendRef=useRef(onSend),busyRef=useRef(onBusy),began=useRef(0);
 sendRef.current=onSend;busyRef.current=onBusy;
 const buttonRef=useRef<HTMLButtonElement>(null);
 // 最近 48 次音量，右进左出，画成一排随声音起伏的波形
 const wave=useRef<number[]>(Array(48).fill(0));
 // 在 touchstart 上 preventDefault（必须是非 passive 监听），阻止安卓 WebView 把长按当成选字手势而发 pointercancel
 useEffect(()=>{const el=buttonRef.current;if(!el)return;const stop=(e:Event)=>{if(e.cancelable)e.preventDefault();};el.addEventListener('touchstart',stop,{passive:false});el.addEventListener('selectstart',stop);return()=>{el.removeEventListener('touchstart',stop);el.removeEventListener('selectstart',stop);};},[]);
 function cleanup(s:Session){void s.remove?.();if(session.current===s){session.current=null;setPhase('idle');setLevel(0);setCancelHint(false);busyRef.current(false);}}
 function cancel(){const s=session.current;if(!s)return;s.cancelled=true;s.delivery.cancel();void api.cancelRecognition({id:s.id}).catch(()=>{});cleanup(s);}
 function deliver(text:string|null,s:Session){if(!text||!mounted.current||session.current!==s||s.cancelled)return;cleanup(s);sendRef.current(text);}
 useEffect(()=>{let live=true;setReady(false);setError('');void api.prepareSpeech().then(()=>{if(live)setReady(true);}).catch(e=>{if(live)setError(friendlyError(e));});return()=>{live=false;};},[attempt]);
 useEffect(()=>{mounted.current=true;const hidden=()=>{if(document.hidden)cancel();};const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')cancel();};document.addEventListener('visibilitychange',hidden);window.addEventListener('blur',cancel);window.addEventListener('keydown',escape);return()=>{mounted.current=false;void api.setHoldGuard({on:false}).catch(()=>{});cancel();document.removeEventListener('visibilitychange',hidden);window.removeEventListener('blur',cancel);window.removeEventListener('keydown',escape);};},[]);
 useEffect(()=>{if(phase!=='recording')return;const timer=setInterval(()=>setSeconds(Math.floor((Date.now()-began.current)/1000)),200);return()=>clearInterval(timer);},[phase]);
 async function begin(){
  if(disabled||!ready||session.current)return;
  const s:Session={id:uid(),delivery:new HoldDelivery(),released:false,cancelled:false,started:false};session.current=s;setError('');setPhase('starting');setSeconds(0);wave.current=Array(48).fill(0);cancelRef.current=false;setCancelHint(false);busyRef.current(true);
  try{
   const h=await api.addListener('speech',event=>{if(session.current!==s||s.cancelled)return;if(event.state==='level'){const v=Number.isFinite(event.level)?Math.max(0,Math.min(1,event.level!)):0;wave.current=[...wave.current.slice(1),v*(.75+Math.random()*.5)];setLevel(v);}else if(!s.released){setPhase(event.state);if(event.state==='recording'){began.current=Date.now();buzz('start');}}});
   s.remove=()=>h.remove();if(s.cancelled||!mounted.current){await h.remove();return;}
   if(s.released){cleanup(s);return;}
   s.started=true;
   const result=api.recognize({id:s.id});
   const {text}=await result;deliver(s.delivery.result(text),s);
  }catch(e){if(session.current===s&&!s.cancelled&&mounted.current){cleanup(s);setError(friendlyError(e));}}
 }
 function release(){const s=session.current;if(!s||s.released)return;if(cancelRef.current){cancel();return;}s.released=true;buzz('tap');setPhase('processing');deliver(s.delivery.release(),s);if(session.current===s&&s.started)void api.stopRecognition({id:s.id}).catch(e=>{if(session.current===s){cancel();setError(friendlyError(e));}});}
 return <div className="hold-input">
 <button type="button" ref={buttonRef} className={'hold-button '+(phase==='idle'?'':'holding')} aria-label="按住说话，松开发送" disabled={disabled||!ready} style={{touchAction:'none'}}
 onContextMenu={e=>e.preventDefault()} onPointerDown={e=>{if(e.button!==0||pointer.current!==null||session.current)return;e.preventDefault();void api.setHoldGuard({on:true}).catch(()=>{});pointer.current=e.pointerId;startY.current=e.clientY;e.currentTarget.setPointerCapture(e.pointerId);void begin();}}
 onPointerMove={e=>{if(pointer.current!==e.pointerId||!session.current||session.current.released)return;const next=startY.current-e.clientY>65;if(next!==cancelRef.current)buzz('tick');cancelRef.current=next;setCancelHint(next);}}
 onPointerUp={e=>{if(pointer.current!==e.pointerId)return;pointer.current=null;void api.setHoldGuard({on:false}).catch(()=>{});release();}}
 onPointerCancel={()=>{pointer.current=null;void api.setHoldGuard({on:false}).catch(()=>{});cancel();}} onLostPointerCapture={()=>{void api.setHoldGuard({on:false}).catch(()=>{});if(pointer.current!==null){pointer.current=null;cancel();}}}
 onKeyDown={e=>{if((e.key===' '||e.key==='Enter')&&!e.repeat){e.preventDefault();void begin();}}} onKeyUp={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();release();}}}>
 {!ready&&!error?<><LoaderCircle className="spin" size={18}/>准备语音…</>:<><AudioLines size={20}/>{phase==='idle'?'按住说话':phase==='processing'?'正在识别…':cancelHint?'松开取消':'松开发送'}</>}
 </button>
 <p className="hold-note">{isDemo?'界面演示 · 未开启麦克风':'松手自动发送 · 离线识别不上传录音 · 上滑取消'}</p>
 {error&&<div className="hold-error" role="alert">{error}{!ready&&<button onClick={()=>setAttempt(n=>n+1)}>重新准备</button>}</div>}
 {phase!=='idle'&&<div className={'voice-glow '+(cancelHint?'cancel ':'')+phase} role="status" aria-live="polite">
  <div className="glow-bg" style={{['--lv' as string]:String((phase==='recording'||phase==='limit')&&!cancelHint?Math.min(1,level*1.4):0)}}><span className="glow-core"/></div>
  <div className="glow-content">
   {isDemo&&<small className="glow-demo">演示录音 · 不调用真实模型</small>}
   <p className="glow-hint">{cancelHint?'松手取消':phase==='starting'?'正在打开麦克风…':phase==='processing'?'正在识别…':phase==='limit'?'已到时长上限，松手发送':'松手发送，上移取消'}</p>
   {phase==='recording'&&!cancelHint&&<time className="glow-time">{String(Math.floor(seconds/60)).padStart(2,'0')}:{String(seconds%60).padStart(2,'0')}</time>}
   <div className="glow-wave" aria-hidden="true">{wave.current.map((v,i)=><i key={i} style={{transform:`scaleY(${(phase==='recording'||phase==='limit')&&!cancelHint?Math.max(.18,Math.min(1,v*1.6)):.18})`}}/>)}</div>
   {phase==='processing'&&<button className="glow-cancel" onClick={cancel}>取消发送</button>}
  </div>
 </div>}
 </div>;
}
