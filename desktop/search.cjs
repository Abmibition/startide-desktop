const { normalizeBase, checkedFetch, limitedBody, responseError, endpoint, headers } = require("./network.cjs");
const { hint } = require("./providers.cjs");
const { nativeClaude } = require("./claude-runtime.cjs");
const cleanHtml = (value) =>
  String(value || "")
    .replace(
      /<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, " ")
    .trim();
const timed = (outer, ms) => (outer ? AbortSignal.any([outer, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));
const BROWSER = { "Accept-Language": "zh-CN,zh;q=0.9", "User-Agent": "Mozilla/5.0 StarTide/1.0" };

// ── 原生搜索：用哪个模型聊天就让谁搜（参考 Claude Code 的 WebSearch：同一接口、同一模型，再发一次只带原生搜索工具的请求，
// 搜索在服务商那边执行，与本机网络出口无关）。走官方 Claude Code 引擎的 Claude 接入不在这里搜：那些分组只认官方客户端，
// 引擎里由 Claude Code 自带的 WebSearch 搜（见 ai.cjs prepare）。
const SEARCH_SYSTEM = "You run a web search for another model, which is waiting on the result and can search again. Search once, then reply with a brief summary of the results.";
const searchPrompt = (query) => "Perform a web search for the query: " + query;
const NATIVE_RETRY_MS = 10 * 60 * 1000;
/** 当前接入与模型能否原生搜索：Claude 协议（非引擎）→ web_search_20250305；Responses → web_search；DeepSeek 官方 → 其 Claude 兼容地址 */
function nativeRoute(provider, model) {
  if (!provider || !model) return null;
  let host = "";
  try {
    host = new URL(provider.baseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (provider.kind === "anthropic") return nativeClaude(provider, model) ? null : { kind: "anthropic", url: endpoint(provider, "messages"), headers: headers(provider, model) };
  if (provider.kind === "responses") return { kind: "responses", url: endpoint(provider, "responses"), headers: headers(provider, model) };
  if (host === "api.deepseek.com") {
    const via = { kind: "anthropic", baseUrl: "https://api.deepseek.com/anthropic", apiKey: provider.apiKey };
    return { kind: "anthropic", url: endpoint(via, "messages"), headers: headers(via, model) };
  }
  return null;
}
function nativeBody(route, model, query, forced) {
  if (route.kind === "anthropic")
    return {
      model,
      max_tokens: 2048,
      system: SEARCH_SYSTEM,
      messages: [{ role: "user", content: searchPrompt(query) }],
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
      ...(forced ? { tool_choice: { type: "tool", name: "web_search" }, thinking: { type: "disabled" } } : {}),
    };
  return {
    model,
    instructions: SEARCH_SYSTEM,
    input: [{ role: "user", content: [{ type: "input_text", text: searchPrompt(query) }] }],
    tools: [{ type: "web_search" }],
    ...(forced ? { tool_choice: "required", include: ["web_search_call.action.sources"] } : {}),
    stream: true,
    store: false,
  };
}
/** Claude 协议回复：结果在 web_search_tool_result 块；摘要取正文 citations 的 cited_text，其次结果自带 snippet（DeepSeek 有） */
function anthropicHits(value, count) {
  const blocks = Array.isArray(value?.content) ? value.content : [];
  const results = blocks.filter((block) => block?.type === "web_search_tool_result");
  for (const block of results)
    if (block.content?.type === "web_search_tool_result_error") throw new Error("服务商搜索出错（" + (block.content.error_code || "unknown") + "）。");
  if (!results.length) throw new Error("模型没有执行搜索。");
  const texts = blocks.filter((block) => block?.type === "text");
  const cited = new Map();
  for (const block of texts)
    for (const cite of Array.isArray(block.citations) ? block.citations : [])
      if (cite?.url && cite.cited_text && !cited.has(cite.url)) cited.set(cite.url, String(cite.cited_text));
  const seen = new Set(), hits = [];
  for (const block of results)
    for (const item of Array.isArray(block.content) ? block.content : []) {
      const url = String(item?.url || "");
      if (item?.type !== "web_search_result" || !/^https?:\/\//.test(url) || seen.has(url)) continue;
      seen.add(url);
      const age = item.page_age ? "（" + String(item.page_age).slice(0, 40) + "）" : "";
      hits.push({ title: cleanHtml(item.title) || url, url, snippet: (age + cleanHtml(cited.get(url) || (typeof item.snippet === "string" ? item.snippet : ""))).slice(0, 6000) });
    }
  return { hits: hits.slice(0, count), summary: texts.map((block) => block.text || "").join("").trim() };
}
/** Responses 回复（流式取 response.completed，或整段 JSON）：先列正文引用的来源（带被引用的那段话），再补 web_search_call 列出的来源 */
function responsesHits(text, count) {
  let value = null, failure = "";
  if (/^\s*(event|data):/m.test(text) && !/^\s*\{/.test(text)) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      let event;
      try {
        event = JSON.parse(line.slice(5));
      } catch {
        continue;
      }
      if (event?.type === "response.completed" || event?.type === "response.done") value = event.response;
      else if (event?.type === "response.failed" || event?.type === "error") failure = event.response?.error?.message || event.error?.message || event.message || "搜索失败";
    }
  } else {
    const parsed = JSON.parse(text);
    value = parsed?.response || parsed;
  }
  if (!value) throw new Error(failure || "服务商没有返回完整结果。");
  const output = Array.isArray(value.output) ? value.output : [];
  const calls = output.filter((item) => item?.type === "web_search_call");
  if (!calls.length) throw new Error("模型没有执行搜索。");
  const seen = new Set(), hits = [];
  const add = (url, title, snippet) => {
    url = String(url || "");
    if (!/^https?:\/\//.test(url) || seen.has(url)) return;
    seen.add(url);
    let host = url;
    try {
      host = new URL(url).hostname;
    } catch {}
    hits.push({ title: cleanHtml(title) || host, url, snippet: cleanHtml(snippet).slice(0, 6000) });
  };
  const parts = output.filter((item) => item?.type === "message").flatMap((item) => (Array.isArray(item.content) ? item.content : []));
  for (const part of parts)
    for (const note of Array.isArray(part.annotations) ? part.annotations : [])
      if (note?.type === "url_citation") add(note.url, note.title, String(part.text || "").slice(note.start_index || 0, note.end_index || 0));
  for (const call of calls) for (const source of Array.isArray(call.action?.sources) ? call.action.sources : []) add(source.url, source.title, "");
  return { hits: hits.slice(0, count), summary: parts.map((part) => part.text || "").join("").trim() };
}

// ── 免费搜索（接口不支持原生搜索、或原生搜索失败时）：必应 cn.bing.com（国内网络可用）→ DuckDuckGo（海外出口可用，国内被墙）
/** 解析必应结果页 */
function bingHits(html, count) {
  const hits = [];
  for (const item of html.matchAll(/<li\b[^>]*class="[^"]*b_algo[^>]*>([\s\S]*?)<\/li>/gi)) {
    const anchor = /<h2\b[^>]*>[\s\S]*?<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(item[1]);
    if (!anchor) continue;
    let link = anchor[1].replace(/&amp;/g, "&");
    try {
      const parsed = new URL(link);
      if (/bing\.com$/.test(parsed.hostname) && parsed.pathname === "/ck/a") {
        const value = parsed.searchParams.get("u");
        if (value?.startsWith("a1")) link = Buffer.from(value.slice(2), "base64url").toString("utf8");
      }
    } catch {
      continue;
    }
    const paragraph = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(item[1]);
    if (/^https?:\/\//.test(link)) hits.push({ title: cleanHtml(anchor[2]), url: link, snippet: cleanHtml(paragraph?.[1] || "") });
    if (hits.length >= count) break;
  }
  return hits;
}
/** 解析 DuckDuckGo HTML 版结果页：链接在 //duckduckgo.com/l/?uddg=<真实地址>，跳过广告块（result--ad） */
function duckduckgoHits(html, count) {
  const hits = [], parts = html.split(/<div\b[^>]*class="((?=[^"]*\bresult\b)[^"]*)"[^>]*>/i);
  for (let index = 1; index < parts.length && hits.length < count; index += 2) {
    if (/result--ad/.test(parts[index])) continue;
    const body = parts[index + 1] || "";
    const anchor = /<a\b[^>]*class="result__a"[^>]*>([\s\S]*?)<\/a>/i.exec(body);
    const href = anchor && /\bhref="([^"]+)"/i.exec(anchor[0]);
    if (!href) continue;
    let link = href[1].replace(/&amp;/g, "&");
    if (link.startsWith("//")) link = "https:" + link;
    try {
      const parsed = new URL(link);
      if (/(^|\.)duckduckgo\.com$/i.test(parsed.hostname)) {
        const target = parsed.searchParams.get("uddg");
        if (!target) continue;
        link = target;
      }
    } catch {
      continue;
    }
    const snippet = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i.exec(body);
    if (/^https?:\/\//.test(link)) hits.push({ title: cleanHtml(anchor[1]), url: link, snippet: cleanHtml(snippet?.[1] || "") });
  }
  return hits;
}
class Search {
  constructor(vault, fetcher) {
    this.vault = vault;
    this.fetch = fetcher;
    this.nativeDown = new Map();
  }
  async get() {
    const config = await this.vault.read("search", null);
    return {
      config: config
        ? { ...config, apiKey: undefined, keyHint: hint(config.apiKey) }
        : null,
    };
  }
  save(input) {
    return this.vault.transaction(async () => {
      const old = await this.vault.read("search", null);
      if (!["bing", "tavily", "bocha", "brave", "searxng"].includes(input.kind))
        throw new Error("搜索服务无效。");
      const apiKey =
        input.apiKey?.trim() ||
        (old?.kind === input.kind ? old.apiKey : "") ||
        "";
      if (apiKey.length > 500 || /\s/.test(apiKey))
        throw new Error("搜索 Key 无效。");
      if (!["bing", "searxng"].includes(input.kind) && !apiKey)
        throw new Error("请填写搜索服务 Key。");
      const config = {
        kind: input.kind,
        apiKey,
        count: Math.min(10, Math.max(3, Math.round(input.count || 6))),
        baseUrl:
          input.kind === "searxng"
            ? normalizeBase(input.baseUrl).replace(/\/search$/, "")
            : "",
      };
      await this.vault.write("search", config);
      return {
        config: { ...config, apiKey: undefined, keyHint: hint(apiKey) },
      };
    });
  }
  /** 用当前对话的接入与模型原生搜索；不支持时返回 null。失败过的接入+模型 10 分钟内不再尝试（直接走免费搜索） */
  async native(query, via, count, outer) {
    const list = await this.vault.read("providers", []);
    const provider = (Array.isArray(list) ? list : []).find((item) => item?.id === via?.provider);
    const model = String(via?.model || "");
    const route = nativeRoute(provider, model);
    if (!route) return null;
    const key = provider.id + "\n" + model;
    if (Date.now() - (this.nativeDown.get(key) || 0) < NATIVE_RETRY_MS) return null;
    try {
      const signal = timed(outer, 60000);
      let response;
      for (const forced of [true, false]) {
        // 与 Claude Code 一样先强制调用搜索工具；接口不认强制调用（400）时改为让模型自行调用再试一次
        response = await this.fetch(route.url, { method: "POST", redirect: "manual", signal, headers: route.headers, body: JSON.stringify(nativeBody(route, model, query, forced)) });
        if (!(forced && response.status === 400)) break;
        await response.body?.cancel?.().catch?.(() => {});
      }
      if (!response.ok) throw await responseError(response);
      const text = (await limitedBody(response, 8 * 1024 * 1024)).toString("utf8");
      const result = route.kind === "responses" ? responsesHits(text, count) : anthropicHits(JSON.parse(text), count);
      if (!result.hits.length) throw new Error("没有搜到结果。");
      this.nativeDown.delete(key);
      return { ...result, source: provider.name + " · " + model };
    } catch (error) {
      if (outer?.aborted) throw error;
      this.nativeDown.set(key, Date.now());
      throw error;
    }
  }
  /** 必应 cn.bing.com。海外出口时必应 301 到 www.bing.com 首页（Electron net.fetch 在 manual 模式下抛「Redirect was cancelled」）；
   *  www.bing.com 对程序请求只给不相关结果，所以不改抓它，交给 DuckDuckGo */
  async bing(query, count, outer) {
    let response;
    try {
      response = await this.fetch("https://cn.bing.com/search?q=" + encodeURIComponent(query) + "&ensearch=0", { redirect: "manual", signal: timed(outer, 20000), headers: BROWSER });
    } catch (error) {
      if (outer?.aborted || !/redirect/i.test(String(error?.message || ""))) throw error;
    }
    if (!response || (response.status >= 300 && response.status < 400)) throw new Error("必应把搜索跳到了首页（多见于海外网络或代理出口）");
    if (!response.ok) throw await responseError(response);
    const html = (await limitedBody(response, 3 * 1024 * 1024)).toString("utf8");
    const hits = bingHits(html, count);
    if (!hits.length && /captcha|验证|challenge/i.test(html)) throw new Error("必应要求网页验证");
    return hits;
  }
  async duckduckgo(query, count, outer) {
    const response = await checkedFetch(this.fetch, "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query) + "&kl=cn-zh", { signal: timed(outer, 20000), headers: BROWSER });
    const html = (await limitedBody(response, 3 * 1024 * 1024)).toString("utf8");
    const hits = duckduckgoHits(html, count);
    if (!hits.length && /anomaly|captcha|challenge/i.test(html)) throw new Error("DuckDuckGo 要求网页验证");
    return hits;
  }
  async free(query, count, outer) {
    try {
      return await this.bing(query, count, outer);
    } catch (error) {
      if (outer?.aborted) throw error;
      try {
        return await this.duckduckgo(query, count, outer);
      } catch (second) {
        if (outer?.aborted) throw second;
        throw new Error("必应搜索失败（" + error.message + "），DuckDuckGo 也失败（" + second.message + "）。可在「联网搜索」设置里换用其他搜索服务。");
      }
    }
  }
  /** via = { provider, model }：当前对话所用的接入 id 与模型 */
  async run({ query, signal: outer, via }) {
    query = String(query || "")
      .trim()
      .slice(0, 300);
    if (!query) throw new Error("搜索词为空。");
    const config = (await this.vault.read("search", null)) || {
      kind: "bing",
      count: 6,
    };
    const signal = timed(outer, 45000),
      count = config.count || 6;
    let url,
      init = { signal },
      hits = [],
      summary = "",
      source = "";
    if (config.kind === "bing") {
      // 默认（免 Key）：先让当前模型的接口原生搜索，不支持或失败再用免费搜索
      let native = null, failure;
      try {
        native = await this.native(query, via, count, outer);
      } catch (error) {
        if (outer?.aborted) throw error;
        failure = error;
      }
      if (native) ({ hits, summary, source } = native);
      else {
        try {
          hits = await this.free(query, count, outer);
        } catch (error) {
          if (outer?.aborted || !failure) throw error;
          throw new Error("模型自带搜索失败（" + failure.message + "）；" + error.message);
        }
      }
    } else {
      if (config.kind === "tavily") {
        url = "https://api.tavily.com/search";
        init = {
          ...init,
          method: "POST",
          headers: {
            Authorization: "Bearer " + config.apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query,
            max_results: count,
            search_depth: "basic",
          }),
        };
      }
      if (config.kind === "bocha") {
        url = "https://api.bochaai.com/v1/web-search";
        init = {
          ...init,
          method: "POST",
          headers: {
            Authorization: "Bearer " + config.apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ query, count, summary: true }),
        };
      }
      if (config.kind === "brave") {
        url =
          "https://api.search.brave.com/res/v1/web/search?q=" +
          encodeURIComponent(query) +
          "&count=" +
          count;
        init.headers = { "X-Subscription-Token": config.apiKey };
      }
      if (config.kind === "searxng") {
        url =
          config.baseUrl +
          "/search?q=" +
          encodeURIComponent(query) +
          "&format=json";
        if (config.apiKey)
          init.headers = { Authorization: "Bearer " + config.apiKey };
      }
      const response = await checkedFetch(this.fetch, url, init);
      const value = JSON.parse(
        (await limitedBody(response, 4 * 1024 * 1024)).toString("utf8"),
      );
      const list =
        config.kind === "bocha"
          ? value.data?.webPages?.value
          : config.kind === "brave"
            ? value.web?.results
            : value.results;
      hits = (list || [])
        .slice(0, count)
        .map((item) => ({
          title: String(item.title || item.name || ""),
          url: item.url,
          snippet: String(
            item.content ||
              item.summary ||
              item.snippet ||
              item.description ||
              "",
          ).slice(0, 6000),
        }))
        .filter((item) => /^https?:\/\//.test(item.url));
    }
    await Promise.allSettled(
      hits
        .slice(0, 3)
        .filter((item) => item.url.startsWith("https://"))
        .map(async (item) => {
          const response = await checkedFetch(this.fetch, item.url, {
            signal: AbortSignal.timeout(6000),
          });
          if (!/text\/html/.test(response.headers.get("content-type") || ""))
            return;
          const html = (await limitedBody(response, 1500000)).toString("utf8");
          const text = cleanHtml(
            /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] || html,
          ).slice(0, 1200);
          if (text.length > item.snippet.length) item.snippet = text;
        }),
    );
    return { hits, ...(summary ? { summary: summary.slice(0, 4000) } : {}), ...(source ? { source } : {}) };
  }
}
module.exports = { Search, cleanHtml, duckduckgoHits };
