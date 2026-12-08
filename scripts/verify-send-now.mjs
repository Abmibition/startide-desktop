// 验证回答进行中的「立即发送」：Ctrl+Enter 与排队消息上的「立即发送」按钮都会停止当前回答并马上发出新消息。
import {_electron as electron} from 'playwright-core';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const work=path.resolve('../send-now-verification-'+Date.now());await fs.mkdir(work,{recursive:true});
const requests=[];
const server=createServer(async(req,res)=>{
 const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
 if(body.stream===false){res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:'测试'}}]}));return;}
 const last=body.messages?.at(-1);const text=typeof last?.content==='string'?last.content:JSON.stringify(last?.content);
 requests.push({at:Date.now(),text:text.slice(-40)});
 res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});
 let closed=false;req.on('close',()=>{closed=true;});
 for(let i=0;i<34&&!closed;i++){res.write('data: '+JSON.stringify({choices:[{delta:{content:'第'+i+'段。'}}]})+'\n\n');await new Promise(r=>setTimeout(r,300));}
 if(!closed){res.write('data: [DONE]\n\n');res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_CLOSE_PROMPT:'1',STARTIDE_TEST_PROFILE:path.join(work,'profile')};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE,env}:{args:['.'],cwd:process.cwd(),env});
const results={};
try{
 await app.evaluate(({session},{port})=>{session.defaultSession.protocol.handle('https',async request=>{const url=new URL(request.url);if(url.hostname==='fixtures.startide.test')return fetch('http://127.0.0.1:'+port+url.pathname+url.search,{method:request.method,headers:request.headers,body:request.method==='GET'?undefined:await request.arrayBuffer(),duplex:'half'});return fetch(request);});},{port});
 const page=await app.firstWindow();page.setDefaultTimeout(20000);
 const invoke=(method,input)=>page.evaluate(({method,input})=>window.startideDesktop.invoke(method,input),{method,input});
 await page.getByRole('button',{name:'同意并继续'}).click();
 await invoke('saveProvider',{name:'测试',kind:'openai',baseUrl:'https://fixtures.startide.test/v1',apiKey:'fake-local-key',models:['deepseek-flash']});
 await page.reload();const box=page.locator('.desktop-editor textarea');await box.waitFor();
 // —— 1) Ctrl+Enter
 await box.fill('第一个问题');await page.getByRole('button',{name:'发送消息',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.message.assistant .message-content')?.innerText.includes('第3段'));
 results.placeholder=await box.getAttribute('placeholder');
 const t1=Date.now();await box.fill('插队问题A');await box.press('Control+Enter');
 await page.waitForFunction(()=>[...document.querySelectorAll('.message.user')].some(m=>m.innerText.includes('插队问题A')));
 await new Promise(r=>setTimeout(r,800));
 const reqA=requests.find(r=>r.text.includes('插队问题A'));
 results.ctrlEnter={newRequestAfterMs:reqA?reqA.at-t1:null,firstAnswerStopped:await page.evaluate(()=>!!document.querySelector('.interrupted'))};
 // —— 2) Alt+Enter 排队，再点「立即发送」
 await page.waitForFunction(()=>document.querySelectorAll('.message.assistant').length>=2&&document.querySelectorAll('.message.assistant')[1].innerText.includes('第2段'));
 await box.fill('排队问题B');await box.press('Alt+Enter');
 const nowBtn=page.locator('.pending-messages .queue-now').first();await nowBtn.waitFor();
 await page.screenshot({path:path.join(work,'queued.png')});
 const t2=Date.now();await nowBtn.click();
 await page.waitForFunction(()=>[...document.querySelectorAll('.message.user')].some(m=>m.innerText.includes('排队问题B')));
 await new Promise(r=>setTimeout(r,800));
 const reqB=requests.find(r=>r.text.includes('排队问题B'));
 results.queueNow={newRequestAfterMs:reqB?reqB.at-t2:null,pendingLeft:await page.locator('.pending-messages li').count()};
 // —— 3) 普通 Enter 仍为引导（不应立即开始新请求）
 await page.waitForFunction(()=>document.querySelectorAll('.message.assistant').length>=3&&document.querySelectorAll('.message.assistant')[2].innerText.includes('第2段'));
 const before=requests.length;await box.fill('引导C');await box.press('Enter');await new Promise(r=>setTimeout(r,1200));
 results.enterStillSteers={newRequestsWithin1s:requests.length-before,steerListed:await page.locator('.pending-messages .steer-item').count()};
 await page.screenshot({path:path.join(work,'steer.png')});
 console.log(JSON.stringify({work,...results},null,1));
 assert.ok(results.placeholder.includes('Ctrl+Enter 立即发送'));
 assert.ok(results.ctrlEnter.firstAnswerStopped&&results.ctrlEnter.newRequestAfterMs!==null&&results.ctrlEnter.newRequestAfterMs<2000,'Ctrl+Enter 应在 2 秒内发出新请求');
 assert.ok(results.queueNow.newRequestAfterMs!==null&&results.queueNow.newRequestAfterMs<2000,'立即发送按钮应在 2 秒内发出新请求');
 assert.equal(results.enterStillSteers.newRequestsWithin1s,0,'普通 Enter 仍是引导，不打断');
 console.log('ALL OK');
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});server.close();}
