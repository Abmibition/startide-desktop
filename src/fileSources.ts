// 附件的原始文件只留在本次运行的内存里，供侧边预览按原样渲染 PDF / Word / SVG 等；不写入聊天记录。
const sources=new Map<string,Blob>();
const LIMIT=40;
export function rememberSource(id:string,blob:Blob){sources.delete(id);sources.set(id,blob);while(sources.size>LIMIT){const first=sources.keys().next().value;if(first===undefined)break;sources.delete(first);}}
export function sourceOf(id:string){return sources.get(id);}
export const extOf=(name:string)=>(name.match(/\.([a-z0-9]+)$/i)?.[1]||'').toLowerCase();
export const IMAGE_EXT=/^(png|jpe?g|webp|gif|bmp|ico|avif)$/;
export const CODE_EXT=/^(py|js|mjs|cjs|jsx|ts|tsx|json|jsonc|html?|css|scss|less|xml|ya?ml|toml|ini|cfg|conf|log|c|h|cc|cpp|hpp|cs|java|kt|go|rs|rb|php|swift|sh|bash|ps1|psm1|bat|cmd|sql|vue|svelte|lua|r|m|tex|bib|srt|vtt|gradle|properties|dockerfile|makefile|cmake|ino|asm|s|v|vhd|svg)$/;
export const TEXT_EXT=/^(txt|md|markdown|csv|tsv|env|gitignore|editorconfig|rst|adoc|org)$/;
export type FileType='image'|'pdf'|'docx'|'markdown'|'html'|'csv'|'svg'|'json'|'code'|'text'|'binary';
export function fileType(name:string,mime=''):FileType{
 const e=extOf(name);
 if(IMAGE_EXT.test(e)||(/^image\//.test(mime)&&e!=='svg'))return 'image';
 if(e==='pdf')return 'pdf';if(e==='docx')return 'docx';if(e==='md'||e==='markdown')return 'markdown';
 if(e==='html'||e==='htm')return 'html';if(e==='csv'||e==='tsv')return 'csv';if(e==='svg')return 'svg';if(e==='json'||e==='jsonc')return 'json';
 if(CODE_EXT.test(e)||/^(dockerfile|makefile|license|readme)$/i.test(name))return 'code';
 if(TEXT_EXT.test(e)||/^text\//.test(mime))return 'text';
 return 'binary';
}
export function decodeText(bytes:Uint8Array){
 const head=bytes.subarray(0,Math.min(bytes.length,8000));if(head.includes(0))return null;
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,'');}catch{return new TextDecoder('gb18030').decode(bytes);}
}
export const fmtSize=(n:number)=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.max(1,Math.ceil(n/1024))+' KB';
