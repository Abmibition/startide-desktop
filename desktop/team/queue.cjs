// 正在等名额或文件锁的调用也可以独立取消；释放后再唤醒下一项，避免轮询和重试次数限制。
class WorkQueue {
  constructor(canStart) {
    this.canStart = canStart;
    this.active = new Set();
    this.waiting = [];
  }
  async run(item, signal, work) {
    signal.throwIfAborted();
    const ready = Promise.withResolvers();
    const entry = {item, ready};
    const cancel = () => {
      const index = this.waiting.indexOf(entry);
      if (index >= 0) this.waiting.splice(index, 1);
      ready.reject(signal.reason);
      this.pump();
    };
    this.waiting.push(entry);
    signal.addEventListener('abort', cancel, {once:true});
    this.pump();
    try {
      await ready.promise;
      signal.throwIfAborted();
      return await work();
    } finally {
      signal.removeEventListener('abort', cancel);
      this.active.delete(entry);
      this.pump();
    }
  }
  pump() {
    const earlier = [];
    for (const entry of [...this.waiting]) {
      if (!this.canStart(entry.item, this.active, earlier)) { earlier.push(entry); continue; }
      this.waiting.splice(this.waiting.indexOf(entry), 1);
      this.active.add(entry);
      entry.ready.resolve();
    }
  }
}
module.exports = {WorkQueue};
