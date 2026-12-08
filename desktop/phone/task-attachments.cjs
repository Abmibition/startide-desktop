const fs = require('node:fs/promises');
const { openAsBlob } = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const { autoMode, estimateTokens } = require('../doc/pages.cjs');
const { photoPart } = require('./files.cjs');

const MB = 1024 * 1024;
function checkTaskSizes(files, via) {
  const lan = via === 'lan', single = lan ? 50 : 8, limit = lan ? 64 : 16, route = lan ? '局域网' : '中转';
  let total = 0;
  for (const f of files) {
    if (!f.total) throw Error('「' + f.name + '」是空文件');
    if (f.total > single * MB) throw Error('「' + f.name + '」超过' + route + '单个附件 ' + single + ' MB 的上限');
    total += f.total;
  }
  if (total > limit * MB) throw Error(route + '附件总大小超过 ' + limit + ' MB，请移除部分附件');
}

const knownTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text', '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.epub': 'application/epub+zip', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json' };

async function readPdf(file, pdfPages) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const assets = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const loading = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(file)), isEvalSupported: false, useWorkerFetch: false,
    standardFontDataUrl: path.join(assets, 'standard_fonts') + path.sep, cMapUrl: path.join(assets, 'cmaps') + path.sep, cMapPacked: true });
  try {
    const doc = await pdfPages(await loading.promise);
    return { doc, text: doc.pages.map(page => page.text).join('\n') };
  } finally { await loading.destroy(); }
}

function officeXmlParser() {
  const fromMammoth = createRequire(require.resolve('mammoth'));
  const { DOMParser } = fromMammoth('@xmldom/xmldom');
  return { parseFromString(xml, mime) {
    let issue;
    const doc = new DOMParser({ errorHandler: (level, message) => { issue ||= message; } }).parseFromString(xml, mime);
    if (issue) throw Error('Office XML 内容损坏：' + issue);
    return doc;
  } };
}

function parseFailure(error) {
  // 只降级内容解析错误。文件系统、取消及程序加载错误须交还给派单流程。
  if (error?.syscall || ['AbortError', 'NotReadableError', 'NotFoundError', 'SecurityError'].includes(error?.name) || /^(?:ERR_|MODULE_NOT_FOUND|ABORT_ERR)/.test(error?.code || '')) throw error;
  const detail = error?.name === 'PasswordException' ? 'PDF 需要密码' : String(error?.message || '文件格式无法识别').replace(/\s+/g, ' ').trim().slice(0, 180);
  return '解析失败：' + detail;
}

// 主进程先建立文档索引再启动模型。手机派单和电脑手选附件使用同一套分页、Office 解析、文档缓存和读取工具。
async function taskAttachment(file, dest, chatId, caps, documents) {
  const mime = file.mime === 'application/octet-stream' ? knownTypes[path.extname(file.name).toLowerCase()] || file.mime : file.mime;
  const base = { id: file.fileId, name: file.name, mime, size: file.total };
  const { validateFile, nonPdfDocument, pdfPages } = await import('../doc/formats.mjs');
  let doc, text;
  try {
    const pic = await photoPart({ ...file, mime });
    if (pic) return { attachment: { ...base, kind: 'image', mime: pic.mimeType }, pic };
    validateFile(base, true);
    if (mime === 'application/pdf' || /\.pdf$/i.test(file.name)) ({ doc, text } = await readPdf(file.path, pdfPages));
    else {
      const source = new File([await openAsBlob(file.path)], file.name, { type: mime });
      // 安装包会裁掉开发用的 XML 库；使用现有 Word 解析器随包携带的那一份。
      ({ doc, text } = await nonPdfDocument(source, officeXmlParser,
        async () => (await require('mammoth').extractRawText({ path: file.path })).value));
    }
  } catch (e) {
    const note = parseFailure(e);
    return { attachment: { ...base, kind: 'reference', path: dest, label: file.name, note }, excerpt: note };
  }
  const stored = await documents.store({ chatId, name: file.name, ...doc });
  const scannedOnly = doc.scanned.length === doc.pages.length;
  const tokens = estimateTokens(text), context = caps.context || 128000;
  const mode = scannedOnly ? 'paged' : caps.tools === false && tokens < context ? 'inline' : autoMode(tokens, context);
  try {
    if (mode !== stored.mode) await documents.setMode({ chatId, docId: stored.docId, mode });
  } catch (e) { await documents.remove({ chatId, docId: stored.docId }); throw e; }
  return { attachment: { ...base, kind: 'document', ...(mode === 'inline' && { text }),
    doc: { docId: stored.docId, mode, tokens, pages: doc.pages.length, outline: doc.outline, scanned: doc.scanned } },
    excerpt: mode === 'inline' ? text : '按需翻页的文档 ' + JSON.stringify(file.name) + '，doc=' + stored.docId + '，共 ' + doc.pages.length + ' 页。' };
}

module.exports = { checkTaskSizes, taskAttachment, parseFailure };
