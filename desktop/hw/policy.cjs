const {powerShellQuery,unsafeQueryPath,serialRegistry} = require('./readonly.cjs');
const {outsideRoot,reserved} = require('./policy-paths.cjs');

// 先匹配工具再匹配写保护参数，避免把普通的编译选项或文件名当作熔丝写入。
const FLASH_RULES = [
  {tool:/\bstm32_programmer_cli\b/i, danger:/(?:^|\s)-(?:ob|rdu)(?=\s|$|=)|--(?:optionbytes|readunprotect)\b|\b(?:rdp|wrp\w*)\s*=|(?:^|\s)--?(?:e|erase)[\s=]+(?:all|boot\w*|0)(?:\s|$)/i, reason:'选项字节、读写保护可能锁死芯片或擦除程序'},
  {tool:/\bidf\.py\b/i, danger:/\befuse[-_]\w*(?:burn|write)\w*|\bburn[-_]\w+|\bsecure[-_]\w+/i, reason:'eFuse 和安全启动一旦写入就不能恢复'},
  {tool:/\bnrfjprog\b/i, danger:/--rbp\b|--memwr\s+0x10001208\b/i, reason:'nRF 读保护会锁住调试接口'},
  {tool:/\b(?:esp(?:tool|efuse))(?:\.py)?\b/i, danger:/\bburn[-_](?:efuse|fuse|key|bit|block[-_]data|key[-_]digest)\b|\berase[-_]region\s+(?:0x0+|0)\b/i, reason:'eFuse 一旦烧写就不能恢复'},
  {tool:/\bavrdude\b/i, danger:/(?:^|\s)-U\s*(?:lock|[elh]?fuse\w*):w(?::|\b)/i, reason:'写锁定位或熔丝可能禁用调试接口'},
  {tool:/\b(?:openocd|jlink(?:exe)?|st-flash|pyocd|probe-rs)\b/i, danger:/\b(?:lock|unlock|option_write|options_write|mass_erase|erase[_ -]?boot\w*)\b|\bflash\s+erase_sector\s+\S+\s+0\b/i, reason:'修改保护配置或擦除引导区可能使设备无法启动'},
  {tool:/\b(?:stm32_programmer_cli|openocd|jlink(?:exe)?|pyocd)\b/i, danger:/(?:^|\s)--?w(?:8|16|32|64)\b|\b(?:mw[bhwd]|write_memory|w(?:rite)?(?:1|2|4|8|16|32|64)|w[bhwd])\s+(?:0x)?[\da-f]+\b/i, reason:'调试器直接写入指定地址可能改变固件或芯片配置'},
  {tool:/\bfake_flash\.py\b/i, danger:/\bRDP_LEVEL\b/i, reason:'RDP_LEVEL 会开启读保护'},
];
// 帮助、探测和只读查询也用同一个可执行文件，只有实际编程动作要引导到 flash。
const flashActions = [
  /\bUV4(?:\.exe)?\b[^;&|\n]*\s+["']?-f\b/i,
  /\bstm32_programmer_cli\b[^;&|\n]*\s["']?--?(?:w|d|download|e|erase|start)(?:[\s="']|$)/i,
  /\bavrdude\b[^;&|\n]*-U\s*\w+:w:/i,
  /\bnrfjprog\b[^\n;&|]*--(?:program|chiperase|sectorerase|eraseall|erasepage|eraseuicr|recover|memwr)\b/i,
  /\bst-flash\b[^;&|\n]*\b(?:write|erase)\b/i,
  /\bstcgal\b[^;&|\n]*\.(?:hex|bin)\b/i,
  /\bjlink(?:exe)?\b[^;&|\n]*\b(?:loadfile|loadbin|erase|commanderscript)\b/i,
  /\b(?:idf\.py|fake_flash\.py|probe-rs|pyocd)\b[^\n;&|]*\b(?:flash|download)\b/i,
  /\b(?:arduino-cli|pio|platformio)\b[^\n;&|]*\bupload\b/i,
  /\besptool(?:\.py)?\b[^\n;&|]*\b(?:write[-_]flash|erase[-_](?:flash|region))\b/i,
  /\bopenocd\b[^\n]*\b(?:program|flash\s+(?:write(?:_image|_bank)?|erase(?:_address|_sector)?))\b/i,
];
const flashTool = /\b(?:UV4|stm32_programmer_cli|avrdude|nrfjprog|st-flash|stcgal|jlink(?:exe)?|idf\.py|fake_flash\.py|probe-rs|pyocd|arduino-cli|pio|platformio|esp(?:tool|efuse)(?:\.py)?|openocd)\b/i;
const rawSerial = /\bSystem\.IO\.Ports\.SerialPort\b|\bserial\.Serial\s*\(|(?:\/dev\/tty(?:USB|ACM)\d+|\bttyHOST\b|\\\\\.\\COM\d+)(?:\s|$|["'])/i;
const elevation = /\b(?:pnputil|sudo|runas)(?:\.exe)?\b|-verb(?:\s+|:)['"]?runas\b/i;
const powerDevice = /电机|舵机|加热|大电流|\b(?:motor|servo|heater|actuator)\b/i;

// 两处审批和写入队列都用同一判断。去掉引号只用于识别风险，传给执行器的始终是人看到的原命令。
const unquote = command => String(command || '').replace(/["'`]/g,'');
const normalFlash = {test(command) {
  const literal=unquote(command);
  return flashActions.some(action=>action.test(command) || command!==literal && action.test(literal));
}};
function mayFlash(command) {
  const value=unquote(command);
  return flashTool.test(value) || /(?:^|[^a-z0-9])(?:flash(?:er|ing)?|upload(?:fs)?|download|program(?:mer)?|erase(?:all|page)?)(?=$|[^a-z0-9])/i.test(value);
}

function dangerOf(command, config = {}) {
  const value = unquote(command);
  const rule = FLASH_RULES.find(row => row.tool.test(value) && row.danger.test(value));
  return rule?.reason || (config.dangerous || []).find(word => value.toLowerCase().includes(word.toLowerCase())) || '';
}
function stopsOnly(commands) {
  return commands.every(data => String(data).split(/[\r\n]+/).every(line => /^(?:STOP|STATUS|I2CSCAN|RESET|GET\s+[\w.]+|\s*)$/i.test(line.trim())));
}
function checkParameters(list,limits={}) {
  for (const text of list) for (const line of String(text).split(/[\r\n]+/)) {
    const match=line.trim().match(/^SET\s+(KP|KI|KD|TARGET)\s+(.+)$/i);
    if (!match) continue;
    const name=match[1].toUpperCase(), value=Number(match[2]), range=limits[name] || {};
    if (!Number.isFinite(value) || value<range.min || value>range.max) throw new Error(name+' 超出已确认的在线参数范围 '+JSON.stringify(range));
  }
}
function fullStop(context, reason) {
  context.pauseTask?.(reason);
  return 'deny';
}
function commandPaths(command,root) {
  if (typeof command!=='string' || !command || command.endsWith(' ')) return null;
  const windows=/^[a-z]:[\\/]/i.test(root), query=powerShellQuery(command,windows);
  // 只有已识别的 cmdlet 管道才可以拆数组、筛选块和属性。其余命令只检查独立的静态词，无法定位的参数交回审批。
  if (query && command.split(/ +/).some(word=>word.includes(',') && outsideRoot(root,word))) return null;
  const words=query?command.split(/[ |{},]+/):command.split(/ +/);
  const paths=new Set();
  for (const word of words) {
    if (!word || query && (word.startsWith('$_') || serialRegistry.test(word))) continue;
    if (unsafeQueryPath(word,windows) || outsideRoot(root,word)) return null;
    paths.add(word);
  }
  return paths;
}
function outsideCommand(command,root) {
  return commandPaths(command,root)===null;
}
// 半自动的只读档也会直接执行这些命令。只收静态操作数和枚举的查询选项，避免工具把额外的参数解释成写文件或运行外部程序。
const legacyOptions=[
  [/^(?:ls|dir)$/, /^(?:-[alhR1drtS]+|--(?:all|almost-all|long|human-readable)|-(?:Force|Recurse|File|Directory|Name|Path|LiteralPath))$/i],
  [/^(?:cat|type|head|tail|wc)$/, /^(?:-[ncbEsvlwLm]+|\d+|-\d+|-(?:Raw|Encoding|TotalCount|Tail|Path|LiteralPath))$/i],
  [/^(?:grep|egrep|rg|findstr)$/, /^(?:-[inHhElLrwFsvAccBIe]+\d*|-[gUm]|--(?:files|hidden|line-number|ignore-case|fixed-strings|glob|type|count|context)|--)$/],
  [/^find$/, /^-(?:name|iname|type|maxdepth|mindepth|path|ipath|print|print0|size|mtime|newer|empty|not|and|or)$/],
  [/^file$/, /^(?:-[bhiL]+|--(?:brief|mime-type))$/],
  [/^(?:tree|stat|du|hexdump|od|where(?:\.exe)?|which)$/, /^(?:-[aAbcCdfhHlLnStux]+|--(?:all|human-readable))$/],
  [/^(?:arm-none-eabi-)?(?:size|nm|objdump|readelf)$/, /^(?:-[aAbBCdDfghHlMnPrsStuWx]+|--(?:size-sort|print-size|demangle|symbols|syms|sections|section-headers|headers|file-headers|disassemble|format|radix))$/],
  [/^git$/, /^(?:--(?:short|stat|oneline|name-only|name-status|cached|staged|numstat|all|branches|tags|decorate|no-color|color|abbrev-commit|no-ext-diff|no-textconv|patch|porcelain)|-[psunMz]+\d*|-\d+|--)$/],
  [/^(?:pwd|echo|xxd)$/, /^-[nel]+$/],
];
function readOnlyCommand(command) {
  if (typeof command!=='string' || !command || command.endsWith(' ')) return false;
  if (powerShellQuery(command)) return true;
  const tokens=command.split(/ +/).filter(Boolean);
  if (!tokens.length || tokens.some(word=>unsafeQueryPath(word))) return false;
  const name=tokens.shift()?.toLowerCase();
  if (name==='git') {
    const sub=tokens.shift();
    if (sub==='branch') return tokens.every(t=>/^(?:--list|--all|-a|-r|-v)$/.test(t));
    if (!['status','diff','log','show','ls-files'].includes(sub)) return false;
  }
  if (name==='xxd') return tokens.length===1 && /^[\w./][\w./-]*$/.test(tokens[0]);
  const flags=legacyOptions.find(([tool])=>tool.test(name))?.[1];
  return !!flags && tokens.every(t=>!t.startsWith('-') || flags.test(t));
}
module.exports = {readOnlyCommand, dangerOf, normalFlash, mayFlash, rawSerial, checkParameters, elevation, fullStop, stopsOnly, powerDevice, commandPaths, outsideCommand, reserved};
