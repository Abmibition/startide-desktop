const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Computer}=require('../../desktop/computer.cjs');
const {Ai}=require('../../desktop/ai.cjs');
test('computer access is opt-in, readonly blocks inputs and stale screenshot coordinates fail',async()=>{
 let bounds={x:-1200,y:0,width:1200,height:800};
 const computer=new Computer({displays:()=>[{id:7,bounds}],toPhysical:point=>({x:point.x*2,y:point.y*2}),capture:async()=>({image:'AA==',displayId:'7',bounds:{...bounds},width:600,height:400})});
 const context={computerEnabled:true,computerVision:true,mode:'readonly'};
 assert.equal(computer.tools(context).length,0);
 await assert.rejects(computer.call('computer_screenshot',{},{context}),/请先/);
 await computer.setEnabled(true);
 assert.ok(computer.tools(context).some(tool=>tool.name==='computer_screenshot'));
 assert.ok(!computer.tools({...context,computerVision:false}).some(tool=>tool.name==='computer_screenshot'));
 await assert.rejects(computer.call('computer_type',{text:'x'},{context}),/仅可查看/);
 const capture=await computer.call('computer_screenshot',{},{context});
 const meta=JSON.parse(capture.content[0].text),point={captureId:meta.captureId,x:300,y:200};
 assert.deepEqual(computer.position(point),{x:-1200,y:800});
 assert.throws(()=>computer.position({...point,x:600}),/超出/);
 bounds={...bounds,width:1000};assert.throws(()=>computer.position(point),/布局/);
 await computer.setEnabled(false);assert.equal(computer.tools(context).length,0);
});
for(const kind of ['openai','anthropic','responses'])test(kind+' receives actual tool screenshot bytes in the next model turn',async()=>{
 const image='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',bodies=[];
 let turn=0;const tool={name:'computer_screenshot',alias:'computer_screenshot',serverName:'此计算机',inputSchema:{type:'object'},description:'screen'};
 const first=kind==='openai'?{choices:[{message:{content:'',tool_calls:[{id:'screen1',type:'function',function:{name:tool.name,arguments:'{}'}}]}}]}:kind==='anthropic'?{content:[{type:'tool_use',id:'screen1',name:tool.name,input:{}}]}:{output:[{type:'function_call',call_id:'screen1',name:tool.name,arguments:'{}'}]};
 const second=kind==='openai'?{choices:[{message:{content:'看到了界面'}}]}:kind==='anthropic'?{content:[{type:'text',text:'看到了界面'}]}:{output_text:'看到了界面'};
 await new Promise((resolve,reject)=>{
  const ai=new Ai({providers:{get:async()=>({kind,baseUrl:'https://example.test/v1',apiKey:'fake'})},fetcher:async(_url,init)=>{bodies.push(JSON.parse(init.body));return new Response(JSON.stringify(turn++?second:first),{headers:{'content-type':'application/json'}});},mcp:{available:async()=>[tool],call:async()=>({content:[{type:'text',text:'captureId=screen-test'},{type:'image',mimeType:'image/png',data:image}]})},emit:(_event,value)=>{if(value.error)reject(new Error(value.error));if(value.done)resolve();}});
  ai.start({id:'screenshot',provider:'p',computerEnabled:true,computerVision:true,body:{model:'test',messages:[{role:'user',content:'查看界面'}]}}).catch(reject);
 });
 assert.equal(bodies.length,2);assert.ok(JSON.stringify(bodies[1]).includes(image));assert.ok(JSON.stringify(bodies[1]).includes('screen-test'));
});
