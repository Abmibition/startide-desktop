import { _electron as electron } from "playwright-core";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
const work = path.resolve("..", "desktop-verification-" + Date.now());
await mkdir(work, { recursive: true });
const wavFile = path.join(work, "speech-fixture.wav");
await new Promise((resolve, reject) => {
  const child = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-WindowStyle",
      "Hidden",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      path.resolve("desktop/speak.ps1"),
      "-OutputPath",
      wavFile,
    ],
    { windowsHide: true, stdio: ["pipe", "ignore", "inherit"] },
  );
  child.stdin.end(
    "你好，帮我拟一个周末的计划。星期六上午学习，下午运动，星期天和朋友去公园。",
    "utf8",
  );
  child.once("error", reject);
  child.once("exit", (code) =>
    code === 0 ? resolve() : reject(new Error("Chinese speech fixture failed")),
  );
});
const profile = path.join(work, "profile"),
  note = path.join(work, "周末计划.txt");
await writeFile(
  note,
  "验证口令 STAR-TIDE-731。周六上午学习，下午运动，周日与朋友去公园。",
);
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==";
const requests = [],
  results = [];
let sseConnection;
function mcpReply(message) {
  if (message.id === undefined) return null;
  const result =
    message.method === "initialize"
      ? {
          protocolVersion: "2025-11-25",
          capabilities: { tools: {} },
          serverInfo: { name: "HTTP fixture", version: "1" },
        }
      : message.method === "tools/list"
        ? {
            tools: [
              {
                name: "read_note",
                description: "读取验证文件",
                inputSchema: { type: "object", properties: {} },
              },
            ],
          }
        : message.method === "tools/call"
          ? { content: [{ type: "text", text: "远程工具实际返回 REMOTE-982" }] }
          : {};
  return { jsonrpc: "2.0", id: message.id, result };
}
const server = createServer(async (req, res) => {
  let bytes = [];
  for await (const chunk of req) bytes.push(chunk);
  const raw = Buffer.concat(bytes).toString();
  let body;
  try {
    body = JSON.parse(raw);
  } catch {}
  requests.push({
    url: req.url,
    method: req.method,
    body,
    contentType: req.headers["content-type"],
    bytes: Buffer.concat(bytes).length,
  });
  if (req.url === "/sse" && req.method === "GET") {
    sseConnection = res;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write("event: endpoint\ndata: /sse/messages\n\n");
    return;
  }
  if (req.url === "/sse/messages") {
    const reply = mcpReply(body);
    res.writeHead(202);
    res.end();
    if (reply)
      sseConnection?.write(
        "event: message\ndata: " + JSON.stringify(reply) + "\n\n",
      );
    return;
  }
  if (req.url === "/mcp") {
    if (req.method === "GET") {
      res.writeHead(405);
      res.end();
      return;
    }
    if (req.method === "DELETE") {
      res.writeHead(200);
      res.end("{}");
      return;
    }
    const reply = mcpReply(body);
    res.writeHead(reply ? 200 : 202, { "content-type": "application/json" });
    res.end(reply ? JSON.stringify(reply) : "");
    return;
  }
  if (req.url.endsWith("/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({ data: [{ id: "test-chat" }, { id: "test-image" }] }),
    );
    return;
  }
  if (req.url.includes("/images/")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: [{ b64_json: png }] }));
    return;
  }
  if (req.url.startsWith("/brave")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        web: {
          results: [
            {
              title: "本地搜索验证",
              url: "https://example.test/article",
              description: "搜索真实回包 SEARCH-382",
            },
          ],
        },
      }),
    );
    return;
  }
  const kind = req.url.endsWith("/messages")
    ? "anthropic"
    : req.url.endsWith("/responses")
      ? "responses"
      : "openai";
  const contents = JSON.stringify(body);
  let text =
    "周末计划\n\n周六上午学习，下午运动。周日去公园，晚上整理下周安排。";
  if (contents.includes("用不超过 12")) text = "周末安排";
  if (contents.includes("把我们到目前为止"))
    text =
      "- 保留事实 STAR-TIDE-731\n- 周六学习运动，周日去公园\n- 待办事项继续执行";
  const hasToolResult =
    kind === "anthropic"
      ? contents.includes("tool_result")
      : kind === "responses"
        ? contents.includes("function_call_output")
        : body?.messages?.some((message) => message.role === "tool");
  const shouldCall =
    contents.includes("读取文件") && body?.tools?.length && !hasToolResult;
  if (hasToolResult)
    text = contents.includes("用户拒绝")
      ? "已尊重你的决定，本次工具调用已取消。"
      : "已读取文件，验证口令 STAR-TIDE-731。";
  const alias =
    kind === "openai"
      ? body?.tools?.[0]?.function?.name
      : body?.tools?.[0]?.name;
  if (!body?.stream) {
    const value =
      kind === "anthropic"
        ? { content: [{ type: "text", text }] }
        : kind === "responses"
          ? { output_text: text }
          : { choices: [{ message: { content: text } }] };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (value) => res.write("data: " + JSON.stringify(value) + "\n\n");
  if (kind === "anthropic") {
    if (shouldCall) {
      send({
        type: "content_block_start",
        index: 0,
        content_block: {
          type: "tool_use",
          id: "c-" + Date.now(),
          name: alias,
          input: {},
        },
      });
      send({
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: "{}" },
      });
    } else {
      send({
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      });
      send({
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text },
      });
    }
    send({ type: "message_stop" });
  } else if (kind === "responses") {
    if (shouldCall) {
      const item = {
        type: "function_call",
        call_id: "c-" + Date.now(),
        name: alias,
        arguments: "{}",
      };
      send({
        type: "response.output_item.added",
        output_index: 0,
        item: { ...item, arguments: "" },
      });
      send({
        type: "response.function_call_arguments.delta",
        output_index: 0,
        delta: "{}",
      });
      send({ type: "response.output_item.done", output_index: 0, item });
    } else send({ type: "response.output_text.delta", delta: text });
    send({ type: "response.completed" });
  } else {
    if (shouldCall)
      send({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "c-" + Date.now(),
                  type: "function",
                  function: { name: alias, arguments: "{}" },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      });
    else
      send({ choices: [{ delta: { content: text }, finish_reason: "stop" }] });
    res.write("data: [DONE]\n\n");
  }
  res.end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const env = {
  ...process.env,
  STARTIDE_TEST: "1",
  STARTIDE_TEST_PROFILE: profile,
};
delete env.ELECTRON_RUN_AS_NODE;
let application;
try {
  application = await electron.launch(
    process.env.STARTIDE_TEST_EXE
      ? { executablePath: process.env.STARTIDE_TEST_EXE, env }
      : { args: ["."], cwd: process.cwd(), env },
  );
  await application.evaluate(({ session, net }, port) => {
    session.defaultSession.protocol.handle("https", async (request) => {
      const url = new URL(request.url);
      if (url.hostname === "fixtures.startide.test")
        return fetch("http://127.0.0.1:" + port + url.pathname + url.search, {
          method: request.method,
          headers: request.headers,
          body:
            request.method === "GET" ? undefined : await request.arrayBuffer(),
        });
      if (url.hostname === "api.search.brave.com")
        return fetch("http://127.0.0.1:" + port + "/brave");
      if (url.hostname === "example.test")
        return new Response(
          "<html><body>SEARCH-382 搜索页面内容</body></html>",
          { headers: { "content-type": "text/html" } },
        );
      return net.fetch(request, { bypassCustomProtocolHandlers: true });
    });
  }, port);
  const page = await application.firstWindow();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  const invoke = (method, input) =>
    page.evaluate(
      ({ method, input }) => window.startideDesktop.invoke(method, input),
      { method, input },
    );
  await page.getByRole("button", { name: "同意并继续" }).click();
  await page.locator(".desktop-welcome").waitFor();
  results.push("首次启动与用户协议");
  await page.locator(".desktop-sidebar .desktop-navigation").getByRole("button", { name: "API 接入",exact:true }).click();
  await page.getByRole("button",{name:"添加接入",exact:true}).click();
  await page.getByPlaceholder("比如：DeepSeek、公司中转").fill("验证接入");
  await page
    .getByPlaceholder("https://api.example.com/v1")
    .fill("https://fixtures.startide.test/v1");
  await page.getByPlaceholder("sk-...").fill("fake-test-key-731");
  await page.getByRole("button", { name: /获取模型/ }).click();
  await page.locator(".model-check-row").first().waitFor();
  assert.match(
    await page
      .locator(".model-check-row")
      .filter({ hasText: "test-chat" })
      .locator("button")
      .first()
      .getAttribute("class"),
    /on/,
  );
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.locator(".provider-page").getByRole("button",{name:"返回",exact:true}).click();
  await page.locator(".provider-page").waitFor({ state: "hidden" });
  results.push("界面添加 API 与获取模型");
  const providers = (await invoke("listProviders")).providers;
  const provider = providers[0];
  assert.equal(provider.apiKey, undefined);
  // 设置压缩测试所需的小窗口，仍走正式保存接口。
  await invoke("saveProvider", {
    ...provider,
    models: ["test-chat", "test-image"],
    modelSettings: {
      "test-chat": { context: 4096, maxOutput: 512, vision: true },
    },
  });
  await page.reload();
  await page.locator(".desktop-welcome").waitFor();
  const input = page.locator("textarea").first();
  await input.fill("帮我拟一个周末的计划");
  await input.press("Enter");
  await page
    .locator(".message.assistant")
    .filter({ hasText: "周六上午学习" })
    .waitFor();
  results.push("真实流式聊天与自动标题");
  await page.locator(".sidebar-account").click();
  await page.locator(".me-page").getByRole("button", { name: /插件市场/ }).click();
  await page.getByRole("button", { name: "更多添加方式" }).click();
  await page.getByRole("button", { name: "连接 MCP 服务" }).click();
  const editor = page.getByRole("dialog", { name: "配置 MCP 插件" });
  await editor.getByLabel("名称", { exact: true }).fill("本地文件验证");
  await editor.getByRole("button", { name: "连接方式" }).click();
  await editor.getByRole("listbox", { name: "连接方式" }).locator('[data-value="stdio"]').click();
  await editor.getByLabel("启动命令").fill("node");
  await editor
    .getByLabel("参数 JSON 数组")
    .fill(
      JSON.stringify([path.resolve("tests/desktop/mcp-fixture.cjs"), note]),
    );
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("switch", { name: "启用 本地文件验证" }).click();
  await page.getByText("已连接", { exact: false }).waitFor();
  results.push("界面添加并启动 stdio MCP");
  await page.keyboard.press("Escape");
  await page
    .getByRole("dialog", { name: "我的" })
    .getByRole("button", { name: "返回", exact: true })
    .first()
    .click();
  await input.fill("请读取文件，并告诉我验证口令");
  await input.press("Enter");
  await page.getByRole("alertdialog", { name: "确认工具调用" }).waitFor();
  await page.getByRole("button", { name: "允许此次调用" }).click();
  await page
    .locator(".message-content")
    .getByText("已读取文件，验证口令 STAR-TIDE-731。", { exact: true })
    .waitFor();
  await page.getByText("已完成", { exact: true }).waitFor();
  results.push("模型发起工具调用、用户授权、实际读取文件并继续回答");
  await input.fill("再次读取文件");
  await input.press("Enter");
  await page.getByRole("alertdialog", { name: "确认工具调用" }).waitFor();
  await page.getByRole("button", { name: "拒绝", exact: true }).click();
  await page
    .locator(".message-content")
    .getByText("已尊重你的决定，本次工具调用已取消。", { exact: true })
    .waitFor();
  results.push("工具调用拒绝后恢复对话");
  // HTTP 和旧版 SSE 使用真正的 MCP 传输握手。
  for (const transport of ["http", "sse"]) {
    const { server: plugin } = await invoke("mcp.save", {
      name: transport + "验证",
      transport,
      url:
        "http://127.0.0.1:" + port + (transport === "http" ? "/mcp" : "/sse"),
      enabled: false,
      permission: "ask",
      env: {},
      headers: {},
    });
    const connected = await invoke("mcp.connect", { id: plugin.id });
    assert.equal(connected.tools[0].name, "read_note");
    await invoke("mcp.remove", { id: plugin.id });
    results.push(transport + " MCP 握手和工具发现");
  }
  // 手动压缩必须保留完整消息，写入摘要后后续请求包含摘要。
  await input.fill("/compact");
  await input.press("Enter");
  await page
    .getByText("以上对话已压缩成摘要 · 点开查看", { exact: false })
    .waitFor();
  let history = (await invoke("loadHistory")).history;
  await page.waitForTimeout(900);
  history = (await invoke("loadHistory")).history;
  assert.equal(history.chats[0].messages.length, 6);
  assert.ok(history.chats[0].summary);
  results.push("手动压缩、摘要可见、完整历史持久化");
  await input.fill("继续安排");
  await input.press("Enter");
  await page.waitForTimeout(900);
  assert.ok(
    requests.some((request) =>
      JSON.stringify(request.body?.messages || []).includes(
        "以下是我们之前对话的摘要",
      ),
    ),
  );
  results.push("压缩摘要进入后续真实请求");
  // 原生生图与多图、蒙版编辑。
  const image = await invoke("generateImage", {
    id: "draw-1",
    provider: provider.id,
    model: "test-image",
    prompt: "帮我画个小猫",
    size: "1024x1024",
    quality: "auto",
  });
  assert.match(image.image, /^data:image\/png/);
  await invoke("generateImage", {
    id: "draw-2",
    provider: provider.id,
    model: "test-image",
    prompt: "把小猫改成白色",
    size: "1024x1024",
    quality: "high",
    image: image.image,
    refs: [image.image],
    mask: image.image,
  });
  assert.ok(
    requests.some(
      (request) =>
        request.url.endsWith("/images/edits") &&
        request.contentType.startsWith("multipart/form-data"),
    ),
  );
  results.push("生图与参考图、PNG 蒙版编辑请求");
  await invoke("saveSearch", {
    kind: "brave",
    apiKey: "fake-search-key",
    count: 6,
  });
  const found = await invoke("webSearch", { query: "周末计划" });
  assert.match(JSON.stringify(found), /SEARCH-382/);
  results.push("联网搜索解析和网页摘要");
  // 实际加载 APK 中同一套离线语音模型。
  await invoke("prepareSpeech");
  results.push("Electron 工作线程加载离线语音模型");
  const wav = await readFile(wavFile);
  let offset = 12,
    sampleRate = 0,
    channels = 1,
    bits = 16,
    data;
  while (offset + 8 <= wav.length) {
    const name = wav.toString("ascii", offset, offset + 4),
      length = wav.readUInt32LE(offset + 4);
    if (name === "fmt ") {
      channels = wav.readUInt16LE(offset + 10);
      sampleRate = wav.readUInt32LE(offset + 12);
      bits = wav.readUInt16LE(offset + 22);
    }
    if (name === "data") data = wav.subarray(offset + 8, offset + 8 + length);
    offset += 8 + length + (length % 2);
  }
  assert.equal(bits, 16);
  const frames = data.length / (2 * channels),
    samples = [];
  for (let i = 0; i < frames; i += sampleRate / 16000)
    samples.push(data.readInt16LE(Math.floor(i) * 2 * channels) / 32768);
  const recognition = await invoke("desktop.decodeSpeech", { samples });
  assert.match(recognition.text, /周末|星期|学习|计划/);
  results.push("中文 WAV 离线识别 · " + recognition.text);
  // 本地 Python / NumPy 真正启动，代码通过 worker 执行。
  const python = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const worker = new Worker("/py-worker.mjs", { type: "module" }),
          lines = [];
        const timer = setTimeout(() => {
          worker.terminate();
          reject(new Error("Python timeout"));
        }, 45000);
        worker.onmessage = (event) => {
          if (event.data.type === "out") lines.push(event.data.text);
          if (event.data.type === "done") {
            clearTimeout(timer);
            worker.terminate();
            resolve(lines.join("\n"));
          }
        };
        worker.onerror = (event) => {
          clearTimeout(timer);
          reject(new Error(event.message));
        };
        worker.postMessage({
          code: "import numpy as np\nprint(np.arange(5).sum())",
        });
      }),
  );
  assert.match(python, /10/);
  results.push("离线 Python 和 NumPy");
  // 保存、导出与重新载入。
  await page.waitForTimeout(900);
  history = (await invoke("loadHistory")).history;
  const exportText = await invoke("exportText", {
    name: "验证对话",
    text: "# 验证\n\nSTAR-TIDE-731",
  });
  assert.match(await readFile(exportText.uri, "utf8"), /STAR-TIDE-731/);
  assert.equal((await invoke("mcp.list")).servers.length, 1);
  await page.reload();
  await page.locator(".desktop-chats button").first().waitFor();
  results.push("会话及插件重启持久化，Markdown 文件导出");
  await page.locator(".sidebar-account").click();
  await page.getByRole("button", { name: /上下文压缩/ }).click();
  await page.getByRole("switch", { name: "自动压缩" }).waitFor();
  await page.getByRole("button", { name: "自动压缩触发阈值" }).click();
  await page.getByRole("listbox", { name: "自动压缩触发阈值" }).locator('[data-value="60"]').click();
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("startide-compact")).threshold,
    ),
    60,
  );
  results.push("设置页自动压缩开关、触发阈值");
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(work, "context-settings.png") });
  // 自动压缩使用超出阈值的真实会话，检查旧消息保留与摘要边界。
  const longChat = {
    id: "auto-context-test",
    title: "自动压缩验证",
    provider: provider.id,
    model: "test-chat",
    updatedAt: Date.now(),
    titleSource: "manual",
    messages: Array.from({ length: 12 }, (_, index) => ({
      id: "long-" + index,
      role: index % 2 ? "assistant" : "user",
      content: "原文编号" + index + "，" + "上下文事实需要保留。".repeat(55),
      createdAt: Date.now() + index,
    })),
  };
  history = (await invoke("loadHistory")).history;
  await invoke("saveChats", {
    chats: [longChat],
    removed: [],
    order: [longChat.id, ...history.chats.map((chat) => chat.id)],
  });
  await page.reload();
  await page
    .locator(".desktop-chats button")
    .filter({ hasText: "自动压缩验证" })
    .click();
  await input.fill("请继续我们的讨论");
  await input.press("Enter");
  await page
    .getByText("以上对话已压缩成摘要 · 点开查看", { exact: false })
    .waitFor({ timeout: 30000 });
  await page.waitForTimeout(1100);
  history = (await invoke("loadHistory")).history;
  const compressed = history.chats.find((chat) => chat.id === longChat.id);
  assert.equal(compressed.messages.length, 14);
  assert.equal(compressed.summary.upto, "long-5");
  results.push("超阈值自动压缩、保留最近6条原文与完整历史");
  // 对三种服务协议执行实际 SSE 工具闭环。
  let plugin = (await invoke("mcp.list")).servers[0];
  await invoke("mcp.save", { ...plugin, permission: "always" });
  for (const kind of ["anthropic", "responses"]) {
    const { provider: target } = await invoke("saveProvider", {
      name: kind + "接入验证",
      kind,
      baseUrl: "https://fixtures.startide.test/v1",
      apiKey: "fake-" + kind,
      models: ["test-chat"],
    });
    const streamed = await page.evaluate(
      ({ provider, kind }) =>
        new Promise(async (resolve, reject) => {
          const id = "protocol-" + kind,
            events = [];
          const timer = setTimeout(() => {
            off();
            reject(new Error("stream timeout"));
          }, 15000);
          const off = window.startideDesktop.listen("stream", (event) => {
            if (event.id !== id) return;
            events.push(event);
            if (event.done || event.error) {
              clearTimeout(timer);
              off();
              resolve(events);
            }
          });
          try {
            await window.startideDesktop.invoke("startChat", {
              id,
              provider,
              body: {
                model: "test-chat",
                messages: [{ role: "user", content: "请读取文件" }],
              },
            });
          } catch (error) {
            clearTimeout(timer);
            off();
            reject(error);
          }
        }),
      { provider: target.id, kind },
    );
    assert.equal(streamed.at(-1).done, true);
    assert.ok(streamed.some((event) => event.tool?.status === "done"));
    assert.match(JSON.stringify(streamed), /STAR-TIDE-731/);
    results.push(kind + " SSE 模型工具调用完整闭环");
  }
  // 系统保存对话框由测试替换到隔离目录，实际写入 ZIP 并从正常导入入口恢复。
  const backup = path.join(work, "StarTide-backup.zip");
  await application.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, backup);
  await page.locator(".sidebar-account").click();
  await page.getByRole("button", { name: /导出全部对话/ }).click();
  await page.getByRole("button", { name: "导出", exact: true }).click();
  await page.getByText("导出完成", { exact: true }).waitFor();
  await page.getByRole("button", { name: "保存到文件" }).click();
  await page.waitForTimeout(300);
  assert.ok((await readFile(backup)).length > 100);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "导入历史对话" }).click();
  await application.evaluate(({dialog},backup)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[backup]});},backup);
  await page.getByRole("button",{name:"选择文件",exact:true}).click();
  await page.getByText(/已经在 App 里了/).waitFor();
  results.push("ZIP 完整备份写盘、正常入口导入与去重");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // 沙箱 iframe 中没有桌面桥接。
  const isolated = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const frame = document.createElement("iframe");
        frame.sandbox = "allow-scripts";
        frame.src = "/runner.html";
        const onMessage = (event) => {
          if (
            event.source === frame.contentWindow &&
            event.data.type === "log"
          ) {
            window.removeEventListener("message", onMessage);
            frame.remove();
            resolve(event.data.text);
          }
        };
        window.addEventListener("message", onMessage);
        frame.onload = () =>
          frame.contentWindow.postMessage(
            {
              stRunner: 1,
              type: "run",
              kind: "js",
              code: "console.log(typeof window.startideDesktop)",
            },
            "*",
          );
        document.body.append(frame);
        setTimeout(() => {
          window.removeEventListener("message", onMessage);
          frame.remove();
          resolve("timeout");
        }, 5000);
      }),
  );
  assert.match(String(isolated), /undefined/);
  results.push("代码沙箱不能访问桌面权限桥接");

  // 在常规 600ms 防抖落盘之前立即退出，重新启动核对最新消息。
  await page.waitForTimeout(450);
  if (await page.locator(".me-page").isVisible()) {
    await page
      .locator(".me-page")
      .getByRole("button", { name: "返回", exact: true })
      .first()
      .click();
  }
  await page.locator(".desktop-sidebar .new-chat").click();
  await input.fill("即刻退出保存验证");
  await input.press("Enter");
  await page
    .locator(".message.assistant .message-content")
    .getByText("周六上午学习，下午运动。周日去公园，晚上整理下周安排。", {
      exact: true,
    })
    .waitFor();
  await application.close();
  application = await electron.launch(
    process.env.STARTIDE_TEST_EXE
      ? { executablePath: process.env.STARTIDE_TEST_EXE, env }
      : { args: ["."], cwd: process.cwd(), env },
  );
  const reopened = await application.firstWindow();
  await reopened.locator(".desktop-chats button").first().waitFor();
  const restored = await reopened.evaluate(() =>
    window.startideDesktop.invoke("loadHistory"),
  );
  assert.ok(
    restored.history.chats.some(
      (chat) =>
        chat.messages[0]?.content === "即刻退出保存验证" &&
        chat.messages.at(-1)?.content.includes("周六上午学习"),
    ),
  );
  results.push("关闭窗口前保存最新消息，重新启动后恢复");
  assert.deepEqual(errors, []);
  results.push("渲染进程无未捕获异常");
  const report = {
    time: new Date().toISOString(),
    results,
    requests: requests.map(({ url, method, contentType, bytes }) => ({
      url,
      method,
      contentType,
      bytes,
    })),
    profile,
  };
  await writeFile(
    path.join(work, "verification.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  if (application) {
    const page = await application.firstWindow();
    await page.screenshot({ path: path.join(work, "failure.png") });
    console.log("BODY", (await page.locator("body").innerText()).slice(-6500));
  }
  console.error(error);
  process.exitCode = 1;
} finally {
  await application?.close();
  sseConnection?.end();
  server.closeAllConnections();
  server.close();
  console.log("VERIFICATION_DIR " + work);
}
