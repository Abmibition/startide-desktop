// PowerShell 的筛选块可以执行任意命令，所以只识别属性和字面量的比较。参数也按 cmdlet 列举，避免把写文件、远程调用或启动程序的开关当成查询。
const {policyPath}=require('./policy-paths.cjs');
const sources={
  'get-pnpdevice':'PresentOnly Status Class InstanceId FriendlyName',
  'get-pnpdeviceproperty':'InstanceId KeyName',
  'get-ciminstance':'ClassName Filter Property', 'get-wmiobject':'Class Filter Property',
  'get-process':'Name Id', 'get-service':'Name DisplayName',
  'get-command':'Name CommandType All', 'get-help':'Name Full Detailed Examples Parameter',
  'get-location':'', 'get-verb':'Verb Group', 'get-alias':'Name Definition',
  'get-module':'Name ListAvailable', 'get-member':'Name MemberType',
  'get-itemproperty':'Path LiteralPath Name', 'get-itempropertyvalue':'Path LiteralPath Name',
  'get-content':'Path LiteralPath Raw Tail TotalCount Encoding Stream', 'get-item':'Path LiteralPath Force',
  'get-childitem':'Path LiteralPath Filter Include Exclude Recurse File Directory Name Depth Force',
  'test-path':'Path LiteralPath PathType', 'resolve-path':'Path LiteralPath Relative',
  'get-acl':'Path LiteralPath', 'get-filehash':'Path LiteralPath Algorithm',
  'select-string':'Path LiteralPath Pattern SimpleMatch CaseSensitive List AllMatches',
  'write-output':'', 'format-hex':'Path LiteralPath',
};
const filters={
  'select-object':'Property ExpandProperty First Last Skip Unique',
  'sort-object':'Property Descending Unique', 'group-object':'Property NoElement',
  'measure-object':'Property Count Sum Average Minimum Maximum Line Word Character',
  'format-list':'Property', 'format-table':'Property AutoSize Wrap HideTableHeaders',
  'format-wide':'Property Column AutoSize', 'out-string':'Width Stream', 'out-host':'',
  'get-member':'Name MemberType',
};
const aliases={gci:'get-childitem',gc:'get-content',gi:'get-item',gp:'get-itemproperty',gcm:'get-command',gps:'get-process',gsv:'get-service',gm:'get-member',gl:'get-location',gal:'get-alias',sls:'select-string',rpa:'resolve-path',select:'select-object',sort:'sort-object',group:'group-object',measure:'measure-object',fl:'format-list',ft:'format-table',fw:'format-wide',where:'where-object'};
const cimClass=/^Win32_(?:PnPEntity|PnPSignedDriver|SerialPort|USBController|USBControllerDevice|USBHub|OperatingSystem|ComputerSystem|Processor|BaseBoard|BIOS|PhysicalMemory|DiskDrive|LogicalDisk|VideoController|Process|Service)$/i;
const property=/^[a-z_][a-z0-9_]*$/i;
const currentProperty=/^\$_\.[a-z_][a-z0-9_]*$/i;
const serialRegistry=/^HKLM:\\HARDWARE\\DEVICEMAP\\SERIALCOMM$/i;
const comparison=/^-(?:[ic]?(?:eq|ne|lt|le|gt|ge|like|notlike|match|notmatch|contains|notcontains|in|notin))$/i;

function unsafeQueryPath(word,windows=process.platform==='win32') {
  if (!word || /[^a-zA-Z0-9_./:\\-]/.test(word)) return true;
  // 只有 Windows 把未加引号的反斜杠当文件分隔符。校验用的拼写不用于执行。
  if (word.includes('\\') && (!windows || word.startsWith('\\') || word.endsWith('\\'))) return true;
  const file=word.replaceAll('\\','/');
  if (file.includes('//') || windows && file.startsWith('/') || file.startsWith('-') && file.includes('/')) return true;
  return policyPath(file)===null || file.split('/').some(part=>part!=='.' && part.endsWith('.'));
}

function where(args) {
  if (args[0]!=='{') return args.length===3 && property.test(args[0]) && comparison.test(args[1]) && /^(?:-?\d+(?:\.\d+)?|[a-z_][\w-]*(?:\.[\w-]+)*)$/i.test(args[2]);
  if (args.at(-1)!=='}') return false;
  // 脚本块右侧只取数字字面量。字符串筛选可使用 Where-Object Status -eq Running 的参数形式。
  let i=1;
  while (i<args.length-1) {
    if (!currentProperty.test(args[i++]) || !comparison.test(args[i++]) || !/^-?\d+(?:\.\d+)?$/.test(args[i++])) return false;
    if (i===args.length-1) return true;
    if (!/^-(?:and|or)$/i.test(args[i++])) return false;
  }
  return false;
}
function stage(tokens,first,windows) {
  let [name,...args]=tokens;
  name=name?.toLowerCase();
  if (Object.hasOwn(aliases,name)) name=aliases[name];
  if (!first && name==='where-object') return where(args);
  if (!first && name==='foreach-object') return args.length===3 && args[0]==='{' && currentProperty.test(args[1]) && args[2]==='}';
  const table=first?sources:filters;
  if (!Object.hasOwn(table,name)) return false;
  const common=args.findIndex(token=>/^-erroraction$/i.test(token));
  if (common>=0) {
    if (!/^(?:silentlycontinue|continue|stop|ignore)$/i.test(args[common+1])) return false;
    args.splice(common,2);
  }
  const allowed=table[name].toLowerCase().split(' ');
  if (name==='get-ciminstance' || name==='get-wmiobject') {
    const i=args.findIndex(t=>/^-(?:class|classname)$/i.test(t));
    if (i>0 || !cimClass.test(args[i<0?0:i+1])) return false;
    if (args.slice(i<0?1:2).some((t,n,a)=>!t.startsWith('-') && !a[n-1]?.startsWith('-') && t!==',' && a[n-1]!==',')) return false;
  }
  return args.every((token,i)=>{
    if (token.startsWith('-')) return token.length>1 && allowed.includes(token.slice(1).toLowerCase());
    if (token===',') return i>0 && i+1<args.length && args[i-1]!==',' && args[i+1]!==',';
    if ((name==='get-itemproperty' || name==='get-itempropertyvalue') && serialRegistry.test(token)) return true;
    return !unsafeQueryPath(token,windows);
  });
}
function powerShellQuery(command,windows=process.platform==='win32') {
  if (typeof command!=='string' || !command || command.endsWith(' ') || /[^a-zA-Z0-9_.,:/\\ |{}$-]/.test(command)) return false;
  return command.split('|').every((part,i)=>{
    const tokens=part.replace(/([{},])/g,' $1 ').trim().split(/ +/);
    return stage(tokens,i===0,windows);
  });
}
module.exports={powerShellQuery,unsafeQueryPath,serialRegistry};
