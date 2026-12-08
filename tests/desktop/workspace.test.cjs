const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {Vault}=require('../../desktop/vault.cjs');
const {Workspaces}=require('../../desktop/workspace.cjs');
const {Ai}=require('../../desktop/ai.cjs');
const {spawnSync}=require('node:child_process');

async function setup(t){
 const directory=await fs.mkdtemp(path.resolve(__dirname,'../../../workspace-test-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const vault=await new Vault(path.join(directory,'vault'),value=>value,value=>value).initialize();
 const root=path.join(directory,'project');await fs.mkdir(root);
 const service=new Workspaces(vault);
 const {workspace}=await service.add(root);
 return {service,root,directory,workspace};
}
test('workspaces persist, deduplicate and perform real text file operations',async t=>{
 const {service,root,workspace}=await setup(t);
 assert.equal((await service.add(root)).workspace.id,workspace.id);
 assert.equal((await service.list()).workspaces.length,1);
 const context=await service.context(workspace.id,'workspace');
 await service.call('workspace_write',{path:'notes/a.txt',content:'任务口令 WORKSPACE-982'},context);
 assert.equal(await service.call('workspace_read',{path:'notes/a.txt'},context),'任务口令 WORKSPACE-982');
 assert.match(await service.call('workspace_search',{query:'WORKSPACE-982'},context),/notes.*a.txt:1/);
 assert.match(await service.call('workspace_list',{},context),/目录 notes/);
 await assert.rejects(service.context('missing'),/工作区已移除/);
});
test('renaming and removing a workspace preserves its files, history and other workspace registrations',async t=>{
 const {service,root,workspace,directory}=await setup(t);
 const otherRoot=path.join(directory,'other');await fs.mkdir(otherRoot);const {workspace:other}=await service.add(otherRoot);
 const file=path.join(root,'keep.txt');await fs.writeFile(file,'KEEP-MY-FILES');
 await service.vault.saveChats({chats:[{id:'keep-chat',title:'历史会话',messages:[{id:'m',role:'user',content:'保留'}],workspaceId:workspace.id,updatedAt:1}],removed:[],order:['keep-chat']});
 const history=await service.vault.history();await service.rename({id:workspace.id,name:'项目新名字'});
 assert.equal((await service.context(workspace.id)).workspace.name,'项目新名字');assert.equal((await service.context(workspace.id)).workspace.path,root);
 await service.remove({id:workspace.id});assert.deepEqual((await service.list()).workspaces.map(item=>item.id),[other.id]);
 assert.equal(await fs.readFile(file,'utf8'),'KEEP-MY-FILES');assert.deepEqual(await service.vault.history(),history);await assert.rejects(service.context(workspace.id),/工作区已移除/);
});
test('workspace permissions block outside paths, junction escapes and readonly writes',async t=>{
 const {service,root,directory,workspace}=await setup(t);
 const context=await service.context(workspace.id,'workspace'),read=service.tools(context).find(tool=>tool.name==='workspace_read'),write=service.tools(context).find(tool=>tool.name==='workspace_write');
 assert.equal(await service.decision(write,{path:'file.txt'},context),'allow');
 assert.equal(await service.decision(write,{path:'../outside.txt'},context),'deny');
 await assert.rejects(service.call('workspace_write',{path:'../outside.txt',content:'no'},context),/之外/);
 const outside=path.join(directory,'outside');await fs.mkdir(outside);await fs.writeFile(path.join(outside,'secret.txt'),'OUTSIDE');
 await fs.symlink(outside,path.join(root,'junction'),'junction');
 await assert.rejects(service.call('workspace_read',{path:'junction/secret.txt'},context),/之外/);
 assert.equal(await service.decision(read,{path:'junction/secret.txt'},context),'deny');
 const readonly={...context,mode:'readonly'};
 assert.equal(await service.decision(write,{path:'file.txt'},readonly),'deny');
 await assert.rejects(service.call('workspace_write',{path:'file.txt',content:'no'},readonly),/仅允许查看/);
 assert.equal(await service.call('workspace_read',{path:'../outside/secret.txt'},{...context,mode:'full'}),'OUTSIDE');
 assert.equal(await service.decision(write,{path:'file.txt'},{...context,mode:'review'}),'review');
});
test('terminal requires approval and runs in the chosen folder',async t=>{
 const {service,workspace}=await setup(t);
 const context=await service.context(workspace.id,'workspace'),tool=service.tools(context).find(tool=>tool.name==='workspace_run');
 assert.equal(await service.decision(tool,{command:'pwd'},context),'ask');
 assert.equal(await service.decision(tool,{command:'pwd'},{...context,mode:'readonly'}),'deny');
 const output=await service.call('workspace_run',{command:'Write-Output "TERMINAL-352"; (Get-Location).Path',timeoutSeconds:8},{...context,mode:'full'});
 assert.match(output,/退出码 0/);assert.match(output,/TERMINAL-352/);assert.ok(output.includes(workspace.path));
});

for(const kind of ['abort','shutdown'])test('terminal stops a running command on '+kind,async t=>{
 const {service,root,workspace}=await setup(t),controller=new AbortController();
 const context={...await service.context(workspace.id,'full'),signal:controller.signal};
 const marker=path.join(root,'started.txt');
 const pending=service.call('workspace_run',{command:"[IO.File]::WriteAllText('"+marker.replaceAll("'","''")+"',[string]$PID); Start-Sleep -Seconds 30; [IO.File]::WriteAllText('finished.txt','unexpected')",timeoutSeconds:40},context);
 const rejected=assert.rejects(pending,error=>error.name==='AbortError');
 const deadline=Date.now()+8000;while(!await fs.access(marker).then(()=>true,()=>false)&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,50));
 const pid=Number(await fs.readFile(marker,'utf8'));
 if(kind==='abort')controller.abort();else await service.close();
 await rejected;
 assert.throws(()=>process.kill(pid,0));
 assert.equal(await fs.access(path.join(root,'finished.txt')).then(()=>true,()=>false),false);
});
test('choosing a workspace and changing tool modes preserves Windows ACL and attributes',async t=>{
 const {service,root,workspace}=await setup(t);
 const descriptor=()=>{const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command','[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-Acl -LiteralPath $env:STARTIDE_ACL_TEST).Sddl; [int](Get-Item -LiteralPath $env:STARTIDE_ACL_TEST -Force).Attributes'],{windowsHide:true,env:{...process.env,STARTIDE_ACL_TEST:root},encoding:'utf8'});assert.equal(result.status,0);return result.stdout.trim();};
 const before=descriptor();await service.add(root);
 for(const mode of ['readonly','workspace','review','full'])await service.context(workspace.id,mode);
 await service.call('workspace_write',{path:'normal-file.txt',content:'normal write'},await service.context(workspace.id,'workspace'));
 assert.equal(descriptor(),before);
 const context=await service.context(workspace.id,'full'),run=service.tools(context).find(tool=>tool.name==='workspace_run');
 for(const command of ['icacls . /reset','Set-Acl . $acl','attrib +s .','Unblock-File .\\x.txt','Get-Item . -Stream Zone.Identifier']){
  assert.equal(await service.decision(run,{command},context),'deny');
  await assert.rejects(service.call('workspace_run',{command},context),/不允许修改 Windows/);
 }
 assert.equal(descriptor(),before);
});
for(const kind of ['openai','anthropic','responses']){
 test(kind+' usage keeps the final SSE usage and correctly counts cache',async()=>{
  const provider={kind,baseUrl:'https://example.test/v1',apiKey:'test'},events=[];
  let wire;
  if(kind==='openai')wire=[{choices:[{delta:{content:'OK'},finish_reason:'stop'}]},{choices:[],usage:{prompt_tokens:100,completion_tokens:20,prompt_tokens_details:{cached_tokens:40}}},'[DONE]'];
  if(kind==='anthropic')wire=[{type:'message_start',message:{usage:{input_tokens:10,cache_creation_input_tokens:30,cache_read_input_tokens:60}}},{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'OK'}},{type:'message_delta',usage:{output_tokens:20}},{type:'message_stop'}];
  if(kind==='responses')wire=[{type:'response.output_text.delta',delta:'OK'},{type:'response.completed',response:{usage:{input_tokens:100,output_tokens:20,input_tokens_details:{cached_tokens:40}}}}];
  const source=wire.map(value=>'data: '+(typeof value==='string'?value:JSON.stringify(value))+'\n\n').join('');
  await new Promise((resolve,reject)=>{
   const ai=new Ai({providers:{get:async()=>provider},mcp:{available:async()=>[]},fetcher:async()=>new Response(source,{headers:{'content-type':'text/event-stream'}}),emit(_,event){events.push(event);if(event.error)reject(new Error(event.error));if(event.done)resolve();}});
   ai.start({id:'usage',provider:'p',body:{model:'test',messages:[{role:'user',content:'test'}]}}).catch(reject);
  });
  const usage=events.find(event=>event.usage).usage;
  assert.equal(usage.inputTokens,100);assert.equal(usage.outputTokens,20);assert.equal(usage.totalTokens,120);assert.equal(usage.cachedTokens,kind==='anthropic'?60:40);
 });
}
