const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Ai}=require('../../desktop/ai.cjs');
const cases=[
 ['Claude native','anthropic','claude-opus-5-5'],
 ['Claude compatible','openai','claude-opus-5-5'],
 ['GPT compatible','openai','gpt-5.4'],
 ['GPT Responses','responses','gpt-5.4'],
 ['DeepSeek without cache hints','openai','deepseek-v4-pro'],
];
for(const [name,kind,model]of cases)test(name+': failed cache fallback does not disable caching on the next request',async()=>{
 const provider={id:'failed-cache-'+kind+'-'+model,kind,apiKey:'fake',baseUrl:'https://fixtures.invalid/v1'},bodies=[];let fail=true;
 const ai=new Ai({providers:{get:async()=>provider},fetcher:async(_url,init)=>{
  bodies.push(JSON.parse(init.body));
  if(fail)return new Response(JSON.stringify({error:{message:'thinking budget is invalid'}}),{status:400,headers:{'content-type':'application/json'}});
  const json=kind==='anthropic'?{content:[{type:'text',text:'ok'}]}:kind==='responses'?{output_text:'ok'}:{choices:[{message:{content:'ok'}}]};
  return new Response(JSON.stringify(json),{headers:{'content-type':'application/json'}});
 },emit(){}});
 const input={provider:provider.id,model,messages:[{role:'system',content:'stable system'},{role:'user',content:'fixture'}]};
 await assert.rejects(ai.complete(input),/thinking budget is invalid/);const original=bodies[0];
 fail=false;assert.equal((await ai.complete(input)).text,'ok');const restored=bodies.at(-1);
 assert.deepEqual(restored,original,'all original cache markers and request fields must be restored after a failed request');
});

for(const change of ['endpoint','protocol'])test('editing a provider '+change+' does not reuse the old cache rejection',async()=>{
 let provider={id:'cache-config-'+change,kind:'anthropic',apiKey:'fake',baseUrl:'https://old.fixtures.invalid/v1'},reject=true;const bodies=[];
 const ai=new Ai({providers:{get:async()=>provider},fetcher:async(_url,init)=>{
  bodies.push(JSON.parse(init.body));
  if(reject&&init.body.includes('cache_control'))return new Response(JSON.stringify({error:{message:'cache_control unsupported'}}),{status:400,headers:{'content-type':'application/json'}});
  return new Response(JSON.stringify({content:[{type:'text',text:'ok'}],choices:[{message:{content:'ok'}}]}),{headers:{'content-type':'application/json'}});
 },emit(){}});
 const input={provider:provider.id,model:'claude-opus-5-5',messages:[{role:'system',content:'stable system'},{role:'user',content:'fixture'}]};
 assert.equal((await ai.complete(input)).text,'ok');assert.ok(!JSON.stringify(bodies.at(-1)).includes('cache_control'));
 reject=false;provider=change==='endpoint'?{...provider,baseUrl:'https://new.fixtures.invalid/v1'}:{...provider,kind:'openai'};
 assert.equal((await ai.complete(input)).text,'ok');assert.ok(JSON.stringify(bodies.at(-1)).includes('cache_control'),'the new endpoint or protocol must start with cache markers enabled');
});
