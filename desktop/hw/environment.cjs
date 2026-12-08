const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {windows,psExe,psArgs,run} = require('./process.cjs');
const {inventory} = require('./inventory.cjs');
const {cleanObserve,cleanListen,projectObserve,legacyPhoto,portName} = require('./plan.cjs');
const {quote,inside} = require('./project.cjs');
const {probeSetup,flashProbeKind,adapters} = require('./probe.cjs');
const {toolDirs} = require('./toolpaths.cjs');

// URL 留给中枢核对。只接受表内厂商的固定 HTTPS 包和对应签名，界面只能传 id。
const drivers = {
  ch340:{label:'沁恒 CH340/CH341',ids:['1A86:7523','1A86:5523'],publisher:'Nanjing Qinheng Microelectronics Co., Ltd.',source:'https://wch.invalid/ch341ser.zip'},
  cp210x:{label:'Silicon Labs CP210x',ids:['10C4:EA60'],publisher:'Silicon Laboratories Inc.',source:'https://silabs.invalid/cp210x.zip'},
  stlink:{label:'ST-Link',ids:['0483:3748','0483:374B','0483:374E','0483:374F','0483:3752','0483:3753','0483:3754','0483:3757'],publisher:'STMicroelectronics',source:'https://st.invalid/stlink.zip'},
  jlink:{label:'SEGGER J-Link',ids:['1366:0101','1366:0105'],publisher:'SEGGER Microcontroller GmbH',source:'https://segger.invalid/jlink.zip'},
};
const toolSources={uv4:'keil',stm32cubeidec:'st',stm32_programmer_cli:'st',pio:'platformio',platformio:'platformio','arduino-cli':'arduino','idf.py':'espressif',esptool:'espressif','esptool.py':'espressif',avrdude:'avrdude',jlink:'segger',jlinkexe:'segger',stcgal:'stcgal',cmake:'cmake',make:'gnu',python:'python',python3:'python',npm:'nodejs',openocd:'openocd','probe-rs':'probe-rs'};
// 只检查命令位置，环境检查不能运行未经确认的项目命令或触发烧录。
function executables(command) {
  return command.split(/\s*(?:&&|;)\s*/).map(part=>part.trim().replace(/^&\s*/, '').match(/^(?:"([^"]+)"|'([^']+)'|([^\s]+))/)?.slice(1).find(Boolean)).filter(name=>name && !/^cd$/i.test(name));
}
// 先找 PATH，再找常见安装位置（Keil、CubeProgrammer 等装好后不进 PATH，执行时会自动接上这些目录）
async function locate(exe,root) {
  const extensions=windows && !path.extname(exe)?(process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';'):[''];
  const pathDirs=(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  const groups=/[\\/]/.test(exe)?[[root]]:[pathDirs,await toolDirs()];
  for (const [i,dirs] of groups.entries()) for (const dir of dirs) for (const ext of extensions) {
    const candidate=path.resolve(dir,exe+ext);
    try { await fs.access(candidate,fs.constants.X_OK); if ((await fs.stat(candidate)).isFile()) return i===1?Object.assign(new String(candidate),{offPath:true}):candidate; } catch {}
  }
  return '';
}
async function probeTool(file,id,signal) {
  const flags={python:'--version',python3:'--version',cmake:'--version',make:'--version',npm:'--version',pio:'--version',platformio:'--version','arduino-cli':'version','idf.py':'--version',esptool:'version','esptool.py':'version',avrdude:'-?',stm32_programmer_cli:'-version',openocd:'--version','probe-rs':'--version',stcgal:'--version'};
  const flag=flags[id.toLowerCase()];
  if (!flag) return {ok:true,detail:file};
  const result=windows?await run(psExe(),psArgs('& '+quote(file)+' '+flag+'; exit $LASTEXITCODE'),{cwd:os.tmpdir(),signal}):await run(file,[flag],{cwd:os.tmpdir(),signal});
  // 部分 avrdude 版本用非零状态结束帮助页，看到本工具的用法也能证明它已启动。
  const ok=result.ok || id.toLowerCase()==='avrdude' && /usage:\s*avrdude\b/i.test(result.output);
  return {ok,detail:file+' · '+result.output.trim().split(/\r?\n/)[0]};
}
const usbHint='没找到 USB 转串口，看串口要插 USB-TTL（TX→板子 RX、RX→板子 TX、共地，VCC 不接）。';
async function checkSerial(settings,ports,probe,signal,flashed) {
  const available=ports.filter(p=>p.kind!=='bluetooth');
  const hint=ports.length && !available.length?usbHint:'';
  const port=settings.port || (available.length===1 && available[0].path);
  if (port) {
    const prefix=port+' · '+settings.baud+' baud。';
    try {
      const reading=await probe(port,settings.baud,signal);
      if (reading?.error) return {state:'fail',detail:prefix+'串口已打开，接收中断。'+reading.error+' '+hint};
      if ((reading?.received ?? reading)!==false) return {state:'ok',detail:prefix+'串口能打开，已收到数据。'+hint};
      return {state:flashed?'fail':'later',detail:prefix+'串口能打开，尚未收到数据。'+(flashed?'请检查波特率、接线和固件输出。':'烧录会打印的固件后再检查。')+hint};
    } catch (error) {signal?.throwIfAborted();return {state:'fail',detail:prefix+'串口未能打开，无法检查数据。'+error.message+' '+hint};}
  }
  if (available.length>1) {
    const live=[],open=[];
    for (const p of available) {
      try {const reading=await probe(p.path,settings.baud,signal);open.push(p.path);if ((reading?.received ?? reading)!==false) live.push(p.path);}
      catch {signal?.throwIfAborted();}
    }
    const status=open.length?'能打开 '+open.join('、')+'。':'这些串口都未能打开。';
    const detail=live.length?live.join('、')+' 在 '+settings.baud+' 波特率下收到了数据，请在「查看 / 修改配置」里选它。':
      available.map(p=>p.path).join('、')+' 在 '+settings.baud+' 波特率下都没收到数据，请选择板子接的串口。';
    return {state:'fail',detail:'还没选用哪个串口。'+status+detail};
  }
  return {state:'fail',detail:(hint || '请接上板子的串口并选择端口。')+'尚未打开板子的串口，无法检查数据。'};
}
async function captureStatus(deps) {
  const status=await deps.getMcp?.()?.extensions?.handlers()['phone.status']?.({});
  const online=status?.enabled===false?[]:status?.devices?.filter(d=>d.online) || [];
  return {online:online.length>0,mounted:online.some(d=>d.mounted===true || d.setupMode===true)};
}
async function envCheck(deps,workspace,config,{observe=projectObserve(config),signal,probe,scan=inventory,flashed=false,pinned}={}) {
  const items=[];
  signal?.throwIfAborted();
  const {methods}=cleanObserve(observe),serial=methods.includes('serial'),reading=methods.includes('probe'),photo=legacyPhoto(observe);
  const listen=serial?cleanListen(observe?.listen ?? config.listen ?? [],config.serial?.port):[];
  const required=flashProbeKind(config.flash);
  const snapshot=serial || reading || required?await scan({serial}):{ports:[],devices:[]};
  const {devices,probes=[]}=snapshot,ports=serial?snapshot.ports:[];
  const known=new Set();
  for (const [id,driver] of Object.entries(drivers)) {
    const probeDriver=reading && (pinned?.probeKind?pinned.probeKind===id:adapters[config.probe?.tool]?.kinds.includes(id));
    if (!serial && id!==required && !probeDriver) continue;
    const matches=devices.filter(d=>driver.ids.includes((d.vid+':'+d.pid).toUpperCase()));
    if (!matches.length) continue;
    known.add(id);
    const ok=matches.every(d=>d.ok);
    const names=[...new Set(matches.filter(d=>ok || !d.ok).map(d=>d.label || driver.label))];
    items.push({key:'driver.'+id,label:driver.label,ok,detail:names.join('、'),...(!ok?{fix:{kind:'driver',id,source:driver.source}}:{})});
  }
  if (serial && !known.size) items.push({key:'devices',label:'已连接设备',ok:ports.length>0 || !config.serial,detail:[...ports,...probes].map(p=>p.label).join('、') || '未识别到已知串口芯片或烧录器。'});
  if (required && !probes.some(p=>p.kind===required) && !known.has(required)) {
    const name={stlink:'ST-Link',jlink:'J-Link',daplink:'CMSIS-DAP'}[required];
    items.push({key:'flash.probe',label:'烧录器',ok:false,detail:'烧录配置使用 '+name+'，请连接对应的烧录器并检查驱动。'});
  }
  for (const [key,label] of [['build','编译'],['flash','烧录或部署']]) {
    if (!config[key]) {
      const later=(!config.kind || config.kind==='unknown') && !config.build && !config.flash;
      items.push({key,label,ok:false,state:later?'later':'fail',detail:later?'等工程方案确认后再检查'+label+'工具。':'请确认'+label+'命令。'});
      continue;
    }
    for (const exe of new Set(executables(config[key]))) {
      const found=await locate(exe,workspace.path), id=path.basename(exe).replace(/\.(?:exe|cmd|bat)$/i,'');
      const source=toolSources[id.toLowerCase()];
      const info=found && !/[\\/]/.test(exe)?await probeTool(String(found),id,signal).catch(e=>({ok:false,detail:e.message})):{ok:!!found,detail:found?String(found):'没找到 '+id+'。如果已经装了，可能装在不常见的位置：把它所在的文件夹加进系统 PATH，或在项目配置里写完整路径。'};
      if (found?.offPath && info.ok) info.detail+='（不在 PATH 里，StarTide 运行时会自动带上这个目录）';
      items.push({key:key+'.'+id,label:label+'工具 '+id,...info,...(!info.ok && source?{fix:{kind:'tool',id,source:'https://'+source+'.invalid/download'}}:{})});
    }
  }
  const channels=[...(serial && config.serial?[{key:'serial',label:'主串口',settings:config.serial}]:[]),...listen.map(s=>({key:'listen.'+s.port,label:'监听串口 '+(s.purpose || s.port),settings:s}))];
  const monitors=new Set(listen.map(s=>portName(s.port)));
  for (const {key,label,settings} of channels) {
    const candidates=key==='serial'?ports.filter(p=>!monitors.has(portName(p.path))):ports;
    const info=await checkSerial(settings,candidates,probe,signal,flashed);
    items.push({key,label,...info,ok:info.state==='ok'});
  }
  if (serial && !photo && !config.serial) items.push({key:'serial',label:'主串口',ok:false,detail:'已选择串口观察，请确认主串口和波特率。'});
  else if (serial && !channels.length && ports.length && ports.every(p=>p.kind==='bluetooth')) items.push({key:'serial',label:'串口观察',ok:true,state:'ok',detail:'本项目未配置串口观察。'+usbHint});
  const media=methods.filter(m=>m==='photo' || m==='video');
  if (media.length) {
    const {online,mounted}=await captureStatus(deps);
    const ok=photo==='auto'?mounted:online;
    for (const key of photo?['phone']:media) items.push({key,label:{phone:'手机观察',photo:'拍照观察',video:'录像观察'}[key],ok,mounted,
      detail:ok?'已连接手机':photo==='auto'?'请连接已配对的手机，并在手机上开启架设模式。':'请连接已配对的手机。'});
  }
  if (methods.includes('confirm')) items.push({key:'confirm',label:'人工确认或填数',ok:true,detail:'可在电脑上确认现象，也可用已配对的手机填写读数。'});
  if (reading) {
    let ok=false,detail;
    try {
      const setup=await probeSetup(config,workspace.path,probes,pinned);
      if (config.probe.elf && !(await fs.stat(await inside(deps.workspaces,workspace.path,config.probe.elf.replaceAll('\\',path.sep)))).isFile()) throw new Error('请选择本次固件的 ELF 或 AXF 文件。');
      ok=true;detail=setup.exe+'，烧录器 '+setup.uid+'。'+(setup.tool==='jlink'?'部分芯片在读取时可能短暂停核。':'将以运行中连接的方式读取。');
    } catch (error) {detail=error.code==='ENOENT'?'找不到已确认的 ELF 或 AXF，请先编译固件或核对路径。':error.message;}
    items.push({key:'probe',label:'调试器只读观察',ok,detail});
  }
  return {ports,probes,items:items.map(item=>({state:item.ok?'ok':'fail',...item}))};
}
const installScript=`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Expand-Archive -LiteralPath $env:STARTIDE_PACKAGE -DestinationPath $env:STARTIDE_STAGE
$infs=@(Get-ChildItem -LiteralPath $env:STARTIDE_STAGE -Filter *.inf -Recurse)
if(!$infs.Count){throw '驱动包没有 INF'}
foreach($inf in $infs){
 $catalogs=@(Select-String -LiteralPath $inf.FullName -Pattern '^\\s*CatalogFile(?:\\.[\\w.]+)?\\s*=\\s*"?([\\w. -]+\\.cat)"?\\s*(?:;.*)?$' | ForEach-Object {$_.Matches[0].Groups[1].Value} | Sort-Object -Unique)
 if(!$catalogs.Count){throw '驱动缺少签名目录'}
 foreach($cat in $catalogs){
  $sig=Get-AuthenticodeSignature -LiteralPath (Join-Path $inf.DirectoryName $cat)
  if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.GetNameInfo('SimpleName',$false) -ne $env:STARTIDE_PUBLISHER){throw '驱动签名或发布者不匹配'}
 }
}
$exe=Join-Path $env:SystemRoot 'System32\\pnputil.exe'
$p=Start-Process -FilePath $exe -ArgumentList ('/add-driver "'+(Join-Path $env:STARTIDE_STAGE '*.inf')+'" /subdirs /install') -Verb RunAs -PassThru -Wait
exit $p.ExitCode
`;
async function installDriver(deps,{id}) {
  if (!windows) return {ok:false,detail:'当前系统不支持安装 Windows 驱动。'};
  const driver=Object.hasOwn(drivers,id) && drivers[id];
  if (!driver || !driver.source.startsWith('https://') || new URL(driver.source).hostname.endsWith('.invalid')) return {ok:false,detail:'尚未配置此厂商的官方驱动来源。'};
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'startide-driver-'));
  try {
    const response=await deps.fetcher(driver.source,{redirect:'error'});
    if (!response.ok || response.url && response.url !== driver.source) throw new Error('官方驱动下载失败。');
    const archive=path.join(dir,'driver.zip'), stage=path.join(dir,'verified');
    await fs.writeFile(archive,Buffer.from(await response.arrayBuffer()),{flag:'wx'});
    const result=await run(psExe(),psArgs(installScript),{env:{...process.env,STARTIDE_PACKAGE:archive,STARTIDE_STAGE:stage,STARTIDE_PUBLISHER:driver.publisher}});
    return {ok:result.ok || result.code===3010,detail:result.summary || (result.ok?'已安装驱动。':'驱动安装退出码 '+result.code)};
  } catch (error) { return {ok:false,detail:error.message}; } finally { await fs.rm(dir,{recursive:true,force:true}); }
}
module.exports={inventory,envCheck,captureStatus,installDriver,drivers};
