const {test}=require('node:test');
const assert=require('node:assert/strict');
const {WebTools,privateAddress,assertPublic,LinkTrust,webDecision}=require('../../desktop/web.cjs');
const {Ai}=require('../../desktop/ai.cjs');
const publicDns=async()=>[{address:'93.184.216.34'}];
test('private and loopback addresses are recognised',()=>{
 for(const a of ['127.0.0.1','10.1.2.3','192.168.1.9','172.20.0.1','169.254.1.1','100.64.0.1','::1','fd00::1','fe80::1','::ffff:127.0.0.1','0.0.0.0'])assert.ok(privateAddress(a),a);
 for(const a of ['93.184.216.34','8.8.8.8','172.32.0.1','2606:4700::1111'])assert.ok(!privateAddress(a),a);
});
test('IPv6 forms that embed a private IPv4 address and other special ranges are blocked',async()=>{
 for(const a of ['::ffff:7f00:1','::127.0.0.1','64:ff9b::7f00:1','64:ff9b::c0a8:101','2002:7f00:1::','2001:0:4136:e378:8000:63bf:80ff:fffe','ff02::1','198.18.0.5','192.0.2.1','not-an-ip'])assert.ok(privateAddress(a),a);
 for(const a of ['64:ff9b::808:808','2002:808:808::','240e:3b7::1'])assert.ok(!privateAddress(a),a);
 for(const u of ['http://[::ffff:127.0.0.1]:8080/','http://2130706433/','http://0x7f.1/','http://router/','http://nas.lan/','http://[64:ff9b::7f00:1]/'])await assert.rejects(assertPublic(new URL(u),publicDns),/本机或局域网/,u);
});
test('fake-ip DNS answers are re-checked through DoH and blocked when the real address is private or unknown',async()=>{
 const fake=async()=>[{address:'198.18.0.7'}];
 await assert.rejects(assertPublic(new URL('https://evil.example/'),fake,{resolveReal:async()=>[{address:'127.0.0.1'}]}),/本机或局域网/);
 await assert.rejects(assertPublic(new URL('https://evil.example/'),fake,{resolveReal:async()=>{throw new Error('offline');}}),/fake-ip/);
 await assert.rejects(assertPublic(new URL('https://evil.example/'),fake),/fake-ip/);
 await assertPublic(new URL('https://ok.example/'),fake,{resolveReal:async()=>[{address:'93.184.216.34'}]});
});
test('web_fetch asks unless the link already appeared or permission is full',()=>{
 const links=new LinkTrust();links.add('看 https://news.example/a?id=1 和 bilibili.com/video/BV1x；[1] https://x.example/p');
 assert.equal(webDecision('web_search',{query:'q'},{mode:'readonly',links}),'allow');
 assert.equal(webDecision('web_fetch',{url:'https://news.example/a?id=1'},{mode:'readonly',links}),'allow');
 assert.equal(webDecision('web_fetch',{url:'https://bilibili.com/video/BV1x'},{mode:'workspace',links}),'allow');
 assert.equal(webDecision('web_fetch',{url:'https://x.example/p/'},{mode:'ask',links}),'allow');
 assert.equal(webDecision('web_fetch',{url:'https://news.example/a?id=1&leak=secret'},{mode:'workspace',links}),'ask');
 assert.equal(webDecision('web_fetch',{url:'https://evil.example/?d=secret'},{mode:'readonly',links}),'ask');
 assert.equal(webDecision('web_fetch',{url:'https://evil.example/?d=secret'},{mode:'review',links}),'review');
 assert.equal(webDecision('web_fetch',{url:'https://evil.example/?d=secret'},{mode:'full'}),'allow');
 const limited=new LinkTrust();limited.add('https://a.example/');let allowed=0;for(let i=0;i<30;i++)if(limited.allows('https://a.example/'))allowed++;assert.equal(allowed,15);
});
test('web_fetch refuses local targets, including through redirects and DNS',async()=>{
 await assert.rejects(assertPublic(new URL('http://localhost:3000/'),publicDns),/本机或局域网/);
 await assert.rejects(assertPublic(new URL('http://127.0.0.1/'),publicDns),/本机或局域网/);
 await assert.rejects(assertPublic(new URL('file:///C:/secret.txt'),publicDns),/http 或 https/);
 await assert.rejects(assertPublic(new URL('https://intranet.example/'),async()=>[{address:'10.0.0.5'}]),/本机或局域网/);
 const web=new WebTools({search:{},lookup:async host=>host==='evil.example'?[{address:'93.184.216.34'}]:[{address:'192.168.0.1'}],fetcher:async()=>new Response(null,{status:302,headers:{location:'http://router.lan/admin'}})});
 await assert.rejects(web.call('web_fetch',{url:'https://evil.example/'}),/本机或局域网/);
});
test('web_fetch follows public redirects, extracts article text and pages long content',async()=>{
 const long='正文'.repeat(15000);let calls=0;
 const web=new WebTools({search:{},lookup:publicDns,fetcher:async url=>{calls++;if(url==='https://a.example/')return new Response(null,{status:301,headers:{location:'/post'}});return new Response(`<html><head><title>文章标题</title><script>bad()</script></head><body><nav>菜单</nav><article><h1>标题</h1><p>${long}</p></article></body></html>`,{headers:{'content-type':'text/html; charset=utf-8'}});}});
 const first=(await web.call('web_fetch',{url:'https://a.example/'})).content[0].text;
 assert.equal(calls,2);assert.match(first,/标题：文章标题/);assert.match(first,/链接：https:\/\/a\.example\/post/);assert.ok(!first.includes('菜单')&&!first.includes('bad()'));assert.match(first,/offset=20000/);
 const second=(await web.call('web_fetch',{url:'https://a.example/post',offset:20000})).content[0].text;assert.ok(!second.includes('offset='));
 const binary=new WebTools({search:{},lookup:publicDns,fetcher:async()=>new Response('x',{headers:{'content-type':'application/zip'}})});await assert.rejects(binary.call('web_fetch',{url:'https://a.example/f.zip'}),/不是网页文字/);
});
test('web_search formats numbered sources and tools appear only when enabled',async()=>{
 const web=new WebTools({search:{run:async({query})=>({hits:[{title:'结果一',url:'https://x.example/1',snippet:'摘要 '+query}]})},lookup:publicDns,fetcher:async()=>{throw new Error('unused');}});
 assert.deepEqual(web.tools({}),[]);assert.deepEqual(web.tools({webTools:true}).map(t=>t.name),['web_search','web_fetch']);
 const text=(await web.call('web_search',{query:'StarTide'})).content[0].text;assert.match(text,/\[1\] 结果一\nhttps:\/\/x\.example\/1\n摘要 StarTide/);assert.match(text,/标出来源/);
});
test('the model decides to search, and models without tool support fall back without tools',async()=>{
 const web=new WebTools({search:{run:async()=>({hits:[{title:'今日新闻',url:'https://news.example/a',snippet:'最新消息'}]})},lookup:publicDns,fetcher:async()=>{throw new Error('unused');}});
 const {McpManager}=require('../../desktop/mcp.cjs');const events=[];
 const mcp=new McpManager({vault:{read:async(_k,f)=>f},directory:'.',runtime:{},fetcher:async()=>{},emit:(_e,v)=>events.push(v),web});
 const run=(fetcher,id,model)=>new Promise((resolve,reject)=>{const bodies=[];const ai=new Ai({providers:{get:async()=>({kind:'openai',baseUrl:'https://test.example/v1',apiKey:'k'})},mcp,fetcher:async(_u,init)=>{const b=JSON.parse(init.body);bodies.push(b);return fetcher(b,bodies.length);},emit(_e,v){events.push(v);if(v.error)reject(new Error(v.error));if(v.done)resolve(bodies);}});void ai.start({id,provider:'p',webTools:true,body:{model,messages:[{role:'user',content:'今天有什么新闻'}]}});});
 const sse=t=>new Response('data: '+JSON.stringify({choices:[{delta:{content:t},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 const bodies=await run((b,n)=>n===1?new Response(JSON.stringify({choices:[{message:{content:'',tool_calls:[{id:'s',type:'function',function:{name:'web_search',arguments:'{"query":"今日新闻"}'}}]}}]}),{headers:{'content-type':'application/json'}}):sse('根据 [1]，最新消息。'),'auto','m1');
 assert.ok(bodies[0].tools.some(t=>t.function.name==='web_search'));assert.match(bodies[0].messages[0].content,/web_search/);
 assert.match(bodies[1].messages.find(m=>m.role==='tool').content,/今日新闻/);assert.ok(events.some(e=>e.tool?.name==='web_search'&&e.tool.status==='done'),'无需确认即执行');
 const fallback=await run((b,n)=>n===1?new Response(JSON.stringify({error:{message:'This model does not support tools'}}),{status:400,headers:{'content-type':'application/json'}}):sse('不联网的回答'),'fallback','old-model');
 assert.equal(fallback.length,2);assert.ok(fallback[0].tools?.length);assert.ok(!fallback[1].tools);assert.ok(!fallback[1].messages.some(m=>m.role==='system'&&/web_search/.test(m.content)));
 const again=await run(()=>sse('第二次'),'again','old-model');assert.ok(!again[0].tools,'同一模型不再附带工具');
});
