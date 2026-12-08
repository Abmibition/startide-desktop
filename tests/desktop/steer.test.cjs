const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {Ai}=require('../../desktop/ai.cjs');
const {Workspaces}=require('../../desktop/workspace.cjs');
const sse=text=>new Response('data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
const toolCall=id=>new Response(JSON.stringify({choices:[{message:{content:'先执行一步。',tool_calls:[{id,type:'function',function:{name:'step',arguments:'{}'}}]}}]}),{headers:{'content-type':'application/json'}});
function harness(responses,onTool){
 const bodies=[],events=[];let resolve,reject;const done=new Promise((yes,no)=>{resolve=yes;reject=no;});
 const ai=new Ai({providers:{get:async()=>({kind:'openai',baseUrl:'https://test.example/v1',apiKey:'fake'})},mcp:{available:async()=>[{alias:'step',name:'step',serverName:'fixture',inputSchema:{type:'object'}}],call:async()=>{await onTool?.(ai);return {content:[{type:'text',text:'step ok'}]};}},
  fetcher:async(_url,init)=>{bodies.push(JSON.parse(init.body));return responses[bodies.length-1](ai);},
  emit(_event,value){events.push(value);if(value.error)reject(new Error(value.error));if(value.done)resolve();}});
 return {ai,bodies,events,done};
}
test('a message sent while a tool runs is inserted before the next model request',async()=>{
 const h=harness([()=>toolCall('a'),()=>sse('已按新要求调整')],ai=>{assert.deepEqual(ai.steer({id:'run',steerId:'s1',message:{role:'user',content:'改用 TypeScript'}}),{accepted:true});});
 await h.ai.start({id:'run',provider:'p',body:{model:'m',messages:[{role:'user',content:'写个脚本'}]}});await h.done;
 assert.equal(h.bodies.length,2);
 const last=h.bodies[1].messages;const tool=last.findIndex(m=>m.role==='tool'),steer=last.findIndex(m=>m.role==='user'&&String(m.content).includes('改用 TypeScript'));
 assert.ok(tool>=0&&steer>tool,'补充指示位于工具结果之后');assert.match(last[steer].content,/任务进行中补充/);
 const steered=h.events.findIndex(e=>e.steered?.steerId==='s1'),answer=h.events.findIndex(e=>e.line?.includes('已按新要求调整'));
 assert.ok(steered>=0&&steered<answer,'先通知界面已插入，再输出新回答');
});
test('a message arriving during the final answer continues the same run',async()=>{
 let ai;const h=harness([a=>{ai=a;ai.steer({id:'final',steerId:'s2',message:{role:'user',content:'再补一句结论'}});return sse('第一版回答');},()=>sse('补充后的回答')]);
 await h.ai.start({id:'final',provider:'p',body:{model:'m',messages:[{role:'user',content:'解释一下'}]}});await h.done;
 assert.equal(h.bodies.length,2);const msgs=h.bodies[1].messages;
 assert.equal(msgs.at(-2).role,'assistant');assert.equal(msgs.at(-2).content,'第一版回答');assert.match(String(msgs.at(-1).content),/再补一句结论/);
 assert.ok(h.events.some(e=>e.steered?.steerId==='s2'));assert.equal(h.events.filter(e=>e.done).length,1);
});
test('steering is rejected once the run is finished or unknown',async()=>{
 const h=harness([()=>sse('完成')]);
 assert.deepEqual(h.ai.steer({id:'none',steerId:'x',message:{content:'hi'}}),{accepted:false});
 await h.ai.start({id:'short',provider:'p',body:{model:'m',messages:[{role:'user',content:'hi'}]}});await h.done;
 assert.deepEqual(h.ai.steer({id:'short',steerId:'late',message:{content:'迟到的补充'}}),{accepted:false});
 assert.throws(()=>{h.ai.steer.call({steering:new Map([['run',[]]])},{id:'run',steerId:'',message:{content:'x'}});},/补充指示无效/);
});
test('image steering keeps the image and prefixes the text part',async()=>{
 const h=harness([()=>toolCall('b'),()=>sse('看到了')],ai=>{ai.steer({id:'img',steerId:'s3',message:{role:'user',content:[{type:'text',text:'看这张图'},{type:'image_url',image_url:{url:'data:image/png;base64,AAAA'}}]}});});
 await h.ai.start({id:'img',provider:'p',body:{model:'m',messages:[{role:'user',content:'开始'}]}});await h.done;
 const steer=h.bodies[1].messages.at(-1);assert.equal(steer.role,'user');assert.match(steer.content[0].text,/任务进行中补充[\s\S]*看这张图/);assert.equal(steer.content[1].type,'image_url');
});
test('workspace preview reads files inside the workspace only',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'startide-preview-'));const outside=await fs.mkdtemp(path.join(os.tmpdir(),'startide-outside-'));
 try{
  await fs.mkdir(path.join(root,'src'));await fs.writeFile(path.join(root,'src','a.ts'),'export const a=1;\n');await fs.writeFile(path.join(outside,'secret.txt'),'no');
  const store=new Map([['workspaces',[{id:'w1',name:'demo',path:root}]]]);const ws=new Workspaces({read:async(key,fallback)=>store.has(key)?store.get(key):fallback,write:async(key,value)=>{store.set(key,value);}});
  const file=await ws.preview({id:'w1',path:'src/a.ts'});assert.equal(file.name,'a.ts');assert.equal(Buffer.from(file.data).toString(),'export const a=1;\n');assert.equal(file.path,path.join('src','a.ts'));
  await assert.rejects(ws.preview({id:'w1',path:path.join(outside,'secret.txt')}),/工作区之外/);
  await assert.rejects(ws.preview({id:'w1',path:'../'+path.basename(outside)+'/secret.txt'}),/工作区之外/);
  await assert.rejects(ws.preview({id:'w1',path:'src'}),/只能预览文件/);
 }finally{await fs.rm(root,{recursive:true,force:true});await fs.rm(outside,{recursive:true,force:true});}
});
