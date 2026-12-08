import {_electron as electron} from 'playwright-core';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const work=path.resolve('../computer-verification-'+Date.now());await fs.mkdir(work,{recursive:true});
const script="& ([scriptblock]::Create([IO.File]::ReadAllText('"+path.resolve('scripts/computer-test-pad.ps1').replaceAll("'","''")+"',[Text.Encoding]::UTF8))) -Directory '"+work.replaceAll("'","''")+"'";
const pad=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-WindowStyle','Hidden','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,stdio:['ignore','ignore','pipe']});let padError='';pad.stderr.on('data',chunk=>padError+=chunk.toString());
const read=async name=>JSON.parse((await fs.readFile(path.join(work,name),'utf8')).replace(/^\uFEFF/,''));
const until=async condition=>{const deadline=Date.now()+15000;while(Date.now()<deadline){if(await condition())return;await new Promise(resolve=>setTimeout(resolve,80));}throw new Error('Verification condition timed out. '+padError);};
await until(()=>fs.access(path.join(work,'ready.json')).then(()=>true,()=>false));const target=await read('ready.json');
let app,display,turn=0,screenshotSeen=false,modelImages=false;const toolNames=[],errors=[];
const server=createServer(async(req,res)=>{
 const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
 res.setHeader('content-type','application/json');
 if(req.url.startsWith('/windows-latest')){res.end(JSON.stringify({platform:'win32-x64',latestCode:42,latestName:'1.0.12'}));return;}
 if(body.stream===false){res.end(JSON.stringify({choices:[{message:{content:'电脑操作验证'}}]}));return;}
 modelImages ||= body.messages.some(message=>Array.isArray(message.content)&&message.content.some(part=>part.type==='image_url'&&part.image_url.url.startsWith('data:image/jpeg;base64,')));
 const lastTool=body.messages.filter(message=>message.role==='tool').at(-1);
 let capture;if(lastTool?.content?.includes('captureId')){capture=JSON.parse(lastTool.content.split('\n')[0]);globalThis.capture=capture;screenshotSeen=true;}
 const point=key=>{const c=globalThis.capture,p=target.points[key];return {captureId:c.captureId,x:Math.round((p.x-display.physical.x)/display.physicalWidth*c.width),y:Math.round((p.y-display.physical.y)/display.physicalHeight*c.height)};};
 const steps=[()=>['computer_windows',{}],()=>['computer_focus',{windowId:target.windowId}],()=>['computer_screenshot',{}],()=>['computer_click',point('input')],()=>['computer_type',{text:'StarTide 初始输入'}],()=>['computer_key',{keys:'Ctrl+A'}],()=>['computer_type',{text:'StarTide 中文输入完成'}],()=>['computer_drag',{...point('dragStart'),toX:point('dragEnd').x,toY:point('dragEnd').y}],()=>['computer_click',point('save')]];
 if(turn<steps.length){const [name,args]=steps[turn++]();toolNames.push(name);res.end(JSON.stringify({choices:[{message:{content:'',tool_calls:[{id:'computer-'+turn,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]}));}
 else res.end(JSON.stringify({choices:[{message:{content:'电脑操作测试完成'}}]}));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_CLOSE_PROMPT:'1',STARTIDE_TEST_PROFILE:path.join(work,'profile')};delete env.ELECTRON_RUN_AS_NODE;
try{
 app=await electron.launch(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE,env}:{args:['.'],cwd:process.cwd(),env});
 display=await app.evaluate(({screen})=>{const d=screen.getPrimaryDisplay();return {physical:screen.dipToScreenPoint({x:d.bounds.x,y:d.bounds.y}),physicalWidth:d.bounds.width*d.scaleFactor,physicalHeight:d.bounds.height*d.scaleFactor};});
 await app.evaluate(({session,net},port)=>{session.defaultSession.protocol.handle('https',async request=>{const url=new URL(request.url);if(url.hostname==='fixtures.startide.test'||url.hostname==='awenapi.com.cn'&&url.pathname.includes('windows-latest'))return fetch('http://127.0.0.1:'+port+(url.hostname==='awenapi.com.cn'?'/windows-latest':url.pathname),{method:request.method,headers:request.headers,body:request.method==='GET'?undefined:await request.arrayBuffer()});return net.fetch(request,{bypassCustomProtocolHandlers:true});});},port);
 const page=await app.firstWindow();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
 const invoke=(method,input)=>page.evaluate(({method,input})=>window.startideDesktop.invoke(method,input),{method,input});
 await page.getByRole('button',{name:'同意并继续'}).click();
 await invoke('saveProvider',{name:'电脑操作测试',kind:'openai',baseUrl:'https://fixtures.startide.test/v1',apiKey:'fake-local-key',models:['test-vision']});await page.reload();
 await page.getByRole('button',{name:'此计算机',exact:true}).click();await page.getByRole('button',{name:'允许操作',exact:true}).click();assert.equal((await invoke('computer.status')).enabled,true);
 await page.getByRole('button',{name:'工具执行权限'}).click();await page.getByRole('menuitemradio',{name:/完全权限/}).click();await page.getByRole('button',{name:'确认启用'}).click();
 await page.locator('.desktop-editor textarea').fill('在电脑验证窗口输入文字并拖动绘图区，然后保存验证结果。');await page.getByRole('button',{name:'发送消息',exact:true}).click();
 await page.locator('.message.assistant').filter({hasText:'电脑操作测试完成'}).waitFor({timeout:60000});
 const result=await read('result.json');assert.equal(result.text,'StarTide 中文输入完成');assert.equal(result.dragged,true);assert.ok(screenshotSeen&&modelImages);assert.equal(toolNames.length,9);
 await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();});
 await page.getByRole('button',{name:'此计算机',exact:true}).click();assert.equal((await invoke('computer.status')).enabled,false);
 await page.locator('.sidebar-account').click();const profile=page.getByRole('dialog',{name:'我的',exact:true});await profile.getByRole('button',{name:/^API 接入/}).click();
 const providers=page.getByRole('dialog',{name:'API 接入',exact:true});await providers.waitFor();await providers.getByRole('button',{name:'添加接入',exact:true}).click();await providers.getByRole('heading',{name:'添加接入',exact:true}).waitFor();
 assert.equal(await providers.locator('.profile-top>span.icon-button').evaluate(element=>getComputedStyle(element).visibility),'hidden');
 await providers.getByRole('button',{name:'返回',exact:true}).click();await providers.getByRole('button',{name:'返回',exact:true}).click();
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());const close=page.getByRole('dialog',{name:'点击关闭按钮以后'});await close.waitFor();await page.screenshot({path:path.join(work,'close-dialog.png'),animations:'disabled'});
 await close.getByRole('button',{name:'取消',exact:true}).click();assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),true);
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await close.getByRole('checkbox').check();await close.getByRole('button',{name:'确定',exact:true}).click();
 await until(()=>app.evaluate(({BrowserWindow})=>!BrowserWindow.getAllWindows()[0].isVisible()));assert.equal((await invoke('desktop.behavior')).close,'background');
 await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();});await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await until(()=>app.evaluate(({BrowserWindow})=>!BrowserWindow.getAllWindows()[0].isVisible()));
 await invoke('desktop.behavior',{close:'ask'});await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();});
 await page.locator('.desktop-sidebar .new-chat').click();
 await page.locator('.workspace-chat-row').first().hover();await page.locator('.workspace-chat-more').first().click();await page.getByRole('menuitem',{name:'置顶会话',exact:true}).click();
 assert.equal(await page.locator('.workspace-pinned-label').evaluate(element=>getComputedStyle(element).fontSize),'14px');
 await page.screenshot({path:path.join(work,'home.png'),animations:'disabled'});
 const layout=await page.evaluate(()=>{const composer=document.querySelector('.composer').getBoundingClientRect(),main=document.querySelector('main').getBoundingClientRect(),toggle=document.querySelector('.desktop-search-toggle');return {left:composer.left-main.left,right:main.right-composer.right,width:composer.width,globeText:toggle.textContent};});assert.ok(layout.left>=30&&layout.right>=30);assert.equal(layout.globeText,'');
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(work,'verification.json'),JSON.stringify({work,actualMouseKeyboardDrag:true,actualScreenshotPassedToModel:true,toolNames,result,closeChoiceRemembered:true,apiPageNavigatesAndAdds:true,layout,errors},null,2));console.log('COMPUTER_VERIFICATION_PASS '+work);
}catch(error){if(app){const page=await app.firstWindow().catch(()=>null);if(page){await page.screenshot({path:path.join(work,'failure.png')}).catch(()=>{});console.log((await page.locator('body').innerText().catch(()=>'' )).slice(-2000));}}throw error;}
finally{await app?.evaluate(({app})=>app.exit(0)).catch(()=>{});await app?.close().catch(()=>{});pad.kill();server.close();}
