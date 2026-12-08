const fs = require("node:fs/promises");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { atomicWrite } = require("../vault.cjs");
const { savedChat } = require("../team/chat.cjs");
const { estimateTokens, autoMode, heading, searchPages, readPages, readOutline, outlineSpec } = require("./pages.cjs");

const docIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const validPage = (n) => Number.isSafeInteger(n) && n > 0;
const summary = ({ docId, name, pages, tokens, mode }) => ({ docId, name, pages, tokens, mode });
const manifest = (dir) => path.join(dir, "book.json");

class Documents {
  constructor({ data, vault, providers }) {
    Object.assign(this, { data, vault, providers });
    this.pending = Promise.resolve();
  }
  directory(chatId, docId) {
    if (typeof chatId !== "string" || !chatId.trim()) throw new Error("文档缺少对话 id。");
    const root = path.join(this.data, "docs", crypto.createHash("sha256").update(chatId).digest("hex"));
    if (docId === undefined) return root;
    if (typeof docId !== "string" || !docIdPattern.test(docId)) throw new Error("文档 id 无效。");
    return path.join(root, docId);
  }
  async contextSize(chatId) {
    if (!this.vault || !this.providers) return;
    const chat = await savedChat(this.vault, chatId);
    const ref = chat?.team?.main || chat;
    if (!ref?.provider || !ref.model) return;
    const { providers } = await this.providers.list();
    return providers.find((p) => p.id === ref.provider)?.modelSettings?.[ref.model]?.context;
  }
  async store({ chatId, name, pages, outline = [], scanned = [] }) {
    if (typeof name !== "string" || !name.trim() || !Array.isArray(pages) || !pages.length ||
        !Array.isArray(outline) || !Array.isArray(scanned)) throw new Error("文档名、页或目录参数无效。");
    const docId = crypto.randomUUID(), dir = this.directory(chatId, docId), temp = dir + ".tmp";
    const context = await this.contextSize(chatId);
    const sorted = [...pages].sort((a, b) => a?.n - b?.n);
    const numbers = new Set(sorted.map((page) => page?.n)), scans = new Set(scanned);
    if (numbers.size !== pages.length || sorted.some((p) => !validPage(p?.n) || typeof p.text !== "string") ||
        scanned.some((n) => !numbers.has(n))) throw new Error("文档页码必须是唯一的正整数，扫描页必须在文档内。");
    if (outline.some((item) => typeof item?.title !== "string" || !numbers.has(item.page))) throw new Error("目录页码或标题无效。");
    const toc = outline.map(({ title, page }) => ({ title, page })), index = [];
    let offset = 0, tokens = 0;
    await fs.mkdir(temp, { recursive: true });
    try {
      const file = await fs.open(path.join(temp, "text"), "wx", 0o600);
      try {
        for (const { n, text } of sorted) {
          if (!text.trim()) scans.add(n);
          const bytes = Buffer.from(text), size = estimateTokens(text);
          index.push({ n, offset, length: bytes.length, tokens: size, scanned: scans.has(n) });
          await file.writeFile(bytes);
          offset += bytes.length;
          tokens += size;
          if (!outline.length && !scans.has(n)) {
            const title = heading(text);
            if (title) toc.push({ title, page: n });
          }
        }
      } finally { await file.close(); }
      const mode = autoMode(tokens, context);
      const book = { docId, name, pages: index.length, tokens, mode, outline: toc, scanned: [...scans].sort((a, b) => a - b) };
      await fs.writeFile(path.join(temp, "index.json"), JSON.stringify(index), { mode: 0o600 });
      await fs.writeFile(manifest(temp), JSON.stringify(book), { mode: 0o600 });
      // 目录一次改名后书才可见，写入中断不会让工具读到半本书。
      await fs.rename(temp, dir);
      return { docId, tokens, mode };
    } finally { await fs.rm(temp, { recursive: true, force: true }); }
  }
  async list({ chatId }) {
    let ids;
    try { ids = await fs.readdir(this.directory(chatId)); }
    catch (error) { if (error.code === "ENOENT") return { docs: [] }; throw error; }
    const docs = [];
    for (const id of ids.filter((id) => docIdPattern.test(id)).sort()) {
      try { docs.push(summary(JSON.parse(await fs.readFile(manifest(this.directory(chatId, id)), "utf8")))); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    return { docs };
  }
  book(chatId, id) {
    // 扩展的 note 是同步插槽。这里仅读这本书的小目录，正文和逐页偏移量均异步按需读取。
    return JSON.parse(readFileSync(manifest(this.directory(chatId, id)), "utf8"));
  }
  change(work) {
    // 切换读法和删除可能同时来自两个窗口，避免稍晚的写入重新建出已删除的目录。
    const job = this.pending.then(work);
    this.pending = job.catch(() => {});
    return job;
  }
  setMode({ chatId, docId, mode }) {
    return this.change(async () => {
      if (!["inline", "paged"].includes(mode)) throw new Error("读法无效。");
      const file = manifest(this.directory(chatId, docId)), book = JSON.parse(await fs.readFile(file, "utf8"));
      await atomicWrite(file, JSON.stringify({ ...book, mode }));
      return { mode };
    });
  }
  // 整个对话删掉时连同它的所有文档目录一起删
  forgetChat(chatId) {
    if (typeof chatId !== "string" || !chatId) return Promise.resolve();
    return this.change(() => fs.rm(this.directory(chatId), { recursive: true, force: true }));
  }
  remove({ chatId, docId }) {
    return this.change(async () => {
      if (!docId) throw new Error("请选择要删除的文档。");
      await fs.rm(this.directory(chatId, docId), { recursive: true, force: true });
      return {};
    });
  }
  async use(chatId, docId, action, signal) {
    if (!docId) throw new Error("请选择文档。");
    const dir = this.directory(chatId, docId);
    const index = JSON.parse(await fs.readFile(path.join(dir, "index.json"), "utf8"));
    const file = await fs.open(path.join(dir, "text"), "r");
    try {
      return await action(index, async (page) => {
        signal?.throwIfAborted();
        const bytes = Buffer.allocUnsafe(page.length);
        for (let at = 0; at < bytes.length;) {
          const { bytesRead } = await file.read(bytes, at, bytes.length - at, page.offset + at);
          if (!bytesRead) throw new Error("文档页缓存不完整，请重新添加。");
          at += bytesRead;
        }
        return bytes.toString("utf8");
      });
    } finally { await file.close(); }
  }
  page({ chatId, docId, n }) {
    return this.use(chatId, docId, async (index, load) => {
      const page = index.find((p) => p.n === n);
      if (!page) throw new Error("页码超出范围。");
      return { text: await load(page) };
    });
  }
  tool(name, chatId, id, args, signal) {
    if (name === "doc_read" && outlineSpec(args.pages)) return Promise.resolve(readOutline(this.book(chatId, id), args.pages));
    return this.use(chatId, id, (index, load) => name === "doc_search" ?
      searchPages(index, args.query, load) : readPages(index, args.pages, load), signal);
  }
}

module.exports = { Documents };
