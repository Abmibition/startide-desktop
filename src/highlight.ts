// 语法高亮：用到时才加载 highlight.js 核心和对应语言（不进首屏主包）
import type {HLJSApi} from 'highlight.js';
const ALIAS:Record<string,string>={js:'javascript',jsx:'javascript',mjs:'javascript',ts:'typescript',tsx:'typescript',py:'python',python3:'python',sh:'bash',shell:'bash',zsh:'bash',console:'bash',
 yml:'yaml',htm:'xml',html:'xml',xhtml:'xml',svg:'xml',vue:'xml',md:'markdown',c:'c',h:'c','c++':'cpp',hpp:'cpp',cc:'cpp','c#':'csharp',cs:'csharp',kt:'kotlin',rs:'rust',golang:'go',rb:'ruby',ps1:'powershell',objc:'objectivec',tex:'latex',dockerfile:'dockerfile',jsonc:'json'};
// import() 必须写成字面量路径，打包工具才能拆成按需加载的小文件
const LANGS:Record<string,()=>Promise<{default:unknown}>>={
 javascript:()=>import('highlight.js/lib/languages/javascript'),typescript:()=>import('highlight.js/lib/languages/typescript'),python:()=>import('highlight.js/lib/languages/python'),
 bash:()=>import('highlight.js/lib/languages/bash'),json:()=>import('highlight.js/lib/languages/json'),xml:()=>import('highlight.js/lib/languages/xml'),css:()=>import('highlight.js/lib/languages/css'),
 scss:()=>import('highlight.js/lib/languages/scss'),yaml:()=>import('highlight.js/lib/languages/yaml'),markdown:()=>import('highlight.js/lib/languages/markdown'),sql:()=>import('highlight.js/lib/languages/sql'),
 c:()=>import('highlight.js/lib/languages/c'),cpp:()=>import('highlight.js/lib/languages/cpp'),csharp:()=>import('highlight.js/lib/languages/csharp'),java:()=>import('highlight.js/lib/languages/java'),
 kotlin:()=>import('highlight.js/lib/languages/kotlin'),go:()=>import('highlight.js/lib/languages/go'),rust:()=>import('highlight.js/lib/languages/rust'),php:()=>import('highlight.js/lib/languages/php'),
 ruby:()=>import('highlight.js/lib/languages/ruby'),swift:()=>import('highlight.js/lib/languages/swift'),lua:()=>import('highlight.js/lib/languages/lua'),powershell:()=>import('highlight.js/lib/languages/powershell'),
 dockerfile:()=>import('highlight.js/lib/languages/dockerfile'),ini:()=>import('highlight.js/lib/languages/ini'),diff:()=>import('highlight.js/lib/languages/diff'),latex:()=>import('highlight.js/lib/languages/latex'),
 matlab:()=>import('highlight.js/lib/languages/matlab'),r:()=>import('highlight.js/lib/languages/r'),dart:()=>import('highlight.js/lib/languages/dart'),makefile:()=>import('highlight.js/lib/languages/makefile'),
 objectivec:()=>import('highlight.js/lib/languages/objectivec'),armasm:()=>import('highlight.js/lib/languages/armasm'),x86asm:()=>import('highlight.js/lib/languages/x86asm'),verilog:()=>import('highlight.js/lib/languages/verilog'),
};
let core:Promise<HLJSApi>|null=null;const loaded=new Set<string>();
export const langId=(lang:string)=>{const l=lang.toLowerCase();return ALIAS[l]||l;};
/** 返回带 hljs class 的 HTML；不认识的语言返回 null（按纯文本显示） */
export async function highlight(code:string,lang:string):Promise<string|null>{
 const id=langId(lang);const load=LANGS[id];if(!load||code.length>200_000)return null;
 core??=import('highlight.js/lib/core').then(m=>m.default);const hl=await core;
 if(!loaded.has(id)){const m=await load();hl.registerLanguage(id,m.default as never);loaded.add(id);}
 return hl.highlight(code,{language:id,ignoreIllegals:true}).value;
}
