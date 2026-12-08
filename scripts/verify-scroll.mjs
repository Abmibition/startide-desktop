// 复现「在对话底部往上滚会抽搐、滚不上去」：回答结束后，在对话底部用滚轮上滚，记录 scrollTop 变化与每次程序改动滚动位置的调用来源。
// 用法：node scripts/verify-scroll.mjs            （源码版）
//       STARTIDE_TEST_EXE=...\StarTide.exe node scripts/verify-scroll.mjs   （打包版）
import {_electron as electron} from 'playwright-core';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
const work=path.resolve('../scroll-verification-'+Date.now());await fs.mkdir(work,{recursive:true});
const ROUNDS=Number(process.env.ROUNDS||2);const long=Array.from({length:ROUNDS>2?8:60},(_,i)=>`第 ${i+1} 段：这是一段用来撑高页面的回答内容，用于测试在对话底部向上滚动时是否会被拉回底部。`).join('\n\n');
const server=createServer(async(req,res)=>{
 const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');res.setHeader('content-type','application/json');
 if(body.stream===false){res.end(JSON.stringify({choices:[{message:{content:'滚动测试'}}]}));return;}
 res.end(JSON.stringify({choices:[{message:{content:long}}]}));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_CLOSE_PROMPT:'1',STARTIDE_TEST_PROFILE:path.join(work,'profile')};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE,env}:{args:['.'],cwd:process.cwd(),env});
try{
 await app.evaluate(({session},{port})=>{session.defaultSession.protocol.handle('https',async request=>{const url=new URL(request.url);if(url.hostname==='fixtures.startide.test')return fetch('http://127.0.0.1:'+port+url.pathname+url.search,{method:request.method,headers:request.headers,body:request.method==='GET'?undefined:await request.arrayBuffer(),duplex:'half'});return fetch(request);});},{port});
 const page=await app.firstWindow();page.setDefaultTimeout(20000);
 const invoke=(method,input)=>page.evaluate(({method,input})=>window.startideDesktop.invoke(method,input),{method,input});
 await page.getByRole('button',{name:'同意并继续'}).click();
 await invoke('saveProvider',{name:'测试',kind:'openai',baseUrl:'https://fixtures.startide.test/v1',apiKey:'fake-local-key',models:['deepseek-flash']});
 await page.reload();await page.locator('.desktop-editor textarea').waitFor();
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1100,760));
 for(let round=0;round<ROUNDS;round++){
  const before=await page.locator('.message.assistant').count();
  await page.locator('.desktop-editor textarea').fill('滚动测试 '+round);await page.getByRole('button',{name:'发送消息',exact:true}).click();
  await page.waitForFunction(n=>document.querySelectorAll('.message.assistant').length>n&&!document.querySelector('.live-status'),before);
 }
 await page.waitForTimeout(1500);
 // 记录所有程序设置滚动位置的调用来源
 await page.evaluate(()=>{
  const el=document.querySelector('.conversation');window.__log=[];window.__t00=performance.now();window.__samples=[];
  const desc=Object.getOwnPropertyDescriptor(Element.prototype,'scrollTop');
  Object.defineProperty(el,'scrollTop',{configurable:true,get(){return desc.get.call(this);},set(v){window.__log.push({t:Math.round(performance.now()-window.__t00),how:'scrollTop=',v:Math.round(v),from:(new Error().stack||'').split('\n').slice(2,4).join(' | ').slice(0,240)});desc.set.call(this,v);}});
  const st=el.scrollTo.bind(el);el.scrollTo=(o)=>{window.__log.push({t:Math.round(performance.now()-window.__t00),how:'scrollTo',v:Math.round(o?.top??0),behavior:o?.behavior,from:(new Error().stack||'').split('\n').slice(2,4).join(' | ').slice(0,240)});return st(o);};
  window.__events=[];const t00=performance.now();window.__t00=t00;const at=()=>Math.round(performance.now()-t00);
  el.addEventListener('scroll',()=>window.__events.push([at(),'scroll',Math.round(el.scrollHeight-el.scrollTop-el.clientHeight),Math.round(el.scrollHeight),Math.round(el.clientHeight)]),{passive:true});
  new MutationObserver(()=>{const b=!!document.querySelector('.scroll-down');if(b!==window.__btn){window.__btn=b;window.__events.push([at(),'scroll-down button',b]);}}).observe(document.body,{subtree:true,childList:true});
  new ResizeObserver(()=>window.__events.push([at(),'container resize',Math.round(el.clientWidth)+'x'+Math.round(el.clientHeight)])).observe(el);
  new ResizeObserver(()=>window.__events.push([at(),'content resize',Math.round(el.firstElementChild.getBoundingClientRect().height)])).observe(el.firstElementChild);
  for(const type of ['click','mousedown','focusin'])document.addEventListener(type,e=>window.__events.push([at(),type,(e.target.className||e.target.tagName||'').toString().slice(0,40)]),true);
  const t0=performance.now();const tick=()=>{window.__samples.push([Math.round(performance.now()-t0),Math.round(el.scrollHeight-el.scrollTop-el.clientHeight)]);if(performance.now()-t0<4000)requestAnimationFrame(tick);};requestAnimationFrame(tick);
 });
 const box=await page.locator('.conversation').boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+box.height-60);
 const step=Number(process.env.WHEEL_STEP||100),count=Number(process.env.WHEEL_COUNT||4);for(let i=0;i<count;i++){await page.mouse.wheel(0,-step);await page.waitForTimeout(Number(process.env.WHEEL_GAP||220));}
 await page.waitForTimeout(2500);
 const result=await page.evaluate(()=>({samples:window.__samples,log:window.__log,events:window.__events}));
 const dists=result.samples.map(s=>s[1]);
 const backToBottom=dists.slice(5).some((d,i,a)=>i>0&&a[i-1]>40&&d<5);
 console.log(JSON.stringify({exe:process.env.STARTIDE_TEST_EXE||'source',finalDistFromBottom:dists.at(-1),maxDist:Math.max(...dists),pulledBackToBottom:backToBottom,programmaticScrolls:result.log.length,firstScrolls:result.log.slice(0,6)},null,1));
 console.log('programmatic:',JSON.stringify(result.log.map(x=>[x.t,x.how,x.v,x.behavior||'',x.from.slice(0,90)])));
 console.log('events:',JSON.stringify(result.events.filter((e,i,a)=>e[1]!=='scroll'||i===0||a[i-1][1]!=='scroll'||Math.abs(a[i-1][2]-e[2])>30)));
 console.log('dist samples (每 ~16ms 离底部 px，抽样):',dists.filter((_,i)=>i%6===0).join(' '));
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});server.close();}
