// 有任务在运行（对话、画图）时阻止系统自动睡眠，任务全部结束后恢复。
// 用 prevent-app-suspension：只拦系统睡眠，屏幕仍按系统设置熄灭；合盖、手动睡眠不受影响。
class KeepAwake {
  constructor(blocker) {
    this.blocker = blocker;
    this.id = null;
  }
  update(busy) {
    if (busy && this.id === null) this.id = this.blocker.start("prevent-app-suspension");
    else if (!busy && this.id !== null) {
      if (this.blocker.isStarted(this.id)) this.blocker.stop(this.id);
      this.id = null;
    }
  }
  get active() {
    return this.id !== null;
  }
}
module.exports = { KeepAwake };
