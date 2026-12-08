const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {createReadStream}=require('node:fs');
const {Readable}=require('node:stream');
const JSZip=require('jszip');
const {WEB_MIME,HTML,CSP,webDocument}=require('./appearance-web.cjs');
const MAX_FILE=256*1024*1024,MAX_PACKAGE=512*1024*1024;
const MIME={...WEB_MIME,'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.avif':'image/avif','.mp4':'video/mp4','.webm':'video/webm'};
const defaults={strength:45,blur:0,panelOpacity:94,watermark:'',watermarkOpacity:8,introEnabled:true,introDuration:5,sound:false,introGlass:false,introControls:true,veil:100,textAdapt:true};
const BUILTIN={id:'startide-aurora',name:'StarTide · 星潮开场',version:'1.0.0',description:'原创极光开场与聊天底图，可换图片、视频或 HTML / JavaScript 动画，无固定品牌片头。',author:'StarTide',builtin:true,background:'aurora',...defaults};
const number=(value,min,max,fallback)=>typeof value==='number'&&Number.isFinite(value)?Math.max(min,Math.min(max,value)):fallback;
function assetPath(value){if(typeof value!=='string'||value.length>300||value.includes('\\')||value.includes(':')||value.includes('\0')||value.startsWith('/')||value.split('/').some(part=>!part||part==='.'||part==='..')||!MIME[path.extname(value).toLowerCase()])throw new Error('外观素材路径无效，请使用包内图片、视频、HTML 或网页资源。');return value;}
function entryPath(value){const file=assetPath(value);if(!/\.(png|jpe?g|webp|gif|avif|mp4|webm|html?)$/i.test(file))throw new Error('外观入口路径需要图片、视频或 HTML；JavaScript 请在 HTML 中引用。');return file;}
function settings(value={}){return {strength:number(value.strength,5,100,defaults.strength),blur:number(value.blur,0,30,defaults.blur),panelOpacity:number(value.panelOpacity,20,100,defaults.panelOpacity),watermark:String(value.watermark??defaults.watermark).slice(0,80),watermarkOpacity:number(value.watermarkOpacity,0,50,defaults.watermarkOpacity),introEnabled:typeof value.introEnabled==='boolean'?value.introEnabled:defaults.introEnabled,introDuration:number(value.introDuration,1,600,defaults.introDuration),sound:!!value.sound,introGlass:!!value.introGlass,introControls:typeof value.introControls==='boolean'?value.introControls:defaults.introControls,veil:number(value.veil,0,100,defaults.veil),textAdapt:typeof value.textAdapt==='boolean'?value.textAdapt:defaults.textAdapt};}
// 外观包自带的可调选项：在 startide-plugin.json 的 options 里声明，StarTide 外观设置里自动生成控件，值通过 window.startideAppearance.options 传给 HTML
const OPTION_TYPES=new Set(['text','number','boolean','select','color']);
const text=(value,max)=>String(value??'').slice(0,max);
function optionSchema(list){
 if(list===undefined)return [];if(!Array.isArray(list)||list.length>80)throw new Error('外观选项最多 80 项。');const keys=new Set();
 return list.map(item=>{const key=String(item?.key||'');if(!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key)||keys.has(key)||!OPTION_TYPES.has(item.type))throw new Error('外观选项定义无效：'+key);keys.add(key);
  const option={key,type:item.type,label:text(item.label||key,40),group:text(item.group,20),help:text(item.help,160)};
  if(item.type==='number'){option.min=Number.isFinite(item.min)?item.min:0;option.max=Number.isFinite(item.max)?item.max:100;if(option.max<option.min)throw new Error('外观选项范围无效：'+key);option.step=Number.isFinite(item.step)&&item.step>0?item.step:1;option.unit=text(item.unit,8);}
  if(item.type==='text')option.maxLength=Math.max(1,Math.min(200,Number(item.maxLength)||80));
  if(item.type==='select'){if(!Array.isArray(item.choices)||!item.choices.length||item.choices.length>30)throw new Error('外观选项需要 1～30 个选项：'+key);option.choices=item.choices.map(choice=>({value:text(typeof choice==='object'?choice.value:choice,60),label:text(typeof choice==='object'?(choice.label??choice.value):choice,40)}));}
  option.default=optionValue(option,item.default);return option;});
}
function optionValue(option,value){
 if(option.type==='boolean')return typeof value==='boolean'?value:!!option.default;
 if(option.type==='number'){const fallback=Number.isFinite(option.default)?option.default:option.min;return typeof value==='number'&&Number.isFinite(value)?Math.max(option.min,Math.min(option.max,value)):fallback;}
 if(option.type==='color')return /^#[0-9a-fA-F]{6}$/.test(value||'')?String(value).toLowerCase():/^#[0-9a-fA-F]{6}$/.test(option.default||'')?option.default:'#000000';
 if(option.type==='select'){const values=option.choices.map(choice=>choice.value);return values.includes(value)?value:values.includes(option.default)?option.default:values[0];}
 return typeof value==='string'?value.slice(0,option.maxLength):typeof option.default==='string'?option.default:'';
}
function optionValues(schema=[],values={}){const result={};for(const option of schema)result[option.key]=optionValue(option,values?.[option.key]);return result;}
function manifest(value){
 if(value?.format!=='startide.appearance/v1')throw new Error('这不是 StarTide 外观包。请使用包含 startide-plugin.json 的外观包；DSH 专用插件需要适配宿主后才能使用。');
 if(!/^[a-z0-9][a-z0-9._-]{1,79}$/.test(value.id||'')||value.id===BUILTIN.id)throw new Error('外观插件 ID 无效。');
 if(value.assets!==undefined&&(!Array.isArray(value.assets)||value.assets.length>298))throw new Error('外观资源列表最多 298 项。');
 if(!String(value.name||'').trim())throw new Error('外观插件缺少名称。');
 return {id:value.id,name:String(value.name).trim().slice(0,80),version:String(value.version||'1.0.0').slice(0,32),description:String(value.description||'').slice(0,300),author:String(value.author||'').slice(0,80),background:value.background&&value.background!=='aurora'?entryPath(value.background):'aurora',intro:value.intro?entryPath(value.intro):undefined,assets:(value.assets||[]).map(assetPath),options:optionSchema(value.options),...settings(value.settings)};
}
function rangeOf(header,size){if(!header)return null;const m=/^bytes=(\d*)-(\d*)$/.exec(header);if(!m||!m[1]&&!m[2])return false;const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2])),end=m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;return Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&start<size&&end>=start?{start,end}:false;}
async function configText(entry){let size=0;const chunks=[];for await(const chunk of Readable.wrap(entry.nodeStream('nodebuffer'))){size+=chunk.length;if(size>65536)throw new Error('外观配置最大 64 KB。');chunks.push(chunk);}return Buffer.concat(chunks).toString('utf8');}
class Appearance{
 constructor({directory,vault,emit}){Object.assign(this,{directory:path.resolve(directory),vault,emit});}
 async initialize(){await fs.mkdir(this.directory,{recursive:true});this.data=await this.vault.read('appearance',{enabled:false,activeId:BUILTIN.id,plugins:[],overrides:{}});if(!Array.isArray(this.data.plugins))this.data.plugins=[];this.data.overrides||={};return this.state();}
 url(id,file){return 'startide://app/__appearance/'+encodeURIComponent(id)+'/'+file.split('/').map(encodeURIComponent).join('/');}
 state(){const data=this.data,plugins=[BUILTIN,...data.plugins],active=plugins.find(item=>item.id===data.activeId)||BUILTIN,overrides=data.overrides[active.id]||{},config=settings({...active,...overrides}),media=(file)=>file&&file!=='aurora'?{url:this.url(active.id,file),kind:HTML.test(file)?'html':MIME[path.extname(file).toLowerCase()].startsWith('video/')?'video':'image'}:undefined;return {enabled:!!data.enabled,activeId:active.id,plugins:plugins.map(({folder,options,...plugin})=>plugin),settings:config,options:active.options||[],optionValues:optionValues(active.options,overrides.options),background:media(overrides.background||active.background),intro:media(overrides.intro||active.intro)};}
 async save(){await this.vault.write('appearance',this.data);const state=this.state();this.emit?.('appearance',state);return state;}
 async update(input){const plugin=[BUILTIN,...this.data.plugins].find(item=>item.id===(input.activeId||this.data.activeId));if(!plugin)throw new Error('外观插件不存在。');this.data.activeId=plugin.id;if(typeof input.enabled==='boolean')this.data.enabled=input.enabled;if(input.settings){const previous=this.data.overrides[plugin.id]||{};this.data.overrides[plugin.id]={...previous,...settings({...plugin,...previous,...input.settings})};}if(input.options&&typeof input.options==='object'){const previous=this.data.overrides[plugin.id]||{};this.data.overrides[plugin.id]={...previous,options:optionValues(plugin.options,{...previous.options,...input.options})};}return this.save();}
 async importDirectory(directory,{source='本地目录'}={}){
  const root=await fs.realpath(directory),config=path.join(root,'startide-plugin.json');let value;try{if((await fs.stat(config)).size>65536)throw new Error();value=JSON.parse(await fs.readFile(config,'utf8'));}catch{throw new Error('目录中需要包含 64 KB 以内的有效 startide-plugin.json 外观配置。');}
  const plugin=manifest(value),folder=crypto.randomUUID(),destination=path.join(this.directory,folder),assets=[...new Set([plugin.background,plugin.intro,...(plugin.assets||[])].filter(file=>file&&file!=='aurora'))],previousData=structuredClone(this.data);let total=0;
  await fs.mkdir(destination,{recursive:true});try{
   for(const asset of assets){const file=await fs.realpath(path.join(root,asset)),relative=path.relative(root,file);if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error('外观素材必须位于插件目录内。');const info=await fs.stat(file);if(!info.isFile()||info.size===0||info.size>MAX_FILE||(total+=info.size)>MAX_PACKAGE)throw new Error('外观素材不能为空，单个文件最大 256 MB，素材合计最大 512 MB。');await fs.mkdir(path.dirname(path.join(destination,asset)),{recursive:true});await fs.copyFile(file,path.join(destination,asset));}
   await fs.writeFile(path.join(destination,'startide-plugin.json'),JSON.stringify(value,null,2));
   const old=this.data.plugins.find(item=>item.id===plugin.id);if(!old&&this.data.plugins.length>=30)throw new Error('最多安装 30 个外观插件。');
   if(old){for(const custom of new Set(['background','intro'].map(kind=>this.data.overrides[plugin.id]?.[kind]).filter(Boolean))){assetPath(custom);const base=path.join(this.directory,old.folder),original=await fs.realpath(path.join(base,custom)),relative=path.relative(base,original);if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error('自定义素材超出外观目录。');const info=await fs.stat(original);if(!info.isFile()||info.size===0||info.size>MAX_FILE)throw new Error('原外观的自定义素材已失效，请先恢复默认配置。');await fs.copyFile(original,path.join(destination,custom));}}
   this.data.plugins=this.data.plugins.filter(item=>item.id!==plugin.id);this.data.plugins.push({...plugin,folder,source:String(source).slice(0,300)});this.data.activeId=plugin.id;this.data.enabled=true;const state=await this.save();if(old)await this.removeFolder(old.folder).catch(()=>{});return {state,version:plugin.version};
  }catch(error){this.data=previousData;await this.removeFolder(folder);throw error;}
 }
 async importZip(file){
  const info=await fs.stat(file);if(!info.isFile()||info.size>MAX_PACKAGE)throw new Error('外观包最大 512 MB。');const zip=await JSZip.loadAsync(await fs.readFile(file));const entries=Object.values(zip.files).filter(item=>!item.dir),configs=entries.filter(item=>/(^|\/)startide-plugin\.json$/.test(item.name));if(entries.length>300||configs.length!==1)throw new Error('外观包需要恰好一份 startide-plugin.json，文件数量最多 300 个。');
  const config=configs[0];if(config.name!==config.unsafeOriginalName&&config.unsafeOriginalName)throw new Error('外观包路径无效。');const prefix=config.name.slice(0,-'startide-plugin.json'.length),raw=await configText(config);const plugin=manifest(JSON.parse(raw)),folder='import-'+crypto.randomUUID(),stage=path.join(this.directory,folder);await fs.mkdir(stage,{recursive:true});let total=0;
  try{await fs.writeFile(path.join(stage,'startide-plugin.json'),raw);for(const asset of new Set([plugin.background,plugin.intro,...(plugin.assets||[])].filter(value=>value&&value!=='aurora'))){const entry=zip.file(prefix+asset);if(!entry||entry.dir||entry.unsafeOriginalName&&entry.name!==entry.unsafeOriginalName||typeof entry.unixPermissions==='number'&&(entry.unixPermissions&0o170000)===0o120000)throw new Error('外观包素材缺失或路径无效。');const destination=path.join(stage,asset);await fs.mkdir(path.dirname(destination),{recursive:true});const handle=await fs.open(destination,'wx');let length=0;try{for await(const chunk of Readable.wrap(entry.nodeStream('nodebuffer'))){length+=chunk.length;total+=chunk.length;if(length>MAX_FILE||total>MAX_PACKAGE)throw new Error('单个外观素材最大 256 MB，合计最大 512 MB。');await handle.writeFile(chunk);}}finally{await handle.close();}}return await this.importDirectory(stage,{source:path.basename(file)});}finally{await this.removeFolder(folder);}
 }
 async importMedia(file,kind){
  if(!['background','intro'].includes(kind))throw new Error('素材用途无效。');
  const extension=path.extname(file).toLowerCase(),info=await fs.stat(file);
  entryPath(path.basename(file));
  if(!MIME[extension]||!info.isFile()||info.size===0||info.size>MAX_FILE)throw new Error('请选择非空、256 MB 以内的图片、MP4、WebM 或自包含 HTML。');
  const plugin=[BUILTIN,...this.data.plugins].find(item=>item.id===this.data.activeId)||BUILTIN,folder=plugin.builtin?'user-media':plugin.folder;
  await fs.mkdir(path.join(this.directory,folder),{recursive:true});
  const name='custom-'+crypto.randomUUID()+extension,destination=path.join(this.directory,folder,name),previousData=structuredClone(this.data),previous=this.data.overrides[plugin.id]||{},old=previous[kind];
  await fs.copyFile(file,destination);
  try{this.data.overrides[plugin.id]={...previous,[kind]:name};this.data.enabled=true;await this.save();}
  catch(error){this.data=previousData;await fs.rm(destination,{force:true});throw error;}
  if(old?.startsWith('custom-'))await fs.rm(path.join(this.directory,folder,old),{force:true}).catch(()=>{});
  return this.state();
 }
 async reset(){this.data.overrides[this.data.activeId]={};return this.save();}
 async remove(id){if(id===BUILTIN.id)throw new Error('内置外观可停用，无需卸载。');const plugin=this.data.plugins.find(item=>item.id===id);if(!plugin)return this.state();this.data.plugins=this.data.plugins.filter(item=>item.id!==id);delete this.data.overrides[id];if(this.data.activeId===id){this.data.activeId=BUILTIN.id;this.data.enabled=false;}const state=await this.save();await this.removeFolder(plugin.folder);return state;}
 async removeFolder(folder){if(!/^(?:import-)?[a-f0-9-]{36}$/.test(folder||''))throw new Error('外观目录无效。');const target=path.resolve(this.directory,folder);if(path.dirname(target)!==this.directory)throw new Error('外观目录不在允许范围内。');await fs.rm(target,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
 async assetResponse(request){
  const url=new URL(request.url);let parts;try{parts=url.pathname.slice('/__appearance/'.length).split('/').map(decodeURIComponent);}catch{return new Response(null,{status:400});}const id=parts.shift();let asset;try{asset=assetPath(parts.join('/'));}catch{return new Response(null,{status:403});}const plugin=[BUILTIN,...this.data.plugins].find(item=>item.id===id);if(!plugin)return new Response(null,{status:404});const base=path.join(this.directory,plugin.builtin?'user-media':plugin.folder);let file,info;try{file=await fs.realpath(path.join(base,asset));const relative=path.relative(base,file);if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error();info=await fs.stat(file);if(!info.isFile()||info.size===0||info.size>MAX_FILE)throw new Error();}catch{return new Response(null,{status:404});}
  if(HTML.test(file)){const html=webDocument(await fs.readFile(file,'utf8'),optionValues(plugin.options,this.data.overrides[plugin.id]?.options));return new Response(request.method==='HEAD'?null:html,{headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':CSP,'Content-Length':String(Buffer.byteLength(html)),'Cache-Control':'no-cache','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'}});}
  const range=rangeOf(request.headers.get('range'),info.size);if(range===false)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+info.size}});const start=range?.start||0,end=range?.end??info.size-1,headers={'Content-Type':MIME[path.extname(file).toLowerCase()],'Content-Length':String(end-start+1),'Accept-Ranges':'bytes','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':'*'};if(range)headers['Content-Range']=`bytes ${start}-${end}/${info.size}`;return new Response(request.method==='HEAD'?null:Readable.toWeb(createReadStream(file,{start,end})),{status:range?206:200,headers});
 }
}
module.exports={Appearance,appearanceManifest:manifest,appearanceSettings:settings,appearanceOptionValues:optionValues,rangeOf,BUILTIN,MAX_FILE};
