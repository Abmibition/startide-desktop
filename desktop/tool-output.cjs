// 工具输出的保留与落盘（对齐 DeepSeek Harness 的 retention + spill）：
// - 界面与历史只存「首尾节选」，并记下原始字数，不再只留结尾 12000 字（开头直接丢）；
// - 超长输出的全文写到会话私有的临时目录，之后几轮模型可以用读文件工具回看。
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const PREVIEW_LIMIT = 12000, PREVIEW_HEAD = 4000, PREVIEW_TAIL = 8000;
const SPILL_MAX_CHARS = 600000; // 读文件工具单文件上限 2 MB，按最坏每字 3 字节留余量
const SPILL_MAX_AGE = 14 * 24 * 3600 * 1000;
const SPILL_ROOT = path.join(os.tmpdir(), "StarTide-tool-output");

function previewOf(text) {
  const value = String(text ?? "");
  if (value.length <= PREVIEW_LIMIT) return value;
  return value.slice(0, PREVIEW_HEAD) + `\n…（中间省略 ${value.length - PREVIEW_HEAD - PREVIEW_TAIL} 字）…\n` + value.slice(-PREVIEW_TAIL);
}
const safeName = (value, fallback) => String(value || "").replace(/[^\w.-]+/g, "_").slice(0, 80) || fallback;
function spillDirOf(chatId) {
  const name = safeName(chatId, "");
  // 清洗、截断后仍须是独立子目录，点号目录不能授予临时目录的读权限。
  return name && !/^\.+$/.test(name) ? path.join(SPILL_ROOT, name) : "";
}
/** 超过节选长度的输出写全文；返回文件路径，失败返回 undefined（不影响工具结果本身） */
async function saveSpill(directory, callId, toolName, text) {
  const value = String(text ?? "");
  if (!directory || value.length <= PREVIEW_LIMIT) return undefined;
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, `${Date.now().toString(36)}-${safeName(toolName, "tool")}-${safeName(callId, "call")}.txt`);
  const body = value.length > SPILL_MAX_CHARS ? value.slice(0, SPILL_MAX_CHARS) + `\n…（输出过长，只保存了前 ${SPILL_MAX_CHARS} 字，共 ${value.length} 字）` : value;
  await fs.writeFile(file, body, "utf8");
  return file;
}
/** 启动后清理 14 天前的落盘文件 */
async function cleanupSpills(now = Date.now(), root = SPILL_ROOT) {
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const directory = path.join(root, entry.name);
    try {
      let newest = 0;
      for (const name of await fs.readdir(directory)) {
        const file = path.join(directory, name), info = await fs.stat(file);
        if (now - info.mtimeMs > SPILL_MAX_AGE) await fs.rm(file, { force: true });
        else newest = Math.max(newest, info.mtimeMs);
      }
      if (!newest) await fs.rm(directory, { recursive: true, force: true });
    } catch {}
  }
}
module.exports = { previewOf, spillDirOf, saveSpill, cleanupSpills, SPILL_ROOT, PREVIEW_LIMIT };
