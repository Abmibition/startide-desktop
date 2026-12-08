// B 站视频字幕：用户在 StarTide 内置窗口登录一次 B 站，登录状态保存在独立的持久会话（persist:bilibili），
// 模型通过 video_transcript 工具读取视频标题、简介和字幕（UP 主上传或 B 站 AI 生成），据此了解视频内容。
// 只请求 bilibili.com / hdslb.com 的固定接口，不下载、不保存视频文件；Cookie 不离开该会话。
const crypto = require("node:crypto");

const PARTITION = "persist:bilibili";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36";
const MIXIN = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
const PAGE_LIMIT = 20000;

const TOOL = {
  name: "video_transcript", alias: "video_transcript", serverId: "__web__", serverName: "联网",
  description: "读取 B 站（bilibili.com / b23.tv）视频的标题、简介、时长和字幕全文，用于了解、总结或回答视频内容。用户发来 B 站视频链接并询问内容时优先调用，而不是 web_fetch。字幕较长时用 offset 分段继续读取。没有字幕或未登录时会说明原因，此时只能依据标题和简介回答，不要编造视频内容。",
  inputSchema: { type: "object", properties: { url: { type: "string", description: "B 站视频链接、BV 号或 b23.tv 短链" }, offset: { type: "integer", minimum: 0, description: "字幕从第几个字符开始，默认 0" } }, required: ["url"], additionalProperties: false },
  annotations: { readOnlyHint: true },
};

const clock = seconds => { const s = Math.max(0, Math.floor(seconds)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : String(m)) + ":" + String(r).padStart(2, "0"); };
const allowedHost = host => /(^|\.)(bilibili\.com|hdslb\.com|b23\.tv)$/i.test(host);

class Bilibili {
  constructor({ session, BrowserWindow, parent } = {}) {
    Object.assign(this, { electronSession: session, BrowserWindow, parent });
    this.keys = null;
  }
  get session() { return this.electronSession.fromPartition(PARTITION); }
  tools(context = {}) { return context.webTools ? [TOOL] : []; }

  // Referer 必须走 referrer 选项：Electron 不允许手写带路径的 Referer 请求头，会报 ERR_BLOCKED_BY_CLIENT。
  async request(url, { referer = "https://www.bilibili.com/", signal, json = true } = {}) {
    const target = new URL(url);
    if (target.protocol !== "https:" || !allowedHost(target.hostname)) throw new Error("只允许访问 B 站接口。");
    const response = await this.session.fetch(target.href, { credentials: "include", signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(20000)]), referrer: referer, referrerPolicy: "unsafe-url", headers: { "User-Agent": UA, Origin: "https://www.bilibili.com" } });
    if (!response.ok) throw new Error("B 站接口请求失败（" + response.status + "）。");
    const finalHost = new URL(response.url || target.href).hostname;
    if (!allowedHost(finalHost)) throw new Error("B 站接口跳转到了非预期的地址。");
    return json ? response.json() : response;
  }

  async status() {
    if (this.checkingStatus) return this.checkingStatus;
    this.checkingStatus = (async () => {
      const cookies = await this.session.cookies.get({ url: "https://api.bilibili.com/", name: "SESSDATA" });
      if (!cookies.length) return { loggedIn: false, verified: true };
      try {
        const nav = await this.request("https://api.bilibili.com/x/web-interface/nav");
        if (nav?.code === 0 && nav?.data?.isLogin) return { loggedIn: true, verified: true, name: nav.data.uname || "" };
        if (nav?.code === -101 || nav?.code === 0) return { loggedIn: false, verified: true, error: "B 站登录已失效，请重新登录。" };
        return { loggedIn: true, verified: false, error: "本机登录已保存，B 站暂时无法验证，请稍后刷新。" };
      } catch { return { loggedIn: true, verified: false, error: "本机登录已保存，暂时无法连接 B 站验证，请稍后刷新。" }; }
    })();
    try { return await this.checkingStatus; } finally { this.checkingStatus = null; }
  }

  async login() {
    if (this.window && !this.window.isDestroyed()) { this.window.focus(); return this.waiting; }
    const window = new this.BrowserWindow({ width: 480, height: 680, parent: this.parent?.(), modal: false, title: "登录 B 站 · StarTide", autoHideMenuBar: true, webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    this.window = window;
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, url) => { try { if (!allowedHost(new URL(url).hostname) && !/(^|\.)(geetest\.com|biliapi\.(net|com))$/i.test(new URL(url).hostname)) event.preventDefault(); } catch { event.preventDefault(); } });
    this.waiting = new Promise(resolve => {
      let finished = false;
      const finish = async () => { if (finished) return; const state = await this.status().catch(() => ({ loggedIn: false })); if (finished || !state.loggedIn || !state.verified) return; finished = true; clearInterval(timer); await this.session.cookies.flushStore().catch(() => {}); if (!window.isDestroyed()) window.close(); resolve(state); };
      const timer = setInterval(() => void finish(), 1500);
      window.on("closed", () => { clearInterval(timer); this.window = null; if (!finished) { finished = true; void this.status().then(resolve, () => resolve({ loggedIn: false })); } });
    });
    await window.loadURL("https://passport.bilibili.com/login");
    return this.waiting;
  }

  async logout() {
    await this.session.clearStorageData({ storages: ["cookies", "localstorage", "indexdb", "serviceworkers", "cachestorage"] });
    this.keys = null;
    return { loggedIn: false };
  }

  async mixinKey(signal) {
    if (this.keys && Date.now() - this.keys.at < 6 * 3600000) return this.keys.value;
    const nav = await this.request("https://api.bilibili.com/x/web-interface/nav", { signal });
    const name = url => String(url || "").split("/").pop().split(".")[0];
    const raw = name(nav?.data?.wbi_img?.img_url) + name(nav?.data?.wbi_img?.sub_url);
    if (raw.length < 64) throw new Error("无法获取 B 站接口签名。");
    const value = MIXIN.map(index => raw[index]).join("").slice(0, 32);
    this.keys = { value, at: Date.now() };
    return value;
  }

  async signed(path, params, options) {
    const key = await this.mixinKey(options.signal);
    const query = { ...params, wts: Math.floor(Date.now() / 1000) };
    const text = Object.keys(query).sort().map(name => encodeURIComponent(name) + "=" + encodeURIComponent(String(query[name]).replace(/[!'()*]/g, ""))).join("&");
    const rid = crypto.createHash("md5").update(text + key).digest("hex");
    return this.request("https://api.bilibili.com" + path + "?" + text + "&w_rid=" + rid, options);
  }

  async resolve(input, signal) {
    let value = String(input || "").trim();
    const direct = /\b(BV[0-9A-Za-z]{10})\b/.exec(value);
    let page = Number(/[?&]p=(\d+)/.exec(value)?.[1] || 1);
    if (direct) return { bvid: direct[1], page };
    const av = /\bav(\d+)\b/i.exec(value);
    if (av) return { aid: av[1], page };
    let url;
    try { url = new URL(/^https?:\/\//i.test(value) ? value : "https://" + value); } catch { throw new Error("无法识别 B 站视频链接。"); }
    if (!/(^|\.)b23\.tv$/i.test(url.hostname)) throw new Error("不是 B 站视频链接（需要包含 BV 号，或为 b23.tv 短链）。");
    const response = await this.request("https://b23.tv" + url.pathname, { signal, json: false });
    const final = response.url || "";
    const found = /\b(BV[0-9A-Za-z]{10})\b/.exec(final);
    if (!found) throw new Error("短链没有指向 B 站视频。");
    page = Number(/[?&]p=(\d+)/.exec(final)?.[1] || page);
    return { bvid: found[1], page };
  }

  async transcript({ url, offset = 0 }, { signal, onProgress } = {}) {
    onProgress?.("正在读取视频信息");
    const id = await this.resolve(url, signal);
    const view = await this.request("https://api.bilibili.com/x/web-interface/view?" + (id.bvid ? "bvid=" + id.bvid : "aid=" + id.aid), { signal });
    if (view?.code !== 0 || !view.data) throw new Error("视频不存在或无法访问" + (view?.message ? "（" + view.message + "）" : "") + "。");
    const data = view.data, pages = data.pages || [], part = pages[Math.min(Math.max(id.page, 1), pages.length || 1) - 1] || { cid: data.cid, part: "", duration: data.duration };
    const referer = "https://www.bilibili.com/video/" + data.bvid + "/";
    const head = [
      "标题：" + data.title,
      "链接：" + referer + (pages.length > 1 ? "?p=" + (pages.indexOf(part) + 1) : ""),
      "UP 主：" + (data.owner?.name || "未知") + " · 时长 " + clock(part.duration || data.duration) + (pages.length > 1 ? " · 第 " + (pages.indexOf(part) + 1) + "/" + pages.length + " P「" + part.part + "」" : ""),
      data.desc && data.desc !== "-" ? "简介：" + data.desc.slice(0, 1500) : "",
    ].filter(Boolean).join("\n");
    const state = await this.status();
    if (!state.loggedIn) return head + "\n\n（未读取字幕：StarTide 尚未登录 B 站。请用户在「插件市场 → 内置功能配置 → B 站视频字幕」中登录后重试。只能依据以上标题和简介回答，不要编造视频内容。）";
    onProgress?.("正在读取字幕");
    let player;
    try { player = await this.signed("/x/player/wbi/v2", { bvid: data.bvid, cid: part.cid }, { referer, signal }); }
    catch { player = await this.request("https://api.bilibili.com/x/player/v2?bvid=" + data.bvid + "&cid=" + part.cid, { referer, signal }); }
    const info = player?.data || {};
    if (info.cid && Number(info.cid) !== Number(part.cid)) throw new Error("B 站返回的字幕与视频不匹配，请稍后重试。");
    const list = (info.subtitle?.subtitles || []).filter(item => item.subtitle_url);
    const pick = list.find(item => /^zh/i.test(item.lan) && !/^ai-/i.test(item.lan)) || list.find(item => /^ai-zh/i.test(item.lan)) || list.find(item => /zh/i.test(item.lan)) || list[0];
    if (!pick) return head + "\n\n（这个视频没有可用字幕：UP 主未上传，B 站也未生成 AI 字幕。只能依据以上标题和简介回答，不要编造视频内容。）";
    const body = await this.request(new URL(pick.subtitle_url, "https://api.bilibili.com").href.replace(/^http:/, "https:"), { referer, signal });
    const lines = (body?.body || []).map(item => "[" + clock(item.from) + "] " + String(item.content || "").trim()).filter(line => !/\]\s*$/.test(line));
    const text = lines.join("\n");
    const start = Math.max(0, Math.floor(Number(offset) || 0)), slice = text.slice(start, start + PAGE_LIMIT), more = start + PAGE_LIMIT < text.length;
    return head + "\n字幕：" + (pick.lan_doc || pick.lan) + (/^ai-/i.test(pick.lan) ? "（B 站 AI 生成，可能有识别错误）" : "") + "\n\n" + slice + (more ? "\n\n（字幕共 " + text.length + " 字，已显示到第 " + (start + slice.length) + " 字；如需继续，用 offset=" + (start + PAGE_LIMIT) + " 再次调用。）" : "");
  }
}

module.exports = { Bilibili, VIDEO_TOOL: TOOL, PARTITION, clock };
