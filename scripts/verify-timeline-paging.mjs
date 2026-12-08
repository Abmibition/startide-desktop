// 1.0.38 验收：右侧对话定位刻度轮次多时分页（每页最多 12 个），上下箭头/滚轮翻页，滚动对话时自动翻到当前轮所在页。
import {_electron as electron} from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const work=path.resolve('../timeline-paging-verification-'+Date.now());await fs.mkdir(work,{recursive:true});
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_CLOSE_PROMPT:'1',STARTIDE_TEST_PROFILE:path.join(work,'profile')};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE,env}:{args:['.'],cwd:process.cwd(),env});
const results={};
try{
 const page=await app.firstWindow();page.setDefaultTimeout(20000);
 const invoke=(method,input)=>page.evaluate(({method,input})=>window.startideDesktop.invoke(method,input),{method,input});
 await page.getByRole('button',{name:'同意并继续'}).click();
 const messages=[];const now=Date.now();
 for(let i=1;i<=40;i++){messages.push({id:'u'+i,role:'user',content:'第 '+i+' 个问题：'+'这是一段用来撑开高度的提问内容。'.repeat(2),createdAt:now+i*2});messages.push({id:'a'+i,role:'assistant',content:('第 '+i+' 个回答。'+'这里是回答正文，用来让每一轮都有足够的高度。'.repeat(6)+'\n\n').repeat(3),createdAt:now+i*2+1});}
 await invoke('saveHistory',{history:{version:1,chats:[{id:'long',title:'四十轮的长对话',messages,model:'m',updatedAt:now+100}]}});
 await page.reload();await page.locator('.desktop-editor textarea').waitFor();
 await page.locator('button:visible',{hasText:'四十轮的长对话'}).first().click();
 const nav=page.locator('.conversation-timeline');await nav.waitFor();
 const ticks=nav.locator('.timeline-tick');
 results.ticks=await ticks.count();assert.ok(results.ticks<=12,'每页最多 12 个刻度');
 const box=await nav.locator('.timeline-ticks').boundingBox();results.height=Math.round(box.height);
 results.firstLabel=await ticks.first().getAttribute('aria-label');
 await page.screenshot({path:path.join(work,'1-bottom.png')});
 assert.match(results.firstLabel,/第 29 轮/,'打开时在末尾，显示最后一页');
 assert.ok(await nav.getByRole('button',{name:'下一页轮次'}).isDisabled());
 await nav.getByRole('button',{name:'上一页轮次'}).click();
 results.afterUp=await ticks.first().getAttribute('aria-label');assert.match(results.afterUp,/第 17 轮/);
 await ticks.first().hover();await page.mouse.wheel(0,-120);await page.waitForTimeout(100);
 results.afterWheel=await ticks.first().getAttribute('aria-label');assert.match(results.afterWheel,/第 14 轮/);
 await page.screenshot({path:path.join(work,'2-paged-hover.png')});
 await ticks.first().click();await page.waitForTimeout(200);
 results.activeAfterClick=await nav.locator('.timeline-tick.active').getAttribute('aria-label');assert.match(results.activeAfterClick,/第 14 轮/);
 // 把对话滚到最顶：刻度自动翻到第一页
 await page.evaluate(()=>{const scroller=[...document.querySelectorAll('*')].find(element=>element.scrollHeight>element.clientHeight+500&&getComputedStyle(element).overflowY!=='visible');scroller.scrollTop=0;});
 await page.waitForTimeout(300);
 results.afterScrollTop=await ticks.first().getAttribute('aria-label');assert.match(results.afterScrollTop,/第 1 轮/);
 assert.ok(await nav.getByRole('button',{name:'上一页轮次'}).isDisabled());
 await page.screenshot({path:path.join(work,'3-top.png')});
 results.ok=true;
}finally{
 await fs.writeFile(path.join(work,'results.json'),JSON.stringify(results,null,1));
 await app.close().catch(()=>{});
 console.log(JSON.stringify(results,null,1));console.log('输出目录',work);
}
