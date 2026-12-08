const {test}=require('node:test');
const assert=require('node:assert/strict');
const {ClaudeBridge}=require('../../desktop/claude-bridge.cjs');
const {nativeClaude}=require('../../desktop/claude-runtime.cjs');
const {engineEnvironment,initialContent,ClaudeEngine}=require('../../desktop/claude-engine.cjs');
const {Ai}=require('../../desktop/ai.cjs');
const path=require('node:path');
const fixture={id:'fixture',kind:'anthropic',baseUrl:'https://api.cubence.ai/v1',apiKey:'test-key'};

test('Claude child compaction follows StarTide settings without inheriting a disabled parent flag',()=>{
 const old=process.env.DISABLE_AUTO_COMPACT;process.env.DISABLE_AUTO_COMPACT='1';
 try{const on=engineEnvironment(fixture,'C:/engine',{contextPolicy:{automatic:true,threshold:90}});assert.equal(on.DISABLE_AUTO_COMPACT,'0');assert.equal(on.DISABLE_COMPACT,'0');assert.equal(on.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE,'90');assert.equal(process.env.DISABLE_AUTO_COMPACT,'1');assert.equal(engineEnvironment(fixture,'C:/engine',{contextPolicy:{automatic:false}}).DISABLE_AUTO_COMPACT,'1');}
 finally{if(old===undefined)delete process.env.DISABLE_AUTO_COMPACT;else process.env.DISABLE_AUTO_COMPACT=old;}
});
test('Claude native compaction emits running and completed statuses without inventing token counts',()=>{
 const events=[],engine=new ClaudeEngine({directory:process.cwd(),emit:(_name,value)=>events.push(value)}),state={job:{input:{id:'native-compact'}}};
 engine.event(state,{type:'system',subtype:'status',status:'compacting'});engine.event(state,{type:'system',subtype:'compact_boundary',compact_metadata:{trigger:'auto',pre_tokens:180000}});
 assert.equal(events[0].runStatus.phase,'compacting');assert.equal(events[1].compaction.beforeTokens,180000);assert.equal(events[1].compaction.afterTokens,undefined);
});
test('only native Claude on Cubence defaults to the actual engine; explicit standard API remains available',()=>{
 assert.equal(nativeClaude(fixture,'claude-opus-5-5'),true);
 for(const provider of [{...fixture,kind:'openai'},{...fixture,engine:'api'},{...fixture,baseUrl:'https://api.anthropic.com'},{...fixture,baseUrl:'https://cubence.ai.attacker.example'}])assert.equal(nativeClaude(provider,'claude-opus-5-5'),false);
 assert.equal(nativeClaude(fixture,'deepseek-flash'),false);
 assert.equal(nativeClaude({...fixture,engine:'claude-code',baseUrl:'https://other.example'},'claude-sonnet-4-6'),true);
});
test('native child authentication and config are isolated without changing the parent environment',()=>{
 const previous=process.env.ANTHROPIC_API_KEY;process.env.ANTHROPIC_API_KEY='inherited-key';
 try{const env=engineEnvironment(fixture,'C:/engine',{max_tokens:4096});assert.equal(env.ANTHROPIC_API_KEY,undefined);assert.equal(env.ANTHROPIC_AUTH_TOKEN,'test-key');assert.equal(env.ANTHROPIC_BASE_URL,'https://api.cubence.ai');assert.equal(env.CLAUDE_CONFIG_DIR,path.join('C:/engine','config'));assert.equal(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS,undefined);assert.equal(process.env.ANTHROPIC_API_KEY,'inherited-key');}
 finally{if(previous===undefined)delete process.env.ANTHROPIC_API_KEY;else process.env.ANTHROPIC_API_KEY=previous;}
});
test('cold restart labels saved history and tool results as background and keeps current image input',()=>{
 const content=initialContent([{role:'system',content:'internal system'},{role:'user',content:'before'},{role:'assistant',content:'done'},{role:'user',content:[{type:'text',text:'current'},{type:'image_url',image_url:{url:'data:image/png;base64,AAAA'}}]}],[{name:'workspace_write',result:'written'}]);
 const text=content.filter(part=>part.type==='text').map(part=>part.text).join('\n');assert.ok(!text.includes('internal system'));assert.match(text,/历史.*助手/);assert.match(text,/workspace_write/);assert.match(text,/当前用户请求/);assert.equal(content.at(-1).type,'image');assert.equal(content.at(-1).source.data,'AAAA');
});
test('local MCP bridge authenticates callers and rejects malformed messages without dispatching tools',async t=>{
 let calls=0;const tool={alias:'workspace_read',name:'workspace_read',serverName:'工作区',inputSchema:{type:'object'}};
 const bridge=await new ClaudeBridge({tools:()=>[tool],call:async(_tool,args)=>{calls++;return {content:[{type:'text',text:args.path}]};}}).start();t.after(()=>bridge.close());
 const headers={Authorization:'Bearer '+bridge.token,'Content-Type':'application/json'};
 const rpc=(method,params)=>fetch(bridge.url,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
 assert.equal((await fetch(bridge.url,{method:'POST',body:'{}'})).status,403);
 assert.equal((await fetch(bridge.url,{method:'POST',headers:{...headers,Origin:'https://example.com'},body:'{}'})).status,403);
 for(const body of ['null','[]','invalid'])assert.equal((await fetch(bridge.url,{method:'POST',headers,body})).status,400);
 assert.equal((await fetch(bridge.url,{headers})).status,405);
 assert.equal((await (await rpc('tools/list')).json()).result.tools[0].name,tool.alias);
 assert.equal((await (await rpc('tools/call',{name:'disabled',arguments:{}})).json()).result.isError,true);
 assert.equal((await (await rpc('tools/call',{name:tool.alias,arguments:null})).json()).result.isError,true);assert.equal(calls,0);
 assert.equal((await (await rpc('tools/call',{name:tool.alias,arguments:{path:'native.txt'}})).json()).result.content[0].text,'native.txt');assert.equal(calls,1);
});
test('native tools continue through StarTide authorization, cancellation and change tracking context',async()=>{
 const controller=new AbortController(),context={mode:'readonly',computerEnabled:false},events=[];let calls=0;
 const engine=new ClaudeEngine({directory:path.resolve('native-unit-fixture'),mcp:{call:async(tool,args,options)=>{calls++;assert.equal(options.context,context);assert.equal(options.signal,controller.signal);assert.equal(tool.name,'workspace_read');return {content:[{type:'text',text:args.path}]};}},emit:(_event,item)=>events.push(item)});
 const job={input:{id:'native'},context,signal:controller.signal,tools:[],toolUses:[],toolTail:Promise.resolve()};
 const tool={name:'workspace_read',alias:'workspace_read'};assert.equal((await engine.tool({job},tool,{path:'a'})).content[0].text,'a');
 controller.abort(new Error('stop'));await assert.rejects(engine.tool({job},tool,{path:'b'}),/stop/);assert.equal(calls,1);
});
test('cancellation while locating the official client prevents a late child from launching',async()=>{
 let resolveRuntime;const pending=new Promise(resolve=>{resolveRuntime=resolve}),controller=new AbortController();
 const engine=new ClaudeEngine({directory:path.resolve('native-unit-fixture'),runtime:{resolve:()=>pending}});
 const run=engine.run({input:{id:'cancel-start'},provider:fixture,source:{model:'claude-opus-5-5',messages:[{role:'user',content:'hello'}]},signal:controller.signal});
 controller.abort(new Error('cancel during startup'));resolveRuntime('does-not-exist.exe');await assert.rejects(run,/cancel during startup/);assert.equal(engine.sessions.size,0);assert.equal(engine.jobs.size,0);
});
test('native context occupancy uses the last request rather than summing tool-loop input',async()=>{
 const events=[],engine=new ClaudeEngine({directory:path.resolve('native-unit-fixture'),emit:(_event,item)=>events.push(item)}),job={input:{id:'context'},pending:new Map(),transcript:[],currentText:'done',textMessages:new Set(),started:Date.now(),toolTail:Promise.resolve(),usage:{inputTokens:0,outputTokens:0,cachedTokens:0,cacheWriteTokens:0},resolve:()=>{}},state={job};
 engine.event(state,{type:'stream_event',event:{type:'message_start',message:{id:'first',usage:{input_tokens:200,cache_read_input_tokens:800}}}});
 engine.event(state,{type:'stream_event',event:{type:'message_start',message:{id:'last',usage:{input_tokens:100,cache_read_input_tokens:1000,cache_creation_input_tokens:20}}}});
 await engine.result(state,{type:'result',subtype:'success',usage:{input_tokens:300,cache_read_input_tokens:1800,cache_creation_input_tokens:20,output_tokens:10}});
 assert.equal(events.find(item=>item.context).context.actual,1120);assert.equal(events.find(item=>item.usage).usage.inputTokens,2120);
});
test('initialization and upstream retry statuses stay distinct for prestarted and active clients',()=>{
 const events=[],engine=new ClaudeEngine({directory:path.resolve('native-unit-fixture'),emit:(_event,item)=>events.push(item)}),state={};engine.event(state,{type:'system',subtype:'init',session_id:'ready'});assert.equal(state.initialized,true);assert.equal(state.sessionId,'ready');assert.equal(events.length,0);
 state.job={input:{id:'active'}};engine.event(state,{type:'system',subtype:'init',session_id:'ready'});engine.event(state,{type:'system',subtype:'api_retry',attempt:2,error_status:503,retry_delay_ms:2000});assert.match(events[0].runStatus.message,/已就绪.*服务商/);assert.equal(events[1].runStatus.phase,'reconnecting');assert.match(events[1].runStatus.message,/503.*第 2 次.*2 秒/);
});
test('chat, title and compression native calls bypass ordinary API transport; other models keep their transport',async()=>{
 const events=[],calls=[];let finish;
 const done=new Promise(resolve=>{finish=resolve});const ai=new Ai({providers:{get:async()=>fixture},mcp:{available:async()=>[]},native:{run:async options=>{calls.push(options);return {text:'native result'}},has:()=>false},fetcher:async()=>{throw new Error('ordinary API must not be called')},emit(_event,item){events.push(item);if(item.done)finish();}});
 await ai.start({id:'native',chatId:'chat',provider:'fixture',body:{model:'claude-opus-5-5',messages:[{role:'user',content:'hello'}]}});await done;
 assert.equal(events.find(item=>item.done).id,'native');assert.equal(calls[0].input.chatId,'chat');
 assert.equal((await ai.complete({provider:'fixture',model:'claude-opus-5-5',messages:[{role:'user',content:'summary'}]})).text,'native result');assert.equal(calls[1].oneShot,true);assert.deepEqual(calls[1].tools,[]);
 await assert.rejects(ai.complete({provider:'fixture',model:'deepseek-flash',messages:[{role:'user',content:'hello'}]}),/ordinary API/);
});
test('Claude Code engine chats search with the engine WebSearch: StarTide web_search is withheld, web_fetch stays',async()=>{
 const webTools=[{alias:'web_search',name:'web_search',serverId:'__web__',inputSchema:{type:'object'}},{alias:'web_fetch',name:'web_fetch',serverId:'__web__',inputSchema:{type:'object'}}];
 const calls=[];let finish;const done=new Promise(resolve=>{finish=resolve});
 const ai=new Ai({providers:{get:async()=>fixture},mcp:{available:async()=>webTools.map(tool=>({...tool}))},native:{run:async options=>{calls.push(options);return {text:'ok'}},has:()=>false},fetcher:async()=>{throw new Error('ordinary API must not be called')},emit(_event,item){if(item.done)finish();}});
 await ai.start({id:'engine-web',chatId:'chat',provider:'fixture',webTools:true,body:{model:'claude-opus-5-5',messages:[{role:'user',content:'搜一下'}]}});await done;
 assert.deepEqual(calls[0].tools.map(tool=>tool.name),['web_fetch']);
 assert.match(JSON.stringify(calls[0].source.messages),/可以使用 WebSearch 联网搜索/);
 assert.deepEqual(calls[0].context.searchVia,{provider:'fixture',model:'claude-opus-5-5'});
});
