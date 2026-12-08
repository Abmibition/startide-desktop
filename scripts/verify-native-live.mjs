import {_electron as electron} from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
if(process.env.STARTIDE_LIVE_CUBENCE!=='1')throw new Error('Set STARTIDE_LIVE_CUBENCE=1 to authorize this live provider check.');
const workRoot=path.resolve('..'),work=path.join(workRoot,'native-live-ui-'+Date.now()),profile=path.join(work,'profile'),folder=path.join(work,'project');
const prod=path.join(process.env.APPDATA,'StarTide'),token='ST-'+crypto.randomBytes(6).toString('hex');
await fs.mkdir(profile,{recursive:true});await fs.mkdir(folder);await fs.writeFile(path.join(folder,'native-check.txt'),token);
await fs.copyFile(path.join(prod,'Local State'),path.join(profile,'Local State'));
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:profile,STARTIDE_TEST_CLAUDE_DIRECTORY:path.join(prod,'claude-code'),STARTIDE_TEST_CLAUDE_EXECUTABLE:path.join(process.env.USERPROFILE,'.local/bin/claude.exe')};delete env.ELECTRON_RUN_AS_NODE;
let app,page;const errors=[],rounds=[];
try{
 app=await electron.launch({args:['.'],cwd:process.cwd(),env});
 await app.evaluate(async({app,safeStorage,dialog},{prod,folder})=>{
  const require=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/package.json'),fs=require('node:fs/promises'),path=require('node:path'),{Vault}=require('./desktop/vault.cjs');
  const {ClaudeEngine}=require('./desktop/claude-engine.cjs'),run=ClaudeEngine.prototype.run;globalThis.nativeVerification=[];
  ClaudeEngine.prototype.run=async function(options){const result=await run.call(this,options);if(options.input.chatId){const state=this.sessions.get(options.provider.id+'/'+options.input.chatId);globalThis.nativeVerification.push({pid:state?.child?.pid,sessionId:state?.sessionId});}return result;};
  const source=new Vault(path.join(prod,'vault'));source.key=Buffer.from(safeStorage.decryptString(await fs.readFile(path.join(source.directory,'master.key'))),'base64');
  const provider=(await source.read('providers',[])).find(p=>p.kind==='anthropic'&&new URL(p.baseUrl).hostname==='api.cubence.ai'&&p.models.includes('claude-opus-5-5'));if(!provider)throw new Error('Live fixture provider not found');
  const target=await new Vault(path.join(app.getPath('userData'),'vault'),bytes=>safeStorage.encryptString(bytes.toString('base64')),bytes=>Buffer.from(safeStorage.decryptString(bytes),'base64')).initialize();
  await target.write('providers',[{...provider,id:'live-native-provider',name:'Claude 原生引擎验收',engine:'claude-code',models:['claude-opus-5-5'],modelSettings:{'claude-opus-5-5':{vision:true,reasoning:true,maxOutput:4096}}}]);
  await target.write('desktop-behavior',{close:'quit'});dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});
 },{prod,folder});
 page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
 await page.getByRole('button',{name:'同意并继续'}).click();
 await page.evaluate(()=>{localStorage.setItem('startide-provider','live-native-provider');localStorage.setItem('startide-model','claude-opus-5-5');localStorage.setItem('startide-permission','readonly');});
 await page.reload();await page.locator('.desktop-editor textarea').waitFor();
 await page.getByRole('button',{name:'思考强度',exact:true}).click();await page.getByRole('menu',{name:'思考强度',exact:true}).getByRole('menuitemradio',{name:'低',exact:true}).click();
 await page.getByRole('button',{name:'选择工作区文件夹',exact:true}).click();
 const send=async text=>{
  const count=await page.locator('.message.assistant').count();await page.locator('.desktop-editor textarea').fill(text);await page.getByRole('button',{name:'发送消息',exact:true}).click();
  await page.waitForFunction(count=>document.querySelectorAll('.message.assistant').length>count,count);
  await page.waitForFunction(()=>!document.querySelector('[aria-label="停止生成"]'),null,{timeout:150000});
  const message=page.locator('.message.assistant').last();const content=await message.innerText();assert.ok(content.includes(token),'Native response must include the value actually read from the workspace');assert.ok(!/回答未完成|回答中断|服务商请求失败/.test(content),content);
  rounds.push(content);return message;
 };
 await send('请使用工作区读取工具读取 native-check.txt，回复文件中的完整字符串即可，不要更改文件。');
 await page.locator('.tool-group summary').first().click().catch(()=>{});
 await page.screenshot({path:path.join(work,'native-workspace.png'),animations:'disabled'});
 await send('继续使用刚才读到的内容，不要调用工具，只回复那个完整字符串。');
 let chat;
 for(let attempt=0;attempt<30&&!chat;attempt++){const {history}=await page.evaluate(()=>window.startideDesktop.invoke('loadHistory'));chat=history.chats.find(chat=>chat.messages.filter(message=>message.role==='assistant').length>=2);if(!chat)await new Promise(resolve=>setTimeout(resolve,300));}
 assert.ok(chat,'Conversation must be saved');const assistants=chat.messages.filter(message=>message.role==='assistant');
 assert.ok(assistants.every(message=>message.engine==='claude-code'));assert.ok(assistants[0].tools?.some(tool=>tool.name==='workspace_read'&&tool.status==='done'),'Workspace read must complete through the real StarTide tool chain');
 assert.deepEqual(errors,[]);assert.equal(await fs.readFile(path.join(folder,'native-check.txt'),'utf8'),token);
 await page.screenshot({path:path.join(work,'native-two-turns.png'),animations:'disabled'});
 const nativeRuns=await app.evaluate(()=>globalThis.nativeVerification);assert.equal(nativeRuns.length,2);assert.equal(nativeRuns[0].pid,nativeRuns[1].pid,'Second turn should reuse the live official process');assert.equal(nativeRuns[0].sessionId,nativeRuns[1].sessionId);
 const report={checkedAt:new Date().toISOString(),success:true,host:'api.cubence.ai',model:'claude-opus-5-5',officialEngine:true,workspaceToolContinuation:true,readonlyPreserved:true,liveSessionReused:true,rounds:assistants.map(message=>({engine:message.engine,toolNames:message.tools?.map(tool=>tool.name),usage:message.usage,error:message.error})),errors};
 await fs.writeFile(path.resolve('../../outputs/StarTide-ClaudeCode-工作区实测.json'),JSON.stringify(report,null,2));
 await fs.writeFile(path.join(work,'verification.json'),JSON.stringify(report,null,2));
 console.log('NATIVE_LIVE_UI_PASS '+work);console.log(JSON.stringify(report));
}catch(error){if(page){await page.screenshot({path:path.join(work,'failure.png')}).catch(()=>{});console.log((await page.locator('body').innerText()).slice(-2000));}throw error;}
finally{
 if(page)await page.evaluate(()=>window.startideDesktop.invoke('exitApp')).catch(()=>{});
 if(app){await Promise.race([app.waitForEvent('close').catch(()=>{}),new Promise(resolve=>setTimeout(resolve,7000))]);await app.close().catch(()=>{});}
 if(path.resolve(profile).startsWith(workRoot+path.sep)&&path.basename(work).startsWith('native-live-ui-'))await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
