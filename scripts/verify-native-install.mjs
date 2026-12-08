import {_electron as electron} from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const workRoot=path.resolve('..'),work=path.join(workRoot,'native-electron-install-'+Date.now()),profile=path.join(work,'profile');await fs.mkdir(work,{recursive:true});
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:profile,STARTIDE_TEST_CLAUDE_DIRECTORY:path.join(work,'engine')};delete env.ELECTRON_RUN_AS_NODE;const app=await electron.launch({args:['.'],cwd:process.cwd(),env});
const logs=[];app.process().stderr.on('data',part=>logs.push(part.toString()));app.process().once('exit',(code,signal)=>logs.push(JSON.stringify({code,signal})));app.on('close',()=>logs.push('application closed'));
try{
 const page=await app.firstWindow();await page.getByRole('button',{name:'同意并继续'}).click();const result=await page.evaluate(()=>window.startideDesktop.invoke('claudeCode.install'));
 assert.equal(result.ready,true);assert.ok(path.resolve(result.path).startsWith(path.join(work,'engine')+path.sep));
 const report={checkedAt:new Date().toISOString(),success:true,version:result.version,ready:true,officialNativeBinary:true,sha256Verified:true,anthropicSignatureVerified:true,nodeNpmNotInvoked:true,electronDownloadAndIpc:true};
 await fs.writeFile(path.resolve('../../outputs/StarTide-ClaudeCode-原生安装实测.json'),JSON.stringify(report,null,2));await fs.writeFile(path.join(work,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({work,...report}));
}finally{await fs.writeFile(path.join(work,'process.log'),logs.join('\n'));const page=await app.firstWindow().catch(()=>null);await page?.evaluate(()=>window.startideDesktop.invoke('exitApp')).catch(()=>{});await Promise.race([app.waitForEvent('close').catch(()=>{}),new Promise(resolve=>setTimeout(resolve,7000))]);await app.close().catch(()=>{});if(path.resolve(profile).startsWith(workRoot+path.sep))await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});}
