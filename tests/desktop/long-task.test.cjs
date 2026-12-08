// 1.0.42：长任务不被中途打断（防休眠、重试放宽、截断续写、命令时限）
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {Ai}=require('../../desktop/ai.cjs');
const {KeepAwake}=require('../../desktop/keep-awake.cjs');
const {retryAfterMs,responseError}=require('../../desktop/network.cjs');
const {Vault}=require('../../desktop/vault.cjs');
const {Workspaces}=require('../../desktop/workspace.cjs');

const sse=(text,finish='stop')=>new Response('data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:finish}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
// 流式 OpenAI 兼容：一次回复里带若干工具调用（arguments 原样给出，可以是半截 JSON）
const callsSse=(calls,finish)=>new Response(calls.map((call,index)=>'data: '+JSON.stringify({choices:[{delta:{tool_calls:[{index,id:call.id,type:'function',function:{name:'step',arguments:call.args}}]}}]})+'\n\n').join('')+'data: '+JSON.stringify({choices:[{delta:{},finish_reason:finish}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
function harness(next,{onActivity,onTool}={}){
 const bodies=[],events=[],toolArgs=[];let resolve;const done=new Promise(yes=>{resolve=yes;});
 const ai=new Ai({providers:{get:async()=>({kind:'openai',baseUrl:'https://test.example/v1',apiKey:'fake'})},mcp:{available:async()=>[{alias:'step',name:'step',serverName:'fixture',inputSchema:{type:'object'}}],call:async(_tool,args)=>{toolArgs.push(args);await onTool?.();return {content:[{type:'text',text:'ok '+toolArgs.length}]};}},
  fetcher:async(_url,init)=>{bodies.push(JSON.parse(init.body));return next(bodies.length);},onActivity,
  emit(_event,value){events.push(value);if(value.error||value.done)resolve(value);}});
 return {ai,bodies,events,toolArgs,done};
}

test('keep-awake blocks sleep once while busy and releases it when idle',()=>{
 const calls=[];let next=7;const started=new Set();
 const blocker={start:type=>{calls.push('start:'+type);started.add(next);return next++;},stop:id=>{calls.push('stop:'+id);started.delete(id);},isStarted:id=>started.has(id)};
 const keep=new KeepAwake(blocker);
 keep.update(true);keep.update(true);assert.equal(keep.active,true);
 keep.update(false);keep.update(false);assert.equal(keep.active,false);
 keep.update(true);
 assert.deepEqual(calls,['start:prevent-app-suspension','stop:7','start:prevent-app-suspension']);
});

test('the AI reports activity when a run starts and when it ends',async()=>{
 const seen=[];let h;
 h=harness(()=>sse('好了'),{onActivity:()=>seen.push(h.ai.active.size)});
 await h.ai.start({id:'a',provider:'p',body:{model:'m',messages:[{role:'user',content:'问'}]}});await h.done;
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(seen,[1,0],'开始时有 1 个任务，结束后为 0');
});

test('Retry-After accepts seconds and HTTP dates',()=>{
 assert.equal(retryAfterMs('7'),7000);assert.equal(retryAfterMs('1.5'),1500);
 const now=Date.parse('2026-11-20T00:00:00Z');assert.equal(retryAfterMs('Fri, 20 Nov 2026 00:00:30 GMT',now),30000);
 assert.equal(retryAfterMs(''),0);assert.equal(retryAfterMs('soon'),0);assert.equal(retryAfterMs(null),0);
});

test('provider errors carry Retry-After so the retry waits as asked',async()=>{
 const error=await responseError(new Response('{"error":{"message":"busy"}}',{status:503,headers:{'retry-after':'12'}}));
 assert.equal(error.status,503);assert.equal(error.retryAfter,12000);
});

test('a transient provider error is retried with the wider retry budget',async()=>{
 const h=harness(n=>n===1?new Response('{"error":{"message":"upstream"}}',{status:502}):sse('恢复了'));
 await h.ai.start({id:'r',provider:'p',body:{model:'m',messages:[{role:'user',content:'问'}]}});
 const end=await h.done;assert.equal(end.done,true);assert.equal(h.bodies.length,2);
 assert.ok(h.events.some(e=>/（1\/10）/.test(e.runStatus?.message||'')),'重试次数为 10');
});

test('a truncated OpenAI tool call is not executed and the model is told to resend it',async()=>{
 const h=harness(n=>n===1?callsSse([{id:'w1',args:'{"path":"big.txt","content":"很长很长'}],'length'):sse('已改成分段写入'));
 await h.ai.start({id:'t',provider:'p',body:{model:'m',messages:[{role:'user',content:'写个大文件'}]}});
 const end=await h.done;assert.equal(end.done,true);
 assert.equal(h.toolArgs.length,0,'半截参数不执行');
 const last=h.bodies[1].messages.at(-1);assert.equal(last.role,'user');assert.match(last.content,/没有执行[\s\S]*Add-Content/);
 assert.ok(!JSON.stringify(h.bodies[1]).includes('很长很长'),'半截参数不回传');
});

test('when a cut reply still has complete tool calls they run, then the model hears about the dropped one',async()=>{
 const h=harness(n=>n===1?callsSse([{id:'ok1',args:'{"file":"a"}'},{id:'cut',args:'{"file":"b","content":"半'}],'length'):sse('继续完成'));
 await h.ai.start({id:'t2',provider:'p',body:{model:'m',messages:[{role:'user',content:'处理两个文件'}]}});
 const end=await h.done;assert.equal(end.done,true);
 assert.deepEqual(h.toolArgs,[{file:'a'}]);
 const msgs=h.bodies[1].messages;const tool=msgs.findIndex(m=>m.role==='tool');
 assert.ok(tool>=0);assert.equal(msgs[tool].tool_call_id,'ok1');
 assert.equal(msgs.at(-1).role,'user');assert.match(msgs.at(-1).content,/最后一个工具调用的参数没写完/);
 const assistant=msgs.find(m=>m.role==='assistant');assert.deepEqual(assistant.tool_calls.map(c=>c.id),['ok1']);assert.ok(!('_droppedTools' in assistant));
});

test('a steer that arrives during a cut reply is handled by the steering path, not auto-continue',async()=>{
 let h;h=harness(n=>{if(n===1){h.ai.steer({id:'s',steerId:'x',message:{role:'user',content:'换个写法'}});return sse('写到一半','length');}return sse('按新写法完成');});
 await h.ai.start({id:'s',provider:'p',body:{model:'m',messages:[{role:'user',content:'写'}]}});
 const end=await h.done;assert.equal(end.done,true);assert.equal(h.bodies.length,2);
 const last=h.bodies[1].messages.at(-1);assert.match(String(last.content),/换个写法/);
 assert.ok(!h.bodies[1].messages.some(m=>/StarTide 自动续写/.test(String(m.content))),'补充指示优先，不再叠加续写提示');
});

async function workspace(t){
 const directory=await fs.mkdtemp(path.resolve(__dirname,'../../../workspace-test-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const vault=await new Vault(path.join(directory,'vault'),value=>value,value=>value).initialize();
 const root=path.join(directory,'project');await fs.mkdir(root);
 const service=new Workspaces(vault);const {workspace}=await service.add(root);
 return {service,context:{...await service.context(workspace.id,'workspace'),mode:'full'}};
}

test('workspace_run allows up to 30 minutes and tells the model how to ask for more time',async t=>{
 const {service,context}=await workspace(t);
 const tool=service.tools(context).find(tool=>tool.name==='workspace_run');
 assert.equal(tool.inputSchema.properties.timeoutSeconds.maximum,1800);assert.match(tool.description,/默认最长运行 120 秒[\s\S]*最多 1800/);
 const output=await service.call('workspace_run',{command:'Write-Output "BEFORE"; Start-Sleep -Seconds 20; Write-Output "AFTER"',timeoutSeconds:2},context);
 assert.match(output,/已达到超时限制（2 秒），命令已被结束[\s\S]*最多 1800/);assert.match(output,/BEFORE/);assert.ok(!output.includes('AFTER'));
});

test('long command output keeps both the beginning and the end',async t=>{
 const {service,context}=await workspace(t);
 const output=await service.call('workspace_run',{command:'1..40000 | ForEach-Object { "row$_" }; Write-Output "FINAL-ERROR-LINE"',timeoutSeconds:60},context);
 assert.match(output,/^退出码 0\nrow1\r?\n/);assert.match(output,/中间省略 \d+ 个字符/);assert.match(output,/row40000\r?\nFINAL-ERROR-LINE/);
 assert.ok(output.length<110000,'总长度仍有上限');
});
