import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {createServer} from 'vite';

const output=process.argv[2];
const cacheDir=await mkdtemp(path.join(tmpdir(),'startide-ui-f-'));
const server=await createServer({configLoader:'runner',cacheDir,server:{host:'127.0.0.1',port:0},logLevel:'error'});
let browser;
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const activity=(p,name)=>button(p.getByRole('navigation',{name:'主导航'}),name).click();
async function shot(p,name){
 await p.evaluate(()=>document.fonts.ready);
 if(output){
  const theme=await p.locator('html').getAttribute('data-theme');
  await p.screenshot({path:path.join(output,name+'-'+(theme==='light'?'浅色':'深色')+'-'+p.viewportSize().width+'px.png'),animations:'disabled'});
 }
}
async function dropdown(p,label,file,scope=p){
 const trigger=scope.locator('button.debug-select-trigger').and(scope.getByRole('button',{name:label,exact:true}));
 await trigger.scrollIntoViewIfNeeded();
 await trigger.click();
 const list=p.getByRole('listbox',{name:label,exact:true});
 await list.getByRole('option').first().waitFor();
 const geometry=await trigger.evaluate(el=>{
  const panel=el.nextElementSibling,box=panel.getBoundingClientRect();
  const dialog=el.closest('dialog,[role="dialog"]')?.getBoundingClientRect();
  const options=panel.querySelectorAll('[role=option]');
  const selected=panel.querySelector('[aria-selected=true]');
  const r=panel.querySelector('[role=listbox]').getBoundingClientRect();
  return {contained:box.left>=Math.max(0,dialog?.left??0)-1&&box.right<=Math.min(innerWidth,dialog?.right??innerWidth)+1&&
   box.top>=Math.max(0,dialog?.top??0)-1&&box.bottom<=Math.min(innerHeight,dialog?.bottom??innerHeight)+1,
   visible:panel.contains(document.elementFromPoint(r.x+r.width/2,r.y+Math.min(8,r.height/2))),count:options.length,
   selected:selected?.textContent,search:!!panel.querySelector('[role=combobox]')};
 });
 assert.ok(geometry.contained&&geometry.visible,file+' 弹层超出边界或被遮挡 '+JSON.stringify(geometry));
 assert.equal(geometry.search,geometry.count>=6,file+' 搜索框');
 const original=list.locator('[aria-selected=true]'),alternative=list.locator('button:not([disabled])[aria-selected=false]').first();
 const originalId=await original.getAttribute('data-value'),other=await alternative.count()?await alternative.getAttribute('data-value'):null;
 await shot(p,file);
 await p.keyboard.press('Escape');
 assert.equal(await trigger.getAttribute('aria-expanded'),'false',file);
 assert.equal(await trigger.evaluate(el=>el===document.activeElement),true,file+' 焦点应返回');
 if(other!==null){
  await trigger.click();await list.locator('[data-value='+JSON.stringify(other)+']').click();
  await trigger.click();assert.equal(await original.getAttribute('data-value'),other,file+' 变更选项');
  await list.locator('[data-value='+JSON.stringify(originalId)+']').click();
 }
}
async function composer(p){
 const banner=p.locator('.demo-banner');
 assert.equal(await banner.evaluate(el=>getComputedStyle(el).fontSize),'14px');
 const tiers=await banner.evaluate(el=>{
  const root=document.documentElement,original=root.dataset.font;
  try{return ['xs','xxl'].map(font=>{root.dataset.font=font;return parseFloat(getComputedStyle(el).fontSize);});}
  finally{if(original)root.dataset.font=original;else delete root.dataset.font;}
 });
 assert.equal(tiers[0],12);assert.ok(Math.abs(tiers[1]-24*14/18)<.01);
 await shot(p,'02-演示提示条');
 await p.locator('.workspace-chat').filter({hasText:'控制理论讲义'}).first().click();
 await p.locator('a.doc-citation').first().waitFor();
 const bar=p.locator('.desktop-composer-toolbar'),computer=button(bar,'运行位置：此计算机'),search=button(bar,'联网搜索');
 const permission=button(bar,'工具执行权限');
 async function mode(id,name){
  await permission.click();await p.getByRole('menuitemradio',{name:new RegExp('^'+name)}).click();
  if(id==='full')await button(p.getByRole('alertdialog'),'确认启用').click();
  await p.waitForFunction(id=>localStorage.getItem('startide-permission')===id,id);
 }
 async function toggleComputer(on){
  await computer.click();
  if(on)await button(p.getByRole('dialog',{name:'允许操作此计算机？'}),'允许操作').click();
  await p.waitForFunction(on=>document.querySelector('.computer-access')?.getAttribute('aria-pressed')===String(on),on);
 }
 const measure=()=>bar.evaluate(el=>{
  const rect=node=>{const r=node.getBoundingClientRect();return [r.y,r.height];};
  const buttons=[...el.querySelectorAll('button')].filter(b=>b.getBoundingClientRect().width);
  return {composer:rect(el.closest('.composer-pill')),toolbar:rect(el),input:rect(el.closest('.composer-pill').querySelector('textarea')),buttons:[...new Set(buttons.map(b=>b.getBoundingClientRect().height))]};
 });
 await mode('ask','询问');
 if(await search.getAttribute('aria-pressed')==='true')await search.click();
 const initial=await measure();
 assert.deepEqual(initial.buttons,[28],'工具栏按钮应等高');
 const same=async label=>assert.deepEqual(await measure(),initial,label);
 assert.ok(initial.composer[0]>p.viewportSize().height*.7,'输入框应处于对话底部');
 await shot(p,'05-工具栏-全部关闭');
 await toggleComputer(true);await same('单独开启电脑控制');
 assert.equal(await computer.locator('i').evaluate(el=>getComputedStyle(el).position),'absolute');
 await toggleComputer(false);await same('关闭电脑控制');
 await mode('workspace','工作区');await same('工作区权限');
 await mode('full','完全权限');await same('单独开启完全权限');
 assert.equal(await permission.evaluate(el=>getComputedStyle(el,'::after').position),'absolute');
 await toggleComputer(true);await same('电脑控制和完全权限同时开启');
 await shot(p,'06-工具栏-电脑控制和完全权限');
 await search.click();assert.equal(await search.getAttribute('aria-pressed'),'true');await same('开启联网搜索');
 await search.click();await same('关闭联网搜索');
 await mode('ask','询问');await toggleComputer(false);await same('恢复全部关闭');
 console.log('输入框、工具栏、编辑区与按钮实测（纵坐标、高度，单位 px）',JSON.stringify(initial));
}
async function debugSetup(p){
 await activity(p,'自动调试');
 await p.getByRole('button',{name:/新建调试任务/}).click();
 const dialog=p.locator('dialog[open]');
 await dialog.getByText(/识别为「Keil MDK/).waitFor();
 const gap=await button(dialog,'工作区').evaluate(el=>{
  const wrap=el.closest('.debug-select'),next=wrap.nextElementSibling;
  return next.getBoundingClientRect().top-wrap.getBoundingClientRect().bottom;
 });
 assert.equal(gap,13,'工作区到下一标题的实际间距');
 await shot(p,'01-新建自动调试');
 const serial=button(dialog.locator('.observe-methods'),'串口');
 if(await serial.getAttribute('aria-pressed')==='true')await serial.click();
 await serial.click();
 await dropdown(p,'串口','07-自动调试-串口',dialog);
 await dialog.getByRole('radio',{name:'多模型协作'}).click();
 await dropdown(p,'最大并行数','20-自动调试协作配置-最大并行数',dialog);
}
async function consoleLayout(p){
 const preview=p.locator('.debug-console-preview');
 await preview.waitFor();
 const checks=await preview.evaluate(el=>{
  const toggle=el.closest('button'),box=toggle.getBoundingClientRect(),column=document.querySelector('.messages'),m=column.getBoundingClientRect(),s=getComputedStyle(column);
  const style=getComputedStyle(el);
  return {edges:[box.left-(m.left+parseFloat(s.paddingLeft)),box.right-(m.right-parseFloat(s.paddingRight))],
   border:getComputedStyle(toggle.closest('.debug-console')).borderTopWidth,radius:getComputedStyle(toggle).borderRadius,
   font:style.fontSize,weight:style.fontWeight,family:style.fontFamily,bodyFamily:getComputedStyle(toggle).fontFamily,
   color:style.color,wantedColor:getComputedStyle(toggle).color};
 });
 assert.ok(checks.edges.every(d=>Math.abs(d)<=1),'控制台与消息列左右边缘 '+JSON.stringify(checks));
 assert.equal(checks.border,'0px');assert.ok(parseFloat(checks.radius)>0);assert.equal(checks.font,'14px');
 assert.equal(checks.weight,'400');assert.equal(checks.family,checks.bodyFamily);assert.equal(checks.color,checks.wantedColor);
 return preview;
}
async function debugRun(p){
 await activity(p,'自动调试');
 const preview=await consoleLayout(p);
 assert.match(await preview.innerText(),/^· \d+ 条记录$/);
 const input=p.getByRole('textbox',{name:'消息内容'});
 await input.fill('请再检查一轮 OLED 显示和串口读数。');await input.press('Enter');
 await p.waitForFunction(()=>document.querySelector('.debug-overall')?.textContent.includes('RUNNING')&&/用时 6\.2 秒|下载 18\.4 KB|已打开 COM5|OLED init ret=-1/.test(document.querySelector('.debug-console-preview')?.textContent||''),null,{timeout:25000});
 await consoleLayout(p);await shot(p,'03-控制台-任务进行中');
 const upload=p.locator('.phone-upload input[type=file]');await upload.waitFor({state:'attached',timeout:35000});
 // 用当前演示任务已有的证据图回复演示请求，经过与用户相同的上传、提交和验收流程。
 const imageData=await p.locator('.debug-evidence img').first().getAttribute('src');
 assert.match(imageData,/^data:image\/png;base64,/);
 await upload.setInputFiles({name:'OLED-演示.png',mimeType:'image/png',buffer:Buffer.from(imageData.split(',')[1],'base64')});
 await button(p,'提交照片').click();
 const choice=button(p,'屏幕有没有闪');await choice.waitFor({timeout:30000});
 const phone=p.locator('.phone-tool').filter({has:choice});
 for(const step of await phone.getByRole('checkbox').all())await step.check();
 await phone.getByRole('spinbutton',{name:'VCC 电压'}).fill('3.3');
 await dropdown(p,'屏幕有没有闪','14-手机请求-枚举选项',phone);
 await choice.click();await p.getByRole('option',{name:'不闪',exact:true}).click();
 await button(phone,'做好了').click();
 await p.locator('.desktop-stop').waitFor({state:'hidden',timeout:30000});
 await p.waitForFunction(()=>/^· \d+ 条记录$/.test(document.querySelector('.debug-console-preview')?.textContent||''));
 await consoleLayout(p);await shot(p,'04-控制台-任务结束后');
 console.log('自动调试实际完成',await preview.innerText());
}
async function team(p){
 await activity(p,'多模型协作');await button(p,'编辑协作配置').click();
 await button(p,'以此配置新建对话').click();
 const d=p.getByRole('dialog',{name:'协作配置'});await dropdown(p,'最大并行数','08-协作配置-最大并行数',d);
 await button(d,'以此配置新建对话').click();
 await dropdown(p,'并行上限','09-协作面板-并行上限',p.locator('.team-monitor'));
}
async function profile(p){
 await activity(p,'设置');
 await dropdown(p,'关闭窗口时','10-设置-关闭窗口时');
 await p.getByRole('button',{name:/上下文压缩/}).first().click();
 await dropdown(p,'自动压缩触发阈值','11-上下文压缩-触发阈值');
 await dropdown(p,'至少保留最近消息原文','12-上下文压缩-最近原文');
}
async function documentPage(p){
 await p.locator('.workspace-chat').filter({hasText:'控制理论讲义'}).first().click();
 await p.locator('a.doc-citation').first().click();
 await p.locator('.doc-page-text').waitFor();
 await dropdown(p,'预览文档','13-文档页预览-文档');
}
async function plugins(p){
 await activity(p,'插件市场');
 const market=p.getByRole('dialog',{name:'插件市场'});
 await market.locator('.appearance-install-options summary').click();
 await dropdown(p,'外观插件安装源','18-外观插件-安装源',market);
 // 扩展自定义字段只有在插件提供枚举声明时才存在。通过演示宿主事件交给正式配置界面渲染。
 await p.evaluate(async()=>{
  const {demoHostEmit}=await import('/src/demoHost.ts');
  demoHostEmit('appearance',{enabled:false,activeId:'demo.palette',plugins:[{id:'demo.palette',name:'工作台配色',description:'界面配色演示',version:'1.0.0'}],
   settings:{strength:55,blur:0,panelOpacity:90,watermark:'',watermarkOpacity:15,introEnabled:false,introDuration:8,sound:false,veil:0},
   options:[{key:'palette',label:'配色方案',group:'配色',type:'select',default:'ocean',choices:[{value:'ocean',label:'海蓝'},{value:'forest',label:'松绿'},{value:'amber',label:'琥珀'}]}]});
 });
 await market.locator('.appearance-market .plugin-configure').click();
 await dropdown(p,'配色方案','19-外观包自定义选项-配色方案',p.getByRole('dialog',{name:'配置外观插件'}));
 await button(p,'关闭外观设置').click();
 await market.locator('.add-plugin-main').click();
 await dropdown(p,'插件安装源','15-添加插件-安装源',p.getByRole('dialog',{name:'添加插件'}));
 await button(p,'关闭添加插件').click();
 await button(market,'更多添加方式').click();await button(market,'连接 MCP 服务').click();
 const editor=p.getByRole('dialog',{name:'配置 MCP 插件'});
 await dropdown(p,'连接方式','16-MCP配置-连接方式',editor);
 await dropdown(p,'工具执行权限','17-MCP配置-执行权限',editor);
}
async function narrow(p){
 await activity(p,'自动调试');await consoleLayout(p);
 await shot(p,'21-自动调试-窄窗');
}
const scenes={composer,debugSetup,team,profile,documentPage,plugins,debugRun};
try{
 await server.listen();
 const executablePath=process.env.CHROMIUM_PATH||[chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(existsSync);
 browser=await chromium.launch({executablePath,args:['--no-sandbox','--disable-dev-shm-usage']});
 if(output)await mkdir(output,{recursive:true});
 const failures=[];
 async function run(name,fn,theme,width=1440){
  const p=await browser.newPage({viewport:{width,height:900},colorScheme:theme});
  try{
   p.setDefaultTimeout(6000);
   await p.addInitScript(theme=>{
    localStorage.setItem('startide-consent','2026-12-01');localStorage.setItem('startide-workspace','demo-ws');localStorage.setItem('startide-theme',theme);
   },theme);
   await p.goto(server.resolvedUrls.local[0]+'?demo=1&seed=1',{waitUntil:'domcontentloaded',timeout:30000});
   const input=p.locator('.desktop-editor textarea');await input.waitFor({timeout:30000});
   assert.equal(await input.evaluate(el=>getComputedStyle(el).fontSize),'18px');
   await fn(p);console.log('通过',theme,width,name);
  }catch(err){
   failures.push(name+'/'+theme+': '+err.message);
   console.error('失败',name,theme,err.message);
  }finally{await p.close();}
 }
 for(const theme of ['light','dark'])for(const [name,fn] of Object.entries(scenes))await run(name,fn,theme);
 await run('narrow',narrow,'light',900);
 assert.deepEqual(failures,[]);console.log('通过 15 组界面验收，覆盖 13 处下拉与自动调试内复用的协作配置。');
}finally{
 await browser?.close();await server.close();await rm(cacheDir,{recursive:true,force:true});
}
