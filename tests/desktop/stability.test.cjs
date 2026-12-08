// 1.0.38：回答中途断开、自动压缩失败的回归测试
process.env.STARTIDE_STREAM_IDLE_MS='300';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Ai}=require('../../desktop/ai.cjs');
const sse=(text,finish='stop')=>new Response('data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:finish}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
function harness(handler,provider={kind:'openai',baseUrl:'https://test.example/v1',apiKey:'fake'}){
 const bodies=[],events=[];let resolve,reject;const done=new Promise((yes,no)=>{resolve=yes;reject=no;});
 const ai=new Ai({providers:{get:async()=>provider},mcp:{available:async()=>[]},fetcher:async(_url,init)=>{const body=JSON.parse(init.body);bodies.push(body);return handler(body,bodies.length,ai,init);},emit(_event,value){events.push(value);if(value.error)reject(new Error(value.error));if(value.done)resolve();}});
 return {ai,bodies,events,done};
}
test('a reply kept for a steer is sent without an empty tool_calls array',async()=>{
 const h=harness((_b,n,ai)=>{if(n===1){ai.steer({id:'r',steerId:'s',message:{role:'user',content:'看这个'}});return sse('第一版');}return sse('第二版');});
 await h.ai.start({id:'r',provider:'p',body:{model:'deepseek-flash',messages:[{role:'user',content:'问'}]}});await h.done;
 const kept=h.bodies[1].messages.find(m=>m.role==='assistant');assert.equal(kept.content,'第一版');assert.ok(!('tool_calls' in kept),'不带空 tool_calls');
});
test('background summaries turn thinking off for models that think by default',async()=>{
 const h=harness(()=>json({choices:[{message:{content:'摘要'}}]}));
 await h.ai.complete({provider:'p',model:'deepseek-flash',messages:[{role:'user',content:'x'}],maxTokens:2048});
 assert.deepEqual(h.bodies[0].thinking,{type:'disabled'});
 await h.ai.complete({provider:'p',model:'glm-5.3',messages:[{role:'user',content:'x'}],maxTokens:2048});
 assert.equal(h.bodies[1].reasoning_effort,'low');assert.ok(h.bodies[1].max_tokens>=18000,'思考关不掉时多留额度');
 await h.ai.complete({provider:'p',model:'gpt-4o',messages:[{role:'user',content:'x'}],maxTokens:2048});
 assert.ok(!('reasoning_effort' in h.bodies[2])&&!('thinking' in h.bodies[2]),'没收录的型号不加参数');
});
test('claude over the native API gets no thinking parameter for summaries',async()=>{
 const h=harness(()=>json({content:[{type:'text',text:'摘要'}]}),{kind:'anthropic',baseUrl:'https://test.example',apiKey:'fake'});
 await h.ai.complete({provider:'p',model:'claude-opus-5',messages:[{role:'user',content:'x'}],maxTokens:2048});
 assert.ok(!('thinking' in h.bodies[0]));assert.equal(h.bodies[0].max_tokens,2048);
});
test('an empty summary is retried with a larger output budget, and a rejected thinking field is dropped',async()=>{
 const h=harness((body,n)=>{if(n===1)return new Response(JSON.stringify({error:{message:'unknown field thinking'}}),{status:400});if(n===2)return json({choices:[{message:{content:'',reasoning_content:'想了很多'},finish_reason:'length'}]});return json({choices:[{message:{content:'终于有摘要'}}]});});
 const result=await h.ai.complete({provider:'p',model:'deepseek-flash',messages:[{role:'user',content:'x'}],maxTokens:2048});
 assert.equal(result.text,'终于有摘要');assert.ok('thinking' in h.bodies[0]);assert.ok(!('thinking' in h.bodies[1]));assert.ok(h.bodies[2].max_tokens>h.bodies[1].max_tokens);
});
test('a failed automatic compaction no longer ends the run',async()=>{
 const h=harness(body=>body.stream?sse('照常回答'):json({choices:[{message:{content:''}}]}));
 const long='很长的历史'.repeat(400);
 await h.ai.start({id:'c',provider:'p',contextPolicy:{context:2000,threshold:50,reserve:256},body:{model:'deepseek-flash',messages:[{role:'user',content:long},{role:'assistant',content:long},{role:'user',content:long},{role:'assistant',content:'好'},{role:'user',content:'继续'}]}});await h.done;
 assert.ok(h.events.some(e=>/自动压缩没有成功/.test(e.runStatus?.message||'')));assert.ok(h.events.some(e=>e.line?.includes('照常回答')));
});
test('a stream that stalls is treated as a dropped connection and retried',async()=>{
 const h=harness((_b,n,_ai,init)=>{if(n===1){const stream=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content:'半句'}}]})+'\n\n'));init.signal.addEventListener('abort',()=>c.error(init.signal.reason));}});return new Response(stream,{headers:{'content-type':'text/event-stream'}});}return sse('完整回答');});
 await h.ai.start({id:'s',provider:'p',body:{model:'m',messages:[{role:'user',content:'问'}]}});await h.done;
 assert.equal(h.bodies.length,2);assert.ok(h.events.some(e=>/连接卡住/.test(e.runStatus?.message||'')));assert.equal(h.events.find(e=>e.replace).replace.content,'完整回答');
});
test('an OpenAI-compatible reply cut by the output limit is continued automatically',async()=>{
 const h=harness((_b,n)=>n===1?sse('写到一半','length'):sse('接着写完'));
 await h.ai.start({id:'t',provider:'p',body:{model:'m',messages:[{role:'user',content:'写长文'}]}});await h.done;
 assert.equal(h.bodies.length,2);
 const msgs=h.bodies[1].messages;assert.equal(msgs.at(-2).role,'assistant');assert.equal(msgs.at(-2).content,'写到一半');assert.ok(!('_truncated' in msgs.at(-2))&&!('_droppedTools' in msgs.at(-2)),'内部标记不发给服务商');
 assert.equal(msgs.at(-1).role,'user');assert.match(msgs.at(-1).content,/自动续写[\s\S]*接着写/);
 const shown=h.events.filter(e=>e.line).map(e=>JSON.parse(e.line.slice(6)).choices[0].delta.content||'').join('');
 assert.equal(shown,'写到一半接着写完');
 assert.ok(h.events.some(e=>/自动接着写/.test(e.runStatus?.message||'')));
});
test('a reply that never finishes stops continuing after 20 rounds and says so',async()=>{
 const h=harness(()=>sse('又写了一段','length'));
 await h.ai.start({id:'t2',provider:'p',body:{model:'m',messages:[{role:'user',content:'写长文'}]}});await h.done;
 assert.equal(h.bodies.length,21);
 assert.ok(h.events.some(e=>e.line?.includes('输出上限被截断，已自动续写多次仍未完成')));
});
