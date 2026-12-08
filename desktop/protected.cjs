'use strict';
// StarTide 自己的数据目录（%APPDATA%\StarTide：加密的 API Key、主密钥、对话、B 站等登录 Cookie）对模型工具一律不开放。
// 加密只能防「文件被拷走」，防不了同一 Windows 账户下运行的命令，所以必须在工具层拦住，任何权限档位都不例外。
// 这是抬高门槛而不是绝对隔离：刻意拼接/编码路径的命令仍可能绕过文本检查，所以「自动审查」档位对解密类命令一律交给用户确认。
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

let roots = [], exempt = [], literals = [], exemptLiterals = [];
const norm = value => path.resolve(String(value)).replace(/[\\/]+$/, '').toLowerCase();
const under = (value, base) => value === base || value.startsWith(base + path.sep);

/** data=用户数据目录；allow=其中允许当工作目录用的子目录（电脑自动化脚本目录、Claude 引擎无工作区时的草稿目录） */
function configure({data, allow = []}) {
  roots = [norm(data)];
  exempt = allow.map(norm);
  const forms = value => [value, value.split('\\').join('/'), value.split('/').join('\\')].map(item => item.toLowerCase());
  literals = [...new Set(forms(data))];
  exemptLiterals = [...new Set(allow.flatMap(forms))].sort((a, b) => b.length - a.length);
}
const dataRoot = () => roots[0];

function insideProtected(value) {
  if (typeof value !== 'string' || !value || value.includes('\0')) return false;
  let target;
  try { target = norm(value.replace(/^~(?=$|[\\/])/, os.homedir())); } catch { return false; }
  return roots.some(root => under(target, root)) && !exempt.some(base => under(target, base));
}
/** 目录是否落在受保护目录或其允许子目录里（用来判断命令的工作目录） */
const insideData = value => { try { return roots.some(root => under(norm(value), root)); } catch { return false; } };

/** 解析软链接/目录联接后再判断，防止用联接绕进数据目录 */
async function touchesProtected(value, base) {
  if (typeof value !== 'string' || !value) return false;
  const expanded = value.replace(/^~(?=$|[\\/])/, os.homedir());
  const target = path.isAbsolute(expanded) ? expanded : base ? path.resolve(base, expanded) : null;
  if (!target) return false;
  if (insideProtected(target)) return true;
  let ancestor = target, tail = [];
  for (let i = 0; i < 64; i++) {
    try { const real = await fs.realpath(ancestor); return insideProtected(path.join(real, ...tail)); }
    catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return false;
      const parent = path.dirname(ancestor);
      if (parent === ancestor) return false;
      tail.unshift(path.basename(ancestor)); ancestor = parent;
    }
  }
  return false;
}

// 命令文本里指向数据目录的写法：完整路径、%APPDATA%\StarTide、$env:APPDATA、Roaming\StarTide、GetFolderPath('ApplicationData')…
// LOCALAPPDATA\Programs\StarTide 是安装目录（程序本身，不含个人数据），不拦。
const DATA_HINT = /roaming|(?<!local)app_?data(?![\\/]+local\b)|(?<!local)applicationdata/i;
const SECRET_FILE = /master\.key|\.vault\b|local state|safestorage/i;
// 允许的子目录（电脑自动化脚本目录、引擎草稿目录）用环境变量写法时的尾巴
const EXEMPT_TAIL = /^startide[\\/]+(?:automation|claude-code[\\/]+workspace)(?=$|[\\/\s'"`;|&)])(?![\\/]+\.\.)/;
function protectedCommand(text) {
  let value = String(text || '').toLowerCase();
  if (!value) return false;
  if (/master\.key/.test(value)) return true;
  // 先把允许的子目录整段换成占位符；紧跟 .. 往上走的仍算碰到数据目录
  for (const literal of exemptLiterals) value = value.split(literal).join('\u0001');
  if (/\u0001[\\/]+\.\./.test(value)) return true;
  if (literals.some(literal => literal && value.includes(literal))) return true;
  for (let index = value.indexOf('startide'); index >= 0; index = value.indexOf('startide', index + 1)) {
    const before = value.slice(Math.max(0, index - 200), index), after = value.slice(index, index + 120);
    if (EXEMPT_TAIL.test(after)) continue;
    if (DATA_HINT.test(before) || SECRET_FILE.test(after)) return true;
  }
  return false;
}
/** 工作目录本身在数据目录里（自动化脚本目录等）时，不允许用 .. 往上走到数据目录 */
const climbsOut = text => /(?:^|[\s'"`(=,;|&])\.\.(?:[\\/]|$|[\s'"`);|&])/.test(String(text || ''));

// 解密/读取凭据类操作：自动审查档位不交给 AI 审查，一律弹窗由用户决定
const DECRYPT = /protecteddata|\bunprotect\w*|cryptunprotectdata|\bdpapi\b|safestorage|os_crypt|encrypted_key|decryptstring|convertfrom-securestring|get-storedcredential|\bcredread|credential\s*manager|vaultcmd|cmdkey\s*\/list|mimikatz|\blsass\b|aesgcm|aes-256-gcm|createdecipheriv/i;
const decryptCommand = text => DECRYPT.test(String(text || ''));

// 正文类参数（写入的文件内容、搜索词、说明文字）只是数据，提到这个路径不等于访问它，不检查
const TEXT_KEYS = new Set(['content', 'contents', 'text', 'body', 'message', 'query', 'prompt', 'description', 'purpose', 'title', 'old_string', 'new_string', 'oldText', 'newText', 'edits']);
/** 收集参数里会被当成路径或命令的字符串（含嵌套），用于检查任意工具 */
function strings(value, out = [], depth = 0) {
  if (out.length > 200 || depth > 6) return out;
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, out, depth + 1);
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) if (!TEXT_KEYS.has(key)) strings(item, out, depth + 1);
  return out;
}
/** 同步初查：文本命中直接拦；返回还需解析联接的路径（没有就不必等异步，审批弹窗时序不变） */
function quickCheck(args, base) {
  if (!roots.length) return {hit: false, paths: []};
  const paths = [];
  for (const value of strings(args)) {
    if (protectedCommand(value)) return {hit: true, paths: []};
    const text = value.trim();
    if (text.length >= 1000 || /^[a-z][a-z0-9+.-]*:\/\//i.test(text) || !/[\\/~]|^[a-z]:/i.test(text)) continue;
    const expanded = text.replace(/^~(?=$|[\\/])/, os.homedir());
    if (path.isAbsolute(expanded) ? insideProtected(expanded) : base && insideProtected(path.resolve(base, expanded))) return {hit: true, paths: []};
    paths.push(text);
  }
  return {hit: false, paths};
}
async function pathsTouchProtected(paths, base) {
  for (const value of paths) if (await touchesProtected(value, base)) return true;
  return false;
}
/** 任意工具调用是否碰到数据目录：参数里的路径（解析联接）或命令文本 */
async function callTouchesProtected(args, base) {
  const quick = quickCheck(args, base);
  return quick.hit || (quick.paths.length > 0 && await pathsTouchProtected(quick.paths, base));
}
const callDecrypts = args => strings(args).some(decryptCommand);

const MESSAGE = 'StarTide 的数据目录（含加密的 API Key、主密钥、对话记录和登录信息）受保护：任何权限档位下都不能读取、修改或解密其中的文件。如需查看当前外观设置，请改用 startide_appearance 工具；其他情况请直接向用户说明需要什么信息。';

module.exports = {configure, dataRoot, insideProtected, insideData, touchesProtected, protectedCommand, climbsOut, decryptCommand, quickCheck, pathsTouchProtected, callTouchesProtected, callDecrypts, MESSAGE};
