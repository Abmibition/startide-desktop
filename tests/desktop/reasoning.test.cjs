const {test}=require('node:test');
const assert=require('node:assert/strict');
const {requestBody,Ai}=require('../../desktop/ai.cjs');
const body=(kind,model,effort)=>requestBody({kind},{model,reasoning_effort:effort,messages:[{role:'user',content:'test'}]});
test('common reasoning models use their native parameters without conflicting budgets',()=>{
 assert.equal(body('openai','gpt-5.4','xhigh').reasoning_effort,'xhigh');
 assert.deepEqual(body('responses','gpt-6.1-sol','max').reasoning,{effort:'max',summary:'auto'});
 assert.equal(body('openai','gemini-3-flash','medium').reasoning_effort,'medium');
 const claude=body('anthropic','claude-opus-5-5','xhigh');assert.deepEqual(claude.thinking,{type:'adaptive',display:'summarized'});assert.deepEqual(claude.output_config,{effort:'xhigh'});assert.equal(claude.thinking.budget_tokens,undefined);
 const oldClaude=body('anthropic','claude-sonnet-4-5','high');assert.equal(oldClaude.thinking.budget_tokens,24576);assert.ok(oldClaude.max_tokens>24576);
 const deepseek=body('openai','deepseek-flash','max');assert.deepEqual(deepseek.thinking,{type:'enabled'});assert.equal(deepseek.reasoning_effort,'max');assert.equal(body('anthropic','deepseek-v4-pro','high').output_config.effort,'high');
 assert.deepEqual(body('openai','deepseek-flash','none').thinking,{type:'disabled'});
 const qwen=body('openai','qwen3.5-plus','medium');assert.equal(qwen.enable_thinking,true);assert.equal(qwen.thinking_budget,8192);assert.equal(qwen.reasoning_effort,undefined);
 const latestQwen=body('openai','qwen3.8-max','xhigh');assert.equal(latestQwen.reasoning_effort,'xhigh');assert.equal(latestQwen.thinking_budget,undefined);
 assert.equal(body('openai','glm-5.3','low').reasoning_effort,'low');assert.deepEqual(body('openai','glm-4.7','none').thinking,{type:'disabled'});
 assert.equal(body('openai','kimi-k3.1-pro','max').reasoning_effort,'max');assert.deepEqual(body('openai','kimi-k2.6','enabled').thinking,{type:'enabled'});
 assert.throws(()=>body('openai','kimi-k2.6','high'),/只支持思考开关/);
 assert.equal(body('openai','test','').reasoning_effort,undefined);assert.equal(body('anthropic','claude-opus-5-5','').thinking,undefined);
 const mixed=requestBody({kind:'openai'},{model:'deepseek-flash',messages:[{role:'assistant',content:'从其他模型切换过来的历史'},{role:'user',content:'继续'}]});assert.equal(mixed.messages[0].reasoning_content,'');
});
for(const streaming of [false,true])test('reasoning_content survives '+(streaming?'streamed':'JSON')+' model-tool-model calls',async()=>{
 let completed,failed;const done=new Promise((resolve,reject)=>{completed=resolve;failed=reject;});const received=[];let turn=0;const first={content:'',reasoning_content:'先读取文件，再判断。',tool_calls:[{id:'r1',type:'function',function:{name:'read',arguments:'{}'}}]};
 const ai=new Ai({providers:{get:async()=>({kind:'openai',baseUrl:'https://example.test/v1',apiKey:'fake'})},mcp:{available:async()=>[{name:'read',alias:'read',serverName:'test',inputSchema:{type:'object'}}],call:async()=>({content:[{type:'text',text:'data'}]})},fetcher:async(_url,init)=>{received.push(JSON.parse(init.body));const message=turn++?{content:'已完成'}:first;if(!streaming)return new Response(JSON.stringify({choices:[{message}]}),{headers:{'content-type':'application/json'}});return new Response('data: '+JSON.stringify({choices:[{delta:message,finish_reason:message.tool_calls?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});},emit(_event,value){if(value.error)failed(new Error(value.error));if(value.done)completed();}});
 await ai.start({id:'reasoning-test',provider:'p',body:{model:'deepseek-flash',reasoning_effort:'high',messages:[{role:'user',content:'read'}]}});
 await done;assert.equal(received.length,2);assert.equal(received[1].messages.find(message=>message.role==='assistant').reasoning_content,first.reasoning_content);assert.equal(received[1].reasoning_effort,'high');
});
