import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{ClaudeEngine}=require('../desktop/claude-engine.cjs');
const root=path.resolve('../native-engine-verification-'+Date.now()),project=path.join(root,'project');await fs.mkdir(project,{recursive:true});
const requests=[],events=[],rawEvents=[];let calls=0,engine,steered=false;
const tool={alias:'workspace_write',name:'workspace_write',serverId:'__workspace__',serverName:'工作区',description:'Write a requested fixture file',inputSchema:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']}};
const server=createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;let body;try{body=JSON.parse(raw)}catch{}
 if(req.url.includes('count_tokens')){res.setHeader('content-type','application/json');res.end('{"input_tokens":500}');return;}
 if(!req.url.includes('/messages')){res.setHeader('content-type','application/json');res.end('{}');return;}
 requests.push({url:req.url,agent:req.headers['user-agent'],body});res.setHeader('content-type','text/event-stream');
 const emit=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n'),n=requests.length;
 emit('message_start',{message:{id:'native_msg_'+n,type:'message',role:'assistant',model:body.model,content:[],stop_reason:null,usage:{input_tokens:500,output_tokens:0,cache_read_input_tokens:n>1?400:0,cache_creation_input_tokens:0}}});
 if(!calls){
  const name=body.tools?.find(t=>t.name.endsWith('workspace_write'))?.name;
  if(name){emit('content_block_start',{index:0,content_block:{type:'tool_use',id:'native_tool_1',name,input:{}}});emit('content_block_delta',{index:0,delta:{type:'input_json_delta',partial_json:JSON.stringify({path:'native.txt',content:'native write'})}});emit('content_block_stop',{index:0});emit('message_delta',{delta:{stop_reason:'tool_use'},usage:{output_tokens:10}});}
  else{emit('content_block_start',{index:0,content_block:{type:'text',text:''}});emit('content_block_delta',{index:0,delta:{type:'text_delta',text:'NO_MCP_TOOLS'}});emit('content_block_stop',{index:0});emit('message_delta',{delta:{stop_reason:'end_turn'},usage:{output_tokens:4}});}
 }else{emit('content_block_start',{index:0,content_block:{type:'text',text:''}});emit('content_block_delta',{index:0,delta:{type:'text_delta',text:'NATIVE_DONE_'+n}});emit('content_block_stop',{index:0});emit('message_delta',{delta:{stop_reason:'end_turn'},usage:{output_tokens:8}});}
 emit('message_stop',{});res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
engine=new ClaudeEngine({directory:path.join(root,'engine'),runtime:{resolve:async()=>process.env.STARTIDE_CLAUDE_EXE||'C:/Users/awen/.local/bin/claude.exe'},mcp:{call:async(t,args,options)=>{
 assert.equal(options.context.mode,'full');calls++;await fs.writeFile(path.join(project,args.path),args.content);
 if(!steered){steered=true;assert.equal(engine.steer({id:'native-run',steerId:'steer-1',message:{content:'补充要求 NATIVE_STEER'}}).accepted,true);}
 return {content:[{type:'text',text:'file written'}]};
}},emit(_event,item){events.push(item);}});
const originalEvent=engine.event.bind(engine);engine.event=(state,item)=>{rawEvents.push(item);originalEvent(state,item);};
const provider={id:'native-fixture',kind:'anthropic',engine:'claude-code',baseUrl:'http://127.0.0.1:'+server.address().port,apiKey:'fake-native-key'},source={model:'claude-opus-5-5',messages:[{role:'user',content:'请写文件'}],reasoning_effort:'low',max_tokens:1024};
try{
 const result=await engine.run({input:{id:'native-run',chatId:'fixture-chat'},provider,source,tools:[tool],context:{mode:'full',workspace:{id:'fixture',path:project}},signal:AbortSignal.timeout(25000)});
 assert.equal(calls,1);assert.equal(await fs.readFile(path.join(project,'native.txt'),'utf8'),'native write');assert.ok(events.some(e=>e.steered?.steerId==='steer-1'));assert.ok(requests.some(item=>JSON.stringify(item.body.messages).includes('NATIVE_STEER')));assert.match(result.text,/NATIVE_DONE/);assert.ok(requests.every(item=>item.agent.startsWith('claude-cli/')));
 await fs.writeFile(path.join(root,'verification.json'),JSON.stringify({root,calls,requestCount:requests.length,result,officialCli:true,toolBridge:true,steering:true,usage:events.filter(e=>e.usage).at(-1)?.usage},null,2));console.log('NATIVE_ENGINE_TOOL_STEER_PASS '+root);
}catch(error){
 console.log('NATIVE_FAIL '+root);console.log(JSON.stringify({requests:requests.map(r=>({tools:r.body.tools?.map(t=>t.name),hasSteer:JSON.stringify(r.body.messages).includes('NATIVE_STEER'),messageCount:r.body.messages.length})),events:rawEvents.map(item=>({type:item.type,replay:item.isReplay,uuid:item.uuid,event:item.event?.type,inputIds:item.user_message_uuids,inputId:item.user_message_uuid,result:item.result,content:item.type==='user'?item.message?.content:undefined,subtype:item.subtype}))},null,2));throw error;
}finally{await fs.writeFile(path.join(root,'events.json'),JSON.stringify({events,rawEvents},null,2));await engine.close();server.close();}
