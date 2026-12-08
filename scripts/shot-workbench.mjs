// 截图：跳过开场后的工作台（检查侧栏半透明）
import {_electron as electron} from 'playwright-core';
import path from 'node:path';
const project=path.resolve(import.meta.dirname,'..');
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:process.env.DSH_PROFILE};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({args:['.'],cwd:project,env});const page=await app.firstWindow();
await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setAudioMuted(true);});
await page.locator('.appearance-intro').waitFor({timeout:20000});
await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});w.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});});
await page.locator('.appearance-intro').waitFor({state:'detached',timeout:20000});await new Promise(r=>setTimeout(r,1500));
const agree=page.getByRole('button',{name:'同意并继续'});if(await agree.count())await agree.click();await new Promise(r=>setTimeout(r,1200));
await page.screenshot({path:process.env.OUT});console.log(JSON.stringify(await page.evaluate(()=>({contrast:document.documentElement.getAttribute('data-appearance-contrast'),panel:getComputedStyle(document.documentElement).getPropertyValue('--appearance-panel'),veil:getComputedStyle(document.documentElement).getPropertyValue('--appearance-veil')}))));
await page.evaluate(()=>window.startideDesktop.invoke('exitApp')).catch(()=>{});await app.close().catch(()=>{});
