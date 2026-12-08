import {_electron as electron} from 'playwright-core';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
const work=path.resolve('../desktop-1.0.12-verification-'+Date.now());
await fs.mkdir(work,{recursive:true});
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
const payload=Buffer.concat([Buffer.from('MZ'),Buffer.alloc(16384,65)]);
const manifest={platform:'win32-x64',latestCode:43,latestName:'1.0.13',url:'https://fixtures.startide.test/next.exe',sha256:crypto.createHash('sha256').update(payload).digest('hex'),size:payload.length,notes:['验证下载']};
const requests=[],premature=[];let held;
const send=(response,text,end=true)=>{response.write('data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:end?'stop':null}]})+'\n\n');if(end){response.write('data: [DONE]\n\n');response.end();}};
const server=createServer(async(req,res)=>{
 if(req.url.startsWith('/windows-latest.json')){res.setHeader('content-type','application/json');res.end(JSON.stringify(manifest));return;}
 if(req.url==='/next.exe'){res.setHeader('content-type','application/octet-stream');for(let offset=0;offset<payload.length;offset+=2048){res.write(payload.subarray(offset,offset+2048));await new Promise(resolve=>setTimeout(resolve,40));}res.end();return;}
 const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
 if(req.url==='/v1/images/generations'){requests.push({image:body});res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{b64_json:png}]}));return;}
 if(req.url!=='/v1/chat/completions'){res.writeHead(404);res.end();return;}
 const text=body.messages?.filter(message=>message.role==='user').at(-1)?.content||'';
 if(body.stream===false){res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:'验证会话'}}]}));return;}
 requests.push({text});res.setHeader('content-type','text/event-stream');
 if(text==='第一条任务'){held=res;res.on('close',()=>{if(!res.writableEnded)premature.push(text);});send(res,'第一条回答的开始。',false);return;}
 send(res,'完成：'+text);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=server.address().port;
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_CLOSE_PROMPT:'1',STARTIDE_TEST_PROFILE:path.join(work,'profile')};delete env.ELECTRON_RUN_AS_NODE;
const application=await electron.launch(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE,env}:{args:['.'],cwd:process.cwd(),env});
const results=[],errors=[];
try{
 await application.evaluate(({session,net,dialog},port)=>{
  global.__closeReplies=[0,2,1];global.__closePrompts=[];
  dialog.showMessageBox=async(_window,options)=>{global.__closePrompts.push(options);return {response:global.__closeReplies.shift()??1};};
  session.defaultSession.protocol.handle('https',async request=>{
   const url=new URL(request.url);
   if(url.hostname==='fixtures.startide.test'||url.hostname==='awenapi.com.cn'&&url.pathname.includes('windows-latest.json'))return fetch('http://127.0.0.1:'+port+(url.hostname==='awenapi.com.cn'?'/windows-latest.json':url.pathname)+url.search,{method:request.method,headers:request.headers,body:request.method==='GET'?undefined:await request.arrayBuffer()});
   return net.fetch(request,{bypassCustomProtocolHandlers:true});
  });
 },port);
 const page=await application.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',error=>{errors.push(error.message);console.log('PAGE_ERROR',error.message);});
 const invoke=(method,input)=>page.evaluate(({method,input})=>window.startideDesktop.invoke(method,input),{method,input});
 await page.getByRole('button',{name:'同意并继续'}).click();
 const {provider}=await invoke('saveProvider',{name:'本地功能验证',kind:'openai',baseUrl:'https://fixtures.startide.test/v1',apiKey:'fake-local-test-key',models:['test-chat','gpt-image-test']});
 await page.reload();await page.locator('.desktop-editor textarea').waitFor();
 assert.equal(await page.locator('.desktop-editor textarea').evaluate(element=>getComputedStyle(element).fontSize),'18px');
 await page.locator('.sidebar-account').click();await page.getByRole('button',{name:/字体大小/}).click();
 const font=page.getByRole('dialog',{name:'字体大小',exact:true}),range=font.getByRole('slider',{name:'字体大小'});
 const sizes=[];
 for(const name of ['特小','小','标准','大','特大','超大']){
  await font.getByRole('button',{name,exact:true}).click();
  sizes.push(await page.locator('.desktop-editor textarea').evaluate(element=>parseFloat(getComputedStyle(element).fontSize)));
 }
 assert.deepEqual(sizes,[14,16,18,20,22,24]);
 await range.focus();await range.press('Home');
 await page.waitForFunction(()=>localStorage.getItem('startide-font')==='xs');
 await range.press('End');await page.waitForFunction(()=>localStorage.getItem('startide-font')==='xxl');
 await page.screenshot({path:path.join(work,'font-settings.png'),animations:'disabled'});
 await page.keyboard.press('Escape');await page.keyboard.press('Escape');await page.reload();
 assert.equal(await page.locator('.desktop-editor textarea').evaluate(element=>getComputedStyle(element).fontSize),'24px');
 const now=Date.now();
 await invoke('saveHistory',{history:{version:1,chats:[{id:'font-chat',title:'侧栏会话字号验证',titleSource:'manual',updatedAt:now,model:'test-chat',provider:provider.id,messages:[{id:'font-user',role:'user',content:'预览字号',createdAt:now}]}]}});
 await page.reload();assert.equal(await page.locator('.workspace-chat').first().evaluate(element=>getComputedStyle(element).fontSize),'17px');
 await page.locator('.sidebar-account').click();await page.getByRole('button',{name:/字体大小/}).click();await font.getByRole('button',{name:'标准',exact:true}).click();await page.keyboard.press('Escape');await page.keyboard.press('Escape');
 results.push('六档字号实际改变输入框，键盘滑块和侧栏字号生效，重启保留');
 await page.getByRole('button',{name:'工具执行权限'}).click();await page.getByRole('menuitemradio',{name:/完全权限/}).click();
 const warning=page.getByRole('alertdialog',{name:'启用完全权限？'});
 await warning.waitFor();assert.notEqual(await page.evaluate(()=>localStorage.getItem('startide-permission')),'full');
 await warning.getByRole('button',{name:'取消',exact:true}).click();assert.match(await page.getByRole('button',{name:'工具执行权限'}).innerText(),/工作区内修改/);
 await page.getByRole('button',{name:'工具执行权限'}).click();await page.getByRole('menuitemradio',{name:/完全权限/}).click();
 await page.screenshot({path:path.join(work,'permission-warning.png'),animations:'disabled'});await warning.getByRole('button',{name:'确认启用'}).click();
 await page.waitForFunction(()=>localStorage.getItem('startide-permission')==='full');
 results.push('完全权限先确认，取消不生效，确认后保存');
 const search=page.locator('.desktop-search-toggle'),model=page.locator('.desktop-model-select');await search.click();assert.equal(await search.getAttribute('aria-pressed'),'true');assert.ok((await search.boundingBox()).x+(await search.boundingBox()).width<=(await model.boundingBox()).x+1);await search.click();
 await page.getByRole('button',{name:'图像创作',exact:true}).click();
 await page.locator('.desktop-editor textarea').fill('帮我画个小猫');await page.getByRole('button',{name:'发送消息',exact:true}).click();
 await page.locator('.draw-result img').waitFor();assert.ok(requests.some(item=>item.image?.prompt==='帮我画个小猫'));
 await page.screenshot({path:path.join(work,'drawing.png'),animations:'disabled'});
 await page.getByRole('button',{name:'图像创作',exact:true}).click();await page.locator('.desktop-sidebar .new-chat').click();
 results.push('画图直接入口完成生图请求与图片显示，联网开关紧挨模型');
 const input=page.locator('.desktop-editor textarea');await input.fill('第一条任务');await input.press('Enter');
 await page.locator('.message.assistant').filter({hasText:'第一条回答的开始'}).waitFor();
 const originalChat=(await invoke('loadHistory')).history.chats.find(chat=>chat.messages.some(message=>message.content==='第一条任务'));
 await input.fill('第二条任务');await page.getByRole('button',{name:'加入发送队列'}).click();await input.fill('第三条任务');await input.press('Enter');
 await page.getByLabel('待发送消息',{exact:true}).waitFor();assert.equal(await page.getByLabel('待发送消息',{exact:true}).locator('li').count(),2);
 assert.deepEqual(requests.filter(item=>item.text?.endsWith('条任务')).map(item=>item.text),['第一条任务']);assert.deepEqual(premature,[]);
 await page.getByRole('button',{name:'重启并更新',exact:true}).waitFor();
 await page.getByRole('button',{name:'重启并更新',exact:true}).click();await page.getByText('更新将中断当前任务',{exact:true}).waitFor();
 await page.screenshot({path:path.join(work,'update-task-warning.png'),animations:'disabled'});await page.getByRole('alertdialog').getByRole('button',{name:'取消',exact:true}).click();
 assert.deepEqual(premature,[]);assert.equal(await page.getByLabel('待发送消息',{exact:true}).locator('li').count(),2);
 results.push('后台自动下载与校验成功，左下角可安装，运行中更新先提醒且取消不中断任务');
 await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
 const closeDialog=page.getByRole('dialog',{name:'点击关闭按钮以后'});await closeDialog.waitFor();await closeDialog.getByRole('button',{name:'确定',exact:true}).click();await page.waitForTimeout(150);assert.equal(await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false);assert.deepEqual(premature,[]);
 await application.evaluate(({BrowserWindow,Tray})=>{const window=BrowserWindow.getAllWindows()[0];window.show();window.focus();});
 await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await closeDialog.waitFor();await closeDialog.getByRole('button',{name:'取消',exact:true}).click();await page.waitForTimeout(150);
 assert.equal(await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),true);
 assert.equal(await closeDialog.count(),0);
 results.push('点叉可选后台运行或完全退出，后台任务继续，取消关闭保留窗口');
 await page.getByRole('button',{name:'取消待发送消息 2'}).click();await input.fill('第四条任务');await page.getByRole('button',{name:'加入发送队列'}).click();
 send(held,'第一条回答的结尾。');await page.locator('.message.assistant').filter({hasText:'完成：第四条任务'}).waitFor();
 assert.deepEqual(requests.filter(item=>item.text?.endsWith('条任务')).map(item=>item.text),['第一条任务','第二条任务','第四条任务']);assert.deepEqual(premature,[]);
 assert.equal(await page.getByLabel('待发送消息',{exact:true}).count(),0);
 await page.screenshot({path:path.join(work,'queued-conversation.png'),animations:'disabled'});
 results.push('回复不中断，后续消息按顺序发送，单条待发送消息可取消');
 await application.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setSize(...size),[900,640]);
 await page.waitForTimeout(150);
 const layout=await page.evaluate(()=>({width:innerWidth,scroll:document.body.scrollWidth,editor:document.querySelector('.composer').getBoundingClientRect().toJSON()}));assert.equal(layout.width,layout.scroll);assert.ok(layout.editor.right<=layout.width);
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(work,'verification.json'),JSON.stringify({time:new Date().toISOString(),results,errors,premature,work},null,2));
 console.log(JSON.stringify({results,errors,premature,work},null,2));
}catch(error){const page=await application.firstWindow();await page.screenshot({path:path.join(work,'failure.png')});console.log((await page.locator('body').innerText()).slice(-3500));throw error;}
finally{held?.end();await application.evaluate(()=>{global.__closeReplies=[1];}).catch(()=>{});await application.close();server.close();console.log('REVISION_VERIFICATION_DIR '+work);}
