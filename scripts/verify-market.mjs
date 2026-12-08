import { _electron as electron } from "playwright-core";
import { Client } from "@modelcontextprotocol/client";
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from "@modelcontextprotocol/client/stdio";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const work = path.resolve("..", "market-verification-" + Date.now());
await mkdir(work, { recursive: true });
const note = path.join(work, "plugin-note.txt");
await writeFile(note, "REAL-FILESYSTEM-938");
const env = {
  ...process.env,
  STARTIDE_TEST: "1",
  STARTIDE_TEST_PROFILE: path.join(work, "profile"),
};
delete env.ELECTRON_RUN_AS_NODE;
const packaged = process.env.STARTIDE_TEST_EXE;
const application = await electron.launch(
  packaged
    ? { executablePath: packaged, env }
    : { args: ["."], cwd: process.cwd(), env },
);
try {
  const page = await application.firstWindow();
  page.setDefaultTimeout(15000);
  await page.getByRole("button", { name: "同意并继续" }).click();
  const invoke = (method, input) =>
    page.evaluate(
      ({ method, input }) => window.startideDesktop.invoke(method, input),
      { method, input },
    );
  const catalog = await invoke("mcp.catalog", { query: "filesystem" });
  assert.ok(catalog.entries.length);
  console.log("REGISTRY " + catalog.entries.length + " entries");
  await application.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folder],
    });
  }, work);
  console.log("INSTALLING official filesystem package");
  const installed = await invoke("mcp.install", { starter: "filesystem" });
  console.log("INSTALLED " + installed.version);
  const connection = await invoke("mcp.toggle", {
    id: installed.id,
    enabled: true,
  });
  assert.ok(
    connection.tools.some(
      (tool) => tool.name === "read_text_file" || tool.name === "read_file",
    ),
  );
  const plugin = (await invoke("mcp.list")).servers.find(
    (server) => server.id === installed.id,
  );
  // 同一已安装包使用标准 MCP 客户端实际读取文件。
  const node = packaged
    ? path.join(
        path.dirname(packaged),
        "resources/desktop-assets/node/node.exe",
      )
    : path.resolve("desktop-assets/node/node.exe");
  const client = new Client(
    { name: "StarTide verification", version: "1" },
    { capabilities: {} },
  );
  const transport = new StdioClientTransport({
    command: node,
    args: plugin.args,
    cwd: plugin.cwd,
    env: getDefaultEnvironment(),
    stderr: "pipe",
  });
  transport.stderr?.on("data", () => {});
  await client.connect(transport);
  const tools = await client.listTools();
  const name = tools.tools.some((tool) => tool.name === "read_text_file")
    ? "read_text_file"
    : "read_file";
  const result = await client.callTool({ name, arguments: { path: note } });
  assert.match(JSON.stringify(result), /REAL-FILESYSTEM-938/);
  await client.close();
  await page.locator(".sidebar-account").click();
  await page.locator(".me-page").getByRole("button", { name: /插件市场/ }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(work, "market-installed.png") });
  await page.locator(".plugins-section").filter({hasText:"推荐插件"}).scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(work, "market-discover.png") });
  await invoke("mcp.remove", { id: installed.id });
  assert.equal((await invoke("mcp.list")).servers.length, 0);
  const report = {
    time: new Date().toISOString(),
    registryEntries: catalog.entries.length,
    package: "@modelcontextprotocol/server-filesystem",
    version: installed.version,
    tools: connection.tools.length,
    realRead: "REAL-FILESYSTEM-938",
    uninstall: true,
  };
  await writeFile(
    path.join(work, "verification.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
} finally {
  await application.close();
  console.log("MARKET_VERIFICATION_DIR " + work);
}
