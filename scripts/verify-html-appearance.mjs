import {_electron as electron} from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
const project=path.resolve(import.meta.dirname,'..'),work=path.resolve(project,'../html-appearance-ui-'+Date.now()),source=path.join(work,'html-package');await fs.mkdir(source,{recursive:true});
const files={
 'startide-plugin.json':JSON.stringify({format:'startide.appearance/v1',id:'startide.html-orbit',name:'StarTide · 网页轨道',version:'1.0.0',author:'StarTide',description:'原生 HTML / JavaScript 动画与可切换声音示例。',background:'background.html',intro:'intro.html',assets:['animation.js','helper.js','style.css'],settings:{strength:55,introDuration:60,sound:false,watermark:''}},null,2),
 'intro.html':'<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="style.css"></head><body><canvas></canvas><main><small>HTML / JAVASCRIPT</small><h1>让灵感，开始运行。</h1><p>你的动画，直接成为你的开场。</p></main><script type="module" src="animation.js"></script></body></html>',
 'background.html':'<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><canvas></canvas><script type="module" src="animation.js"></script></body></html>',
 'helper.js':'export const palette=["#60d5ec","#8387ff"];',
 'style.css':'html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#060e23;color:#eaf6ff;font-family:"Segoe UI",sans-serif}canvas{position:fixed;inset:0;width:100%;height:100%}main{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center}small{letter-spacing:.4em;color:#80bed9;font-size:11px}h1{font-size:clamp(28px,5vw,66px);font-weight:550;letter-spacing:-.045em;margin:22px 0}p{color:#99b2cc;font-size:15px}',
 'animation.js':`import {palette} from './helper.js';
 window.animationRuns=true;window.createdGains=[];const create=AudioContext.prototype.createGain;AudioContext.prototype.createGain=function(){const node=create.call(this);createdGains.push(node);return node;};
 window.soundContext=new AudioContext();const osc=soundContext.createOscillator(),volume=soundContext.createGain();osc.frequency.value=110;volume.gain.value=.005;osc.connect(volume);volume.connect(soundContext.destination);osc.start();
 window.clip=new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=');void clip.play().catch(()=>{});
 const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');function draw(t){canvas.width=innerWidth;canvas.height=innerHeight;ctx.fillStyle='#060e23';ctx.fillRect(0,0,innerWidth,innerHeight);for(let i=0;i<18;i++){ctx.strokeStyle=palette[i%2]+Math.round(18+i*3).toString(16).padStart(2,'0');ctx.lineWidth=1;ctx.beginPath();ctx.ellipse(innerWidth*.5+Math.sin(t/2500+i)*14,innerHeight*.5,150+i*28,70+i*16,-.35+t/40000,0,Math.PI*2);ctx.stroke();}requestAnimationFrame(draw);}requestAnimationFrame(draw);`
};
for(const [name,text]of Object.entries(files))await fs.writeFile(path.join(source,name),text);
const zip=new JSZip();for(const [name,text]of Object.entries(files))zip.file(name,text);const sample=path.join(work,'StarTide-网页轨道.sttheme');await fs.writeFile(sample,await zip.generateAsync({type:'nodebuffer'}));
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:path.join(work,'profile')};delete env.ELECTRON_RUN_AS_NODE;let app,page;const report={work,sample};
try{
 app=await electron.launch(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE,env}:{args:['.'],cwd:project,env});page=await app.firstWindow();page.setDefaultTimeout(15000);
 await app.evaluate(({BrowserWindow})=>{for(const win of BrowserWindow.getAllWindows()){win.webContents.setBackgroundThrottling(false);win.webContents.setAudioMuted(true);win.hide();}});
 await page.getByRole('button',{name:'同意并继续'}).click();await page.evaluate(directory=>window.startideDesktop.invoke('appearance.install',{source:directory}),sample);
 await page.getByRole('button',{name:'插件市场',exact:true}).click();await page.getByRole('switch',{name:'启用外观 StarTide · 网页轨道',exact:true}).waitFor();await page.locator('.appearance-market .plugin-setting-row').filter({hasText:'StarTide · 网页轨道'}).getByRole('button',{name:'配置',exact:true}).click();await page.getByRole('button',{name:'预览完整开场'}).click();
 await page.locator('.appearance-intro.scene').waitFor();assert.equal(await page.locator('.appearance-brand-scene').count(),0);report.noForcedBrandIntro=true;
 const frame=page.frameLocator('.appearance-intro iframe');await frame.locator('canvas').waitFor();await page.waitForFunction(()=>!!document.querySelector('.appearance-intro iframe'));
 await frame.locator('body').evaluate(()=>new Promise(resolve=>{const check=()=>window.animationRuns?resolve():setTimeout(check,20);check();}));
 const initial=await frame.locator('body').evaluate(()=>({script:window.animationRuns,gain:window.createdGains.at(-1).gain.value,mediaMuted:window.clip.muted,node:typeof window.process,bridge:typeof window.startideDesktop,parentBlocked:(()=>{try{return !parent.document;}catch{return true;}})()}));
 assert.equal(initial.script,true);assert.equal(initial.gain,0);assert.equal(initial.mediaMuted,true);assert.equal(initial.node,'undefined');assert.equal(initial.bridge,'undefined');assert.equal(initial.parentBlocked,true);report.htmlAndModuleJsRun=true;report.defaultAudioMuted=true;report.nativeApisIsolated=true;
 await page.getByRole('button',{name:'开启开场声音'}).click();await frame.locator('body').evaluate(()=>new Promise(resolve=>{const check=()=>window.createdGains.at(-1).gain.value===1&&!window.clip.muted&&window.soundContext.state==='running'?resolve():setTimeout(check,20);check();}));report.htmlAudioCanBeEnabled=true;
 await page.getByRole('button',{name:'关闭开场声音'}).click();await frame.locator('body').evaluate(()=>new Promise(resolve=>{const check=()=>window.createdGains.at(-1).gain.value===0&&window.clip.muted?resolve():setTimeout(check,20);check();}));report.htmlAudioCanBeMuted=true;
 await page.screenshot({path:path.join(work,'html-opening.png')});await frame.locator('body').evaluate(()=>window.startideAppearance.finish());await page.locator('.appearance-intro').waitFor({state:'detached'});report.htmlCanFinishOpening=true;
 const background=page.frameLocator('.appearance-wallpaper iframe');await background.locator('canvas').waitFor();assert.equal(await background.locator('body').evaluate(()=>window.startideAppearance.muted),true);report.backgroundStaysMuted=true;
 report.success=true;await fs.writeFile(path.join(work,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}catch(error){await page?.screenshot({path:path.join(work,'failure.png')}).catch(()=>{});console.error('HTML_UI_WORK '+work);throw error;}finally{if(page)await page.evaluate(()=>window.startideDesktop.invoke('exitApp')).catch(()=>{});await app?.close().catch(()=>{});}
