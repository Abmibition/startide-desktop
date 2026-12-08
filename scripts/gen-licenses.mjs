// 生成 public/licenses.json：App 内「开源许可」页的数据。npm run build 前自动运行（prebuild）。
// npm 部分：遍历生产依赖树，读每个包自带的 LICENSE 文件；原生库与模型：见下方 NATIVE，文本在 licenses/ 目录。
import {execSync} from 'node:child_process';
import {readFileSync,readdirSync,writeFileSync,existsSync} from 'node:fs';
import {join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const texts={},entries=[];
const keep=t=>{const s=t.replace(/\r\n/g,'\n').trim();const id=createHash('sha1').update(s).digest('hex').slice(0,10);texts[id]=s;return id;};
const lic=f=>keep(readFileSync(join(root,'licenses',f),'utf8'));
const own=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).name;
const dirs=execSync('npm ls --omit=dev --all --parseable',{cwd:root,encoding:'utf8'}).split('\n').filter(d=>d.includes('node_modules'));
const seen=new Set();
for(const dir of dirs){
 const pj=JSON.parse(readFileSync(join(dir,'package.json'),'utf8'));
 // @capacitor/android 只是 Android 工程模板，代码进 APK 的部分在下面原生列表里统一列出
 if(pj.name===own||seen.has(pj.name+'@'+pj.version))continue;seen.add(pj.name+'@'+pj.version);
 // @napi-rs/canvas 是 pdf.js 只在桌面 Node 里用的可选原生依赖，不会进 App
 if(pj.name.startsWith('@napi-rs/'))continue;
 const file=readdirSync(dir).find(f=>/^(licen[cs]e|copying)(\.(md|txt|markdown))?$/i.test(f));
 const license=typeof pj.license==='string'?pj.license:Array.isArray(pj.licenses)?pj.licenses.map(l=>l.type||l).join(' OR '):'见项目说明';
 const repo=typeof pj.repository==='string'?pj.repository:pj.repository?.url||'';
 const url=(pj.homepage||repo||`https://www.npmjs.com/package/${pj.name}`).replace(/^git\+/,'').replace(/\.git$/,'').replace(/^git:\/\//,'https://').replace(/^github:/,'https://github.com/');
 let text=file?keep(readFileSync(join(dir,file),'utf8')):undefined;
 // 少数 MIT 包没带 LICENSE 文件：按标准 MIT 文本补上作者
 if(!text&&license==='MIT'){const who=typeof pj.author==='string'?pj.author:pj.author?.name||pj.name+' contributors';text=keep(readFileSync(join(root,'licenses/MIT-onnxruntime.txt'),'utf8').replace('Copyright (c) Microsoft Corporation','Copyright (c) '+who));}
 const notice=/\bOR\b/.test(license)&&/MIT/.test(license)?'双许可，StarTide 按 MIT 许可使用。':undefined;
 entries.push({name:pj.name,version:pj.version,license,url,group:'web',text,notice});
}
const NATIVE=[
 {name:'Capacitor Android',version:'8.6.0',license:'MIT',url:'https://github.com/ionic-team/capacitor',text:keep(readFileSync(join(root,'node_modules/@capacitor/android/LICENSE'),'utf8'))},
 {name:'OkHttp / Okio',version:'4.12.0',license:'Apache-2.0',url:'https://github.com/square/okhttp',notice:'Copyright 2019 Square, Inc.',text:lic('Apache-2.0.txt')},
 {name:'Kotlin 标准库',license:'Apache-2.0',url:'https://github.com/JetBrains/kotlin',notice:'Copyright 2010-2024 JetBrains s.r.o. and Kotlin Programming Language contributors.',text:lic('Apache-2.0.txt')},
 {name:'AndroidX（appcompat、core 等）',license:'Apache-2.0',url:'https://developer.android.com/jetpack/androidx',notice:'Copyright The Android Open Source Project',text:lic('Apache-2.0.txt')},
 {name:'Pyodide（在本机运行 Python）',version:'314.0.7',license:'MPL-2.0',url:'https://github.com/pyodide/pyodide',notice:'按原样分发、未作修改。Pyodide 的源代码可在 https://github.com/pyodide/pyodide 获取。',text:lic('MPL-2.0.txt')},
 {name:'CPython（随 Pyodide 打包）',license:'PSF-2.0',url:'https://www.python.org',notice:'Copyright (c) 2001 Python Software Foundation; All Rights Reserved',text:lic('PSF-2.0.txt')},
 {name:'NumPy',version:'2.4.6',license:'BSD-3-Clause',url:'https://numpy.org',text:lic('numpy-BSD-3-Clause.txt')},
 {name:'LobeHub Icons（服务商与搜索服务 logo）',version:'1.102.0',license:'MIT',url:'https://github.com/lobehub/lobe-icons',notice:'App 内的服务商 / 搜索服务 logo 取自 @lobehub/icons-static-svg，以 SVG 文件打包在 App 内，未作修改。各 logo 所代表的商标归各自权利人所有，出现在 App 中只用于标识服务商，不代表合作或授权关系。',text:lic('MIT-lobehub-icons.txt')},
];
for(const n of NATIVE.filter(n=>!['Capacitor Android','OkHttp / Okio','Kotlin 标准库','AndroidX（appcompat、core 等）'].includes(n.name)))entries.push({...n,group:'native'});
entries.push({name:'Electron',version:JSON.parse(readFileSync(join(root,'node_modules/electron/package.json'),'utf8')).version,license:'MIT and bundled third-party licenses',url:'https://www.electronjs.org',group:'native',text:keep(readFileSync(join(root,'node_modules/electron/dist/LICENSE'),'utf8')),notice:'Chromium 和其他运行时组件的完整许可随 Windows 程序 LICENSES.chromium.html 分发。'});
entries.push({name:'Node.js 插件运行时',version:'24.19.0',license:'MIT and bundled third-party licenses',url:'https://nodejs.org',group:'native',text:keep(readFileSync(join(root,'desktop-assets/node/LICENSE'),'utf8'))});
entries.sort((a,b)=>a.group===b.group?a.name.localeCompare(b.name):a.group==='native'?-1:1);
// StarTide 本身以 GPL-3.0 开源（许可证全文取自仓库根目录 LICENSE）；下面列出它用到的第三方组件
const out={generated:new Date().toISOString().slice(0,10),app:{name:'StarTide',license:'GPL-3.0',text:keep('StarTide 是开源软件，以 GNU 通用公共许可证第 3 版（GPL-3.0）发布。“StarTide”名称和图标不随 GPL-3.0 授权。\n\n源代码：\n电脑端 https://github.com/Abmibition/startide-desktop\n手机端 https://github.com/Abmibition/startide-android\n\nStarTide 使用的第三方开源组件按各自的许可证授权，见本页列表。\n\n'+readFileSync(join(root,'LICENSE'),'utf8'))},entries,texts};
writeFileSync(join(root,'public/licenses.json'),JSON.stringify(out));
console.log(`licenses.json: ${entries.length} 项，${Object.keys(texts).length} 份不同的许可文本，${(JSON.stringify(out).length/1024).toFixed(0)} KB`);
