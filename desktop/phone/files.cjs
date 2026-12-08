const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createReadStream } = require('node:fs');
const { touchesProtected } = require('../protected.cjs');
const { sniffImage } = require('../network.cjs');

const CHUNK = 256 * 1024, MAX_FILE = 50 * 1024 * 1024;
const fileId = s => typeof s === 'string' && /^[a-f0-9-]{32,36}$/.test(s);
function safeName(input) {
  let name = path.win32.basename(String(input || '附件')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '');
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name)) name = '_' + name;
  if (name.length > 100) {
    const ext = path.win32.extname(name).slice(0, 99).replace(/[\uD800-\uDBFF]$/, '');
    const stem = name.slice(0, 100 - ext.length).replace(/[\uD800-\uDBFF]$/, '').replace(/[. ]+$/, '');
    name = stem + ext;
  }
  return name.replace(/[. ]+$/, '') || '附件';
}
async function digest(file) {
  const hash = crypto.createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}
async function movieSeconds(file) {
  const h = await fs.open(file, 'r');
  try {
    const header = Buffer.alloc(32);
    let end = (await h.stat()).size, pos = 0;
    while (pos + 8 <= end) {
      const { bytesRead } = await h.read(header, 0, Math.min(32, end - pos), pos);
      if (bytesRead < 8) return;
      const type = header.toString('ascii', 4, 8);
      let size = header.readUInt32BE(), head = 8;
      if (size === 1) { if (bytesRead < 16) return; size = Number(header.readBigUInt64BE(8)); head = 16; }
      if (size === 0) size = end - pos;
      if (!Number.isSafeInteger(size) || size < head || size > end - pos) return;
      if (type === 'moov') { end = pos + size; pos += head; continue; }
      if (type === 'mvhd') {
        const n = (await h.read(header, 0, Math.min(32, size - head), pos + head)).bytesRead;
        const version = header[0];
        if (version > 1 || n < (version ? 32 : 20)) return;
        const scale = header.readUInt32BE(version ? 20 : 12);
        const duration = version ? Number(header.readBigUInt64BE(24)) : header.readUInt32BE(16);
        if (scale && duration) return duration / scale;
        return;
      }
      pos += size;
    }
  } finally { await h.close(); }
}
function info(body) {
  if (!fileId(body.fileId) || !Number.isSafeInteger(body.total) || body.total < 0 || body.total > MAX_FILE ||
      !/^[0-9a-f]{64}$/.test(body.sha256)) throw Error('文件大小、编号或哈希无效（每个文件最多 50 MB）');
  const meta = { fileId: body.fileId, name: safeName(body.name), mime: String(body.mime || 'application/octet-stream').slice(0, 128),
    total: body.total, sha256: body.sha256, ...(body.uploadId && { uploadId: body.uploadId }) };
  for (const key of ['duration', 'fps']) if (Number.isFinite(body[key]) && body[key] >= 0) meta[key] = body[key];
  return meta;
}

async function photoPart(f) {
  if (!/^image\/(?:jpeg|png|webp)$/.test(f.mime)) return null;
  let bytes = await fs.readFile(f.path);
  let mime = sniffImage(bytes);
  // 模型通道只接受 6 MiB 以内的图片；原件留在记录里，较大的照片用 Electron 现有解码器缩小。
  const nativeImage = process.versions.electron && require('electron').nativeImage;
  const img = nativeImage && nativeImage.createFromBuffer(bytes);
  if (img?.isEmpty() ||
      (mime === 'image/png' && (bytes.length < 45 || bytes.readUInt32BE(8) !== 13 || bytes.indexOf('IEND', 33, 'ascii') < 0)) ||
      (mime === 'image/jpeg' && bytes.lastIndexOf(Buffer.from([255, 217])) < 2) ||
      (mime === 'image/webp' && (bytes.length < 20 || bytes.readUInt32LE(4) + 8 > bytes.length))) throw Error('图片不完整或无法解码');
  if (bytes.length > 6 * 1024 * 1024) {
    if (!img) throw Error('无法解码手机照片');
    const { width, height } = img.getSize();
    bytes = img.resize(width >= height ? { width: Math.min(width, 1600) } : { height: Math.min(height, 1600) }).toJPEG(82);
    mime = 'image/jpeg';
  }
  return { type: 'image', mimeType: mime, data: bytes.toString('base64') };
}

async function attachmentText(f) {
  if (f.mime === 'application/pdf' || /\.pdf$/i.test(f.name)) {
    // 已配对手机送来的 PDF 也可能进入无工作区对话，直接把可选文字交给模型。
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const assets = path.dirname(require.resolve('pdfjs-dist/package.json'));
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(f.path)), isEvalSupported: false, useWorkerFetch: false,
      standardFontDataUrl: path.join(assets, 'standard_fonts') + path.sep, cMapUrl: path.join(assets, 'cmaps') + path.sep, cMapPacked: true }).promise;
    let text = '', pages = 0;
    try {
      for (let n = 1; n <= pdf.numPages && text.length < 120000; n++) {
        const page = await pdf.getPage(n), content = await page.getTextContent();
        const words = content.items.map(item => item.str || '').join(' ').trim();
        text += '第 ' + n + ' 页\n' + (words || '此页没有可选文字') + '\n';
        pages = n;
        page.cleanup();
      }
      return text.slice(0, 120000) + (pages < pdf.numPages || text.length > 120000 ? '\n…（以上为节选，完整 PDF 保存在附件路径）' : '');
    } finally { await pdf.destroy(); }
  }
  if (/^text\//.test(f.mime) || /\.(txt|md|csv|json|log)$/i.test(f.name)) {
    const h = await fs.open(f.path, 'r');
    try {
      const b = Buffer.alloc(Math.min(f.total, 160000)); await h.read(b);
      const s = b.toString('utf8');
      return s.slice(0, 120000) + (f.total > b.length || s.length > 120000 ? '\n…（以上为节选，原件保存在附件路径）' : '');
    }
    finally { await h.close(); }
  }
  return '';
}
async function* chunks(file) {
  const handle = await fs.open(file.path, 'r');
  try {
    let offset = 0;
    do {
      const bytes = Buffer.alloc(Math.min(CHUNK, file.total - offset));
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset);
      if (bytesRead !== bytes.length) throw Error('附件内容已变更');
      yield { ...info(file), offset, data: bytes.toString('base64') };
      offset += bytesRead;
    } while (offset < file.total);
  } finally { await handle.close(); }
}

class Files {
  constructor(directory) { this.root = path.join(directory, 'phone-media'); }
  dir(owner, id) {
    if (!/^(?:[0-9a-f]{32}|desktop)$/.test(owner) || !fileId(id)) throw Error('附件编号无效');
    return path.join(this.root, owner, id);
  }
  async receive(owner, body, checkGrant) {
    const meta = info(body), dir = this.dir(owner, meta.fileId);
    if (!Number.isSafeInteger(body.offset) || body.offset < 0 || body.offset % CHUNK ||
        body.offset > meta.total || (meta.total && body.offset === meta.total) ||
        typeof body.data !== 'string' || body.data.length > Math.ceil(CHUNK / 3) * 4) throw Error('文件块偏移或大小错误');
    const bytes = Buffer.from(body.data, 'base64');
    if (bytes.length !== Math.min(CHUNK, meta.total - body.offset) || bytes.toString('base64') !== body.data) throw Error('文件块长度不匹配');
    await fs.mkdir(dir, { recursive: true });
    const part = path.join(dir, 'partial'), manifest = path.join(dir, 'meta.json');
    checkGrant?.();
    try { await fs.writeFile(manifest, JSON.stringify(meta), { flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (await fs.readFile(manifest, 'utf8') !== JSON.stringify(meta)) throw Error('不同文件不能共用同一编号');
    }
    const final = path.join(dir, 'media-' + meta.name);
    try { await fs.access(final); return; } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const h = await fs.open(part, 'a+');
    try {
      const { size } = await h.stat();
      if (size < body.offset || (size > body.offset && size < body.offset + bytes.length)) throw Error('文件块不连续');
      if (size === body.offset) { checkGrant?.(); await h.writeFile(bytes); }
    } finally { await h.close(); }
    if (body.offset + bytes.length === meta.total) {
      if (await digest(part) !== meta.sha256) { await fs.rm(part); throw Error('整份文件 SHA-256 校验失败'); }
      checkGrant?.();
      await fs.rename(part, final);
    }
  }
  async settleBatch(owner, upload, keep = new Set()) {
    for (const id of upload.files) {
      const dir = this.dir(owner, id);
      try {
        const meta = JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8'));
        if (meta.uploadId !== upload.id) continue;
        if (keep.has(id)) {
          // 历史消息可能一直引用原件。原子移除临时归属，旧批次即使重放也无法回收它。
          delete meta.uploadId;
          const tmp = path.join(dir, 'meta-keep');
          await fs.writeFile(tmp, JSON.stringify(meta));
          await fs.rename(tmp, path.join(dir, 'meta.json'));
        } else await fs.rm(dir, { recursive: true, force: true });
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
  }
  async discardPartials(owner, ids) {
    if (!ids) {
      try { ids = await fs.readdir(path.join(this.root, owner)); }
      catch (e) { if (e.code === 'ENOENT') return; throw e; }
    }
    for (const id of ids.filter(fileId)) {
      const dir = this.dir(owner, id);
      try { await fs.access(path.join(dir, 'partial')); }
      catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
  async get(owner, id) {
    const dir = this.dir(owner, id);
    const meta = JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8'));
    const file = path.join(dir, 'media-' + meta.name);
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size !== meta.total) throw Error('附件内容已变更，请重新发送');
    return { ...meta, total: stat.size, path: file };
  }
  // 电脑端执行卡上传的照片是压缩后的 data URL（拿不到本机路径），演示环境的视频也是；
  // 落成和手机回传同样的附件，后面的类型检查、时长读取、记录都走同一条路。
  async inline(url) {
    const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]*)$/i.exec(url);
    const declared = m?.[1].toLowerCase(), bytes = m ? Buffer.from(m[2], 'base64') : Buffer.alloc(0);
    if (!bytes.length || bytes.length > MAX_FILE) throw Error('附件必须是 50 MB 以内的照片或视频');
    // 图片按内容认类型，不信声明的 MIME；视频只收常见容器。
    const mime = declared.startsWith('image/') ? sniffImage(bytes) : declared;
    const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm' }[mime];
    if (!ext) throw Error('只能提交 JPEG/PNG/WebP 照片或 MP4/MOV/WebM 视频');
    const meta = { fileId: crypto.randomUUID(), name: '电脑提交' + ext, mime, total: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    const dir = this.dir('desktop', meta.fileId);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta), { flag: 'wx' });
    await fs.writeFile(path.join(dir, 'media-' + meta.name), bytes);
    return this.get('desktop', meta.fileId);
  }
  async local(input) {
    if (typeof input === 'string' && input.startsWith('data:')) return this.inline(input);
    const file = typeof input === 'string' ? { path: input } : input;
    if (typeof file?.path !== 'string' || !path.isAbsolute(file.path) || await touchesProtected(file.path)) throw Error('请选择可读取的本机附件');
    const stat = await fs.stat(file.path);
    if (!stat.isFile() || stat.size > MAX_FILE) throw Error('附件必须是 50 MB 以内的文件');
    const name = file.name || safeName(file.path);
    const mimes = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
    const meta = { ...file, fileId: crypto.randomUUID(), name, mime: file.mime || mimes[path.extname(name).toLowerCase()], total: stat.size, sha256: await digest(file.path) };
    for await (const part of chunks(meta)) await this.receive('desktop', part);
    return this.get('desktop', meta.fileId);
  }
  async resolve(owner, supplied = []) {
    if (!Array.isArray(supplied)) throw Error('附件列表无效');
    return Promise.all(supplied.map(file => owner ? this.get(owner, typeof file === 'string' ? file : file.fileId) : this.local(file)));
  }
}
module.exports = { Files, CHUNK, MAX_FILE, chunks, safeName, digest, photoPart, attachmentText, movieSeconds };
