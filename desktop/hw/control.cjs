const {setTimeout: wait} = require('node:timers/promises');

// 暂停在工具边界才生效，耗时的下载、烧录和已经发出的模型请求可以先收尾。
class TaskClock {
  constructor(input, signal, publish) {
    const debug = input.ext?.autodebug;
    const hours = debug ? (debug.hoursLimit === undefined ? 8 : debug.hoursLimit) : (input.workspaceId || input.computerEnabled ? 8 : 3);
    if (hours !== null && (!Number.isFinite(hours) || hours <= 0)) throw new Error('总时长应为正数或不限。');
    this.limit = hours === null ? Infinity : hours * 3600000;
    this.debug = !!debug;
    this.publish = publish;
    this.timeout = new AbortController();
    this.signal = AbortSignal.any([signal, this.timeout.signal]);
    this.started = Date.now();
    this.previous = 0;
    this.budgetStart = 0;
    // 一按暂停就触发：工具边界之前，正在跑的实验要马上停负载，长时间的串口等待也要回来（审查 #4）
    this.pauses = new AbortController();
    this.arm();
  }
  get pauseSignal() { return this.pauses.signal; }
  elapsed() { return this.previous + (this.paused ? 0 : Math.max(0, Date.now() - this.started)); }
  arm() {
    clearTimeout(this.timer);
    if (this.limit === Infinity || this.paused) return;
    const remaining = this.limit - (this.elapsed() - this.budgetStart);
    if (remaining > 0) {
      this.timer = setTimeout(() => this.arm(), Math.min(2147483647, Math.ceil(remaining)));
      this.timer.unref?.();
    } else if (this.debug) {
      this.expired = true;
      this.request('已达到本次授权的运行时长，继续将再授权相同时长。');
    } else this.timeout.abort(new DOMException('任务达到运行时限。', 'TimeoutError'));
  }
  request(reason = '') {
    if (this.signal.aborted) return false;
    this.requested = true;
    if (reason) this.reason = reason;
    if (!this.pauses.signal.aborted) this.pauses.abort(new DOMException(this.reason || '已请求暂停', 'AbortError'));
    return true;
  }
  async checkpoint() {
    this.signal.throwIfAborted();
    if (!this.paused && !this.expired && this.elapsed() - this.budgetStart >= this.limit) this.arm();
    while (this.requested) {
      if (!this.paused) {
        this.previous = this.elapsed();
        this.paused = true;
        clearTimeout(this.timer);
        this.gate = Promise.withResolvers();
        this.publish(true, this.reason);
      }
      if (!this.requested) break;
      const wake = this.gate.promise;
      const stopped = Promise.withResolvers();
      const abort = () => stopped.reject(this.signal.reason);
      this.signal.addEventListener('abort', abort, {once:true});
      try {
        this.signal.throwIfAborted();
        await Promise.race([wake, stopped.promise]);
      } finally { this.signal.removeEventListener('abort', abort); }
      this.signal.throwIfAborted();
    }
  }
  resume() {
    if (!this.requested || this.signal.aborted) return false;
    if (this.expired) this.budgetStart = this.elapsed();
    this.expired = false;
    this.requested = false;
    this.reason = '';
    this.pauses = new AbortController();
    if (this.paused) {
      this.started = Date.now();
      this.paused = false;
      this.gate.resolve();
      this.publish(false);
    }
    this.arm();
    return true;
  }
  close() { clearTimeout(this.timer); }
}

// Node 的单个计时器只能到约 24 天，长时间的实验按实际剩余时间等待。
async function until(at, signal) {
  while (at > Date.now()) await wait(Math.min(2147483647, at - Date.now()), undefined, {signal});
}

module.exports = {TaskClock, until};
