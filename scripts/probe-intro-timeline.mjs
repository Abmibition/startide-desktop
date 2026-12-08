// 调试：关闭确认步骤后完整播放一次开场，记录开场页内部事件时间线
import {_electron as electron} from 'playwright-core';
import path from 'node:path';
const project=path.resolve(import.meta.dirname,'..');
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:process.env.DSH_PROFILE};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({args:['.'],cwd:project,env});const page=await app.firstWindow();
await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setAudioMuted(true);});
await page.locator('.appearance-intro').waitFor({timeout:20000});await page.keyboard.press('Escape');await page.locator('.appearance-intro').waitFor({state:'detached',timeout:20000});await page.locator('.appearance-reveal-mask').waitFor({state:'detached',timeout:5000}).catch(()=>{});
await page.evaluate(()=>window.startideDesktop.invoke('appearance.update',{options:{requireInteraction:false}}));
await page.evaluate(()=>{window.__h=[];const t0=performance.now();const log=m=>window.__h.push([Math.round(performance.now()-t0),m]);window.__hl=log;addEventListener('message',e=>{if(e.data?.type)log('msg '+e.data.type);});new MutationObserver(()=>{const m=document.querySelector('.appearance-reveal-mask');const v=m?m.style.display+'/'+m.className:'none';if(v!==window.__mv){window.__mv=v;log('mask '+v);}}).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class']});window.dispatchEvent(new Event('startide:preview-opening'));});
await page.waitForFunction(()=>!!document.querySelector('.appearance-intro iframe'));await new Promise(r=>setTimeout(r,400));
const frame=page.frames().find(f=>f.url().includes('__appearance'));
await frame.evaluate(()=>{window.__f=[];const t0=performance.now();const log=m=>window.__f.push([Math.round(performance.now()-t0),m]);let last='';new MutationObserver(()=>{const r=document.getElementById('dsh-startup-root');const a=document.getElementById('dsh-startup-act2');const v=(r?r.className+'|'+r.style.display:'noroot')+' || '+(a?'act2 op='+a.style.opacity:'noact2');if(v!==last){last=v;log(v);}}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style']});addEventListener('dsh-startup:done',()=>log('DONE'));});
const end=Date.now()+90000;let host=[],inner=[];
while(Date.now()<end){inner=await frame.evaluate(()=>window.__f).catch(()=>inner);host=await page.evaluate(()=>window.__h);if(host.some(h=>/mask none/.test(h[1])&&host.some(x=>/fading/.test(x[1]))))break;await new Promise(r=>setTimeout(r,300));}
console.log('INNER');for(const r of inner)console.log(r[0],r[1].slice(0,160));console.log('HOST');for(const r of host)console.log(r[0],r[1]);
await page.evaluate(()=>window.startideDesktop.invoke('exitApp')).catch(()=>{});await app.close().catch(()=>{});
