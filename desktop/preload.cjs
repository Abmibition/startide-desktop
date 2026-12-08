const { contextBridge, ipcRenderer, webUtils } = require("electron");
if (process.isMainFrame) {
  const events = new Set([
    "stream",
    "speech",
    "update",
    "tts",
    "toolApproval",
    "closing",
    "closeCanceled",
    "desktopUpdate",
    "closePrompt",
    "computerState",
    "claudeRuntime",
    "appearance",
    "windowState",
    // 新功能工具组的事件（见 desktop/extensions.cjs）
    "phone",
    "hw",
    "doc",
    "team",
  ]);
  contextBridge.exposeInMainWorld(
    "startideDesktop",
    Object.freeze({
      platform: "win32",
      appearance: ipcRenderer.sendSync('startide:appearance-bootstrap'),
      invoke(method, input) {
        return ipcRenderer.invoke("startide:invoke", method, input);
      },
      // 拖入的文件/文件夹在本机的绝对路径（Electron 32+ 不再提供 File.path）
      pathForFile(file) {
        return webUtils.getPathForFile(file) || "";
      },
      listen(event, callback) {
        if (!events.has(event) || typeof callback !== "function")
          throw new Error("无效事件。");
        const listener = (_, value) => callback(value);
        ipcRenderer.on("startide:" + event, listener);
        return () => ipcRenderer.removeListener("startide:" + event, listener);
      },
    }),
  );
}
