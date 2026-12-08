import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "../src/types";
const complete = vi.fn();
vi.mock("../src/service", () => ({
  api: { complete: (input: unknown) => complete(input) },
}));
import { compressContext, shouldCompact, contextTokens, loadCompactPrefs } from "../src/compact";
const messages = (n: number): Message[] =>
  Array.from({ length: n }, (_, index) => ({
    id: String(index),
    role: index % 2 ? "assistant" : "user",
    content: "第" + index + "条原文",
    createdAt: index,
  }));
beforeEach(() =>
  complete.mockReset().mockResolvedValue({ text: "合并后的摘要" }),
);
describe("上下文压缩", () => {
  it("waits until the selected percentage and defaults to 80 percent",()=>{
    const prefs={automatic:true,threshold:70,keep:6};
    expect(loadCompactPrefs().threshold).toBe(80);
    // 10000 上下文、预留 1000：70% 触发线 = 6300
    expect(shouldCompact([{...messages(1)[0],content:'中'.repeat(6200)}],undefined,10000,1000,prefs)).toBe(false);
    expect(shouldCompact([{...messages(1)[0],content:'中'.repeat(6400)}],undefined,10000,1000,prefs)).toBe(true);
  });
  it("never waits past the budget where the oldest messages would be silently dropped",()=>{
    // 90% 本应等到 8100，但历史预算只有 10000×0.85−1000=7500，触发线压到它的 95% = 7125
    const prefs={automatic:true,threshold:90,keep:6};
    expect(shouldCompact([{...messages(1)[0],content:'中'.repeat(7000)}],undefined,10000,1000,prefs)).toBe(false);
    expect(shouldCompact([{...messages(1)[0],content:'中'.repeat(7200)}],undefined,10000,1000,prefs)).toBe(true);
  });
  it("can summarize a large new tail after an earlier runtime checkpoint",async()=>{
    const result=await compressContext({messages:messages(14),summary:{upto:'10',text:'以前的执行结果',at:1},provider:'p',model:'m',context:8192,keep:6});
    expect(result.upto).toBe('13');expect(JSON.stringify(complete.mock.calls)).toContain('第11条原文');expect(JSON.stringify(complete.mock.calls)).not.toContain('第0条原文');
  });
  it("keeps recent messages and leaves every original message intact", async () => {
    const source = messages(12),
      snapshot = JSON.stringify(source);
    const result = await compressContext({
      messages: source,
      provider: "p",
      model: "m",
      context: 8192,
      keep: 6,
    });
    expect(result.upto).toBe("5");
    expect(JSON.stringify(source)).toBe(snapshot);
    expect(
      complete.mock.calls.some((call) =>
        JSON.stringify(call).includes("第0条原文"),
      ),
    ).toBe(true);
    expect(
      complete.mock.calls.some((call) =>
        JSON.stringify(call).includes("第5条原文"),
      ),
    ).toBe(true);
    expect(
      complete.mock.calls.some((call) =>
        JSON.stringify(call).includes("第6条原文"),
      ),
    ).toBe(false);
  });
  it("merges the preceding summary and only newly eligible messages", async () => {
    await compressContext({
      messages: messages(14),
      summary: { upto: "3", text: "此前事实", at: 0 },
      provider: "p",
      model: "m",
      context: 8192,
      keep: 6,
    });
    expect(JSON.stringify(complete.mock.calls[0])).toContain("此前事实");
    expect(JSON.stringify(complete.mock.calls)).not.toContain("第0条原文");
    expect(JSON.stringify(complete.mock.calls)).toContain("第7条原文");
  });
  it("fails on empty summaries and supports disabled auto compression", async () => {
    complete.mockResolvedValue({ text: "" });
    await expect(
      compressContext({
        messages: messages(4),
        provider: "p",
        model: "m",
        context: 8192,
        keep: 6,
      }),
    ).rejects.toThrow("空摘要");
    expect(
      shouldCompact(messages(12), undefined, 1000, 100, {
        automatic: false,
        threshold: 70,
        keep: 6,
      }),
    ).toBe(false);
    expect(contextTokens(messages(12))).toBeGreaterThan(0);
  });
});
