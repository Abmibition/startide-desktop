const fs = require("node:fs/promises");
const readline = require("node:readline");
const note = process.argv[2];
const tool = {
  name: "read_note",
  description: "读取测试目录中的周末计划文件",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
};
async function handle(message) {
  if (message.id === undefined) return;
  let result;
  if (message.method === "initialize")
    result = {
      protocolVersion: "2025-11-25",
      capabilities: { tools: {} },
      serverInfo: { name: "StarTide test tools", version: "1.0.0" },
    };
  else if (message.method === "tools/list") result = { tools: [tool] };
  else if (message.method === "tools/call")
    result = {
      content: [{ type: "text", text: await fs.readFile(note, "utf8") }],
    };
  else if (message.method === "ping") result = {};
  else {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: "Method not found" },
      }) + "\n",
    );
    return;
  }
  process.stdout.write(
    JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n",
  );
}
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  try {
    void handle(JSON.parse(line)).catch(() => {});
  } catch {}
});
