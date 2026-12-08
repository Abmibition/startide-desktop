const path=require('node:path');
const {spawn}=require('node:child_process');
function updateArguments({executable,pid}){
 if(!path.isAbsolute(executable)||path.basename(executable).toLowerCase()!=='startide.exe'||!Number.isSafeInteger(pid)||pid<=0)throw new Error('无法确定当前程序的更新位置。');
 return ['/S','/UPDATE','/WAITPID='+pid,'/TARGET=',path.dirname(executable)];
}
async function launch(file,options){
 const args=updateArguments(options);
 await new Promise((resolve,reject)=>{const child=spawn(file,args,{detached:true,stdio:'ignore',windowsHide:true});child.once('error',reject);child.once('spawn',()=>{child.unref();resolve();});});
 return {file,args};
}
module.exports={launch,updateArguments};
