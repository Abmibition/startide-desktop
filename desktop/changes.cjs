const fs=require('node:fs/promises');
const {watch}=require('node:fs');
const path=require('node:path');
const {diffLines}=require('diff');
const SKIP=new Set(['.git','.svn','.hg','.ssh','.aws','.codex','node_modules','dist','build','target','vendor','.next','.venv','__pycache__']);
const textFile=name=>!/^(?:\.env|.*(?:private[-_]?key|credentials))/i.test(path.basename(name))&&/\.(?:[cm]?[jt]sx?|py|c|cc|cpp|h|hpp|cs|java|kt|go|rs|swift|vue|svelte|html?|css|scss|less|json|ya?ml|toml|ini|cfg|xml|sql|sh|ps1|bat|cmd|md|txt)$/i.test(name)&&!/(?:package-lock|yarn\.lock|pnpm-lock)/i.test(name);
class WorkspaceChanges{
 constructor(root){this.root=root;this.before=new Map();this.current=new Map();this.pending=new Set();this.known=new Set();this.partial=false;this.bytes=0;}
 // 官方 Claude Code 的 Edit/Write 结果带 originalFile（新建文件为 null）：快照未覆盖到的文件也能算出准确差异
 remember(file,original){const relative=path.relative(this.root,path.resolve(this.root,String(file||'')));if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))return;if(!this.before.has(relative)&&!this.known.has(relative)){this.known.add(relative);if(typeof original==='string')this.before.set(relative,original);}this.pending.add(relative);}
 async read(relative){try{const filename=path.join(this.root,relative),real=await fs.realpath(filename),outside=path.relative(this.root,real);if(path.isAbsolute(outside)||outside==='..'||outside.startsWith('..'+path.sep)){this.partial=true;return null;}const stat=await fs.lstat(filename);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>1024*1024){this.partial=true;return null;}const text=await fs.readFile(filename,'utf8');return text.includes('\0')?null:text;}catch(error){if(error.code==='ENOENT')return undefined;this.partial=true;return null;}}
 async initialize(){
  this.root=await fs.realpath(this.root);
  const directories=[''];let visited=0;
  while(directories.length&&visited<5000&&this.before.size<1500&&this.bytes<12*1024*1024){const relative=directories.shift();let entries;try{entries=await fs.readdir(path.join(this.root,relative),{withFileTypes:true});}catch{this.partial=true;continue;}entries.sort((a,b)=>a.name.localeCompare(b.name));for(const entry of entries){if(++visited>5000)break;if(entry.isSymbolicLink()||SKIP.has(entry.name))continue;const child=path.join(relative,entry.name);if(entry.isDirectory()){directories.push(child);continue;}if(!textFile(child))continue;const text=await this.read(child);if(typeof text==='string'){this.before.set(child,text);this.current.set(child,text);this.bytes+=Buffer.byteLength(text);}if(this.before.size>=1500||this.bytes>=12*1024*1024)break;}}
  if(directories.length||visited>=5000||this.before.size>=1500||this.bytes>=12*1024*1024)this.partial=true;
  try{this.watcher=watch(this.root,{recursive:true},(_event,name)=>{if(!name)return;const relative=String(name);if(relative.split(/[\\/]/).some(part=>SKIP.has(part))||!textFile(relative))return;if(this.pending.size<500)this.pending.add(relative);else this.partial=true;});this.watcher.on('error',()=>{this.partial=true;});}catch{this.partial=true;}
  return this;
 }
 async checkpoint(){
  await new Promise(resolve=>setTimeout(resolve,40));const pending=[...this.pending];this.pending.clear();
  for(const relative of pending){const outside=path.relative(this.root,path.resolve(this.root,relative));if(path.isAbsolute(outside)||outside==='..'||outside.startsWith('..'+path.sep))continue;const after=await this.read(relative);if(after===null)continue;if(after===undefined)this.current.delete(relative);else this.current.set(relative,after);}
  const files=[];
  for(const relative of new Set([...this.before.keys(),...this.current.keys()])){const before=this.before.get(relative),after=this.current.get(relative);if(before===after)continue;const unavailable=this.partial&&before===undefined&&!this.known.has(relative),parts=unavailable?undefined:diffLines(before||'',after||'',{stripTrailingCr:true,timeout:60,maxEditLength:10000});let added=0,removed=0;if(parts)for(const part of parts){if(part.added)added+=part.count;if(part.removed)removed+=part.count;}files.push({path:relative,added,removed,unavailable:!parts,kind:before===undefined?'added':after===undefined?'deleted':'modified',patch:parts?.slice(0,40).map(part=>({added:part.added,removed:part.removed,value:part.value.slice(0,4000)}))});if(files.length>=100){this.partial=true;break;}}
  return {files,added:files.reduce((sum,file)=>sum+file.added,0),removed:files.reduce((sum,file)=>sum+file.removed,0),partial:this.partial};
 }
 close(){this.watcher?.close();}
}
module.exports={WorkspaceChanges};
