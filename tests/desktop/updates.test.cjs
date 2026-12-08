const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {DesktopUpdates,manifestPayload,UPDATE_PUBLIC_KEYS}=require('../../desktop/updates.cjs');
const testKeys=crypto.generateKeyPairSync('ed25519'),testPublic=testKeys.publicKey.export({type:'spki',format:'der'}).toString('base64');
const sign=(value,key=testKeys.privateKey)=>{const copy={...value};delete copy.signature;return {...copy,signature:crypto.sign(null,manifestPayload(copy),key).toString('base64')};};
async function fixture(t,{badHash=false,badPlatform=false,transform=value=>sign(value)}={}){
 const root=await fs.mkdtemp(path.resolve(__dirname,'../../../updates-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.writeFile(path.join(root,'desktop-update.json'),JSON.stringify({feed:'https://download.example.test/windows-latest.json'}));
 const installer=Buffer.concat([Buffer.from('MZ'),Buffer.alloc(4096,77)]),events=[],requests=[];
 const manifest=transform({platform:badPlatform?'android':'win32-x64',latestCode:43,latestName:'1.0.13',date:'2026-11-14',url:'https://download.example.test/StarTide-Setup.exe',size:installer.length,sha256:badHash?'0'.repeat(64):crypto.createHash('sha256').update(installer).digest('hex'),notes:['test']});
 const options={root,data:path.join(root,'data'),version:'1.0.12',code:42,publicKeys:[testPublic],fetcher:async url=>{requests.push(url);return url.includes('windows-latest')?new Response(JSON.stringify(manifest)):new Response(installer);},emit:(name,value)=>events.push({name,value})};
 return {service:new DesktopUpdates(options),root,installer,manifest,options,events,requests};
}
test('Windows update validates, downloads once, restores a verified installer and never uses Android manifest',async t=>{
 const {service,installer,options,requests}=await fixture(t);
 assert.equal((await service.check()).available,true);
 await Promise.all([service.download(),service.download()]);
 assert.equal(requests.filter(url=>url.endsWith('.exe')).length,1);
 assert.equal(requests.some(url=>/\/version\.json/.test(url)),false);
 assert.equal(service.snapshot().phase,'ready');
 assert.deepEqual(await fs.readFile(await service.installer()),installer);
 const restored=new DesktopUpdates(options);await restored.restore();assert.equal(restored.snapshot().phase,'ready');
 await fs.writeFile(restored.readyFile,'tampered');
 await assert.rejects(restored.installer(),/校验失败/);
});
test('failed installer checksum removes partial data and does not offer installation',async t=>{
 const {service}=await fixture(t,{badHash:true});await service.check();
 await assert.rejects(service.download(),/校验失败/);
 assert.equal(service.snapshot().phase,'error');await assert.rejects(service.installer(),/尚未准备好/);
 assert.equal((await fs.readdir(service.directory)).some(name=>name.endsWith('.part')),false);
});
test('Windows update rejects Android and wrong package size manifests',async t=>{
 const {service,manifest}=await fixture(t,{badPlatform:true});
 await assert.rejects(service.check(),/清单无效/);
 assert.throws(()=>service.validate(sign({...manifest,platform:'win32-x64',size:0})),/清单无效/);
 assert.throws(()=>service.validate(sign({...manifest,platform:'win32-x64',url:'https://download.example.test/file.apk'})),/清单无效/);
});

test('update manifests without a valid signature are refused before anything is downloaded',async t=>{
 for(const [label,transform] of [
  ['unsigned',value=>value],
  ['installer swapped after signing',value=>({...sign(value),sha256:'f'.repeat(64)})],
  ['download link swapped after signing',value=>({...sign(value),url:'https://evil.example/StarTide-Setup.exe'})],
  ['signed with another key',value=>sign(value,crypto.generateKeyPairSync('ed25519').privateKey)],
  ['garbage signature',value=>({...value,signature:'A'.repeat(86)+'=='})],
 ]){
  const {service,requests}=await fixture(t,{transform});
  await assert.rejects(service.check(),/签名无效/,label);
  assert.equal(requests.some(url=>url.endsWith('.exe')),false,label);
  await assert.rejects(service.download(),/请先检查更新/,label);
 }
});
test('a previously downloaded installer is not offered again if its saved manifest is unsigned',async t=>{
 const {service,options}=await fixture(t);await service.check();await service.download();
 const record=path.join(service.directory,'ready.json'),saved=JSON.parse(await fs.readFile(record,'utf8'));delete saved.info.signature;await fs.writeFile(record,JSON.stringify(saved));
 const restored=new DesktopUpdates(options);await restored.restore();assert.notEqual(restored.snapshot().phase,'ready');
});
test('the App ships with exactly the StarTide release public key',()=>{
 assert.deepEqual(UPDATE_PUBLIC_KEYS,['MCowBQYDK2VwAyEArgIxJpoamtkNOLD/kngWOxPKCmfDTfQcAfTY4d0MzUA=']);
 assert.equal(crypto.createPublicKey({key:Buffer.from(UPDATE_PUBLIC_KEYS[0],'base64'),format:'der',type:'spki'}).asymmetricKeyType,'ed25519');
});
// 增量补丁（1.0.40 起）
const {patchPayload}=require('../../desktop/updates.cjs');
async function patchFixture(t,{fromCodes=[41,42],tamper=false,code=42}={}){
 const patchFile=Buffer.concat([Buffer.from('MZ'),Buffer.alloc(512,80)]);
 const f=await fixture(t,{transform:value=>{
  const signed=sign(value);
  signed.patch={fromCodes,url:'https://download.example.test/StarTide-Patch.exe',size:patchFile.length,sha256:crypto.createHash('sha256').update(patchFile).digest('hex')};
  signed.patchSignature=crypto.sign(null,patchPayload(signed),testKeys.privateKey).toString('base64');
  if(tamper)signed.patch.url='https://evil.example.test/StarTide-Patch.exe';
  return signed;
 }});
 f.options.fetcher=async url=>{f.requests.push(url);return url.includes('windows-latest')?new Response(JSON.stringify(f.manifest)):url.includes('Patch')?new Response(patchFile):new Response(f.installer);};
 f.options.code=code;
 return {...f,service:new DesktopUpdates(f.options),patchFile};
}
test('a signed patch for this exact version is downloaded instead of the full installer',async t=>{
 const {service,patchFile,requests}=await patchFixture(t);
 const info=await service.check();
 assert.equal(info.delivery.kind,'patch');assert.equal(service.snapshot().total,patchFile.length);
 await service.download();
 assert.ok(requests.some(url=>url.endsWith('StarTide-Patch.exe')));assert.ok(!requests.some(url=>url.endsWith('StarTide-Setup.exe')));
 assert.deepEqual(await fs.readFile(await service.installer()),patchFile);
 assert.match(path.basename(await service.installer()),/^StarTide-Patch-43-/);
});
test('versions not covered by the patch, or a tampered patch entry, fall back to the full installer',async t=>{
 const other=await patchFixture(t,{fromCodes:[40,41]});
 assert.equal((await other.service.check()).delivery,undefined);
 const tampered=await patchFixture(t,{tamper:true});
 assert.equal((await tampered.service.check()).delivery,undefined,'补丁字段被改就不用补丁');
 await tampered.service.download();
 assert.ok(tampered.requests.some(url=>url.endsWith('StarTide-Setup.exe')));
});
test('after the patch installer reports a failure, that version is installed from the full package',async t=>{
 const {service,options,requests}=await patchFixture(t);
 await service.notePatchFailure(['StarTide.exe','--startide-patch-failed=43']);
 assert.equal((await service.check()).delivery,undefined);
 const restarted=new DesktopUpdates(options);await restarted.notePatchFailure([]);
 assert.equal((await restarted.check()).delivery,undefined,'重启后仍记得');
 await restarted.download();assert.ok(requests.some(url=>url.endsWith('StarTide-Setup.exe')));
 await service.notePatchFailure(['--startide-patch-failed=42']);
 const fresh=new DesktopUpdates({...options,code:43});await fresh.notePatchFailure([]);
 assert.equal(await fs.stat(path.join(fresh.directory,'patch-failed.json')).then(()=>true,()=>false),false,'升级完成后清掉记录');
});
