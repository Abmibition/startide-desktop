import {_electron as electron} from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
const project=path.resolve(import.meta.dirname,'..'),work=path.resolve(project,'../bili-login-verification-'+Date.now()),profile=path.join(work,'profile');
await fs.mkdir(profile,{recursive:true});const live=process.env.STARTIDE_VERIFY_BILI_LIVE==='1';
if(live){
 const production=path.join(process.env.APPDATA,'StarTide'),cookies=path.join(production,'Partitions/bilibili/Network/Cookies'),copy=path.join(profile,'Partitions/bilibili/Network/Cookies');await fs.mkdir(path.dirname(copy),{recursive:true});
 const state=JSON.parse(await fs.readFile(path.join(production,'Local State'),'utf8'));await fs.writeFile(path.join(profile,'Local State'),JSON.stringify({os_crypt:state.os_crypt}));
 await promisify(execFile)('python',['-c','import sqlite3,sys;from pathlib import Path\na=sqlite3.connect(Path(sys.argv[1]).as_uri()+"?mode=ro",uri=True);b=sqlite3.connect(sys.argv[2]);a.backup(b);b.close();a.close()',cookies,copy],{windowsHide:true});
}
const main=path.join(work,'main.cjs');await fs.writeFile(main,"const {app,BrowserWindow}=require('electron');app.setPath('userData',process.env.STARTIDE_BILI_TEST_PROFILE);app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:100,height:100});win.loadURL('about:blank');});");
const observed=[];const server=createServer((req,res)=>{observed.push(!!req.headers.cookie?.includes('transport_proof=synthetic'));res.end('ok');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port+'/';
let app;try{
 const env={...process.env,STARTIDE_BILI_TEST_PROFILE:profile};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({args:[main],env});
 await app.evaluate(async({session},url)=>{const test=session.fromPartition('persist:transport-proof');await test.cookies.set({url,name:'transport_proof',value:'synthetic'});for(const init of [{},{credentials:'include'}]){const result=await test.fetch(url,init);await result.text();}},url);
 assert.equal(observed[1],true);const report={work,defaultRequestSendsCookie:observed[0],includeRequestSendsCookie:observed[1]};
 if(live){report.live=await app.evaluate(async({session},input)=>{const load=process.getBuiltinModule('module').createRequire(input.module);const {Bilibili}=load(input.module);const client=new Bilibili({session});const status=await client.status();let oldStatus;if(input.oldModule){const old=load(input.oldModule);oldStatus=await new old.Bilibili({session}).status();}let transcript;if(status.loggedIn&&status.verified){const text=await client.transcript({url:'https://www.bilibili.com/video/BV1wspE6EE8b'});transcript={characters:text.length,hasTimedSubtitle:/\[\d+:\d/.test(text),reportsNoSubtitle:/没有可用字幕/.test(text),incorrectlyReportsNotLoggedIn:/尚未登录/.test(text)};}return {beforeLoggedIn:oldStatus?.loggedIn,afterLoggedIn:status.loggedIn,verified:status.verified,transcript};},{module:path.join(project,'desktop/bilibili.cjs'),oldModule:process.env.STARTIDE_BILI_OLD_MODULE});}
 await fs.writeFile(path.join(work,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{
 await app?.close().catch(()=>{});server.close();
 // Only remove this test's isolated copy of the Bilibili cookie store.
 const target=path.resolve(profile),base=path.resolve(project,'..')+path.sep;
 if(target.startsWith(base)&&path.basename(path.dirname(target)).startsWith('bili-login-verification-')&&path.basename(target)==='profile')await fs.rm(target,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}
