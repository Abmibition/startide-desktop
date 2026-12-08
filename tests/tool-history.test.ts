import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Message, ToolActivity } from "../src/types";
const complete = vi.fn();
vi.mock("../src/service", () => ({
  api: { complete: (input: unknown) => complete(input) },
}));
import { toRequestMessages, toolRecords } from "../src/protocol";
import { compressContext, pruneTarget } from "../src/compact";

const tool = (callId: string, preview: string, extra: Partial<ToolActivity> = {}): ToolActivity => ({
  callId,
  server: "__workspace__",
  name: "workspace_run",
  args: { command: "dir " + callId },
  status: "done",
  preview,
  ...extra,
});
const user = (id: string, content: string): Message => ({ id, role: "user", content, createdAt: 0 });
const assistant = (id: string, content: string, tools?: ToolActivity[], extra: Partial<Message> = {}): Message => ({
  id,
  role: "assistant",
  content,
  tools,
  createdAt: 0,
  ...extra,
});
const text = (message: { content: unknown }) =>
  typeof message.content === "string" ? message.content : JSON.stringify(message.content);
const prefs = { automatic: true, threshold: 80, keep: 2 };
beforeEach(() => complete.mockReset().mockResolvedValue({ text: "合并后的摘要" }));

describe("跨轮工具记录", () => {
  it("attaches the previous turn's tool results to the next user message", () => {
    const history = [
      user("u1", "看看目录"),
      assistant("a1", "目录里有 a.txt", [tool("c1", "a.txt\nb.txt")]),
      user("u2", "a.txt 是什么"),
    ];
    const out = toRequestMessages(history, { toolHistory: true });
    expect(out).toHaveLength(3);
    expect(text(out[0])).not.toContain("tool_history");
    expect(text(out[1])).toBe("目录里有 a.txt");
    expect(text(out[2])).toContain("<tool_history>");
    expect(text(out[2])).toContain("workspace_run");
    expect(text(out[2])).toContain("a.txt\nb.txt");
    expect(text(out[2]).endsWith("a.txt 是什么")).toBe(true);
  });
  it("renders earlier turns byte-for-byte the same as the chat grows (prompt cache stays valid)", () => {
    const first = [user("u1", "一"), assistant("a1", "好", [tool("c1", "结果一")]), user("u2", "二")];
    const later = [...first, assistant("a2", "好", [tool("c2", "结果二")]), user("u3", "三")];
    const before = toRequestMessages(first, { toolHistory: true });
    const after = toRequestMessages(later, { toolHistory: true });
    expect(JSON.stringify(after.slice(0, before.length))).toBe(JSON.stringify(before));
    expect(text(after[4])).toContain("结果二");
  });
  it("adds nothing for the Claude Code engine, which keeps its own transcript", () => {
    const history = [user("u1", "一"), assistant("a1", "好", [tool("c1", "结果一")]), user("u2", "二")];
    expect(text(toRequestMessages(history)[2])).toBe("二");
  });
  it("keeps the head and tail of a long result and states the original size", () => {
    const preview = "开头" + "中".repeat(20000) + "结尾";
    const record = toolRecords([tool("c1", preview, { size: 50000 })]);
    expect(record).toContain("开头");
    expect(record).toContain("结尾");
    expect(record).toContain("中间省略");
    expect(record).toContain("原始输出 50000 字");
    expect(record.length).toBeLessThan(5000);
  });
  it("caps one answer's records and points to the spilled full output", () => {
    const tools = Array.from({ length: 10 }, (_, index) => tool("c" + index, "行".repeat(6000), index === 9 ? { spill: "C:\\Temp\\StarTide-tool-output\\x\\c9.txt" } : {}));
    const record = toolRecords(tools);
    expect(record.length).toBeLessThan(25000);
    expect(record).toContain("[10] workspace_run");
    expect(record).toContain("C:\\Temp\\StarTide-tool-output\\x\\c9.txt");
  });
  it("still carries tool results of an answer that failed before writing any text", () => {
    const history = [
      user("u1", "跑一下"),
      assistant("a1", "", [tool("c1", "退出码 0\n完成")], { error: "连接中断" }),
      user("u2", "继续"),
    ];
    const out = toRequestMessages(history, { toolHistory: true });
    expect(out.map((message) => message.role)).toEqual(["user", "user"]);
    expect(text(out[1])).toContain("退出码 0");
  });
  it("sends a brief record for turns at or before the prune boundary", () => {
    const long = "甲".repeat(3000);
    const history = [user("u1", "一"), assistant("a1", "好", [tool("c1", long)]), user("u2", "二"), assistant("a2", "好", [tool("c2", long)]), user("u3", "三")];
    const out = toRequestMessages(history, { toolHistory: true, pruneUpto: "u2" });
    expect(text(out[2]).length).toBeLessThan(800);
    expect(text(out[4]).length).toBeGreaterThan(3000);
  });
});

describe("先剪工具结果，再摘要", () => {
  const big = (index: number) => [
    user("u" + index, "第" + index + "轮"),
    assistant("a" + index, "第" + index + "轮回答", [tool("c" + index, "乙".repeat(4000))]),
  ];
  it("prunes old tool results when that alone brings the context back under the limit", () => {
    const history = [...Array.from({ length: 12 }, (_, index) => big(index)).flat(), user("last", "继续")];
    const upto = pruneTarget(history, undefined, 40000, 2000, prefs);
    expect(upto).toBeDefined();
    const index = history.findIndex((message) => message.id === upto);
    expect(index).toBeGreaterThan(0);
    expect(index).toBeLessThan(history.length - 1);
    expect(pruneTarget(history, undefined, 40000, 2000, prefs, upto)).toBeUndefined();
  });
  it("prunes regardless of the minimum kept-message setting but never the latest turn's results", () => {
    const history = [...Array.from({ length: 4 }, (_, index) => big(index)).flat(), user("last", "继续")];
    const upto = pruneTarget(history, undefined, 20000, 1000, { automatic: true, threshold: 80, keep: 6 });
    expect(upto).toBe("a2");
    const out = toRequestMessages(history, { toolHistory: true, pruneUpto: upto });
    expect(text(out.at(-1)!).length).toBeGreaterThan(4000);
    expect(text(out[2]).length).toBeLessThan(800);
  });
  it("leaves it to the summary when there are no tool results to prune", () => {
    const history = Array.from({ length: 20 }, (_, index) => index % 2 ? assistant("a" + index, "丙".repeat(2000)) : user("u" + index, "丁".repeat(2000)));
    expect(pruneTarget(history, undefined, 40000, 2000, prefs)).toBeUndefined();
  });
  it("keeps about 16% of the context verbatim by tokens and feeds tool records to the summary", async () => {
    const history = Array.from({ length: 20 }, (_, index) => big(index)).flat();
    const result = await compressContext({ messages: history, provider: "p", model: "m", context: 100000, keep: 2 });
    const boundary = history.findIndex((message) => message.id === result.upto);
    const kept = history.slice(boundary + 1);
    expect(kept[0].role).toBe("user");
    expect(kept.length).toBeGreaterThan(2);
    expect(kept.length).toBeLessThan(history.length / 2);
    expect(JSON.stringify(complete.mock.calls)).toContain("这一轮的工具记录");
  });
});
