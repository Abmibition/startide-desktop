const MAX_BYTES=15*1024*1024;
// 大文档（设计 4.5）：不按页数卡，只留防止内存撑爆的保护上限；只对走「按需翻页」的文档格式放开
const BIG_DOC_BYTES=1024*1024*1024;
const BIG_DOC_RE=/\.(pdf|docx|docm|dotx|pptx|pptm|potx|xlsx|xlsm|xltx|odt|ods|odp|epub|txt|md|csv|tsv|log|rtf|tex)$/i;
/** 读不出文字的文件（压缩包、可执行文件、音视频、旧版 .doc 等）：电脑端改为「路径引用」，不再直接拒绝 */
export class UnreadableFileError extends Error{constructor(message){super(message);this.name='UnreadableFileError';}}
const IMAGE_RE=/\.(png|jpe?g|webp|gif|bmp|avif|ico|heic|heif)$/i;
// 明确不是文字的格式：不必读取内容，直接按路径引用处理
const BINARY_RE=/\.(zip|7z|rar|tar|gz|tgz|bz2|xz|zst|iso|img|dmg|exe|dll|sys|msi|msix|appx|apk|aab|ipa|jar|class|so|o|obj|lib|a|pdb|bin|hex|elf|axf|wasm|pyc|mp3|wav|flac|aac|ogg|m4a|wma|mp4|mkv|mov|avi|wmv|flv|webm|m4v|psd|ai|sketch|fig|xd|blend|fbx|3ds|max|stl|step|stp|dwg|dxf|ttf|otf|woff2?|eot|doc|xls|ppt|vsd|mdb|accdb|db|sqlite|sqlite3|pst|ost|heic|tif|tiff|raw|cr2|nef|dng)$/i;
const OFFICE_ZIP_RE=/\.(pptx|pptm|potx|xlsx|xlsm|xltx|odt|ods|odp|epub)$/i;
export function validateFile(file,big=false){if(big&&BIG_DOC_RE.test(file.name)){if(file.size>BIG_DOC_BYTES)throw new UnreadableFileError('单个文档超过 1 GB，不能直接读取内容');}else if(file.size>MAX_BYTES)throw new UnreadableFileError('单个文件超过 15 MB，不能直接读取内容');if(file.size===0)throw new Error('文件内容为空');if(BINARY_RE.test(file.name)&&!IMAGE_RE.test(file.name))throw new UnreadableFileError('这种文件不能直接读取文字');}
const tags=(doc,name)=>Array.from(doc.getElementsByTagName(name));
const byNumber=(a,b)=>Number(a.match(/(\d+)\.xml$/)?.[1]||0)-Number(b.match(/(\d+)\.xml$/)?.[1]||0);
// 列号 A/B/…/AA → 0 起序号
const column=(ref)=>{let n=0;for(const ch of ref.replace(/\d+/g,''))n=n*26+ch.charCodeAt(0)-64;return n-1;};
/** pptx/xlsx/odt/ods/odp/epub：本质是 zip 里的 XML，抽出纯文字；按幻灯片/工作表分段，大文档按段存成「页」 */
async function officeParts(file,parser){
 const xml=text=>parser.parseFromString(text||'<empty/>','application/xml');
 const {default:JSZip}=await import('jszip');const zip=await JSZip.loadAsync(await file.arrayBuffer()).catch(()=>{throw new UnreadableFileError('文件已损坏或不是有效的 Office 文档');});
 const read=name=>zip.file(name)?.async('string')??Promise.resolve('');
 const names=Object.keys(zip.files);const ext=file.name.split('.').pop().toLowerCase();const out=[];
 if(/^ppt|^pot/.test(ext)){
  const slides=names.filter(name=>/^ppt\/slides\/slide\d+\.xml$/.test(name)).sort(byNumber);
  for(const name of slides){
   const number=name.match(/slide(\d+)\.xml$/)[1],doc=xml(await read(name));
   const paragraphs=tags(doc,'a:p').map(p=>tags(p,'a:t').map(t=>t.textContent||'').join('')).filter(line=>line.trim());
   const note=tags(xml(await read('ppt/notesSlides/notesSlide'+number+'.xml')),'a:t').map(t=>t.textContent||'').join(' ').trim();
   out.push({title:paragraphs[0]?.slice(0,120),text:[...paragraphs,...(note?['（备注）'+note]:[])].join('\n')});
  }
 }else if(/^xl/.test(ext)){
  const shared=tags(xml(await read('xl/sharedStrings.xml')),'si').map(si=>tags(si,'t').map(t=>t.textContent||'').join(''));
  const sheetNames=tags(xml(await read('xl/workbook.xml')),'sheet').map(sheet=>sheet.getAttribute('name')||'');
  const sheets=names.filter(name=>/^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort(byNumber);
  for(const [index,name] of sheets.entries()){
   const rows=[];
   for(const row of tags(xml(await read(name)),'row')){
    const cells=[];
    for(const cell of tags(row,'c')){const type=cell.getAttribute('t'),raw=tags(cell,'v')[0]?.textContent??'';const value=type==='s'?shared[Number(raw)]??'':type==='inlineStr'?tags(cell,'t').map(t=>t.textContent||'').join(''):type==='b'?(raw==='1'?'TRUE':'FALSE'):raw;const at=column(cell.getAttribute('r')||'');cells[at>=0?at:cells.length]=value.replace(/[\t\r\n]+/g,' ');}
    if(cells.some(value=>value))rows.push(Array.from(cells,value=>value??'').join('\t'));
   }
   out.push({title:`工作表「${sheetNames[index]||'Sheet'+(index+1)}」`,text:`## 工作表「${sheetNames[index]||'Sheet'+(index+1)}」\n`+rows.join('\n')});
  }
 }else if(ext==='epub'){
  const pages=names.filter(name=>/\.(x?html?)$/i.test(name)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  for(const name of pages){const doc=parser.parseFromString(await read(name),'text/html');const body=doc.body||doc.getElementsByTagName('body')[0];const text=(body?.innerText||body?.textContent||'').replace(/\n{3,}/g,'\n\n').trim();if(text)out.push({text});}
 }else{
  const doc=xml(await read('content.xml'));
  if(ext==='ods'){for(const table of tags(doc,'table:table')){const rows=tags(table,'table:table-row').map(row=>tags(row,'table:table-cell').map(cell=>(cell.textContent||'').replace(/\s+/g,' ')).join('\t')).filter(line=>line.trim());if(rows.length)out.push({title:`工作表「${table.getAttribute('table:name')||''}」`,text:`## 工作表「${table.getAttribute('table:name')||''}」\n`+rows.join('\n')});}}
  else out.push(...chunkText(tags(doc,'*').filter(node=>node.tagName==='text:h'||node.tagName==='text:p').map(node=>node.textContent||'').filter(line=>line.trim()).join('\n\n')).map(text=>({text})));
 }
 return out;
}
/** RTF：去掉控制字与分组，保留正文（含 \'hh 与 \uN 字符） */
function rtfText(source){
 let text=source.replace(/\{\\\*[^{}]*\}/g,'').replace(/\{\\(fonttbl|colortbl|stylesheet|info|pict)[\s\S]*?\}\}?/g,'');
 text=text.replace(/\\u(-?\d+)\??/g,(_,n)=>String.fromCharCode((Number(n)+65536)%65536));
 const bytes=[];text=text.replace(/(?:\\'[0-9a-f]{2})+/gi,run=>{bytes.length=0;for(const hex of run.match(/[0-9a-f]{2}/gi)||[])bytes.push(parseInt(hex,16));return new TextDecoder('gb18030').decode(new Uint8Array(bytes));});
 return text.replace(/\\(par|line)\b ?/g,'\n').replace(/\\tab\b ?/g,'\t').replace(/\\[a-z]+-?\d* ?/gi,'').replace(/\\([{}\\])/g,'$1').replace(/[{}]/g,'').replace(/\n{3,}/g,'\n\n').trim();
}
/** 不看扩展名，按内容判断是不是文字：前 8 KB 没有 NUL 字节即按 UTF-8（失败退 GB18030）解码 */
function decodeTextFile(buffer){
 const bytes=new Uint8Array(buffer);
 // UTF-16 带 BOM 的文本（部分 Windows 导出的 .txt/.csv/.reg）
 if(bytes[0]===0xff&&bytes[1]===0xfe)return new TextDecoder('utf-16le').decode(bytes);
 if(bytes[0]===0xfe&&bytes[1]===0xff)return new TextDecoder('utf-16be').decode(bytes);
 if(bytes.subarray(0,8192).includes(0))return null;
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,'');}catch{return new TextDecoder('gb18030').decode(bytes);}
}
/** 没有页的概念的文字（Word、纯文本）按段落切成约 3000 字一「页」，方便按需翻页和页码预览 */
export function chunkText(text,size=3000){
 const out=[];let cur='';
 for(const para of text.split(/\n(?=\S)|\n{2,}/)){if(cur&&cur.length+para.length+1>size){out.push(cur);cur='';}
  // 单段超长（比如没有换行的日志）按长度硬切
  let rest=para;while(rest.length>size){if(cur){out.push(cur);cur='';}out.push(rest.slice(0,size));rest=rest.slice(size);}
  cur=cur?cur+'\n'+rest:rest;}
 if(cur.trim())out.push(cur);
 return out.length?out:[text];
}

/**
 * Word 文件本身没有固定分页（排版时才算），所以不能按字数切了当「页」——图多表多的 10 页文档会被算成 1 页。
 * 依次用：① Word 保存时记下的分页位置（w:lastRenderedPageBreak）、手动分页符、段前分页、分节符；
 * ② 没有分页记录（多为其他软件生成）时，按 docProps/app.xml 记的页数把段落按字数平均分开；③ 都没有才按约 3000 字切。
 * 读不出 document.xml 时返回 null，由调用方退回旧的纯文字提取。
 */
export async function wordPages(file,parser){
 const {default:JSZip}=await import('jszip');
 let zip;try{zip=await JSZip.loadAsync(await file.arrayBuffer());}catch{return null;}
 const body=await zip.file('word/document.xml')?.async('string');if(!body)return null;
 const root=parser.parseFromString(body,'application/xml').getElementsByTagName('w:body')[0];if(!root)return null;
 const pages=[],stack=[];let lines=[],line='',marked=false;
 const kids=(node,name)=>Array.from(node.childNodes).filter(child=>child.nodeName===name);
 const flushLine=()=>{if(line.trim())lines.push(line.replace(/\s+$/,''));line='';};
 // 上一页有内容才真正换页：Word 常在手动分页符之后再记一个 lastRenderedPageBreak，不能算成两页
 const pageBreak=()=>{marked=true;flushLine();if(lines.length){pages.push(lines.join('\n'));lines=[];}};
 const on=el=>!['0','false','off'].includes(el.getAttribute('w:val'));
 // 段落属性里的分节符（下一页、奇偶页）：本段结束后换页；连续分节不换页
 const sectionEnd=p=>{const sect=kids(p,'w:pPr').flatMap(pPr=>kids(pPr,'w:sectPr'))[0];return !!sect&&kids(sect,'w:type')[0]?.getAttribute('w:val')!=='continuous';};
 const walk=node=>{
  for(let child=node.firstChild;child;child=child.nextSibling){
   if(child.nodeType!==1)continue;const name=child.nodeName;
   if(name==='w:p'){stack.push(line);line='';walk(child);flushLine();line=stack.pop();if(sectionEnd(child))pageBreak();}
   else if(name==='w:t')line+=child.textContent||'';
   else if(name==='w:tab')line+='\t';
   else if(name==='w:cr')line+='\n';
   else if(name==='w:br'){const type=child.getAttribute('w:type');if(type==='page')pageBreak();else if(type!=='column')line+='\n';}
   else if(name==='w:lastRenderedPageBreak')pageBreak();
   else if(name==='w:pageBreakBefore'){if(on(child))pageBreak();}
   else if(name==='w:drawing'||name==='w:pict'||name==='w:object')line+='［图片］';
   else if(name==='w:sectPr'||name==='w:delText'||name==='w:instrText'||name==='w:rPr')continue;
   else walk(child);
  }
 };
 walk(root);flushLine();if(lines.length)pages.push(lines.join('\n'));
 if(!pages.length)return {pages:[],text:''};
 const text=pages.join('\n\n');
 if(marked&&pages.length>1)return {pages,text};
 // 没有分页记录：用文件里记的页数（Word/WPS 保存时写入）把段落按字数平均分到各页
 const stated=Number((await zip.file('docProps/app.xml')?.async('string')||'').match(/<(?:\w+:)?Pages>(\d+)</)?.[1]||0);
 if(stated>1){
  const paras=text.split('\n').filter(s=>s.trim()),total=paras.reduce((n,s)=>n+s.length,0)||1,out=[];let cur=[],size=0;
  for(const para of paras){cur.push(para);size+=para.length;if(out.length<stated-1&&size>=total*(out.length+1)/stated){out.push(cur.join('\n'));cur=[];}}
  if(cur.length)out.push(cur.join('\n'));
  if(out.length>1)return {pages:out,text};
 }
 return {pages:chunkText(text),text};
}

export async function nonPdfDocument(file,makeParser,extractWord){
 let text='',doc;
 if(/\.(docx|docm|dotx)$/i.test(file.name)){
  const word=await wordPages(file,makeParser()).catch(()=>null);
  if(word&&word.pages.length){text=word.text;doc={pages:word.pages.map((t,i)=>({n:i+1,text:t})),outline:[],scanned:[]};}
  else {text=await extractWord(file);doc={pages:chunkText(text).map((t,i)=>({n:i+1,text:t})),outline:[],scanned:[]};}
 }
 else if(OFFICE_ZIP_RE.test(file.name)){const parts=await officeParts(file,makeParser());text=parts.map(part=>part.text).join('\n\n');doc={pages:parts.map((part,i)=>({n:i+1,text:part.text})),outline:parts.map((part,i)=>part.title&&!/^第 \d+ 页$/.test(part.title)?{title:part.title,page:i+1}:null).filter(Boolean),scanned:[]};}
 else {const buffer=await file.arrayBuffer();const decoded=decodeTextFile(buffer);if(decoded===null)throw new UnreadableFileError('这不是可读取的文本文件');text=/\.rtf$/i.test(file.name)?rtfText(decoded):decoded;doc={pages:chunkText(text).map((t,i)=>({n:i+1,text:t})),outline:[],scanned:[]};}
 if(!text.trim()&&!doc.scanned.length)throw new UnreadableFileError('文件中没有可读取的文字');
 return {text,doc};
}

export async function pdfPages(pdf,{signal,onProgress,onSample}={}){
 const pages=[],scanned=[],outline=[],headings=[];
  for(let n=1;n<=pdf.numPages;n++){
   signal?.throwIfAborted();
   const page=await pdf.getPage(n),content=await page.getTextContent();
   const items=content.items.flatMap(item=>'str' in item?[item]:[]);
   const text=items.map(item=>item.str+(item.hasEOL?'\n':' ')).join('').trim();
   pages.push({n,text});if(!text)scanned.push(n);
   const first=items.find(item=>item.str.trim()),heading=first?.str.trim();
   if(first&&heading&&(first.height>=(items.at(-1)?.height||0)*1.15||/^第.{1,10}[章节]|^chapter\s/i.test(heading)))headings.push({title:heading.slice(0,120),page:n});
   page.cleanup();onProgress?.(n,pdf.numPages);
   if(onSample&&n===20&&n<pdf.numPages&&pages.some(p=>p.text)){
    // 完整索引只能一次写入。先问前面几页时直接发送独立摘录，后续页继续读取。
    const excerpt=pages.map(p=>'第 '+p.n+' 页\n'+(p.text||'（扫描页）')).join('\n\n');
    onSample(excerpt);
   }
  }
  try{
   const entries=[...(await pdf.getOutline()||[])].reverse();
   while(entries.length){
    const item=entries.pop(),dest=typeof item.dest==='string'?await pdf.getDestination(item.dest):item.dest;
    if(Array.isArray(dest)&&dest[0]!=null){
     const page=typeof dest[0]==='number'?dest[0]+1:await pdf.getPageIndex(dest[0])+1;
     if(item.title.trim()&&page>0&&page<=pdf.numPages)outline.push({title:item.title.trim().slice(0,120),page});
    }
    for(let i=item.items.length-1;i>=0;i--)entries.push(item.items[i]);
   }
  }catch{/* 有些书签损坏，仍可根据正文标题定位。 */}
  return {pages,outline:outline.length?outline:headings,scanned};
 }
