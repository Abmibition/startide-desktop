const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {atomicWrite}=require('./vault.cjs');
const {limitedBody}=require('./network.cjs');
const officialBase='https://downloads.claude.ai/claude-code-releases';
// 引擎更新源：先问自建镜像（美国机每 30 分钟同步官方并校验，香港机再从美国机同步），都不通再直连官方。
// 不论来自哪里，下载后都要按清单校验 SHA256、再校验 Anthropic 签名与版本，才会启用。
const releaseSources=['https://awenapi.com.cn/download/claude-code-releases','https://awenapi.top/claude-code-releases',officialBase];
const sourceName=base=>base===officialBase?'官方':'StarTide 镜像';
const compare=(a,b)=>{const left=a.split('.').map(Number),right=b.split('.').map(Number);for(let i=0;i<3;i++)if(left[i]!==right[i])return left[i]-right[i];return 0;};
const compatible=version=>/^\d+\.\d+\.\d+$/.test(version)&&compare(version,'2.1.322')>=0;
const requiredFlags=['--input-format','--output-format','--tools','--strict-mcp-config','--no-session-persistence','--include-partial-messages','--replay-user-messages','--effort'];

function nativeClaude(provider,model){
 if(provider.kind!=='anthropic'||!/claude|anthropic/i.test(String(model||'')))return false;
 if(provider.engine)return provider.engine==='claude-code';
 try{return /(^|\.)cubence\.(ai|com)$/i.test(new URL(provider.baseUrl).hostname);}catch{return false;}
}
function command(file,args,options={}){
 return new Promise((resolve,reject)=>{const {onChild,timeout=120000,maxOutput=5000,...spawnOptions}=options;const child=spawn(file,args,{...spawnOptions,windowsHide:true,stdio:['ignore','pipe','pipe']});onChild?.(child);let output='';const append=chunk=>{output=(output+chunk.toString()).slice(-maxOutput);};child.stdout.on('data',append);child.stderr.on('data',append);const timer=setTimeout(()=>child.kill(),timeout);child.once('error',error=>{clearTimeout(timer);reject(error);});child.once('exit',code=>{clearTimeout(timer);code===0?resolve(output):reject(new Error(output.trim()||'命令未能完成。'));});});
}
class ClaudeRuntime{
 constructor({directory,emit,executable,fetcher=fetch,busy=()=>false,beforeActivate,sources=releaseSources}={}){Object.assign(this,{directory:path.resolve(directory),emit,executable,fetcher,busy,beforeActivate,sources:[...sources]});this.children=new Set();this.lastCheck=0;this.retryAfter=0;}
 get runtimeRoot(){return path.join(this.directory,'runtime');}
 descriptor(value){if(!value||!/^\d+\.\d+\.\d+$/.test(value.version)||!/^\d+\.\d+\.\d+-[a-f0-9-]{36}$/.test(value.folder))return null;return {version:value.version,folder:value.folder,...(/^[a-f0-9]{64}$/.test(value.checksum||'')?{checksum:value.checksum}:{})};}
 executableFor(value){return path.join(this.runtimeRoot,'versions',value.folder,'claude.exe');}
 async active(){try{const value=JSON.parse(await fs.readFile(path.join(this.runtimeRoot,'active.json'),'utf8'));return this.descriptor(value);}catch{return null;}}
 publish(){if(!this.closed)this.emit?.('claudeRuntime',{installing:!!this.installing,checking:!!this.checking,latestVersion:this.latestVersion,pendingVersion:this.pending?.version,download:this.downloadProgress,error:this.updateError||''});}
 run(file,args,options={}){if(this.closed)return Promise.reject(new Error('应用正在关闭。'));return command(file,args,{...options,onChild:child=>{this.children.add(child);child.once('exit',()=>this.children.delete(child));child.once('error',()=>this.children.delete(child));}});}
 async detect(){
  const active=await this.active(),candidates=[this.executable,active&&this.executableFor(active),path.join(this.directory,'runtime/node_modules/@anthropic-ai/claude-code/bin/claude.exe'),path.join(this.directory,'runtime/node_modules/@anthropic-ai/claude-code-win32-x64/claude.exe'),path.join(os.homedir(),'.local/bin/claude.exe')].filter(Boolean);
  if(process.platform==='win32'){try{const found=await this.run('where.exe',['claude'],{timeout:10000});candidates.push(...found.trim().split(/\r?\n/).filter(name=>/\.exe$/i.test(name)));}catch{}}
  let outdated;
  for(const file of new Set(candidates)){if(this.closed)break;try{if(!(await fs.stat(file)).isFile())continue;const output=await this.run(file,['--version'],{timeout:10000}),version=output.match(/\b(\d+\.\d+\.\d+)\b/)?.[1];if(version){const status={installed:true,ready:compatible(version),path:file,version,installing:!!this.installing};if(status.ready)return status;outdated||=status;}}catch{}}
  return outdated||{installed:false,ready:false,installing:!!this.installing};
 }
 async status(){const current=this.installing&&this.currentStatus?this.currentStatus:await this.detect();this.currentStatus=current;return {...current,installing:!!this.installing,checking:!!this.checking,latestVersion:this.latestVersion,updateAvailable:!!this.latestVersion&&(!current.version||compare(this.latestVersion,current.version)>0),pendingVersion:this.pending?.version,download:this.downloadProgress,error:this.updateError||'',autoUpdate:true};}
 async check(){
  if(this.checking)return this.checking;if(this.closed)throw new Error('应用正在关闭。');
  this.checking=(async()=>{this.lastCheck=Date.now();const errors=[];
   for(const base of this.sources){if(this.closed)break;try{const response=await this.fetcher(base+'/latest',{signal:AbortSignal.timeout(base===officialBase?20000:10000)});if(!response.ok)throw new Error('版本检查失败（'+response.status+'）');const version=(await limitedBody(response,4096)).toString('utf8').trim();if(!compatible(version))throw new Error('版本信息无效或不符合最低要求');this.latestVersion=version;this.source=base;this.updateError='';return;}catch(error){errors.push(sourceName(base)+'：'+error.message);}}
   this.updateError='引擎版本检查失败。'+errors.join('；');throw new Error(this.updateError);})();this.publish();
  try{await this.checking;}finally{this.checking=null;this.publish();}return this.status();
 }
 async resolve(){const result=await(this.detecting||=(this.detect().finally(()=>{this.detecting=null;})));if(!result.ready)throw new Error(result.installed?'本机 Claude Code 版本过旧，请在 API 接入中安装新版官方引擎。':'未检测到 Claude Code，请在 API 接入中点击「安装官方引擎」。');return result.path;}
 async install(){
  if(this.installing)return this.installing;
  if(this.pending){await this.activatePending();return this.status();}
  this.installing=(async()=>{
   const root=this.runtimeRoot;let stage,candidate,retained=false;
   this.updateError='';this.publish();
   try{
    if(!this.latestVersion||Date.now()-this.lastCheck>3600000)await this.check();const version=this.latestVersion;
    candidate={version,folder:version+'-'+crypto.randomUUID()};stage=path.join(root,'versions',candidate.folder);await fs.mkdir(stage,{recursive:true});
    const executable=path.join(stage,'claude.exe'),start=Math.max(0,this.sources.indexOf(this.source));let checksum,lastError;
    for(const base of this.sources.slice(start)){try{checksum=await this.fetchBinary(base,version,executable);break;}catch(error){lastError=error;if(this.closed)throw error;await fs.rm(executable,{force:true}).catch(()=>{});}}
    if(!checksum)throw lastError||new Error('没有可用的引擎下载源。');await this.verifySignature(executable);await this.verify(executable,version);if(this.closed)throw new Error('应用正在关闭。');
    candidate.checksum=checksum;await atomicWrite(path.join(root,'pending.json'),JSON.stringify(candidate));retained=true;this.pending=candidate;await this.activatePending();
   }catch(error){this.updateError=error.message;this.retryAfter=Date.now()+3600000;throw error;}
   finally{if(stage&&!retained){const target=path.resolve(stage);if(!target.startsWith(path.join(root,'versions')+path.sep)||path.basename(target)!==candidate.folder)throw new Error('引擎暂存目录不在允许范围内。');await fs.rm(target,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});}}
  })();try{await this.installing;}finally{this.installing=null;this.downloadController?.abort();this.downloadController=null;this.downloadProgress=undefined;this.currentStatus=null;this.publish();}return this.status();
 }
 async fetchBinary(base,version,executable){
  const response=await this.fetcher(base+'/'+version+'/manifest.json',{signal:AbortSignal.timeout(20000)});if(!response.ok)throw new Error(sourceName(base)+'校验清单读取失败（'+response.status+'）');const manifest=JSON.parse((await limitedBody(response,1024*1024)).toString('utf8')),binary=manifest.platforms?.['win32-x64'];
  if(manifest.version!==version||binary?.binary!=='claude.exe'||!Number.isSafeInteger(binary.size)||binary.size<=0||binary.size>768*1024*1024||!/^[a-f0-9]{64}$/i.test(binary.checksum||''))throw new Error(sourceName(base)+' Windows 校验清单无效。');
  const checksum=binary.checksum.toLowerCase();await this.download(base+'/'+version+'/win32-x64/claude.exe',executable,binary.size,checksum);return checksum;
 }
 async download(url,file,size,checksum){
  const controller=new AbortController();this.downloadController=controller;const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15*60000)]),response=await this.fetcher(url,{signal});if(!response.ok||!response.body)throw new Error('官方程序下载失败（'+response.status+'）');const handle=await fs.open(file,'wx'),hash=crypto.createHash('sha256');let received=0,lastPublish=0;
  try{for await(const part of response.body){if(this.closed)throw new Error('应用正在关闭。');received+=part.length;if(received>size)throw new Error('官方程序下载大小超出校验清单。');hash.update(part);await handle.writeFile(part);if(Date.now()-lastPublish>1500){lastPublish=Date.now();this.downloadProgress={received,total:size};this.publish();}}await handle.sync();}
  finally{await handle.close();this.downloadController=null;}
  if(received!==size||hash.digest('hex')!==checksum)throw new Error('官方程序 SHA256 校验失败，继续保留原版本。');
 }
 async verifySignature(executable){
  const script='$ErrorActionPreference="Stop"; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Import-Module (Join-Path $PSHOME "Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1"); $s=Get-AuthenticodeSignature -LiteralPath $env:STARTIDE_CLAUDE_VERIFY_FILE; if($s.Status -ne "Valid" -or $s.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -notmatch "^Anthropic,\\s*PBC$"){throw "Claude Code publisher signature verification failed"}; [Console]::WriteLine("Anthropic signature valid")';
  await this.run('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{timeout:60000,env:{...process.env,PSModulePath:path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/Modules'),STARTIDE_CLAUDE_VERIFY_FILE:executable}});
 }
 async verify(executable,version){const output=await this.run(executable,['--version'],{timeout:10000});if(output.match(/\b(\d+\.\d+\.\d+)\b/)?.[1]!==version)throw new Error('官方引擎版本校验失败，继续保留原版本。');const help=await this.run(executable,['--help'],{timeout:10000,maxOutput:200000});if(requiredFlags.some(flag=>!help.includes(flag)))throw new Error('新版官方引擎缺少 StarTide 所需的通信参数，继续保留原版本。');}
 async activatePending(){
  if(this.activating)return this.activating;
  this.activating=(async()=>{
   if(!this.pending){try{this.pending=this.descriptor(JSON.parse(await fs.readFile(path.join(this.runtimeRoot,'pending.json'),'utf8')));}catch{}}
   if(!this.pending||this.closed||this.busy())return false;const candidate=this.pending;
   if(candidate.checksum){const hash=crypto.createHash('sha256');const handle=await fs.open(this.executableFor(candidate),'r');try{for await(const part of handle.createReadStream())hash.update(part);}finally{await handle.close().catch(()=>{});}if(hash.digest('hex')!==candidate.checksum)throw new Error('待启用引擎校验失败，保留当前版本。');}
   await this.verifySignature(this.executableFor(candidate));await this.verify(this.executableFor(candidate),candidate.version);const previous=await this.active();if(this.closed||this.busy())return false;await this.beforeActivate?.();if(this.closed||this.busy())return false;
   await atomicWrite(path.join(this.runtimeRoot,'active.json'),JSON.stringify({...candidate,previous}));this.pending=null;await fs.rm(path.join(this.runtimeRoot,'pending.json'),{force:true});this.updateError='';this.publish();return true;
  })();try{return await this.activating;}finally{this.activating=null;}
 }
 startUpdates(enabled){
  const tick=async()=>{if(this.closed||this.ticking||this.pending&&Date.now()<this.retryAfter)return;this.ticking=true;try{await this.activatePending();if(this.pending||!await enabled())return;if(Date.now()-this.lastCheck>=6*3600000)await this.check();const status=await this.status();if(status.installed&&status.updateAvailable&&!this.busy()&&Date.now()>=this.retryAfter)await this.install();}catch(error){this.updateError=error.message;this.retryAfter=Date.now()+3600000;this.publish();}finally{this.ticking=false;}};
  this.timer=setInterval(()=>void tick(),30000);this.timer.unref?.();void tick();
 }
 async close(){this.closed=true;this.downloadController?.abort();clearInterval(this.timer);await Promise.allSettled([...this.children].map(child=>new Promise(resolve=>{const timer=setTimeout(resolve,5000);child.once('exit',()=>{clearTimeout(timer);resolve();});if(process.platform==='win32'&&child.pid){const killer=spawn('taskkill.exe',['/pid',String(child.pid),'/t','/f'],{windowsHide:true,stdio:'ignore'});killer.on('error',()=>child.kill());}else child.kill();})));}
}
module.exports={ClaudeRuntime,nativeClaude,compare,compatible,requiredFlags,releaseSources,officialBase};
