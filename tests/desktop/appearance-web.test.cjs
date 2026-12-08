const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {Appearance}=require('../../desktop/appearance.cjs');
test('HTML appearances copy declared JavaScript and serve a sandboxed page with the audio controller',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'startide-web-theme-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const source=path.join(root,'source');await fs.mkdir(source);
 await fs.writeFile(path.join(source,'startide-plugin.json'),JSON.stringify({format:'startide.appearance/v1',id:'test.html',name:'HTML 动画',intro:'intro.html',assets:['main.js','style.css']}));
 await fs.writeFile(path.join(source,'intro.html'),'<!doctype html><html><head><script src="main.js"></script></head><body>HTML</body></html>');await fs.writeFile(path.join(source,'main.js'),'window.animationRuns=true;');await fs.writeFile(path.join(source,'style.css'),'body{background:black}');
 const appearance=new Appearance({directory:path.join(root,'managed'),vault:{read:async(_key,initial)=>initial,write:async()=>{}}});await appearance.initialize();await appearance.importDirectory(source);assert.equal(appearance.state().intro.kind,'html');
 const response=await appearance.assetResponse(new Request(appearance.state().intro.url)),html=await response.text();assert.match(response.headers.get('content-security-policy'),/sandbox allow-scripts/);assert.ok(html.indexOf('startide:appearance-ready')<html.indexOf('src="main.js"'));assert.match(html,/HTMLMediaElement/);assert.match(html,/AudioNode/);
 const script=await appearance.assetResponse(new Request(appearance.url('test.html','main.js')));assert.equal(await script.text(),'window.animationRuns=true;');assert.equal(script.headers.get('access-control-allow-origin'),'*');assert.match(script.headers.get('content-type'),/javascript/);
});
test('1.0.31 web bridge escapes injected options and exposes reveal / skip / key forwarding',()=>{
 const {webDocument}=require('../../desktop/appearance-web.cjs');
 const html=webDocument('<html><head></head><body></body></html>',{name:'</script><img src=x onerror=alert(1)>','line':'a b'});
 assert.equal((html.match(/<\/script>/g)||[]).length,1);assert.ok(html.includes('\\u003c/script>'));assert.ok(html.includes('a\\u2028b'));assert.ok(!html.includes('\u2028'));
 for(const piece of ['reveal()','startide:appearance-reveal','startide:appearance-skip','startide:skip','startide:appearance-key','options:Object.freeze'])assert.ok(html.includes(piece),piece);
});
