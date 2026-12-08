// 大文档（设计第四章）界面侧的纯逻辑：读法选择、「书的信息」、回答里页码变链接。
import type {Attachment} from './types';
import type {DocMode} from './ext';

/** 小文档的上限：不超过当前模型上下文的约 25%，且不超过 5 万 token（设计 4.2） */
export const INLINE_CAP=50_000;
export const DEFAULT_CONTEXT=128_000;
export function chooseDocMode(tokens:number,context?:number):DocMode{
 const ctx=context&&context>0?context:DEFAULT_CONTEXT;
 return tokens<=Math.min(ctx*0.25,INLINE_CAP)?'inline':'paged';
}
export const modeLabel=(mode:DocMode)=>mode==='paged'?'按需翻页':'整本放进去';
const OUTLINE_MAX=300;
/**
 * 按需翻页的文档在消息里只放「书的信息」（设计 4.3）。内容只由文档本身决定、写进消息后不再变，
 * 后面几轮请求的前缀一字不差，缓存照常命中。
 */
export function docInfoBlock(a:Pick<Attachment,'name'|'doc'>){
 const d=a.doc;if(!d)return '';
 const lines=[`<document name=${JSON.stringify(a.name)}${d.docId?` id=${JSON.stringify(d.docId)}`:''} pages="${d.pages}">`,
  `这是一份大文档（共 ${d.pages} 页，约 ${Math.max(1,Math.round(d.tokens/1000))}K token），没有整本放进对话。请用 doc_search / doc_read 按需阅读，回答引用时注明页码（例如「见第 12 页」）。`];
 const outline=d.outline||[];
 if(outline.length){lines.push('目录：');for(const item of outline.slice(0,OUTLINE_MAX))lines.push(`- ${item.title} → 第 ${item.page} 页`);if(outline.length>OUTLINE_MAX)lines.push(`- ……（目录共 ${outline.length} 条，其余用 doc_search 查）`);}
 else lines.push('目录：这份文档没有自带目录，可以先用 doc_search 搜章节标题。');
 if(d.scanned?.length)lines.push(`扫描页（没有文字，读到时会说明）：${compactPages(d.scanned)}`);
 lines.push('</document>');
 return lines.join('\n');
}
/** 3,4,5,9 → 3-5、9 */
export function compactPages(pages:number[]){
 const sorted=[...new Set(pages)].sort((a,b)=>a-b),out:string[]=[];
 for(let i=0;i<sorted.length;){let j=i;while(j+1<sorted.length&&sorted[j+1]===sorted[j]+1)j++;out.push(j>i?`${sorted[i]}-${sorted[j]}`:String(sorted[i]));i=j+1;}
 return out.join('、');
}
/** 发出后保存的附件：按需翻页的不再保存全文（几百页的书会把会话文件撑得很大），后端已经存了 */
export function stripPagedText<T extends Pick<Attachment,'doc'|'text'>>(a:T):T{
 if(a.doc?.mode!=='paged'||!a.doc.docId||a.text===undefined)return a;
 const out={...a};delete out.text;return out;
}

export const PAGE_HREF='#stpage-';
const PAGE_RE=/第\s*(\d+)\s*(?:([-–—~～至到])\s*(\d+)\s*)?页/g;
// 代码块、行内代码、已有的链接原样保留
const KEEP_RE=/(```[\s\S]*?(?:```|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\))/;
/** 回答里的「第 X 页」「第 3-5 页」变成可点的链接，点开用 doc.page 预览（只在对话里有大文档时调用） */
export function linkPages(text:string){
 if(!/第\s*\d/.test(text))return text;
 return text.split(KEEP_RE).map((part,i)=>i%2?part:part.replace(PAGE_RE,(all:string,from:string)=>`[${all}](${PAGE_HREF}${Number(from)})`)).join('');
}
export function pageFromHref(href?:string){if(!href?.startsWith(PAGE_HREF))return null;const n=Number(href.slice(PAGE_HREF.length));return Number.isInteger(n)&&n>0?n:null;}
