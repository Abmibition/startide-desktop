import {describe, expect, it} from 'vitest';
import {normalizeMath} from '../src/math';
describe('normalizeMath', () => {
  it('converts \\( \\) to inline math', () => {
    expect(normalizeMath('设 \\(K=[k_1\\ k_2]\\)；')).toBe('设 $$K=[k_1\\ k_2]$$；');
  });
  it('keeps \\[ \\] inline when text precedes it on the line', () => {
    expect(normalizeMath('3. 计算：\\[ \\det[sI-(A-BK)] \\]')).toBe('3. 计算：$$\\displaystyle \\det[sI-(A-BK)]$$');
  });
  it('puts a standalone \\[ \\] on its own lines', () => {
    expect(normalizeMath('如下：\n\\[\nx=1\n\\]\n')).toBe('如下：\n\n$$\nx=1\n$$\n\n');
  });
  it('keeps prices untouched', () => {
    expect(normalizeMath('每月 $20 到 $30 之间')).toBe('每月 $20 到 $30 之间');
  });
  it('promotes single-dollar math', () => {
    expect(normalizeMath('当 $x^2=1$ 时')).toBe('当 $$x^2=1$$ 时');
  });
  it('leaves code untouched', () => {
    const s = '用 `\\(x\\)` 和\n```\nprint("\\[a\\]")\n```\n';
    expect(normalizeMath(s)).toBe(s);
  });
  it('leaves an unfinished formula during streaming alone', () => {
    expect(normalizeMath('正在写 \\[ \\det[sI')).toBe('正在写 \\[ \\det[sI');
  });
  it('promotes short letter formulas from the screenshot', () => {
    expect(normalizeMath('只需要取 $A$ 每一行，再乘 $-1$，用 $A$ 去乘 $Ab$，算 $cA$ 时')).toBe('只需要取 $$A$$ 每一行，再乘 $$-1$$，用 $$A$$ 去乘 $$Ab$$，算 $$cA$$ 时');
    expect(normalizeMath('第 1 列 $(-2,0,1)$：')).toBe('第 1 列 $$(-2,0,1)$$：');
  });
  it('keeps more price shapes untouched', () => {
    expect(normalizeMath('$5-$10 一份')).toBe('$5-$10 一份');
    expect(normalizeMath('花了 $20$ 左右')).toBe('花了 $20$ 左右');
    expect(normalizeMath('$5 and $10')).toBe('$5 and $10');
  });
});
