function normalizeBase(value, allowLocal = false) {
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    throw new Error("请输入有效的接口地址。");
  }
  const local =
    allowLocal &&
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !local)
    throw new Error("接口地址需要以 https:// 开头。");
  if (url.username || url.password || url.search || url.hash)
    throw new Error("接口地址不能包含账号、查询参数或片段。");
  return url.href
    .replace(/\/+$/, "")
    .replace(
      /\/(chat\/completions|completions|messages|responses|models)$/,
      "",
    );
}
function endpoint(provider, type) {
  const base = provider.baseUrl;
  if (type === "models")
    return provider.kind === "anthropic"
      ? (/\/v\d+$/.test(base) ? base : base + "/v1") + "/models"
      : base + "/models";
  if (provider.kind === "anthropic")
    return (/\/v\d+$/.test(base) ? base : base + "/v1") + "/messages";
  return (
    base + (provider.kind === "responses" ? "/responses" : "/chat/completions")
  );
}
// 不冒充任何官方客户端：User-Agent 用 Electron 默认值。只认 Claude Code 客户端的中转请改用「Claude Code 引擎」接入
function headers(provider, model) {
  const client = {};
  return provider.kind === "anthropic"
    ? {
        ...client,
        ...(provider.apiKey ? { "x-api-key": provider.apiKey } : {}),
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
        Accept: "application/json",
      }
    : {
        ...client,
        ...(provider.apiKey
          ? { Authorization: "Bearer " + provider.apiKey }
          : {}),
        "Content-Type": "application/json",
        Accept: "application/json",
      };
}
async function limitedBody(response, limit = 32 * 1024 * 1024) {
  const chunks = [];
  let length = 0;
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw new Error("服务商返回的数据过大。");
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel().catch(() => {});
  }
}
// 各家错误体形状不一：error 可能是字符串、{message}、{type,code} 或再嵌一层；找出第一段可读文字并附上类型/代码，找不到就给紧凑 JSON
function errorText(value) {
  const text = (item, depth = 0) => {
    if (typeof item === "string") return item.trim();
    if (typeof item === "number") return String(item);
    if (!item || typeof item !== "object" || depth > 3) return "";
    if (Array.isArray(item)) return item.map((part) => text(part, depth + 1)).filter(Boolean).join("；");
    for (const key of ["message", "msg", "detail", "error_description", "error_msg", "error", "upstream_error", "reason", "title"]) {
      const found = text(item[key], depth + 1);
      if (found) return found;
    }
    return "";
  };
  if (typeof value === "string") return value;
  const found = text(value);
  const extra = [value?.error?.type, value?.error?.code, value?.type, value?.code].filter((part) => ["string", "number"].includes(typeof part) && String(part).trim() && part !== "error" && !found.includes(String(part)));
  const detail = found ? found + (extra.length ? "（" + [...new Set(extra.map(String))].join(" / ") + "）" : "") : JSON.stringify(value ?? "");
  return ["{}", "[]", "null", '""'].includes(detail) ? "" : detail;
}
// Retry-After：秒数或 HTTP 日期，换算成毫秒；无效返回 0
function retryAfterMs(value, now = Date.now()) {
  if (!value) return 0;
  const text = String(value).trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000);
  const at = Date.parse(text);
  return Number.isFinite(at) ? Math.max(0, at - now) : 0;
}
async function responseError(response) {
  const raw = (await limitedBody(response, 256 * 1024)).toString("utf8");
  let detail = raw;
  try {
    const value = JSON.parse(raw);
    detail = errorText(value);
  } catch {}
  const message = String(detail)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  const labels = {
    401: "API Key 无效",
    403: "服务商拒绝访问",
    404: "接口地址或模型不存在",
    402: "服务商余额不足",
    429: "请求频率或额度达到限制",
  };
  return Object.assign(new Error(
    `${labels[response.status] || "服务商请求失败"}（${response.status}）${message ? " · " + message : ""}`,
  ),{status:response.status,retryAfter:retryAfterMs(response.headers?.get?.("retry-after"))});
}
async function checkedFetch(fetcher, url, init = {}) {
  const response = await fetcher(url, { ...init, redirect: "manual" });
  if (response.status >= 300 && response.status < 400)
    throw new Error("接口返回重定向，请把最终 HTTPS 地址填入接入配置。");
  if (!response.ok) throw await responseError(response);
  return response;
}
function sniffImage(bytes) {
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return "image/jpeg";
  if (
    bytes.subarray(0, 4).toString() === "RIFF" &&
    bytes.subarray(8, 12).toString() === "WEBP"
  )
    return "image/webp";
  throw new Error("返回内容不是受支持的 PNG、JPEG 或 WebP 图片。");
}
function imageData(value, limit = 20 * 1024 * 1024) {
  if (
    typeof value !== "string" ||
    !/^data:image\/(png|jpeg|webp);base64,/.test(value)
  )
    throw new Error("图片数据无效。");
  const bytes = Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
  if (!bytes.length || bytes.length > limit)
    throw new Error("图片文件过大或为空。");
  return { bytes, mime: sniffImage(bytes) };
}
module.exports = {
  normalizeBase,
  endpoint,
  headers,
  limitedBody,
  responseError,
  retryAfterMs,
  errorText,
  checkedFetch,
  sniffImage,
  imageData,
};
