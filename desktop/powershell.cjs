const fs = require("node:fs");
const path = require("node:path");

// 内置 PowerShell 脚本由本进程读出（打包后位于经完整性校验的 app.asar 内），以 -EncodedCommand 交给 PowerShell，
// 不让 PowerShell 按路径读取磁盘上的脚本文件，避免脚本被替换后照常执行。
const cache = new Map();
function encodedScript(name) {
  if (!/^[a-z-]+\.ps1$/.test(name)) throw new Error("脚本名称无效。");
  if (!cache.has(name)) {
    const text = fs.readFileSync(path.join(__dirname, name), "utf8").replace(/^﻿/, "");
    cache.set(name, Buffer.from("& {\n" + text + "\n}", "utf16le").toString("base64"));
  }
  return cache.get(name);
}
// 打包为 app.asar 时，需要由外部程序（如内置 node.exe）直接读取的文件放在 app.asar.unpacked
function unpackedPath(file) {
  return file.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
}
module.exports = { encodedScript, unpackedPath };
