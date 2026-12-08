const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const JSZip=require('jszip');
const {Appearance,appearanceManifest,rangeOf}=require('../../desktop/appearance.cjs');
async function setup(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'startide-appearance-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const saved={},events=[];const vault={read:async(key,initial)=>structuredClone(saved[key]||initial),write:async(key,value)=>{saved[key]=structuredClone(value);}};const appearance=new Appearance({directory:path.join(root,'managed'),vault,emit:(name,state)=>events.push({name,state})});await appearance.initialize();return {root,appearance,vault,events,saved};}
const plugin={format:'startide.appearance/v1',id:'review.aurora',name:'测试外观',version:'1.0.0',background:'assets/back.png',intro:'assets/intro.mp4',settings:{watermark:'定制工作台',introDuration:3}};
async function directory(root,value=plugin){const dir=path.join(root,'plugin');await fs.mkdir(path.join(dir,'assets'),{recursive:true});await fs.writeFile(path.join(dir,'startide-plugin.json'),JSON.stringify(value));await fs.writeFile(path.join(dir,'assets/back.png'),Buffer.from('fake-image'));await fs.writeFile(path.join(dir,'assets/intro.mp4'),Buffer.from('fake-video'));return dir;}
test('appearance configuration validates paths and keeps explicit false and zero settings',()=>{
 const parsed=appearanceManifest({...plugin,settings:{watermark:'',watermarkOpacity:0,introEnabled:false}});assert.equal(parsed.watermarkOpacity,0);assert.equal(parsed.introEnabled,false);assert.equal(parsed.watermark,'');
 for(const source of ['../outside.png','/a.png','C:/a.png','a\\b.png','https://example.com/a.png','scripts/a.js'])assert.throws(()=>appearanceManifest({...plugin,background:source}),/路径/);
 assert.throws(()=>appearanceManifest({format:'dsh',id:'theme'}),/DSH/);
});
test('installing a local appearance changes the active plugin and persists through restart',async t=>{
 const {root,appearance,vault,events}=await setup(t);const result=await appearance.importDirectory(await directory(root));assert.equal(result.state.activeId,plugin.id);assert.equal(result.state.enabled,true);assert.match(result.state.background.url,/__appearance\/review.aurora\/assets\/back.png/);assert.equal(result.state.intro.kind,'video');
 await appearance.update({settings:{watermark:'项目工作台',blur:8,introEnabled:false}});const restored=new Appearance({directory:appearance.directory,vault});const state=await restored.initialize();assert.equal(state.settings.watermark,'项目工作台');assert.equal(state.settings.blur,8);assert.equal(state.settings.introEnabled,false);assert.ok(events.some(item=>item.name==='appearance'));
});
test('appearance video resources support range requests and reject traversal',async t=>{
 const {root,appearance}=await setup(t);await appearance.importDirectory(await directory(root));const url=appearance.state().intro.url;const response=await appearance.assetResponse(new Request(url,{headers:{Range:'bytes=0-3'}}));assert.equal(response.status,206);assert.equal(await response.text(),'fake');assert.equal(response.headers.get('content-range'),'bytes 0-3/10');assert.equal((await appearance.assetResponse(new Request(url,{headers:{Range:'bytes=200-'}}))).status,416);assert.equal((await appearance.assetResponse(new Request('startide://app/__appearance/review.aurora/%2e%2e%2foutside.png'))).status,403);
});
test('ZIP appearance packages install without scripts and uninstall preserves the original source',async t=>{
 const {root,appearance}=await setup(t),zip=new JSZip();zip.file('demo/startide-plugin.json',JSON.stringify(plugin));zip.file('demo/assets/back.png','picture');zip.file('demo/assets/intro.mp4','video');zip.file('demo/run.js','throw new Error("must never run")');const file=path.join(root,'theme.sttheme');await fs.writeFile(file,await zip.generateAsync({type:'nodebuffer'}));await appearance.importZip(file);await appearance.remove(plugin.id);assert.equal(appearance.state().plugins.length,1);assert.equal(appearance.state().enabled,false);await fs.access(file);assert.equal((await fs.readdir(appearance.directory)).length,0);
});
test('custom media is copied, served and retained across settings updates',async t=>{
 const {root,appearance}=await setup(t),media=path.join(root,'custom.webm');await fs.writeFile(media,'custom-video');await appearance.importMedia(media,'background');const url=appearance.state().background.url;await appearance.update({settings:{strength:80}});assert.equal(appearance.state().background.url,url);assert.equal(await(await appearance.assetResponse(new Request(url))).text(),'custom-video');await fs.access(media);await appearance.reset();assert.equal(appearance.state().background,undefined);
});
test('single range parsing handles suffixes and malformed ranges',()=>{assert.deepEqual(rangeOf('bytes=-3',10),{start:7,end:9});assert.deepEqual(rangeOf('bytes=2-',10),{start:2,end:9});assert.equal(rangeOf('bytes=8-2',10),false);assert.equal(rangeOf('bytes=0-1,3-4',10),false);});

test('reinstalling an appearance preserves custom wallpaper and settings',async t=>{
 const {root,appearance}=await setup(t),source=await directory(root),custom=path.join(root,'mine.png');
 await appearance.importDirectory(source);await fs.writeFile(custom,'personal-wallpaper');await appearance.importMedia(custom,'background');await appearance.update({settings:{blur:7}});
 const url=appearance.state().background.url;await fs.writeFile(path.join(source,'startide-plugin.json'),JSON.stringify({...plugin,version:'1.0.1'}));
 await appearance.importDirectory(source);assert.equal(appearance.state().background.url,url);assert.equal(appearance.state().settings.blur,7);assert.equal(await(await appearance.assetResponse(new Request(url))).text(),'personal-wallpaper');
});

test('empty media is rejected and a failed save keeps the previous media intact',async t=>{
 const {root,appearance,vault}=await setup(t),empty=path.join(root,'empty.png'),media=path.join(root,'image.png');
 await fs.writeFile(empty,'');await assert.rejects(appearance.importMedia(empty,'background'),/非空/);
 await fs.writeFile(media,'original');await appearance.importMedia(media,'background');const before=appearance.state();
 const folder=path.join(appearance.directory,'user-media'),files=await fs.readdir(folder);
 vault.write=async()=>{throw new Error('storage full');};await fs.writeFile(media,'replacement');
 await assert.rejects(appearance.importMedia(media,'background'),/storage full/);
 assert.deepEqual(appearance.state(),before);assert.deepEqual(await fs.readdir(folder),files);
 assert.equal(await(await appearance.assetResponse(new Request(before.background.url))).text(),'original');
});
test('1.0.31 appearance options: schema validation, clamping, persistence and injection into HTML',async t=>{
 const options=[{key:'theme',type:'select',choices:[{value:'dark',label:'暗色'},'light'],default:'dark'},{key:'speed',type:'number',min:0.35,max:3,step:0.05,default:1},{key:'name',type:'text',default:'JOYCE',maxLength:8},{key:'accent',type:'color',default:'#FF7500'},{key:'glass',type:'boolean',default:true}];
 const parsed=appearanceManifest({...plugin,options});assert.equal(parsed.options.length,5);assert.equal(parsed.options[3].default,'#ff7500');
 for(const bad of [[{key:'1x',type:'text'}],[{key:'a',type:'script'}],[{key:'a',type:'text'},{key:'a',type:'text'}],[{key:'a',type:'select',choices:[]}],[{key:'a',type:'number',min:5,max:1}]])assert.throws(()=>appearanceManifest({...plugin,options:bad}),/外观选项/);
 const {root,appearance,vault}=await setup(t);const dir=await directory(root,{...plugin,intro:'intro.html',options,settings:{introDuration:600,introControls:false,veil:40,textAdapt:false,panelOpacity:20}});await fs.writeFile(path.join(dir,'intro.html'),'<html><head></head><body></body></html>');
 const {state}=await appearance.importDirectory(dir);assert.deepEqual(state.optionValues,{theme:'dark',speed:1,name:'JOYCE',accent:'#ff7500',glass:true});assert.equal(state.settings.introDuration,600);assert.equal(state.settings.introControls,false);assert.equal(state.settings.veil,40);assert.equal(state.settings.textAdapt,false);assert.equal(state.settings.panelOpacity,20);assert.equal(state.plugins.some(item=>'options' in item),false);
 const updated=await appearance.update({options:{theme:'nope',speed:9,name:'0123456789',accent:'red',glass:false,extra:1}});assert.deepEqual(updated.optionValues,{theme:'dark',speed:3,name:'01234567',accent:'#ff7500',glass:false});
 const restored=new Appearance({directory:appearance.directory,vault});assert.equal((await restored.initialize()).optionValues.speed,3);
 const response=await restored.assetResponse(new Request(restored.url(plugin.id,'intro.html')));const html=await response.text();assert.match(html,/\}\)\(\{"theme":"dark","speed":3,"name":"01234567","accent":"#ff7500","glass":false\}\);<\/script>/);assert.match(response.headers.get('content-security-policy'),/sandbox allow-scripts/);
});
