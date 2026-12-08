const path = require('node:path');

const drive = /^[a-z]:\//i;
const device = /^(?:aux|con|nul|prn|conin\$|conout\$|(?:com|lpt)[1-9¹²³])(?:\.|$)/i;

// 不依赖目标已存在：Win32 也会把新文件名的尾点、空格折叠。设备名、短名和非文件系统路径无法据此定位。
function policyPath(value) {
  if (typeof value!=='string' || value.startsWith('\\') || /[\x00-\x1f<>|"*?~]/.test(value)) return null;
  const file=value.replaceAll('\\','/');
  if (file.startsWith('//') || (drive.test(file)?file.slice(2):file).includes(':')) return null;
  const parts=[];
  for (const part of file.split('/')) {
    const trimmed=part.replace(/ +$/,'');
    const name=trimmed==='.' || trimmed==='..'?trimmed:part.replace(/[. ]+$/,'');
    if (part && (!name || device.test(name))) return null;
    parts.push(name);
  }
  const paths=drive.test(file)?path.win32:path.posix;
  const normalized=paths.normalize(parts.join('/')).replaceAll('\\','/');
  return normalized.length>paths.parse(normalized).root.length?normalized.replace(/\/$/,''):normalized;
}

function outsidePath(root,file,paths=path) {
  const relative=paths.relative(root,paths.resolve(root,file));
  return relative==='..' || relative.startsWith('..'+paths.sep) || paths.isAbsolute(relative);
}
function outsideRoot(root,value) {
  const base=policyPath(root),file=policyPath(value);
  if (!base || !file) return true;
  const windows=drive.test(base),paths=windows?path.win32:path.posix;
  if (!paths.isAbsolute(base) || drive.test(file) && !windows || windows && file.startsWith('/')) return true;
  // POSIX 上仅大小写或尾点不同的兄弟目录都是区外，折叠 Win32 别名后还须比较原生路径。
  return outsidePath(base,file,paths) || !windows && outsidePath(root,value,paths);
}

function gitMetadata(value) {
  const file=policyPath(value);
  return file===null || /(?:^|[\\/])\.git[. ]*(?:[\\/]|$)/i.test(value) || file.split('/').some(part=>part.toLowerCase()==='.git');
}
const statePath=/(?:^|\/)\.startide(?:$|\/(?:project\.json|notes|runs)(?:\/|$))/i;
function reserved(value) {
  const file=policyPath(value);
  return file===null || gitMetadata(value) || statePath.test(file) || statePath.test(value.replaceAll('\\','/'));
}
module.exports={policyPath,outsidePath,outsideRoot,gitMetadata,reserved};
