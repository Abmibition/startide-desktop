const crypto = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { chunks, photoPart, movieSeconds } = require('./files.cjs');
const { redact } = require('./tasks.cjs');
const { cleanObserve } = require('../hw/plan.cjs');

const string = { type: 'string' }, strings = { type: 'array', items: string };
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const choice = (...values) => ({ type: 'string', enum: values });
const kind = choice('photo', 'video'), seconds = { type: 'number', exclusiveMinimum: 0, maximum: 60 };
const definitions = [
  { name: 'phone_capture', description: '请手机拍照或录制短视频，等待结果。', inputSchema: object({
    request: string, kind, seconds, fps: { type: 'integer', minimum: 1 }, question: string,
  }, ['request', 'kind']) },
  { name: 'phone_ask', description: '请人按步骤操作，可附参考图、拍摄要求和要填的数；等待人答复。', inputSchema: object({
    title: string, why: string, steps: strings, safety: string,
    reference: { description: '本任务先前的附件编号或路径，也可附圈注说明。', anyOf: [string, { type: 'object' }] },
    capture: object({ kind, when: choice('after', 'during'), seconds, target: string, mustShow: strings,
      framing: string, avoid: { anyOf: [string, strings] } }, ['kind', 'when', 'target', 'mustShow']),
    inputs: { type: 'array', items: object({ label: string, type: choice('number', 'choice'), unit: string,
      options: strings, optional: { type: 'boolean' } }, ['label', 'type']) }, expect: string,
    timeoutMinutes: { type: ['number', 'null'], exclusiveMinimum: 0, description: '默认 30 分钟，null 表示不限。' },
  }, ['title', 'why', 'steps']) },
];
const nonempty = s => typeof s === 'string' && !!s.trim();
const text = value => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });
function forPhone(args) {
  const json = JSON.stringify(args, (k, v) => {
    if (/^(?:authorization|password|api.?key|secret|token|env)$/i.test(k)) return '［已隐藏］';
    return typeof v === 'string' ? redact(v) : v;
  });
  if (Buffer.byteLength(json) > 200000) throw Error('手机请求过大，请将参考图作为附件引用');
  return JSON.parse(json);
}

function validate(kind, a) {
  if (!a || typeof a !== 'object') throw Error('缺少工具参数');
  const c = kind === 'capture' ? a : a.capture;
  if (c && (!['photo', 'video'].includes(c.kind) || (c.seconds != null && !(Number.isFinite(c.seconds) && c.seconds > 0 && c.seconds <= 60)) ||
      (c.fps != null && !(Number.isInteger(c.fps) && c.fps > 0)))) throw Error('拍摄类型、帧率或时长无效（视频最长 60 秒）');
  if (kind === 'capture' && !nonempty(a.request)) throw Error('请填写拍摄要求');
  if (kind === 'ask') {
    if (!nonempty(a.title) || !nonempty(a.why) || !Array.isArray(a.steps) || !a.steps.length || !a.steps.every(nonempty)) throw Error('请填写标题、原因和步骤');
    if (c && (!['after', 'during'].includes(c.when) || !nonempty(c.target) || !Array.isArray(c.mustShow))) throw Error('拍摄要求不完整');
    for (const i of a.inputs || []) if (!nonempty(i.label) || !['number', 'choice'].includes(i.type) ||
       (i.type === 'choice' && (!Array.isArray(i.options) || !i.options.length))) throw Error('填数要求无效');
  }
}

class Requests {
  constructor(link) { this.link = link; this.pending = new Map(); this.media = new Map(); }
  async call(name, args, ctx) {
    const kind = name === 'phone_capture' ? 'capture' : name === 'phone_ask' ? 'ask' : null;
    if (!kind) throw Error('未知的手机工具');
    const recipients = kind === 'capture' ? new Set(this.link.pairedIds()) : null;
    if (recipients && !recipients.size) throw Error('请先开启手机互通并配对一部在线手机。');
    if (!recipients && !this.link.online()) throw Error('需要一部已配对且在线的手机');
    validate(kind, args);
    const debug = ctx.context?.ext?.autodebug, capture = kind === 'capture' ? args : args.capture;
    if (debug && capture && !cleanObserve(ctx.context.hwObserve ?? debug.observe).methods.includes(capture.kind))
      throw Error('本任务未授权' + (capture.kind === 'video' ? '录像' : '拍照') + '。');
    const taskId = ctx.requestId, requestId = crypto.randomUUID();
    const settings = ctx.context?.ext?.phone || {};
    const minutes = kind === 'ask' ? (args.timeoutMinutes === undefined ? 30 : args.timeoutMinutes) :
      (settings.captureTimeoutMinutes === undefined ? 10 : settings.captureTimeoutMinutes);
    if (minutes !== null && !(Number.isFinite(minutes) && minutes > 0)) throw Error('超时必须是正数或 null');
    const expiresAt = minutes === null ? null : Date.now() + minutes * 60000;
    this.link.tasks.bindDebug(debug?.taskId, taskId);
    const allowAuto = kind === 'capture' && debug?.mode === 'full' && debug.observe === 'serial+autophoto' && debug.fixedDevice === true;
    const body = { ...forPhone(args), taskId, requestId, expiresAt, timeoutMinutes: minutes, allowAuto };
    let reference;
    if (args.reference) {
      const key = typeof args.reference === 'string' ? args.reference : (args.reference.fileId || args.reference.path);
      reference = this.media.get(taskId)?.find(f => f.path === key || f.fileId === key);
      const workspace = ctx.context?.workspace?.path;
      if (!reference && workspace && typeof key === 'string' && /\.(?:png|jpe?g|webp)$/i.test(key)) {
        const resolved = await this.link.deps.workspaces.resolve(workspace, key, false);
        reference = await this.link.files.local(resolved);
        await photoPart(reference);
      }
      if (!reference?.mime.startsWith('image/')) throw Error('请选择本任务已收到的照片或当前工作区内的参考图');
      body.reference = { ...(typeof args.reference === 'object' ? body.reference : {}), fileId: reference.fileId, name: reference.name, mime: reference.mime };
      delete body.reference.path;
    }
    ctx.signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const r = { kind, taskId, requestId, body, args, reference, resolve, reject, ctx, recipients, sent: new Map() };
      r.abort = () => this.end(r, 'canceled', () => reject(ctx.signal.reason || Error('任务已停止')));
      this.pending.set(requestId, r);
      ctx.signal?.addEventListener('abort', r.abort, { once: true });
      const expire = async () => {
        const left = expiresAt - Date.now();
        if (left > 0) { r.timer = setTimeout(expire, Math.min(left, 2147483647)); return; }
        if (kind === 'ask') {
          try {
            const result = await this.link.ai('pause', { id: taskId });
            if (result?.paused === false) throw Error('当前任务无法暂停');
          } catch (e) {
            // 旧版任务控制器还没有 pause 时，保留等待点，防止模型自行猜测下一步。
            this.link.report(Error(e.message + '，任务继续等待人工答复'));
            return;
          }
        }
        const message = kind === 'ask' ? '手机没有响应，任务已暂停等待人。' :
          r.state === 'reconnecting' ? '等待手机重连已超时，请打开手机上的 StarTide。' : '手机没有响应';
        this.end(r, 'timeout', () => resolve({ isError: true, content: [text(message)] }), undefined, message);
      };
      this.setWaiting(r, recipients && ![...recipients].some(id => this.link.active.has(id)) ? 'reconnecting' : 'waiting');
      if (expiresAt !== null) expire();
      for (const device of this.link.active.values()) this.deliver(device, r).catch(e => this.link.report(e));
    });
  }
  setWaiting(r, state) {
    if (r.state === state) return;
    if (state === 'reconnecting' && r.kind === 'capture') r.body.allowAuto = false;
    r.state = state;
    this.record(r, state).catch(e => this.link.report(e));
    r.ctx.onProgress?.(state === 'reconnecting' ? '等待手机重连' : r.kind === 'ask' ? '等待你做一步' : '等待手机拍摄');
    this.link.emit({ ...r.body, kind: r.kind, body: r.body, callId: r.ctx.callId,
      debugTaskId: r.ctx.context?.ext?.autodebug?.taskId, ...(r.kind === 'capture' && { captureKind: r.body.kind }), state });
  }
  connectionChanged() {
    const paired = new Set(this.link.pairedIds());
    for (const r of this.pending.values()) {
      if (!r.recipients) continue;
      // 重新配对会产生新的授权，旧请求只能交给发起时仍然有效的手机。
      for (const id of r.recipients) if (!paired.has(id)) r.recipients.delete(id);
      if (!r.recipients.size) this.end(r, 'canceled', () => r.reject(Error('原手机配对已撤销，拍摄请求已取消。')));
      else if (![...r.recipients].some(id => this.link.active.has(id))) this.setWaiting(r, 'reconnecting');
    }
  }
  async deliver(device, r) {
    if (r.recipients && (!r.recipients.has(device.id) || (r.sent.has(device.id) && r.sent.get(device.id) === device.session))) return;
    if (r.body.expiresAt !== null && Date.now() >= r.body.expiresAt) return;
    if (r.reference) {
      for await (const part of chunks(r.reference)) {
        if (!this.pending.has(r.requestId) || !this.link.send(device, 'file', part)) return;
        // 给同一中转连接上的进度、批准和心跳留出吞吐，长参考图也能一次传完。
        if (device.via === 'relay') await delay(25);
        if (device.socket.stream.writableNeedDrain) await new Promise(resolve => {
          const done = () => { device.socket.stream.off('drain', done); device.socket.off('close', done); resolve(); };
          device.socket.stream.once('drain', done); device.socket.once('close', done);
        });
      }
    }
    if (this.pending.has(r.requestId) && this.link.send(device, r.kind, r.body)) {
      if (r.recipients) r.sent.set(device.id, device.session);
      this.setWaiting(r, 'waiting');
    }
  }
  record(r, state, answer) {
    const entry = { kind: r.kind, request: r.body, taskId: r.taskId, debugTaskId: r.ctx.context?.ext?.autodebug?.taskId, state, answer, at: Date.now() };
    r.saved = (r.saved || Promise.resolve()).catch(() => {}).then(() => this.link.deps.vault.write('phone-request-' + r.requestId, entry));
    return r.saved;
  }
  end(r, state, done, answer, message) {
    if (!this.pending.delete(r.requestId)) return;
    clearTimeout(r.timer);
    r.ctx.signal?.removeEventListener('abort', r.abort);
    const event = { requestId: r.requestId, taskId: r.taskId, callId: r.ctx.callId, debugTaskId: r.ctx.context?.ext?.autodebug?.taskId, state, ...(message && { message }) };
    this.link.emit({ kind: r.kind, ...event, ...(answer && { result: answer }) });
    this.link.broadcast(r.kind, event);
    return this.record(r, state, answer).then(done, e => { this.link.report(e); r.reject(e); });
  }
  async submit(kind, input, route) {
    const r = this.pending.get(input.requestId);
    if (!r || r.kind !== kind) throw Error('请求已结束或编号无效');
    if (route && r.recipients && !r.recipients.has(route.id)) throw Error('这项拍摄请求未发给这台手机。');
    const status = input.status;
    if (!['done', 'cannot', 'canceled', 'cancelled', 'refused'].includes(status)) throw Error('答复状态无效');
    if (kind === 'ask' && status === 'cannot' && !nonempty(input.reason)) throw Error('请填写做不了的原因');
    if (kind === 'ask' && status === 'done') {
      const checked = input.checkedSteps;
      if (!Array.isArray(checked) || !r.body.steps.every((s, i) => checked.includes(s) || checked.includes(i) || checked[i] === true)) throw Error('请逐项勾选已完成的步骤');
      for (const item of r.args.inputs || []) {
        const v = input.inputs?.[item.label];
        if (item.optional && (v == null || v === '')) continue;
        if (item.type === 'choice' ? !item.options.includes(v) : (v == null || v === '' || !Number.isFinite(Number(v)))) throw Error('请填写有效的' + item.label);
      }
    }
    const files = await this.link.files.resolve(route?.id, input.files);
    const required = kind === 'capture' ? r.args.kind : r.args.capture?.kind;
    if (status === 'done' && required && !files.some(f => f.mime.startsWith(required === 'video' ? 'video/' : 'image/'))) throw Error('请附上所要求的照片或视频');
    for (const f of files.filter(f => f.mime.startsWith('video/'))) {
      f.duration = await movieSeconds(f.path) ?? f.duration ?? input.duration;
      if (!(Number.isFinite(f.duration) && f.duration > 0 && f.duration <= 60)) throw Error('请提供视频实际时长（最多 60 秒）');
    }
    const result = { status, files, media: files, at: Date.now() };
    for (const k of ['note', 'inputs', 'reason', 'checkedSteps', 'annotations', 'duration', 'fps']) if (input[k] != null) result[k] = input[k];
    // 解析视频和读取附件会让出队列；电脑撤销手机后，这份答复不能再结束人工确认。
    if (route) this.link.requireGrant(route);
    if (!this.pending.has(r.requestId)) throw Error('请求已被另一端处理');
    this.media.set(r.taskId, [...(this.media.get(r.taskId) || []), ...files]);
    await this.end(r, status, () => {
      // 看图可能耗时，先释放手机消息队列，让暂停、停止和其他设备的批准照常到达。
      this.modelResult(r, result).then(r.resolve, r.reject);
    }, result);
    return {};
  }
  async modelResult(r, result) {
    const content = [text(result)], context = r.ctx.context || {}, vision = context.ext?.team?.vision;
    const images = (await Promise.all(result.files.map(photoPart))).filter(Boolean);
    if (context.computerVision !== false) content.push(...images);
    else if (images.length && vision?.provider && vision.model) {
      const question = r.args.question || r.args.capture?.target || r.args.request || r.args.title;
      const urls = images.map(i => 'data:' + i.mimeType + ';base64,' + i.data);
      const mcp = this.link.deps.getMcp?.();
      const helper = mcp?.extensions?.tools(context).find(t => t.serverId === '__team__' && t.name === 'ask_helper');
      if (helper) {
        const answer = await mcp.call(helper, { role: 'vision', task: question, context: result.note || '', images: urls },
          { ...r.ctx, signal: r.ctx.signal || new AbortController().signal, callId: crypto.randomUUID(), requestId: r.taskId, context });
        return { content: [...content, ...answer.content.filter(c => c.type === 'text')], ...(answer.isError && { isError: true }) };
      }
      if (context.ext.team.askBeforeHelp) return { isError: true, content: [...content, text('照片已保存，电脑端尚未提供看图帮手的批准接口。')] };
      const parts = [text(question), ...urls.map(url => ({ type: 'image_url', image_url: { url } }))];
      const answer = await this.link.deps.getAi().complete({ ...vision, messages: [{ role: 'user', content: parts }] }, { signal: r.ctx.signal });
      content.push(text(answer.text));
    }
    return { content };
  }
  close() {
    return Promise.all([...this.pending.values()].map(r => this.end(r, 'canceled', () => r.reject(Error('手机互通已关闭')))));
  }
}
module.exports = { definitions, Requests };
