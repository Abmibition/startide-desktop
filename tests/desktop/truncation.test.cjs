const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Ai,requestBody,requestShape}=require('../../desktop/ai.cjs');
const {errorText}=require('../../desktop/network.cjs');
const claude={kind:'anthropic',baseUrl:'https://test.example',apiKey:'fake',id:'p'};

test('Claude requests drop whitespace-only text, unsigned thinking and empty messages',()=>{
 const body=requestBody(claude,{model:'claude-opus-5-5',messages:[
  {role:'user',content:'第一问'},
  {role:'assistant',content:'\n\n'},
  {role:'user',content:'第二问'},
  {role:'assistant',content:'',_anthropicContent:[{type:'thinking',thinking:'半截思考',signature:''},{type:'text',text:'  '}]},
  {role:'user',content:'第三问'},
 ]});
 assert.deepEqual(body.messages.map(message=>message.role),['user']);
 const texts=body.messages[0].content.map(block=>block.text);
 assert.deepEqual(texts,['第一问','第二问','第三问']);
 assert.ok(!JSON.stringify(body.messages).includes('半截思考'));
});

test('signed thinking and real answers are kept',()=>{
 const body=requestBody(claude,{model:'claude-opus-5-5',messages:[
  {role:'user',content:'问'},
  {role:'assistant',content:'答',_anthropicContent:[{type:'thinking',thinking:'完整思考',signature:'sig'},{type:'text',text:'答'}]},
  {role:'user',content:'再问'},
 ]});
 assert.deepEqual(body.messages.map(message=>message.role),['user','assistant','user']);
 assert.equal(body.messages[1].content[0].type,'thinking');
});

test('adaptive thinking raises the default output limit but respects an explicit one',()=>{
 const base={model:'claude-opus-5-5',messages:[{role:'user',content:'问'}]};
 assert.equal(requestBody(claude,{...base,reasoning_effort:'xhigh'}).max_tokens,32000);
 assert.equal(requestBody(claude,{...base,reasoning_effort:'xhigh',max_tokens:12000}).max_tokens,12000);
 assert.equal(requestBody(claude,base).max_tokens,8192);
});

const textOf=seen=>seen.filter(event=>event.line).map(event=>JSON.parse(event.line.slice(6)).choices[0].delta.content||'').join('');
const sse=events=>new Response(events.map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
const run=async(events,bodies=[])=>{
 const seen=[];let resolve;const done=new Promise(yes=>{resolve=yes;});let call=0;
 const ai=new Ai({providers:{get:async()=>claude},mcp:{available:async()=>[{alias:'write',name:'write',serverId:'x',serverName:'fixture',description:'d',inputSchema:{type:'object'}}],call:async()=>({content:[{type:'text',text:'ok'}]})},
  fetcher:async(_url,init)=>{bodies.push(JSON.parse(init.body));return sse(events[Math.min(call++,events.length-1)]);},
  emit(_event,value){seen.push(value);if(value.done||value.error)resolve();}});
 await ai.start({id:'t'+Math.random(),provider:'p',body:{model:'claude-opus-5-5',messages:[{role:'user',content:'开始'}]}});await done;return seen;
};

test('a reply that keeps getting cut off inside thinking stops after a few retries with a notice',async()=>{
 const bodies=[];
 const seen=await run([[
  {type:'message_start',message:{usage:{input_tokens:10}}},
  {type:'content_block_start',index:0,content_block:{type:'thinking',thinking:''}},
  {type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:'想到一半'}},
  {type:'message_delta',delta:{stop_reason:'max_tokens'},usage:{output_tokens:8192}},
  {type:'message_stop'},
 ]],bodies);
 assert.ok(!seen.some(event=>event.error),JSON.stringify(seen.filter(event=>event.error)));
 assert.equal(bodies.length,3,'只有思考、没写出正文的截断最多自动重试 2 次');
 assert.match(textOf(seen),/输出上限被截断/);
});

test('a tool call cut off mid-arguments is dropped and the model is asked to resend it smaller',async()=>{
 const bodies=[];let writes=0;
 const seen=await run([[
  {type:'message_start',message:{usage:{input_tokens:10}}},
  {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
  {type:'content_block_delta',index:0,delta:{type:'text_delta',text:'准备写文件。'}},
  {type:'content_block_start',index:1,content_block:{type:'tool_use',id:'toolu_1',name:'write',input:{}}},
  {type:'content_block_delta',index:1,delta:{type:'input_json_delta',partial_json:'{"path":"a.txt","content":"半截'}},
  {type:'message_delta',delta:{stop_reason:'max_tokens'},usage:{output_tokens:8192}},
  {type:'message_stop'},
 ],[
  {type:'message_start',message:{usage:{input_tokens:10}}},
  {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
  {type:'content_block_delta',index:0,delta:{type:'text_delta',text:'改成分段写入。'}},
  {type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:20}},
  {type:'message_stop'},
 ]],bodies);
 assert.ok(!seen.some(event=>event.error),JSON.stringify(seen.filter(event=>event.error)));
 assert.equal(bodies.length,2);
 const last=bodies[1].messages;
 assert.equal(last.at(-2).role,'assistant');assert.ok(JSON.stringify(last.at(-2).content).includes('准备写文件。'));assert.ok(!JSON.stringify(last.at(-2).content).includes('半截'),'半截工具调用不回传');
 assert.equal(last.at(-1).role,'user');assert.match(JSON.stringify(last.at(-1).content),/没有执行[\s\S]*拆成几次较短的写入/);
 assert.ok(!textOf(seen).includes('输出上限被截断'),'续写成功就不显示截断提示');
 assert.match(textOf(seen),/准备写文件。改成分段写入。/);
});

test('rejected-request diagnostics keep structure but no message text or image data',()=>{
 const body=requestBody(claude,{model:'claude-opus-5-5',messages:[{role:'system',content:'机密系统提示'},{role:'user',content:[{type:'text',text:'机密问题'},{type:'image_url',image_url:{url:'data:image/png;base64,QUJDRA=='}}]}]});
 const shape=JSON.stringify(requestShape(body));
 assert.ok(!shape.includes('机密')&&!shape.includes('QUJDRA'),shape);
 assert.match(shape,/"type":"image"/);assert.match(shape,/"media":"image\/png"/);
});

test('nested upstream errors are unwrapped and blank codes are not shown',()=>{
 const text=errorText({error:{type:'request_fail',code:' ',upstream_error:{error:{message:'检测到客户端异常'}}}});
 assert.equal(text,'检测到客户端异常（request_fail）');
});
