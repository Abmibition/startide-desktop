const { nativeClaude } = require('../claude-runtime.cjs');
const { readProject, projectRecord, fingerprint } = require('../hw/project.cjs');
const { projectObserve } = require('../hw/plan.cjs');
const { dangerOf, mayFlash, readOnlyCommand, rawSerial } = require('../hw/policy.cjs');

async function projectObservation(deps, workspace) {
  const config = await readProject(deps.workspaces, workspace.path);
  if (!config || config.observe != null) return projectObserve(config);
  const record = await projectRecord(deps, workspace, config);
  const template = record?.key === fingerprint(config) ? record.template?.observe : undefined;
  return template ?? projectObserve(config);
}

function askingManager(mcp) {
  const manager = Object.create(mcp);
  // 全自动调试和协作有可自动执行的工具。逐项确认只收紧 allow，保留原判定的禁止、保护和审批凭据。
  for (const name of ['workspaces', 'extensions']) {
    const policy = mcp[name];
    if (!policy?.decision) continue;
    manager[name] = Object.create(policy);
    manager[name].decision = async (...args) => {
      const decision = await policy.decision(...args);
      return decision === 'allow' ? 'ask' : decision;
    };
  }
  if (mcp.vault) {
    manager.vault = Object.create(mcp.vault);
    manager.vault.read = async (name, ...args) => {
      const value = await mcp.vault.read(name, ...args);
      // 电脑给插件的长期免问设置不能替这一项手机任务作答。
      return name === 'mcp' ? value.map(server => ({ ...server, permission: 'ask' })) : value;
    };
  }
  return manager;
}

const guarded = new WeakSet();
function protectTools(mcp) {
  if (!mcp?.call || guarded.has(mcp)) return;
  const call = mcp.call;
  mcp.call = async function(tool, args, options) {
    const ctx = options.context;
    if (ctx?.ext?.phoneAskPermission) return call.call(askingManager(this), tool, args, options);
    if (ctx?.ext?.phoneFullPermission && tool.serverId !== '__hw__') {
      const commands = [args?.command, args?.script].filter(value => typeof value === 'string');
      // 直接操作串口的 Shell 不会经过 serial_write 的参数范围检查，即使在半自动任务里也一样。
      if (commands.some(cmd => rawSerial.test(cmd))) return { isError: true, content: [{ type: 'text',
        text: '请使用自动调试的串口工具，电脑会核对端口和已确认的在线参数范围。' }] };
      const debugCommand = ctx.ext.autodebug && tool.serverId === '__workspace__' && tool.name === 'workspace_run';
      if (commands.length && !debugCommand) {
        let config;
        try { if (ctx.workspace && this.workspaces) config = await readProject(this.workspaces, ctx.workspace.path); }
        catch {
          // 自定义烧录命令也保存在工程配置里。暂时读不出时，只能放行能独立确认为只读的命令。
          if (!commands.every(readOnlyCommand)) return { isError: true, content: [{ type: 'text',
            text: '项目配置无法读取，暂时只能执行只读查询。请在电脑上核对项目配置后重试。' }] };
        }
        for (const command of commands) {
          const danger = dangerOf(command, config || {});
          if (danger || command.trim() === config?.flash || mayFlash(command) && !readOnlyCommand(command))
            return { isError: true, content: [{ type: 'text', text: (danger ? danger + '。' : '') +
              '请通过自动调试任务执行硬件操作，以便核对烧录配置和在线参数范围。' }] };
        }
      }
    }
    return call.call(this, tool, args, options);
  };
  guarded.add(mcp);
}

function startPhoneTask(ai, input) {
  if (!['ask', 'full'].includes(input.permissionMode)) return ai.start(input);
  const permission = input.permissionMode === 'full' ? { phoneFullPermission: true } : { phoneAskPermission: true };
  input = { ...input, ext: { ...input.ext, ...permission } };
  protectTools(ai.mcp);
  if (!ai.native || input.ext.autodebug || input.ext.team) return ai.start(input);
  // 官方客户端的普通聊天可直接运行原生工具。这里沿用协作和调试的模型回合，让审批和硬件检查都经过 MCP。
  const entry = Object.create(ai);
  entry.native = null;
  entry.runLoop = options => ai.runLoop({ ...options, official: nativeClaude(options.provider, options.source.model) });
  return entry.start(input);
}
module.exports = { projectObservation, startPhoneTask };
