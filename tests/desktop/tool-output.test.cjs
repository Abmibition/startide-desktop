// 工具输出：首尾节选 + 超长全文落盘，之后几轮模型可以只读回看
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {previewOf,saveSpill,spillDirOf,cleanupSpills,PREVIEW_LIMIT}=require('../../desktop/tool-output.cjs');
const {Vault}=require('../../desktop/vault.cjs');
const {Workspaces}=require('../../desktop/workspace.cjs');
const {Ai}=require('../../desktop/ai.cjs');

test('the preview keeps both the head and the tail of a long output',()=>{
 const text='开头'+'x'.repeat(30000)+'结尾';
 const preview=previewOf(text);
 assert.ok(preview.startsWith('开头'));
 assert.ok(preview.endsWith('结尾'));
 assert.match(preview,/中间省略 \d+ 字/);
 assert.ok(preview.length<PREVIEW_LIMIT+100);
 assert.equal(previewOf('短输出'),'短输出');
});
test('only outputs longer than the preview are spilled, in full',async t=>{
 const directory=await fs.mkdtemp(path.resolve(__dirname,'../../../spill-test-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 assert.equal(await saveSpill(directory,'c1','workspace_run','短'),undefined);
 const text='头'+'y'.repeat(20000)+'尾';
 const file=await saveSpill(path.join(directory,'chat'),'call/1','workspace_run',text);
 assert.ok(file.startsWith(path.join(directory,'chat')));
 assert.equal(await fs.readFile(file,'utf8'),text);
});
test('点号目录不能成为会话的工具输出目录或只读根',()=>{
 for(const id of ['.','..','...','.'.repeat(80)+'x']) assert.equal(spillDirOf(id),'');
 assert.equal(path.basename(spillDirOf('chat.1-2')),'chat.1-2');
});
test('spills older than 14 days are cleaned up and empty chat folders removed',async t=>{
 const root=await fs.mkdtemp(path.resolve(__dirname,'../../../spill-clean-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const oldDir=path.join(root,'old'),newDir=path.join(root,'new');await fs.mkdir(oldDir);await fs.mkdir(newDir);
 await fs.writeFile(path.join(oldDir,'a.txt'),'旧');await fs.writeFile(path.join(newDir,'b.txt'),'新');
 const past=new Date(Date.now()-20*24*3600*1000);await fs.utimes(path.join(oldDir,'a.txt'),past,past);
 await cleanupSpills(Date.now(),root);
 await assert.rejects(fs.stat(oldDir));
 assert.equal(await fs.readFile(path.join(newDir,'b.txt'),'utf8'),'新');
});
test('a chat can read back its own spilled outputs in later turns, read-only',async t=>{
 const directory=await fs.mkdtemp(path.resolve(__dirname,'../../../spill-read-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const vault=await new Vault(path.join(directory,'vault'),value=>value,value=>value).initialize();
 const root=path.join(directory,'project');await fs.mkdir(root);
 const workspaces=new Workspaces(vault);const {workspace}=await workspaces.add(root);
 const chatId='spill-read-test-'+Date.now();const spillDir=spillDirOf(chatId);t.after(()=>fs.rm(spillDir,{recursive:true,force:true}));
 const file=await saveSpill(spillDir,'c1','workspace_run','完整输出'+'z'.repeat(20000));
 const ai=new Ai({providers:{get:async()=>({kind:'openai',id:'p',baseUrl:'https://fixture.example/v1',apiKey:'fake'})},mcp:{available:async()=>[]},emit(){},workspaces});
 const {context}=await ai.prepare({chatId,workspaceId:workspace.id,permissionMode:'workspace',provider:'p',body:{model:'m',messages:[{role:'user',content:'继续'}]}},AbortSignal.timeout(5000));
 assert.equal(context.spillDir,spillDir);
 assert.ok(context.readRoots.includes(await fs.realpath(spillDir)));
 const tools=workspaces.tools(context),read=tools.find(tool=>tool.name==='workspace_read'),write=tools.find(tool=>tool.name==='workspace_write');
 assert.equal(await workspaces.decision(read,{path:file},context),'allow');
 assert.match(await workspaces.call('workspace_read',{path:file},context),/^完整输出/);
 assert.equal(await workspaces.decision(write,{path:path.join(spillDir,'x.txt')},context),'deny');
 const other=await ai.prepare({chatId:'another-chat',workspaceId:workspace.id,permissionMode:'workspace',provider:'p',body:{model:'m',messages:[{role:'user',content:'继续'}]}},AbortSignal.timeout(5000));
 assert.equal(await workspaces.decision(read,{path:file},other.context),'deny','别的对话读不到');
});
