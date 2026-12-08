const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {checkedFetch,limitedBody}=require('./network.cjs');
const MAX_SIZE=1500*1024*1024;
// 更新清单签名（Ed25519）：私钥只保存在发布者电脑（~/startide-signing/update-ed25519-private.pem），服务器上没有。
// 清单被篡改或缺少签名时拒绝更新，下载服务器被入侵也无法推送假安装包。换钥时在此追加新公钥，旧公钥保留一个版本周期。
const UPDATE_PUBLIC_KEYS=['MCowBQYDK2VwAyEArgIxJpoamtkNOLD/kngWOxPKCmfDTfQcAfTY4d0MzUA='];
const SIGNED_FIELDS=['platform','latestCode','latestName','date','size','sha256','url','notes'];
// 签名覆盖的内容：固定字段顺序的 JSON，前缀区分用途，防止把其他场合的签名挪来用
function manifestPayload(info){return Buffer.from('startide-windows-update/v1\n'+JSON.stringify(SIGNED_FIELDS.map(key=>key==='sha256'&&typeof info[key]==='string'?info[key].toLowerCase():info[key]??null)),'utf8');}
// 增量补丁（1.0.40 起）：单独签名，旧版 App 不认识这些字段、照常走完整安装包。
// fromCodes 列出补丁能升级的旧版本；本机版本不在其中、或此前打补丁失败过，就下载完整安装包
const PATCH_FIELDS=['platform','latestCode','latestName','fromCodes','size','sha256','url'];
function patchPayload(info){const patch=info.patch||{};return Buffer.from('startide-windows-patch/v1\n'+JSON.stringify(PATCH_FIELDS.map(key=>key==='platform'||key==='latestCode'||key==='latestName'?info[key]??null:key==='sha256'&&typeof patch[key]==='string'?patch[key].toLowerCase():patch[key]??null)),'utf8');}
function patchSignatureValid(info,keys=UPDATE_PUBLIC_KEYS){
 if(!info.patch||typeof info.patchSignature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(info.patchSignature))return false;
 const payload=patchPayload(info),signature=Buffer.from(info.patchSignature,'base64');
 return keys.some(key=>{try{return crypto.verify(null,payload,crypto.createPublicKey({key:Buffer.from(key,'base64'),format:'der',type:'spki'}),signature);}catch{return false;}});
}
function signatureValid(info,keys=UPDATE_PUBLIC_KEYS){
 if(typeof info.signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(info.signature))return false;
 const payload=manifestPayload(info),signature=Buffer.from(info.signature,'base64');
 return keys.some(key=>{try{return crypto.verify(null,payload,crypto.createPublicKey({key:Buffer.from(key,'base64'),format:'der',type:'spki'}),signature);}catch{return false;}});
}
const httpsUrl=value=>{const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password||url.hash)throw new Error('更新地址需要有效的 HTTPS 链接。');return url;};
class DesktopUpdates{
 constructor({root,data,version,code,fetcher,emit,publicKeys=UPDATE_PUBLIC_KEYS}){Object.assign(this,{root,data,version,code,fetcher,emit,publicKeys});this.directory=path.join(data,'updates');this.state={phase:'idle',received:0,total:0,info:null};}
 snapshot(){return this.state;}
 publish(change){this.state={...this.state,...change};this.emit('desktopUpdate',this.state);}
 validate(info){
  if(!info||typeof info!=='object'||!signatureValid(info,this.publicKeys))throw new Error('Windows 更新清单签名无效，已拒绝此次更新。');
  if(info.platform!=='win32-x64'||!Number.isSafeInteger(info.latestCode)||info.latestCode<1||typeof info.latestName!=='string'||!info.latestName.trim()||!/^[a-f0-9]{64}$/i.test(info.sha256)||!Number.isSafeInteger(info.size)||info.size<2||info.size>MAX_SIZE||!httpsUrl(info.url).pathname.toLowerCase().endsWith('.exe'))throw new Error('Windows 更新清单无效。');
  const result={...info,sha256:info.sha256.toLowerCase(),currentName:this.version,currentCode:this.code,available:info.latestCode>this.code,notes:Array.isArray(info.notes)?info.notes.map(String):[]};
  delete result.delivery;
  const patch=this.patchFor(info);if(patch)result.delivery={kind:'patch',...patch};
  return result;
 }
 // 能用补丁就用补丁：签名有效、本机版本在 fromCodes 里、这个版本没打失败过
 patchFor(info){
  const patch=info.patch;
  if(!patch||typeof patch!=='object'||!patchSignatureValid(info,this.publicKeys))return null;
  if(!Array.isArray(patch.fromCodes)||!patch.fromCodes.includes(this.code)||this.patchFailed===info.latestCode)return null;
  if(!/^[a-f0-9]{64}$/i.test(patch.sha256)||!Number.isSafeInteger(patch.size)||patch.size<2||patch.size>=info.size)return null;
  try{if(!httpsUrl(patch.url).pathname.toLowerCase().endsWith('.exe'))return null;}catch{return null;}
  return {url:patch.url,size:patch.size,sha256:patch.sha256.toLowerCase()};
 }
 // 下载对象：补丁或完整安装包
 delivery(info){return info.delivery?.kind==='patch'?info.delivery:{kind:'full',url:info.url,size:info.size,sha256:info.sha256};}
 /** 补丁安装失败时会带 --startide-patch-failed=<版本代码> 重新打开旧版：记下来，之后这个版本改用完整安装包 */
 async notePatchFailure(argv=[]){
  const flag=argv.find(value=>typeof value==='string'&&value.startsWith('--startide-patch-failed='));
  const file=path.join(this.directory,'patch-failed.json');
  if(flag){const code=Number(flag.split('=')[1]);if(Number.isSafeInteger(code)&&code>this.code){this.patchFailed=code;await fs.mkdir(this.directory,{recursive:true});await fs.writeFile(file,JSON.stringify({code}));await fs.rm(path.join(this.directory,'ready.json'),{force:true});}return;}
  try{const record=JSON.parse(await fs.readFile(file,'utf8'));if(Number.isSafeInteger(record.code)&&record.code>this.code)this.patchFailed=record.code;else await fs.rm(file,{force:true});}catch{}
 }
 async digest(file){const handle=await fs.open(file,'r'),hash=crypto.createHash('sha256');try{for await(const bytes of handle.readableWebStream())hash.update(Buffer.from(bytes));return hash.digest('hex');}finally{await handle.close().catch(()=>{});}}
 async verified(file,info){const item=this.delivery(info);try{const stat=await fs.stat(file);return stat.isFile()&&stat.size===item.size&&await this.digest(file)===item.sha256;}catch{return false;}}
 target(info){const item=this.delivery(info);return path.join(this.directory,(item.kind==='patch'?'StarTide-Patch-':'StarTide-Setup-')+info.latestCode+'-'+item.sha256.slice(0,12)+'.exe');}
 async restore(){
  try{const record=JSON.parse(await fs.readFile(path.join(this.directory,'ready.json'),'utf8')),info=this.validate(record.info),file=this.target(info);if(info.available&&await this.verified(file,info)){const size=this.delivery(info).size;this.readyFile=file;this.publish({phase:'ready',info,total:size,received:size,error:''});}}catch{}
  return this.snapshot();
 }
 async check(){
  if(this.checking)return this.checking;
  this.checking=this.performCheck().finally(()=>{this.checking=null;});return this.checking;
 }
 async performCheck(){
  const config=JSON.parse(await fs.readFile(path.join(this.root,'desktop-update.json'),'utf8'));
  if(!config.feed)throw new Error('Windows 更新源尚未配置。');
  const url=httpsUrl(config.feed);url.searchParams.set('_',String(Date.now()));
  const response=await checkedFetch(this.fetcher,url.href,{headers:{'Accept':'application/json','Cache-Control':'no-cache'},signal:AbortSignal.timeout(30000)});
  const info=this.validate(JSON.parse((await limitedBody(response,1024*1024)).toString('utf8')));
  this.info=info;
  if(!info.available){if(!this.downloading)this.publish({phase:'idle',info,error:''});return info;}
  if(this.state.info?.sha256!==info.sha256||this.state.info?.delivery?.sha256!==info.delivery?.sha256||!['ready','downloading','installing'].includes(this.state.phase))this.publish({phase:'available',info,total:this.delivery(info).size,received:0,error:''});
  return info;
 }
 async download(){
  if(this.downloading)return this.downloading;
  const info=this.info||this.state.info;if(!info?.available)throw new Error('请先检查更新。');
  this.downloading=this.performDownload(info).finally(()=>{this.downloading=null;});return this.downloading;
 }
 async performDownload(info){
  await fs.mkdir(this.directory,{recursive:true});const target=this.target(info),item=this.delivery(info);
  if(await this.verified(target,info)){this.readyFile=target;this.publish({phase:'ready',info,total:item.size,received:item.size,error:''});return {state:'saved'};}
  const controller=new AbortController();this.controller=controller;this.publish({phase:'downloading',info,total:item.size,received:0,error:''});
  try{
   const response=await checkedFetch(this.fetcher,item.url,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30*60000)])});
   const handle=await fs.open(target+'.part','w'),hash=crypto.createHash('sha256');let received=0,header=Buffer.alloc(0);
   try{for await(const value of response.body){const bytes=Buffer.from(value);received+=bytes.length;if(received>item.size||received>MAX_SIZE)throw new Error('更新安装包大小与清单不一致。');if(header.length<2)header=Buffer.concat([header,bytes]).subarray(0,2);hash.update(bytes);await handle.write(bytes);this.emit('update',{received,total:item.size});this.publish({phase:'downloading',received,total:item.size});}}finally{await handle.close();}
   if(received!==item.size||hash.digest('hex')!==item.sha256||header.toString()!=='MZ')throw new Error('更新安装包校验失败，请重新下载。');
   await fs.rename(target+'.part',target);this.readyFile=target;await fs.writeFile(path.join(this.directory,'ready.json'),JSON.stringify({info}));
   this.publish({phase:'ready',info,total:item.size,received:item.size,error:''});return {state:'saved'};
  }catch(error){await fs.rm(target+'.part',{force:true});const message=controller.signal.aborted?'已取消下载':error.message;this.publish({phase:'error',info,error:message});throw new Error(message);}
 }
 cancel(){this.controller?.abort();}
 async installer(){const info=this.state.info;if(!this.readyFile||!info||!await this.verified(this.readyFile,info))throw new Error('更新安装包尚未准备好或校验失败，请重新下载。');return this.readyFile;}
}
module.exports={DesktopUpdates,manifestPayload,signatureValid,patchPayload,patchSignatureValid,UPDATE_PUBLIC_KEYS};
