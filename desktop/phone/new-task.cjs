const { pickModel } = require('./models.cjs');

function observation(value) {
  if (value == null || ['serial', 'serial+photo', 'serial+autophoto'].includes(value)) return value;
  const methods = value.methods;
  if (!Array.isArray(methods) || !methods.every(m => ['video', 'photo', 'confirm', 'probe', 'serial'].includes(m)) ||
      (value.notes != null && typeof value.notes !== 'string')) throw Error('请选择有效的观察方式。');
  return { methods: [...new Set(methods)], ...(value.notes && { notes: value.notes }) };
}

function taskOptions(request, models, preferred, id) {
  const kind = request.kind ?? 'chat', requested = request.permission ?? 'ask';
  if (!['chat', 'team', 'autodebug'].includes(kind)) throw Error('不支持这种任务类型。');
  if ((request.autodebug != null && kind !== 'autodebug') || (request.team != null && kind === 'chat'))
    throw Error('任务类型与所选的协作或调试设置不一致。');
  if (!['ask', 'workspace', 'full'].includes(requested)) throw Error('任务权限无效。');
  const ref = candidate => {
    const { provider, model } = pickModel(models, preferred, candidate);
    return { provider, model };
  };
  const ext = {};
  let main;
  if (kind === 'team' || (kind === 'autodebug' && request.team != null)) {
    const team = request.team;
    if (!team?.main || !Array.isArray(team.models) || team.models.some(m => !m)) throw Error('请选择主模型并填写可用模型列表。');
    const dispatch = team.dispatch ?? 'auto';
    if (!['auto', 'prefer', 'manual'].includes(dispatch)) throw Error('分派方式无效。');
    main = pickModel(models, preferred, team.main);
    if (request.model && (request.model.provider !== main.provider || request.model.model !== main.model)) throw Error('所选模型与协作主模型不一致。');
    ext.team = { main: { provider: main.provider, model: main.model }, models: team.models.map(ref), dispatch, askBeforeHelp: false, maxConcurrent: null };
  } else main = pickModel(models, preferred, request.model);
  if (kind === 'autodebug') {
    const debug = request.autodebug;
    if (typeof debug?.workspaceId !== 'string' || !debug.workspaceId || typeof debug.goal !== 'string' || !debug.goal.trim())
      throw Error('自动调试需要选择电脑上的工作区并填写目标。');
    if (!['semi', 'full'].includes(debug.mode)) throw Error('请选择半自动或全自动调试。');
    // 手机只能选择调试目标和观察方式；任务编号、设备固定及工程验证均不能由远端声明。
    ext.autodebug = { taskId: id, goal: debug.goal.trim(), criteria: [], mode: debug.mode, observe: observation(debug.observe),
      hoursLimit: null, fixedDevice: false };
  }
  return { kind, main, ext, requested };
}
module.exports = { taskOptions };
