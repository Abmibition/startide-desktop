const sensitive = /authorization|cookie|password|api.?key|secret|token|private.?key|^env$/i;
const hidden = '［已隐藏］';
// 只遮「看起来是密钥」的值：键名像密钥（PASSWORD=、"apiKey": …、token: …）或已知的令牌格式。
// 以前凡是 KEY= 就把整行后面全遮掉，结果烧录命令里的 -ob RDP=… 在手机批准卡上被藏起来（等于盲批），
// 串口里的 T=24 H=58 这种传感器数据也看不到。
const secretKey = /authorization|cookie|passw(?:or)?d|pwd|api[_-]?key|secret|token|private[_-]?key|access[_-]?key|credential/i;
function redact(value) {
  return String(value ?? '')
    .replace(/((?:proxy-)?authorization\s*["']?\s*[:=]\s*["']?)(?:(?:bearer|basic|token)\s+)?[^\s"',;]+/gi, '$1' + hidden)
    .replace(/\b(?:sk-|sk_live_|ghp_|gho_|ghs_|github_pat_|xox[abpr]-|glpat-|AKIA)[A-Za-z0-9_.\-]{6,}/g, hidden)
    .replace(/(["']?)([A-Za-z_][\w.-]*)\1([ \t]*[:=][ \t]*)(["']?)([^\s"',;&|]+)\4/g,
      (m, q, key, sep, vq) => secretKey.test(key) ? q + key + q + sep + vq + hidden + vq : m);
}
function notesForSave(original, text) {
  const visible = redact(original);
  if (visible === original) return text;
  if (text === visible) return original;
  // 手机只见到脱敏后的行。保留这些行的原文，避免在别的段落补一条记录就覆盖了电脑上的凭据。
  const lines = original.split(/\r?\n/), shown = visible.split(/\r?\n/);
  const protectedLines = shown.map((value, i) => ({ value, original: lines[i] })).filter(line => line.value.includes(hidden));
  const changed = () => Error('请保留笔记中带有「［已隐藏］」的原行。修改这些行需要在电脑上操作。');
  if (lines.length !== shown.length) throw changed();
  let index = 0;
  const result = text.replace(/[^\r\n]+/g, line => {
    if (!line.includes(hidden)) return line;
    const saved = protectedLines[index++];
    if (saved?.value !== line) throw changed();
    return saved.original;
  });
  if (index !== protectedLines.length) throw changed();
  return result;
}
function clean(obj, depth = 0) {
  if (typeof obj === 'string' && /^data:[^,]*;base64,/i.test(obj)) return '［附件］';
  if (typeof obj === 'string') return redact(obj).slice(0, 4096);
  if (obj == null || typeof obj !== 'object') return obj;
  if (depth >= 5) return '…';
  if (Array.isArray(obj)) return obj.slice(0, 40).map(x => clean(x, depth + 1));
  return Object.fromEntries(Object.entries(obj).slice(0, 40).map(([k, v]) => [redact(k), sensitive.test(k) ? hidden : clean(v, depth + 1)]));
}
// 批准卡片：让人在手机上看清要批准的是什么。理由（purpose 等）排在最前；
// 参数被截断或有内容被遮时标 blind，手机端不给「允许」，请人回电脑上看全再批。
const firstKeys = ['purpose', 'reason', 'why', 'danger', 'risk'];
function card(t) {
  const out = {};
  for (const k of ['callId', 'requestId', 'closed', 'server', 'name', 'status', 'startedAt', 'finishedAt', 'size']) {
    if (k in t) out[k] = clean(t[k]);
  }
  if (t.args) {
    const raw = t.args && typeof t.args === 'object' && !Array.isArray(t.args)
      ? Object.fromEntries(Object.entries(t.args).sort(([a], [b]) => (firstKeys.indexOf(a) + 1 || 99) - (firstKeys.indexOf(b) + 1 || 99)))
      : t.args;
    const env = /(?:^|[\s"'\\/])\.env(?:\b|$)/i.test(JSON.stringify(raw));
    out.args = clean(raw);
    const text = JSON.stringify(out.args);
    if (text.length > 2048) { out.args = { summary: text.slice(0, 1024) + '…' }; out.blind = '参数太长，手机上显示不全'; }
    else if (text.includes(hidden)) out.blind = '参数里有被隐藏的内容';
    else if (text !== JSON.stringify(raw)) out.blind = '手机上无法显示完整参数';
    // .env 只遮读出来的内容，命令本身照常显示
    if (env && t.preview) out.preview = '.env 内容已隐藏';
  }
  if (typeof t.preview === 'string' && !out.preview) {
    if (/run|command|shell|automation|build|flash|serial|exec/i.test(t.name || '')) {
      const exit = /(?:退出码|exit code)\s*[:：]?\s*(-?\d+)/i.exec(t.preview);
      out.preview = '命令输出 ' + t.preview.split(/\r?\n/).length + ' 行，' + t.preview.length + ' 字符' + (exit ? '，退出码 ' + exit[1] : '');
    } else if (/read|file|fetch|get/i.test(t.name || '')) {
      // 读文件类结果可能是配置文件，含密钥的写法太多，只发摘要
      out.preview = '读到 ' + t.preview.split(/\r?\n/).length + ' 行，' + t.preview.length + ' 字符';
    } else out.preview = redact(t.preview).slice(0, 480);
  }
  return out;
}

class Tasks {
  constructor(send, deps) {
    this.send = send; this.deps = deps;
    this.byId = new Map(); this.approvals = new Map(); this.debugRequests = new Map();
  }
  task(id) {
    if (!this.byId.has(id)) this.byId.set(id, { id, taskId: id, title: '电脑任务', status: 'running', startedAt: Date.now(),
      workspace: '', step: '', cards: [], serialTail: [], userText: '', text: '', reasoning: '', revision: 0, partial: {} });
    return this.byId.get(id);
  }
  list() {
    return [...this.byId.values()].reverse().map(({ cards, serialTail, partial, userText, text, reasoning, debug, debugId, ...summary }) => summary);
  }
  detail(t) {
    const { partial, debugId, ...detail } = t;
    return detail;
  }
  bindDebug(debugId, requestId, setup) {
    if (!debugId || !requestId) return;
    const previous = this.byId.get(this.debugRequests.get(debugId) || debugId);
    const task = this.task(requestId);
    task.kind = 'autodebug'; task.debugId = debugId;
    task.debug ??= previous?.debug || { state: '', criteria: [], rounds: [], notes: '', mode: 'semi', observe: 'serial' };
    if (setup) task.debug = { ...task.debug, mode: setup.mode, observe: clean(setup.observe),
      criteria: task.debug.criteria.length ? task.debug.criteria : (setup.criteria || []).map(c => clean(c)) };
    // 电脑调试 ID 可以跨多次对话请求。较早到达的硬件事件要并回同一张任务卡。
    if (previous?.taskId === debugId && debugId !== requestId && !previous.userText && !previous.revision) {
      task.serialTail = previous.serialTail; this.byId.delete(debugId);
    }
    this.debugRequests.set(debugId, requestId);
    return task;
  }
  debugEvent(value) {
    const id = value.taskId;
    if (typeof id !== 'string' || !id) return;
    const t = this.bindDebug(id, value.requestId || this.debugRequests.get(id) || id);
    const debug = { ...t.debug };
    switch (value.kind) {
      case 'state': debug.state = redact(value.detail ?? value.state ?? (value.paused ? '已暂停' : '正在调试')); break;
      case 'round': {
        if (!Number.isInteger(value.round?.n)) return;
        const round = clean(value.round);
        debug.rounds = debug.rounds.filter(r => r.n !== round.n).concat(round).sort((a, b) => a.n - b.n);
        break;
      }
      case 'criteria': if (!Array.isArray(value.criteria)) return; debug.criteria = value.criteria.map(c => clean(c)); break;
      case 'notes': if (typeof value.text !== 'string') return; debug.notes = redact(value.text); break;
      case 'proposal': debug.state = '待确认调试方案'; break;
      default: return;
    }
    if (value.observe) debug.observe = clean(value.observe);
    if (['semi', 'full'].includes(value.mode)) debug.mode = value.mode;
    t.debug = debug;
    this.send('debug', { taskId: t.taskId, debug });
  }
  event(event, value) {
    if (!value) return;
    if (event === 'toolApproval') {
      const data = card(value);
      if (data.closed) this.approvals.delete(data.callId); else this.approvals.set(data.callId, data);
      this.send('approval', data);
      return;
    }
    if (event === 'serialTail' || (event === 'hw' && value.kind === 'serial')) {
      const id = value.requestId || this.debugRequests.get(value.taskId) || value.taskId || value.id;
      if (typeof id !== 'string' || !id) return;
      const t = this.task(id);
      // 调试后端按批发 {lines:[{at,text}]}，只取文字
      const lines = value.lines ?? value.serial ?? value.tail ?? value.text ?? value.line ?? '';
      t.serialTail = t.serialTail.concat((Array.isArray(lines) ? lines : String(lines).split(/\r?\n/)).map(s => redact(s && typeof s === 'object' ? String(s.text ?? '') : String(s)).slice(0, 512))).slice(-48);
      this.send('serialTail', { taskId: t.taskId, lines: t.serialTail });
      return;
    }
    if (event === 'hw') { this.debugEvent(value); return; }
    if (event !== 'stream' || !value.id) return;
    const fresh = !this.byId.has(value.id), t = this.task(value.id), prev = t.status, oldStep = t.step, oldTitle = t.title;
    const data = { id: value.id, taskId: value.id };
    if (typeof value.userText === 'string') data.userText = t.userText = redact(value.userText);
    if (value.title) t.title = redact(value.title).slice(0, 120);
    if (value.workspace) t.workspace = redact(value.workspace.name || value.workspace).slice(0, 100);
    if (fresh && !t.workspace) {
      const workspaceId = this.deps.getAi?.()?.active?.get(value.id)?.workspaceId;
      if (workspaceId) Promise.resolve(this.deps.workspaces?.list()).then(list => {
        const ws = list?.workspaces.find(w => w.id === workspaceId);
        if (ws) { t.workspace = redact(ws.name); this.send('tasks', { tasks: this.list() }); }
      }).catch(() => {});
    }
    if (value.tool) {
      const previous = t.cards.find(c => c.callId === value.tool.callId);
      data.tool = { ...previous, ...card(value.tool) };
      if (t.title === '电脑任务' && data.tool.args?.purpose) t.title = String(data.tool.args.purpose).slice(0, 80);
      t.cards = t.cards.filter(c => c.callId !== data.tool.callId).concat(data.tool).slice(-24);
      t.step = data.tool.name;
    }
    if (value.runStatus) { data.runStatus = clean(value.runStatus); t.step = data.runStatus.message; }
    if (typeof value.paused === 'boolean') { data.paused = value.paused; t.status = value.paused ? 'paused' : 'running'; }
    if (value.error) { data.error = t.error = redact(value.error).slice(0, 512); t.status = value.error === '已停止生成' ? 'stopped' : 'error'; }
    if (value.done) { data.done = true; if (!['error', 'stopped'].includes(t.status)) t.status = 'done'; }
    if (value.done || value.error) { t.step = ''; data.status = t.status; }
    if (value.replace) {
      t.text = redact(value.replace.content); t.reasoning = redact(value.replace.reasoning); t.partial = {};
      data.replace = { content: t.text, reasoning: t.reasoning };
    }

    // SSE 可以在密钥的任意位置切开。普通正文随到随发，保留未结束的标识符；遇到敏感前缀则等完整行脱敏。
    let delta = {};
    if (typeof value.line === 'string' && value.line.startsWith('data:')) {
      try { delta = JSON.parse(value.line.slice(5)).choices?.[0]?.delta || {}; } catch { /* SSE 结束标记没有正文 */ }
    } else if (value.line) delta.content = value.line;
    const safe = {};
    for (const k of ['content', 'reasoning_content']) {
      const buf = (t.partial[k] || '') + (typeof delta[k] === 'string' ? delta[k] : '');
      let cut = value.done || value.error ? buf.length : buf.lastIndexOf('\n') + 1;
      const rest = buf.slice(cut);
      if (rest && !t.partial[k + 'Hidden'] && !/sk-|authorization|=/i.test(rest)) {
        const word = /[A-Za-z0-9_.-]+[ \t'"]*$/.exec(rest);
        cut += word ? word.index : rest.length;
      }
      if (cut) safe[k] = redact(buf.slice(0, cut));
      // 超长无换行数据通常是编码附件，整行丢弃，直到下一个换行才恢复。
      const tail = buf.slice(cut);
      if (t.partial[k + 'Hidden']) { delete safe[k]; if (cut) t.partial[k + 'Hidden'] = false; }
      t.partial[k] = tail.length > 16384 ? '' : tail;
      if (tail.length > 16384) t.partial[k + 'Hidden'] = true;
    }
    if (Object.keys(safe).length) {
      data.line = 'data: ' + JSON.stringify({ choices: [{ delta: safe }] }) + '\n\n';
      t.text += safe.content || ''; t.reasoning += safe.reasoning_content || '';
      if (t.title === '电脑任务' && t.text.trim()) t.title = t.text.trim().split('\n')[0].slice(0, 80);
    }
    if (Object.keys(data).length > 2) this.send('stream', { ...data, revision: ++t.revision });
    if (fresh || t.status !== prev || oldStep !== t.step || oldTitle !== t.title) this.send('tasks', { tasks: this.list() });
    const completed = [...this.byId.values()].filter(t => ['done', 'error', 'stopped'].includes(t.status));
    for (const old of completed.slice(0, -24)) {
      this.byId.delete(old.taskId);
      for (const [key, id] of this.debugRequests) if (id === old.taskId) this.debugRequests.delete(key);
    }
  }
}
module.exports = { Tasks, redact, clean, card, notesForSave };
