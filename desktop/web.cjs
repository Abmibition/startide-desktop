// 模型可自行调用的联网工具：web_search（用已配置的搜索服务）和 web_fetch（读取网页正文）。权限见 webDecision。
const dns = require("node:dns/promises");
const net = require("node:net");
const { limitedBody } = require("./network.cjs");
const { cleanHtml } = require("./search.cjs");

const tool = (name, description, properties, required) => ({ name, alias: name, serverId: "__web__", serverName: "联网", description, inputSchema: { type: "object", properties, required, additionalProperties: false }, annotations: { readOnlyHint: true } });
const TOOLS = [
  tool("web_search", "联网搜索网页。需要最新信息、实时数据（新闻、价格、版本、天气、日期相关的事）、或对事实没有把握时调用。返回标题、链接和摘要；需要细节时再用 web_fetch 打开链接。query 用简洁的关键词，可中英文。", { query: { type: "string", description: "搜索关键词" } }, ["query"]),
  tool("web_fetch", "打开一个 http(s) 网页并返回正文文字，用于阅读搜索结果或用户给出的链接。长页面可用 offset 分段继续读取。", { url: { type: "string" }, offset: { type: "integer", minimum: 0, description: "从第几个字符开始，默认 0" } }, ["url"]),
];
const PAGE_LIMIT = 20000;
function ipv4Bytes(text) {
  const parts = String(text).split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return null;
  const bytes = parts.map(Number);
  return bytes.every((value) => value <= 255) ? bytes : null;
}
function ipv6Bytes(text) {
  let value = String(text).toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (dotted) {
    const v4 = ipv4Bytes(dotted[2]);
    if (!v4) return null;
    value = dotted[1] + ((v4[0] << 8) | v4[1]).toString(16) + ":" + ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [], tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.flatMap((group) => { const number = parseInt(group, 16); return [number >> 8, number & 255]; });
}
function privateV4([a, b, c]) {
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
}
/** 判断是否为本机、局域网或其他不应由模型访问的地址；IPv6 中嵌入的 IPv4（映射、兼容、NAT64、6to4、Teredo）按 IPv4 规则判断；无法解析的一律视为不可访问 */
function privateAddress(address) {
  const v4 = ipv4Bytes(address);
  if (v4) return privateV4(v4);
  const b = ipv6Bytes(address);
  if (!b) return true;
  const zero = (from, to) => b.slice(from, to).every((value) => value === 0);
  if (zero(0, 10) && ((b[10] === 255 && b[11] === 255) || (b[10] === 0 && b[11] === 0))) return zero(0, 16) || (b[15] === 1 && zero(0, 15)) || privateV4(b.slice(12));
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return zero(4, 12) ? privateV4(b.slice(12)) : true;
  if (b[0] === 0x20 && b[1] === 0x02) return privateV4(b.slice(2, 6));
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return privateV4(b.slice(12).map((value) => value ^ 255));
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true;
  if (b[0] === 0x01 && b[1] === 0 && zero(2, 8)) return true;
  return (b[0] & 0xfe) === 0xfc || b[0] === 0xff || (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) || (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0);
}
/** Clash 等代理的 fake-ip 地址段（198.18.0.0/15）：本机 DNS 返回的不是真实地址 */
const fakeAddress = (address) => { const v4 = ipv4Bytes(address); return !!v4 && v4[0] === 198 && (v4[1] === 18 || v4[1] === 19); };
const LOCAL_HOST = /^localhost$|\.(?:localhost|local|internal|lan|home|corp|intranet|localdomain|home\.arpa)$/i;
const DOH = [
  { url: "https://dns.alidns.com/resolve", headers: {} },
  { url: "https://cloudflare-dns.com/dns-query", headers: { accept: "application/dns-json" } },
];
/** 通过 DoH 查询真实地址（本机 DNS 被代理接管、只返回 fake-ip 时使用） */
async function dohLookup(host, fetcher, signal) {
  let lastError;
  for (const server of DOH) {
    try {
      const addresses = [];
      for (const type of [1, 28]) {
        const url = new URL(server.url);
        url.searchParams.set("name", host);
        url.searchParams.set("type", String(type));
        const response = await fetcher(url.href, { headers: server.headers, signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(8000)]) });
        if (!response.ok) throw new Error("DoH " + response.status);
        const body = JSON.parse((await limitedBody(response, 256 * 1024)).toString("utf8"));
        for (const answer of Array.isArray(body.Answer) ? body.Answer : []) if (answer.type === type && typeof answer.data === "string") addresses.push({ address: answer.data });
      }
      return addresses;
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error("DoH 不可用");
}
/** 只允许访问公网地址，防止模型借工具读取本机或局域网服务 */
async function assertPublic(url, lookup = dns.lookup, { resolveReal, signal } = {}) {
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("只能打开 http 或 https 网页。");
  if (url.username || url.password) throw new Error("链接不能包含账号密码。");
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const blocked = () => new Error("不能访问本机或局域网地址。");
  if (net.isIP(host)) { if (privateAddress(host)) throw blocked(); return; }
  if (!host.includes(".") || LOCAL_HOST.test(host)) throw blocked();
  let addresses = await lookup(host, { all: true });
  if (!addresses.length) throw blocked();
  if (addresses.some((item) => fakeAddress(item.address))) {
    if (!resolveReal) throw new Error("本机 DNS 返回的是代理 fake-ip 地址，无法核实网址的真实位置，已阻止。");
    try { addresses = await resolveReal(host, signal); } catch { throw new Error("本机 DNS 由代理接管（fake-ip），且无法通过 DoH 核实网址的真实地址，已阻止。"); }
    if (!addresses.length) throw new Error("无法核实网址的真实地址，已阻止。");
  }
  if (addresses.some((item) => privateAddress(item.address))) throw blocked();
}
// 「出现过的链接」：用户消息、工具结果（搜索结果、网页正文、文件内容）里原样出现过的链接可免确认打开；
// 模型自己拼出来的新链接（可能把本机数据带出去）需要用户确认。同一网站一轮内免确认次数有上限。
const LINK = /\bhttps?:\/\/[^\s<>"'`(){}\[\]，。；！？、「」（）《》]+/gi;
const BARE = /(?<![\w@./:-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?:\/[^\s<>"'`(){}\[\]，。；！？、「」（）《》]*)?/gi;
const HOST_LIMIT = 15;
function linkKey(value) {
  try {
    const url = new URL(String(value).replace(/[.,;:!?'")\]}>]+$/, ""));
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.hash = "";
    return url.href;
  } catch { return ""; }
}
class LinkTrust {
  constructor() { this.links = new Set(); this.hosts = new Map(); }
  addOne(key) {
    if (!key || this.links.size >= 20000) return;
    this.links.add(key);
    if (!key.includes("?")) this.links.add(key.endsWith("/") ? key.slice(0, -1) : key + "/");
  }
  add(text) {
    const value = String(text || "");
    if (!value) return;
    for (const match of value.matchAll(LINK)) this.addOne(linkKey(match[0]));
    for (const match of value.replace(LINK, " ").matchAll(BARE)) { this.addOne(linkKey("https://" + match[0])); this.addOne(linkKey("http://" + match[0])); }
  }
  addMessage(message) {
    const content = message?.content;
    if (typeof content === "string") this.add(content);
    else if (Array.isArray(content)) for (const part of content) { if (typeof part?.text === "string") this.add(part.text); else if (typeof part?.content === "string") this.add(part.content); }
  }
  allows(value) {
    const key = linkKey(value);
    if (!key || !this.links.has(key)) return false;
    const host = new URL(key).host, count = (this.hosts.get(host) || 0) + 1;
    this.hosts.set(host, count);
    return count <= HOST_LIMIT;
  }
}
/** 联网工具的权限：搜索与 B 站字幕直接执行；打开网页在「完全权限」或链接出现过时直接执行，否则询问（自动审查档交给审查） */
function webDecision(name, args, context = {}) {
  if (name !== "web_fetch" || context.mode === "full") return "allow";
  if (context.links?.allows(args?.url)) return "allow";
  return context.mode === "review" ? "review" : "ask";
}
function pageText(body, type) {
  const text = body.toString("utf8");
  if (/html|xml/i.test(type)) {
    const title = cleanHtml(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1] || "");
    const main = /<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(text)?.[2] || /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(text)?.[1] || text;
    return { title, text: cleanHtml(main) };
  }
  return { title: "", text: text.replace(/\s+\n/g, "\n").trim() };
}
class WebTools {
  constructor({ search, fetcher, lookup, video, resolveReal }) { Object.assign(this, { search, fetch: fetcher, lookup, video }); this.resolveReal = resolveReal || ((host, signal) => dohLookup(host, fetcher, signal)); }
  tools(context = {}) { return context.webTools ? [...TOOLS, ...(this.video?.tools(context) || [])] : []; }
  async call(name, args, { signal, onProgress, via } = {}) {
    if (name === "video_transcript" && this.video) return { content: [{ type: "text", text: await this.video.transcript(args, { signal, onProgress }) }] };
    if (name === "web_search") {
      const query = String(args.query || "").trim().slice(0, 300);
      if (!query) throw new Error("搜索词为空。");
      onProgress?.("正在搜索：" + query);
      const { hits, summary, source } = await this.search.run({ query, signal, via });
      if (!hits.length) return { content: [{ type: "text", text: "没有搜到结果，可换个关键词再试。" }] };
      const text = hits.map((hit, index) => `[${index + 1}] ${hit.title}\n${hit.url}\n${hit.snippet}`).join("\n\n");
      const note = summary ? `\n\n搜索小结（${source || "搜索模型"}）：\n${summary}` : "";
      return { content: [{ type: "text", text: `搜索「${query}」（${new Date().toLocaleDateString("zh-CN")}）：\n\n${text}${note}\n\n回答时请用 [序号] 或链接标出来源。` }] };
    }
    if (name === "web_fetch") {
      let url;
      try { url = new URL(String(args.url || "")); } catch { throw new Error("链接无效。"); }
      const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
      onProgress?.("正在打开：" + url.href);
      let response;
      for (let hop = 0; ; hop++) {
        await assertPublic(url, this.lookup, { resolveReal: this.resolveReal, signal });
        response = await this.fetch(url.href, { redirect: "manual", signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(20000)]), headers: { "User-Agent": "Mozilla/5.0 StarTide/1.0", "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.6" } });
        if (response.status < 300 || response.status >= 400) break;
        const next = response.headers.get("location");
        if (!next || hop >= 4) throw new Error("网页重定向次数过多。");
        url = new URL(next, url);
      }
      if (!response.ok) throw new Error("网页打开失败（" + response.status + "）。");
      const type = response.headers.get("content-type") || "";
      if (!/text|html|json|xml|javascript/i.test(type)) throw new Error("这个链接不是网页文字内容（" + (type.split(";")[0] || "未知类型") + "）。");
      const { title, text } = pageText(await limitedBody(response, 4 * 1024 * 1024), type);
      if (!text) return { content: [{ type: "text", text: "网页没有可读取的正文。" }] };
      const part = text.slice(offset, offset + PAGE_LIMIT), more = offset + PAGE_LIMIT < text.length;
      return { content: [{ type: "text", text: `${title ? "标题：" + title + "\n" : ""}链接：${url.href}\n\n${part}${more ? `\n\n（正文共 ${text.length} 字，已显示到第 ${offset + part.length} 字；如需继续，用 offset=${offset + PAGE_LIMIT} 再次调用。）` : ""}` }] };
    }
    throw new Error("未知的联网工具。");
  }
}
module.exports = { WebTools, assertPublic, privateAddress, fakeAddress, dohLookup, LinkTrust, webDecision, WEB_TOOL_NAMES: TOOLS.map((item) => item.name) };
