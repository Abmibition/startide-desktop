const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

async function atomicWrite(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    const handle = await fs.open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

class Vault {
  constructor(directory, protect, unprotect) {
    this.directory = directory;
    this.protect = protect;
    this.unprotect = unprotect;
    this.pending = Promise.resolve();
  }
  async initialize() {
    await fs.mkdir(this.directory, { recursive: true });
    const file = path.join(this.directory, "master.key");
    try {
      this.key = this.unprotect(await fs.readFile(file));
    } catch (error) {
      if (error.code !== "ENOENT")
        throw new Error(
          "无法解锁本机数据，请使用创建这些数据的 Windows 账户。",
        );
      this.key = crypto.randomBytes(32);
      await atomicWrite(file, this.protect(this.key));
    }
    if (this.key.length !== 32) throw new Error("本机数据密钥损坏。");
    return this;
  }
  encrypt(value) {
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.key, nonce);
    const data = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"),
      cipher.final(),
    ]);
    return Buffer.concat([
      Buffer.from("STV1"),
      nonce,
      cipher.getAuthTag(),
      data,
    ]);
  }
  decrypt(buffer) {
    if (buffer.subarray(0, 4).toString() !== "STV1")
      throw new Error("本机数据格式无效。");
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      this.key,
      buffer.subarray(4, 16),
    );
    decipher.setAuthTag(buffer.subarray(16, 32));
    return JSON.parse(
      Buffer.concat([
        decipher.update(buffer.subarray(32)),
        decipher.final(),
      ]).toString("utf8"),
    );
  }
  async read(name, fallback) {
    try {
      return this.decrypt(
        await fs.readFile(path.join(this.directory, name + ".vault")),
      );
    } catch (error) {
      if (error.code === "ENOENT") return fallback;
      throw error;
    }
  }
  write(name, value) {
    return atomicWrite(
      path.join(this.directory, name + ".vault"),
      this.encrypt(value),
    );
  }
  transaction(work) {
    const result = this.pending.then(work);
    this.pending = result.catch(() => {});
    return result;
  }
  update(name, fallback, change) {
    return this.transaction(async () => {
      const value = await this.read(name, fallback);
      const result = await change(value);
      await this.write(name, value);
      return result;
    });
  }
  async history() {
    return this.transaction(async () => {
      const index = await this.read("history", { version: 1, items: [] });
      const chats = [];
      for (const item of index.items) {
        const chat = await this.read("chat-" + item.file, null);
        if (!chat) throw new Error("会话文件缺失，请从导出的备份恢复。");
        chats.push(chat);
      }
      return { version: 1, chats };
    });
  }
  saveChats({ chats, removed = [], order }) {
    return this.transaction(async () => {
      if (
        !Array.isArray(chats) ||
        !Array.isArray(order) ||
        !Array.isArray(removed)
      )
        throw new Error("会话数据无效。");
      const index = await this.read("history", { version: 1, items: [] });
      const entries = new Map(index.items.map((item) => [item.id, item]));
      const obsolete = [];
      for (const chat of chats) {
        if (
          !chat ||
          typeof chat.id !== "string" ||
          !Array.isArray(chat.messages)
        )
          throw new Error("会话数据无效。");
        const file = crypto.randomUUID();
        await this.write("chat-" + file, chat);
        const previous = entries.get(chat.id);
        if (previous) obsolete.push(previous.file);
        entries.set(chat.id, { id: chat.id, file });
      }
      for (const id of removed) {
        const previous = entries.get(id);
        if (previous) obsolete.push(previous.file);
        entries.delete(id);
      }
      const unique = [...new Set(order)];
      if (unique.some((id) => !entries.has(id)))
        throw new Error("会话顺序中包含缺失的会话。");
      const items = unique.map((id) => entries.get(id));
      // 先写新会话，再原子提交索引。提交完成之前，旧索引始终可读。
      await this.write("history", { version: 1, items });
      const retained = new Set(items.map((item) => item.file));
      for (const file of obsolete)
        if (!retained.has(file))
          await fs
            .rm(path.join(this.directory, "chat-" + file + ".vault"), {
              force: true,
            })
            .catch(() => {});
    });
  }
}
module.exports = { Vault, atomicWrite };
