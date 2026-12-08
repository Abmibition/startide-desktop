const crypto = require("node:crypto");
const { nativeClaude } = require("../claude-runtime.cjs");

const probing = Symbol("工具探测");
const probeTool = {
  name: "probe", alias: "probe", serverId: "__team__", serverName: "多模型协作",
  description: "确认支持工具调用。", inputSchema: { type: "object", properties: {}, additionalProperties: false },
};

// 探测最多等 90 秒：以前没有时限，接入连不上或很慢时界面一直转圈（真机反馈）。超时报错可重试，不写缓存。
const PROBE_TIMEOUT = 90000;
const KNOWN_TOOL_MODELS = /^(?:claude-|gpt-4o|gpt-4\.1|gpt-5|o3\b|o3-|o4-mini|gemini-(?:1\.5|2|3)|deepseek-(?:chat|v3)|qwen(?:-max|-plus|-turbo|3|2\.5)|glm-4|kimi-k2|moonshot-v1|doubao-)/i;
const knownToolModel = model => KNOWN_TOOL_MODELS.test(String(model).replace(/^[\w.-]+\//, ""));
async function probe(ai, provider, model, timeout = PROBE_TIMEOUT) {
  const source = { model, max_tokens: 64, messages: [{ role: "user", content: "请调用一次 probe，参数为 {}。" }] };
  // 走 Claude Code 引擎的模型一定能调用工具（引擎本身就靠工具干活），不用再发请求试，也省掉冷启动引擎的等待
  if (ai.native && nativeClaude(provider, model)) return true;
  // 主流模型系列都支持工具调用，不发请求：真机反馈网络一抽风（连接超时）就卡在这一步。不认识的模型才真去试；
  // 个别中转不转发工具的，可以在接入设置里把这个模型标成不支持工具
  if (knownToolModel(model)) return true;
  const signal = AbortSignal.timeout(timeout);
  const expired = new Promise((_, reject) => signal.addEventListener("abort", () =>
    reject(new Error("检查超时（" + Math.round(timeout / 1000) + " 秒没有回复）：接入可能连不上或很慢。可以重试，或在接入设置里标明这个模型支持工具调用。")), { once: true }));
  expired.catch(() => {});
  return Promise.race([attempt(ai, provider, source, signal), expired]);
}
async function attempt(ai, provider, source, signal) {
  try {
    const answer = await ai.turn(provider, source, [probeTool], signal, () => {});
    if (answer.tool_calls.some((call) => call.function?.name === probeTool.name)) return true;
    if (answer._truncated || !answer.content?.trim()) throw new Error("探测没有得到完整回复，可以重试。");
    return false;
  } catch (error) {
    if (unsupportedTools(error)) return false;
    throw error;
  }
}
function unsupportedTools(error) {
  return [400, 422, 501].includes(error.status) && /(?:tool|function|工具|函数)/i.test(error.message) &&
    /not support|unsupported|doesn['’]t support|not (?:allowed|available|implemented)|does not accept|unknown (?:parameter|field)|不支持|不可用/i.test(error.message);
}

function toolProbe({ vault, providers, getAi, probeTimeout = PROBE_TIMEOUT }) {
  const pending = new Map();
  return async ({ provider: id, model }) => {
    if (!id || typeof model !== "string" || !model.trim()) throw new Error("请选择要探测的接入和模型。");
    const provider = await providers.get(id);
    const configured = provider.modelSettings?.[model]?.tools;
    if (typeof configured === "boolean") return { tools: configured };
    const key = JSON.stringify([id, provider.kind, provider.baseUrl, provider.engine, model]);
    if (!pending.has(key)) {
      const result = (async () => {
        const cache = await vault.read("team-tools", {});
        if (typeof cache[key] === "boolean") return { tools: cache[key] };
        const tools = await probe(getAi(), provider, model, probeTimeout);
        await vault.update("team-tools", {}, (map) => { map[key] = tools; });
        return { tools };
      })().finally(() => pending.delete(key));
      pending.set(key, result);
    }
    return pending.get(key);
  };
}

module.exports = { toolProbe, probing, probe, knownToolModel, unsupportedTools };
