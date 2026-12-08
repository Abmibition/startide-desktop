const crypto = require("node:crypto");
const {
  normalizeBase,
  endpoint,
  headers,
  checkedFetch,
  limitedBody,
  imageData,
  sniffImage,
} = require("./network.cjs");
const hint = (value) =>
  value ? value.slice(0, 3) + "…" + value.slice(-4) : "";
const publicProvider = ({ apiKey, ...provider }) => ({
  ...provider,
  keyHint: hint(apiKey),
});
class Providers {
  constructor(vault, fetcher, allowLocal = false) {
    this.vault = vault;
    this.fetch = fetcher;
    this.allowLocal = allowLocal;
  }
  async list() {
    return {
      providers: (await this.vault.read("providers", [])).map(publicProvider),
    };
  }
  async get(id) {
    const provider = (await this.vault.read("providers", [])).find(
      (item) => item.id === id,
    );
    if (!provider) throw new Error("API 接入已删除，请重新选择。");
    return provider;
  }
  save(input) {
    return this.vault.update("providers", [], (list) => {
      const old = list.find((item) => item.id === input.id);
      const name = String(input.name || "").trim();
      if (!name || name.length > 40)
        throw new Error("接入名称需要在 1 到 40 字之间。");
      if (!["openai", "anthropic", "responses"].includes(input.kind))
        throw new Error("接入协议无效。");
      if(input.engine!==undefined&&!['api','claude-code'].includes(input.engine))throw new Error('请求引擎无效。');
      if(input.engine==='claude-code'&&input.kind!=='anthropic')throw new Error('Claude Code 引擎需要选择 Claude 协议。');
      const apiKey = input.apiKey?.trim() || old?.apiKey || "";
      if (apiKey.length > 800 || /\s/.test(apiKey))
        throw new Error("请填写有效的 API Key。");
      const models = [
        ...new Set(
          (input.models || [])
            .map(String)
            .map((model) => model.trim())
            .filter(Boolean),
        ),
      ];
      if (
        !models.length ||
        models.length > 1000 ||
        models.some((model) => model.length > 200)
      )
        throw new Error("请填写有效的模型名称。");
      const modelSettings = Object.create(null);
      for (const model of models) {
        const caps = input.modelSettings?.[model];
        if (!caps) continue;
        const clean = {};
        for (const key of ["tools", "vision", "reasoning"])
          if (typeof caps[key] === "boolean") clean[key] = caps[key];
        for (const [key, min, max] of [
          ["context", 1000, 10000000],
          ["maxOutput", 256, 1000000],
        ])
          if (
            Number.isInteger(caps[key]) &&
            caps[key] >= min &&
            caps[key] <= max
          )
            clean[key] = caps[key];
        if (Array.isArray(caps.efforts))
          clean.efforts = [
            ...new Set(
              caps.efforts.filter(
                (value) =>
                  typeof value === "string" && /^[a-z_\d-]{1,24}$/i.test(value),
              ),
            ),
          ].slice(0, 8);
        modelSettings[model] = clean;
      }
      const provider = {
        id: old?.id || crypto.randomUUID(),
        name,
        kind: input.kind,
        baseUrl: normalizeBase(input.baseUrl, this.allowLocal),
        apiKey,
        models,
        modelSettings,
        ...((input.engine||old?.engine)?{engine:input.kind==='anthropic'?(input.engine||old.engine):'api'}:{}),
        ...((input.cacheTtl??old?.cacheTtl)==='1h'?{cacheTtl:'1h'}:{}),
      };
      if (old) list.splice(list.indexOf(old), 1, provider);
      else {
        if (list.length >= 50) throw new Error("最多保存 50 个接入。");
        list.push(provider);
      }
      return { provider: publicProvider(provider) };
    });
  }
  remove({ id }) {
    return this.vault.update("providers", [], (list) => {
      const at = list.findIndex((item) => item.id === id);
      if (at >= 0) list.splice(at, 1);
    });
  }
  async probe(input) {
    const old = input.id ? await this.get(input.id) : null;
    const provider = {
      ...input,
      apiKey: input.apiKey?.trim() || old?.apiKey,
      baseUrl: normalizeBase(input.baseUrl, this.allowLocal),
    };
    let response;
    try {
      response = await checkedFetch(this.fetch, endpoint(provider, "models"), {
        headers: headers(provider),
        signal: AbortSignal.timeout(45000),
      });
    } catch (error) {
      if (
        provider.kind !== "openai" ||
        /\/v\d+$/.test(provider.baseUrl) ||
        !/404/.test(error.message)
      )
        throw error;
      provider.baseUrl += "/v1";
      response = await checkedFetch(this.fetch, endpoint(provider, "models"), {
        headers: headers(provider),
        signal: AbortSignal.timeout(45000),
      });
    }
    const value = JSON.parse(
      (await limitedBody(response, 4 * 1024 * 1024)).toString("utf8"),
    );
    const models = [
      ...new Set(
        (value.data || value.models || [])
          .map((item) =>
            typeof item === "string" ? item : item.id || item.name,
          )
          .filter((item) => typeof item === "string")
          .map((item) => item.replace(/^models\//, ""))
          .filter((item) => item.length <= 200),
      ),
    ].sort();
    if (!models.length)
      throw new Error("服务商没有返回模型列表，可以手动添加模型名。");
    return { baseUrl: provider.baseUrl, models };
  }
  // 「OpenAI 兼容」接入的 GPT 型号：试探同一地址是否支持 Responses 协议（工具调用之间保留模型推理）。
  // 发一条最小请求（max_output_tokens 16，约几个 token 费用），结果按「接入 + 地址」缓存在本机，7 天内不重复试探。
  async responsesSupport({ id, model }) {
    const provider = await this.get(id);
    if (provider.kind !== "openai" || !/^(.*\/)?(gpt|o\d|codex|chatgpt)/i.test(String(model || "")))
      return { supported: false, reason: "not-applicable" };
    const key = provider.id + "|" + provider.baseUrl;
    const cache = await this.vault.read("responsesProbe", {});
    const hit = cache[key];
    if (hit && Date.now() - hit.at < 7 * 86400000) return { supported: hit.supported, cached: true };
    let supported;
    try {
      await checkedFetch(this.fetch, provider.baseUrl + "/responses", {
        method: "POST",
        headers: headers({ ...provider, kind: "responses" }, model),
        body: JSON.stringify({ model, input: "1", max_output_tokens: 16, store: false }),
        signal: AbortSignal.timeout(30000),
      });
      supported = true;
    } catch (error) {
      const text = String(error?.message || error);
      // 明确不支持：路径不存在 / 方法不允许 / 未实现 / 中转站声明不支持该接口
      if (/\b(404|405|501)\b|not\s*found|unsupported|not\s*support|invalid\s*url|不支持|无效的(请求)?路径/i.test(text)) supported = false;
      else return { supported: false, reason: "unknown", error: text.slice(0, 200) }; // 401/429/5xx/超时：不下结论、不缓存
    }
    await this.vault.update("responsesProbe", {}, (map) => { map[key] = { supported, at: Date.now() }; });
    return { supported };
  }
  // 复制一个 Responses 协议的接入（同地址、同 Key、同模型），原接入保持不变
  async cloneAsResponses({ id }) {
    const old = await this.get(id);
    const name = (old.name.slice(0, 28) + " · Responses").slice(0, 40);
    const existing = (await this.vault.read("providers", [])).find((item) => item.kind === "responses" && item.baseUrl === old.baseUrl && item.apiKey === old.apiKey);
    if (existing) return { provider: publicProvider(existing), existed: true };
    return this.save({ name, kind: "responses", baseUrl: old.baseUrl, apiKey: old.apiKey, models: old.models, modelSettings: old.modelSettings });
  }
  async image(input, signal) {
    const provider = await this.get(input.provider);
    if (!input.model || !input.prompt?.trim() || input.prompt.length > 4000)
      throw new Error("请填写模型与画图描述，描述最多 4000 字。");
    const sizes = [
      "1024x1024",
      "1152x1536",
      "1024x1536",
      "1008x1792",
      "1536x1152",
      "1536x1024",
      "1792x1008",
      "2016x864",
    ];
    if (
      !sizes.includes(input.size) ||
      !["auto", "low", "medium", "high"].includes(input.quality)
    )
      throw new Error("画图尺寸或质量无效。");
    const fields = {
      model: input.model,
      prompt: input.prompt,
      size: input.size,
      n: 1,
    };
    if (input.quality !== "auto") fields.quality = input.quality;
    let body,
      url,
      requestHeaders = headers(provider);
    if (input.image) {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields))
        form.append(key, String(value));
      const refs = (input.refs || []).slice(0, 3);
      for (const [i, source] of [input.image, ...refs].entries()) {
        const { bytes, mime } = imageData(source);
        form.append(
          refs.length ? "image[]" : "image",
          new Blob([bytes], { type: mime }),
          `image-${i}.${mime.split("/")[1]}`,
        );
      }
      if (input.mask) {
        const { bytes, mime } = imageData(input.mask);
        if (mime !== "image/png")
          throw new Error("局部编辑蒙版需要 PNG 格式。");
        form.append("mask", new Blob([bytes], { type: mime }), "mask.png");
      }
      delete requestHeaders["Content-Type"];
      body = form;
      url = provider.baseUrl + "/images/edits";
    } else {
      body = JSON.stringify(fields);
      url = provider.baseUrl + "/images/generations";
    }
    const response = await checkedFetch(this.fetch, url, {
      method: "POST",
      headers: requestHeaders,
      body,
      signal,
    });
    const value = JSON.parse(
      (await limitedBody(response, 44 * 1024 * 1024)).toString("utf8"),
    );
    const image = value.data?.[0];
    let bytes;
    if (image?.b64_json) {
      if (image.b64_json.length > 42000000) throw new Error("图片超过 30 MB。");
      bytes = Buffer.from(image.b64_json, "base64");
    } else if (image?.url && /^https:\/\//.test(image.url)) {
      const downloaded = await checkedFetch(this.fetch, image.url, { signal });
      bytes = await limitedBody(downloaded, 30 * 1024 * 1024);
    } else throw new Error("服务商没有返回图片。");
    return {
      image: `data:${sniffImage(bytes)};base64,${bytes.toString("base64")}`,
      revised: image.revised_prompt,
    };
  }
}
module.exports = { Providers, hint };
