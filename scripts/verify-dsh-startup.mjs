// 验收：移植的 DSH 启动动画外观包 + 启动全屏 / F11 / 揭幕黑遮罩 / 1 秒渐显
// 用法：DSH_PACKAGE_DIR=<外观包目录> node scripts/verify-dsh-startup.mjs
import {_electron as electron} from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const project=path.resolve(import.meta.dirname,'..'),work=path.resolve(project,'../dsh-startup-verify-'+Date.now()),packageDir=process.env.DSH_PACKAGE_DIR;
assert.ok(packageDir,'需要 DSH_PACKAGE_DIR');const packageManifest=JSON.parse(await fs.readFile(path.join(packageDir,'startide-plugin.json'),'utf8'));await fs.mkdir(work,{recursive:true});
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:path.join(work,'profile')};delete env.ELECTRON_RUN_AS_NODE;
const report={work};const launch=()=>electron.launch(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE,env}:{args:['.'],cwd:project,env});
const isFull=app=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen());
const until=async(check,ms=15000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await check())return;await new Promise(r=>setTimeout(r,50));}throw new Error('等待超时');};
const key=(app,keyCode)=>app.evaluate(({BrowserWindow},keyCode)=>{const w=BrowserWindow.getAllWindows()[0];w.webContents.sendInputEvent({type:'keyDown',keyCode});w.webContents.sendInputEvent({type:'keyUp',keyCode});},keyCode);
const f11=app=>app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.webContents.sendInputEvent({type:'keyDown',keyCode:'F11'});w.webContents.sendInputEvent({type:'keyUp',keyCode:'F11'});});
let app,page;
try{
 // 第一次启动：安装外观包
 app=await launch();page=await app.firstWindow();page.setDefaultTimeout(20000);
 await app.evaluate(({BrowserWindow})=>{for(const win of BrowserWindow.getAllWindows())win.webContents.setAudioMuted(true);});
 const installed=await page.evaluate(source=>window.startideDesktop.invoke('appearance.install',{source}),path.resolve(packageDir));
 assert.equal(installed.state.activeId,packageManifest.id);assert.equal((installed.state.options||[]).length,(packageManifest.options||[]).length);report.optionCount=(installed.state.options||[]).length;assert.equal(installed.state.settings.introGlass,true);assert.equal(installed.state.settings.introDuration,600);assert.equal(installed.state.settings.introControls,false);report.installed=installed.version;
 report.firstLaunchFullscreen=await isFull(app);assert.equal(report.firstLaunchFullscreen,false);
 await page.evaluate(()=>window.startideDesktop.invoke('exitApp')).catch(()=>{});await app.close().catch(()=>{});
 // 第二次启动：真实开场流程
 app=await launch();page=await app.firstWindow();page.setDefaultTimeout(20000);
 await app.evaluate(({BrowserWindow})=>{for(const win of BrowserWindow.getAllWindows())win.webContents.setAudioMuted(true);});
 await page.locator('.appearance-intro.scene.glass').waitFor();assert.equal(await page.locator('.appearance-intro-controls').count(),0);report.hostControlsHidden=true;
 await page.evaluate(()=>{const w=window;w.__t={};const mask=()=>document.querySelector('.appearance-reveal-mask');new MutationObserver(()=>{const m=mask();if(m&&m.style.display==='block'&&!w.__t.maskShown)w.__t.maskShown=Date.now();if(m&&m.classList.contains('fading')&&!w.__t.fadeStart)w.__t.fadeStart=Date.now();if(!m&&w.__t.fadeStart&&!w.__t.maskGone)w.__t.maskGone=Date.now();if(!document.querySelector('.appearance-intro')&&!w.__t.introGone)w.__t.introGone=Date.now();}).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class']});});
 assert.equal(await page.locator('.appearance-reveal-mask').evaluate(n=>getComputedStyle(n).display),'none');report.maskHiddenAtStart=true;
 const frame=page.frameLocator('.appearance-intro iframe');await frame.locator('.dsu-btn').waitFor();
 await frame.locator('body').evaluate(()=>{window.__t={};new MutationObserver(()=>{const r=document.getElementById('dsh-startup-root');if(r&&r.classList.contains('dsu-gone')&&!window.__t.gone)window.__t.gone=Date.now();if(document.getElementById('dsh-startup-act2'))window.__t.act2=true;}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});window.addEventListener('dsh-startup:done',()=>{window.__t.done=Date.now();});});
 report.startFullscreen=await isFull(app);assert.equal(report.startFullscreen,false);
 // 第 1 步：用键盘 Enter（验证开场网页拿到焦点）；第 2 步：点击按钮
 const waiting=()=>frame.locator('.dsu-btn').evaluate(b=>{const s=getComputedStyle(b);return s.visibility!=='hidden'&&s.display!=='none'&&+s.opacity>0.5&&!b.disabled&&b.offsetParent!==null&&b.textContent.trim().length>0;}).catch(()=>false);
 const label=()=>frame.locator('.dsu-btn').evaluate(b=>b.textContent.trim()).catch(()=>'');
 await until(waiting,30000);await new Promise(r=>setTimeout(r,800));const first=await label();await page.screenshot({path:path.join(work,'1-step1.png')});await key(app,'Enter');
 await until(async()=>!(await waiting())||(await label())!==first,10000);report.enterKeyReachesIntro=true;
 // 后续若还有确认步骤就点击；没有就等动画自己走完
 {const end=Date.now()+60000;let clicks=0;while(Date.now()<end){if(await page.evaluate(()=>!!window.__t.introGone))break;if(await waiting()){await page.screenshot({path:path.join(work,'2-step'+(clicks+2)+'.png')});await frame.locator('.dsu-btn').click().catch(()=>{});clicks++;await new Promise(r=>setTimeout(r,1500));}else await new Promise(r=>setTimeout(r,200));}report.extraConfirmClicks=clicks;}
 // 等揭幕和结束
 let inner={};await until(async()=>{const v=await frame.locator('body').evaluate(()=>window.__t,null,{timeout:500}).catch(()=>null);if(v)inner=v;return !!inner.done||await page.evaluate(()=>!!window.__t.introGone);},90000);
 await until(()=>page.evaluate(()=>!!window.__t.maskGone),5000);const outer=await page.evaluate(()=>window.__t);
 report.timeline={revealToMaskMs:inner.gone?outer.maskShown-inner.gone:0,revealToFadeMs:outer.fadeStart-outer.maskShown,introGoneToFadeMs:outer.fadeStart-outer.introGone,fadeMs:outer.maskGone-outer.fadeStart};
 assert.ok(Math.abs(report.timeline.revealToMaskMs)<150,'遮罩应在揭幕那一帧显示');assert.ok(Math.abs(report.timeline.introGoneToFadeMs)<100,'开场结束后立即开始渐显');assert.ok(report.timeline.revealToFadeMs>=150&&report.timeline.revealToFadeMs<2500,'揭幕后等 dsh-startup:done 再开始渐显');report.act2Played=!!inner.act2;assert.ok(report.timeline.fadeMs>=950&&report.timeline.fadeMs<1400,'渐显约 1 秒');
 await page.screenshot({path:path.join(work,'3-workbench.png')});
 // F11 切换并记住
 await f11(app);await until(()=>isFull(app));report.f11ToFullscreen=true;
 assert.equal((await page.evaluate(()=>window.startideDesktop.invoke('desktop.fullscreen'))).startFullscreen,true);report.windowStateRemembered=true;
 await f11(app);await until(async()=>!(await isFull(app)));report.f11ToWindow=true;
 // 预览 + 宿主跳过：交给动画自己揭幕，然后渐显
 await page.evaluate(()=>{window.__t={};window.dispatchEvent(new Event('startide:preview-opening'));});await page.locator('.appearance-intro.scene').waitFor();await page.frameLocator('.appearance-intro iframe').locator('.dsu-btn').waitFor();
 await page.evaluate(()=>{const w=window;new MutationObserver(()=>{const m=document.querySelector('.appearance-reveal-mask');if(m&&m.style.display==='block'&&!w.__t.maskShown)w.__t.maskShown=Date.now();if(!m&&w.__t.maskShown&&!w.__t.maskGone)w.__t.maskGone=Date.now();}).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class']});});
 await new Promise(r=>setTimeout(r,1500));await key(app,'Escape');await until(()=>page.evaluate(()=>!!window.__t.maskGone),8000);report.escSkipWorks=true;
 await page.evaluate(()=>{window.__t={};window.dispatchEvent(new Event('startide:preview-opening'));});await page.locator('.appearance-intro.scene').waitFor();await page.frameLocator('.appearance-intro iframe').locator('.dsu-btn').waitFor();await new Promise(r=>setTimeout(r,1500));
 await page.evaluate(()=>{const w=window;new MutationObserver(()=>{const m=document.querySelector('.appearance-reveal-mask');if(m&&m.style.display==='block'&&!w.__t.maskShown)w.__t.maskShown=Date.now();if(!m&&w.__t.maskShown&&!w.__t.maskGone)w.__t.maskGone=Date.now();}).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class']});document.querySelector('.appearance-intro')?.focus();});
 await page.mouse.click(5,5).catch(()=>{});await page.evaluate(()=>{document.activeElement instanceof HTMLElement&&document.activeElement.blur();window.focus();window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));});await until(()=>page.evaluate(()=>!!window.__t.maskGone),8000);report.hostEscForwardsSkip=true;
 report.success=true;await fs.writeFile(path.join(work,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}catch(error){await page?.screenshot({path:path.join(work,'failure.png')}).catch(()=>{});console.error('DSH_VERIFY_WORK '+work);console.error(JSON.stringify(report));throw error;}
finally{if(page)await page.evaluate(()=>window.startideDesktop.invoke('exitApp')).catch(()=>{});await app?.close().catch(()=>{});}
