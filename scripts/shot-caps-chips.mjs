// 截图核对：API 接入 → 模型能力里的「可选档位」「上下文长度」按钮文字是否垂直居中
import {_electron as electron} from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
const work=path.resolve('../caps-chips-shot-'+Date.now());await fs.mkdir(work,{recursive:true});
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_CLOSE_PROMPT:'1',STARTIDE_TEST_PROFILE:path.join(work,'profile')};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({args:['.'],cwd:process.cwd(),env});
try{
 const page=await app.firstWindow();page.setDefaultTimeout(20000);
 const invoke=(method,input)=>page.evaluate(({method,input})=>window.startideDesktop.invoke(method,input),{method,input});
 await page.getByRole('button',{name:'同意并继续'}).click();
 await invoke('saveProvider',{name:'测试',kind:'openai',baseUrl:'https://fixtures.startide.test/v1',apiKey:'fake-local-key',models:['deepseek-v4-pro']});
 await page.reload();await page.locator('.desktop-editor textarea').waitFor();
 await page.locator('button:visible',{hasText:'API 接入'}).first().click();
 await page.locator('button:visible',{hasText:'测试'}).first().click().catch(()=>{});
 await page.locator('[aria-label^="设置 "]:visible').first().click();
 const chips=page.locator('.caps-chips').first();await chips.waitFor();await chips.scrollIntoViewIfNeeded();
 const box=await page.locator('.caps-row.col').first().boundingBox();
 await page.screenshot({path:path.join(work,'caps.png'),clip:{x:Math.max(0,box.x-20),y:Math.max(0,box.y-20),width:Math.min(900,box.width+40),height:260}});
 const metrics=await page.locator('.caps-chips button').evaluateAll(buttons=>buttons.slice(0,3).map(button=>{const b=button.getBoundingClientRect(),r=document.createRange();r.selectNodeContents(button.firstChild);const t=r.getBoundingClientRect();return {top:Math.round(t.top-b.top),bottom:Math.round(b.bottom-t.bottom),height:Math.round(b.height)};}));
 console.log(JSON.stringify(metrics));
}finally{await app.close().catch(()=>{});console.log(work);}
