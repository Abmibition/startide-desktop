import {_electron as electron} from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const work=path.resolve('../native-engine-ui-'+Date.now()),profile=path.join(work,'profile');await fs.mkdir(work,{recursive:true});
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:profile};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE,env}:{args:['.'],cwd:process.cwd(),env});const errors=[];
try{
 await app.evaluate(({session,net})=>session.defaultSession.protocol.handle('https',request=>new URL(request.url).hostname==='downloads.claude.ai'&&new URL(request.url).pathname.endsWith('/latest')?new Response('2.1.323'):net.fetch(request,{bypassCustomProtocolHandlers:true})));
 const page=await app.firstWindow();page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(20000);await page.getByRole('button',{name:'同意并继续'}).click();
 await page.evaluate(()=>window.startideDesktop.invoke('saveProvider',{name:'原生引擎设置验收',kind:'anthropic',baseUrl:'https://api.cubence.ai/v1',apiKey:'fake-setting-key',models:['claude-opus-5-5']}));
 await page.reload();await page.locator('.desktop-navigation').getByRole('button',{name:'API 接入',exact:true}).click();await page.getByRole('button',{name:/原生引擎设置验收/}).click();
 const control=page.getByRole('radiogroup',{name:'Claude 请求引擎'});assert.equal(await control.getByRole('radio',{name:'Claude Code',exact:true}).getAttribute('aria-checked'),'true');
 await page.getByText(/官方引擎已就绪/).waitFor();await page.screenshot({path:path.join(work,'native-settings.png'),animations:'disabled'});
 await page.locator('.native-engine-control').screenshot({path:path.resolve('../../outputs/StarTide-ClaudeCode-检查更新入口.png'),animations:'disabled'});
 await page.getByRole('button',{name:'检查更新',exact:true}).click();await page.getByText(/最新 2\.1\.323/).waitFor();assert.equal(await page.getByRole('button',{name:'更新引擎',exact:true}).count(),1);
 await control.getByRole('radio',{name:'标准 API',exact:true}).click();await page.getByRole('button',{name:'保存',exact:true}).click();
 await control.waitFor({state:'hidden'});
 const {providers}=await page.evaluate(()=>window.startideDesktop.invoke('listProviders'));assert.equal(providers[0].engine,'api');assert.equal(providers[0].kind,'anthropic');assert.equal(providers[0].models[0],'claude-opus-5-5');assert.deepEqual(errors,[]);
 console.log('NATIVE_SETTINGS_UI_PASS '+work);await fs.writeFile(path.join(work,'verification.json'),JSON.stringify({success:true,defaultCubenceEngine:true,officialVersionDetected:true,manualUpdateCheck:true,standardApiOverrideSaved:true,errors},null,2));
}finally{const page=await app.firstWindow().catch(()=>null);await page?.evaluate(()=>window.startideDesktop.invoke('exitApp')).catch(()=>{});await Promise.race([app.waitForEvent('close').catch(()=>{}),new Promise(resolve=>setTimeout(resolve,5000))]);await app.close().catch(()=>{});if(path.resolve(profile).startsWith(path.resolve('..')+path.sep))await fs.rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:300});}
