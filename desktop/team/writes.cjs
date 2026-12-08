const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const {WorkspaceChanges} = require('../changes.cjs');
const {normalFlash, readOnlyCommand} = require('../hw/policy.cjs');
const {WorkQueue} = require('./queue.cjs');
const writes = new Set(['workspace_write','write_file','edit_file','move_file','create_directory']);
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const caseKey = value => process.platform === 'win32' ? value.toLowerCase() : value;

const under = (base,file) => file.startsWith(base.endsWith(path.sep) ? base : base+path.sep);
const overlaps = (a,b) => a === b || under(a,b) || under(b,a);
function conflict(a,b) {
  // 同一工作区的命令可以沿联接访问区外目标，即使文件工具收到的是目标的绝对路径。
  if (a.root===b.root && (!a.paths || !b.paths)) return true;
  const left=a.paths || [a.root], right=b.paths || [b.root];
  return left.some(p=>right.some(q=>overlaps(p,q)));
}

class WorkspaceWrites {
  constructor() {
    this.queue = new WorkQueue((item, active, earlier) => ![...active, ...earlier].some(entry => conflict(item, entry.item)));
  }
  async run(tool, args, context, signal, agent, work, workspaces) {
    const root = context.workspace?.path;
    if (!root || tool.serverId === '__team__') return work();
    if (agent && tool.serverId==='__workspace__' && tool.name==='workspace_read') {
      const target=await workspaces.resolve(root,args.path,true);
      const result=await work();
      if (!result.isError && result.content[0]?.type==='text') agent.readFiles.set(caseKey(target),digest(result.content[0].text));
      return result;
    }
    const fileWrite = writes.has(tool.name);
    const command = tool.name === 'workspace_run' || tool.name === 'computer_automation';
    const source = tool.name === 'computer_automation' ? args.script : args.command;
    const commandText = typeof source === 'string' ? source.trim() : '';
    const hardware = tool.serverId === '__hw__' && ['build','flash','experiment','notes_update','project_propose','criteria_update'].includes(tool.name);
    // 已确认的编译命令即使用只读查询做模拟，也会创建调试轮次，需要和文件写入互斥。
    const programCommand = command && context.hwCommands && commandText && (normalFlash.test(commandText) ||
      commandText === context.hwConfig?.flash || context.hwBuildConfirmed && commandText === context.hwConfig?.build);
    const round = programCommand || (hardware && ['build','flash'].includes(tool.name));
    const plugin = !tool.serverId.startsWith('__') && !tool.annotations?.readOnlyHint;
    if (!fileWrite && !hardware && !plugin && !(command && (programCommand || !readOnlyCommand(commandText)))) return work();
    const realRoot = await fs.realpath(root);
    const paths = fileWrite ? [args.path, args.source, args.destination].filter(v => typeof v === 'string') : [];
    const targets = await Promise.all(paths.map(p => workspaces?.resolve ? workspaces.resolve(root, p, true) : path.resolve(realRoot, p)));
    const lockPaths = new Set(targets.map(caseKey));
    // 指向区外的联接既是工作区命令可触及的名字，也是另一个工作区可能直接写入的文件。
    for (const p of paths) {
      const absolute=path.resolve(root,p);
      const logical=under(caseKey(path.resolve(root)),caseKey(absolute)) ? path.join(realRoot,path.relative(root,absolute)) : absolute;
      lockPaths.add(caseKey(logical));
    }
    const item = {root:caseKey(realRoot), paths:lockPaths.size ? [...lockPaths] : null};
    return this.queue.run(item, signal, async () => {
      // 快照在独占期间采集，命令间接改动的文件才能归到实际执行的子任务。
      const track = agent && !fileWrite && (command || plugin || tool.name === 'build');
      const tracker = track ? await new WorkspaceChanges(root).initialize().catch(() => null) : null;
      if (track && !tracker) agent.partialChanges=true;
      try {
        signal.throwIfAborted();
        const target=targets[0], key=target && caseKey(target);
        // 仅串行落盘仍可能用旧内容覆盖别人刚写的版本。读过的文本在锁内复核，冲突时让模型重新读、合并后再写。
        const previous=agent?.readFiles.get(key);
        if (previous && tool.name==='workspace_write') {
          const info=await fs.stat(target).catch(error=>{if(error.code!=='ENOENT')throw error;});
          if (!info?.isFile() || info.size>2*1024*1024 || digest(await fs.readFile(target,'utf8'))!==previous)
            throw new Error('文件在上次读取后已被修改，请重新读取并保留已有改动，再提交合并后的内容。');
        }
        // 在排他锁内采集主任务的改动；一旦编译或烧录开始记轮次，事后再补快照就已经晚了。
        if (agent && round) await (context.parentContext || context).checkpointRoundChanges?.();
        const result = await work();
        if (agent && key && tool.name==='workspace_write' && !result.isError) agent.readFiles.set(key,digest(args.content));
        if (agent && !result.isError) for (const target of targets) agent.files.add(path.relative(realRoot, target) || '.');
        return result;
      } finally {
        if (tracker) {
          try {
            const changes=await tracker.checkpoint();
            for (const file of changes.files) agent.files.add(file.path);
            if (changes.partial) agent.partialChanges=true;
          }
          catch { agent.partialChanges=true; }
          finally { tracker.close(); }
        }
      }
    });
  }
}
module.exports = {WorkspaceWrites};
