const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Ai,readSse}=require('../../desktop/ai.cjs');
test('transport failure after a valid terminal event is a completed response',async()=>{
 let pull=0;const body=new ReadableStream({pull(controller){if(!pull++)controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"done"},"finish_reason":"stop"}]}\n\n'));else controller.error(new TypeError('terminated'));}});
 const events=[];await readSse(new Response(body),value=>events.push(value),new AbortController().signal);assert.equal(events[0].choices[0].delta.content,'done');
});
test('an interrupted model turn recovers its tool context without repeating completed tools',async()=>{
 const bodies=[],events=[];let calls=0,writes=0,resolve,reject;const done=new Promise((yes,no)=>{resolve=yes;reject=no;});
 const ai=new Ai({providers:{get:async()=>({kind:'openai',baseUrl:'https://test.example/v1',apiKey:'fake'})},mcp:{available:async()=>[{alias:'write',name:'write',serverName:'fixture',inputSchema:{type:'object'}}],call:async()=>{writes++;return {content:[{type:'text',text:'written once'}]};}},fetcher:async(_url,init)=>{bodies.push(JSON.parse(init.body));if(calls++===0)return new Response(JSON.stringify({choices:[{message:{content:'准备操作。',tool_calls:[{id:'once',type:'function',function:{name:'write',arguments:'{}'}}]}}]}),{headers:{'content-type':'application/json'}});if(calls===2)return new Response('data: {"choices":[{"delta":{"content":"未完整的半句"}}]}\n\n',{headers:{'content-type':'text/event-stream'}});return new Response('data: {"choices":[{"delta":{"content":"重连后完成"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});},emit(_event,value){events.push(value);if(value.error)reject(new Error(value.error));if(value.done)resolve();}});
 await ai.start({id:'recovery',provider:'p',body:{model:'deepseek-flash',messages:[{role:'user',content:'write once'}]}});await done;
 assert.equal(writes,1);assert.equal(bodies.length,3);assert.ok(bodies[2].messages.some(message=>message.role==='tool'&&message.content==='written once'));assert.ok(events.some(event=>event.runStatus?.phase==='reconnecting'));assert.equal(events.find(event=>event.replace).replace.content,'准备操作。重连后完成');
});
test('stopping during reconnect prevents an extra request',async()=>{
 let requests=0,resolve;const done=new Promise(yes=>{resolve=yes;});let ai;
 ai=new Ai({providers:{get:async()=>({kind:'openai',baseUrl:'https://test.example/v1',apiKey:'fake'})},mcp:{available:async()=>[]},fetcher:async()=>{requests++;return new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',{headers:{'content-type':'text/event-stream'}});},emit(_event,value){if(value.runStatus?.message?.includes('连接中断'))ai.cancel({id:'cancel-retry'});if(value.error)resolve(value.error);}});
 await ai.start({id:'cancel-retry',provider:'p',body:{model:'test',messages:[{role:'user',content:'test'}]}});assert.equal(await done,'已停止生成');assert.equal(requests,1);
});
