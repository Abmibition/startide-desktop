// 调试：开场不做任何操作，每秒截图并记录动画内部状态
import {_electron as electron} from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
const project=path.resolve(import.meta.dirname,'..'),profile=process.env.DSH_PROFILE,work=path.resolve(project,'../dsh-startup-debug-'+Date.now());await fs.mkdir(work,{recursive:true});
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:profile};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({args:['.'],cwd:project,env});const page=await app.firstWindow();
await app.evaluate(({BrowserWindow})=>{for(const win of BrowserWindow.getAllWindows())win.webContents.setAudioMuted(true);});
const logs=[];page.on('console',m=>logs.push(m.type()+': '+m.text()));
for(const frame of page.frames())void 0;
page.on('frameattached',()=>{});
await page.locator('.appearance-intro').waitFor({timeout:20000});const rows=[];const t0=Date.now();await page.waitForFunction(()=>!!document.querySelector('.appearance-intro iframe'));await new Promise(r=>setTimeout(r,300));{const f0=page.frames().find(fr=>fr.url().includes('__appearance'));await f0.evaluate(()=>{window.__ev=[];for(const type of ['keydown','click','pointerdown','focus','blur'])window.addEventListener(type,e=>window.__ev.push([Math.round(performance.now()),type,e.key||'',e.isTrusted,(e.target&&e.target.className&&String(e.target.className))||'']),true);});}
for(let i=0;i<Number(process.env.DSH_SECONDS||20);i++){
 const host=await page.evaluate(()=>({intro:document.querySelector('.appearance-intro')?.className||null,mask:(()=>{const m=document.querySelector('.appearance-reveal-mask');return m?m.style.display+'|'+m.className:null;})()}));
 let inner=null;const f=page.frames().find(fr=>fr.url().includes('__appearance'));
 if(f)inner=await f.evaluate(()=>{const r=document.getElementById('dsh-startup-root');const b=document.querySelector('.dsu-btn');const s=b&&getComputedStyle(b);return {root:r?r.className:null,run:window.__DSH_STARTUP_RUNNING__,fin:window.__DSH_STARTUP_FINISHED__,stall:window.__DSH_STARTUP_STALLED__,failed:window.__DSH_STARTUP_FAILED__,btn:s?[s.visibility,s.opacity,s.display,b.textContent]:null,focus:document.hasFocus(),ev:window.__ev};}).catch(e=>'ERR '+e.message);
 rows.push({t:Date.now()-t0,host,inner});await page.screenshot({path:path.join(work,'t'+String(i).padStart(2,'0')+'.png')});
 if(!host.intro&&!host.mask)break;await new Promise(r=>setTimeout(r,1000));
}
await fs.writeFile(path.join(work,'rows.json'),JSON.stringify({rows,logs},null,1));console.log(work);console.log(JSON.stringify(rows.map(r=>[r.t,r.host.intro,r.host.mask,r.inner&&typeof r.inner==='object'?[r.inner.root,r.inner.run,r.inner.fin,r.inner.stall,r.inner.failed,r.inner.btn&&r.inner.btn.join('/'),r.inner.focus]:r.inner])));const last=[...rows].reverse().find(r=>r.inner&&r.inner.ev);console.log('EVENTS',JSON.stringify(last&&last.inner.ev));console.log(logs.slice(0,30).join('\n'));
await page.evaluate(()=>window.startideDesktop.invoke('exitApp')).catch(()=>{});await app.close().catch(()=>{});
