const {
  app,
  BrowserWindow,
  ipcMain,
  protocol,
  net,
  safeStorage,
  dialog,
  shell,
  Notification,
  session,
  Menu,
  Tray,
  desktopCapturer,
  screen,
  globalShortcut,
  powerSaveBlocker,
} = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const crypto = require("node:crypto");
const { Worker } = require("node:worker_threads");
const { spawn } = require("node:child_process");
const { Vault, atomicWrite } = require("./vault.cjs");
const { Providers } = require("./providers.cjs");
const { Ai } = require("./ai.cjs");
const { KeepAwake } = require("./keep-awake.cjs");
const {ClaudeRuntime,nativeClaude}=require('./claude-runtime.cjs');
const {ClaudeEngine}=require('./claude-engine.cjs');
const { McpManager } = require("./mcp.cjs");
const { Extensions } = require("./extensions.cjs");
const { Appearance } = require("./appearance.cjs");
const { Search } = require("./search.cjs");
const { WebTools, privateAddress, fakeAddress } = require("./web.cjs");
const { encodedScript, unpackedPath } = require("./powershell.cjs");
const { Workspaces } = require("./workspace.cjs");
const updateInstaller = require('./install-update.cjs');
const { DesktopUpdates } = require("./updates.cjs");
const { Computer } = require('./computer.cjs');
const { imageData, checkedFetch, limitedBody } = require("./network.cjs");
const root = path.join(__dirname, "..");
const assets = app.isPackaged
  ? path.join(process.resourcesPath, "desktop-assets")
  : path.join(root, "desktop-assets");
const testMode = !app.isPackaged && process.env.STARTIDE_TEST === "1";
// 正式安装版拒绝远程调试 / 注入类启动参数（这些参数可在运行时向界面或主进程注入代码，Electron 没有对应的保险丝开关）
if (app.isPackaged && ["remote-debugging-port", "remote-debugging-pipe", "remote-debugging-address", "inspect", "inspect-brk", "inspect-port", "js-flags"].some((name) => app.commandLine.hasSwitch(name))) {
  console.error("StarTide 不支持以调试参数启动。");
  app.exit(1);
}
if (process.env.STARTIDE_TEST === "1" && process.env.STARTIDE_TEST_PROFILE)
  app.setPath("userData", path.resolve(process.env.STARTIDE_TEST_PROFILE));
app.setName("StarTide");
const appIdentity = process.env.STARTIDE_TEST === "1" ? "com.startide.desktop.validation" : app.isPackaged ? "com.startide.desktop" : "com.startide.desktop.development";
app.setAppUserModelId(appIdentity);
app.setToastActivatorCLSID("{87544F90-616A-40B4-BC37-D86244A98B46}");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "startide",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      codeCache: true,
    },
  },
]);
let window,
  vault,
  ai,
  providers,
  mcp,
  search,
  workspaces,
  ttsChild,
  ttsId;
// 新安装默认窗口模式：一进来就全屏会让用户找不到窗口按钮。用户按 F11 或在设置里打开后才记住全屏。
let windowPreference={fullscreen:false};
let desktopUpdates, computer, claudeRuntime, claudeEngine, appearance, pendingInstaller="", tray, explicitExit=false, closeUiReady=false;
const selectedFiles = new Map();
const imageJobs = new Map();
// 有对话或画图任务在跑时不让系统自动睡眠（睡眠会断网，长任务随之失败）
const keepAwake = new KeepAwake(powerSaveBlocker);
const refreshAwake = () => keepAwake.update(!!ai?.active.size || imageJobs.size > 0);
let exportFile = "";
let allowClose = false,
  closeRequested = false,
  closeTimer;
const filename = (name) =>
  String(name || "StarTide")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 100) || "StarTide";
const protectedData = require("./protected.cjs");
let extensionHub; // 新功能工具组插槽（见 extensions.cjs），在应用就绪后创建
const emit = (event, value) => {
  if (window && !window.isDestroyed())
    window.webContents.send("startide:" + event, value);
  // 同样的事件也交给各工具组（例如手机互通把任务进度、批准请求转给手机）
  extensionHub?.onEvent(event, value);
};
const fetcher = (url, init) => net.fetch(url, init);
const {hopFetcher}=require("./web-fetch.cjs");
const {Bilibili}=require("./bilibili.cjs");
const bilibili=new Bilibili({session,BrowserWindow,parent:()=>window&&!window.isDestroyed()?window:undefined});
// 侧边预览「用默认程序打开」只放行文档、图片和纯文本，不直接启动可执行内容
const OPENABLE = /\.(html?|svg|png|jpe?g|webp|gif|bmp|pdf|docx?|xlsx?|pptx?|txt|md|markdown|csv|json|log|xml|ya?ml|ini|toml|c|h|cpp|hpp|cs|java|kt|go|rs|css|scss|sql|tex)$/i;
const tempDirectory = () => path.join(app.getPath("userData"), "exports");
async function createTemp(name, data) {
  const file = path.join(
    tempDirectory(),
    crypto.randomUUID() + "-" + filename(name),
  );
  await atomicWrite(file, data);
  return file;
}
async function chooseFolder(input = {}) {
  const result = await dialog.showOpenDialog(window, {
    title: input.title || "选择文件夹",
    properties: ["openDirectory", "createDirectory"],
  });
  return result.canceled ? null : result.filePaths[0];
}
async function saveFile(source, name) {
  const result = await dialog.showSaveDialog(window, {
    defaultPath: path.join(app.getPath("downloads"), filename(name)),
  });
  if (result.canceled) return { saved: false };
  await fs.copyFile(source, result.filePath);
  return { saved: true, uri: result.filePath };
}
function openExternal({ url }) {
  const parsed = new URL(url);
  if (
    !["https:", "http:", "mailto:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password
  )
    throw new Error("此链接类型无法打开。");
  return shell.openExternal(parsed.href);
}
async function shareFile({ uri }) {
  const file = path.resolve(uri);
  if (!file.startsWith(tempDirectory() + path.sep))
    throw new Error("分享文件无效。");
  await fs.access(file);
  const shared = await createTemp(path.basename(file), await fs.readFile(file));
  // Windows 文件剪贴板可粘贴到微信、QQ、邮件和资源管理器。
  const script =
    '$ErrorActionPreference="Stop";Add-Type -AssemblyName System.Windows.Forms;$files=New-Object System.Collections.Specialized.StringCollection;[void]$files.Add($env:STARTIDE_SHARE_FILE);[System.Windows.Forms.Clipboard]::SetFileDropList($files)';
  await new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-STA",
        "-WindowStyle",
        "Hidden",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      {
        windowsHide: true,
        env: { ...process.env, STARTIDE_SHARE_FILE: shared },
        stdio: "ignore",
      },
    );
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error("文件复制失败，请使用保存到文件。")),
    );
  });
  return { copied: true };
}
// 桌面版不提供语音输入：1.0.14 起安装包不再附带语音识别模型
const noSpeech = async () => { throw new Error("桌面版不提供语音输入。"); };
async function speak({ id, text }) {
  await stopSpeaking();
  if (typeof text !== "string" || !text.trim()) return;
  ttsChild = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-WindowStyle",
      "Hidden",
      "-EncodedCommand",
      encodedScript("speak.ps1"),
    ],
    { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] },
  );
  const child = ttsChild;
  ttsId = id;
  emit("tts", { id, state: "start" });
  child.stdin.on("error", () => {});
  child.stdin.end(text.slice(0, 100000), "utf8");
  child.once("error", () => {
    if (ttsChild === child) {
      ttsChild = undefined;
      emit("tts", { id, state: "error" });
    }
  });
  child.once("exit", (code) => {
    if (ttsChild === child) {
      ttsChild = undefined;
      emit("tts", { id, state: code === 0 ? "done" : "error" });
    }
  });
}
async function stopSpeaking() {
  if (ttsChild) {
    const child = ttsChild;
    ttsChild = undefined;
    child.kill();
    emit("tts", { id: ttsId, state: "stopped" });
  }
}
async function folderSize(directory) {
  let size = 0;
  for (const entry of await fs
    .readdir(directory, { withFileTypes: true })
    .catch(() => [])) {
    const file = path.join(directory, entry.name);
    size += entry.isDirectory()
      ? await folderSize(file)
      : (await fs.stat(file)).size;
  }
  return size;
}
function notificationShortcut() {
  const directory =
    process.env.STARTIDE_TEST === "1" && process.env.STARTIDE_TEST_PROFILE
      ? path.join(app.getPath("userData"), "notification-test")
      : path.join(
          app.getPath("appData"),
          "Microsoft",
          "Windows",
          "Start Menu",
          "Programs",
        );
  return path.join(directory, "StarTide.lnk");
}
async function requestNotifications() {
  if (!Notification.isSupported()) return { enabled: false };
  const shortcut = notificationShortcut();
  await fs.mkdir(path.dirname(shortcut), { recursive: true });
  const success = shell.writeShortcutLink(shortcut, {
    target: process.execPath,
    cwd: path.dirname(process.execPath),
    description: "StarTide AI 客户端",
    appUserModelId: appIdentity,
    toastActivatorClsid: app.toastActivatorCLSID,
    icon: process.execPath,
    iconIndex: 0,
  });
  if (!success) throw new Error("无法创建 Windows 通知所需的开始菜单入口。");
  return { enabled: true };
}
async function checkUpdate(){return desktopUpdates.check();}
async function downloadUpdate(input){const info=desktopUpdates.info||desktopUpdates.state.info;if(input.url!==info?.url||input.sha256?.toLowerCase()!==info.sha256)throw new Error('请先检查更新。');return desktopUpdates.download();}
function showWindow(){if(!window)return;window.show();if(window.isMinimized())window.restore();window.focus();}
function ensureTray(){if(tray)return;tray=new Tray(path.join(root,'desktop/icon.ico'));tray.setToolTip('StarTide');tray.setContextMenu(Menu.buildFromTemplate([{label:'打开 StarTide',click:showWindow},{type:'separator'},{label:'完全退出',click:()=>{explicitExit=true;window?.close();}}]));tray.on('double-click',showWindow);}
function beginClosing(){explicitExit=false;emit('closing',{});closeTimer=setTimeout(()=>void closeApplication({error:'界面尚未完成保存，可返回应用后重试。'}),15000);}
async function setComputerEnabled(enabled){if(!enabled)for(const controller of ai.active.values())if(controller.computerControl)controller.abort();const result=await computer.setEnabled(enabled);emit('computerState',result);return result;}
async function requestWindowClose(){
 if(closeRequested)return;closeRequested=true;
 const automated=process.env.STARTIDE_TEST==='1'&&process.env.STARTIDE_TEST_CLOSE_PROMPT!=='1';
 if(!explicitExit&&!pendingInstaller&&!automated){
  const preference=await vault.read('desktop-behavior',{close:'ask'});
  if(preference.close==='background'){window.hide();closeRequested=false;return;}
  if(preference.close!=='quit'){
   const tasks=(ai?.active.size||0)+imageJobs.size;
   if(closeUiReady){emit('closePrompt',{tasks});return;}
   const result=await dialog.showMessageBox(window,{type:'question',title:'关闭 StarTide',message:'点击关闭按钮以后',detail:tasks?'最小化到托盘会继续任务；退出应用会中断任务并先保存会话。':'可从系统托盘重新打开窗口。',buttons:['最小化到系统托盘','退出应用','取消'],checkboxLabel:'记住选择，不再询问',defaultId:0,cancelId:2,noLink:true});
   if(result.response===2){closeRequested=false;return;}
   if(result.checkboxChecked)await vault.write('desktop-behavior',{close:result.response===0?'background':'quit'});
   if(result.response===0){window.hide();closeRequested=false;return;}
  }
 }
 beginClosing();
}
async function closeApplication({ error } = {}) {
  clearTimeout(closeTimer);
  if (error) {
    const result = await dialog.showMessageBox(window, {
      type: "error",
      title: "会话保存失败",
      message: "最新会话尚未保存。",
      detail: String(error).slice(0, 500),
      buttons: ["返回应用", "退出"],
      defaultId: 0,
      cancelId: 0,
    });
    if (result.response === 0) {
      closeRequested = false;
      if(pendingInstaller){pendingInstaller='';desktopUpdates.publish({phase:'ready',error:''});}
      emit('closeCanceled',{});
      return;
    }
  }
  for (const controller of ai?.active.values() || []) controller.abort();
  for (const title of ai?.titles || []) title.controller.abort();
  for (const controller of imageJobs.values()) controller.abort();
  desktopUpdates?.cancel();
  await stopSpeaking();
  await Promise.allSettled([
    vault?.pending,
    extensionHub?.close(),
    mcp?.close(),
    workspaces?.close(),
    computer?.close(),
    claudeEngine?.close(),
    claudeRuntime?.close(),
  ]);
  if(pendingInstaller){
    const file=pendingInstaller;pendingInstaller='';
    try{await updateInstaller.launch(file,{executable:app.getPath('exe'),pid:process.pid});}
    catch(error){closeRequested=false;emit('closeCanceled',{});desktopUpdates.publish({phase:'ready',error:'无法启动更新：'+error.message});return;}
  }
  tray?.destroy();
  allowClose = true;
  app.quit();
}
async function chooseFiles({kind}) {
  const filters = kind === 'history' ? [{name:'会话备份（StarTide / ChatGPT / Claude 导出）',extensions:['zip','md','markdown','txt','json']}] : kind === 'image' ? [{name:'图片',extensions:['png','jpg','jpeg','webp','gif','bmp']}] : kind === 'preview' ? [{name:'所有文件',extensions:['*']}] : [{name:'文档与代码',extensions:['pdf','docx','txt','md','markdown','csv','tsv','json','log','py','js','mjs','cjs','jsx','ts','tsx','html','htm','css','scss','xml','yaml','yml','toml','ini','cfg','conf','c','h','cpp','hpp','cs','java','kt','go','rs','rb','php','sh','ps1','bat','cmd','sql','vue','lua','tex','svg','srt']},{name:'所有文件',extensions:['*']}];
  const result = await dialog.showOpenDialog(window,{title:kind==='history'?'导入历史会话':kind==='image'?'选择图片':kind==='preview'?'选择要预览的文件':'选择文件',properties:['openFile','multiSelections'],filters});
  if(result.canceled)return {files:[]};
  const files=[];
  for(const file of result.filePaths.slice(0,30)) {
    const info=await fs.stat(file),limit=kind==='history'?512*1024*1024:kind==='preview'?20*1024*1024:15*1024*1024;
    if(info.size>limit)throw new Error('文件超过 '+Math.round(limit/1048576)+' MB 限制。');
    const extension=path.extname(file).toLowerCase();const types={'.svg':'image/svg+xml','.bmp':'image/bmp','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.pdf':'application/pdf','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','.zip':'application/zip'};
    const token=crypto.randomUUID();selectedFiles.set(token,{file,size:info.size,expires:Date.now()+10*60000});files.push({token,name:path.basename(file),size:info.size,type:types[extension]||'text/plain'});
  }
  return {files};
}
const handlers = {
  'appearance.state':()=>appearance.state(),
  'appearance.update':input=>appearance.update(input),
  'appearance.reset':()=>appearance.reset(),
  'appearance.remove':({id})=>appearance.remove(id),
  'appearance.install':async input=>{
    const source=String(input.source||'').trim();
    if(path.isAbsolute(source)){const info=await fs.stat(source);return info.isDirectory()?appearance.importDirectory(source):appearance.importZip(source);}
    return mcp.install({...input,kind:'appearance'});
  },
  'appearance.choosePackage':async()=>{
    const result=await dialog.showOpenDialog(window,{title:'安装 StarTide 外观包',properties:['openFile'],filters:[{name:'StarTide 外观包',extensions:['sttheme','zip']}]});
    return result.canceled?{canceled:true}:appearance.importZip(result.filePaths[0]);
  },
  'appearance.chooseFolder':async()=>{
    const result=await dialog.showOpenDialog(window,{title:'选择包含 startide-plugin.json 的外观插件目录',properties:['openDirectory']});
    return result.canceled?{canceled:true}:appearance.importDirectory(result.filePaths[0]);
  },
  'appearance.chooseMedia':async({kind})=>{
    const result=await dialog.showOpenDialog(window,{title:kind==='intro'?'选择开场图片、视频或 HTML':'选择聊天背景图片或视频',properties:['openFile'],filters:[{name:'图片、视频与 HTML（最大 256 MB）',extensions:['png','jpg','jpeg','webp','gif','avif','mp4','webm','html','htm']}]});
    return result.canceled?{canceled:true}:appearance.importMedia(result.filePaths[0],kind);
  },
  'desktop.registerClosePrompt':async()=>{closeUiReady=true;},
  'desktop.titlebar':async(input={})=>{if(window&&!window.isDestroyed())window.setTitleBarOverlay({color:'#00000000',symbolColor:input.light===true?'#eef2f8':'#1f2329'});return {};},
  'desktop.fullscreen':async(input={})=>{if(typeof input.fullscreen==='boolean'&&window&&!window.isDestroyed())window.setFullScreen(input.fullscreen);return {fullscreen:!!(window&&!window.isDestroyed()&&window.isFullScreen()),startFullscreen:!!windowPreference.fullscreen};},
  'desktop.behavior':async(input={})=>{if(['ask','background','quit'].includes(input.close))await vault.write('desktop-behavior',{close:input.close});return vault.read('desktop-behavior',{close:'ask'});},
  'desktop.closeResponse':async({action,remember})=>{if(!closeRequested)return;if(!['background','quit','cancel'].includes(action))throw new Error('关闭选项无效。');if(action==='cancel'){closeRequested=false;return;}if(remember)await vault.write('desktop-behavior',{close:action});if(action==='background'){window.hide();closeRequested=false;return;}beginClosing();},
  'computer.status':async()=>({enabled:computer.enabled}),
  'computer.enable':async({enabled})=>setComputerEnabled(enabled),
  'desktop.chooseFiles': chooseFiles,
  'desktop.readSelectedFile': async ({token,offset}) => {
    const grant=selectedFiles.get(token);if(!grant||grant.expires<Date.now())throw new Error('文件选择已过期，请重新选择。');
    if(!Number.isSafeInteger(offset)||offset<0||offset>grant.size)throw new Error('文件读取位置无效。');
    const buffer=Buffer.alloc(Math.min(3*1024*1024,grant.size-offset));const handle=await fs.open(grant.file,'r');
    try {const {bytesRead}=await handle.read(buffer,0,buffer.length,offset);return {data:new Uint8Array(buffer.subarray(0,bytesRead))};} finally {await handle.close();}
  },
  'desktop.releaseSelectedFile': async ({token}) => {selectedFiles.delete(token);},
  'desktop.readAsset': async ({name}) => {if(!['licenses.json','legal/privacy.md','legal/agreement.md'].includes(name))throw new Error('资源不存在。');return {text:await fs.readFile(path.join(root,'dist',name),'utf8')};},
  'bilibili.status': () => bilibili.status(),
  'bilibili.login': () => bilibili.login(),
  'bilibili.logout': () => bilibili.logout(),
  'workspace.list': () => workspaces.list(),
  'workspace.preview': input => workspaces.preview(input),
  'workspace.reveal': async input => {const {file}=await workspaces.locate(input);shell.showItemInFolder(file);},
  'workspace.open': async input => {const {file}=await workspaces.locate(input);if(!OPENABLE.test(file)){shell.showItemInFolder(file);return {opened:false};}const error=await shell.openPath(file);if(error)throw new Error(error);return {opened:true};},
  'desktop.openTempFile': async ({name,data}) => {const safe=filename(String(name||'预览文件'));if(!OPENABLE.test(safe))throw new Error('此类文件不能直接打开，请先保存。');if(!(data instanceof Uint8Array)||data.length>64*1024*1024)throw new Error('文件数据无效。');const file=await createTemp(safe,Buffer.from(data));const error=await shell.openPath(file);if(error)throw new Error(error);return {opened:true};},
  'workspace.rename': input => workspaces.rename(input),
  'workspace.remove': input => {if([...ai.active.values()].some(controller=>controller.workspaceId===input.id))throw new Error('该工作区的任务正在运行，请等待完成或停止任务后再删除工作区。');return workspaces.remove(input);},
  'workspace.addPath': async input => {const folder=String(input?.path||'');if(!folder||!path.isAbsolute(folder))throw new Error('无法识别拖入的文件夹路径。');return workspaces.add(folder);},
  'workspace.choose': async () => {const folder=await chooseFolder({title:'选择工作区文件夹'});return folder?workspaces.add(folder):{workspace:null};},

  "desktop.readyToClose": closeApplication,
  restore: async () => ({ user: { id: 0, username: "本机" } }),
  listProviders: () => providers.list(),
  saveProvider: (input) => providers.save(input),
  deleteProvider: (input) => providers.remove(input),
  probeModels: (input) => providers.probe(input),
  'providers.responsesSupport': (input) => providers.responsesSupport(input),
  'providers.cloneAsResponses': (input) => providers.cloneAsResponses(input),
  startChat: (input) => ai.start(input),
  'claudeCode.status':()=>claudeRuntime.status(),
  'claudeCode.check':()=>claudeRuntime.check(),
  'claudeCode.prewarm':input=>ai.prewarm(input),
  'claudeCode.install':()=>claudeRuntime.install(),
  steer: (input) => ai.steer(input),
  complete: (input) => ai.complete(input),
  summarize: (input) => ai.summarize(input),
  pause: (input) => ai.pause(input),
  resume: (input) => ai.resume(input),
  cancel: (input) => {
    ai.cancel(input);
    imageJobs.get(input.id)?.abort();
  },
  loadHistory: async () => ({ history: await vault.history() }),
  saveChats: async (input) => {
    const result = await vault.saveChats(input);
    // 对话删掉后，扩展按对话存的帮手问答、文档缓存也一起清掉
    await extensionHub?.chatsRemoved(input.removed);
    return result;
  },
  saveHistory: async ({ history }) => {
    const old = await vault.history();
    const removed = old.chats
      .filter((chat) => !history.chats.some((item) => item.id === chat.id))
      .map((chat) => chat.id);
    const result = await vault.saveChats({
      chats: history.chats,
      removed,
      order: history.chats.map((chat) => chat.id),
    });
    await extensionHub?.chatsRemoved(removed);
    return result;
  },
  getSearch: () => search.get(),
  saveSearch: (input) => search.save(input),
  deleteSearch: () => vault.transaction(() => vault.write("search", null)),
  webSearch: (input) => search.run({ query: input?.query, via: { provider: String(input?.provider || ""), model: String(input?.model || "") } }),
  generateImage: async (input) => {
    const controller = new AbortController();
    imageJobs.set(input.id, controller);
    refreshAwake();
    try {
      return await providers.image(
        input,
        AbortSignal.any([controller.signal, AbortSignal.timeout(360000)]),
      );
    } finally {
      imageJobs.delete(input.id);
      refreshAwake();
    }
  },
  saveImage: async ({ image, mode }) => {
    const { bytes, mime } = imageData(image, 30 * 1024 * 1024);
    const name =
      "StarTide-" +
      Date.now() +
      "." +
      (mime === "image/jpeg" ? "jpg" : mime.split("/")[1]);
    const uri = await createTemp(name, bytes);
    if (mode === "share") return { uri };
    const result = await saveFile(uri, name);
    if (!result.saved) throw new Error("已取消保存");
    return result;
  },
  exportText: async ({ name, text, extension }) => {
    if (typeof text !== "string") throw new Error("导出内容无效。");
    const safeExtension = /^\.[a-z\d]{1,12}$/i.test(extension || "")
      ? extension
      : ".md";
    return { uri: await createTemp(filename(name) + safeExtension, text) };
  },
  writeExport: async ({ name, base64, append }) => {
    if (typeof base64 !== "string" || base64.length > 5 * 1024 * 1024)
      throw new Error("导出分块过大。");
    if (!append) {
      if (exportFile) await fs.rm(exportFile, { force: true });
      exportFile = await createTemp(name, Buffer.from(base64, "base64"));
    } else {
      if (!exportFile) throw new Error("导出尚未开始。");
      await fs.appendFile(exportFile, Buffer.from(base64, "base64"));
    }
    return { uri: exportFile, size: (await fs.stat(exportFile)).size };
  },
  saveExport: async ({ name }) => {
    if (!exportFile) throw new Error("请先导出。");
    return saveFile(exportFile, name);
  },
  deleteExport: async () => {
    if (exportFile) await fs.rm(exportFile, { force: true });
    exportFile = "";
  },
  "desktop.saveFile": ({ uri, name }) => {
    if (!path.resolve(uri).startsWith(tempDirectory() + path.sep))
      throw new Error("导出文件无效。");
    return saveFile(uri, name);
  },
  "desktop.shareFile": shareFile,
  "desktop.openExternal": openExternal,
  "desktop.chooseFolder": async input => ({ path: await chooseFolder(input) }),
  notifyStatus: async () => ({
    enabled:
      Notification.isSupported() &&
      (await fs.access(notificationShortcut()).then(
        () => true,
        () => false,
      )),
  }),
  requestNotify: requestNotifications,
  openNotifySettings: () => shell.openExternal("ms-settings:notifications"),
  "desktop.notify": ({ title, body }) => {
    if (!window.isFocused() && Notification.isSupported())
      new Notification({
        title: String(title || "StarTide").slice(0, 120),
        body: String(body || "").slice(0, 200),
        icon: path.join(root, "desktop/icon.png"),
      }).show();
  },
  prepareSpeech: noSpeech,
  "desktop.decodeSpeech": noSpeech,
  speak,
  stopSpeaking,
  getCacheSize: async () => ({
    web: await session.defaultSession.getCacheSize(),
    temp:
      (await folderSize(tempDirectory())) +
      (await folderSize(
        path.join(app.getPath("userData"), "plugins/npm-cache"),
      )),
  }),
  clearCache: async ({ web, temp }) => {
    let freed = 0;
    if (web) {
      freed += await session.defaultSession.getCacheSize();
      await session.defaultSession.clearCache();
    }
    if (temp) {
      if (exportFile) throw new Error("请先关闭正在导出的备份。");
      freed += await folderSize(tempDirectory());
      await fs.rm(tempDirectory(), { recursive: true, force: true });
      const cache = path.join(app.getPath("userData"), "plugins/npm-cache");
      freed += await folderSize(cache);
      await fs.rm(cache, { recursive: true, force: true });
    }
    return { freed };
  },
  setBackdrop: async ({ color }) => {
    if (/^#[a-f\d]{6}$/i.test(color)) window.setBackgroundColor(color);
  },
  hapticTick: async () => {},
  setHoldGuard: async () => {},
  exitApp: async () => {explicitExit=true;window.close();},
  checkUpdate,
  downloadUpdate,
  cancelUpdate: async () => desktopUpdates.cancel(),
  'updates.status':()=>desktopUpdates.snapshot(),
  'updates.download':()=>desktopUpdates.download(),
  'updates.reveal':async()=>shell.showItemInFolder(await desktopUpdates.installer()),
  'updates.install':async({allowInterrupt})=>{if((ai.active.size||imageJobs.size)&&!allowInterrupt)throw new Error('更新将中断当前任务，请先确认。');pendingInstaller=await desktopUpdates.installer();desktopUpdates.publish({phase:'installing',error:''});window.close();return {state:'installing'};},
  "mcp.import": (input) => mcp.import(input),
  "mcp.list": () => mcp.list(),
  "mcp.save": (input) => mcp.save(input),
  "mcp.toggle": (input) => mcp.toggle(input),
  "mcp.remove": (input) => mcp.remove(input),
  "mcp.connect": ({ id }) => mcp.connect(id),
  "mcp.catalog": (input) => mcp.catalog(input),
  "mcp.starters": async () => ({ starters: require("./mcp.cjs").STARTERS }),
  "mcp.install": (input) => mcp.install(input),
  "mcp.approve": (input) => mcp.approve(input),
};

async function main() {
  // 安装器创建的链接沿用窗口的应用标识，确保任务栏按 StarTide 图标分组。
  if(app.isPackaged && process.env.STARTIDE_TEST !== "1") {
    for(const shortcut of [notificationShortcut(),path.join(app.getPath("desktop"),"StarTide.lnk")]) {
      try {
        const details=shell.readShortcutLink(shortcut);
        if(path.resolve(details.target).toLowerCase()===path.resolve(process.execPath).toLowerCase())
          shell.writeShortcutLink(shortcut,"update",{...details,appUserModelId:appIdentity,icon:process.execPath,iconIndex:0});
      } catch {}
    }
  }
  if (!safeStorage.isEncryptionAvailable())
    throw new Error("Windows 系统加密服务不可用。");
  const data = app.getPath("userData");
  vault = await new Vault(
    path.join(data, "vault"),
    (bytes) => safeStorage.encryptString(bytes.toString("base64")),
    (bytes) => Buffer.from(safeStorage.decryptString(bytes), "base64"),
  ).initialize();
  providers = new Providers(vault, fetcher, testMode);
  appearance=new Appearance({directory:path.join(data,'appearance'),vault,emit});await appearance.initialize();
  search = new Search(vault, fetcher);
  workspaces = new Workspaces(vault);
  const automationDirectory=path.join(data,'automation');await fs.mkdir(automationDirectory,{recursive:true});
  computer=new Computer({workspaces,directory:automationDirectory,displays:()=>screen.getAllDisplays(),toPhysical:point=>screen.dipToScreenPoint(point),capture:async displayId=>{
    const displays=screen.getAllDisplays(),display=displayId?displays.find(item=>String(item.id)===displayId):screen.getPrimaryDisplay();
    if(!display)throw new Error('显示器不存在。');
    const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:1600,height:1200}}),source=sources.find(item=>item.display_id===String(display.id));
    if(!source||source.thumbnail.isEmpty())throw new Error('无法获取桌面截图。');
    const size=source.thumbnail.getSize();return {image:source.thumbnail.toJPEG(78).toString('base64'),displayId:String(display.id),bounds:display.bounds,...size};
  }});
  const pluginDirectory = path.join(data, "plugins");
  await fs.mkdir(pluginDirectory, { recursive: true });
  // 新功能工具组插槽（大文档、多模型、手机、硬件、录屏），各组按需取用这些依赖；ai 在后面才创建，用取值函数延后拿
  const extensions = new Extensions({ vault, providers, fetcher, emit, workspaces, data, getAi: () => ai, getMcp: () => mcp, testMode });
  extensionHub = extensions;
  // 各工具组给界面用的接口（方法名一律带组前缀，如 phone.pair），并入统一的 startide:invoke 白名单
  for (const [name, handler] of Object.entries(extensions.handlers())) {
    if (Object.hasOwn(handlers, name)) throw new Error("界面接口重名：" + name);
    handlers[name] = handler;
  }
  mcp = new McpManager({
    extensions,
    appearance,
    computer,
    workspaces,
    web: new WebTools({ search, fetcher: hopFetcher(net, { session: session.fromPartition("startide-web-fetch"), peerCheck: ip => { if (privateAddress(ip) && !fakeAddress(ip)) throw new Error("不能访问本机或局域网地址。"); } }), video: bilibili, lookup: testMode && process.env.STARTIDE_TEST_PUBLIC_DNS === "1" ? async () => [{ address: "93.184.216.34" }] : undefined }),
    vault,
    directory: pluginDirectory,
    runtime: {
      node: path.join(assets, "node/node.exe"),
      npm: unpackedPath(path.join(root, "node_modules/npm/bin/npm-cli.js")),
      npx: unpackedPath(path.join(root, "node_modules/npm/bin/npx-cli.js")),
    },
    fetcher,
    emit,
    chooseFolder,
    allowLocal: testMode,
  });
  const claudeDirectory=testMode&&process.env.STARTIDE_TEST_CLAUDE_DIRECTORY?path.resolve(process.env.STARTIDE_TEST_CLAUDE_DIRECTORY):path.join(data,'claude-code');
  // 模型工具不得访问数据目录；电脑自动化脚本目录、Claude 引擎无工作区时的草稿目录是工具的工作目录，放行
  protectedData.configure({data,allow:[path.join(data,'automation'),path.join(claudeDirectory,'workspace')]});
  claudeRuntime=new ClaudeRuntime({directory:claudeDirectory,emit,fetcher,busy:()=>!!claudeEngine?.jobs.size,beforeActivate:()=>claudeEngine?.closeIdle(),executable:testMode?process.env.STARTIDE_TEST_CLAUDE_EXECUTABLE:undefined});
  claudeEngine=new ClaudeEngine({directory:claudeDirectory,runtime:claudeRuntime,mcp,emit,proxyFor:url=>session.defaultSession.resolveProxy(url),diagnose:entry=>{const dir=path.join(data,'diagnostics');void fs.mkdir(dir,{recursive:true}).then(()=>fs.writeFile(path.join(dir,'engine-reuse.json'),JSON.stringify(entry,null,1))).catch(()=>{});}});
  ai = new Ai({ providers, fetcher, mcp, emit, workspaces, native:claudeEngine, onActivity: refreshAwake });
  require("./ai.cjs").setRejectLog((entry) => { const dir = path.join(data, "diagnostics"); void fs.mkdir(dir, { recursive: true }).then(() => fs.writeFile(path.join(dir, "last-400.json"), JSON.stringify(entry, null, 1))).catch(() => {}); });
  desktopUpdates=new DesktopUpdates({root,data,version:app.getVersion(),code:78,fetcher,emit});
  // 补丁装不上时补丁程序会带 --startide-patch-failed 重新打开旧版：记下后这个版本改走完整安装包
  await desktopUpdates.notePatchFailure(process.argv).catch(()=>{});
  await desktopUpdates.restore();
  protocol.handle("startide", (request) => {
    const url = new URL(request.url);
    if (url.host !== "app") return new Response("Not found", { status: 404 });
    if(url.pathname.startsWith('/__appearance/'))return appearance.assetResponse(request);
    let decoded;
    try {
      decoded = decodeURIComponent(url.pathname);
    } catch {
      return new Response("Bad path", { status: 400 });
    }
    const base = path.join(root, "dist");
    const target = path.resolve(
      base,
      "." + (decoded === "/" ? "/index.html" : decoded),
    );
    if (!target.startsWith(base + path.sep))
      return new Response("Forbidden", { status: 403 });
    return net.fetch(pathToFileURL(target).href);
  });
  Menu.setApplicationMenu(null);
  windowPreference=await vault.read('desktop-window',{fullscreen:false}).catch(()=>({fullscreen:false}));
  window = new BrowserWindow({
    width: 1240,
    height: 860,
    minWidth: 900,
    minHeight: 640,
    show: false,
    fullscreen: !!windowPreference.fullscreen,
    title: "StarTide",
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#00000000", symbolColor: "#1f2329", height: 34 },
    backgroundColor: appearance.state().enabled&&appearance.state().settings.introEnabled?"#060a15":"#f8f9fb",
    icon: path.join(root, "desktop/icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  window.setAppDetails({appId:appIdentity,appIconPath:process.execPath,appIconIndex:0,relaunchCommand:`"${process.execPath}"`,relaunchDisplayName:"StarTide"});
  const trusted = (frame) =>
    frame &&
    frame === window.webContents.mainFrame &&
    /^startide:\/\/app\/(?:index\.html)?(?:[?#]|$)/.test(frame.url);
  ipcMain.on('startide:appearance-bootstrap',event=>{event.returnValue=trusted(event.senderFrame)?appearance.state():null;});
  ipcMain.handle("startide:invoke", (event, method, input) => {
    if (!trusted(event.senderFrame) || !Object.hasOwn(handlers, method))
      throw new Error("操作未授权。");
    return handlers[method](input || {});
  });
  session.defaultSession.setPermissionCheckHandler(
    (contents, permission, origin, details) =>
      contents === window.webContents &&
      origin.startsWith("startide://app") &&
      ["clipboard-sanitized-write", "notifications"].includes(
        permission,
      ) &&
      details?.isMainFrame !== false,
  );
  session.defaultSession.setPermissionRequestHandler(
    (contents, permission, callback, details) => {
      const allowed =
        contents === window.webContents &&
        details.requestingUrl?.startsWith("startide://app/") &&
        ["clipboard-sanitized-write", "notifications"].includes(
          permission,
        ) &&
        details.isMainFrame;
      callback(!!allowed);
    },
  );
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("startide://app/")) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  window.on('close',event=>{if(allowClose)return;event.preventDefault();void requestWindowClose().catch(error=>{closeRequested=false;dialog.showErrorBox('无法关闭 StarTide',error.message);});});
  ensureTray();
  globalShortcut.register('CommandOrControl+Alt+Escape',()=>{void setComputerEnabled(false);showWindow();});
  // F11 在全屏和窗口之间切换；开场网页等子框架获得焦点时同样生效。下次启动沿用最后的状态。
  window.webContents.on('before-input-event',(event,input)=>{if(input.type==='keyDown'&&input.key==='F11'&&!input.alt&&!input.control&&!input.meta&&!input.shift){event.preventDefault();if(!input.isAutoRepeat)window.setFullScreen(!window.isFullScreen());}});
  const rememberFullscreen=()=>{const fullscreen=window.isFullScreen();emit('windowState',{fullscreen,startFullscreen:fullscreen});if(windowPreference.fullscreen===fullscreen)return;windowPreference={fullscreen};void vault.write('desktop-window',windowPreference).catch(()=>{});};
  window.on('enter-full-screen',rememberFullscreen);window.on('leave-full-screen',rememberFullscreen);
  window.once("ready-to-show", () => window.show());
  await window.loadURL("startide://app/");
  if(!testMode)claudeRuntime.startUpdates(async()=>{const {providers:list}=await providers.list();return list.some(provider=>provider.models.some(model=>nativeClaude(provider,model)));});
}
if (!app.requestSingleInstanceLock() && !testMode) app.quit();
else {
  app.on("second-instance", () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  });
  app
    .whenReady()
    .then(main)
    .catch((error) => {
      dialog.showErrorBox("StarTide 无法启动", error.message);
      app.quit();
    });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (allowClose || !window) return;
    event.preventDefault();
    window.close();
  });
}
