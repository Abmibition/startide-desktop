// 常用编译/烧录工具装好了却不在 PATH（真机反馈：装了 Keil 仍提示找不到 UV4）。
// Keil 默认在 C:\Keil_v5\UV4，安装程序不改 PATH；CubeProgrammer、J-Link、PlatformIO 也常这样。
// 这里找出这些工具的目录：环境检查照样认得，执行确认过的编译/烧录命令时把它们接在 PATH 后面，
// 项目配置里照旧写 UV4 -b …，换台电脑装在别的盘也能用。只在 Windows 上找，其他系统照常用 PATH。
const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');

const windows = process.platform === 'win32';
const DRIVES = ['C', 'D', 'E', 'F', 'G', 'H'];

const parseReg = (stdout) => [...String(stdout).matchAll(/^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/gim)].map((m) => m[1]);
function regPaths(key) {
  // reg.exe 每台 Windows 都有；Keil 的各产品（MDK、C51）在注册表里记了安装位置
  return new Promise((resolve) => {
    execFile('reg.exe', ['query', key, '/s', '/v', 'Path'], {windowsHide: true, timeout: 5000}, (error, stdout) => {
      resolve(error ? [] : parseReg(stdout));
    });
  });
}
async function isDir(dir) { return !!(await fs.stat(dir).catch(() => null))?.isDirectory(); }
async function children(dir, pattern) {
  const names = await fs.readdir(dir).catch(() => []);
  return names.filter((n) => pattern.test(n)).map((n) => path.join(dir, n));
}

/** 已安装但可能不在 PATH 的工具目录（存在的才返回），按常见程度排序、去重 */
async function toolDirs() {
  if (!windows) return [];
  const env = process.env, programs = [env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean), dirs = [];
  // Keil：注册表里的产品路径（如 D:\Keil_v5\ARM）的上一层下面就是 UV4；再看各盘的默认目录
  for (const key of ['HKLM\\SOFTWARE\\WOW6432Node\\Keil\\Products', 'HKLM\\SOFTWARE\\Keil\\Products', 'HKCU\\Software\\Keil\\Products'])
    for (const p of await regPaths(key)) dirs.push(path.join(path.dirname(p), 'UV4'));
  for (const d of DRIVES) for (const name of ['Keil_v5', 'Keil', 'Keil_v4']) dirs.push(d + ':\\' + name + '\\UV4');
  // STM32CubeProgrammer 单独安装或随 STM32CubeCLT 安装
  for (const p of programs) dirs.push(path.join(p, 'STMicroelectronics', 'STM32Cube', 'STM32CubeProgrammer', 'bin'));
  for (const d of DRIVES) for (const clt of await children(d + ':\\ST', /^STM32CubeCLT/i)) dirs.push(path.join(clt, 'STM32CubeProgrammer', 'bin'));
  // SEGGER J-Link（目录名带版本号）
  for (const p of programs) for (const j of await children(path.join(p, 'SEGGER'), /^JLink/i)) dirs.push(j);
  // PlatformIO 的命令行在用户目录下
  if (env.USERPROFILE) dirs.push(path.join(env.USERPROFILE, '.platformio', 'penv', 'Scripts'));
  const seen = new Set(), out = [];
  for (const dir of dirs) {
    const key = dir.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (await isDir(dir)) out.push(dir);
  }
  return out;
}

/** 在环境变量的 PATH 后面接上这些目录（Windows 的键名可能是 Path） */
async function withToolDirs(env = process.env) {
  const extra = await toolDirs();
  if (!extra.length) return env;
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  return {...env, [key]: [env[key], ...extra].filter(Boolean).join(path.delimiter)};
}

module.exports = {toolDirs, withToolDirs, parseReg};
