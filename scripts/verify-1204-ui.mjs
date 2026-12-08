import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {createServer} from 'vite';

const cacheDir=await mkdtemp(path.join(tmpdir(),'startide-ui-'));
const server=await createServer({configLoader:'runner',cacheDir,server:{host:'127.0.0.1',port:0},logLevel:'error'});
let browser;
try {
 await server.listen();
 const executablePath=process.env.CHROMIUM_PATH||[chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(existsSync);
 browser=await chromium.launch({executablePath,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.addInitScript(()=>{localStorage.setItem('startide-consent','2026-12-01');localStorage.setItem('startide-workspace','demo-ws');});
 await page.goto(server.resolvedUrls.local[0]+'?demo=1&seed=1');await page.locator('.status-light').first().waitFor();
 for(const theme of ['dark','light']){
  const lamps=await page.evaluate(theme=>{
   document.documentElement.dataset.theme=theme;
   return ['green','blue'].map(color=>{
    const sample=document.querySelector('.status-light').cloneNode();sample.className='status-light '+(sample.className.includes('status-light-')?'status-light-':'')+color;
    document.body.append(sample);
    const ref=document.createElement('span');ref.style.backgroundColor=color==='green'?'var(--instrument-green)':'var(--accent)';sample.append(ref);
    const result={color,actual:getComputedStyle(sample).backgroundColor,expected:getComputedStyle(ref).backgroundColor,ring:getComputedStyle(sample).boxShadow};
    sample.remove();return result;
   });
  },theme);
  for(const lamp of lamps){assert.equal(lamp.actual,lamp.expected,theme+' '+lamp.color+' 灯芯');assert.doesNotMatch(lamp.ring,/^none$|rgba\(0, 0, 0, 0\)/);}
 }
 console.log('深浅两套主题的绿蓝灯芯与外圈通过');
 const output=process.argv[2];
 if(output)await mkdir(output,{recursive:true});
 async function shot(p,name){
  if(output&&([900,1440].includes(p.viewportSize().width)||name.startsWith('工具栏'))){await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});}
 }
 const box=locator=>locator.boundingBox();
 async function aligned(left,right){
  const [a,b]=await Promise.all([box(left),box(right)]);
  assert.ok(a&&b&&Math.abs(a.y-b.y)<=1&&Math.abs(a.height-b.height)<=1,'相邻标题未对齐 '+JSON.stringify([a,b]));
 }
 async function checkFooter(p,theme,width,snapshot=true){
  const strip=p.locator('.device-strip'),rail=p.locator('.rail-account');
  await strip.waitFor();
  const [bar,avatar]=await Promise.all([box(strip),box(rail.locator('.rail-avatar'))]);
  const clip={x:0,y:Math.floor(Math.min(bar.y,avatar.y)-2),width:Math.ceil(bar.x+bar.width),height:900-Math.floor(Math.min(bar.y,avatar.y)-2)};
  const png=await p.screenshot({clip,scale:'css',animations:'disabled'});
  const offsets=await strip.evaluate(async(el,{data,clip})=>{
   const img=await createImageBitmap(new Blob([Uint8Array.from(atob(data),ch=>ch.charCodeAt(0))],{type:'image/png'}));
   const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
   const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);img.close();
   const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
   const pixel=(x,y)=>{const i=(y*canvas.width+x)*4;return [pixels[i],pixels[i+1],pixels[i+2]];};
   return [...el.children].map(item=>{
    const lamp=item.querySelector('.status-light').getBoundingClientRect(),r=item.getBoundingClientRect();
    const left=Math.ceil(lamp.right+3),right=Math.ceil(r.right);
    const bg=pixel(left,Math.ceil(el.getBoundingClientRect().top-clip.y)+2);
    let top=Infinity,bottom=-Infinity;
    for(let y=Math.floor(el.getBoundingClientRect().top-clip.y)+3;y<canvas.height-2;y++)for(let x=left;x<right;x++){
     if(pixel(x,y).some((channel,i)=>Math.abs(channel-bg[i])>35)){top=Math.min(top,y);bottom=Math.max(bottom,y);}
    }
    const lampY=lamp.y+lamp.height/2;
    return {name:item.textContent,offset:lampY-(clip.y+(top+bottom+1)/2),lampY};
   });
  },{data:png.toString('base64'),clip});
  assert.equal(offsets.length,3);
  const avatarY=avatar.y+avatar.height/2;
  console.log(theme,width,'设备条字面偏差 / px',offsets.map(x=>x.offset),'头像偏差 / px',offsets[0].lampY-avatarY);
  for(const item of offsets){
   assert.ok(Math.abs(item.offset)<=1,item.name+' 灯芯与字面错开 '+item.offset+' px');
   assert.ok(Math.abs(item.lampY-avatarY)<=1,'头像和设备条中心错开 '+(item.lampY-avatarY)+' px');
  }
  if(output&&width===1440&&snapshot)await p.screenshot({path:path.join(output,'设备条对齐-'+(theme==='dark'?'深色':'浅色')+'.png'),clip,scale:'css',animations:'disabled'});
 }
 async function checkResize(p,edge,panel,sign,key){
  const start=(await box(panel)).width;
  await edge.focus();await edge.press(sign>0?'ArrowRight':'ArrowLeft');assert.equal((await box(panel)).width,start+16,key+' 键盘');
  const handle=await box(edge),x=handle.x+handle.width/2,y=handle.y+handle.height/2;
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+sign*33,y,{steps:6});await p.mouse.up();
  assert.equal((await box(panel)).width,start+49,key+' 拖动');
  assert.equal(await p.evaluate(key=>Number(localStorage.getItem(key)),key),start+49);
  const next=await box(edge);await p.mouse.move(next.x+next.width/2,y);await p.mouse.down();await p.mouse.move(sign>0?2000:0,y);await p.mouse.up();
  assert.ok((await box(panel)).width<=p.viewportSize().width/2&&(await box(p.locator('main.main'))).width>=479,key+' 宽度上限');
  await edge.dblclick();assert.equal((await box(panel)).width,start,key+' 恢复默认');
 }
 async function checkLayout(width,theme){
  const p=await browser.newPage({viewport:{width,height:900}});
  p.setDefaultTimeout(6500);
  try{
   await p.addInitScript(theme=>{
    localStorage.setItem('startide-consent','2026-12-01');localStorage.setItem('startide-workspace','demo-ws');
    localStorage.setItem('startide-theme',theme);
   },theme);
   await p.goto(server.resolvedUrls.local[0]+'?demo=1&seed=1');
   const rail=p.getByRole('navigation',{name:'主导航'}),mode=theme==='dark'?'深色':'浅色';
   const suffix='-'+mode+'-'+width+'px';
   const select=async label=>{await rail.getByRole('button',{name:label,exact:true}).click();};
   const quick=p.getByRole('button',{name:/快捷开始/});
   await quick.waitFor();await checkFooter(p,theme,width);
   if(width===900){
    for(const font of ['s','m','l','xl','xxl']){
     await p.evaluate(font=>document.documentElement.dataset.font=font,font);
     await checkFooter(p,theme+' '+font,width,false);
    }
    await p.evaluate(()=>document.documentElement.dataset.font='m');
   }
   assert.equal(await quick.getAttribute('aria-expanded'),'false');
   assert.equal(await p.locator('.workspace-running').count(),0);
   assert.equal(await p.locator('.workspace-loose-chats .status-light-green').count(),0);
   assert.equal(await p.locator('.desktop-editor textarea').evaluate(el=>getComputedStyle(el).fontSize),'18px');
   if(width===1440){
    await shot(p,'新对话'+suffix);
    const folder=p.locator('.workspace-folder-row').first();await folder.hover();
    const facts=folder.locator('.folder-facts');assert.equal(await facts.isVisible(),false);
    const row=await box(folder);
    for(const action of ['.workspace-folder-more','.workspace-folder-new']){
     const b=folder.locator(action),r=await box(b);
     assert.ok(r&&r.x>row.x&&r.x+r.width<=row.x+row.width-4);
     assert.equal(await b.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    }
    await shot(p,'工作区悬停'+suffix);await p.mouse.move(0,0);await facts.waitFor();
   }
   if(width===1440&&theme==='light'){
    await quick.click();assert.equal(await quick.getAttribute('aria-expanded'),'true');
    await shot(p,'快捷开始-展开');await quick.click();
   }
   await select('自动调试');
   const status=p.locator('.debug-status'),report=p.locator('.report-panel');
   await status.waitFor();await report.waitFor();await aligned(status,report.locator(':scope > header'));
   const criterion=report.getByRole('button',{name:/OLED 第一行显示温度/}).first();
   await criterion.click();
   const consolePane=p.locator('.debug-console'),toggle=consolePane.getByRole('button',{name:'展开控制台'});
   const logPreview=await toggle.locator('.debug-console-preview').innerText();assert.ok(logPreview);
   const sizeOf=locator=>locator.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
   assert.equal(await sizeOf(status),14);
   assert.equal(await sizeOf(report.locator('header>b')),16);
   assert.equal(await sizeOf(report.locator('.report-notes-title')),16);
   assert.equal(await sizeOf(report.locator('.debug-criterion button span').first()),16);
   assert.equal(await sizeOf(report.locator('.debug-criterion-detail dd').first()),14);
   assert.equal(await sizeOf(report.locator('h4').first()),13);
   if(width===1440){
    for(const [font,base] of [['xs',14],['xxl',24]]){
     await p.evaluate(font=>document.documentElement.dataset.font=font,font);
     for(const [element,ratio] of [[report.locator('header>b'),16/18],[report.locator('.debug-criterion-detail dd').first(),14/18],[report.locator('h4').first(),13/18]]){
      assert.ok(Math.abs(await sizeOf(element)-Math.max(12,base*ratio))<.01);
     }
    }
    await p.evaluate(()=>document.documentElement.dataset.font='m');
   }
   assert.equal(await sizeOf(toggle.locator('.debug-console-preview')),14);
   assert.equal(await sizeOf(p.locator('.debug-check>span').first()),16);
   assert.equal(await consolePane.locator('.debug-console-tabs').count(),0);
   const collapsed=await box(consolePane);assert.ok(collapsed.height>=27&&collapsed.height<=30);
   const photo=p.locator('.debug-evidence img').first();await photo.waitFor();
   await p.waitForFunction(()=>document.querySelector('.debug-evidence img')?.naturalWidth>0);
   if(width===1440||width===900)await shot(p,'自动调试-控制台收起'+suffix);
   await toggle.click();await consolePane.getByRole('button',{name:'BUILD',exact:true}).click();
   assert.equal(await consolePane.getByRole('button',{name:'BUILD',exact:true}).getAttribute('aria-pressed'),'true');
   const conversation=await box(p.locator('.conversation'));
   assert.ok(conversation.height>0&&conversation.y+conversation.height<=(await box(consolePane)).y+1);
   if(width>=1280){assert.equal(await status.getByRole('button',{name:'运行参数'}).isVisible(),false);assert.ok(await status.locator('.debug-meters').isVisible());}
   const lights=await status.locator('.debug-subsystem').evaluateAll(xs=>xs.map(x=>{
    const r=x.getBoundingClientRect(),bar=x.closest('.debug-status').getBoundingClientRect();
    return [x.getAttribute('aria-label'),r.width,r.x>=bar.x&&r.right<=bar.right+1];
   }));
   assert.equal(lights.length,4);assert.ok(lights.every(([,size,within])=>size>0&&within),JSON.stringify(lights));
   const headings=await report.locator('.hw-notes :is(h1,h2,h3)').evaluateAll(xs=>xs.map(x=>parseFloat(getComputedStyle(x).fontSize)));
   assert.ok(headings.length&&headings.every(x=>x===16),JSON.stringify(headings));
   if(width===1440)await shot(p,'自动调试-控制台展开'+suffix);
   const toolbar=p.locator('.desktop-composer-toolbar');
   assert.equal(await toolbar.evaluate(el=>{const box=el.getBoundingClientRect();return [...el.children].filter(n=>n.getBoundingClientRect().width).every(n=>{const r=n.getBoundingClientRect();return r.left>=box.left-1&&r.right<=box.right+1&&r.top>=box.top-1&&r.bottom<=box.bottom+1;});}),true);
   if([900,1280,1920].includes(width))await shot(p,'工具栏'+suffix);
   if(width===1440){
    await p.setViewportSize({width,height:530});
    const scroller=p.locator('.conversation'),backToBottom=p.getByRole('button',{name:'滚动到底部'});
    await p.waitForFunction(()=>{const el=document.querySelector('.conversation');return el.scrollHeight-el.clientHeight>45;});
    await scroller.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await p.waitForFunction(()=>{const el=document.querySelector('.conversation');return el.scrollHeight-el.clientHeight-el.scrollTop<=1;});
    await scroller.hover();await p.mouse.wheel(0,-760);await backToBottom.waitFor();
    const floating=await box(backToBottom);
    assert.ok(floating.y+floating.height<=(await box(consolePane)).y&&await backToBottom.evaluate(el=>!!el.closest('.conversation-frame')));
    await backToBottom.click();await backToBottom.waitFor({state:'hidden'});
    await p.waitForFunction(()=>{const el=document.querySelector('.conversation');return el.scrollHeight-el.clientHeight-el.scrollTop<=1;});
    const lastCard=await box(p.locator('.debug-evidence').last());
    assert.ok(lastCard.y+lastCard.height<=(await box(consolePane)).y+1);
    await p.setViewportSize({width,height:900});
    await photo.dispatchEvent('error');const error=p.locator('.debug-photo-error').first();
    assert.match(await error.innerText(),/照片无法加载/);await error.getByRole('button',{name:'重试'}).click();
    await p.waitForFunction(()=>document.querySelector('.debug-evidence img')?.naturalWidth>0);
    const photoBtn=p.locator('.debug-photo-open').first();await photoBtn.click();await p.locator('.image-viewer').waitFor();await p.keyboard.press('Escape');await p.locator('.image-viewer').waitFor({state:'hidden'});
    const edge=p.getByRole('separator',{name:'拖动调整调试报告宽度'});
    await checkResize(p,edge,report,-1,'startide-report-width');
    await edge.focus();await edge.press('ArrowLeft');const storedReport=(await box(report)).width;
    await report.getByRole('button',{name:'收起调试记录'}).click();await status.getByRole('button',{name:/成功标准/}).click();
    assert.equal((await box(report)).width,storedReport);await edge.dblclick();
    await checkResize(p,p.getByRole('separator',{name:'拖动调整任务树宽度'}),p.locator('.desktop-sidebar'),1,'startide-side-w');
    await p.setViewportSize({width:720,height:900});await report.waitFor({state:'hidden'});
    assert.ok((await box(p.locator('main.main'))).width>=480);
    await p.setViewportSize({width,height:900});await report.waitFor();
    await p.getByRole('button',{name:/新建调试任务/}).click();
    const picker=p.getByRole('button',{name:'从以前的任务继续',exact:true});await picker.click();
    const options=p.getByRole('listbox',{name:'从以前的任务继续'});await options.getByRole('option').last().waitFor();
    const selectBox=await box(picker),pop=await box(p.locator('.debug-select-pop')),dialog=await box(p.locator('dialog[open]'));
    assert.ok(pop.width<=selectBox.width+1&&pop.x>=dialog.x&&pop.x+pop.width<=dialog.x+dialog.width);
    const item=options.getByRole('option').last(),title=await box(item.locator('.debug-option-title')),meta=await box(item.locator('small'));
    assert.ok(meta.y>=title.y+title.height-1&&Math.abs(meta.x-title.x)<=1,'任务名与元数据应分两行左对齐 '+JSON.stringify({title,meta}));
    await item.hover();await shot(p,'新建自动调试-历史任务'+suffix);
    const search=p.getByRole('combobox',{name:'搜索从以前的任务继续'});await search.fill('OLED');assert.equal(await options.getByRole('option').count(),1);
    await search.press('Escape');
    if(theme==='dark'){
     await p.evaluate(async()=>{
      const {demoHostEmit}=await import('/src/demoHost.ts');
      for(let i=0;i<12;i++){
       const id='long-history-'+i,title='传感器校验 '+i;
       demoHostEmit('phone',{kind:'newTask',taskKind:'autodebug',taskId:id,chatId:id,workspaceId:'demo-ws',title,provider:'demo-ds',model:'deepseek-chat',
        message:{role:'user',content:title},ext:{autodebug:{taskId:id,goal:title,criteria:[],observe:'serial',mode:'semi',hoursLimit:8,fixedDevice:false,startedAt:Date.now()}}});
      }
     });
     await picker.click();await options.getByRole('option',{name:/传感器校验 11 /}).waitFor();
     const listHeight=await options.evaluate(el=>[el.scrollHeight,el.clientHeight,el.querySelectorAll('button')[1].offsetHeight]);
     assert.ok(listHeight[0]>listHeight[1]&&listHeight[1]<listHeight[2]*9);
     await search.fill('校验 11');const match=options.getByRole('option');
     assert.equal(await match.count(),1);assert.equal((await match.innerText()).split('传感器校验 11').length,2);
     await search.press('Enter');assert.equal(await picker.getAttribute('aria-expanded'),'false');assert.match(await picker.innerText(),/传感器校验 11/);
    }
    await p.locator('dialog[open]').getByRole('button',{name:'关闭',exact:true}).click();
   }
   if(width===900){
    const params=status.getByRole('button',{name:'运行参数'});
    await params.focus();await params.press('Enter');await status.locator('.debug-meters.open').waitFor();
    assert.equal(await status.getByRole('button',{name:/成功标准/}).isVisible(),true);
    const columns=await status.locator('.debug-meters > *').evaluateAll(list=>list.map(el=>{const range=document.createRange();range.selectNodeContents(el.firstChild);return [range.getBoundingClientRect().left,el.querySelector('b').getBoundingClientRect().right];}));
    assert.ok(columns.every(([l,r])=>Math.abs(l-columns[0][0])<1&&Math.abs(r-columns[0][1])<1),'运行参数左右列错位 '+JSON.stringify(columns));
    await shot(p,'运行参数'+suffix);await params.press('Escape');
   }
   await select('多模型协作');
   const team=p.locator('.team-run-bar');await team.waitFor();
   await aligned(team,p.locator('.team-monitor > header'));
   const input=p.getByRole('textbox',{name:'消息内容'});
   await input.fill('请分派给可用模型分别核对 OLED 接线和实验记录，然后汇总。');await input.press('Enter');
   await p.locator('.subagent-card').first().waitFor();
   await p.waitForFunction(()=>document.querySelector('.team-run-bar strong')?.textContent?.includes('DONE'));
   assert.equal(await p.locator('.workspace-section-title').filter({hasText:'EARLIER'}).count(),0);
   if(width===900){
    const time=p.locator('.subagent-model-time>span').first();
    assert.ok(await time.evaluate(el=>{
     const duration=el.getBoundingClientRect(),model=el.previousElementSibling.getBoundingClientRect(),row=el.closest('.subagent-toggle').getBoundingClientRect();
     return el.scrollWidth<=el.clientWidth+1&&duration.right<=row.right&&duration.left>=model.right-1&&Math.abs(duration.y-model.y)<=3;
    }),'型号与完整耗时应位于同一行');
   }
   if(width===1440||width===900)await shot(p,'多模型协作'+suffix);
   if(width===1440)await checkResize(p,p.getByRole('separator',{name:'拖动调整协作面板宽度'}),p.locator('.team-monitor'),-1,'startide-team-width');
   if((width===900||width===1440)&&theme==='light'){
    if(width===1440)await shot(p,'协作输入框');
    // 用同一真实工具栏检验生成态。长名称及精确容器宽度是本条回归的输入。
    await input.fill('请继续核对接线细节');await input.press('Enter');
    await p.locator('.desktop-stop').waitFor();
    if(width===900)await shot(p,'工具栏-900px-生成中');
    const widths=await p.locator('.desktop-composer-toolbar').evaluate(toolbar=>{
     const pill=toolbar.closest('.composer-pill'),model=toolbar.querySelector('.desktop-model-select span');
     const oldText=model.textContent,oldStyle=pill.getAttribute('style');
     const errors=[];
     try {
      model.textContent='claude-sonnet-long-model-2026';
      for(const width of [235,290,320,350,375,...Array.from({length:34},(_,i)=>376+i),410,440,485,610,720]){
       pill.style.boxSizing='content-box';pill.style.width=width+'px';pill.style.maxWidth='none';
       const bar=toolbar.getBoundingClientRect(),buttons=[...toolbar.children].filter(el=>el.getBoundingClientRect().width>0);
       if(!toolbar.querySelector('.desktop-stop')||!toolbar.querySelector('.desktop-send')||buttons.some(el=>{
        const r=el.getBoundingClientRect();return r.right>bar.right+1||r.left<bar.left-1||r.top<bar.top-1||r.bottom>bar.bottom+1;
       }))errors.push(width);
      }
     }finally{model.textContent=oldText;if(oldStyle===null)pill.removeAttribute('style');else pill.setAttribute('style',oldStyle);}
     return errors;
    });
    assert.deepEqual(widths,[],'生成中的工具栏溢出');
   }
   await select('对话');await select('设置');await p.getByRole('button',{name:/字体大小/}).first().click();
   await p.getByRole('slider',{name:'字体大小'}).waitFor();
   await aligned(p.locator('.workspace-heading'),p.locator('.profile-page:visible .profile-top').last());
   assert.match(await p.locator('.font-card-top').innerText(),/标准.*18 px（默认）/);
   await shot(p,'字号选择'+suffix);
   if(theme==='light'&&[900,1440].includes(width)){
    const slider=p.getByRole('slider',{name:'字体大小'});
    await slider.press('End');assert.match(await p.locator('.font-card-top').innerText(),/24 px/);
    await slider.press('Home');assert.match(await p.locator('.font-card-top').innerText(),/14 px/);
    await p.getByRole('button',{name:'恢复默认'}).click();
    await select('对话');
    // 旧版手机传来的文本附件保留预览入口，也能覆盖窄窗的浮动文件面板。
    await p.evaluate(async()=>{
     const {demoHostEmit}=await import('/src/demoHost.ts');
     demoHostEmit('phone',{kind:'newTask',taskId:'preview-check',chatId:'preview-check',title:'查看实验记录',provider:'demo-ds',model:'deepseek-chat',
      message:{role:'user',content:'查看实验记录'},attachments:[{id:'lab-text',name:'实验记录.txt',mime:'text/plain',kind:'document',size:30,text:'采样记录：温度 23.5 °C'}]});
    });
    await p.locator('.workspace-chat').filter({hasText:'查看实验记录'}).first().click();
    await p.getByRole('button',{name:'预览附件 实验记录.txt'}).click();
    const panel=p.getByRole('complementary',{name:'侧边预览'});await panel.waitFor();
    await p.evaluate(()=>document.documentElement.style.setProperty('--titlebar-h','34px'));
    const frame=await box(panel),tabs=await box(panel.getByRole('tablist'));
    assert.ok(frame.y>=34&&Math.abs(tabs.y-frame.y)<=1&&frame.y+frame.height<=901,JSON.stringify({frame,tabs}));
    await shot(p,'文件预览'+suffix);
    if(width===1440){
     await checkResize(p,p.getByRole('separator',{name:'拖动调整预览宽度'}),panel,-1,'startide-preview-width');
     const toggle=rail.locator('.rail-menu');await toggle.click();
     await p.setViewportSize({width:900,height:900});await p.waitForFunction(()=>!document.querySelector('.activity-rail.expanded'));
     await p.setViewportSize({width:1440,height:900});await p.locator('.activity-rail.expanded').waitFor();
     await toggle.click();
    }
   }
   console.log(theme,width,'状态条四灯、标题对齐、笔记、侧栏、协作及字号通过');
  }finally{await p.close();}
 }
 for(const theme of ['light','dark'])for(const width of [900,1440])await checkLayout(width,theme);
 for(const theme of ['light','dark'])for(const width of [1280,1920])await checkLayout(width,theme);
} finally {await browser?.close();await server.close();await rm(cacheDir,{recursive:true,force:true});}
