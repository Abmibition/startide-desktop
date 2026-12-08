// Python 运行线程：Pyodide 随安装包一起打包，不联网。每次运行用全新的命名空间。
import {loadPyodide} from './pyodide/pyodide.mjs';
let py = null;
const post = (type, text) => self.postMessage({type, text});
self.onmessage = async (e) => {
  const code = String(e.data?.code || '');
  try {
    if (!py) {
      post('status', '正在启动 Python…');
      py = await loadPyodide({indexURL: new URL('./pyodide/', self.location.href).href, stdout: s => post('out', s), stderr: s => post('err', s)});
    }
    py.setStdout({batched: s => post('out', s)});
    py.setStderr({batched: s => post('err', s)});
    py.setStdin({stdin: () => { post('err', 'input() 在这里不能用，已当作空输入'); return null; }});
    await py.loadPackagesFromImports(code, {messageCallback: () => {}, errorCallback: m => post('err', m)});
    const ns = py.globals.get('dict')();
    try {
      const r = await py.runPythonAsync(code, {globals: ns});
      if (r !== undefined && r !== null && typeof r !== 'function') post('out', String(r));
    } finally { ns.destroy(); }
    self.postMessage({type: 'done'});
  } catch (err) {
    const msg = String(err?.message || err);
    post('err', msg.includes('Traceback') ? msg.slice(msg.indexOf('Traceback')) : msg);
    self.postMessage({type: 'done', error: true});
  }
};
