const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Vault } = require("../../desktop/vault.cjs");
const { Providers } = require("../../desktop/providers.cjs");

async function setup(t, respond) {
  const directory = await fs.mkdtemp(path.join(__dirname, "..", "..", "..", "startide-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const vault = await new Vault(directory, (b) => b, (b) => b).initialize();
  const calls = [];
  const fetcher = async (url, init) => { calls.push({ url, body: init.body && JSON.parse(init.body) }); return respond(url, init); };
  const providers = new Providers(vault, fetcher);
  const { provider } = await providers.save({ name: "中转", kind: "openai", baseUrl: "https://relay.example/v1", apiKey: "sk-test", models: ["gpt-6.1-sol", "deepseek-v4"] });
  return { providers, provider, calls };
}
const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

test("支持 Responses：发最小请求并缓存，7 天内不重复试探", async (t) => {
  const { providers, provider, calls } = await setup(t, () => json(200, { id: "resp_1", output: [] }));
  assert.deepEqual(await providers.responsesSupport({ id: provider.id, model: "gpt-6.1-sol" }), { supported: true });
  assert.equal(calls[0].url, "https://relay.example/v1/responses");
  assert.equal(calls[0].body.max_output_tokens, 16);
  assert.deepEqual(await providers.responsesSupport({ id: provider.id, model: "gpt-6.1-sol" }), { supported: true, cached: true });
  assert.equal(calls.length, 1);
});

test("404 判为不支持并缓存；401 不下结论、不缓存", async (t) => {
  const a = await setup(t, () => json(404, { error: { message: "Invalid URL (POST /v1/responses)" } }));
  assert.equal((await a.providers.responsesSupport({ id: a.provider.id, model: "gpt-6.1-sol" })).supported, false);
  assert.equal((await a.providers.responsesSupport({ id: a.provider.id, model: "gpt-6.1-sol" })).cached, true);
  const b = await setup(t, () => json(401, { error: { message: "invalid api key" } }));
  const result = await b.providers.responsesSupport({ id: b.provider.id, model: "gpt-6.1-sol" });
  assert.equal(result.reason, "unknown");
  await b.providers.responsesSupport({ id: b.provider.id, model: "gpt-6.1-sol" });
  assert.equal(b.calls.length, 2);
});

test("非 GPT 型号不试探", async (t) => {
  const { providers, provider, calls } = await setup(t, () => json(200, {}));
  assert.equal((await providers.responsesSupport({ id: provider.id, model: "deepseek-v4" })).reason, "not-applicable");
  assert.equal(calls.length, 0);
});

test("复制成 Responses 接入：原接入不变，重复点击复用同一个", async (t) => {
  const { providers, provider } = await setup(t, () => json(200, {}));
  const first = await providers.cloneAsResponses({ id: provider.id });
  assert.equal(first.provider.kind, "responses");
  assert.equal(first.provider.baseUrl, "https://relay.example/v1");
  assert.deepEqual(first.provider.models, ["gpt-6.1-sol", "deepseek-v4"]);
  assert.equal((await providers.get(first.provider.id)).apiKey, "sk-test");
  assert.equal((await providers.get(provider.id)).kind, "openai");
  const again = await providers.cloneAsResponses({ id: provider.id });
  assert.equal(again.existed, true);
  assert.equal(again.provider.id, first.provider.id);
  assert.equal((await providers.list()).providers.length, 2);
});
