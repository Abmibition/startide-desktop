// 拖入的本机文件/文件夹 → 路径引用（类似 DeepSeek 输入框里的「📁 .cage-tools/」）。
// 只记路径不读内容；模型需要时用文件工具只读访问（后端按 readRoots 放行，工作区外也只读）。
// label 与发给模型的文字都在拖入时定好、写进消息，之后不随工作区切换而变，保证请求前缀稳定、不影响缓存命中。
import type {Attachment,Message} from './types';
import {uid} from './types';
const trimEnd=(value:string)=>value.replace(/[\\/]+$/,'');
const baseName=(value:string)=>trimEnd(value).split(/[\\/]/).pop()||value;
export function insideFolder(target:string,folder?:string){
 if(!folder)return '';const a=trimEnd(target),b=trimEnd(folder);
 if(a.toLowerCase()===b.toLowerCase())return '.';
 const lower=a.toLowerCase(),prefix=b.toLowerCase();
 return lower.startsWith(prefix+'\\')||lower.startsWith(prefix+'/')?a.slice(b.length+1).replace(/\\/g,'/'):'';
}
export function referenceAttachment(path:string,folder:boolean,size=0,workspacePath?:string):Attachment{
 const relative=insideFolder(path,workspacePath);
 const label=(relative&&relative!=='.'?relative:baseName(path))+(folder?'/':'');
 return {id:uid(),name:baseName(path),kind:'reference',mime:folder?'inode/directory':'application/octet-stream',size,path:trimEnd(path)||path,folder,label};
}
export function referenceBlock(refs:Attachment[]){
 if(!refs.length)return '';
 const lines=refs.map(ref=>`- ${ref.folder?'文件夹':'文件'}：${ref.path}${ref.note?'（'+ref.note+'）':''}${ref.label&&ref.label.replace(/\/$/,'')!==ref.name?`（工作区内路径 ${ref.label}）`:''}`);
 return `\n\n<referenced_paths>\n${lines.join('\n')}\n</referenced_paths>\n（以上是用户拖入引用的本机路径，内容没有附上。需要时用文件工具查看，工作区外的路径只能读取。）`;
}
export const referencePaths=(messages:Pick<Message,'attachments'>[])=>[...new Set(messages.flatMap(message=>message.attachments||[]).filter(item=>item.kind==='reference'&&item.path).map(item=>item.path!))].slice(-32);
