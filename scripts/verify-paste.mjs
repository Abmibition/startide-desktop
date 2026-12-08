import {_electron as electron} from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
// 粘贴验收：真实剪贴板里的图片 / 文字，在输入框按 Ctrl+V
const work=path.resolve('../desktop-paste-verification-'+Date.now());await fs.mkdir(work,{recursive:true});
const env={...process.env,STARTIDE_TEST:'1',STARTIDE_TEST_PROFILE:path.join(work,'profile')};delete env.ELECTRON_RUN_AS_NODE;
const icon=path.resolve('design/awen-icon.png');
const app=await electron.launch(process.env.STARTIDE_TEST_EXE?{executablePath:process.env.STARTIDE_TEST_EXE,env}:{args:['.'],cwd:process.cwd(),env});
let previous='';
const setImage=()=>execFileSync('powershell.exe',['-NoProfile','-STA','-Command',"Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $i=[System.Drawing.Image]::FromFile($env:ST_ICON); [System.Windows.Forms.Clipboard]::SetImage($i); $i.Dispose()"],{env:{...process.env,ST_ICON:icon}});
try{
 const page=await app.firstWindow();page.setDefaultTimeout(20000);
 await page.getByRole('button',{name:'同意并继续'}).click();
 const input=page.locator('.desktop-editor textarea');await input.waitFor();
 previous=await app.evaluate(({clipboard})=>clipboard.readText());
 // 1. 图片
 setImage();
 await input.click();await page.keyboard.press('Control+V');
 await page.waitForFunction(()=>document.querySelectorAll('.attachment-open').length===1);
 const name=await page.locator('.attachment-open').first().innerText();
 assert.equal(await input.inputValue(),'','粘贴图片不应往输入框里写文字');
 // 2. 文字照常粘贴，不新增附件
 await app.evaluate(({clipboard})=>clipboard.writeText('粘贴的文字'));
 await input.click();await page.keyboard.press('Control+V');
 await page.waitForFunction(()=>document.querySelector('.desktop-editor textarea').value==='粘贴的文字');
 assert.equal(await page.locator('.attachment-open').count(),1);
 // 3. 再粘一张图片，累计两张
 setImage();
 await page.keyboard.press('Control+V');
 await page.waitForFunction(()=>document.querySelectorAll('.attachment-open').length===2);
 await page.screenshot({path:path.join(work,'paste.png')});
 console.log('PASTE_VERIFICATION_PASS '+work+' '+JSON.stringify(name));
}catch(error){const page=await app.firstWindow();await page.screenshot({path:path.join(work,'failure.png')}).catch(()=>{});console.log('DIR '+work);throw error;}
finally{await app.evaluate(({clipboard},text)=>{clipboard.clear();if(text)clipboard.writeText(text);},previous).catch(()=>{});await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
