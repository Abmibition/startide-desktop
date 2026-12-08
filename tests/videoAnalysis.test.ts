import { describe, expect, it } from 'vitest';
import {
  frameDiffs,
  regionBrightness,
  verticalShifts,
  blinkFrequency,
  summarizeShake,
  pickKeyFrames,
  type GrayFrame,
} from '../src/videoAnalysis';

// 造帧工具：content 是一张比帧更大的纹理图，帧 = content 在某个纵向偏移处裁出的窗口。
// 相邻两帧窗口偏移之差就是「内容在画面里移动了多少」，verticalShifts 应该把它找回来。
function makeContent(w: number, h: number): Uint8Array {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // 确定性伪随机纹理：两个方向都有高频变化，纵向错位没有歧义。
      data[y * w + x] = ((x * 73856093) ^ (y * 19349663)) & 255;
    }
  }
  return data;
}

// 直接构造：给定画面里「内容向下移动多少像素」的序列，反推窗口偏移。
const FRAME_W = 320;
const FRAME_H = 240;
const CONTENT_H = FRAME_H + 80;

function frameSeq(moveDown: number[]): GrayFrame[] {
  const content = makeContent(FRAME_W, CONTENT_H);
  const frames: GrayFrame[] = [];
  // 窗口起点：内容向下移动 +d 意味着窗口在 content 里上移 d。
  let off = 80; // 留出 ±80 的余量
  frames.push(frame(0));
  for (let i = 0; i < moveDown.length; i++) {
    off -= moveDown[i];
    frames.push(frame(i + 1));
  }
  return frames;

  function frame(i: number): GrayFrame {
    return {
      t: i / 24,
      width: FRAME_W,
      height: FRAME_H,
      data: content.slice(off * FRAME_W, off * FRAME_W + FRAME_H * FRAME_W),
    };
  }
}

describe('frameDiffs / regionBrightness', () => {
  it('计算相邻帧平均绝对差', () => {
    const a: GrayFrame = { t: 0, width: 4, height: 4, data: new Uint8Array(16).fill(0) };
    const b: GrayFrame = { t: 1, width: 4, height: 4, data: new Uint8Array(16).fill(10) };
    expect(frameDiffs([a, b])).toEqual([10]);
  });

  it('区域亮度取指定区域均值', () => {
    const f: GrayFrame = { t: 0, width: 4, height: 4, data: new Uint8Array(16).fill(0) };
    for (let x = 0; x < 4; x++) f.data[x] = 100; // 只有第一行是 100
    const bright = regionBrightness([f], { x: 0, y: 0, width: 4, height: 1 });
    expect(bright).toEqual([100]);
    const all = regionBrightness([f], { x: 0, y: 0, width: 4, height: 4 });
    expect(all).toEqual([25]);
  });
});

describe('verticalShifts', () => {
  it('找回方块按已知位移上下弹的错位（内容向下为正）', () => {
    const moveDown = [40, -40, 30, -30, 22, -22, 16, -16, 12, -12, 8, -8, 6, -6, 4, -4, 2, -2, 0, 0, 0];
    const frames = frameSeq(moveDown);
    const shifts = verticalShifts(frames, { maxShift: 60 });
    // 320→160 缩到一半，偶数像素位移应能精确找回；允许 ±2 的量化余量。
    for (let i = 0; i < moveDown.length; i++) {
      expect(Math.abs(shifts[i] - moveDown[i])).toBeLessThanOrEqual(2);
    }
  });
});

describe('summarizeShake', () => {
  it('方块上下弹：次数、最大幅度、停稳时间、时间段', () => {
    const moveDown = [40, -40, 30, -30, 22, -22, 16, -16, 12, -12, 8, -8, 6, -6, 4, -4, 2, -2, 0, 0, 0];
    const s = summarizeShake(moveDown, 24);
    expect(s.bounceCount).toBe(12); // |位移|≥8 的有 40,-40,30,-30,22,-22,16,-16,12,-12,8,-8 共 12 个
    expect(s.maxPx).toBe(40);
    // 停稳：下标 14（|6|>4 之后，第一个其后都 ≤4 的位置）到达第 15 帧 = 15/24 秒
    expect(s.settledAt).toBeCloseTo(15 / 24, 6);
    expect(s.ranges.length).toBe(1);
    expect(s.ranges[0][0]).toBeCloseTo(1 / 24, 6);
    expect(s.ranges[0][1]).toBeCloseTo(12 / 24, 6);
  });

  it('静止画面：位移全为 0、停稳时间为 0', () => {
    const frames = frameSeq([0, 0, 0, 0, 0, 0]);
    const shifts = verticalShifts(frames);
    expect(shifts).toEqual([0, 0, 0, 0, 0, 0]);
    const s = summarizeShake(shifts, 24);
    expect(s.bounceCount).toBe(0);
    expect(s.maxPx).toBe(0);
    expect(s.settledAt).toBe(0);
    expect(s.ranges).toEqual([]);
  });

  it('复现真实抽搐录屏的结论（数据来自 sim/video/twitch_expected.json）', () => {
    // per_frame_vertical_shift_px[1..88] 是相邻帧位移，直接喂给 summarizeShake。
    const twitchShifts = [
      0, -103, 60, -5, -120, -112, 60, 0, 82, -115, 120, -85, -120, 0, 37, 59, 0, 50, 10, 16,
      13, 4, 6, 0, -1, -1, -1, -68, 36, -28, -25, 12, 0, 29, 24, -16, 20, -13, -11, 16,
      13, 1, -8, -6, -5, 23, -5, -4, 11, -4, 1, 4, -2, -1, 3, 2, -1, 2, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
    ];
    const s = summarizeShake(twitchShifts, 24);
    expect(s.bounceCount).toBe(16);
    expect(s.maxPx).toBe(68);
    expect(s.settledAt).toBeCloseTo(2.08, 2);
    const bounce = s.ranges[s.ranges.length - 1];
    expect(bounce[0]).toBeCloseTo(1.17, 2);
    expect(bounce[1]).toBeCloseTo(2.04, 2);
  });
});

describe('blinkFrequency', () => {
  it('5 Hz、60 帧/秒、首帧亮：频率误差 < 10%', () => {
    const fps = 60;
    const hz = 5;
    const n = fps * 3;
    const brightness: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = i / fps;
      const on = (t * hz) % 1 < 0.5; // 首帧 t=0 是亮的
      brightness.push(on ? 200 : 50);
    }
    const r = blinkFrequency(brightness, fps);
    expect(Math.abs(r.hz - hz) / hz).toBeLessThan(0.1);
    expect(r.edges.length).toBeGreaterThan(1);
  });

  it('恒定亮度：没有上升沿，频率为 0', () => {
    const r = blinkFrequency([100, 100, 100, 100], 30);
    expect(r.hz).toBe(0);
    expect(r.edges).toEqual([]);
  });
});

describe('pickKeyFrames', () => {
  it('按分数挑帧，且不挑相邻帧', () => {
    expect(pickKeyFrames([10, 1, 9, 8, 7], 2)).toEqual([0, 2]);
  });

  it('相邻帧互相排斥，挑不满就返回能挑的', () => {
    expect(pickKeyFrames([5, 6, 5, 6, 5], 3)).toEqual([1, 3]);
  });
});
