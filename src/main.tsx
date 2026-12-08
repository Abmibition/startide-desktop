import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './App';
import {AppearanceRuntime} from './AppearanceRuntime';
import './style.css';
import './ui.css';
import './desktop.css';
import './appearance-desktop.css';
if(window.startideDesktop)document.documentElement.dataset.platform='desktop';
// 自绘标题栏：系统只画右上角三个按钮(透明底)，顶部条高度跟随按钮区(全屏时为 0)，按钮颜色跟随主题/壁纸明暗
if(window.startideDesktop){const root=document.documentElement,host=window.startideDesktop;
 const wco=(navigator as Navigator&{windowControlsOverlay?:EventTarget&{visible:boolean;getTitlebarAreaRect():DOMRect}}).windowControlsOverlay;
 let fullscreen=false;const size=()=>{const on=!fullscreen&&!!wco?.visible,r=on?wco!.getTitlebarAreaRect():null;root.style.setProperty('--titlebar-h',r?Math.round(r.height||34)+'px':'0px');root.style.setProperty('--caption-w',r?Math.max(0,Math.round(innerWidth-r.x-r.width))+'px':'0px');root.dataset.titlebar=r?'1':'0';};
 size();wco?.addEventListener('geometrychange',size);addEventListener('resize',size);
 // 全屏时系统按钮隐藏但 overlay 仍报 visible，按主进程的全屏状态收起顶部条
 void host.invoke<{fullscreen:boolean}>('desktop.fullscreen').then(v=>{fullscreen=!!v.fullscreen;size();}).catch(()=>{});
 host.listen('windowState',(v:{fullscreen?:boolean})=>{fullscreen=!!v?.fullscreen;size();});
 let last='';const tint=()=>{const contrast=root.classList.contains('st-appearance-enabled')?root.dataset.appearanceContrast:'';
  const light=contrast?contrast==='light':root.dataset.theme==='dark';const key=String(light);if(key===last)return;last=key;void host.invoke('desktop.titlebar',{light}).catch(()=>{last='';});};
 tint();new MutationObserver(tint).observe(root,{attributes:true,attributeFilter:['data-theme','data-appearance-contrast','class']});}
// 低端机（内存 ≤3GB 或核数 ≤4）只关掉实时模糊；系统开了「减少动画」就跟着减少动效。正常手机观感不变
{const nav=navigator as Navigator&{deviceMemory?:number};const root=document.documentElement;
 if((nav.deviceMemory&&nav.deviceMemory<=3)||(navigator.hardwareConcurrency&&navigator.hardwareConcurrency<=4))root.classList.add('low-end');
 const mq=matchMedia('(prefers-reduced-motion: reduce)');const f=()=>root.classList.toggle('reduce-motion',mq.matches);f();mq.addEventListener('change',f);}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/><AppearanceRuntime/></React.StrictMode>);
