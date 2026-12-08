const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createInterface} = require('node:readline');
const {windows,startPowerShell} = require('./process.cjs');
const {portName} = require('./plan.cjs');

const chips=[
  ['CH340',/^1A86:7523$/,/\bCH340/i],
  ['CH341',/^(?:1A86|4348):5523$/,/\bCH341|ch341-uart/i],
  ['CP210x',/^10C4:EA(?:60|63|70|71|7A|7B)$/,/\bCP210/i],
  ['FTDI',/^0403:(?:6001|6010|6011|6014|6015)$/,/\bFTDI|\bFT(?:232|2232|4232)|ftdi_sio/i],
  ['PL2303',/^067B:(?:2303|23[ACDEF]3)$/,/\bPL2303/i],
];
function probeKind({vid,pid,label=''}) {
  const id=vid+':'+pid;
  if (/^0483:(?:374[8BEF]|375[2347])$/.test(id) || /\bST[- ]?LINK/i.test(label)) return 'stlink';
  if (vid==='1366' || /\bJ[- ]?Link/i.test(label)) return 'jlink';
  if (id==='0D28:0204' || /DAP[- ]?Link|CMSIS[- ]DAP|mbed Serial Port/i.test(label)) return 'daplink';
  if (/^1A86:801[02]$/.test(id) || /WCH[- ]?Link/i.test(label)) return 'wchlink';
}
const probeNames={stlink:'ST-Link',jlink:'J-Link',daplink:'DAPLink',wchlink:'WCH-Link'};
function describePort(port,parentProbe) {
  const {vid,pid}=port, id=vid+':'+pid, device=port.label || '', info=[device,port.driver,port.instance,port.path].join(' ');
  let kind='other', name=device && device!==port.path?device:'其他串口';
  const probe=probeKind(port) || parentProbe, chip=chips.find(([,ids,hint])=>ids.test(id) || hint.test(info));
  if (/BTHENUM\\|BTHMODEM|Bluetooth|蓝牙|\/rfcomm\d+/i.test(info)) {
    kind='bluetooth';name='蓝牙虚拟串口（不是板子）';
  } else if (probe && probe!=='wchlink' && id!=='0483:3748') {
    kind='probe-vcp';name=probeNames[probe]+' 自带虚拟串口';
  } else if (chip) {
    kind='usb-serial';name=chip[0]+' USB 转串口';
  }
  return {path:port.path,label:port.path+' · '+name,kind,...(device?{device}:{}),...(vid && pid?{vid,pid}:{})};
}
function summarize(devices,ports,withIds=false) {
  // 同一复合设备的调试接口和虚拟串口共享容器；两支同型号的烧录器仍分别显示。
  const probes=new Map(),containers=new Map(),parents=new Map();
  if (withIds) for (const d of devices) {
    if (!d.container || !d.uid) continue;
    // 通用 USB 父设备可能只有序列号，CMSIS-DAP 的名字反而在子接口上。容器和 VID/PID 都要相符。
    const key=[d.container,d.vid,d.pid].join(':');
    if (!parents.has(key)) parents.set(key,d.uid);
    else if (parents.get(key)!==d.uid) parents.set(key,null);
  }
  for (const d of devices) {
    const kind=probeKind(d);
    if (!kind) continue;
    const container=d.container || d.instance;
    if (container) containers.set(container,kind);
    const key=kind+':'+(container || d.label);
    const label=d.vid==='0483' && d.pid==='3748'?'ST-Link V2 烧录器（无虚拟串口）':probeNames[kind]+' 烧录器';
    const uid=d.container?parents.get([d.container,d.vid,d.pid].join(':')):d.uid;
    const id=uid?{uid,vid:d.vid,pid:d.pid}:probes.get(key);
    probes.set(key,{kind,label,...(withIds && id?.uid?{uid:id.uid,vid:id.vid,pid:id.pid}:{})});
  }
  return {ports:ports.map(port=>describePort(port,containers.get(port.container))),probes:[...probes.values()],devices};
}
const windowsScript=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
while ($null -ne ($scope=[Console]::ReadLine())) {
 try {
  try { $pnp=@(Get-PnpDevice -PresentOnly -ErrorAction Stop) }
  catch { $pnp=@(Get-CimInstance Win32_PnPEntity | Where-Object {$_.Present -ne $false -and $_.ConfigManagerErrorCode -ne 45}) }
  $rows=@(foreach ($d in $pnp) {
   $id=$d.PNPDeviceID
   if (!$id) { $id=$d.InstanceId }
   $name=$d.FriendlyName
   if (!$name) { $name=$d.Name }
   if ($scope -eq 'probes' -and ($id -notmatch '^(USB|HID)\\' -or $d.PNPClass -eq 'Ports' -or $d.Class -eq 'Ports')) { continue }
   if ($id -notmatch '^(USB|FTDIBUS|BTHENUM|BTHMODEM|HID)\\' -and $d.PNPClass -ne 'Ports' -and $d.Class -ne 'Ports' -and $name -notmatch '\bCOM\d+\b') { continue }
   $reg='HKLM:\SYSTEM\CurrentControlSet\Enum\'+$id
   $port=$null
   if ($scope -ne 'probes') {
    if ($name -match '\((COM\d+)\)') { $port=$Matches[1] }
    elseif ($d.PNPClass -eq 'Ports' -or $d.Class -eq 'Ports') {
     $port=Get-ItemPropertyValue -LiteralPath ($reg+'\Device Parameters') -Name PortName -ErrorAction SilentlyContinue
    }
   }
   @{instance=$id;hardware=($d.HardwareID -join ' ');label=$name;path=$port;driver=$d.Service;ok=($d.Status -eq 'OK');container=(Get-ItemPropertyValue -LiteralPath $reg -Name ContainerID -ErrorAction SilentlyContinue)}
  })
  $names=@()
  $map=@{}
  if ($scope -ne 'probes') {
   $names=@([IO.Ports.SerialPort]::GetPortNames())
   $serial=Get-Item -LiteralPath 'HKLM:\HARDWARE\DEVICEMAP\SERIALCOMM' -ErrorAction SilentlyContinue
   if ($serial) { foreach ($key in $serial.GetValueNames()) { $map[$serial.GetValue($key)]=$key } }
  }
  $result=@{rows=$rows;names=$names;map=$map}
  [Console]::WriteLine((ConvertTo-Json -InputObject $result -Depth 4 -Compress))
 } catch { [Console]::WriteLine((ConvertTo-Json -InputObject @{error=$_.Exception.Message} -Compress)) }
}
`;
function windowsInventory({rows,names,map={}},withIds=false) {
  const devices=rows.map(row=>{
    const ids=(row.instance+' '+row.hardware).match(/VID_([0-9a-f]{4})[&+]PID_([0-9a-f]{4})/i);
    const uid=withIds && /^USB\\VID_[\da-f]{4}&PID_[\da-f]{4}\\([a-z\d_-]+)$/i.exec(row.instance)?.[1];
    return {...row,vid:ids?.[1].toUpperCase() || '',pid:ids?.[2].toUpperCase() || '',...(uid?{uid}:{})};
  });
  const byPort=new Map(devices.filter(d=>d.path).map(d=>[portName(d.path),d]));
  const drivers=new Map(Object.entries(map).map(([p,driver])=>[portName(p),driver]));
  const paths=new Set([...names.map(portName),...drivers.keys(),...byPort.keys()].filter(p=>/^COM[1-9]\d*$/.test(p)));
  const ports=[...paths].sort((a,b)=>Number(a.slice(3))-Number(b.slice(3))).map(p=>{
    const d=byPort.get(p);
    return {...d,path:p,driver:[d?.driver,drivers.get(p)].filter(Boolean).join(' ')};
  });
  return summarize(devices,ports,withIds);
}
// 枚举和串口读取共用常驻 PowerShell 的启动方式。设备没变也要重新查询，热插拔时不能用上一次的快照。
function windowsScanner(start=startPowerShell,timeoutMs=process.env.STARTIDE_SCAN_NO_TIMEOUT==='1'?null:15000,serial=true) {
  let child,pending,timer;
  const finish=(proc,error)=>{
    if (child!==proc) return;
    clearTimeout(timer);
    child=null;pending?.reject(error);pending=null;
    proc.kill();
  };
  return ()=>{
    if (pending) return pending.promise;
    if (!child) {
      const proc=child=start(windowsScript);
      let stderr='';
      const failed=error=>finish(proc,error);
      proc.stderr.setEncoding('utf8').on('data',text=>{stderr=(stderr+text).slice(-2000);});
      createInterface({input:proc.stdout}).on('line',line=>{
        if (child!==proc || !pending) return;
        try {
          const data=JSON.parse(line);
          if (data.error) throw new Error(data.error);
          pending.resolve(windowsInventory(data,true));
        } catch (error) {
          failed(error instanceof SyntaxError?new Error('设备枚举结果格式有误，请重新扫描。'):error);
          return;
        }
        clearTimeout(timer);
        pending=null;
        for (const stream of [proc,proc.stdin,proc.stdout,proc.stderr]) stream.unref?.();
      });
      proc.stdin.on('error',failed);proc.once('error',failed);
      proc.once('close',()=>failed(new Error(stderr.trim() || '设备枚举进程已退出。')));
    }
    for (const stream of [child,child.stdin,child.stdout,child.stderr]) stream.ref?.();
    const proc=child,request=pending=Promise.withResolvers();
    // 管道响应没有请求编号；超时或格式错误后丢弃整个进程，迟到的数据不能用于下一次枚举。
    if (timeoutMs!==null) timer=setTimeout(()=>finish(proc,new Error('设备枚举超时，请检查设备和驱动后重试。')),timeoutMs);
    try {proc.stdin.write(serial?'scan\n':'probes\n');} catch (error) {finish(proc,error);}
    return request.promise;
  };
}
const sysRead=async file=>{try{return (await fs.readFile(file,'utf8')).trim();}catch{return '';}};
const entries=async folder=>{try{return await fs.readdir(folder);}catch{return [];}};
async function linuxInventory(sys='/sys',udev='/run/udev/data',serial=true) {
  const devices=[],ports=[];
  for (const dir of await entries(path.join(sys,'bus/usb/devices'))) {
    const base=path.join(sys,'bus/usb/devices',dir);
    const vid=(await sysRead(path.join(base,'idVendor'))).toUpperCase(),pid=(await sysRead(path.join(base,'idProduct'))).toUpperCase();
    if (vid && pid) devices.push({vid,pid,label:await sysRead(path.join(base,'product')),ok:true,instance:dir,uid:await sysRead(path.join(base,'serial'))});
  }
  if (!serial) return summarize(devices,[],true);
  for (const name of await entries(path.join(sys,'class/tty'))) {
    if (!/^(?:tty(?:ACM|USB|AMA|THS|S)\d+|rfcomm\d+)$/.test(name)) continue;
    const tty=path.join(sys,'class/tty',name),dev=await sysRead(path.join(tty,'dev'));
    let dir=await fs.realpath(path.join(tty,'device')).catch(()=>''),parent;
    // 8250 驱动也为没有 UART 的槽位创建 ttyS 节点，type 为 0 时不能拿来自动选口。
    if (/^ttyS/.test(name) && (!dir || !(Number(await sysRead(path.join(tty,'type')))>0) || !await fs.stat('/dev/'+name).catch(()=>null))) continue;
    const data=await sysRead(path.join(udev,'c'+dev));
    const props=Object.fromEntries([...data.matchAll(/^E:(\w+)=(.*)$/gm)].map(m=>[m[1],m[2]]));
    while (dir.startsWith(sys+'/') && !parent) {parent=devices.find(d=>d.instance===path.basename(dir));dir=path.dirname(dir);}
    const label=parent?.label || (props.ID_MODEL_FROM_DATABASE || props.ID_MODEL || '').replace(/_/g,' ');
    ports.push({path:'/dev/'+name,vid:(props.ID_VENDOR_ID || parent?.vid || '').toUpperCase(),pid:(props.ID_MODEL_ID || parent?.pid || '').toUpperCase(),label,container:parent?.instance,driver:props.ID_USB_DRIVER || props.ID_BUS});
  }
  const sim=path.join(process.env.STARTIDE_SIM_RUN || path.join(os.tmpdir(),'startide-sim'),'ttyHOST');
  if (/^\/dev\/pts\/\d+$/.test(await fs.realpath(sim).catch(()=>''))) {
    ports.push({path:sim,label:'StarTide 虚拟串口',vid:'1A86',pid:'7523'});
    devices.push({vid:'1A86',pid:'7523',label:'虚拟板',ok:true});
  }
  return summarize(devices,ports,true);
}
const allWindows=windows && windowsScanner(),probesWindows=windows && windowsScanner(undefined,undefined,false);
const inventory=({serial=true}={})=>windows?(serial?allWindows:probesWindows)():linuxInventory(undefined,undefined,serial);
module.exports={inventory,windowsInventory,windowsScanner,linuxInventory};
