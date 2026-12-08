const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Vault } = require("../../desktop/vault.cjs");
const { Providers } = require("../../desktop/providers.cjs");
const { normalizeBase, endpoint } = require("../../desktop/network.cjs");
const { requestBody, readSse, Ai } = require("../../desktop/ai.cjs");
const { McpManager } = require("../../desktop/mcp.cjs");
const { Search } = require("../../desktop/search.cjs");
const { headers } = require("../../desktop/network.cjs");
async function temporary(t) {
  const directory = await fs.mkdtemp(
    path.join(__dirname, "..", "..", "..", "startide-test-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}
async function vault(t) {
  return new Vault(
    await temporary(t),
    (bytes) => bytes,
    (bytes) => bytes,
  ).initialize();
}
const chat = (id, content) => ({
  id,
  title: content,
  messages: [{ id: id + "-m", role: "user", content }],
  updatedAt: 1,
});

test("encrypted history commits support updates, deletion, concurrent reads and restart", async (t) => {
  const store = await vault(t);
  await store.saveChats({
    chats: [chat("a", "first-secret"), chat("b", "second-secret")],
    removed: [],
    order: ["a", "b"],
  });
  await Promise.all([
    store.history(),
    store.saveChats({
      chats: [chat("b", "changed-secret")],
      removed: ["a"],
      order: ["b"],
    }),
    store.history(),
  ]);
  assert.deepEqual(
    (await store.history()).chats.map((item) => item.title),
    ["changed-secret"],
  );
  const restored = await new Vault(
    store.directory,
    (bytes) => bytes,
    (bytes) => bytes,
  ).initialize();
  assert.equal((await restored.history()).chats[0].title, "changed-secret");
  for (const name of await fs.readdir(store.directory))
    if (name.endsWith(".vault"))
      assert.equal(
        (await fs.readFile(path.join(store.directory, name))).includes(
          "changed-secret",
        ),
        false,
      );
  await assert.rejects(
    store.saveChats({ chats: [], removed: [], order: ["missing"] }),
  );
  assert.equal((await store.history()).chats.length, 1);
});
test("tampered ciphertext produces a read error", async (t) => {
  const store = await vault(t);
  await store.write("providers", [{ apiKey: "secret-value" }]);
  const file = path.join(store.directory, "providers.vault");
  const bytes = await fs.readFile(file);
  bytes[bytes.length - 1] ^= 1;
  await fs.writeFile(file, bytes);
  await assert.rejects(store.read("providers", []));
});
test("provider saves preserve keys, hide credentials and normalize endpoints", async (t) => {
  const service = new Providers(await vault(t), fetch);
  const { provider } = await service.save({
    name: "自选接入",
    kind: "anthropic",
    baseUrl: "https://example.com/v1/messages",
    apiKey: "secret-test-key",
    models: ["claude-test"],
  });
  assert.equal(provider.apiKey, undefined);
  assert.equal(provider.baseUrl, "https://example.com/v1");
  assert.equal(endpoint(provider), "https://example.com/v1/messages");
  assert.equal(endpoint(provider, "models"), "https://example.com/v1/models");
  await service.save({ ...provider, name: "新名称", apiKey: "" });
  assert.equal((await service.get(provider.id)).apiKey, "secret-test-key");
  assert.throws(() => normalizeBase("https://example.com?key=secret"));
  assert.throws(() => normalizeBase("http://example.com"));
});
test("MCP JSON import validates all entries before committing", async (t) => {
  const manager = new McpManager({
    vault: await vault(t),
    directory: await temporary(t),
    runtime: {},
    fetcher: fetch,
    emit() {},
    chooseFolder() {},
  });
  const good = {
    name: "valid",
    transport: "http",
    url: "https://example.com/mcp",
  };
  await assert.rejects(
    manager.import({ servers: [good, { ...good, url: "file:///secret" }] }),
  );
  assert.equal((await manager.list()).servers.length, 0);
  await manager.import({
    servers: [
      {
        ...good,
        headers: { Authorization: "Bearer secret-test" },
        enabled: true,
      },
    ],
  });
  const list = await manager.list();
  assert.equal(list.servers[0].enabled, false);
  assert.equal(list.servers[0].headers.Authorization, "已保存");
});
test("all three protocols carry tools and tool results with matching call IDs", () => {
  const source = {
    model: "test",
    messages: [
      { role: "system", content: "规则" },
      { role: "user", content: "读文件" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: "call1",
            type: "function",
            function: { name: "read", arguments: '{"path":"a.txt"}' },
          },
        ],
      },
      { role: "tool", tool_call_id: "call1", content: "file contents" },
    ],
  };
  const tools = [
    {
      alias: "read",
      serverName: "file",
      description: "read file",
      inputSchema: { type: "object", properties: { path: { type: "string" } } },
    },
  ];
  const openai = requestBody({ kind: "openai" }, source, tools);
  assert.equal(openai.tools[0].function.name, "read");
  assert.equal(openai.messages.at(-1).tool_call_id, "call1");
  const anthropic = requestBody({ kind: "anthropic" }, source, tools);
  assert.equal(anthropic.tools[0].name, "read");
  assert.equal(anthropic.messages.at(-1).content[0].tool_use_id, "call1");
  const responses = requestBody({ kind: "responses" }, source, tools);
  assert.equal(responses.tools[0].name, "read");
  assert.equal(responses.input.at(-1).type, "function_call_output");
  assert.equal(responses.input.at(-1).call_id, "call1");
});
test("SSE accepts fragmented UTF-8 and detects an incomplete stream", async () => {
  const bytes = new TextEncoder().encode(
    'data: {"choices":[{"delta":{"content":"小猫"}}]}\r\n\r\ndata: [DONE]\n\n',
  );
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    },
  });
  const received = [];
  await readSse(
    new Response(stream),
    (value) => received.push(value),
    new AbortController().signal,
  );
  assert.equal(received[0].choices[0].delta.content, "小猫");
  await assert.rejects(
    readSse(
      new Response('data: {"choices":[]}\n\n'),
      () => {},
      new AbortController().signal,
    ),
    /提前结束/,
  );
});
for (const kind of ["openai", "anthropic", "responses"])
  test(`${kind} performs a complete model-tool-model loop`, async () => {
    const events = [],
      bodies = [];
    let turn = 0;
    const provider = {
      kind,
      baseUrl: "https://fixture.example/v1",
      apiKey: "fake",
    };
    const tool = {
      alias: "read",
      name: "read",
      serverName: "fixture",
      serverId: "s",
      inputSchema: { type: "object" },
      description: "read",
    };
    const first =
      kind === "openai"
        ? {
            choices: [
              {
                message: {
                  content: "",
                  tool_calls: [
                    {
                      id: "c1",
                      type: "function",
                      function: { name: "read", arguments: "{}" },
                    },
                  ],
                },
              },
            ],
          }
        : kind === "anthropic"
          ? {
              content: [
                { type: "tool_use", id: "c1", name: "read", input: {} },
              ],
            }
          : {
              output: [
                {
                  type: "reasoning",
                  id: "r1",
                  encrypted_content: "reasoning-ciphertext",
                },
                {
                  type: "function_call",
                  call_id: "c1",
                  name: "read",
                  arguments: "{}",
                },
              ],
            };
    const second =
      kind === "openai"
        ? { choices: [{ message: { content: "工具返回了实际内容" } }] }
        : kind === "anthropic"
          ? { content: [{ type: "text", text: "工具返回了实际内容" }] }
          : { output_text: "工具返回了实际内容" };
    const finished = new Promise((resolve) => {
      const ai = new Ai({
        providers: { get: async () => provider },
        fetcher: async (_, init) => {
          bodies.push(JSON.parse(init.body));
          return new Response(JSON.stringify(turn++ ? second : first), {
            headers: { "Content-Type": "application/json" },
          });
        },
        mcp: {
          available: async () => [tool],
          call: async () => ({
            content: [{ type: "text", text: "actual file" }],
          }),
        },
        emit(event, value) {
          events.push(value);
          if (value.done || value.error) resolve();
        },
      });
      void ai.start({
        id: "test",
        provider: "p",
        body: { model: "model", messages: [{ role: "user", content: "read" }] },
      });
    });
    await finished;
    assert.equal(bodies.length, 2);
    assert.equal(events.at(-1).done, true);
    assert.match(JSON.stringify(bodies[1]), /actual file/);
    if (kind === "responses")
      assert.match(JSON.stringify(bodies[1].input), /reasoning-ciphertext/);
  });

test(
  "SSE terminal event ends a connection that stays open",
  { timeout: 1500 },
  async () => {
    let cancelled = false;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'data: {"choices":[{"delta":{"content":"done"},"finish_reason":"stop"}]}\n\n',
          ),
        );
      },
      cancel() {
        cancelled = true;
      },
    });
    await readSse(new Response(stream), () => {}, new AbortController().signal);
    assert.equal(cancelled, true);
  },
);

test("keyless providers save and probe without an authorization header", async (t) => {
  const service = new Providers(await vault(t), async (_, init) => {
    assert.equal(init.headers.Authorization, undefined);
    return new Response(JSON.stringify({ data: [{ id: "free-model" }] }));
  });
  const { provider } = await service.save({
    name: "免 Key 接口",
    kind: "openai",
    baseUrl: "https://example.com/v1",
    models: ["free-model"],
  });
  assert.equal(provider.keyHint, "");
  assert.equal((await service.get(provider.id)).apiKey, "");
  const probed = await service.probe({
    kind: "openai",
    baseUrl: "https://example.com/v1",
  });
  assert.deepEqual(probed.models, ["free-model"]);
  assert.equal(
    headers({ kind: "anthropic", apiKey: "" })["x-api-key"],
    undefined,
  );
});
test("reset search configuration falls back to Bing", async (t) => {
  const store = await vault(t);
  await store.write("search", null);
  const service = new Search(store, async (url) => {
    if (url.startsWith("https://cn.bing.com/search"))
      return new Response(
        '<li class="b_algo"><h2><a href="https://example.com/test">搜索标题</a></h2><p>默认搜索摘要</p></li>',
      );
    return new Response("plain text", {
      headers: { "content-type": "text/plain" },
    });
  });
  const result = await service.run({ query: "恢复默认" });
  assert.equal(result.hits[0].title, "搜索标题");
});
const BING_HIT = '<li class="b_algo"><h2><a href="https://example.com/cn">必应结果</a></h2><p>必应摘要</p></li>';
const DDG_HTML = '<div class="results"><div class="result results_links result--ad"><a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_domain=x">广告</a><a class="result__snippet" href="#">广告词</a></div>' +
  '<div class="result results_links results_links_deep web-result "><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fddg%3Fa%3D1&amp;rut=abc">DDG <b>结果</b></a></h2><a class="result__snippet" href="#">DDG 摘要 &#x27;引号&#x27;</a></div></div>';
const plain = () => new Response("plain text", { headers: { "content-type": "text/plain" } });
const html = (body) => new Response(body, { headers: { "content-type": "text/html" } });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const provider = (id, kind, baseUrl, extra = {}) => ({ id, name: id, kind, baseUrl, apiKey: "sk-" + id, models: ["m"], ...extra });
const CLAUDE_ANSWER = {
  content: [
    { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "q" } },
    { type: "web_search_tool_result", tool_use_id: "s1", content: [
      { type: "web_search_result", url: "https://example.com/a", title: "结果 A", page_age: "2026-11-01", encrypted_content: "x" },
      { type: "web_search_result", url: "https://example.com/b", title: "结果 B", encrypted_content: "x" },
      { type: "web_search_result", url: "https://example.com/a", title: "重复 A" },
    ] },
    { type: "text", text: "影响因子约 4.5。", citations: [{ type: "web_search_result_location", url: "https://example.com/b", cited_text: "B 的<b>摘录</b>" }] },
  ],
};
test("native search: a Claude-protocol API provider searches through its own endpoint and model, like Claude Code", async (t) => {
  const store = await vault(t);
  await store.write("providers", [provider("relay", "anthropic", "https://relay.example")]);
  let request;
  const service = new Search(store, async (url, init) => {
    if (url === "https://relay.example/v1/messages") { request = init; return json(CLAUDE_ANSWER); }
    if (url.includes("bing.com") || url.includes("duckduckgo")) throw new Error("不应走免费搜索");
    return plain();
  });
  const result = await service.run({ query: "IEEE Sensors Journal", via: { provider: "relay", model: "claude-x" } });
  const body = JSON.parse(request.body);
  assert.equal(request.headers["x-api-key"], "sk-relay");
  assert.equal(body.model, "claude-x");
  assert.match(body.system, /Search once/);
  assert.equal(body.messages[0].content, "Perform a web search for the query: IEEE Sensors Journal");
  assert.deepEqual(body.tools, [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }]);
  assert.deepEqual(body.tool_choice, { type: "tool", name: "web_search" });
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.deepEqual(result.hits.map((hit) => hit.url), ["https://example.com/a", "https://example.com/b"]);
  assert.equal(result.hits[0].snippet, "（2026-11-01）");
  assert.equal(result.hits[1].snippet, "B 的 摘录");
  assert.equal(result.summary, "影响因子约 4.5。");
  assert.equal(result.source, "relay · claude-x");
});
test("native search: a DeepSeek chat provider searches through DeepSeek's Claude-compatible endpoint with the chat model", async (t) => {
  const store = await vault(t);
  await store.write("providers", [provider("ds", "openai", "https://api.deepseek.com/v1")]);
  let request;
  const service = new Search(store, async (url, init) => {
    if (url === "https://api.deepseek.com/anthropic/v1/messages") {
      request = init;
      return json({ content: [{ type: "web_search_tool_result", tool_use_id: "s", content: [{ type: "web_search_result", url: "https://example.com/d", title: "D", snippet: "DeepSeek 自带摘要" }] }] });
    }
    return plain();
  });
  const result = await service.run({ query: "猪肉新鲜度", via: { provider: "ds", model: "deepseek-flash" } });
  assert.equal(JSON.parse(request.body).model, "deepseek-flash");
  assert.equal(request.headers["x-api-key"], "sk-ds");
  assert.equal(result.hits[0].snippet, "DeepSeek 自带摘要");
});
test("native search: a Responses provider uses the web_search tool and reads citations and sources from the stream", async (t) => {
  const store = await vault(t);
  await store.write("providers", [provider("gpt", "responses", "https://gpt.example/v1")]);
  let request;
  const completed = { type: "response.completed", response: { output: [
    { type: "web_search_call", action: { type: "search", sources: [{ type: "url", url: "https://example.com/s1" }, { type: "url", url: "https://example.com/c" }] } },
    { type: "message", content: [{ type: "output_text", text: "Impact factor is 4.5 per IEEE.", annotations: [{ type: "url_citation", url: "https://example.com/c", title: "C 标题", start_index: 0, end_index: 22 }] }] },
  ] } };
  const service = new Search(store, async (url, init) => {
    if (url === "https://gpt.example/v1/responses") {
      request = init;
      return new Response("event: response.created\ndata: {\"type\":\"response.created\"}\n\nevent: response.completed\ndata: " + JSON.stringify(completed) + "\n\n", { headers: { "content-type": "text/event-stream" } });
    }
    return plain();
  });
  const result = await service.run({ query: "impact factor", via: { provider: "gpt", model: "gpt-x" } });
  const body = JSON.parse(request.body);
  assert.equal(request.headers.Authorization, "Bearer sk-gpt");
  assert.deepEqual(body.tools, [{ type: "web_search" }]);
  assert.equal(body.tool_choice, "required");
  assert.equal(body.stream, true);
  assert.deepEqual(result.hits.map((hit) => [hit.url, hit.title, hit.snippet]), [["https://example.com/c", "C 标题", "Impact factor is 4.5 p"], ["https://example.com/s1", "example.com", ""]]);
  assert.equal(result.summary, "Impact factor is 4.5 per IEEE.");
});
test("Claude Code engine providers, plain OpenAI-compatible providers and searches without a chat use free search", async (t) => {
  const store = await vault(t);
  await store.write("providers", [provider("cub", "anthropic", "https://api.cubence.ai"), provider("sub", "anthropic", "https://sub.example", { engine: "claude-code" }), provider("plain", "openai", "https://example.org/v1")]);
  const service = new Search(store, async (url) => {
    if (url.startsWith("https://cn.bing.com/search")) return html(BING_HIT);
    if (!url.startsWith("https://example.com/")) throw new Error("不应请求 " + url);
    return plain();
  });
  for (const via of [{ provider: "cub", model: "claude-x" }, { provider: "sub", model: "claude-x" }, { provider: "plain", model: "gpt-x" }, undefined])
    assert.equal((await service.run({ query: "免费", via })).hits[0].url, "https://example.com/cn");
});
test("native search failure falls back to free search, is not retried for 10 minutes, and a rejected forced tool call is retried unforced", async (t) => {
  const store = await vault(t);
  await store.write("providers", [provider("relay", "anthropic", "https://relay.example")]);
  const native = [];
  let freeDown = false;
  const service = new Search(store, async (url, init) => {
    if (url === "https://relay.example/v1/messages") {
      const body = JSON.parse(init.body);
      native.push(!!body.tool_choice);
      return body.tool_choice ? json({ error: { message: "tool_choice unsupported" } }, 400) : json({ error: { message: "upstream down" } }, 502);
    }
    if (url.startsWith("https://cn.bing.com/search")) return freeDown ? json({}, 503) : html(BING_HIT);
    if (url.startsWith("https://html.duckduckgo.com/")) return json({}, 503);
    return plain();
  });
  const via = { provider: "relay", model: "claude-x" };
  assert.equal((await service.run({ query: "回退", via })).hits[0].url, "https://example.com/cn");
  assert.deepEqual(native, [true, false]);
  assert.equal((await service.run({ query: "回退", via })).hits[0].url, "https://example.com/cn");
  assert.deepEqual(native, [true, false]);
  service.nativeDown.clear();
  freeDown = true;
  await assert.rejects(service.run({ query: "回退", via }), /模型自带搜索失败.*必应搜索失败.*DuckDuckGo 也失败/);
});
test("Bing redirected to its homepage (overseas exit) falls back to DuckDuckGo: ads skipped, real links decoded", async (t) => {
  const store = await vault(t);
  for (const redirect of [
    async () => new Response(null, { status: 301, headers: { location: "https://www.bing.com/?q=x&mkt=zh-CN" } }),
    async () => { throw new Error("Redirect was cancelled"); },
  ]) {
    const service = new Search(store, async (url, init) => {
      if (url.startsWith("https://cn.bing.com/search")) { assert.equal(init.redirect, "manual"); return redirect(); }
      if (url.startsWith("https://html.duckduckgo.com/html/?q=Food%20Chemistry")) return html(DDG_HTML);
      return plain();
    });
    const { hits } = await service.run({ query: "Food Chemistry" });
    assert.deepEqual(hits, [{ title: "DDG 结果", url: "https://example.com/ddg?a=1", snippet: "DDG 摘要 '引号'" }]);
  }
});
test("an explicitly chosen search service is used even when the chat model could search natively", async (t) => {
  const store = await vault(t);
  await store.write("providers", [provider("relay", "anthropic", "https://relay.example")]);
  await store.write("search", { kind: "tavily", apiKey: "tv-key", count: 5, baseUrl: "" });
  const service = new Search(store, async (url) => {
    if (url === "https://api.tavily.com/search") return json({ results: [{ title: "T", url: "https://example.com/t", content: "tavily" }] });
    if (url.startsWith("https://relay.example/")) throw new Error("不应原生搜索");
    return plain();
  });
  assert.equal((await service.run({ query: "指定服务", via: { provider: "relay", model: "claude-x" } })).hits[0].url, "https://example.com/t");
});
test("Anthropic requests mark prompt-cache breakpoints on tools, system and the last message", () => {
  const tools = [
    { alias: "a", serverName: "s", description: "a", inputSchema: { type: "object" } },
    { alias: "b", serverName: "s", description: "b", inputSchema: { type: "object" } },
  ];
  const kept = [{ type: "text", text: "上一轮" }];
  const source = { model: "claude-x", messages: [
    { role: "system", content: "规则" },
    { role: "assistant", content: "x", _anthropicContent: kept },
    { role: "user", content: "问题" },
    { role: "assistant", content: "", _anthropicContent: [{ type: "thinking", thinking: "t", signature: "s" }, { type: "tool_use", id: "c1", name: "a", input: {} }] },
    { role: "tool", tool_call_id: "c1", content: "结果" },
  ] };
  const body = requestBody({ kind: "anthropic" }, source, tools);
  assert.deepEqual(body.system, [{ type: "text", text: "规则", cache_control: { type: "ephemeral" } }]);
  assert.equal(body.tools[0].cache_control, undefined);
  assert.deepEqual(body.tools[1].cache_control, { type: "ephemeral" });
  assert.deepEqual(body.messages.at(-1).content.at(-1).cache_control, { type: "ephemeral" });
  const marks = JSON.stringify(body).split('"cache_control"').length - 1;
  assert.equal(marks, 3);
  assert.equal(kept[0].cache_control, undefined);
});
test("OpenAI-compatible requests: Claude gets cache breakpoints, GPT gets a stable prompt_cache_key, others untouched", () => {
  const messages = [{ role: "system", content: "规则" }, { role: "user", content: "第一问" }, { role: "assistant", content: "答" }, { role: "tool", tool_call_id: "c", content: "结果" }];
  const claude = requestBody({ kind: "openai" }, { model: "anthropic/claude-opus-5-5", messages });
  assert.deepEqual(claude.messages[0].content, [{ type: "text", text: "规则", cache_control: { type: "ephemeral" } }]);
  assert.deepEqual(claude.messages.at(-1).content, [{ type: "text", text: "结果", cache_control: { type: "ephemeral" } }]);
  assert.equal(claude.prompt_cache_key, undefined);
  assert.equal(messages[0].content, "规则");
  const gpt1 = requestBody({ kind: "openai" }, { model: "gpt-5.4", messages });
  const gpt2 = requestBody({ kind: "openai" }, { model: "gpt-5.4", messages: [...messages, { role: "user", content: "再问" }] });
  assert.match(gpt1.prompt_cache_key, /^st-[0-9a-f]{32}$/);
  assert.equal(gpt1.prompt_cache_key, gpt2.prompt_cache_key);
  assert.ok(!JSON.stringify(gpt1).includes("cache_control"));
  assert.equal(requestBody({ kind: "responses" }, { model: "gpt-5.4", messages }).prompt_cache_key, gpt1.prompt_cache_key);
  const ds = requestBody({ kind: "openai" }, { model: "deepseek-chat", messages });
  assert.ok(!("prompt_cache_key" in ds) && !JSON.stringify(ds).includes("cache_control"));
  const glm = requestBody({ kind: "anthropic" }, { model: "glm-5", messages });
  assert.equal(glm.system, "规则");
});
function relayAi(reject, bodies, id) {
  return new Ai({
    providers: { get: async () => ({ id, kind: "anthropic", baseUrl: "https://example.test/v1", apiKey: "fake" }) },
    fetcher: async (_url, init) => {
      const body = JSON.parse(init.body); bodies.push(body);
      if (reject(body)) return new Response(JSON.stringify({ error: { message: "Invalid request. Please check the format and content of your request." } }), { status: 400, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ content: [{ type: "text", text: "好" }] }), { headers: { "content-type": "application/json" } });
    },
  });
}
const relayMessages = [{ role: "system", content: "规则" }, { role: "user", content: "你好" }];
test("cache-hint 400: first keep only the last-message breakpoint", async () => {
  const bodies = [];
  const ai = relayAi((body) => Array.isArray(body.system), bodies, "relay-system");
  assert.equal((await ai.complete({ provider: "relay-system", model: "claude-opus-5-5", messages: relayMessages })).text, "好");
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].system, "规则");
  assert.deepEqual(bodies[1].messages.at(-1).content.at(-1).cache_control, { type: "ephemeral" });
  await ai.complete({ provider: "relay-system", model: "claude-opus-5-5", messages: relayMessages });
  assert.equal(bodies.length, 3);
  assert.equal(JSON.stringify(bodies[2]).split('"cache_control"').length - 1, 1);
});
test("cache-hint 400: drop every hint when the relay rejects them all, and remember it", async () => {
  const bodies = [];
  const ai = relayAi((body) => JSON.stringify(body).includes("cache_control"), bodies, "relay-all");
  assert.equal((await ai.complete({ provider: "relay-all", model: "claude-opus-5-5", messages: relayMessages })).text, "好");
  assert.equal(bodies.length, 3);
  assert.ok(!JSON.stringify(bodies[2]).includes("cache_control"));
  await ai.complete({ provider: "relay-all", model: "claude-opus-5-5", messages: relayMessages });
  assert.equal(bodies.length, 4);
  assert.ok(!JSON.stringify(bodies[3]).includes("cache_control"));
});
test("an unrelated 400 is not retried forever", async () => {
  const bodies = [];
  const ai = relayAi(() => true, bodies, "relay-broken");
  await assert.rejects(ai.complete({ provider: "relay-broken", model: "claude-opus-5-5", messages: relayMessages }), /400/);
  assert.equal(bodies.length, 3);
});
test("provider errors with object-shaped bodies stay readable", async () => {
  const { responseError } = require("../../desktop/network.cjs");
  const make = (status, body) => responseError(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
  const a = await make(500, { error: { type: "api_error", code: "upstream_error" } });
  assert.ok(!a.message.includes("[object Object]"), a.message);
  assert.match(a.message, /服务商请求失败（500）/);
  assert.match(a.message, /api_error/);
  const b = await make(500, { error: { message: { detail: "上游超时" }, type: "new_api_error" } });
  assert.match(b.message, /上游超时/);
  assert.match(b.message, /new_api_error/);
  const c = await make(400, { error: { message: "Invalid request." } });
  assert.match(c.message, /Invalid request\./);
  assert.equal(c.status, 400);
  const d = await make(502, "<html><body>Bad gateway</body></html>");
  assert.match(d.message, /Bad gateway/);
  const e = await make(500, {});
  assert.equal(e.message, "服务商请求失败（500）");
});
