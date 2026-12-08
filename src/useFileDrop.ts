import {useEffect,useRef,useState} from 'react';
export function isFileTransfer(transfer:DataTransfer|null){return !!transfer&&(Array.from(transfer.types||[]).includes('Files')||Array.from(transfer.items||[]).some(item=>item.kind==='file'));}
export function droppedFiles(transfer:DataTransfer){
 const files:File[]=[];const folders:File[]=[];let directories=0;
 for(const item of Array.from(transfer.items||[])){if(item.kind!=='file')continue;const entry=item.webkitGetAsEntry?.();if(entry?.isDirectory){directories++;const folder=item.getAsFile();if(folder)folders.push(folder);continue;}const file=item.getAsFile();if(file)files.push(file);}
 if(!files.length&&!directories)files.push(...Array.from(transfer.files||[]));
 return {files,folders,directories};
}
export function useFileDrop(options:{enabled:boolean;ready:boolean;busy:boolean;imagesOnly:boolean;onFiles:(files:File[])=>Promise<void>;onFolders?:(folders:File[])=>Promise<void>;onNotice:(message:string)=>void}){
 const current=useRef(options);current.current=options;const [active,setActive]=useState(false);
 useEffect(()=>{if(!options.enabled)return;let depth=0;
  const inside=(event:DragEvent)=>event.target instanceof Element&&!!event.target.closest('main.main,.attachment-preview-panel,.preview-panel');
  const reset=()=>{depth=0;setActive(false);};
  const enter=(event:DragEvent)=>{if(!isFileTransfer(event.dataTransfer))return;event.preventDefault();depth++;if(current.current.ready&&inside(event))setActive(true);};
  const over=(event:DragEvent)=>{if(!isFileTransfer(event.dataTransfer))return;event.preventDefault();const allowed=current.current.ready&&inside(event);event.dataTransfer!.dropEffect=allowed&&!current.current.busy?'copy':'none';setActive(allowed);};
  const leave=(event:DragEvent)=>{if(!isFileTransfer(event.dataTransfer)&&!depth)return;depth=Math.max(0,depth-1);if(!depth)setActive(false);};
  const drop=(event:DragEvent)=>{if(!isFileTransfer(event.dataTransfer))return;event.preventDefault();reset();const state=current.current;if(!state.ready||!inside(event))return;if(state.busy){state.onNotice('附件正在读取，请稍后再拖入');return;}const result=droppedFiles(event.dataTransfer!);let files=result.files;if(result.directories){if(state.onFolders&&result.folders.length)void state.onFolders(result.folders).catch(error=>state.onNotice(error instanceof Error?error.message:String(error)));else state.onNotice('文件夹请通过侧边栏添加为工作区');}if(state.imagesOnly){const images=files.filter(file=>file.type.startsWith('image/')||/\.(png|jpe?g|webp|gif|heic|heif)$/i.test(file.name));if(images.length!==files.length)state.onNotice('图像模式只接收图片，文档请切回普通对话后添加');files=images;}if(files.length)void state.onFiles(files).catch(error=>state.onNotice(error instanceof Error?error.message:String(error)));};
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape')reset();};
  window.addEventListener('dragenter',enter);window.addEventListener('dragover',over);window.addEventListener('dragleave',leave);window.addEventListener('drop',drop);window.addEventListener('blur',reset);window.addEventListener('keydown',key);
  return()=>{window.removeEventListener('dragenter',enter);window.removeEventListener('dragover',over);window.removeEventListener('dragleave',leave);window.removeEventListener('drop',drop);window.removeEventListener('blur',reset);window.removeEventListener('keydown',key);};
 },[options.enabled]);
 return active&&options.ready;
}
