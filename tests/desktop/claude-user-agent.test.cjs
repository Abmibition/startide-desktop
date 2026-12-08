const {test}=require('node:test');
const assert=require('node:assert/strict');
const {headers}=require('../../desktop/network.cjs');
const {Ai}=require('../../desktop/ai.cjs');

// 已定不做伪装：任何模型的请求都不再自带 claude-cli 的 User-Agent（用 Electron 默认值）
test('no model gets a spoofed Claude Code user agent; authentication headers stay unchanged',()=>{
 for(const kind of ['anthropic','openai','responses']){
  const provider={kind,apiKey:'fake-key'},original=kind==='anthropic'?{'x-api-key':'fake-key','anthropic-version':'2023-06-01','Content-Type':'application/json',Accept:'application/json'}:{Authorization:'Bearer fake-key','Content-Type':'application/json',Accept:'application/json'};
  for(const model of ['claude-opus-5-5','anthropic/claude-sonnet-4-6','deepseek-v4-pro','gpt-5.4','gemini-3-pro',undefined])assert.deepEqual(headers(provider,model),original);
  assert.deepEqual(provider,{kind,apiKey:'fake-key'});
 }
});

test('both streaming chat and completion send the selected Claude model without a spoofed user agent',async()=>{
 for(const kind of ['anthropic','openai','responses']){
  const provider={id:'claude-agent-fixture-'+kind,kind,apiKey:'fake-key',baseUrl:'https://fixtures.invalid/v1'},seen=[];
  const json=kind==='anthropic'?{content:[{type:'text',text:'ok'}]}:kind==='responses'?{output_text:'ok',output:[]}:{choices:[{message:{role:'assistant',content:'ok'}}]};
  const ai=new Ai({providers:{get:async()=>provider},fetcher:async(url,init)=>{seen.push({url,headers:init.headers,body:JSON.parse(init.body)});return new Response(JSON.stringify(json),{headers:{'content-type':'application/json'}});},emit(){}});
  const messages=[{role:'user',content:'fixture'}];
  await ai.turn(provider,{model:'claude-opus-5-5',messages},[],new AbortController().signal,()=>{});
  await ai.complete({provider:provider.id,model:'claude-opus-5-5',messages});
  assert.equal(seen.length,2);
  for(const request of seen){assert.equal(request.headers['User-Agent'],undefined);assert.equal(request.body.model,'claude-opus-5-5');assert.ok(request.url.endsWith(kind==='anthropic'?'/messages':kind==='responses'?'/responses':'/chat/completions'));}
  assert.equal(seen[0].body.stream,true);assert.equal(seen[1].body.stream,false);
 }
});
