// 视频分析（设计文档 1.7「视频分析：先用程序看每一帧，再挑关键帧给看图模型」）。
// 纯函数部分不依赖 DOM、不加任何依赖；只有末尾的 decodeVideo 依赖 HTMLVideoElement + canvas，
// 供浏览器/Electron 渲染进程用，单独导出。
//
// 约定：一段视频抽成一串 GrayFrame，下标 i 对应时间 frames[i].t（秒）。
// verticalShifts 返回的位移序列 shifts[i] 表示「第 i 帧到第 i+1 帧内容上下错开多少像素」，
// 正数 = 内容向下移动（下一帧的画面是上一帧整体下移 s 像素），负数 = 向上移动。
// 位移是相对量（相邻帧之间），不是绝对位置，所以 summarizeShake 里的「幅度」就是 |位移|。

export type Rect = { x: number; y: number; width: number; height: number };

export type GrayFrame = {
  t: number; // 秒
  width: number;
  height: number;
  data: Uint8Array; // 灰度 0..255，按行存储，长度 = width * height
};

// 把 region 夹到帧尺寸内，返回 [x0, x1) × [y0, y1) 的整数范围。
function clampRegion(region: Rect | undefined, w: number, h: number): { x0: number; x1: number; y0: number; y1: number } {
  if (!region) return { x0: 0, x1: w, y0: 0, y1: h };
  const x0 = Math.max(0, Math.min(w, Math.floor(region.x)));
  const y0 = Math.max(0, Math.min(h, Math.floor(region.y)));
  const x1 = Math.max(x0, Math.min(w, Math.ceil(region.x + region.width)));
  const y1 = Math.max(y0, Math.min(h, Math.ceil(region.y + region.height)));
  return { x0, x1, y0, y1 };
}

/** 相邻帧平均绝对差（可限定区域）。返回长度 = frames.length - 1，diff[i] = 第 i 帧与第 i+1 帧的差异。 */
export function frameDiffs(frames: GrayFrame[], region?: Rect): number[] {
  const out: number[] = [];
  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1];
    const cur = frames[i];
    const w = Math.min(prev.width, cur.width);
    const h = Math.min(prev.height, cur.height);
    const r = clampRegion(region, w, h);
    let sum = 0;
    let cnt = 0;
    for (let y = r.y0; y < r.y1; y++) {
      for (let x = r.x0; x < r.x1; x++) {
        sum += Math.abs(prev.data[y * prev.width + x] - cur.data[y * cur.width + x]);
        cnt++;
      }
    }
    out.push(cnt ? sum / cnt : 0);
  }
  return out;
}

/** 指定区域每帧的平均亮度（灰度均值）。返回长度 = frames.length。 */
export function regionBrightness(frames: GrayFrame[], region: Rect): number[] {
  return frames.map((f) => {
    const r = clampRegion(region, f.width, f.height);
    let sum = 0;
    let cnt = 0;
    for (let y = r.y0; y < r.y1; y++) {
      for (let x = r.x0; x < r.x1; x++) {
        sum += f.data[y * f.width + x];
        cnt++;
      }
    }
    return cnt ? sum / cnt : 0;
  });
}

// 把一帧按面积平均缩小到 dw×dh（相当于 OpenCV 的 INTER_AREA），供 verticalShifts 先缩小再算，减少计算量。
function downscaleGray(f: GrayFrame, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh);
  const { width: w, height: h, data } = f;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor((y * h) / dh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor((x * w) / dw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / dw));
      let sum = 0;
      let cnt = 0;
      for (let yy = y0; yy < y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx < x1; xx++) {
          sum += data[row + xx];
          cnt++;
        }
      }
      out[y * dw + x] = Math.round(sum / cnt);
    }
  }
  return out;
}

// 在缩小后的灰度图上找「cur 相对 prev 向下错开多少像素」：在 ±maxShift 内找平均绝对差最小的位移。
// 返回缩略图坐标下的位移（整数）。
function bestVerticalShiftScaled(
  prev: Uint8Array,
  cur: Uint8Array,
  w: number,
  h: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  maxShift: number,
): number {
  let bestS = 0;
  let bestErr = Infinity;
  for (let s = -maxShift; s <= maxShift; s++) {
    // cur[y] ≈ prev[y - s]，两者都有内容的行是 [max(0, s), min(h, h + s))，再和 region 求交。
    const a0 = Math.max(y0, Math.max(0, s));
    const a1 = Math.min(y1, Math.min(h, h + s));
    if (a1 <= a0) continue;
    let sum = 0;
    let cnt = 0;
    for (let y = a0; y < a1; y++) {
      const pr = (y - s) * w;
      const cr = y * w;
      for (let x = x0; x < x1; x++) {
        sum += Math.abs(prev[pr + x] - cur[cr + x]);
        cnt++;
      }
    }
    const err = sum / cnt;
    if (err < bestErr) {
      bestErr = err;
      bestS = s;
    }
  }
  return bestS;
}

// 相邻帧上下错位的像素数（区域可限定）。性能：先把帧缩到约 160 像素宽再算，结果按比例换回原像素，
// 所以结果是整像素的近似值（量化到约「原宽/160」像素）。
const DOWN_W = 160;

export function verticalShifts(
  frames: GrayFrame[],
  opts?: { region?: Rect; maxShift?: number },
): number[] {
  const maxShift = opts?.maxShift ?? 160;
  const n = frames.length;
  if (n < 2) return [];
  const w0 = frames[0].width;
  const h0 = frames[0].height;
  const scale = Math.min(1, DOWN_W / w0); // 原帧比 160 还窄时不要放大
  const dw = Math.max(1, Math.round(w0 * scale));
  const dh = Math.max(1, Math.round(h0 * scale));
  const full = clampRegion(opts?.region, w0, h0);
  const rx0 = Math.max(0, Math.min(dw, Math.floor(full.x0 * scale)));
  const rx1 = Math.max(rx0, Math.min(dw, Math.ceil(full.x1 * scale)));
  const ry0 = Math.max(0, Math.min(dh, Math.floor(full.y0 * scale)));
  const ry1 = Math.max(ry0, Math.min(dh, Math.ceil(full.y1 * scale)));
  const msScaled = Math.max(1, Math.round(maxShift * scale));

  const out: number[] = [];
  for (let i = 1; i < n; i++) {
    const prev = downscaleGray(frames[i - 1], dw, dh);
    const cur = downscaleGray(frames[i], dw, dh);
    const s = bestVerticalShiftScaled(prev, cur, dw, dh, rx0, rx1, ry0, ry1, msScaled);
    out.push(Math.round(s / scale));
  }
  return out;
}

/**
 * 亮度序列 → 闪烁频率。阈值用自适应（最亮和最暗的中点），
 * 用相邻上升沿的间隔求平均频率（首帧就亮时，用「上升沿个数 ÷ 时长」会少数一次，所以不用）。
 * edges 是上升沿所在的帧序号；少于两个上升沿时 hz = 0。
 */
export function blinkFrequency(brightness: number[], fps: number): { hz: number; edges: number[] } {
  const n = brightness.length;
  if (n < 2) return { hz: 0, edges: [] };
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of brightness) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const thr = (lo + hi) / 2;
  const edges: number[] = [];
  for (let i = 1; i < n; i++) {
    // 从暗到亮（或从亮到更亮跨过阈值）算一个上升沿。
    if (brightness[i - 1] < thr && brightness[i] >= thr) edges.push(i);
  }
  if (edges.length < 2) return { hz: 0, edges };
  let sum = 0;
  for (let j = 1; j < edges.length; j++) {
    const dt = (edges[j] - edges[j - 1]) / fps; // 相邻上升沿间隔（秒）
    if (dt > 0) sum += 1 / dt; // 每段间隔各自的频率
  }
  const hz = sum / (edges.length - 1); // 相邻间隔频率的平均
  return { hz, edges };
}

// 停稳阈值：之后每帧位移都不超过它，算「基本停稳」。
const SETTLE_PX = 4;
// 来回弹阈值：一次位移幅度达到它，算一次「弹」。
const BOUNCE_PX = 8;
// 同一个运动段内部允许的小间隙（帧数），超过就算两个段；用来把「滚动」和「最后的来回弹」分开。
const EPISODE_GAP_FRAMES = 4;

/**
 * 位移序列 → 抖动的结论。
 * - bounceCount：来回弹的次数（|位移| ≥ 8 像素算一次，只统计最后一次运动段，即紧挨着停稳之前的来回弹）。
 * - maxPx：该段的最大幅度（像素）。
 * - settledAt：停稳时间（秒）= 从那之后每帧位移都 ≤ 4 像素的第一帧的时间；始终没大动过则为 0；直到末尾都没停则为 null。
 * - ranges：发生明显运动的时间段（秒），最后一段就是「来回弹」那一段。
 */
export function summarizeShake(
  shifts: number[],
  fps: number,
): { bounceCount: number; maxPx: number; settledAt: number | null; ranges: [number, number][] } {
  const n = shifts.length;
  const abs = new Float64Array(n);
  for (let i = 0; i < n; i++) abs[i] = Math.abs(shifts[i]);

  // 停稳：位移是「第 i 帧到第 i+1 帧」的相对量，第 0 帧之前没有位移（视为 0）。
  // 「停稳帧」= 其后所有位移都 ≤ 阈值的第一帧。k=0 时说明第一帧就静止，时间记 0；
  // k>0 时，位移下标 k 到达的是第 k+1 帧，所以时间 = (k+1)/fps。
  let settledAt: number | null = null;
  for (let k = 0; k < n; k++) {
    let ok = true;
    for (let m = k; m < n; m++) {
      if (abs[m] > SETTLE_PX) {
        ok = false;
        break;
      }
    }
    if (ok) {
      settledAt = k === 0 ? 0 : (k + 1) / fps;
      break;
    }
  }

  // 明显运动段：|位移| ≥ 阈值 的活动帧，允许中间夹 ≤ gap 帧的小位移，超过就分段。
  // 这样能把「一开始的滚动」和「最后的来回弹」分开（中间隔着几帧安静）。
  const episodes: { start: number; end: number }[] = [];
  let i = 0;
  while (i < n) {
    if (abs[i] >= BOUNCE_PX) {
      const start = i;
      let last = i;
      i++;
      let quiet = 0;
      while (i < n) {
        if (abs[i] >= BOUNCE_PX) {
          last = i;
          quiet = 0;
        } else {
          quiet++;
          if (quiet > EPISODE_GAP_FRAMES) break;
        }
        i++;
      }
      episodes.push({ start, end: last });
    } else {
      i++;
    }
  }

  if (episodes.length === 0) {
    return { bounceCount: 0, maxPx: 0, settledAt, ranges: [] };
  }

  // 来回弹 = 最后一次明显运动段（紧挨停稳之前的那一段）。段的时间端点对应「位移到达的那一帧」，
  // 即位移下标 +1 的那一帧，所以用 (下标+1)/fps 换算成秒。
  const bounce = episodes[episodes.length - 1];
  let bounceCount = 0;
  let maxPx = 0;
  for (let k = bounce.start; k <= bounce.end; k++) {
    if (abs[k] >= BOUNCE_PX) bounceCount++;
    if (abs[k] > maxPx) maxPx = abs[k];
  }
  const ranges: [number, number][] = episodes.map((e) => [
    (e.start + 1) / fps,
    (e.end + 1) / fps,
  ]);
  return { bounceCount, maxPx, settledAt, ranges };
}

/**
 * 按分数挑最值得看的几帧，避免挑相邻帧扎堆（与已选帧距离 ≤ 1 的跳过）。
 * 返回帧下标，按从小到大排序（方便按时间顺序看）。
 */
export function pickKeyFrames(score: number[], count: number): number[] {
  const n = score.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => score[b] - score[a]);
  const picked: number[] = [];
  for (const idx of order) {
    if (picked.length >= count) break;
    if (picked.some((p) => Math.abs(p - idx) <= 1)) continue;
    picked.push(idx);
  }
  return picked.sort((a, b) => a - b);
}

// —— decodeVideo：浏览器/Electron 渲染进程里用 <video> + canvas 按指定帧率取帧、转灰度 ——

function toGrayFrame(rgba: Uint8ClampedArray, width: number, height: number, t: number): GrayFrame {
  const data = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    // 用与 OpenCV BGR2GRAY 相同的亮度系数，保证两端算出来的灰度一致。
    data[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return { t, width, height, data };
}

function seekTo(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('视频 seek 失败'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.currentTime = t;
  });
}

/**
 * 把 Blob 解码成灰度帧序列。只取前 maxFrames 帧，帧间隔 1/fps 秒。
 * 依赖 DOM（HTMLVideoElement / canvas），只在浏览器/Electron 渲染进程里用。
 */
export async function decodeVideo(file: Blob, fps: number, maxFrames: number): Promise<GrayFrame[]> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.src = url;
    video.muted = true;
    video.playsInline = true;
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('视频无法解码'));
    });
    if (!(video.videoWidth > 0 && video.videoHeight > 0)) {
      throw new Error('视频没有可读的画面');
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('无法创建 canvas 上下文');

    const step = 1 / fps;
    const n = Math.min(Math.floor(video.duration * fps), maxFrames);
    const frames: GrayFrame[] = [];
    for (let i = 0; i < n; i++) {
      const t = Math.min(i * step, Math.max(0, video.duration - 1e-3));
      await seekTo(video, t);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      frames.push(toGrayFrame(img.data, canvas.width, canvas.height, i * step));
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
  }
}
