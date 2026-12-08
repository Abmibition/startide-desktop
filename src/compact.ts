import { docInfoBlock } from "./docInfo";
import { api } from "./service";
import { cachedRecords, COMPACT_PROMPT, estimateTokens, historyBudget, toolRecords, toRequestMessages } from "./protocol";
import type { ChatSummary, Message } from "./types";
export interface CompactPrefs {
  automatic: boolean;
  threshold: number;
  /** 至少保留最近几条消息原文；实际按 token 保留约 16% 上下文 */
  keep: number;
}
// 与 DeepSeek Harness 对齐：用到 80% 触发；压缩时按 token 保留最近约 16% 上下文的原文；先剪旧工具结果，够用就不摘要
const DEFAULTS: CompactPrefs = { automatic: true, threshold: 80, keep: 6 };
const RETAIN_RATIO = 0.16;
export function loadCompactPrefs(): CompactPrefs {
  try {
    const value = JSON.parse(localStorage.getItem("startide-compact") || "{}");
    return {
      automatic: value.automatic !== false,
      threshold: [50, 60, 70, 80, 85, 90, 95].includes(value.threshold)
        ? value.threshold
        : DEFAULTS.threshold,
      keep: [2, 4, 6, 8].includes(value.keep) ? value.keep : DEFAULTS.keep,
    };
  } catch {
    return DEFAULTS;
  }
}
export function saveCompactPrefs(value: CompactPrefs) {
  localStorage.setItem("startide-compact", JSON.stringify(value));
}
export function contextTokens(messages: Message[], summary?: ChatSummary, pruneUpto?: string, toolHistory = true) {
  return toRequestMessages(messages, { summary, pruneUpto, toolHistory }).reduce(
    (total, message) => total + estimateTokens(message.content),
    0,
  );
}
/** 自动压缩触发线：所选比例，但不超过历史预算的 95%——否则最早的消息会先被静默裁掉，根本轮不到压缩 */
export function compactLimit(context: number, reserve: number, prefs: CompactPrefs) {
  return Math.min(
    (Math.max(512, context - reserve) * prefs.threshold) / 100,
    historyBudget(context, reserve) * 0.95,
  );
}
export function shouldCompact(
  messages: Message[],
  summary: ChatSummary | undefined,
  context: number,
  reserve: number,
  prefs: CompactPrefs,
  pruneUpto?: string,
) {
  return (
    prefs.automatic &&
    contextTokens(messages, summary, pruneUpto) >= compactLimit(context, reserve, prefs)
  );
}
/** 单条消息大约占多少 token（含附件文字、图片和这条回答的工具记录） */
function messageTokens(message: Message) {
  let total = estimateTokens(message.content || "");
  for (const item of message.attachments || [])
    total += item.kind === "image" ? 1000 : item.kind === "document" ? estimateTokens(item.doc?.mode === "paged" ? docInfoBlock(item) : item.text || "") : 0;
  if (message.role === "assistant") total += estimateTokens(cachedRecords(message.tools));
  return total;
}
/** 保留原文的起点：从最新往前累计到约 16% 上下文（至少 keep 条），并从一条用户消息开始，不把一轮问答拆开 */
function retainStart(messages: Message[], from: number, context: number, keep: number) {
  const target = Math.max(2000, context * RETAIN_RATIO);
  let start = messages.length, used = 0;
  while (start > from) {
    const size = messageTokens(messages[start - 1]);
    if (messages.length - start >= keep && used + size > target) break;
    used += size;
    start--;
  }
  // 全都装得下：交给调用方按条数处理
  if (start <= from) return from;
  let back = start;
  while (back > from && messages[back]?.role !== "user") back--;
  if (back > from) return back;
  let forward = start;
  while (forward < messages.length && messages[forward].role !== "user") forward++;
  return forward;
}
/**
 * 先剪旧的工具结果：保留区之前的工具记录改发精简版，不调用模型、对话原文不动。
 * 剪完能降到触发线 85% 以下就返回剪枝位置（不再摘要）；做不到返回 undefined，交给摘要。
 */
export function pruneTarget(
  messages: Message[],
  summary: ChatSummary | undefined,
  context: number,
  reserve: number,
  prefs: CompactPrefs,
  pruneUpto?: string,
) {
  const from = summary ? Math.max(0, messages.findIndex((message) => message.id === summary.upto) + 1) : 0;
  // 剪枝不动对话原文，不受「至少保留 N 条」约束：只保证最近一轮的工具结果完整，其余按 token 保留约 16%
  const start = retainStart(messages, from, context, 2);
  if (start <= from || start >= messages.length) return undefined;
  const current = pruneUpto ? messages.findIndex((message) => message.id === pruneUpto) : -1;
  if (current >= start - 1) return undefined;
  if (!messages.slice(current + 1, start).some((message) => message.role === "assistant" && message.tools?.length)) return undefined;
  const upto = messages[start - 1].id;
  return contextTokens(messages, summary, upto) < compactLimit(context, reserve, prefs) * 0.85 ? upto : undefined;
}
export async function compressContext(input: {
  messages: Message[];
  summary?: ChatSummary;
  provider: string;
  model: string;
  context: number;
  keep: number;
  /** 模型输出上限（设置里填过才有） */
  maxOutput?: number;
  progress?: (current: number, total: number) => void;
}): Promise<ChatSummary> {
  const previousAt = input.summary
    ? input.messages.findIndex((message) => message.id === input.summary!.upto)
    : -1;
  let end = retainStart(input.messages, previousAt + 1, input.context, input.keep);
  // 消息都很短、按 token 全落在保留区（多见于手动压缩短对话）：退回按条数保留最近 keep 条
  if (end <= previousAt + 1)
    end = input.messages.length > input.keep + 2 ? input.messages.length - input.keep : input.messages.length;
  if (end <= previousAt + 1) end = input.messages.length;
  const candidates = input.messages
    .slice(previousAt + 1, end)
    .filter((message) => !(message.error && !message.content && !message.tools?.length));
  if (!candidates.length) throw new Error("当前对话已经压缩，无需重复压缩。");
  const boundary = input.messages[end - 1];
  // 摘要篇幅随上下文放大（原来最多 2048 token ≈ 1300 字，长对话一压就丢细节）
  const maxOutput = Math.max(
    1024,
    Math.min(8192, input.maxOutput || 8192, Math.floor(input.context * 0.04)),
  );
  const budget = Math.max(
    256,
    Math.min(60000, Math.floor(input.context * 0.6) - maxOutput - 512),
  );
  // 逐段汇总完整前缀（含每轮的工具记录）。超长附件也分段，避免在摘要前丢掉最早的消息。
  const pieces: string[] = [];
  for (const message of candidates) {
    const item = toRequestMessages([message], { noVision: true })[0];
    let text = item
      ? typeof item.content === "string"
        ? item.content
        : JSON.stringify(item.content)
      : "";
    const records = message.role === "assistant" ? toolRecords(message.tools) : "";
    if (records) text += "\n\n【这一轮的工具记录】\n" + records;
    if (!text.trim()) continue;
    const characters = Array.from(text);
    const length = Math.max(128, budget - 100);
    for (let offset = 0; offset < characters.length; offset += length)
      pieces.push(
        `${message.role === "user" ? "用户" : "助手"}\n${characters.slice(offset, offset + length).join("")}`,
      );
  }
  const chunks:string[]=[];let pending='';
  for(const piece of pieces){if(pending&&estimateTokens(pending+'\n\n'+piece)>budget){chunks.push(pending);pending='';}pending+=(pending?'\n\n':'')+piece;}
  if(pending)chunks.push(pending);
  let summary = previousAt >= 0 ? input.summary?.text || "" : "";
  const length = Math.floor(maxOutput * 0.6);
  for (let index = 0; index < chunks.length; index++) {
    input.progress?.(index + 1, chunks.length);
    const { text } = await api.complete({
      provider: input.provider,
      model: input.model,
      maxTokens: maxOutput,
      messages: [
        {
          role: "system",
          content:
            COMPACT_PROMPT +
            `\n把已有摘要与新增内容合并成一份，控制在约 ${length} 字以内；内容太多时优先保留较新的进展、未完成的事项和具体的路径、数字。`,
        },
        {
          role: "user",
          content:
            (summary ? "已有摘要\n" + summary + "\n\n" : "") +
            "新增对话内容\n" +
            chunks[index],
        },
      ],
    });
    if (!text.trim()) throw new Error("模型返回空摘要，原有上下文已保留。");
    summary = text.trim();
  }
  if (!summary) throw new Error("没有可压缩的文本。");
  return { upto: boundary.id, text: summary, at: Date.now() };
}
