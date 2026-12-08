const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {PassThrough} = require('node:stream');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {windowsInventory,windowsScanner,linuxInventory} = require('../../desktop/hw/inventory.cjs');
const {envCheck} = require('../../desktop/hw/environment.cjs');
const {readOnlyCommand} = require('../../desktop/hw/policy.cjs');
const {Workspaces} = require('../../desktop/workspace.cjs');

const windowsFeedback={
  names:['COM4','COM3'],map:{COM4:'\\Device\\BthModem1'},
  rows:[
    {instance:'BTHENUM\\{00001101-0000-1000-8000-00805f9b34fb}',label:'蓝牙链接上的标准串行 (COM3)',path:'COM3',ok:true},
    {instance:'USB\\VID_0483&PID_3748\\123',label:'ST-LINK/V2',ok:true},
  ],
};
test('反馈中的 COM3、COM4 都是蓝牙，独立 ST-Link V2 只出现于烧录器列表',async()=>{
  const snapshot=windowsInventory(windowsFeedback);
  assert.deepEqual(snapshot.ports.map(p=>[p.path,p.kind]),[['COM3','bluetooth'],['COM4','bluetooth']]);
  assert.equal(snapshot.ports[0].device,windowsFeedback.rows[0].label);
  assert.equal(snapshot.ports[0].label,'COM3 · 蓝牙虚拟串口（不是板子）');
  assert.deepEqual(snapshot.probes,[{kind:'stlink',label:'ST-Link V2 烧录器（无虚拟串口）'}]);
  const result=await envCheck({}, {path:os.tmpdir()},{kind:'unknown',build:'',flash:'',serial:{baud:115200}},{scan:async()=>snapshot,probe:()=>assert.fail('不应自动打开蓝牙口')});
  assert.deepEqual(result.ports,snapshot.ports);assert.deepEqual(result.probes,snapshot.probes);
  assert.deepEqual(result.items.filter(i=>['build','flash'].includes(i.key)).map(i=>[i.state,i.ok]),[['later',false],['later',false]]);
  assert.match(result.items.find(i=>i.key==='serial').detail,/没找到 USB 转串口，看串口要插 USB-TTL（TX→板子 RX、RX→板子 TX、共地，VCC 不接）/);
});
test('芯片、复合烧录器的 CDC、名称回退和普通串口分别识别，不从 HID 创建 COM',()=>{
  const rows=[
    ['USB\\VID_1A86&PID_7523','通用串口','usb-serial','CH340'],['USB\\VID_10C4&PID_EA70','接口','usb-serial','CP210x'],
    ['FTDIBUS\\VID_0403+PID_6001','接口','usb-serial','FTDI'],['USB\\VID_067B&PID_23A3','接口','usb-serial','PL2303'],
    ['USB\\VID_0483&PID_374B&MI_02','USB Serial Device','probe-vcp','ST-Link'],['USB\\VID_1366&PID_0105&MI_01','CDC','probe-vcp','J-Link'],
    ['USB\\VID_0D28&PID_0204&MI_01','mbed Serial Port','probe-vcp','DAPLink'],['ACPI\\PNP0501','主板通信端口','other','主板通信端口'],
    ['USB\\VID_1234&PID_5678','Silicon Labs CP2102 USB to UART','usb-serial','CP210x'],
  ];
  const snapshot=windowsInventory({names:[],rows:[...rows.map(([instance,label],i)=>({instance,label,path:'COM'+(i+1),container:'dev'+i,ok:true})),
    {instance:'HID\\VID_0D28&PID_0204',label:'CMSIS-DAP',container:'dev6'},{instance:'USB\\VID_1A86&PID_8010',label:'WCH-Link'}]});
  assert.equal(snapshot.ports.length,rows.length);
  rows.forEach(([,label,kind,needle],i)=>{const port=snapshot.ports[i];assert.equal(port.kind,kind);assert.equal(port.device,label);assert.ok(port.label.includes(needle));});
  assert.deepEqual(snapshot.probes.map(d=>d.kind),['stlink','jlink','daplink','wchlink']);
});
test('Windows 枚举共用一个进程，热插拔后返回新快照，进程退出后下一次可重新启动',async()=>{
  let launches=0,child;
  const scan=windowsScanner(script=>{
    assert.match(script,/Get-PnpDevice -PresentOnly/);assert.match(script,/Get-CimInstance Win32_PnPEntity/);
    child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    launches++;return child;
  });
  const a=scan(),b=scan();child.stdout.write(JSON.stringify(windowsFeedback)+'\n');
  assert.deepEqual(await a,await b);
  const c=scan();child.stdout.write('{"names":[],"rows":[]}\n');assert.deepEqual((await c).ports,[]);assert.equal(launches,1);
  const lost=scan();child.emit('close');await assert.rejects(lost,/枚举进程已退出/);
  const d=scan();child.stdout.write(JSON.stringify(windowsFeedback)+'\n');assert.equal((await d).ports.length,2);assert.equal(launches,2);
});
test('Linux 从 tty 的 USB 父设备和 udev 属性识别串口，单独列出无 tty 的探针',{skip:process.platform==='win32'},async t=>{
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'hw-sys-'));
  t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const sys=path.join(base,'sys'),udev=path.join(base,'udev');
  async function file(name,value) {const dest=path.join(base,name);await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,value);}
  await file('sys/bus/usb/devices/1-2/idVendor','0483');await file('sys/bus/usb/devices/1-2/idProduct','374f');await file('sys/bus/usb/devices/1-2/product','STLINK-V3');
  await file('sys/bus/usb/devices/1-5/idVendor','1a86');await file('sys/bus/usb/devices/1-5/idProduct','8010');await file('sys/bus/usb/devices/1-5/product','WCH-Link');
  await file('sys/class/tty/ttyACM0/dev','166:0');await file('sys/class/tty/ttyUSB1/dev','188:1');await file('sys/class/tty/rfcomm0/dev','216:0');
  await fs.symlink(path.join(sys,'bus/usb/devices/1-2'),path.join(sys,'class/tty/ttyACM0/device'));
  await file('udev/c188:1','E:ID_MODEL=CP2102_USB_to_UART\nE:ID_VENDOR_ID=10c4\nE:ID_MODEL_ID=ea60\n');
  const data=await linuxInventory(sys,udev),ports=Object.fromEntries(data.ports.map(p=>[p.path,p]));
  assert.equal(ports['/dev/ttyACM0'].kind,'probe-vcp');assert.equal(ports['/dev/ttyACM0'].pid,'374F');
  assert.equal(ports['/dev/ttyUSB1'].kind,'usb-serial');assert.equal(ports['/dev/ttyUSB1'].device,'CP2102 USB to UART');
  assert.equal(ports['/dev/rfcomm0'].kind,'bluetooth');assert.deepEqual(data.probes.map(p=>p.kind).sort(),['stlink','wchlink']);
});
test('串口能打开、收到数据分别判断，未烧录静默为 later，烧录后静默或端口占用为 fail',async()=>{
  const config={kind:'板子',build:'',flash:'',serial:{port:'COM5',baud:9600}};
  const scan=async()=>windowsInventory({names:['COM5'],rows:[{path:'COM5',label:'CH340'}]});
  const check=async(probe,flashed)=>(await envCheck({}, {path:os.tmpdir()},config,{scan,probe,flashed})).items.find(i=>i.key==='serial');
  const quiet=await check(async()=>false,false);assert.equal(quiet.state,'later');assert.equal(quiet.ok,false);assert.match(quiet.detail,/能打开.*尚未收到数据/);
  assert.equal((await check(async()=>false,true)).state,'fail');
  const live=await check(async()=>true,false);assert.equal(live.state,'ok');assert.match(live.detail,/能打开.*已收到数据/);
  const busy=await check(async()=>{throw new Error('串口正被使用');},false);assert.equal(busy.state,'fail');assert.match(busy.detail,/未能打开.*正被使用/);
});
const query='Get-CimInstance Win32_PnPEntity | Where-Object { $_.ConfigManagerErrorCode -eq 0 } | Select-Object Name, PNPDeviceID | Format-List';
test('本地只读 PowerShell 管道逐段检查来源、筛选和展示参数',()=>{
  for (const cmd of [query,'Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object Status -eq OK | Format-Table',
    'Get-PnpDevice -PresentOnly -Class Ports | Sort-Object FriendlyName | Format-Table -AutoSize',
    'Get-CimInstance -ClassName Win32_SerialPort | select DeviceID,Name | fl','Get-Service | Where-Object Status -eq Running | Measure-Object',
    'Get-ItemProperty HKLM:\\HARDWARE\\DEVICEMAP\\SERIALCOMM','Get-Command UV4.exe','Get-FileHash firmware.hex']) assert.ok(readOnlyCommand(cmd),cmd);
  for (const cmd of ["Get-CimInstance Win32_PnPEntity | Where-Object { $_.Name -match 'COM|ST-Link' -and $_.Status -eq 'OK' } | Select-Object Name, PNPDeviceID | Format-List",
    "Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { ($_.Class -in 'Ports','USB') -and $_.Status -eq 'OK' } | Format-Table",
    "Get-PnpDevice | Where-Object { Remove-Item sample.txt }",'Get-PnpDevice | Select-Object Name | Out-File devices.txt',
    'Get-CimInstance Win32_PnPEntity -ComputerName lab','Get-Help Get-Service -Online','Get-Credential','Get-Service | ForEach-Object { $_.Stop() }',
    'Get-CimInstance Win32_Product','Get-PnpDevice | Format-Table > log.txt','Get-PnpDevice; Start-Process demo',
    'Get-PnpDevice | Where-Object { $_.Name -eq "$(Get-Content x)" }','Get-PnpDevice | Select-Object @{Name="n";Expression={$_.Name}}']) assert.equal(readOnlyCommand(cmd),false,cmd);
});
test('调试权限各档都允许纯查询，完全权限的半自动仍需确认烧录、提权和构建配置',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hw-perm-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const service=new Workspaces(),context={workspace:{path:root},ext:{autodebug:{taskId:'guard',mode:'semi'}}};
  const decision=(name,args)=>service.decision(service.tools(context).find(t=>t.name===name),args,context);
  for (context.ext.autodebug.mode of ['semi','full']) for (context.mode of ['readonly','ask','review','workspace','full']) assert.equal(await decision('workspace_run',{command:query}),'allow');
  context.ext.autodebug.mode='semi';context.mode='full';
  for (const command of ['STM32_Programmer_CLI -c port=SWD -w app.hex','STM32_Programmer_CLI -ob RDP=1','Start-Process driver -Verb RunAs','Set-Content CMakeLists.txt abc']) assert.equal(await decision('workspace_run',{command}),'ask',command);
  assert.equal(await decision('workspace_write',{path:'platformio.ini',content:'[env]'}),'ask');
  assert.equal(await decision('workspace_write',{path:'src/main.c',content:''}),'allow');
  assert.equal(await decision('workspace_run',{command:'python3 tools/check.py'}),'allow');
  context.ext.autodebug.mode='full';
  assert.equal(await decision('workspace_run',{command:'python3 tools/check.py'}),'deny');
  assert.equal(await decision('workspace_run',{command:'STM32_Programmer_CLI -w app.hex'}),'deny');
  assert.equal(await decision('workspace_write',{path:'platformio.ini',content:'[env]'}),'deny');
  context.ext.autodebug.mode='semi';context.mode='readonly';
  assert.equal(await decision('workspace_run',{command:'Set-Content main.c abc'}),'deny');
  if (process.platform!=='win32') assert.match(await service.call('workspace_run',{command:'echo hardware-query'},context),/退出码 0\nhardware-query/);
});

test('旧配置里的空主口仍是待选择，监听口必须有名字且不能与主口重复',()=>{
  const {cleanConfig}=require('../../desktop/hw/project.cjs');
  const config={kind:'板子',build:'make',flash:'',serial:{port:'',baud:115200}};
  assert.deepEqual(cleanConfig(config).serial,{baud:115200});
  assert.throws(()=>cleanConfig({...config,listen:[{port:' ',baud:9600,purpose:'观察'}]}),/监听串口/);
  assert.throws(()=>cleanConfig({...config,serial:{port:'COM3',baud:115200},listen:[{port:'com3',baud:9600,purpose:'观察'}]}),/分开/);
});

function scannerFixture(timeoutMs) {
  const processes=[];
  const scan=windowsScanner(()=>{
    const child=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();
    child.kill=()=>{child.killed=true;};
    processes.push(child);return child;
  },timeoutMs);
  return {scan,processes};
}
test('B-6 扫描超时释放所有等待者，迟到的响应不能满足新扫描；也能设为不限',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {scan,processes}=scannerFixture(15000);
  const first=scan(),second=scan();
  const rejection=assert.rejects(first,/枚举.*超时/);assert.equal(second,first);
  t.mock.timers.tick(15000);assert.equal(processes[0].killed,true);await rejection;
  const next=scan();assert.equal(processes.length,2);
  processes[0].stdout.write(JSON.stringify(windowsFeedback)+'\n');processes[0].emit('close');
  processes[1].stdout.write('{"names":[],"rows":[]}\n');assert.deepEqual((await next).ports,[]);
  const unlimited=scannerFixture(null),waiting=unlimited.scan();
  t.mock.timers.tick(60000);assert.ok(!unlimited.processes[0].killed);
  unlimited.processes[0].stdout.write(JSON.stringify(windowsFeedback)+'\n');assert.equal((await waiting).ports.length,2);
});
test('B-6 枚举 stdout 混入模块日志后重建进程，只接收新设备快照',async()=>{
  const {scan,processes}=scannerFixture();
  const first=scan();processes[0].stdout.write('正在加载设备模块\n');await assert.rejects(first,/格式有误/);
  const next=scan();assert.equal(processes[0].killed,true);assert.equal(processes.length,2);
  processes[0].stdout.write(JSON.stringify(windowsFeedback)+'\n');
  processes[1].stdout.write('{"rows":[],"names":["COM8"]}\n');assert.deepEqual((await next).ports.map(p=>p.path),['COM8']);
});
test('B-6 注册表端口名为小写时仍能按驱动识别蓝牙口',()=>{
  const {ports}=windowsInventory({names:['COM4'],rows:[],map:{com4:'\\Device\\BthModem1'}});
  assert.deepEqual(ports.map(p=>[p.path,p.kind]),[['COM4','bluetooth']]);
});
test('B-7 配置、工具参数和扩展形式的 COM 口共用句柄与读取游标',async()=>{
  const {cleanConfig}=require('../../desktop/hw/project.cjs'),{Serial}=require('../../desktop/hw/serial.cjs');
  const extended=String.raw`\\.\com10`,config={kind:'测试板',build:'',flash:'',serial:{port:' com10 ',baud:9600}};
  const settings=cleanConfig(config).serial;
  assert.equal(settings.port,'COM10');
  assert.throws(()=>cleanConfig({...config,listen:[{port:extended,baud:9600,purpose:'旁听'}]}),/分开/);
  assert.equal(cleanConfig({...config,serial:{port:'/dev/ttyUSB0',baud:9600}}).serial.port,'/dev/ttyUSB0');
  const opened=[];let receive;
  const serial=new Serial(undefined,async(port,_baud,onData)=>{opened.push(port);receive=onData;return {close:async()=>{}};});
  try {
    await serial.open('com10',9600);receive(Buffer.from('第一行\n第二行\n'));
    assert.equal((await serial.read({lines:1,waitMs:0}))[0].text,'第一行');
    await serial.open(extended,9600);await serial.open('COM10',9600);
    assert.deepEqual(opened,['COM10']);assert.deepEqual((await serial.read({waitMs:0})).map(l=>l.text),['第二行']);
  } finally {await serial.close();}
});
test('B-9 Linux 已有 ttyS 设备节点时只列出有实际 UART 类型和设备的串口',{skip:process.platform==='win32'},async t=>{
  const sys=await fs.mkdtemp(path.join(os.tmpdir(),'hw-uart-'));t.after(()=>fs.rm(sys,{recursive:true,force:true}));
  const stat=fs.stat;
  t.mock.method(fs,'stat',(file,...rest)=>/^\/dev\/ttyS[012]$/.test(file)?stat(sys):stat(file,...rest));
  for (const [name,type] of [['ttyS0','0'],['ttyS1','4'],['ttyS2','4']]) {
    const tty=path.join(sys,'class/tty',name);await fs.mkdir(tty,{recursive:true});
    await fs.writeFile(path.join(tty,'type'),type);await fs.writeFile(path.join(tty,'dev'),'4:64');
    if (name!=='ttyS2') await fs.mkdir(path.join(tty,'device'));
  }
  const {ports}=await linuxInventory(sys,path.join(sys,'udev'));
  assert.deepEqual(ports.filter(p=>p.path.startsWith('/dev/ttyS')).map(p=>p.path),['/dev/ttyS1']);
});
