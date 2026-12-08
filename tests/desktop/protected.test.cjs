const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execSync}=require('node:child_process');
const guard=require('../../desktop/protected.cjs');
const R=String.raw;

function setup(){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'st-protected-'));
  const data=path.join(tmp,'Roaming','StarTide');
  for(const dir of ['vault','automation',path.join('claude-code','workspace')])fs.mkdirSync(path.join(data,dir),{recursive:true});
  fs.writeFileSync(path.join(data,'vault','master.key'),'x');
  const ws=path.join(tmp,'ws');fs.mkdirSync(ws);
  guard.configure({data,allow:[path.join(data,'automation'),path.join(data,'claude-code','workspace')]});
  return {tmp,data,ws};
}

test('数据目录：路径、联接与命令写法一律拦截',async()=>{
  const {tmp,data,ws}=setup();
  try{
    const link=path.join(ws,'link');
    let junction=false;try{execSync(`mklink /J "${link}" "${path.join(data,'vault')}"`,{shell:'cmd.exe',stdio:'ignore'});junction=true;}catch{}
    const blocked=[
      {path:path.join(data,'vault','master.key')},
      {file_path:data.toUpperCase().split(path.sep).join('/')+'/vault/history.vault'},
      {path:path.relative(ws,path.join(data,'vault'))},
      {command:R`Get-ChildItem $env:APPDATA\StarTide\vault`},
      {command:R`type "%APPDATA%\StarTide\Local State"`},
      {command:"$d=[Environment]::GetFolderPath('ApplicationData'); gci (Join-Path $d 'StarTide')"},
      {command:'cat ~/AppData/Roaming/StarTide/vault/providers.vault'},
      {command:R`Get-Content .\master.key`},
      {command:'Get-Content "'+path.join(data,'vault','history.vault')+'"'},
      {command:'gci "'+path.join(data,'automation')+R`\..\vault"`},
      {command:R`gci $env:APPDATA\StarTide\automation\..\vault`},
      {pattern:'**/*.vault',path:data},
      ...(junction?[{path:'link/master.key'}]:[]),
    ];
    for(const args of blocked)assert.equal(await guard.callTouchesProtected(args,ws),true,JSON.stringify(args));
    if(junction)execSync(`rmdir "${link}"`,{shell:'cmd.exe'});
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('数据目录：不误伤安装目录、正文内容、自动化与草稿目录',async()=>{
  const {tmp,data,ws}=setup();
  try{
    const allowed=[
      {command:R`Get-Item $env:LOCALAPPDATA\Programs\StarTide\StarTide.exe`},
      {path:'src/app.ts'},
      {path:'notes.md',content:R`数据在 %APPDATA%\StarTide\vault 里`},
      {query:'StarTide',path:'.'},
      {path:path.join(data,'automation','job.ps1')},
      {file_path:path.join(data,'claude-code','workspace','a.txt')},
      {command:'& "'+path.join(data,'automation','job.ps1')+'"'},
      {command:R`Get-ChildItem $env:APPDATA\StarTide\automation`},
      {command:'cd "'+path.join(os.homedir(),'code','startide-windows')+'"; npm run build'},
    ];
    for(const args of allowed)assert.equal(await guard.callTouchesProtected(args,ws),false,JSON.stringify(args));
    assert.equal(guard.insideData(path.join(data,'automation')),true);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('上爬与解密命令识别',()=>{
  assert.equal(guard.climbsOut(R`Get-Content ..\..\vault\master.key`),true);
  assert.equal(guard.climbsOut('npm run build -- --mode=prod'),false);
  assert.equal(guard.callDecrypts({command:'[Security.Cryptography.ProtectedData]::Unprotect($b,$null,"CurrentUser")'}),true);
  assert.equal(guard.callDecrypts({command:'git status'}),false);
});
