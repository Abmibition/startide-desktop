// 1.0.40 验收：会话内记忆（对齐 DeepSeek Harness）
// A. 上一轮的工具结果跨轮带上（首尾节选 + 原始字数），超长输出全文落盘、下一轮可只读回看；历史前缀逐字不变（缓存可命中）
// B. 上下文接近上限时先精简较早的工具结果（不调用模型），够用就不摘要
import {_electron as electron} from 'playwright-core';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const work=path.resolve('../memory-verification-'+Date.now());await fs.mkdir(work,{recursive:true});
const results={};
const textOf=message=>typeof message?.content==='string'?message.content:(message?.content||[]).map(part=>part.text||'').join('');
const lastUser=body=>body.messages.findLast(message=>message.role==='user');

async function phase(name,{model,modelSettings,prepare,steps}){
 const ws=path.join(work,name+'-项目');await fs.mkdir(ws,{recursive:true});await prepare(ws);
 const requests=[],summaries=[];let answered=0;
 const server=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
  if(body.stream===false){
   const system=textOf(body.messages.find(message=>message.role==='system'));
   if(/交接摘要/.test(system)){summaries.push(body);res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:'摘要'}}]}));return;}
   res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:'标题'}}]}));return;
  }
  requests.push(body);res.writeHead(200,{'content-type':'text/event-stream'});
  const last=body.messages.at(-1),ask=textOf(lastUser(body));let call;
  if(last.role!=='tool'){
   if(/^LIST/m.test(ask.split('</tool_history>').at(-1)))call={name:'workspace_list',arguments:{path:'many'}};
   const spill=/READSPILL/.test(ask.split('</tool_history>').at(-1))&&/完整输出已保存到 (.+?\.txt)，/.exec(ask);if(spill)call={name:'workspace_read',arguments:{path:spill[1]}};
   const read=/READ:(\S+)/.exec(ask.split('</tool_history>').at(-1));if(read)call={name:'workspace_read',arguments:{path:read[1]}};
  }
  if(call)res.write('data: '+JSON.stringify({choices:[{delta:{tool_calls:[{index:0,id:'call'+requests.length,type:'function',function:{name:call.name,arguments:JSON.stringify(call.arguments)}}]},finish_reason:'tool_calls'}]})+'\n\n');
  else res.write('data: '+JSON.stringify({choices:[{delta:{content:'DONE-'+(++answered)},finish_reason:'stop'}]})+'\n\n');
  res.end('data: [DONE]\n\n');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
 const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:path.join(work,name+'-profile')};delete env.ELECTRON_RUN_AS_NODE;
 console.error('['+name+'] 启动应用');
 const app=await electron.launch({...(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE}:{args:['.'],cwd:process.cwd()}),env,timeout:60000});
 console.error('['+name+'] 已启动');
 const toasts=[];
 try{
  await app.evaluate(({session},{port})=>{session.defaultSession.protocol.handle('https',async request=>{const url=new URL(request.url);if(url.hostname==='fixtures.startide.test')return fetch('http://127.0.0.1:'+port+url.pathname+url.search,{method:request.method,headers:request.headers,body:request.method==='GET'?undefined:await request.arrayBuffer(),duplex:'half'});return fetch(request);});},{port});
  const page=await app.firstWindow();page.setDefaultTimeout(30000);
  const invoke=(method,input)=>page.evaluate(({method,input})=>window.startideDesktop.invoke(method,input),{method,input});
  await page.getByRole('button',{name:'同意并继续'}).click();
  await invoke('saveProvider',{name:'测试',kind:'openai',baseUrl:'https://fixtures.startide.test/v1',apiKey:'fake-local-key',models:[model],...(modelSettings?{modelSettings:{[model]:modelSettings}}:{})});
  const {workspace}=await invoke('workspace.addPath',{path:ws});
  await page.evaluate(id=>localStorage.setItem('startide-workspace',id),workspace.id);
  await page.reload();const box=page.locator('.desktop-editor textarea');await box.waitFor();
  await page.exposeFunction('__toast',text=>toasts.push(text));
  await page.evaluate(()=>new MutationObserver(()=>{for(const node of document.querySelectorAll('.toast, [role="status"], .notice'))if(node.innerText&&!node.dataset.seen){node.dataset.seen='1';window.__toast(node.innerText);}}).observe(document.body,{subtree:true,childList:true,characterData:true}));
  let turn=0;
  const send=async text=>{turn++;console.error('['+name+'] 第 '+turn+' 轮：'+text.slice(0,30));await box.fill(text);await page.getByRole('button',{name:'发送消息',exact:true}).click();
   await page.waitForFunction(n=>[...document.querySelectorAll('.message.assistant .message-content')].filter(node=>/DONE-\d+/.test(node.innerText)).length>=n,turn);
   await page.waitForTimeout(400);};
  await steps({send,requests,summaries,ws,toasts,page});
  await page.screenshot({path:path.join(work,name+'-window.png')});
 }finally{await app.close().catch(()=>{});server.close();}
 return {requests,summaries,toasts};
}

try{
 const only=process.env.ONLY||'AB';
 // A：跨轮工具记录 + 落盘回看 + 前缀稳定
 if(only.includes('A')){
 const names=Array.from({length:300},(_,index)=>'file-'+String(index).padStart(3,'0')+'-'+'x'.repeat(40)+'.txt');
 const a=await phase('A',{model:'deepseek-flash',prepare:async ws=>{const dir=path.join(ws,'many');await fs.mkdir(dir);for(const name of names)await fs.writeFile(path.join(dir,name),'');},steps:async({send,requests})=>{
  await send('LIST 看看 many 目录');
  await send('READSPILL 第一个和最后一个文件叫什么');
  const second=requests.find(body=>/READSPILL/.test(textOf(lastUser(body)))&&body.messages.at(-1).role==='user');
  const ask=textOf(lastUser(second));
  assert.ok(ask.startsWith('<tool_history>'),'第二轮的用户消息前应附上一轮工具记录');
  assert.ok(ask.includes('workspace_list'),'记录里应有工具名');
  assert.ok(ask.includes(names[0]),'应保留输出开头');
  assert.ok(ask.includes(names.at(-1)),'应保留输出结尾');
  assert.match(ask,/中间省略 \d+ 字/);
  assert.match(ask,/原始输出 \d+ 字/);
  const spill=/完整输出已保存到 (.+?\.txt)，/.exec(ask)?.[1];assert.ok(spill,'超长输出应落盘并给出路径');
  const full=await fs.readFile(spill,'utf8');assert.ok(names.every(name=>full.includes(name)),'落盘文件应是完整输出');
  const readBack=requests.find(body=>body.messages.at(-1).role==='tool'&&/READSPILL/.test(textOf(lastUser(body))));
  assert.ok(names.every(name=>String(readBack.messages.at(-1).content).includes(name)),'下一轮模型应能不经确认读回落盘全文');
  results.A_spill=spill;results.A_recordChars=ask.length;
  await send('PLAIN 再问一句');
  const third=requests.at(-1),prefix=second.messages;
  assert.equal(JSON.stringify(third.messages.slice(0,prefix.length)),JSON.stringify(prefix),'第三轮请求的历史前缀应与第二轮逐字一致');
  results.A_prefixStable=true;
 }});
 results.A_requests=a.requests.length;results.A_summaries=a.summaries.length;
 }
 if(only.includes('B')){
 // B：小上下文，连续读大文件 → 先剪旧工具结果，不调用摘要
 const b=await phase('B',{model:'deepseek-mini',modelSettings:{context:20000,maxOutput:1000},prepare:async ws=>{for(let index=1;index<=6;index++)await fs.writeFile(path.join(ws,'big-'+index+'.txt'),'第'+index+'号文件开头 '+'中'.repeat(4000)+' 第'+index+'号文件结尾');},steps:async({send,requests,summaries,toasts})=>{
  for(let index=1;index<=6;index++)await send('READ:big-'+index+'.txt 读一下');
  const sends=requests.filter(body=>body.messages.at(-1).role==='user');
  const sizes=sends.map(body=>body.messages.filter(message=>message.role==='user').map(message=>textOf(message).length));
  results.B_userSizes=sizes;
  const last=sends.at(-1).messages.filter(message=>message.role==='user').map(textOf);
  assert.ok(last[1].length<1200,'较早轮次的工具记录应已精简：'+last[1].length);
  assert.ok(last.at(-1).length>4000,'最近一轮的工具记录应保持完整');
  assert.ok(last.join('\n').includes('第1号文件开头'),'精简版仍保留开头，模型知道读过什么');
  assert.equal(summaries.length,0,'只剪工具结果就够，不应调用摘要');
  results.B_toasts=toasts;
 }});
 results.B_summaries=b.summaries.length;
 }
 results.ok=true;
}finally{
 await fs.writeFile(path.join(work,'results.json'),JSON.stringify(results,null,1));
 console.log(JSON.stringify(results,null,1));console.log('输出目录',work);
}
