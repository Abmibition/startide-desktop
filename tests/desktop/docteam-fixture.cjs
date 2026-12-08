const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Vault } = require("../../desktop/vault.cjs");
const { Providers } = require("../../desktop/providers.cjs");
const { Extensions } = require("../../desktop/extensions.cjs");
const { McpManager } = require("../../desktop/mcp.cjs");
const { Workspaces } = require("../../desktop/workspace.cjs");
const { Ai } = require("../../desktop/ai.cjs");

const messages = [{ role: "system", content: "固定提示" }, { role: "user", content: "普通对话" }];
const provider = (id, kind, extra = {}) => ({ id, kind, baseUrl: "https://" + id + "-domain.invalid/v1", apiKey: id + "-key", ...extra });
function answer(text = "ok") {
  return Response.json({ choices: [{ message: { content: text } }], content: [{ type: "text", text }], output_text: text });
}
function toolCall(name, args, id = "call") {
  return Response.json({ choices: [{ message: { tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
}
async function fixture(t, { records = [provider("main", "openai")], reply = () => answer(), data, onEvent, withWorkspace = false } = {}) {
  if (!data) {
    data = await fs.mkdtemp(path.join(__dirname, "..", "..", "..", "startide-test-docteam-"));
    t.after(() => fs.rm(data, { recursive: true, force: true }));
  }
  const vault = await new Vault(path.join(data, "vault"), (b) => b, (b) => b).initialize();
  await vault.write("providers", records);
  const posts = [], events = [], runs = new Map();
  const fetcher = async (url, init) => {
    const post = { url, raw: init.body, body: JSON.parse(init.body), headers: init.headers, signal: init.signal };
    posts.push(post);
    return reply(post, posts);
  };
  const emit = (name, event) => {
    events.push({ name, event });
    onEvent?.(name, event, mcp);
    if (name === "stream" && (event.done || event.error)) runs.get(event.id)?.(event);
  };
  const providers = new Providers(vault, fetcher);
  const workspaces = withWorkspace ? new Workspaces(vault) : undefined;
  let workspace;
  if (workspaces) {
    const root = path.join(data,"project");
    await fs.mkdir(root,{recursive:true});
    ({workspace} = await workspaces.add(root));
  }
  const extensions = new Extensions({ vault, providers, data, fetcher, emit, workspaces, getAi: () => ai, getMcp: () => mcp });
  const mcp = new McpManager({ vault, extensions, workspaces, runtime: {}, emit });
  const ai = new Ai({ providers, fetcher, mcp, workspaces, emit });
  const signal = new AbortController().signal;
  return {
    vault, extensions, mcp, ai, events, posts, data, workspaces, workspace, api: extensions.handlers(),
    async run(ext, model = "gpt-5.4", input = {}) {
      const id = "run-" + events.length;
      const done = new Promise((resolve) => runs.set(id, resolve));
      await ai.start({ id, chatId: "chat", provider: "main", body: { model, messages }, ext, ...input });
      const end = await done;
      runs.delete(id);
      assert.equal(end.error, undefined);
      return end;
    },
    async call(context, name, args, callId = "fixture-call") {
      const tool = (await mcp.available(signal, context)).find((tool) => tool.name === name);
      assert.ok(tool, name);
      return mcp.call(tool, args, { context, callId, requestId: "fixture", signal });
    },
  };
}
module.exports = { fixture, provider, answer, toolCall };
