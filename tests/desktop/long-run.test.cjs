const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Ai}=require('../../desktop/ai.cjs');
const sse=text=>new Response('data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
const toolCall=(id,args)=>new Response(JSON.stringify({choices:[{message:{content:'',tool_calls:[{id,type:'function',function:{name:'step',arguments:args}}]}}]}),{headers:{'content-type':'application/json'}});
// next(n) 返回第 n 次模型请求的响应；toolResult(n) 返回第 n 次工具调用的结果文字
function harness(next,toolResult){
 const bodies=[],events=[];let calls=0,resolve;const done=new Promise(yes=>{resolve=yes;});
 const ai=new Ai({providers:{get:async()=>({kind:'openai',baseUrl:'https://test.example/v1',apiKey:'fake'})},mcp:{available:async()=>[{alias:'step',name:'step',serverName:'fixture',inputSchema:{type:'object'}}],call:async()=>({content:[{type:'text',text:toolResult(++calls)}]})},
  fetcher:async(_url,init)=>{bodies.push(JSON.parse(init.body));return next(bodies.length);},
  emit(_event,value){events.push(value);if(value.error||value.done)resolve(value);}});
 return {ai,bodies,events,done};
}
const toolMessages=body=>body.messages.filter(m=>m.role==='tool');

test('a long task keeps going past the old 16/80 round cap',async()=>{
 const ROUNDS=100;
 const h=harness(n=>n<=ROUNDS?toolCall('c'+n,JSON.stringify({file:'f'+n})):sse('全部完成'),n=>'内容 '+n);
 await h.ai.start({id:'long',provider:'p',body:{model:'m',messages:[{role:'user',content:'做一个很长的任务'}]}});
 const end=await h.done;
 assert.equal(end.error,undefined,'不应因轮数报错');assert.equal(end.done,true);
 assert.equal(h.bodies.length,ROUNDS+1);
 assert.ok(!toolMessages(h.bodies.at(-1)).some(m=>/StarTide 提示/.test(m.content)),'每步参数不同，不应提示重复');
});

test('identical call + identical result gets a warning from the 3rd repeat',async()=>{
 const h=harness(n=>n<=4?toolCall('r'+n,n%2?'{"cmd":"ls"}':'{ "cmd" : "ls" }'):sse('换了做法'),()=>'same output');
 await h.ai.start({id:'warn',provider:'p',body:{model:'m',messages:[{role:'user',content:'试试'}]}});
 const end=await h.done;assert.equal(end.done,true);
 const tools=toolMessages(h.bodies.at(-1));assert.equal(tools.length,4);
 assert.ok(!/StarTide 提示/.test(tools[0].content)&&!/StarTide 提示/.test(tools[1].content),'前两次不提示');
 assert.match(tools[2].content,/^same output\n\n（StarTide 提示：这已是连续第 3 次只得到之前出现过的结果/);
 assert.match(tools[3].content,/连续第 4 次/);
});

test('两种调用来回交替、或结果只差时间戳，也算没有进展',async()=>{
 // A、B 交替：第一次出现的都算新结果，之后再出现就累计
 const alt=harness(n=>n<=6?toolCall('a'+n,n%2?'{"cmd":"ls"}':'{"cmd":"pwd"}'):sse('换了做法'),(_n,args)=>'输出 '+args);
 await alt.ai.start({id:'alt',provider:'p',body:{model:'m',messages:[{role:'user',content:'试试'}]}});
 assert.equal((await alt.done).done,true);
 const a=toolMessages(alt.bodies.at(-1));assert.ok(!/StarTide 提示/.test(a[2].content));assert.match(a[3].content,/连续第 3 次/);
 // 串口读取每次带新的毫秒时间戳，内容一样
 const ts=harness(n=>n<=4?toolCall('t'+n,'{"since":"last_read"}'):sse('好了'),n=>JSON.stringify({lines:[{at:1764560000000+n*350,text:'T=24 H=58'}],read:'2026-12-01T06:0'+n+':00.000Z'}));
 await ts.ai.start({id:'ts',provider:'p',body:{model:'m',messages:[{role:'user',content:'读串口'}]}});
 assert.equal((await ts.done).done,true);
 assert.match(toolMessages(ts.bodies.at(-1))[2].content,/连续第 3 次/);
});

test('same call with changing results (polling) is not treated as a loop',async()=>{
 const h=harness(n=>n<=20?toolCall('p'+n,'{"cmd":"status"}'):sse('构建完成'),n=>'进度 '+n*5+'%');
 await h.ai.start({id:'poll',provider:'p',body:{model:'m',messages:[{role:'user',content:'等构建'}]}});
 const end=await h.done;assert.equal(end.done,true);
 assert.ok(!toolMessages(h.bodies.at(-1)).some(m=>/StarTide 提示/.test(m.content)));
});

test('a model stuck repeating the same call is paused at 12 and keeps what it produced',async()=>{
 const h=harness(()=>toolCall('s','{"cmd":"ls"}'),()=>'same output');
 await h.ai.start({id:'stuck',provider:'p',body:{model:'m',messages:[{role:'user',content:'试试'}]}});
 const end=await h.done;
 assert.match(end.error,/^模型连续 12 次操作都没有得到新结果，已暂停以免空耗额度。发送新消息可以继续。$/);
 assert.equal(h.bodies.length,12,'第 12 次重复后不再请求模型');
});

test('workspace rules ask for independent reads to be batched',async()=>{
 const {Ai:A}=require('../../desktop/ai.cjs');
 const ai=new A({providers:{get:async()=>({kind:'openai',baseUrl:'https://x/v1',apiKey:'k'})},mcp:{available:async()=>[]},workspaces:{context:async()=>({mode:'ask',workspace:{path:'D:/demo'}})},fetcher:async()=>sse(''),emit(){}});
 const {source}=await ai.prepare({provider:'p',workspaceId:'w',body:{model:'m',messages:[{role:'user',content:'hi'}]}},AbortSignal.timeout(5000));
 const rules=source.messages.find(m=>m.role==='system'&&String(m.content).startsWith('工作方式'));
 assert.ok(rules,'有工作方式守则');assert.match(rules.content,/一起发起多个工具调用/);assert.match(rules.content,/一个一个来。3\. 多步骤/);
});
