import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronRight,Volume2,VolumeX} from 'lucide-react';
import {desktop} from './desktop';
import {useAppearance} from './appearance';
import type {AppearanceMedia,AppearanceState} from './appearance';
export function Aurora(){return <div className="appearance-aurora" aria-hidden="true"><i/><i/><i/><div className="appearance-stars"/></div>;}
function AppearanceHtml({url,muted=true,onFinish,onReveal,skip=0}:{url:string;muted?:boolean;onFinish?:()=>void;onReveal?:()=>void;skip?:number}){
 const frame=useRef<HTMLIFrameElement>(null),mute=useRef(muted),finish=useRef(onFinish),reveal=useRef(onReveal);mute.current=muted;finish.current=onFinish;reveal.current=onReveal;
 const audio=()=>frame.current?.contentWindow?.postMessage({type:'startide:appearance-audio',muted:mute.current},'*');
 useEffect(()=>{audio();},[muted]);
 useEffect(()=>{if(skip)frame.current?.contentWindow?.postMessage({type:'startide:appearance-skip'},'*');},[skip]);
 useEffect(()=>{if(!onFinish)return;const forward=(event:KeyboardEvent)=>{if(event.key==='Escape'||event.key==='F11'||event.ctrlKey||event.altKey||event.metaKey)return;event.preventDefault();event.stopImmediatePropagation();frame.current?.contentWindow?.postMessage({type:'startide:appearance-key',phase:event.type,key:event.key,code:event.code,shiftKey:event.shiftKey,repeat:event.repeat},'*');};window.addEventListener('keydown',forward,true);window.addEventListener('keyup',forward,true);return()=>{window.removeEventListener('keydown',forward,true);window.removeEventListener('keyup',forward,true);};},[!!onFinish]);
 useEffect(()=>{const receive=(event:MessageEvent)=>{if(event.source!==frame.current?.contentWindow)return;const type=event.data?.type;if(type==='startide:appearance-ready')audio();if(type==='startide:appearance-reveal')reveal.current?.();if(type==='startide:appearance-ended')finish.current?.();};window.addEventListener('message',receive);return()=>window.removeEventListener('message',receive);},[]);
 // 开场网页获得键盘焦点，Enter / 空格 / Esc 等按键交给网页处理
 return <iframe ref={frame} src={url} title={onFinish?'网页开场动画':'网页动画背景'} sandbox="allow-scripts" allow="autoplay" referrerPolicy="no-referrer" onLoad={()=>{audio();if(onFinish){try{frame.current?.focus();frame.current?.contentWindow?.focus();}catch{/* 获取焦点失败时仍可点击 */}}}}/>;
}
export function AppearanceBackground({media}:{media?:AppearanceMedia}){
 const [error,setError]=useState(false);const video=useRef<HTMLVideoElement>(null);
 useEffect(()=>{setError(false);},[media?.url]);
 useEffect(()=>{const update=()=>{if(document.hidden)video.current?.pause();else void video.current?.play().catch(()=>{});};document.addEventListener('visibilitychange',update);return()=>document.removeEventListener('visibilitychange',update);},[]);
 if(!media||error)return <Aurora/>;
 if(media.kind==='html')return <AppearanceHtml key={media.url} url={media.url}/>;
 return media.kind==='video'?<video ref={video} key={media.url} src={media.url} autoPlay muted loop playsInline onError={()=>setError(true)}/>:<img src={media.url} alt="" onError={()=>setError(true)}/>;
}
// 聊天文字按壁纸明暗自动变深浅：取壁纸中间区域的平均亮度，按「底色 + 壁纸强度 + 纱的浓度」叠出实际亮度
const luma=(r:number,g:number,b:number)=>(0.2126*r+0.7152*g+0.0722*b)/255;
function cssLuma(value:string){const hex=/^#([0-9a-f]{6})$/i.exec(value.trim());if(!hex)return null;const n=parseInt(hex[1],16);return luma(n>>16&255,n>>8&255,n&255);}
function useTextContrast(state:AppearanceState|null){
 const url=state?.background?.url,kind=state?.background?.kind,enabled=!!state?.enabled&&state.settings.textAdapt!==false,strength=state?.settings.strength??45,veil=state?.settings.veil??100;
 const FOOT=[.2,.84,.6,.16];
 useEffect(()=>{
  const root=document.documentElement,clear=()=>{root.removeAttribute('data-appearance-contrast');root.removeAttribute('data-appearance-footer');};
  if(!enabled||!url||kind==='html'){clear();return;}
  let alive=true,last:number|null=null,lastFoot:number|null=null,timer:ReturnType<typeof setTimeout>|undefined;
  const canvas=document.createElement('canvas');canvas.width=canvas.height=24;const context=canvas.getContext('2d',{willReadFrequently:true});
  const apply=()=>{if(!alive)return;
   // 浅色主题：阅读区垫了浅色底(appearance-desktop.css)，字一律深色，不按壁纸算
   if(root.dataset.theme!=='dark'){root.setAttribute('data-appearance-contrast','dark');root.setAttribute('data-appearance-footer','dark');return;}
   if(last===null){clear();return;}const base=cssLuma(getComputedStyle(root).getPropertyValue('--bg'))??(root.dataset.theme==='dark'?.08:.97),s=strength/100,a=veil/100*.9,wall=s*last+(1-s)*base,effective=a*base+(1-a)*wall;root.setAttribute('data-appearance-contrast',effective<.42?'light':effective>.62?'dark':'auto');
   // 底部说明/统计行单独取样(窗口底部那条)：那里遮罩很淡，按实际亮度二选一，不留「自动」灰字
   const foot=lastFoot??last,footWall=s*foot+(1-s)*base,footEff=a*.3*base+(1-a*.3)*footWall;root.setAttribute('data-appearance-footer',footEff<.55?'light':'dark');};
  const sample=(source:CanvasImageSource,width:number,height:number,area=[.25,.2,.5,.6])=>{if(!context||!width||!height)return null;try{context.clearRect(0,0,24,24);context.drawImage(source,width*area[0],height*area[1],width*area[2],height*area[3],0,0,24,24);const data=context.getImageData(0,0,24,24).data;let sum=0;for(let i=0;i<data.length;i+=4)sum+=luma(data[i],data[i+1],data[i+2]);return sum/(data.length/4);}catch{return null;}};
  if(kind==='image'){const image=new Image();image.onload=()=>{last=sample(image,image.naturalWidth,image.naturalHeight);lastFoot=sample(image,image.naturalWidth,image.naturalHeight,FOOT);apply();};image.onerror=()=>{last=null;apply();};image.src=url;}
  else{const tick=()=>{const video=document.querySelector<HTMLVideoElement>('.appearance-wallpaper video');if(video&&video.readyState>=2){const value=sample(video,video.videoWidth,video.videoHeight);if(value!==null){last=value;lastFoot=sample(video,video.videoWidth,video.videoHeight,FOOT);apply();}}timer=setTimeout(tick,3000);};tick();}
  const theme=new MutationObserver(apply);theme.observe(root,{attributes:true,attributeFilter:['data-theme']});
  return()=>{alive=false;clearTimeout(timer);theme.disconnect();clear();};
 },[enabled,url,kind,strength,veil]);
}
type IntroStage='idle'|'scene'|'handoff'|'fade';
export function AppearanceRuntime(){
 const state=useAppearance(),[stage,setStage]=useState<IntroStage>(()=>{const boot=desktop?.appearance as AppearanceState|undefined;return boot?.enabled&&boot.settings.introEnabled?'scene':'idle';}),[playId,setPlayId]=useState(0),[muted,setMuted]=useState(true),[mediaError,setMediaError]=useState(false),[skip,setSkip]=useState(0);
 const first=useRef(true),video=useRef<HTMLVideoElement>(null),mask=useRef<HTMLDivElement>(null),stageRef=useRef(stage),pageRevealed=useRef(false),skipTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),htmlIntro=useRef(false);
 stageRef.current=stage;htmlIntro.current=state?.intro?.kind==='html'&&!mediaError;useTextContrast(state);
 const go=(next:IntroStage)=>{stageRef.current=next;setStage(next);};
 // 黑色遮罩平时 display:none；开场网页揭幕的那一帧才显示，开场结束后用 1 秒渐显工作台
 const showMask=()=>{const node=mask.current;if(node)node.style.display='block';};
 const resetMask=()=>{pageRevealed.current=false;clearTimeout(skipTimer.current);const node=mask.current;if(node){node.style.display='none';node.classList.remove('fading');}};
 const end=()=>{if(stageRef.current!=='scene')return;clearTimeout(skipTimer.current);showMask();go(pageRevealed.current?'fade':'handoff');};
 // 网页开场先让网页自己收尾（播揭幕），2.5 秒内没有结束再由宿主结束
 const requestSkip=()=>{if(stageRef.current!=='scene')return;if(!htmlIntro.current){end();return;}setSkip(value=>value+1);clearTimeout(skipTimer.current);skipTimer.current=setTimeout(end,2500);};
 useEffect(()=>{const root=document.documentElement;root.classList.toggle('st-appearance-enabled',!!state?.enabled);if(state){root.style.setProperty('--appearance-strength',String(state.settings.strength/100));root.style.setProperty('--appearance-blur',state.settings.blur+'px');root.style.setProperty('--appearance-panel',state.settings.panelOpacity+'%');root.style.setProperty('--appearance-watermark',String(state.settings.watermarkOpacity/100));root.style.setProperty('--appearance-veil',String((state.settings.veil??100)/100));}return()=>root.classList.remove('st-appearance-enabled');},[state]);
 useEffect(()=>{if(!state||!first.current)return;first.current=false;if(state.enabled&&state.settings.introEnabled){go('scene');setMuted(!state.settings.sound);}},[state]);
 useEffect(()=>{const preview=()=>{resetMask();setMediaError(false);setMuted(!state?.settings.sound);setPlayId(value=>value+1);go('scene');};window.addEventListener('startide:preview-opening',preview);return()=>window.removeEventListener('startide:preview-opening',preview);},[state?.settings.sound]);
 useEffect(()=>{if(stage!=='scene')return;const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();requestSkip();}};window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);},[stage]);
 useEffect(()=>{
  if(stage==='idle')return;
  if(stage==='scene'){const timer=setTimeout(end,Math.max(1,state?.settings.introDuration||5)*1000);return()=>clearTimeout(timer);}
  if(stage==='handoff'){const timer=setTimeout(()=>go('fade'),350);return()=>clearTimeout(timer);}
  const node=mask.current;if(node){node.style.display='block';void node.offsetWidth;node.classList.add('fading');}
  const timer=setTimeout(()=>{resetMask();go('idle');},1000);return()=>clearTimeout(timer);
 },[stage,playId,state?.settings.introDuration]);
 useEffect(()=>()=>clearTimeout(skipTimer.current),[]);
 useEffect(()=>{if(stage==='scene')void video.current?.play().catch(()=>{});if(stage==='handoff')video.current?.pause();},[stage]);
 if(!desktop||!state)return null;
 const duration=state.settings.introDuration||5,intro=stage==='scene'||stage==='handoff',glass=!!state.settings.introGlass&&state.intro?.kind==='html'&&!mediaError;
 return createPortal(<>
  {state.enabled&&<div className="appearance-wallpaper" aria-hidden="true"><div className="appearance-wallpaper-media"><AppearanceBackground media={state.background}/></div><div className="appearance-veil"/>{state.settings.watermark&&<span className="appearance-watermark">{state.settings.watermark}</span>}</div>}
  {stage!=='idle'&&<div ref={mask} className="appearance-reveal-mask" aria-hidden="true"/>}
  {intro&&<div className={'appearance-intro '+stage+(glass?' glass':'')} role="dialog" aria-label="StarTide 开场动画">
   <div className="appearance-second-scene active">
    {state.intro&&!mediaError?(state.intro.kind==='html'?<AppearanceHtml key={playId+'-'+state.intro.url} url={state.intro.url} muted={muted} skip={skip} onReveal={()=>{pageRevealed.current=true;showMask();}} onFinish={end}/>:state.intro.kind==='video'?<video key={playId+'-'+state.intro.url} ref={video} src={state.intro.url} autoPlay={stage==='scene'} muted={muted} playsInline onEnded={end} onError={()=>setMediaError(true)}/>:<img src={state.intro.url} alt="自定义开场"/>):<><Aurora/><div className="appearance-scene-caption"><span>WELCOME TO YOUR WORKSPACE</span><h2>{state.settings.watermark||'StarTide'}</h2><p>下一段精彩，由你开始。</p></div></>}
   </div>
   {state.settings.introControls!==false&&<div className="appearance-intro-controls">{(state.intro?.kind==='video'||state.intro?.kind==='html')&&<button type="button" aria-label={muted?'开启开场声音':'关闭开场声音'} onClick={()=>{setMuted(value=>!value);void video.current?.play().catch(()=>{});}}>{muted?<VolumeX size={16}/>:<Volume2 size={16}/>}</button>}<button type="button" onClick={requestSkip}>跳过 <kbd>Esc</kbd><ChevronRight size={15}/></button></div>}{duration<=60&&state.settings.introControls!==false&&<div className="appearance-intro-progress" key={playId} style={{animationDuration:duration+'s'}}/>}
  </div>}
 </>,document.body);
}
