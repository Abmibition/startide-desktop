const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {windows,run} = require('./process.cjs');
const {toolDirs} = require('./toolpaths.cjs');
const {outsidePath,policyPath,gitMetadata} = require('./policy-paths.cjs');
const {loadSymbol} = require('./elf.cjs');

const adapters={
  stm32cubeprog:{exe:'STM32_Programmer_CLI',kinds:['stlink']},
  openocd:{exe:'openocd',kinds:['stlink','daplink','jlink']},
  pyocd:{exe:'pyocd',kinds:['daplink','stlink','jlink']},
  jlink:{exe:windows?'JLink':'JLinkExe',kinds:['jlink']},
};
const types={u8:[1,'getUint8'],i8:[1,'getInt8'],u16:[2,'getUint16'],i16:[2,'getInt16'],u32:[4,'getUint32'],i32:[4,'getInt32'],f32:[4,'getFloat32'],f64:[8,'getFloat64']};
const maxBytes=256;
const ranges=[[0x08000000,0x08200000],[0x20000000,0x20100000],[0x24000000,0x24100000]];
const pyProbe={daplink:'cmsisdap',stlink:'stlink',jlink:'jlink'};
const hex=n=>'0x'+n.toString(16);
function cleanProbe(value) {
  if (!value || typeof value.tool!=='string' || !Object.hasOwn(adapters,value.tool) || Object.keys(value).some(k=>!['tool','elf'].includes(k))) throw new Error('请选择支持的只读调试工具。');
  if (value.elf===undefined || value.elf==='') return {tool:value.tool};
  const file=value.elf;
  if (typeof file!=='string' || file.length>1024 || !policyPath(file) || path.win32.isAbsolute(file) || file.split(/[\\/]/).includes('..') || gitMetadata(file) || !/\.(elf|axf)$/i.test(file)) throw new Error('ELF 或 AXF 必须是工作区内的固件文件。');
  return {tool:value.tool,elf:file};
}
function flashProbeKind(command='') {
  if (/\b(?:jlink(?:exe)?|openocd\b.*j-?link)\b/i.test(command)) return 'jlink';
  if (/STM32_Programmer_CLI\b.*port\s*=\s*SWD\b|\bst-flash\b|\bopenocd\b.*st-?link/i.test(command)) return 'stlink';
  if (/\bopenocd\b.*cmsis[-_]dap/i.test(command)) return 'daplink';
}
async function installation(tool,root,flash) {
  const name=adapters[tool].exe+(windows?'.exe':'');
  const first=flash?.trim().replace(/^&\s*/, '').match(/^(?:"([^"]+)"|'([^']+)'|([^\s;&]+))/)?.slice(1).find(Boolean);
  const explicit=first && path.isAbsolute(first) && path.basename(first).toLowerCase()===name.toLowerCase();
  const dirs=explicit?[path.dirname(first)]:[...(process.env.PATH || process.env.Path || '').split(path.delimiter).map(d=>d.replace(/^"|"$/g,'')),...await toolDirs()];
  for (const dir of dirs) {
    if (!path.isAbsolute(dir) || !outsidePath(root,dir)) continue;
    const exe=await fs.realpath(explicit?first:path.join(dir,name)).catch(()=>null);
    if (!exe || !outsidePath(root,exe)) continue;
    try {await fs.access(exe,fs.constants.X_OK);if ((await fs.stat(exe)).isFile()) return exe;} catch {}
  }
  throw new Error('请安装 '+name+' 并将安装目录加入系统 PATH。');
}
function matchesProbe(device,record) {
  return (!record?.probeUid || record.probeUid===device.uid) && (!record?.probeKind || record.probeKind===device.kind);
}
function selectProbe(config,probes,record) {
  if (!config.probe) throw new Error('请在项目配置中确认本次使用的调试器。');
  const {tool}=cleanProbe(config.probe),required=flashProbeKind(config.flash);
  if (/(?:\bjlink(?:exe)?\b.*\s-IP\s|\bst-link\s+backend\s+tcp|\bpyocd\b.*\bremote:)/i.test(config.flash)) throw new Error('烧录配置使用远程调试器，请确认本机连接的烧录器后再读取。');
  const match=config.flash?.match(/(?:\bsn\s*=\s*|(?:--uid|--probe|--serial|-SelectEmuBySN|-USB|adapter\s+serial)(?:\s+|=)|\bpyocd\b[^;&|]*?\s-u\s+)(?:"([^"]*)"|'([^']*)'|([^\s;"'&|]*))/i);
  const selector=match && (match[1] ?? match[2] ?? match[3]).toLowerCase();
  if (match && !/^(?:(?:cmsisdap|stlink|jlink):)?[a-z\d][a-z\d_-]{0,127}$/.test(selector)) throw new Error('请在烧录配置里填写目标烧录器的完整序列号。');
  const candidates=probes.filter(p=>adapters[tool].kinds.includes(p.kind) && (!required || p.kind===required) &&
    (!selector || [p.uid?.toLowerCase(),pyProbe[p.kind]+':'+p.uid?.toLowerCase()].includes(selector)) && matchesProbe(p,record));
  if (candidates.length!==1) throw new Error('请连接项目确认的烧录器；有多支可用时，请只保留目标烧录器或在烧录配置中指定序列号。');
  const {kind,uid,vid,pid}=candidates[0];
  if (typeof uid!=='string' || !/^[a-z\d][a-z\d_-]{0,127}$/i.test(uid)) throw new Error('未能识别烧录器的 USB 序列号，请核对连接和驱动。');
  // pyOCD 也接受部分序列号，热插拔时不能让另一支同驱动探头碰巧匹配到已确认的号码。
  if (tool==='pyocd' && probes.some(p=>p!==candidates[0] && p.kind===kind && p.uid?.toLowerCase().includes(uid.toLowerCase()))) throw new Error('这支调试器的序列号也匹配另一台设备，请只连接目标烧录器。');
  if (tool==='jlink' && (!/^[a-z\d][a-z\d_-]{0,79}$/i.test(config.board || '') || !/^\d+$/.test(uid))) throw new Error('请为 J-Link 确认芯片型号和数字序列号。');
  return {tool,kind,uid,vid,pid};
}
async function probeSetup(config,root,probes,pinned) {
  const selected=selectProbe(config,probes,pinned);
  return {...selected,exe:await installation(selected.tool,root,config.flash)};
}
async function readRequest(args,task) {
  if (!args || Object.keys(args).some(k=>!['symbol','address','count','type'].includes(k)) ||
      Object.hasOwn(args,'symbol')===Object.hasOwn(args,'address')) throw new Error('请只指定一个变量名或内存地址。');
  const {type='u32',count=1}=args;
  if (typeof type!=='string' || !Object.hasOwn(types,type)) throw new Error('不支持这个数据类型。');
  const [width,get]=types[type],bytes=count*width;
  if (!Number.isSafeInteger(count) || count<=0 || bytes>maxBytes) throw new Error('每次只读 1 到 '+maxBytes+' 字节。');
  let address=args.address,little=true;
  if (Object.hasOwn(args,'symbol')) {
    if (typeof args.symbol!=='string' || !/^[a-zA-Z_.$][\w.$]{0,255}$/.test(args.symbol)) throw new Error('请使用 ELF 符号表中的变量名。');
    const elf=task.config.probe?.elf;
    if (!elf) throw new Error('请在项目配置中确认本次烧录固件的 ELF 或 AXF 路径。');
    const symbol=await loadSymbol(await task.file(elf.replaceAll('\\',path.sep)),args.symbol);
    if (bytes>symbol.available) throw new Error('请求长度超过这个变量的范围，请核对类型和数量。');
    ({address,little}=symbol);
  } else if (typeof address==='string' && /^(?:0x[\da-f]{1,8}|\d{1,10})$/i.test(address)) address=Number(address);
  // 外设和系统寄存器可能读后清零，只允许普通 SRAM 和主 Flash 窗口，连最后一个字节一起检查。
  if (!Number.isSafeInteger(address) || address%width || !ranges.some(([start,end])=>address>=start && address<=end-bytes)) throw new Error('地址未对齐，或读取范围超出允许的 SRAM 和主 Flash 窗口。');
  return {address,bytes,count,type,width,get,little};
}
function invocation({tool,kind,uid,vid,pid},board,address,bytes) {
  const at=hex(address),size=String(bytes),file='sample.bin';
  if (tool==='stm32cubeprog') return {args:['-c','port=SWD','mode=HOTPLUG','sn='+uid,'--upload',at,size,file]};
  if (tool==='pyocd') return {args:['commander','--no-config','--no-wait','-t','cortex_m','-M','attach','-u',pyProbe[kind]+':'+uid,'-O','auto_unlock=false','-O','resume_on_disconnect=false','-c','savemem '+at+' '+size+' '+file]};
  if (tool==='openocd') {
    // 只配置 MEM-AP，不加载可能带复位、写寄存器或烧录事件的工程/芯片 Tcl 脚本。
    const driver={stlink:'st-link',daplink:'cmsis-dap',jlink:'jlink'}[kind];
    const commands=['gdb_port disabled','tcl_port disabled','telnet_port disabled','adapter driver '+driver];
    if (kind==='stlink') {
      if (vid!=='0483' || !/^[\da-f]{4}$/i.test(pid)) throw new Error('未能识别 ST-Link 的 USB 型号。');
      commands.push('st-link vid_pid 0x0483 0x'+pid);
    }
    commands.push('adapter serial '+uid,
      'transport select '+(kind==='stlink'?'dapdirect_swd':'swd'),'adapter speed 1000','reset_config none',
      'swd newdap chip cpu','dap create chip.dap -chain-position chip.cpu','target create chip.mem mem_ap -dap chip.dap -ap-num 0',
      'init','dump_image '+file+' '+at+' '+size,'shutdown');
    return {args:['-c',commands.join('; ')]};
  }
  // Commander 连接失败时默认可能改用复位，必须在 connect 之前关闭这项回退。
  return {args:['-device',board,'-if','SWD','-speed','1000','-USB',uid,'-AutoConnect','0','-NoGui','1','-ExitOnError','1','-CommandFile','observe.jlink'],
    script:'Exec ForceAttachTarget=1\nExec InhibitConnectRetries = 1\nConnect\nSaveBin '+file+' '+at+' '+hex(bytes)+'\nExit\n'};
}
async function probeEnvironment(setup,root) {
  const realRoot=await fs.realpath(root),bin=path.dirname(setup.exe);
  const dirs=[bin];
  if (windows && setup.tool==='pyocd' && path.basename(bin).toLowerCase()==='scripts') dirs.push(path.dirname(bin));
  if (windows && process.env.SystemRoot) dirs.push(path.join(process.env.SystemRoot,'System32'));
  dirs.push(...(process.env.PATH || process.env.Path || '').split(path.delimiter));
  const safe=new Set();
  for (const entry of dirs) {
    const dir=entry.replace(/^"|"$/g,'');
    if (!path.isAbsolute(dir) || !outsidePath(root,dir)) continue;
    // 外部目录也可能是指向工程的链接，子进程只收到核对过的实际路径。
    const real=await fs.realpath(dir).catch(()=>null);
    if (real && outsidePath(realRoot,real)) safe.add(real);
  }
  const env={PATH:[...safe].join(path.delimiter),PYTHONNOUSERSITE:'1'};
  for (const name of ['SystemRoot','WINDIR','TEMP','TMP','LANG','LOCALAPPDATA','APPDATA','USERPROFILE','HOME',
    'PATHEXT','COMSPEC','SystemDrive','ProgramData']) if (process.env[name]) env[name]=process.env[name];
  return env;
}
async function readProbe(task,args,scan,signal,record,confirm) {
  const request=await readRequest(args,task);
  const {probes=[]}=await scan({serial:false});
  const setup=await probeSetup(task.config,task.root,probes,record);
  if (!record.probeUid || !record.probeKind) {
    if (!confirm) throw new Error('请先确认这支烧录器的序列号。');
    await confirm(setup);
    // 人在确认框停留时可以拔插设备，执行前仍得在本机看到刚确认的这一支。
    selectProbe(task.config,(await scan({serial:false})).probes || [],{probeUid:setup.uid,probeKind:setup.kind});
  }
  const {address,count,type,bytes,width,get,little}=request;
  const cmd=invocation(setup,task.config.board,address,bytes);
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'startide-probe-'));
  try {
    if (cmd.script) await fs.writeFile(path.join(cwd,'observe.jlink'),cmd.script,{flag:'wx',mode:0o600});
    const env=await probeEnvironment(setup,task.root);
    // 只接受电脑进程的设置，卡住的驱动默认在 30 秒后释放；明确设为 0 时可由用户取消。
    const seconds=Number(process.env.STARTIDE_PROBE_TIMEOUT_SECONDS?.trim() || 30);
    if (!Number.isFinite(seconds) || seconds<0 || seconds>Number.MAX_SAFE_INTEGER/1000) throw new Error('调试器读取时限必须是非负秒数，0 表示不限时。');
    const current=await task.confirmed?.();
    if (current && (!current.probeUid || !current.probeKind || !matchesProbe(setup,current))) throw new Error('已确认的烧录器发生变化，请重新核对连接。');
    // 独立目录和固定文件名隔离 pyocd.yaml、Python 用户脚本、OpenOCD 配置及 J-Link 脚本。
    const res=await run(setup.exe,cmd.args,{cwd,env,signal,seconds:seconds || null});
    if (!res.ok || /(?:^|\n)\s*(?:error\b|fatal\b)|(?:cannot|failed to) read memory/i.test(res.output)) throw new Error('调试器只读连接失败，请核对接线、固件和保护状态。'+res.summary);
    const file=path.join(cwd,'sample.bin'),stat=await fs.lstat(file).catch(()=>null);
    if (!stat?.isFile() || stat.size!==bytes) throw new Error('调试器没有返回完整的内存数据。');
    const data=await fs.readFile(file),view=new DataView(data.buffer,data.byteOffset,data.byteLength);
    const values=Array.from({length:count},(_,i)=>{const value=view[get](i*width,little);return Number.isFinite(value)?value:String(value);});
    return {tool:setup.tool,kind:setup.kind,uid:setup.uid,...(args.symbol?{symbol:args.symbol}:{}),address:hex(address),type,count,values,hex:data.toString('hex')};
  } finally {await fs.rm(cwd,{recursive:true,force:true});}
}
module.exports={cleanProbe,selectProbe,matchesProbe,probeSetup,readProbe,flashProbeKind,types,adapters,maxBytes};
