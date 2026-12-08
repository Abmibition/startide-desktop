const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {findSymbol}=require('../../desktop/hw/elf.cjs');
const {readProbe,cleanProbe,selectProbe}=require('../../desktop/hw/probe.cjs');
const {windowsInventory}=require('../../desktop/hw/inventory.cjs');
const {Vault}=require('../../desktop/vault.cjs');
const {Workspaces}=require('../../desktop/workspace.cjs');
const {create}=require('../../desktop/ext/hw.cjs');
const {needs,repo}=require('./dev-repo.cjs');

function elf({wide=false,little=true,locations=[0x20000008],name='wheel_speed',kind=1,owner=1}={}) {
  const header=wide?64:52,section=wide?64:40,symbol=wide?24:16;
  const data=Buffer.alloc(header+4*section+(1+locations.length)*symbol+1+name.length+1);
  const u16=(p,v)=>little?data.writeUInt16LE(v,p):data.writeUInt16BE(v,p);
  const u32=(p,v)=>little?data.writeUInt32LE(v,p):data.writeUInt32BE(v,p);
  const word=(p,v)=>!wide?u32(p,v):little?data.writeBigUInt64LE(BigInt(v),p):data.writeBigUInt64BE(BigInt(v),p);
  data.set([127,69,76,70,wide?2:1,little?1:2,1]);u16(16,2);u16(18,wide?183:40);u32(20,1);
  word(wide?40:32,header);u16(wide?52:40,header);u16(wide?58:46,section);u16(wide?60:48,4);
  const symbols=header+4*section,strings=symbols+(locations.length+1)*symbol;
  const sec=(n,type,flags,addr,off,size,link=0,entry=0)=>{
    const p=header+n*section;
    u32(p+4,type);word(p+8,flags);word(p+(wide?16:12),addr);word(p+(wide?24:16),off);
    word(p+(wide?32:20),size);u32(p+(wide?40:24),link);word(p+(wide?56:36),entry);
  };
  sec(1,8,3,0x20000000,0,64);
  sec(2,2,0,0,symbols,strings-symbols,3,symbol);
  sec(3,3,0,0,strings,data.length-strings);
  for (const [i,address] of locations.entries()) {
    const p=symbols+(i+1)*symbol;
    u32(p,1);data[p+(wide?4:12)]=kind;u16(p+(wide?6:14),owner);
    word(p+(wide?8:4),address);word(p+(wide?16:8),8);
  }
  data.write(name,strings+1);return data;
}
test('F 直接解析 ELF32、ELF64 和 AXF 的数据符号，拒绝歧义、未定义符号和损坏的表',()=>{
  for (const wide of [false,true]) for (const little of [false,true]) {
    const image=elf({wide,little});
    assert.deepEqual(findSymbol(image,'wheel_speed'),{address:0x20000008,available:8,little});
    assert.throws(()=>findSymbol(image,'wheel'),/没有找到/);
    assert.throws(()=>findSymbol(image.subarray(0,image.length-2),'wheel_speed'),/无效/);
  }
  assert.throws(()=>findSymbol(elf({locations:[0x20000008,0x20000018]}),'wheel_speed'),/同名/);
  for (const options of [{kind:2},{owner:0},{owner:0xfff1}]) assert.throws(()=>findSymbol(elf(options),'wheel_speed'),/没有找到/);
  const code=elf({kind:0});code.writeUInt32LE(1,52+40+4);code.writeUInt32LE(6,52+40+8);
  assert.throws(()=>findSymbol(code,'wheel_speed'),/没有找到/);
  const badSection=elf();badSection.writeUInt32LE(1,52+40+4);badSection.writeUInt32LE(badSection.length,52+40+16);
  assert.throws(()=>findSymbol(badSection,'wheel_speed'),/无效/);
  const stripped=elf();stripped.writeUInt32LE(0,52+2*40+4);assert.throws(()=>findSymbol(stripped,'wheel_speed'),/没有符号表/);
  const object=elf();object.writeUInt16LE(1,16);assert.throws(()=>findSymbol(object,'wheel_speed'),/无效/);
  for (const v of [{tool:'other'},{tool:['pyocd']},{tool:'pyocd',args:['flash']},{tool:'jlink',elf:'../secret.axf'},{tool:'jlink',elf:'C:\\outside.axf'},{tool:'jlink',elf:'.git/old.elf'}]) assert.throws(()=>cleanProbe(v));
});

test('F 复合调试器从 USB 父设备取得序列号，多个接口仍是同一支烧录器',()=>{
  const rows=['USB\\VID_0483&PID_374B\\123ABC','USB\\VID_0483&PID_374B&MI_00\\7&456'].map(instance=>({instance,container:'ST-A',ok:true}));
  assert.deepEqual(windowsInventory({rows,names:[]},true).probes,[{kind:'stlink',label:'ST-Link 烧录器',uid:'123ABC',vid:'0483',pid:'374B'}]);
  const parent={instance:'USB\\VID_1234&PID_5678\\DAP01',label:'USB Composite Device',container:'kit'};
  const child={instance:'HID\\VID_1234&PID_5678&MI_00\\7&456',label:'CMSIS-DAP',container:'kit'};
  for (const devices of [[child,parent],[parent,child]]) assert.equal(windowsInventory({rows:devices,names:[]},true).probes[0].uid,'DAP01');
  const other={...parent,instance:'USB\\VID_1234&PID_5678\\DAP02'};
  assert.equal(windowsInventory({rows:[parent,other,child],names:[]},true).probes[0].uid,undefined);
});

test('F 只匹配本机已确认的烧录器类型和完整序列号，pyOCD 的部分匹配不能选到另一支',()=>{
  const probe={tool:'pyocd'},a={kind:'daplink',uid:'ABC123'},b={kind:'stlink',uid:a.uid};
  const record={probeUid:a.uid,probeKind:a.kind};
  assert.equal(selectProbe({probe,flash:'pyocd flash --uid=cmsisdap:ABC123'},[a,b]).kind,'daplink');
  assert.throws(()=>selectProbe({probe},[b],record),/确认的烧录器/);
  assert.throws(()=>selectProbe({probe},[a,{...a,uid:'abc1239'}],record),/也匹配/);
  for (const flash of ['pyocd flash -u remote:localhost','pyocd flash --uid=cmsisdap:ABC123:x','pyocd flash --uid="${UID}"','pyocd flash --uid=ABC']) {
    assert.throws(()=>selectProbe({probe,flash},[a]));
  }
});

async function bench(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'startide-probe-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const root=path.join(dir,'work'),bin=path.join(dir,'bin'),trace=path.join(dir,'reads');
  await fs.mkdir(root);await fs.mkdir(bin);
  const oldPath=process.env.PATH;process.env.PATH=root+path.delimiter+bin+path.delimiter+oldPath;
  t.after(()=>{process.env.PATH=oldPath;});
  // 每个假工具只生成读回文件，并留下实际收到的完整参数、脚本和工作目录。
  const script='#!'+process.execPath+'\n'+`const fs=require('node:fs');
const args=process.argv.slice(2),script=fs.existsSync('observe.jlink')?fs.readFileSync('observe.jlink','utf8'):'';
fs.appendFileSync(${JSON.stringify(trace)},JSON.stringify({args,script,cwd:process.cwd()})+'\\n');
if (fs.existsSync(${JSON.stringify(path.join(bin,'failed'))})) process.exit(1);
const upload=args.indexOf('--upload'),cmd=args.join(' ')+' '+script;
const size=upload>=0?args[upload+2]:cmd.match(/(?:dump_image|SaveBin) sample[.]bin 0x[0-9a-f]+ (0x[0-9a-f]+|[0-9]+)/i)?.[1] || cmd.match(/savemem 0x[0-9a-f]+ ([0-9]+) sample[.]bin/i)?.[1];
if (!(Number(size)>0 && Number(size)<=256)) process.exit(2);
const bytes=fs.existsSync(${JSON.stringify(path.join(bin,'short'))})?1:Number(size);
fs.writeFileSync('sample.bin',Buffer.alloc(bytes,Buffer.from('feff020003000400','hex')));`;
  for (const name of ['STM32_Programmer_CLI','openocd','pyocd','JLinkExe']) await fs.writeFile(path.join(bin,name),script,{mode:0o700});
  await fs.writeFile(path.join(root,'motor.axf'),elf());
  const workspaces=new Workspaces(),file=p=>workspaces.resolve(root,p);
  const traces=async()=>JSON.parse('['+(await fs.readFile(trace,'utf8')).trim().split('\n').join(',')+']');
  return {dir,root,bin,file,traces};
}
const nativeFake={skip:process.platform==='win32'?'假工具使用 POSIX 可执行文件':false};
test('只读探头超时会结束子进程、释放占用并允许重读，电脑可设为不限时',nativeFake,async t=>{
  const b=await bench(t),uid='ABC123',scan=async()=>({ports:[],devices:[],probes:[{kind:'stlink',uid}]});
  const previous=process.env.STARTIDE_PROBE_TIMEOUT_SECONDS;
  t.after(()=>{if (previous===undefined) delete process.env.STARTIDE_PROBE_TIMEOUT_SECONDS;else process.env.STARTIDE_PROBE_TIMEOUT_SECONDS=previous;});
  await fs.writeFile(path.join(b.bin,'STM32_Programmer_CLI'),'#!'+process.execPath+'\n'+
    'setTimeout(()=>require("node:fs").writeFileSync("sample.bin",Buffer.alloc(4)),400);\n');
  const vault=await new Vault(path.join(b.dir,'vault'),v=>v,v=>v).initialize(),workspaces=new Workspaces(vault);
  const {workspace}=await workspaces.add(b.root),hw=create({vault,workspaces},scan),observe={methods:['probe']};
  await hw.handlers()['hw.saveProject']({workspaceId:workspace.id,config:{kind:'虚拟板',build:'',flash:'',probe:{tool:'stm32cubeprog'},observe}});
  const context={workspace,mode:'workspace',ext:{autodebug:{taskId:'timeout',mode:'semi',observe}}},signal=new AbortController().signal;
  const task=await hw.begin(context,'timeout',signal);
  const read=()=>hw.call('probe_read',{address:0x20000000},{context,signal,requestId:'timeout'});
  try {
    process.env.STARTIDE_PROBE_TIMEOUT_SECONDS='0.1';
    await assert.rejects(read(),/时限|超时/);
    process.env.STARTIDE_PROBE_TIMEOUT_SECONDS='0';
    assert.deepEqual(JSON.parse((await read()).content[0].text).values,[0]);
  } finally {await hw.end(task);}
});

test('pyOCD 能用 PATH 找到系统解释器，只继承工作区以外的绝对目录',nativeFake,async t=>{
  const b=await bench(t),alias=path.join(b.dir,'linked-work'),extra=path.join(b.dir,'runtime');
  await fs.symlink(b.root,alias);await fs.mkdir(extra);
  process.env.PATH=['.',alias,extra,process.env.PATH,''].join(path.delimiter);
  const log=path.join(b.dir,'probe-env.json');
  await fs.writeFile(path.join(b.bin,'pyocd'),'#!/usr/bin/env python3\nimport os, json\n'+
    'with open('+JSON.stringify(log)+', "w") as f: json.dump([os.environ["PATH"], os.environ.get("PYTHONNOUSERSITE")], f)\n'+
    'with open("sample.bin", "wb") as f: f.write(bytes(4))\n');
  const task={root:b.root,config:{probe:{tool:'pyocd'},flash:''}},uid='ABC123',kind='daplink';
  await readProbe(task,{address:0x20000000},async()=>({probes:[{uid,kind}]}),undefined,{probeUid:uid,probeKind:kind});
  const [search,noUserSite]=JSON.parse(await fs.readFile(log,'utf8')),dirs=search.split(path.delimiter);
  assert.equal(dirs[0],b.bin);assert.ok(dirs.includes(extra));assert.equal(noUserSite,'1');
  assert.ok(dirs.every(dir=>path.isAbsolute(dir) && dir!==b.root && dir!==alias));
});

test('F 四种工具使用固定的热连接读命令，长度按字节、序列号按实机，失败和短读都不回退',nativeFake,async t=>{
  const b=await bench(t);
  const config={board:'STM32F103C8',flash:'',probe:{tool:'',elf:'motor.axf'}};
  const task={root:b.root,file:b.file,config},uid='12345678';
  for (const [tool,kind] of [['stm32cubeprog','stlink'],['openocd','daplink'],['pyocd','daplink'],['jlink','jlink']]) {
    config.probe.tool=tool;
    const scan=async options=>{assert.deepEqual(options,{serial:false});return {probes:[{uid,kind}]};};
    const result=await readProbe(task,{symbol:'wheel_speed',count:4,type:'i16'},scan,undefined,{probeUid:uid,probeKind:kind});
    assert.deepEqual(result.values,[-2,2,3,4]);assert.equal(result.address,'0x20000008');assert.equal(result.hex,'feff020003000400');
    const {args,script,cwd}=(await b.traces()).at(-1);
    assert.ok(args.join(' ').includes(uid));assert.ok(!cwd.startsWith(b.root+path.sep));await assert.rejects(fs.access(cwd),{code:'ENOENT'});
    const commands=args.join(' ')+' '+script;
    assert.doesNotMatch(commands,/\b(?:halt|reset|erase|loadfile|loadbin|write_memory|write32|mww|resume|unlock)\b| -w\b/i);
    assert.ok(!commands.includes('motor.axf') && !commands.includes('wheel_speed'));
    if (tool==='stm32cubeprog') assert.deepEqual(args,['-c','port=SWD','mode=HOTPLUG','sn='+uid,'--upload','0x20000008','8','sample.bin']);
    if (tool==='openocd') {
      assert.match(commands,/target create chip.mem mem_ap/);assert.match(commands,/reset_config none/);
      assert.match(commands,/dump_image sample.bin 0x20000008 8; shutdown/);assert.doesNotMatch(commands,/source| -f /);
    }
    if (tool==='pyocd') {
      for (const text of ['--no-config','--no-wait','-M attach','-u cmsisdap:'+uid,'auto_unlock=false','resume_on_disconnect=false','savemem 0x20000008 8 sample.bin']) assert.ok(commands.includes(text),text);
    }
    if (tool==='jlink') {assert.match(commands,/-AutoConnect 0/);assert.match(script,/ForceAttachTarget=1/);assert.match(script,/InhibitConnectRetries = 1\nConnect\nSaveBin sample.bin 0x20000008 0x8\nExit/);}
  }
  config.probe.tool='stm32cubeprog';
  const pin={probeUid:uid,probeKind:'stlink'},scan=async()=>({probes:[{kind:'stlink',uid}]}),call=args=>readProbe(task,args,scan,undefined,pin);
  for (const args of [{},{symbol:'wheel_speed',address:0x20000000},{symbol:'wheel_speed',count:3},{symbol:'wheel_speed;halt'},{address:'-1'},
    {address:'0x40000000'},{address:0xe000ed0c},{address:0x200ffffc,count:2},{address:'0x20000003'},{address:0x100000000},
    {address:'0x20000000; reset'},{address:0x20000000,type:'w32'},{address:0x20000000,count:65},{address:0x20000000,count:0},
    {address:0x20000000,count:1.5},{address:0x20000000,command:'reset'},{address:0x20000000,tool:'pyocd'}]) await assert.rejects(call(args));
  const good={address:0x20000000,type:'u8',count:8};
  await assert.rejects(readProbe(task,good,scan,undefined,{probeUid:'other'}),/确认的烧录器/);
  for (const probes of [[],[{kind:'jlink',uid}],[{kind:'stlink',uid:'x;halt'}],[{kind:'stlink',uid},{kind:'stlink',uid:'2'}]]) {
    await assert.rejects(readProbe(task,good,async()=>({probes}),undefined,{}));
  }
  const external=path.join(b.dir,'outside.elf');await fs.writeFile(external,elf());await fs.symlink(external,path.join(b.root,'link.elf'));
  config.probe.elf='link.elf';await assert.rejects(call({symbol:'wheel_speed'}),/工作区/);
  assert.equal((await b.traces()).length,4);
  await fs.writeFile(path.join(b.bin,'short'),'');await assert.rejects(call(good),/完整/);
  await fs.writeFile(path.join(b.bin,'failed'),'');await assert.rejects(call(good),/连接失败/);
  assert.equal((await b.traces()).length,6);
  await fs.rm(path.join(b.bin,'short'));await fs.rm(path.join(b.bin,'failed'));
  config.probe.tool='openocd';
  await readProbe(task,good,async()=>({probes:[{kind:'stlink',uid,vid:'0483',pid:'3748'}]}),undefined,pin);
  const command=(await b.traces()).at(-1).args.join(' ');
  assert.match(command,/st-link vid_pid 0x0483 0x3748/);assert.match(command,/transport select dapdirect_swd/);
  config.probe={tool:'stm32cubeprog'};
  assert.deepEqual((await call({address:0x08000000})).values,[0x2fffe]);
  assert.equal((await call({address:0x200fff00,count:256,type:'u8'})).values.length,256);
  const before=(await b.traces()).length;
  let attached=true;
  await assert.rejects(readProbe(task,good,async()=>({probes:attached?[{kind:'stlink',uid}]:[]}),undefined,{},()=>{attached=false;}),/确认的烧录器/);
  assert.equal((await b.traces()).length,before);
});

test('F 已确认的调试器随虚拟板完成半自动验证后可全自动读，更换烧录器或篡改配置时拒绝', {skip:nativeFake.skip || needs('sim')},async t=>{
  const b=await bench(t),sim=path.join(repo,'sim');
  await fs.copyFile(path.join(sim,'projects/oled-dht/config.h'),path.join(b.root,'config.h'));
  const prev=process.env.STARTIDE_SIM_RUN;process.env.STARTIDE_SIM_RUN=path.join(b.dir,'sim');
  t.after(()=>{if (prev===undefined) delete process.env.STARTIDE_SIM_RUN;else process.env.STARTIDE_SIM_RUN=prev;});
  const vault=await new Vault(path.join(b.dir,'vault'),s=>s,s=>s).initialize(),workspaces=new Workspaces(vault),{workspace}=await workspaces.add(b.root);
  let uid='ABC123',allowBinding=false;
  const approvals=new Map(),prompts=[];
  const hw=create({vault,workspaces,getMcp:()=>({approvals}),emit:(event,v)=>{
    if (event==='toolApproval' && !v.closed) {prompts.push(v.args.steps);approvals.get(v.callId)(allowBinding);}
  }},async({serial})=>{assert.equal(serial,false);return {ports:[],devices:[],probes:uid?[{kind:'stlink',uid}]:[]};});
  const ui=hw.handlers(),ctrl=new AbortController(),observe={methods:['probe']};
  const detected=async()=>(await ui['hw.detectProject']({workspaceId:workspace.id})).config.verified;
  const config={kind:'虚拟板',build:'python3 "'+path.join(sim,'board/fake_flash.py')+'" build .',flash:'python3 "'+path.join(sim,'board/fake_flash.py')+'" flash .',observe,probe:{tool:'stm32cubeprog',elf:'motor.axf'}};
  await ui['hw.saveProject']({workspaceId:workspace.id,config});
  const run=async mode=>{
    const context={workspace,mode:'workspace',ext:{autodebug:{taskId:mode,mode,fixedDevice:true,observe}}};
    hw.tools(context);const task=await hw.begin(context,mode,ctrl.signal);
    return {task,context,call:async(name,args={})=>{
      const d=await hw.decision(name,args,context);
      assert.equal(d,name==='flash' && mode==='semi'?'ask':'allow');
      return JSON.parse((await hw.call(name,args,{context,signal:ctrl.signal,requestId:mode})).content[0].text);
    }};
  };
  await assert.rejects(run('full'),/先半自动/);
  assert.equal(await detected(),false);
  assert.equal((await vault.read('hw-projects',{}))[workspace.id].probeUid,'ABC123');
  const semi=await run('semi');
  try {
    uid='OTHER';await assert.rejects(semi.call('probe_read',{address:0x20000000}),/确认的烧录器/);uid='ABC123';
    assert.equal((await semi.call('build')).ok,true);assert.equal((await semi.call('flash')).ok,true);
    assert.equal((await vault.read('hw-projects',{}))[workspace.id].verified,false);
    assert.deepEqual((await semi.call('probe_read',{symbol:'wheel_speed',type:'i16',count:4})).values,[-2,2,3,4]);
  } finally {await hw.end(semi.task);}
  assert.equal(await detected(),true);
  const full=await run('full');
  try {
    const args={address:'0x20000008',count:8,type:'u8'};
    assert.equal((await full.call('probe_read',args)).count,8);
    assert.equal((await vault.read('hw-projects',{}))[workspace.id].probeUid,uid);
    uid='DIFFERENT';await assert.rejects(full.call('probe_read',args),/确认的烧录器/);
    const image=path.join(process.env.STARTIDE_SIM_RUN,'flashed.json'),before=await fs.readFile(image,'utf8');
    await assert.rejects(full.call('flash'),/烧录器/);assert.equal(await fs.readFile(image,'utf8'),before);uid='ABC123';
    await fs.writeFile(path.join(b.root,'.startide/project.json'),JSON.stringify({...config,probe:{tool:'pyocd'}}));
    assert.equal(await detected(),false);
    await assert.rejects(full.call('probe_read',args),/确认/);
    assert.equal((await b.traces()).length,2);
  } finally {await hw.end(full.task);}
  uid='';await ui['hw.saveProject']({workspaceId:workspace.id,config:{...config,board:'另一块虚拟板'}});
  uid='NEW123';const offline=await run('semi');
  try {
    const args={address:'0x20000000',count:8,type:'u8'};
    await assert.rejects(offline.call('probe_read',args),/确认这支/);assert.equal((await b.traces()).length,2);
    allowBinding=true;assert.equal((await offline.call('probe_read',args)).uid,uid);
    assert.deepEqual(prompts,[['stm32cubeprog · stlink · NEW123'],['stm32cubeprog · stlink · NEW123']]);
  } finally {await hw.end(offline.task);}
});
