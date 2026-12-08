const READ_BUDGET = 20000;
// ai.cjs 的 estimateTokens 未导出。按同样的 UTF-16 长度、逐码点计数和每段 4 token 开销估算。
function estimateTokens(text) {
  let cjk = 0;
  for (const ch of text) if (ch.charCodeAt(0) > 0x2e7f) cjk++;
  return cjk + Math.ceil((text.length - cjk) / 4) + 4;
}
function autoMode(tokens, context) {
  return tokens <= Math.min((context > 0 ? context : 128000) / 4, 50000) ? "inline" : "paged";
}
// 只认真正像标题的首行（# 标题、第 X 章、Chapter N、1.2 小节名）。以前凡是多于一行的页都拿首行当目录，
// 上千页的书目录就有十几万字、每轮都带上，还让正文里的句子混进系统提示（安全审查 #5）。
const HEADING = /^(?:#{1,6}\s+\S|第\s*[一二三四五六七八九十百千零〇\d]+\s*[章节篇部]|(?:chapter|part|section)\s+[\dIVXLC]+\b|\d+(?:\.\d+){0,3}\s+[^\s\d.,，。:：;；]{2})/i;
function heading(text) {
  const first = text.trimStart().split(/\r?\n/, 1)[0].trim();
  if (first.length <= 60 && HEADING.test(first)) return first.replace(/^#{1,6}\s+/, "");
  return "";
}
function ranges(numbers) {
  const result = [];
  for (let i = 0; i < numbers.length;) {
    const start = numbers[i++];
    let end = start;
    while (i < numbers.length && numbers[i] === end + 1) end = numbers[i++];
    result.push(start === end ? String(start) : start + "-" + end);
  }
  return result.join(", ") || "无";
}
const TOC_ITEMS = 60, TOC_CHARS = 4000;
const tocLine = ({ title, page }) => JSON.stringify(String(title).replace(/\s+/g, " ").slice(0, 60)) + " → 第 " + page + " 页";
// 系统提示里的目录有上限：每轮请求都带，太长既费 token 又违背按需翻页；完整目录用 doc_read 读「目录」
function bookInfo(book) {
  const shown = [];
  let chars = 0;
  for (const item of book.outline) {
    const line = tocLine(item);
    if (shown.length >= TOC_ITEMS || chars + line.length > TOC_CHARS) break;
    shown.push(line); chars += line.length + 1;
  }
  const more = book.outline.length > shown.length ? "（目录共 " + book.outline.length + " 条，这里只列前 " + shown.length + " 条；完整目录用 doc_read 读 pages=\"目录\"）" : "";
  return "文件 " + JSON.stringify(book.name) + "（doc=" + JSON.stringify(book.docId) + "，共 " + book.pages + " 页）\n目录：" +
    (shown.join("；") || "无") + more + "\n扫描页：" + ranges(book.scanned);
}
/** doc_read pages="目录" 或 "目录@N"：分段返回完整目录，作为工具结果（资料）而不是系统提示 */
function readOutline(book, spec) {
  const start = Number((/^(?:目录|toc)(?:@(\d+))?$/i.exec(spec.trim()) || [])[1] || 0);
  const lines = book.outline.map(tocLine), out = [];
  let used = 0, i = start;
  for (; i < lines.length && used + estimateTokens(lines[i]) <= READ_BUDGET - 64; i++) { out.push(lines[i]); used += estimateTokens(lines[i]); }
  if (!out.length && i < lines.length) { out.push(lines[i]); i++; }
  return "目录（第 " + (start + 1) + "–" + i + " 条，共 " + lines.length + " 条）\n" + (out.join("\n") || "无") + (i < lines.length ? "\n续读：pages=\"目录@" + i + "\"" : "");
}
const outlineSpec = (spec) => typeof spec === "string" && /^\s*(?:目录|toc)(?:@\d+)?\s*$/i.test(spec);
function selectPages(spec, index) {
  if (typeof spec !== "string" || !spec.trim()) throw new Error("请填写页码，例如 120-135 或 3,7,9。");
  const parts = spec.trim().split(/[,，]/), spans = [];
  let offset = 0;
  for (const part of parts) {
    const match = /^(\d+)(?:\s*-\s*(\d+)|@(\d+))?$/.exec(part.trim());
    if (!match) throw new Error("页码格式无效。");
    const start = Number(match[1]), end = Number(match[2] || match[1]);
    if (start < 1 || start > end || end > index.at(-1).n) throw new Error("页码超出范围。");
    if (match[3]) {
      offset = Number(match[3]);
      if (parts.length !== 1 || !Number.isSafeInteger(offset)) throw new Error("页内续读请单独指定一页。");
    }
    spans.push([start, end]);
  }
  // 只遍历真实的页，重叠范围不重复读，超大数字也不会展开成数组。
  spans.sort((a, b) => a[0] - b[0]);
  let i = 0;
  const pages = index.filter(({ n }) => {
    while (i < spans.length && spans[i][1] < n) i++;
    return i < spans.length && spans[i][0] <= n;
  });
  if (!pages.length) throw new Error("所选页码没有缓存。");
  return { pages, offset };
}
async function searchPages(index, query, load) {
  if (typeof query !== "string" || !query.trim()) throw new Error("搜索词为空。");
  const escaped = query.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(escaped, "iu"), hits = [];
  for (const page of index) {
    if (page.scanned) continue;
    const text = await load(page), match = pattern.exec(text);
    if (!match) continue;
    const start = Math.max(0, match.index - 48), end = Math.min(text.length, match.index + Math.min(match[0].length, 96) + 48);
    hits.push("第 " + page.n + " 页：" + (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : ""));
    if (hits.length === 20) break;
  }
  return hits.join("\n\n") || "未找到匹配的页。";
}
async function readPages(index, spec, load) {
  const { pages, offset } = selectPages(spec, index);
  const blocks = [];
  // 给页码和续读说明留余量，两端都保证工具结果本身也在预算内。
  const budget = READ_BUDGET - 64;
  let used = 0, last;
  for (const page of pages) {
    const label = "第 " + page.n + " 页";
    let body;
    if (page.scanned) body = label + "是扫描页，今晚版本暂不能识别";
    else {
      if (blocks.length && page.tokens > budget - used) break;
      const text = await load(page), header = label + "\n";
      if (offset && (offset >= text.length || /[\uDC00-\uDFFF]/.test(text[offset]))) throw new Error("页内续读位置无效。");
      if (!blocks.length && (offset || page.tokens + estimateTokens(header) > budget)) {
        let end = offset, units = 0;
        const room = (budget - estimateTokens(header) - 4) * 4;
        for (const ch of text.slice(offset)) {
          units += ch.length + (ch.charCodeAt(0) > 0x2e7f ? 3 : 0);
          if (units > room) break;
          end += ch.length;
        }
        if (end < text.length)
          return header + text.slice(offset, end) + "\n\n已读到" + label + "的部分正文，下次用 pages=\"" + page.n + "@" + end + "\" 继续本页。";
      }
      body = header + text.slice(offset);
    }
    const cost = estimateTokens(body) + 1;
    if (blocks.length && used + cost > budget) break;
    blocks.push(body);
    used += cost;
    last = page.n;
  }
  if (blocks.length < pages.length)
    blocks.push("已读到第 " + last + " 页，达到单次阅读预算，下次从第 " + pages[blocks.length].n + " 页继续。");
  return blocks.join("\n\n");
}

module.exports = { estimateTokens, autoMode, heading, bookInfo, searchPages, readPages, readOutline, outlineSpec };
