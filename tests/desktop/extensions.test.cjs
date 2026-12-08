const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Vault } = require("../../desktop/vault.cjs");
const { McpManager } = require("../../desktop/mcp.cjs");
const { Extensions, sanitizeExt, GROUP_IDS } = require("../../desktop/extensions.cjs");

async function vault(t) {
  const directory = await fs.mkdtemp(path.join(__dirname, "..", "..", "..", "startide-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return new Vault(directory, (bytes) => bytes, (bytes) => bytes).initialize();
}

test("插槽：五个工具组都已注册，空搭配和空文档列表不提供工具", () => {
  assert.deepEqual(GROUP_IDS, ["__doc__", "__team__", "__phone__", "__hw__", "__media__"]);
  const extensions = new Extensions({});
  assert.deepEqual(extensions.tools({ ext: { team: {}, autodebug: {}, docs: [] }, workspace: { path: "x" } }), []);
  assert.deepEqual(extensions.notes({}, []), []);
});

test("插槽：界面传来的扩展参数只接受普通对象，过大的拒绝", () => {
  assert.deepEqual(sanitizeExt(null), {});
  assert.deepEqual(sanitizeExt([1, 2]), {});
  assert.deepEqual(sanitizeExt({ team: { main: "a/b" } }), { team: { main: "a/b" } });
  assert.throws(() => sanitizeExt({ blob: "x".repeat(300_000) }), /过大/);
});

test("插槽：工具组经 McpManager 列出、按组的 decision 放行、调用结果原样返回", async (t) => {
  const calls = [];
  const fake = {
    has: (id) => id === "__fake__",
    name: () => "测试组",
    tools: (context) => (context.ext?.on ? [{ name: "fake_echo", alias: "fake_echo", serverId: "__fake__", serverName: "测试组", inputSchema: { type: "object", properties: {} } }] : []),
    decision: async () => "allow",
    call: async (tool, args, ctx) => { calls.push({ name: tool.name, args, hasSignal: !!ctx.signal }); return { content: [{ type: "text", text: "ok:" + args.v }] }; },
    notes: () => [],
  };
  const events = [];
  const mcp = new McpManager({ vault: await vault(t), directory: "", runtime: {}, fetcher: fetch, emit: (name, value) => events.push([name, value]), extensions: fake });
  assert.equal((await mcp.available(AbortSignal.timeout(1000), { ext: {} })).length, 0);
  const tools = await mcp.available(AbortSignal.timeout(1000), { ext: { on: true } });
  assert.equal(tools.length, 1);
  const result = await mcp.call(tools[0], { v: 7 }, { requestId: "r", callId: "c", signal: AbortSignal.timeout(1000), context: { mode: "workspace" } });
  assert.equal(result.content[0].text, "ok:7");
  assert.deepEqual(calls, [{ name: "fake_echo", args: { v: 7 }, hasSignal: true }]);
  assert.ok(events.some(([name, value]) => name === "stream" && value.tool?.server === "测试组" && value.tool?.status === "done"));
  assert.ok(!events.some(([name]) => name === "toolApproval"), "decision 为 allow 时不应弹批准");
});

test("插槽：各组的界面接口必须带组前缀，事件会转给各组且某组出错不影响其他组", () => {
  const extensions = new Extensions({});
  for (const name of ["team.presets", "team.savePreset", "team.deletePreset", "team.probeTools", "doc.store", "doc.list", "doc.page", "doc.setMode", "doc.remove"])
    assert.equal(typeof extensions.handlers()[name], "function", name);
  const seen = [];
  extensions.groups.get("__phone__").instance = { handlers: () => ({ "phone.pair": () => "ok" }), onEvent: (event) => seen.push(event) };
  extensions.groups.get("__doc__").instance = { onEvent: () => { throw new Error("坏了"); } };
  assert.equal(extensions.handlers()["phone.pair"](), "ok");
  extensions.onEvent("stream", {});
  assert.deepEqual(seen, ["stream"]);
  extensions.groups.get("__team__").instance = { handlers: () => ({ "pair": () => 1 }) };
  assert.throws(() => extensions.handlers(), /必须以 team\. 开头/);
});
