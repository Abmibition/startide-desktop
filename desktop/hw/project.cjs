const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {atomicWrite} = require('../vault.cjs');
const guard = require('../protected.cjs');
const {serialSettings,cleanListen,cleanObserve,observeReason} = require('./plan.cjs');
const {cleanProbe,selectProbe,matchesProbe} = require('./probe.cjs');
const {inventory} = require('./inventory.cjs');
const {powerDevice} = require('./policy.cjs');

async function inside(workspaces, root, relative) {
  const file = await workspaces.resolve(root, relative);
  if (guard.insideProtected(file)) throw new Error(guard.MESSAGE);
  return file;
}
async function optional(file, fallback) {
  try { return await fs.readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
function cleanConfig(value) {
  if (!value || typeof value !== 'object') throw new Error('项目配置无效。');
  const clean = {};
  for (const key of ['kind','build','flash','board']) {
    if (key === 'board' && value[key] === undefined) continue;
    if (typeof value[key] !== 'string' || value[key].length > 8192 || /[\0\r\n]/.test(value[key])) throw new Error('项目字段无效：'+key);
    clean[key] = value[key].trim();
  }
  if (value.serial) clean.serial=serialSettings(value.serial);
  if (value.listen!==undefined) clean.listen=cleanListen(value.listen,clean.serial?.port);
  if (value.observe!==undefined) clean.observe=cleanObserve(value.observe);
  if (value.probe!==undefined) clean.probe=cleanProbe(value.probe);
  if (value.experimentMaxSeconds !== undefined) {
    const v = value.experimentMaxSeconds;
    if (v !== null && !(Number.isFinite(v) && v > 0)) throw new Error('项目字段无效：experimentMaxSeconds');
    clean.experimentMaxSeconds = v;
  }
  for (const key of ['humanSteps','criteria','dangerous']) {
    if (value[key] === undefined) continue;
    if (!Array.isArray(value[key]) || value[key].some(item => typeof item !== 'string' || !item.trim() || item.length > 2000)) throw new Error('项目字段无效：'+key);
    clean[key] = value[key].map(text => text.trim());
  }
  return clean;
}
const digest = config => crypto.createHash('sha256').update(JSON.stringify(config)).digest('hex');
const fingerprint = value => digest(cleanConfig(value));
async function previousPortKey(file,key) {
  const text=await optional(file,null);
  if (!text) return;
  try {
    const raw=JSON.parse(text),clean=cleanConfig(raw);
    if (digest(clean)!==key) return;
    // 旧版指纹保留磁盘上的 COM 拼写。只还原这些端口字段，其他字段和新指纹都必须与本次配置相符。
    if (clean.serial?.port) clean.serial.port=raw.serial.port.trim();
    for (const [i,channel] of (clean.listen || []).entries()) channel.port=raw.listen[i].port.trim();
    return digest(clean);
  } catch {return undefined;}
}
async function projectRecord(deps,workspace,config) {
  const {id}=workspace,record=(await deps.vault.read('hw-projects',{}))[id];
  if (!record?.key || !config) return record;
  const key=fingerprint(config);
  if (record.key===key) return record;
  const file=await inside(deps.workspaces,workspace.path,'.startide/project.json');
  if (record.key!==await previousPortKey(file,key)) return record;
  return deps.vault.update('hw-projects',{},entries=>{
    if (entries[id]?.key===record.key) entries[id].key=key;
    return entries[id];
  });
}
async function readProject(workspaces, root) {
  const saved = await optional(await inside(workspaces,root,'.startide/project.json'), null);
  return saved === null ? null : cleanConfig(JSON.parse(saved));
}
async function saveProject(deps, workspace, config, plan, checkActive) {
  const clean = cleanConfig(config);
  if (guard.protectedCommand(clean.build) || guard.protectedCommand(clean.flash)) throw new Error(guard.MESSAGE);
  const limits={};
  const header=await optional(await inside(deps.workspaces,workspace.path,'config.h'),'');
  // 确认项目时同时记住固件声明的在线参数范围，模型后来改头文件不能自行放宽这次授权。
  for (const match of header.matchAll(/^\s*#\s*define\s+(KP|KI|KD|TARGET)_(MIN|MAX)\s+\(?\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)[fF]?\b/gm)) {
    const value=Number(match[3]);
    if (Number.isFinite(value)) (limits[match[1]] ||= {})[match[2].toLowerCase()]=value;
  }
  for (const [name,range] of Object.entries(limits)) if (range.min>range.max) throw new Error(name+' 的固件范围下限超过上限。');
  const file=await inside(deps.workspaces,workspace.path,'.startide/project.json'), key=fingerprint(clean);
  let probe;
  if (clean.probe && clean.observe?.methods.includes('probe')) {
    // 离线也可以保存方案。没有唯一设备时，第一次实际读取再请人核对序列号。
    try {probe=selectProbe(clean,(await (deps.scanDevices || inventory)({serial:false})).probes || []);} catch {}
  }
  // 同一事务里串行保存工程与授权指纹；中断时指纹不匹配就必须重新确认。旧任务的证据独立于当前工程版本。
  await deps.vault.update('hw-projects',{},async entries=>{
    const old=entries[workspace.id],same=old?.key && (old.key===key || old.key===await previousPortKey(file,key));
    // 方案可能在等磁盘队列时被取消。事务一旦开始，就要把项目文件和确认指纹一起写完。
    checkActive?.();
    const sameProbe=!probe || matchesProbe(probe,old) && !(old?.verifiedMethods?.includes('probe') && !old.probeKind);
    const record=same && sameProbe && JSON.stringify(old.limits || {})===JSON.stringify(limits)?{...old,key}:{key,limits,verified:false,...(old?.plans?{plans:old.plans}:{})};
    if (probe) Object.assign(record,{probeUid:probe.uid,probeKind:probe.kind});
    if (plan) {
      record.template={criteria:plan.criteria.map(({id,text,how})=>({id,text,how})),observe:plan.observe};
      const before=new Map((record.plans?.[plan.taskId]?.criteria || []).map(c=>[c.id,c]));
      const criteria=plan.criteria.map(c=>{
        const previous=before.get(c.id);
        return previous?.text===c.text && previous.how===c.how?previous:c;
      });
      record.plans={...record.plans,[plan.taskId]:{key,criteria,observe:plan.observe}};
    }
    await atomicWrite(file,JSON.stringify(clean,null,2)+'\n');
    entries[workspace.id]=record;
  });
  return {};
}
const skip = new Set(['.git','.startide','.codex','.aws','node_modules','.pio','dist','build','target','vendor','.venv','__pycache__','Drivers']);
// 扫描有上限：用户可能把装着整套 SDK、好几个工程的大文件夹选成工作区，不限的话要扫很久（真机反馈：一直转圈）。
// 按层广度优先，先看浅层；超过上限就停，由 detect 提示换成具体工程文件夹。
const SCAN_FILES = 4000, SCAN_DEPTH = 6;
async function scan(root) {
  const pending = [''], files = [];
  let truncated = false;
  while (pending.length) {
    const folder = pending.shift();
    if (folder.split(path.sep).length > SCAN_DEPTH) { truncated = true; continue; }
    let entries;
    try { entries = await fs.readdir(path.join(root,folder),{withFileTypes:true}); } catch { continue; }
    for (const entry of entries) {
      if (files.length >= SCAN_FILES) { truncated = true; pending.length = 0; break; }
      if (skip.has(entry.name) || entry.isSymbolicLink()) continue;
      const file = path.join(folder,entry.name);
      if (guard.insideProtected(path.join(root,file))) continue;
      if (entry.isDirectory()) pending.push(file);
      else if (entry.isFile()) files.push(file);
    }
  }
  files.sort((a,b) => a.split(path.sep).length-b.split(path.sep).length || a.localeCompare(b));
  files.truncated = truncated;
  return files;
}
// 一个工程目录的标志文件
const PROJECT_MARK = /\.(?:uvprojx?|ioc|ino)$|^(?:platformio\.ini|sdkconfig|\.cproject|rtconfig\.h|SConstruct)$/i;
async function snippet(root, file) {
  if (!file) return '';
  const handle = await fs.open(path.join(root,file),'r');
  try { const buf=Buffer.alloc(65536); const {bytesRead}=await handle.read(buf); return buf.toString('utf8',0,bytesRead); }
  finally { await handle.close(); }
}
const uartPrint=/\b(?:Serial\w*\.print(?:ln|f)?|uart_(?:puts|printf)|ESP_LOG[IWEVD])\s*\(|\b(?:Serial\w*\.write|uart_write_bytes|HAL_UART_Transmit(?:_IT|_DMA)?)\s*\([^;{}\n]*"/i;
const uartSend=/\b(?:HAL_UART_Transmit(?:_IT|_DMA)?|USART_SendData|uart_write_bytes)\s*\(/i;
const visualMotion=/小车|机器人|循迹|巡线|舵机|电机|转动|转向|抖动|灯效|闪烁|呼吸灯|流水灯|(?:^|[^a-z])(?:servo|motor|robot|blink)(?:[^a-z]|$)/i;
const visualStill=/屏幕|显示|颜色|亮灯|指示灯|(?:^|[^a-z])(?:OLED|LCD|LED)(?:[^a-z]|$)/i;
function observeHints(hints,file,source) {
  hints.motion ||= visualMotion.test(file+' '+source);
  hints.still ||= visualStill.test(file+' '+source);
  if (!/\.(?:[ch](?:pp)?|cc|ino)$/i.test(file)) return;
  const code=source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,'');
  hints.prints ||= uartPrint.test(code);
  hints.printf ||= /\bprintf\s*\(/.test(code);
  hints.uartStdout ||= uartSend.test(code) && /\b(?:_write|__io_putchar|fputc|_putchar)\s*\(/.test(code);
}
function recommendation(hints,goal='',config={}) {
  const description=[goal,config.kind,config.board,...config.criteria || []].join(' ');
  const motion=hints.motion || visualMotion.test(description),still=hints.still || visualStill.test(description);
  const existingLog=/(?:已有|已经有|带有|能收到|能看到|有)\s*(?:串口|UART)\s*(?:打印|日志|输出)|(?:串口|UART)\s*(?:有|已(?:经)?|正(?:在)?|会)\s*(?:打印|输出|日志)/i.test(description);
  const prints=hints.prints || hints.printf && hints.uartStdout || existingLog;
  const noSerial=/(?:不(?:想|需要|用)?|没(?:有)?|无|未)\s*(?:接(?:入|上)?|连(?:接)?|使用)?\s*(?:USB[- ]?TTL|串口|UART)|(?:串口|UART)\s*(?:不接|不打印|无输出|没(?:有)?(?:打印|输出))/i.test(description);
  const methods=motion?['video','confirm']:still?['photo','confirm']:['confirm'];
  if (prints && !noSerial) methods.push('serial');
  if (/不对|异常|不动|不亮|不转|失控|抖动|不符|偏差|没有反应/.test(goal)) methods.push('probe');
  const reason=observeReason(methods)+(methods.includes('probe')?'':'现象与预期不符时，可再选调试器只读查看相关变量。');
  return {methods,reason};
}
async function recommendObserve(workspace,goal,config) {
  const hints={},files=await scan(workspace.path);
  if (files.truncated) return recommendation(hints,goal,config);
  // 输入目标时会反复请求建议，优先采样浅层源码，大目录只按已知目标和配置判断。
  for (const file of files.filter(f=>/\.(?:[ch](?:pp)?|cc|ino|md)$/i.test(f)).slice(0,400)) {
    observeHints(hints,file,await snippet(workspace.path,file));
    if (hints.motion && hints.prints) break;
  }
  return recommendation(hints,goal,config);
}
// 文件名可能带空格或 shell 元字符，识别结果也按当前平台的命令语法引用。
const quote = value => "'" + String(value).replace(/'/g,process.platform === 'win32' ? "''" : "'\\''") + "'";
function swdFlash(command,debuggerName='') {
  if (/\b(?:st-flash|jlink(?:exe)?|pyocd)\b/i.test(command)) return true;
  if (/\bstm32_programmer_cli\b/i.test(command)) return /\bport\s*=\s*SWD\b/i.test(command);
  if (/\bopenocd\b/i.test(command)) return /st-?link|cmsis[-_]dap/i.test(command);
  return /\b(?:uv4|pio|platformio)\b/i.test(command) && /ST-?Link|J-?Link|CMSIS[-_]DAP|DAP-?Link|pyocd/i.test(debuggerName);
}
function keilProbe(text) {
  const monitor=text.match(/<pMon>([^<]+)<\/pMon>/i)?.[1] || '';
  if (/jl2cm|j-?link|segger/i.test(monitor)) return 'J-Link';
  if (/st-?link/i.test(monitor)) return 'ST-Link';
  if (/cmsis[_-]dap|dap-?link/i.test(monitor)) return 'CMSIS-DAP';
  return '';
}
async function detect(deps, workspace, ports = [], devices = []) {
  const {path:root} = workspace;
  const saved = await readProject(deps.workspaces,root);
  if (saved) return {config:saved,found:true,notes:['已读取工作区里保存的项目配置。']};
  const files = await scan(root), first = regex => files.find(file => regex.test(path.basename(file)));
  // 好几个工程（或者整套 SDK）放在一起时不猜：列出找到的工程，请人把工作区换成其中一个
  const projects=[...new Set(files.filter(file => PROJECT_MARK.test(path.basename(file))).map(file => path.dirname(file)))];
  const nested=projects.filter(dir => dir !== '.');
  if (files.truncated || nested.length > 1 && !projects.includes('.')) {
    const shown=nested.sort((a,b) => a.split(path.sep).length-b.split(path.sep).length || a.localeCompare(b)).slice(0,8);
    return {config:{kind:'unknown',build:'',flash:'',observe:{methods:['confirm']},humanSteps:[],criteria:[],dangerous:[]},found:false,
      notes:[(files.truncated?'这个文件夹太大（超过 '+SCAN_FILES+' 个文件或 '+SCAN_DEPTH+' 层），像是放了多个工程或整套 SDK。':'这个文件夹里有 '+nested.length+' 个工程。')+
        '请把工作区换成要调试的那个工程文件夹'+(shown.length?'，例如：'+shown.join('、')+(nested.length>shown.length?' 等':''):'')+'。']};
  }
  const keil=first(/\.uvprojx?$/i), ioc=first(/\.ioc$/i), pio=first(/^platformio\.ini$/i), ino=first(/\.ino$/i);
  const cmake=first(/^CMakeLists\.txt$/i), make=first(/^Makefile$/i), sdk=first(/^sdkconfig$/i), pkg=first(/^package\.json$/i);
  // 只读浅层的前 400 个相关文件；README 只取工程根目录和下一层的，最多 3 个，用来提成功标准
  const observation={}, notes=[], hints=[], sourceFiles=files.filter(file => /\.(?:[ch]pp|[ch]|ino|ioc|ini|uvprojx?|uvoptx?|s|cfg|md)$/i.test(file) || file === sdk).slice(0,400);
  let board, baud, motor=false, boot=false, remote=false, fqbn='', artifact='', simulator=false,debuggerName='',uploadCommand='';
  for (const file of sourceFiles) {
    const content=await snippet(root,file);
    observeHints(observation,file,content);
    board ||= content.match(/(?:<Device>|Mcu\.(?:UserName|Name)\s*=\s*|#define\s+BOARD\s+"?|CONFIG_IDF_TARGET=")([^\s"<]+)/i)?.[1]
      || (file+' '+content).match(/(?<![a-zA-Z0-9])(?:STM32[A-Z]\d{2}[A-Z\d]+|STC(?:8|12|15|89)[A-Z\d]+|ESP32(?:-[A-Z]\d+)?)\b/i)?.[0];
    if (file===pio) {
      board ||= content.match(/^\s*board\s*=\s*([\w.-]+)/im)?.[1];
      debuggerName=content.match(/^\s*upload_protocol\s*=\s*([\w-]+)/im)?.[1] || '';
      uploadCommand=content.match(/^\s*upload_command\s*=\s*([^\r\n]+)/im)?.[1] || '';
    }
    if (keil && (file===keil || file.replace(/\.uvopt(x?)$/i,'.uvproj$1')===keil)) {
      debuggerName=keilProbe(content) || debuggerName || content.match(/J-?Link|CMSIS-DAP|DAP-?Link|ST-?Link/i)?.[0] || '';
    }
    const rate=content.match(/(?:\b(?:BaudRate|monitor_speed|CONFIG_ESP_CONSOLE_UART_BAUDRATE)\s*=\s*|\b(?:Serial\w*\.begin|uart_init|USART\w*_Init)\s*\(\s*)(\d{3,7})/i)?.[1];
    if (rate) baud ||= Number(rate);
    motor ||= powerDevice.test(content);
    // 只信工程根目录和下一层的说明文档；SDK 深处的 README 讲的是别的板子
    if (/\.md$|^readme/i.test(path.basename(file)) && file.split(path.sep).length <= 2) boot ||= /按住\s*BOOT|hold (?:the )?BOOT/i.test(content);
    remote ||= /树莓派|raspberry\s*pi/i.test(content);
    fqbn ||= content.match(/(?:fqbn\s*[:=]\s*|--fqbn\s+)([\w.:-]+)/i)?.[1] || '';
    simulator ||= /sim\/board\/fake_board\.py/.test(content);
    if (file === keil) artifact=content.match(/<OutputName>([^<]+)<\/OutputName>/i)?.[1] || '';
    if (/^README/i.test(path.basename(file)) && file.split(path.sep).length <= 2 && hints.length < 3) hints.push(file);
  }
  if (!board && fqbn) board=fqbn;
  const config={kind:'unknown',build:'',flash:'',serial:{baud:baud || 115200},...(board?{board}:{}),humanSteps:[],criteria:[],dangerous:[]};
  config.observe={methods:recommendation(observation,'',config).methods};
  const wantsSerial=config.observe.methods.includes('serial');
  if (deps.scanDevices && (wantsSerial || debuggerName)) ({ports,devices}=await deps.scanDevices({serial:wantsSerial}));
  const candidates=ports.filter(port=>port.kind!=='bluetooth');
  if (candidates.length === 1) config.serial.port=candidates[0].path;
  const set=(kind,build,flash)=>Object.assign(config,{kind,build,flash});
  const prefix=file=>path.dirname(file) === '.' ? '' : 'cd '+quote(path.dirname(file))+(process.platform === 'win32' ? '; ' : ' && ');
  const elf=first(/\.elf$/i), axf=first(/\.axf$/i), hex=first(/\.hex$/i);
  const stmFlash=file=>'STM32_Programmer_CLI -c port=SWD -w '+quote(file)+' -v -rst';
  if (keil) {
    // 51 工程看工具链（MCS-51）或芯片型号，不再在整个工程文件里搜「C51」「STC」：ARM 工程里也可能碰巧出现
    const c51=/^(?:STC|AT89|8051|W78|N76|CH55)/i.test(board || '') || /<ToolsetName>\s*MCS-51\s*</i.test(await snippet(root,keil));
    const fw=hex || path.join(path.dirname(keil),'Objects',(artifact || path.parse(keil).name)+'.hex');
    set(c51?'Keil C51':'Keil MDK','UV4 -b '+quote(keil)+' -j0 -o '+quote('build.log'),c51?'stcgal '+(config.serial.port?'-p '+quote(config.serial.port)+' ':'')+quote(fw):/J-?Link|DAP/i.test(debuggerName) || !/STM32/i.test(board || '')?'UV4 -f '+quote(keil):stmFlash(fw));
    if (c51) config.humanSteps.push('下载时按板子说明断电再上电');
  } else if (ioc && first(/^\.cproject$/)) {
    const name=(await snippet(root,first(/^\.project$/))).match(/<name>([^<]+)/)?.[1] || path.parse(ioc).name;
    set('STM32CubeIDE',cmake?prefix(cmake)+'cmake --build build':'stm32cubeidec -nosplash -application org.eclipse.cdt.managedbuilder.core.headlessbuild -data '+quote('.startide/cube-workspace')+' -import '+quote(path.dirname(ioc))+' -build '+quote(name+'/Debug'),stmFlash(elf || path.join(path.dirname(ioc),'Debug',name+'.elf')));
  } else if (pio) set('PlatformIO',prefix(pio)+'pio run',prefix(pio)+'pio run -t upload');
  else if (ino) {
    const target=fqbn?' --fqbn '+quote(fqbn):'';
    const port=config.serial.port?' -p '+quote(config.serial.port):'';
    set('Arduino','arduino-cli compile'+target+' --output-dir '+quote('.startide/arduino-build')+' '+quote(path.dirname(ino)),'arduino-cli upload'+target+port+' --input-dir '+quote('.startide/arduino-build')+' '+quote(path.dirname(ino)));
    if (!fqbn) notes.push('请确认 Arduino 板型（FQBN）和上传串口。');
  } else if (sdk && cmake) set('ESP-IDF',prefix(sdk)+'idf.py build',prefix(sdk)+'idf.py flash');
  else if (remote) {set('Linux 板卡',cmake?prefix(cmake)+'cmake --build build':make?prefix(make)+'make':'',''); notes.push('请确认 SSH 主机、目标目录和部署命令。');}
  else if (cmake || make) {
    const target=make && (await snippet(root,make)).match(/^(flash|upload|program)\s*:[^\r\n]*\r?\n((?:\t[^\r\n]*(?:\r?\n|$))+)/m);
    const usesProbe=target && swdFlash(target[2]);
    if (usesProbe) uploadCommand=target[2];
    const flash=usesProbe?prefix(make)+'make '+target[1]:elf && /STM32/i.test(board || '')?stmFlash(elf):'';
    set(cmake?'CMake':'Make',cmake?prefix(cmake)+'cmake --build build':prefix(make)+'make',flash);
    if (!flash) notes.push('请按照实际烧录器和产物补全烧录命令。');
  }
  else if (pkg) {const p=JSON.parse(await fs.readFile(path.join(root,pkg),'utf8')); set('Node.js',p.scripts?.build?prefix(pkg)+'npm run build':'',p.scripts?.start?prefix(pkg)+'npm start':'');}
  else if (first(/\.py$/i)) {const file=first(/^(?:main|app)\.py$/i) || first(/\.py$/i); set('Python','python -m py_compile '+quote(file),'python '+quote(file));}
  else if (simulator) notes.push('发现 StarTide 虚拟板工程，请确认 fake_flash.py 所在位置。');
  if (!baud && !wantsSerial && !['Keil C51','Arduino','ESP-IDF'].includes(config.kind)) delete config.serial;
  else if (!baud && wantsSerial) notes.push('未找到波特率，建议先用 115200 验证。');
  if (debuggerName && /J-?Link/i.test(debuggerName) && devices.some(d=>d.vid==='0483') && !devices.some(d=>d.vid==='1366')) notes.push('工程选择了 J-Link，当前识别到的是 ST-Link，请核对烧录器。');
  if (boot && !swdFlash(uploadCommand || config.flash,debuggerName)) config.humanSteps.push('按住 BOOT 键，再按一下 RST');
  if (motor) notes.push('项目涉及电机或发热负载，全自动驱动前需要确认设备已固定。');
  if (hints.length) notes.push('从 '+hints.join('、')+' 提取可测量的成功标准，请用户确认。');
  const probeTool=/\bopenocd\b/i.test(uploadCommand)?'openocd':/\bpyocd\b/i.test(uploadCommand)?'pyocd':/J-?Link/i.test(debuggerName)?'jlink':
    /CMSIS[-_]DAP|DAP-?Link/i.test(debuggerName)?'pyocd':/^STM32_Programmer_CLI\s/i.test(config.flash)?'stm32cubeprog':undefined;
  if (probeTool) config.probe={tool:probeTool,...(elf || axf?{elf:elf || axf}:{})};
  if (config.kind === 'unknown') notes.push('已知文件：'+files.slice(0,16).join('、')+'。请读工程和 README，提出配置并半自动验证。');
  return {config,found:config.kind !== 'unknown',notes};
}

async function hasActuator(root,config) {
  if (powerDevice.test(JSON.stringify(config))) return true;
  for (const file of await scan(root)) {
    if (/\.(?:[ch]pp|[ch]|ino|md|ioc)$/i.test(file) && powerDevice.test(await snippet(root,file))) return true;
  }
  return false;
}
module.exports={inside,optional,cleanConfig,fingerprint,projectRecord,readProject,saveProject,detect,hasActuator,quote,swdFlash,recommendObserve};
