import {desktop} from './desktop';
type FileKind='history'|'image'|'document'|'plugin'|'preview';
export async function pickDesktopFiles(kind:FileKind):Promise<File[]>{
 if(!desktop)return [];
 const {files}=await desktop.invoke<{files:{token:string;name:string;size:number;type:string}[]}>('desktop.chooseFiles',{kind});
 const output:File[]=[];
 for(const file of files){
  try{
   const parts:BlobPart[]=[];
   for(let offset=0;offset<file.size;offset+=3*1024*1024){const {data}=await desktop.invoke<{data:Uint8Array}>('desktop.readSelectedFile',{token:file.token,offset});parts.push(new Uint8Array(data));}
   output.push(new File(parts,file.name,{type:file.type}));
  }finally{await desktop.invoke('desktop.releaseSelectedFile',{token:file.token});}
 }
 return output;
}
export async function readBundledText(name:string){
 if(desktop)return (await desktop.invoke<{text:string}>('desktop.readAsset',{name})).text;
 const response=await fetch('/'+name);if(!response.ok)throw new Error('资源读取失败。');return response.text();
}
