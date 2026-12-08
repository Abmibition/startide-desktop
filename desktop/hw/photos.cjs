const fs=require('node:fs/promises');
const path=require('node:path');
const {fileURLToPath}=require('node:url');
const {Files,MAX_FILE}=require('../phone/files.cjs');
const {atomicWrite}=require('../vault.cjs');

const image=/\.(png|jpe?g|gif|webp|avif|bmp)$/i;
function localPath(ref){
  if(typeof ref!=='string'||ref.includes('\0'))throw Error('照片路径无效');
  if(/^file:/i.test(ref)){
    const url=new URL(ref);
    if(url.hostname&&url.hostname!=='localhost')throw Error('照片必须位于本机');
    ref=fileURLToPath(url);
  }
  if(/^\w+:\/\/|^[\\/]{2}/.test(ref)||!image.test(ref))throw Error('照片格式或路径无效');
  return ref.replace(/[\\/]/g,path.sep);
}
function cacheIds(task,file){
  if(!task.deps.data||!path.isAbsolute(file))return;
  const store=new Files(task.deps.data),parts=path.relative(store.root,file).split(path.sep);
  if(parts.length===3&&/^(?:desktop|[0-9a-f]{32})$/.test(parts[0])&&/^[a-f0-9-]{32,36}$/.test(parts[1])&&parts[2].startsWith('media-'))return {store,owner:parts[0],id:parts[1]};
}
async function checkedOriginal(file,ids){
  const entry=await ids.store.get(ids.owner,ids.id);
  const relative=path.relative(await fs.realpath(ids.store.root),await fs.realpath(entry.path));
  if(path.relative(entry.path,file)!==''||entry.total>MAX_FILE||!image.test(entry.path)||
     path.isAbsolute(relative)||relative.split(path.sep)[0]==='..')throw Error('照片原件不可用');
  return entry;
}
async function keepRoundPhoto(task,ref){
  if(typeof ref!=='string'||!image.test(ref))return ref;
  const file=localPath(ref),ids=cacheIds(task,file);
  if(!ids)return ref;
  const original=await checkedOriginal(file,ids);
  const relative=path.join(task.dir,ids.id+path.extname(original.path).toLowerCase());
  await atomicWrite(await task.file(relative),await fs.readFile(original.path));
  return relative.split(path.sep).join('/');
}
async function readRoundPhoto(task,ref){
  const file=localPath(ref),ids=cacheIds(task,file);
  let target;
  if(ids){
    // 1204 把接收缓存的绝对路径写进轮次。只认可本机保存的同一任务手机回执，导入的路径不能授权读取缓存。
    const entries=await fs.readdir(task.deps.vault.directory);
    let allowed=false;
    for(const name of entries){
      if(!/^phone-request-[a-f0-9-]+\.vault$/.test(name))continue;
      const receipt=await task.deps.vault.read(name.slice(0,-6));
      if(receipt?.debugTaskId===task.id&&receipt.answer?.files?.some(f=>f.fileId===ids.id&&typeof f.path==='string'&&path.relative(f.path,file)==='')){allowed=true;break;}
    }
    if(!allowed)throw Error('此任务没有这张照片的接收记录');
    target=(await checkedOriginal(file,ids)).path;
  }else{
    if(file.split(path.sep).includes('..'))throw Error('照片路径无效');
    target=await task.file(file);
    if(!path.isAbsolute(file)&&!file.startsWith('.startide'+path.sep)){
      const inRun=await task.file(path.join(task.dir,file));
      try{await fs.access(inRun);target=inRun;}catch(e){if(e.code!=='ENOENT')throw e;}
    }
  }
  const info=await fs.stat(target);
  if(!info.isFile()||info.size>MAX_FILE)throw Error('照片原件不可用');
  return {data:new Uint8Array(await fs.readFile(target))};
}
module.exports={keepRoundPhoto,readRoundPhoto};
