const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {ClaudeRuntime,requiredFlags,compatible,compare,releaseSources,officialBase}=require('../../desktop/claude-runtime.cjs');
async function fixture(t,{busy=false,missingFlag=false,downloadFails=false,badChecksum=false,badSignature=false}={}){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'startide-engine-update-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));let isBusy=busy,closedIdle=0;const commands=[];
 const payload=Buffer.from('2.1.323'),checksum=crypto.createHash('sha256').update(payload).digest('hex'),urls=[];
 const runtime=new ClaudeRuntime({directory,fetcher:async(url)=>{urls.push(url);assert.ok(url.startsWith('https://downloads.claude.ai/claude-code-releases/'));if(url.endsWith('/latest'))return new Response('2.1.323');if(url.endsWith('/manifest.json'))return Response.json({version:'2.1.323',platforms:{'win32-x64':{binary:'claude.exe',size:payload.length,checksum:badChecksum?'0'.repeat(64):checksum}}});if(downloadFails)throw new Error('fixture download failed');return new Response(payload);},sources:[officialBase],busy:()=>isBusy,beforeActivate:async()=>{closedIdle++;}});
 const old={version:'2.1.322',folder:'2.1.322-00000000-0000-0000-0000-000000000000'},oldExe=runtime.executableFor(old);await fs.mkdir(path.dirname(oldExe),{recursive:true});await fs.writeFile(oldExe,old.version);await fs.writeFile(path.join(runtime.runtimeRoot,'active.json'),JSON.stringify(old));
 runtime.run=async(file,args)=>{commands.push({file,args});if(file==='powershell.exe'){if(badSignature)throw new Error('publisher signature invalid');return 'Anthropic signature valid';}if(args[0]==='--version')return (await fs.readFile(file,'utf8'))+' (Claude Code)';if(args[0]==='--help')return requiredFlags.slice(missingFlag?1:0).join('\n');throw new Error('not found');};
 return {runtime,old,oldExe,commands,urls,idleClosed:()=>closedIdle,setBusy:value=>{isBusy=value;}};
}
test('official version comparison supports future minor and major releases',()=>{assert.ok(compare('2.1.323','2.1.322')>0);assert.ok(compare('2.2.0','2.1.999')>0);assert.ok(compatible('3.0.0'));assert.equal(compatible('2.1.321'),false);assert.equal(compatible('latest'),false);});
test('an engine update downloads separately and waits for running tasks before activation',async t=>{
 const h=await fixture(t,{busy:true});const status=await h.runtime.install();assert.equal(status.version,'2.1.322');assert.equal(status.pendingVersion,'2.1.323');assert.deepEqual(await h.runtime.active(),h.old);assert.equal(h.idleClosed(),0);assert.equal(await fs.readFile(h.oldExe,'utf8'),'2.1.322');
 assert.ok(h.urls.includes('https://downloads.claude.ai/claude-code-releases/2.1.323/win32-x64/claude.exe'));assert.ok(!h.commands.some(command=>/node|npm/i.test(path.basename(command.file))));
 h.setBusy(false);assert.equal(await h.runtime.activatePending(),true);const current=await h.runtime.status();assert.equal(current.version,'2.1.323');assert.equal(current.pendingVersion,undefined);assert.equal(h.idleClosed(),1);assert.equal(await fs.readFile(h.oldExe,'utf8'),'2.1.322');
 const saved=JSON.parse(await fs.readFile(path.join(h.runtime.runtimeRoot,'active.json'),'utf8'));assert.deepEqual(saved.previous,h.old);assert.equal((await fs.readdir(path.join(h.runtime.runtimeRoot,'versions'))).length,2);
});
for(const kind of ['download','protocol'])test('failed '+kind+' verification leaves the existing engine usable',async t=>{
 const h=await fixture(t,{downloadFails:kind==='download',missingFlag:kind==='protocol'});await assert.rejects(h.runtime.install(),kind==='download'?/download failed/:/缺少/);assert.deepEqual(await h.runtime.active(),h.old);assert.equal((await h.runtime.status()).version,'2.1.322');assert.equal(await fs.readFile(h.oldExe,'utf8'),'2.1.322');assert.equal(h.idleClosed(),0);assert.deepEqual(await fs.readdir(path.join(h.runtime.runtimeRoot,'versions')),[h.old.folder]);
});
for(const kind of ['checksum','signature'])test('a failed '+kind+' check never executes the downloaded binary',async t=>{
 const h=await fixture(t,{badChecksum:kind==='checksum',badSignature:kind==='signature'});await assert.rejects(h.runtime.install(),kind==='checksum'?/SHA256/:/signature/);assert.deepEqual(await h.runtime.active(),h.old);assert.equal(h.commands.some(command=>command.file!==h.oldExe&&command.file.endsWith('claude.exe')&&command.args[0]==='--version'),false);assert.equal(await fs.readFile(h.oldExe,'utf8'),'2.1.322');
});
test('a pending verified engine survives application restart and is activated only when idle',async t=>{
 const h=await fixture(t,{busy:true});await h.runtime.install();const restarted=new ClaudeRuntime({directory:h.runtime.directory,busy:()=>true});restarted.run=h.runtime.run;assert.equal(await restarted.activatePending(),false);assert.equal((await restarted.status()).pendingVersion,'2.1.323');assert.deepEqual(await restarted.active(),h.old);restarted.busy=()=>false;assert.equal(await restarted.activatePending(),true);assert.equal((await restarted.status()).version,'2.1.323');
});
test('official version check failure preserves the working version and exposes a retryable error',async t=>{
 const h=await fixture(t);h.runtime.fetcher=async()=>new Response('offline',{status:503});await assert.rejects(h.runtime.check(),/503/);const status=await h.runtime.status();assert.equal(status.ready,true);assert.equal(status.version,'2.1.322');assert.match(status.error,/503/);
});
test('engine updates ask the StarTide mirrors first and fall back to the official source',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'startide-engine-mirror-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 assert.equal(releaseSources.at(-1),officialBase);assert.ok(releaseSources[0].startsWith('https://awenapi.com.cn/'));
 const payload=Buffer.from('2.1.324'),checksum=crypto.createHash('sha256').update(payload).digest('hex'),urls=[];
 const [hk,us]=releaseSources;
 const runtime=new ClaudeRuntime({directory,fetcher:async url=>{urls.push(url);
  if(url.startsWith(hk))throw new Error('hk offline');
  if(url.endsWith('/latest'))return new Response('2.1.324');
  if(url.endsWith('/manifest.json'))return Response.json({version:'2.1.324',platforms:{'win32-x64':{binary:'claude.exe',size:payload.length,checksum}}});
  if(url.startsWith(us))return new Response(Buffer.from('2.1.32X'));// 镜像上的文件损坏
  return new Response(payload);},busy:()=>true});
 runtime.run=async(file,args)=>{if(file==='powershell.exe')return 'Anthropic signature valid';if(args[0]==='--version')return (await fs.readFile(file,'utf8'))+' (Claude Code)';if(args[0]==='--help')return requiredFlags.join('\n');throw new Error('not found');};
 const checked=await runtime.check();assert.equal(checked.latestVersion,'2.1.324');assert.equal(runtime.source,us);assert.deepEqual(urls.slice(0,2),[hk+'/latest',us+'/latest']);
 const status=await runtime.install();assert.equal(status.pendingVersion,'2.1.324');
 assert.ok(urls.includes(us+'/2.1.324/win32-x64/claude.exe'));assert.ok(urls.includes(officialBase+'/2.1.324/win32-x64/claude.exe'));
});
test('engine update check reports every source when all are unreachable',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'startide-engine-mirror-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const runtime=new ClaudeRuntime({directory,fetcher:async()=>new Response('no',{status:503})});
 await assert.rejects(runtime.check(),/StarTide 镜像：版本检查失败（503）.*官方：版本检查失败（503）/);
});
