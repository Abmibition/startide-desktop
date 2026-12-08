const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {unpackedPath} = require('../powershell.cjs');
const {until} = require('./control.cjs');

const windows = process.platform === 'win32';
const psExe = () => path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
function psArgs(script) {
  // 现有 encodedScript 只接受 desktop 根目录的 ps1。硬件脚本随本模块打入 asar，也只把受信任的脚本文本编码给系统。
  return ['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-EncodedCommand',Buffer.from(script, 'utf16le').toString('base64')];
}

function startPowerShell(script, env=process.env, launch=spawn) {
  // 打包后的虚拟目录不能作为外部进程的工作目录，常驻设备进程也不应继承用户工程目录。
  return launch(psExe(),psArgs(script),{cwd:path.dirname(unpackedPath(process.execPath)),env,windowsHide:true,stdio:'pipe'});
}

function stopTree(child) {
  if (!child.pid) return;
  if (windows) {
    if (child.exitCode!==null || child.signalCode) return;
    const killer = spawn(path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID',String(child.pid),'/T','/F'], {windowsHide:true,stdio:'ignore'});
    killer.on('error', () => child.kill());
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill(); }
  }
}

async function run(file, args, {cwd, env, input, signal, log, seconds = null, onProgress, maxOutput = 65536, separateStdout=false} = {}) {
  signal?.throwIfAborted();
  const sink = log && await fs.open(log, 'wx', 0o600);
  const timer = new AbortController();
  let child, timedOut = false, tail = '', stdout = '', diagnostics = '', lastProgress = 0, logError;
  const abort = () => { if (child) stopTree(child); };
  try {
    child = spawn(file, args, {cwd:cwd && unpackedPath(cwd),env,windowsHide:true,detached:!windows,stdio:['pipe','pipe','pipe']});
    const closed = new Promise((resolve,reject) => { child.once('error',reject); child.once('close',resolve); });
    signal?.addEventListener('abort',abort,{once:true});
    if (signal?.aborted) abort();
    if (seconds !== null) void until(Date.now() + seconds * 1000, timer.signal).then(() => { timedOut = true; abort(); }, () => {});
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    const collect = async stream => {
      let remainder = '';
      stream.setEncoding('utf8');
      for await (const chunk of stream) {
        if (sink) {
          try { await sink.write(chunk); } catch (error) { logError = error; abort(); break; }
          const lines = (remainder + chunk).split(/\r?\n/);
          remainder = lines.pop().slice(-4000);
          for (const line of lines) if (/\b(?:error|warning|fatal)\b|错误|警告/i.test(line)) diagnostics = (diagnostics + line + '\n').slice(-6000);
        }
        tail = (tail + chunk).slice(-maxOutput);
        if (separateStdout && stream===child.stdout) stdout=(stdout+chunk).slice(-maxOutput);
        if (onProgress && Date.now() - lastProgress > 200) { lastProgress = Date.now(); onProgress(tail.slice(-2000)); }
      }
    };
    const [code] = await Promise.all([closed,collect(child.stdout),collect(child.stderr)]);
    signal?.throwIfAborted();
    if (logError) throw logError;
    if (timedOut) throw new Error('子进程已达到运行时限。');
    return {ok:code === 0, code, output:tail, ...(separateStdout?{stdout}:{}), summary:[diagnostics.trim(),tail.trim().split(/\r?\n/).slice(-8).join('\n')].filter(Boolean).join('\n').slice(-8000)};
  } finally {
    timer.abort();
    signal?.removeEventListener('abort',abort);
    if (sink) await sink.close();
  }
}
// Windows 上把 Keil、CubeProgrammer 等常见工具目录接在 PATH 后面（见 toolpaths.cjs）
async function runCommand(command, options = {}) {
  if (windows) options = {...options, env: await require('./toolpaths.cjs').withToolDirs(options.env || process.env)};
  return windows ? run(psExe(),psArgs("$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8\n" + command + '\nif ($null -ne $LASTEXITCODE) {exit $LASTEXITCODE}'),options) : run('/bin/sh',['-c',command],options);
}
module.exports = {windows, psExe, psArgs, startPowerShell, run, runCommand};
