const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Bilibili}=require('../../desktop/bilibili.cjs');
function setup({cookie=true,nav={code:0,data:{isLogin:true,uname:'test-user'}},fail=false}={}){
 const requests=[],filters=[];const session={cookies:{get:async filter=>{filters.push(filter);return cookie?[{name:'SESSDATA'}]:[];}},fetch:async(url,options)=>{requests.push({url,options});if(fail)throw new Error('offline');return new Response(JSON.stringify(options.credentials==='include'?nav:{code:-101,data:{isLogin:false}}),{headers:{'content-type':'application/json'}});}};
 return {client:new Bilibili({session:{fromPartition:()=>session}}),requests,filters};
}
test('Bilibili login checks send the saved session cookie and select the API cookie domain',async()=>{
 const {client,requests,filters}=setup();const result=await client.status();assert.equal(result.loggedIn,true);assert.equal(result.verified,true);assert.equal(requests[0].options.credentials,'include');assert.deepEqual(filters[0],{url:'https://api.bilibili.com/',name:'SESSDATA'});
});
test('missing or expired Bilibili login is distinguished from a verification failure',async()=>{
 const none=setup({cookie:false});assert.equal((await none.client.status()).loggedIn,false);assert.equal(none.requests.length,0);
 const expired=setup({nav:{code:-101,data:{isLogin:false}}});assert.deepEqual(await expired.client.status(),{loggedIn:false,verified:true,error:'B 站登录已失效，请重新登录。'});
 const offline=setup({fail:true});const pending=await offline.client.status();assert.equal(pending.loggedIn,true);assert.equal(pending.verified,false);assert.match(pending.error,/登录已保存/);
});
test('concurrent login refreshes share one request instead of overlapping polling',async()=>{
 const {client,requests}=setup();await Promise.all([client.status(),client.status(),client.status()]);assert.equal(requests.length,1);
});
test('Bilibili requests never accept an unrelated host',async()=>{
 const {client,requests}=setup();await assert.rejects(()=>client.request('https://example.com/'),/只允许访问/);assert.equal(requests.length,0);
});
