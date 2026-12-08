// 把模型常见的几种公式写法统一成 remark-math 认的 $$…$$（行内也用双 $，避免「$20 到 $30」被当成公式）
// 单 $…$ 是否当公式：两端不能是空白、里面不含中文；价格（$20 到 $30、$5-$10）排除
const CJK = /[　-〿㐀-鿿＀-￯]/;
const looksLikeMath = (s: string, next: string) => {
  if (/^\s|\s$/.test(s) || CJK.test(s) || /^\d/.test(next)) return false;
  if (/[\\^_=]|\d\s*[+\-*/]\s*\d/.test(s)) return true;
  // 短的字母/数字/括号组合：$A$、$Ab$、$-1$、$(-2,0,1)$、$x_1$ 之类
  return s.length <= 40 && /^[A-Za-z0-9()[\]{}+\-*/.,|'<>!≤≥≠×·∈ ]+$/.test(s) && !/^\d+(\.\d+)?$/.test(s);
};
function convert(text: string): string {
  return text
    // \[ … \]：块级公式，单独成段
    // 同一行前面已有文字（多半在列表项或句子中间）就留在行内、按大号显示，免得把列表打断
    .replace(/(^|\n)([^\n]*?)\\\[([\s\S]+?)\\\]/g, (_, nl: string, before: string, body: string) => before.trim()
      ? `${nl}${before}$$\\displaystyle ${body.trim().replace(/\s*\n\s*/g, ' ')}$$`
      : `${nl}${before}\n$$\n${body.trim()}\n$$\n`)
    // \( … \)：行内公式
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, body: string) => `$$${body.trim()}$$`)
    // 单个 $…$：只有内容像公式时才转，价格之类保持原样
    .replace(/(^|[^$\\])\$([^$\n]{1,200}?)\$(?!\$)(?=(.?))/g, (all, pre: string, body: string, next: string) => looksLikeMath(body, next) ? `${pre}$$${body}$$` : all);
}
// remark-math 把「行首 $$」当公式块：同一行后面的内容会被当成标签丢掉，收尾的 $$ 不单独成行就永远闭合不了，后面整篇都被吞成一个报错公式
function fixFlow(text: string): string {
  return text
    // 「$$ 单独一行」开的块：收尾 $$ 后面还跟着文字时，把收尾 $$ 拆到单独一行
    .replace(/(^|\n)[ \t]*\$\$[ \t]*\n([\s\S]*?)\$\$([^\n]*)/g, (_, nl: string, body: string, rest: string) => `${nl}$$\n${body.trim()}\n$$${rest.trim() ? '\n' + rest.trim() : ''}`)
    // 行首 $$ 后面直接跟内容：前面垫一个不可见字符，让它按行内公式解析（行内公式可以跨行）
    .replace(/(^|\n)([ \t]*)\$\$(?=[^\s$])/g, (_, nl: string, sp: string) => `${nl}${sp}\u2060$$`);
}
/** 代码块和行内代码原样保留，只转换其余部分 */
export function normalizeMath(text: string): string {
  if (!/[\\$]/.test(text)) return text;
  const parts = text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g);
  return parts.map((p, i) => i % 2 ? p : fixFlow(convert(p))).join('');
}
