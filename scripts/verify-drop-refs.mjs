// 1.0.38 验收：文件夹/文件作为「路径引用」进入输入框（仿 DeepSeek），Office/未知后缀文本可读取，二进制改为引用；
// 工作区外引用的路径模型可只读访问。用资源管理器同款剪贴板（CF_HDROP）粘贴，与拖入走同一条处理逻辑。
import {_electron as electron} from 'playwright-core';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
const work=path.resolve('../drop-refs-verification-'+Date.now());await fs.mkdir(work,{recursive:true});
const ws=path.join(work,'项目'),tools=path.join(ws,'.cage-tools'),outside=path.join(work,'外部资料');
await fs.mkdir(tools,{recursive:true});await fs.mkdir(outside,{recursive:true});
await fs.writeFile(path.join(tools,'readme.txt'),'cage');await fs.writeFile(path.join(outside,'说明.txt'),'工作区外的内容 OUTSIDE-OK');
const xlsx=new JSZip();
xlsx.file('xl/workbook.xml','<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="销量" sheetId="1"/></sheets></workbook>');
xlsx.file('xl/sharedStrings.xml','<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>城市</t></si><si><t>长春</t></si></sst>');
xlsx.file('xl/worksheets/sheet1.xml','<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>数量</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2"><v>42</v></c></row></sheetData></worksheet>');
await fs.writeFile(path.join(ws,'表格.xlsx'),await xlsx.generateAsync({type:'nodebuffer'}));
const pptx=new JSZip();
pptx.file('ppt/slides/slide1.xml','<?xml version="1.0"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>第一页标题</a:t></a:r></a:p></p:sld>');
pptx.file('ppt/slides/slide2.xml','<?xml version="1.0"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>第二页</a:t></a:r><a:r><a:t>要点</a:t></a:r></a:p></p:sld>');
await fs.writeFile(path.join(ws,'演示.pptx'),await pptx.generateAsync({type:'nodebuffer'}));
await fs.writeFile(path.join(ws,'笔记.foo'),'未知后缀的纯文本 FOO-OK');
await fs.writeFile(path.join(ws,'包.zip'),await new JSZip().file('a.txt','x').generateAsync({type:'nodebuffer'}));
const requests=[];
const server=createServer(async(req,res)=>{
 const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
 if(body.stream===false){res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:'标题'}}]}));return;}
 requests.push(body);res.writeHead(200,{'content-type':'text/event-stream'});
 if(requests.length===1)res.write('data: '+JSON.stringify({choices:[{delta:{tool_calls:[{index:0,id:'call1',type:'function',function:{name:'workspace_read',arguments:JSON.stringify({path:path.join(outside,'说明.txt')})}}]},finish_reason:'tool_calls'}]})+'\n\n');
 else res.write('data: '+JSON.stringify({choices:[{delta:{content:'读到了'},finish_reason:'stop'}]})+'\n\n');
 res.end('data: [DONE]\n\n');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_CLOSE_PROMPT:'1',STARTIDE_TEST_PROFILE:path.join(work,'profile')};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE,env}:{args:['.'],cwd:process.cwd(),env});
const copy=(...paths)=>execFileSync('powershell.exe',['-NoProfile','-STA','-Command','Set-Clipboard -LiteralPath ($env:ST_PATHS -split "\\|")'],{env:{...process.env,ST_PATHS:paths.join('|')}});
const results={};
try{
 await app.evaluate(({session},{port})=>{session.defaultSession.protocol.handle('https',async request=>{const url=new URL(request.url);if(url.hostname==='fixtures.startide.test')return fetch('http://127.0.0.1:'+port+url.pathname+url.search,{method:request.method,headers:request.headers,body:request.method==='GET'?undefined:await request.arrayBuffer(),duplex:'half'});return fetch(request);});},{port});
 const page=await app.firstWindow();page.setDefaultTimeout(20000);
 const invoke=(method,input)=>page.evaluate(({method,input})=>window.startideDesktop.invoke(method,input),{method,input});
 await page.getByRole('button',{name:'同意并继续'}).click();
 await invoke('saveProvider',{name:'测试',kind:'openai',baseUrl:'https://fixtures.startide.test/v1',apiKey:'fake-local-key',models:['deepseek-flash']});
 const {workspace}=await invoke('workspace.addPath',{path:ws});
 await page.evaluate(id=>localStorage.setItem('startide-workspace',id),workspace.id);
 await page.reload();const box=page.locator('.desktop-editor textarea');await box.waitFor();
 // 1) 工作区内的文件夹 → 「.cage-tools/」；工作区外的文件夹 → 「外部资料/」
 copy(tools);await box.click();await page.keyboard.press('Control+V');
 await page.locator('.composer-ref',{hasText:'.cage-tools/'}).waitFor();
 copy(outside);await box.click();await page.keyboard.press('Control+V');
 await page.locator('.composer-ref',{hasText:'外部资料/'}).waitFor();
 // 2) 文件：xlsx / pptx / 未知后缀文本 读成附件；zip 变成路径引用
 copy(path.join(ws,'表格.xlsx'),path.join(ws,'演示.pptx'),path.join(ws,'笔记.foo'),path.join(ws,'包.zip'));await box.click();await page.keyboard.press('Control+V');
 await page.waitForFunction(()=>document.querySelectorAll('.attachment-open').length===3);
 await page.locator('.composer-ref',{hasText:'包.zip'}).waitFor();
 results.chips=await page.locator('.composer-refs .composer-ref').allInnerTexts();
 results.attachments=await page.locator('.attachment-open').allInnerTexts();
 await page.locator('.composer-zone, .desktop-composer').first().screenshot({path:path.join(work,'composer.png')}).catch(()=>{});
 await page.screenshot({path:path.join(work,'window.png')});
 // 3) 退格：输入框为空时删掉最后一个引用
 await box.click();await page.keyboard.press('Backspace');
 await page.waitForFunction(()=>document.querySelectorAll('.composer-refs .composer-ref').length===2);
 copy(path.join(ws,'包.zip'));await box.click();await page.keyboard.press('Control+V');await page.locator('.composer-ref',{hasText:'包.zip'}).waitFor();
 // 4) 发送：请求里有完整路径与抽出的文字；模型可只读工作区外的引用目录
 await box.fill('看看这些');await page.getByRole('button',{name:'发送消息',exact:true}).click();
 const approve=page.getByRole('button',{name:/允许|批准|同意/}).first();
 await Promise.race([page.waitForFunction(()=>document.querySelector('.message.assistant .message-content')?.innerText.includes('读到了'),null,{timeout:20000}),approve.waitFor({timeout:20000}).then(()=>{results.askedApproval=true;})]);
 if(results.askedApproval)throw new Error('工作区外的引用路径读取弹出了确认框');
 const first=requests[0].messages.findLast(m=>m.role==='user');const text=typeof first.content==='string'?first.content:first.content.map(p=>p.text||'').join('');
 for(const want of ['<referenced_paths>',tools,outside,path.join(ws,'包.zip'),'城市\t数量','长春\t\t42','## 第 1 页','第一页标题','第二页要点','FOO-OK'])assert.ok(text.includes(want),'请求里缺少：'+want);
 const toolResult=requests[1].messages.find(m=>m.role==='tool');assert.match(String(toolResult?.content),/OUTSIDE-OK/,'模型应能读取工作区外的引用目录');
 results.sentChips=await page.locator('.sent-refs .composer-ref').allInnerTexts();
 assert.deepEqual(results.sentChips,['.cage-tools/','外部资料/','包.zip']);
 results.ok=true;
}finally{
 await fs.writeFile(path.join(work,'results.json'),JSON.stringify(results,null,1));
 await app.close().catch(()=>{});server.close();
 console.log(JSON.stringify(results,null,1));console.log('输出目录',work);
}
