// 新功能工具组的插槽（设计文档：startide/设计/StarTide-互通-多模型协作-自动调试-设计.md）。
//
// 每个工具组是 desktop/ext/ 下的一个模块，导出：
//   id      内置工具组标识（serverId），例如 '__doc__'
//   name    执行卡片和批准弹窗上显示的名字
//   create(deps) → 实例，实例可实现：
//     tools(context)                → 本轮提供给模型的工具列表（不提供时返回 []，行为与旧版完全一致）
//     decision(name, args, context) → 'allow' | 'ask' | 'deny' | 'review'，不实现时默认 'ask'
//     call(name, args, ctx)         → MCP 格式结果 {content:[...], isError?}；ctx = {signal, context, requestId, callId, onProgress}
//     note(context, tools)          → 本组工具出现时追加的系统提示（必须只依赖 context 与 tools，保证前缀稳定、缓存可命中）
//     handlers()                    → 给界面用的接口 {方法名: input => 结果}；方法名必须以本组前缀开头（doc. team. phone. hw. media.），
//                                     并入 main.cjs 的 startide:invoke 白名单，界面用 desktop.invoke('phone.pair', {...}) 调用
//     chatsRemoved(ids)             → 这些对话已从历史里删掉，清理本组按对话存的东西（帮手问答、文档缓存等）
//     onEvent(event, value)         → 主进程发给界面的每个事件（stream、toolApproval、closing 等）也会交给这里，用于转发给手机等
//
// deps（create 的参数）：vault、providers、fetcher、emit(事件名, 值)、workspaces、data（数据目录）、getAi()、getMcp()、testMode
//
// 约定：各组只改自己的 ext/*.cjs 文件；需要从界面传进来的参数统一放在 startChat 的 input.ext（见 ai.cjs prepare 里的 context.ext）。
const GROUPS = [
  require('./ext/doc.cjs'),
  require('./ext/team.cjs'),
  require('./ext/phone.cjs'),
  require('./ext/hw.cjs'),
  require('./ext/media.cjs'),
];

const tool = (group, definition) => ({
  ...definition,
  alias: definition.alias || definition.name,
  serverId: group.id,
  serverName: group.name,
  inputSchema: definition.inputSchema || { type: 'object', properties: {}, additionalProperties: false },
  annotations: definition.annotations || {},
});

class Extensions {
  constructor(deps = {}) {
    this.groups = new Map();
    for (const group of GROUPS) this.groups.set(group.id, { group, instance: group.create(deps) || {} });
  }
  has(serverId) {
    return this.groups.has(serverId);
  }
  name(serverId) {
    return this.groups.get(serverId)?.group.name || serverId;
  }
  tools(context = {}) {
    const list = [];
    for (const { group, instance } of this.groups.values()) {
      const tools = typeof instance.tools === 'function' ? instance.tools(context) || [] : [];
      for (const definition of tools) list.push(tool(group, definition));
    }
    return list;
  }
  async decision(tool, args, context) {
    const instance = this.groups.get(tool.serverId)?.instance;
    if (!instance || typeof instance.decision !== 'function') return 'ask';
    return (await instance.decision(tool.name, args, context)) || 'ask';
  }
  async call(tool, args, ctx) {
    const instance = this.groups.get(tool.serverId)?.instance;
    if (!instance || typeof instance.call !== 'function') throw new Error('工具组未实现：' + tool.serverId);
    return instance.call(tool.name, args, ctx);
  }
  handlers() {
    const all = {};
    for (const { group, instance } of this.groups.values()) {
      if (typeof instance.handlers !== 'function') continue;
      const prefix = group.id.replace(/_/g, '') + '.';
      for (const [name, handler] of Object.entries(instance.handlers() || {})) {
        if (!name.startsWith(prefix)) throw new Error(`界面接口 ${name} 必须以 ${prefix} 开头`);
        if (typeof handler !== 'function') continue;
        all[name] = handler;
      }
    }
    return all;
  }
  onEvent(event, value) {
    for (const { instance } of this.groups.values()) {
      if (typeof instance.onEvent !== 'function') continue;
      try { instance.onEvent(event, value); } catch { /* 某一组出错不影响主进程和其他组 */ }
    }
  }
  async close() {
    await Promise.all([...this.groups.values()].map(async ({ instance }) => instance.close?.()));
  }
  // 删对话后由 main.cjs 调；某一组清理失败只记下，不影响删除本身和其他组
  async chatsRemoved(ids) {
    if (!Array.isArray(ids) || !ids.length) return;
    await Promise.all([...this.groups.values()].map(async ({ instance }) => {
      if (typeof instance.chatsRemoved !== 'function') return;
      try { await instance.chatsRemoved(ids); } catch (error) { console.warn('清理已删对话的扩展数据失败', error); }
    }));
  }
  notes(context = {}, tools = []) {
    const notes = [];
    for (const { group, instance } of this.groups.values()) {
      if (typeof instance.note !== 'function' || !tools.some((item) => item.serverId === group.id)) continue;
      const text = instance.note(context, tools);
      if (text) notes.push(text);
    }
    return notes;
  }
}

// 界面传入的扩展参数：只接受可 JSON 化的普通对象，限制大小，防止把大块数据塞进上下文
function sanitizeExt(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  try {
    const text = JSON.stringify(value);
    if (text.length > 200_000) throw new Error('扩展参数过大。');
    return JSON.parse(text);
  } catch (error) {
    if (/过大/.test(error.message)) throw error;
    return {};
  }
}

module.exports = { Extensions, sanitizeExt, GROUP_IDS: GROUPS.map((group) => group.id) };
