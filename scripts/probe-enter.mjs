// 调试：开场第 1 步按 Enter 是否送达开场页
import {_electron as electron} from 'playwright-core';
import path from 'node:path';
const project=path.resolve(import.meta.dirname,'..');
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:process.env.DSH_PROFILE};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({args:['.'],cwd:project,env});const page=await app.firstWindow();
await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setAudioMuted(true);});
await page.locator('.appearance-intro iframe').waitFor({timeout:20000});await new Promise(r=>setTimeout(r,300));
const frame=page.frames().find(f=>f.url().includes('__appearance'));
await frame.evaluate(()=>{window.__k=[];const t0=performance.now();for(const type of ['keydown','focus','blur'])window.addEventListener(type,e=>window.__k.push([Math.round(performance.now()-t0),type,e.key||'',document.hasFocus()]),true);});
const btn=()=>frame.evaluate(()=>{const b=document.querySelector('.dsu-btn');const a=document.querySelector('.dsu-action');return b?[b.textContent.trim(),getComputedStyle(b).opacity,a&&getComputedStyle(a).opacity,a&&a.className,document.hasFocus(),document.activeElement&&document.activeElement.tagName]:null;});
for(let i=0;i<12;i++){console.log(i,JSON.stringify(await btn()));await new Promise(r=>setTimeout(r,700));}
console.log('host active',await page.evaluate(()=>[document.activeElement?.tagName,document.activeElement?.className,document.hasFocus()]));
const send=k=>app.evaluate(({BrowserWindow},k)=>{const w=BrowserWindow.getAllWindows()[0];w.webContents.sendInputEvent({type:'keyDown',keyCode:k});w.webContents.sendInputEvent({type:'char',keyCode:k});w.webContents.sendInputEvent({type:'keyUp',keyCode:k});},k);
const mode=process.env.MODE||'send';
if(mode==='focus'){await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.focus();w.webContents.focus();});await new Promise(r=>setTimeout(r,200));}
if(mode==='frames'){const r=await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return w.webContents.mainFrame.framesInSubtree.map(f=>[f.url.slice(0,60),f.processId,f.routingId]);});console.log('frames',JSON.stringify(r));}
await send('Return');console.log('pressed',mode);
for(let i=0;i<6;i++){await new Promise(r=>setTimeout(r,700));console.log(i,JSON.stringify(await btn()));}
console.log(JSON.stringify(await frame.evaluate(()=>window.__k)));
await page.evaluate(()=>window.startideDesktop.invoke('exitApp')).catch(()=>{});await app.close().catch(()=>{});
