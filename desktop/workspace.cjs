const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const {atomicWrite} = require('./vault.cjs');
const guard = require('./protected.cjs');
const {dangerOf,normalFlash,mayFlash,rawSerial,elevation,fullStop,commandPaths,readOnlyCommand} = require('./hw/policy.cjs');
const {policyPath,outsidePath,outsideRoot,gitMetadata,reserved} = require('./hw/policy-paths.cjs');
const {isBuildConfig} = require('./hw/firmware-guard.cjs');
const {runCommand} = require('./hw/process.cjs');

// 单条命令时长：默认 2 分钟，模型可按需放宽到 30 分钟（长构建、装依赖、跑全量测试）
const RUN_DEFAULT_SECONDS = 120, RUN_MAX_SECONDS = 1800;
// 命令输出保留开头和结尾（报错通常在最后），中间超出部分省略
const OUTPUT_HEAD = 20000, OUTPUT_TAIL = 80000;
const tool = (name, description, properties, required, readOnlyHint) => ({name, alias: name, serverId: '__workspace__', serverName: '工作区', description, inputSchema: {type: 'object', properties, required, additionalProperties: false}, annotations: {readOnlyHint}});
const TOOLS = [
  tool('workspace_list', '列出当前工作区内目录的文件，path 使用相对路径，默认根目录。', {path: {type: 'string'}}, [], true),
  tool('workspace_read', '读取工作区中的 UTF-8 文本文件。', {path: {type: 'string'}}, ['path'], true),
  tool('workspace_search', '在工作区文本文件中搜索关键词，返回文件、行号和匹配文本。', {query: {type: 'string'}, path: {type: 'string'}}, ['query'], true),
  tool('workspace_write', '创建或更新工作区中的 UTF-8 文本文件。写入前应先读取已有文件。', {path: {type: 'string'}, content: {type: 'string'}}, ['path', 'content'], false),
  tool('workspace_run', '在当前工作区运行 PowerShell 命令，适合构建、检查和批量处理。命令在后台非交互运行，输出过长时保留开头和结尾。默认最长运行 '+RUN_DEFAULT_SECONDS+' 秒，构建、安装依赖、跑测试等耗时较长的命令请把 timeoutSeconds 设大（最多 '+RUN_MAX_SECONDS+'），null 表示不限。', {command:{type:'string'},purpose:{type:'string',description:'用简短中文说明命令目的，显示在运行进度中。'},timeoutSeconds:{type:['integer','null'],minimum:1,maximum:RUN_MAX_SECONDS}}, ['command'], false),
];
const READ_TOOLS = new Set(['read_file', 'read_text_file', 'read_media_file', 'read_multiple_files', 'list_directory', 'list_directory_with_sizes', 'directory_tree', 'search_files', 'get_file_info', 'list_allowed_directories']);
const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'create_directory', 'move_file']);
const permissionCommand = command => /\b(?:icacls|cacls|takeown|set-acl|unblock-file)(?:\.exe)?\b|\b(?:SetAccessControl|SetOwner|SetSecurityDescriptorSddlForm)\b|Zone\.Identifier|\battrib(?:\.exe)?\b/i.test(String(command || ''));

function buildSteps(command) {
  // 已确认的编译命令可用带空格的工具路径和独立的 cd 步骤，但路径经 shell 展开后才能确定时仍要人工确认。
  const steps=[[]],lex=/ +|;|&&|(?:"([^"]+)"|'([^']+)'|([^ "';&]+))(?= |;|&&|$)/gy;
  while (lex.lastIndex<command.length) {
    const match=lex.exec(command);
    if (!match) return null;
    const args=steps.at(-1);
    const word=match[1] ?? match[2] ?? match[3];
    if (!word) {
      if (match[0]===';' || match[0]==='&&') {
        if (!args.length) return null;
        steps.push([]);
      }
      continue;
    }
    if (/[^\p{L}\p{N} ._:/\\=,+-]/u.test(word) || word.endsWith('\\') || process.platform!=='win32' && word.includes('\\')) return null;
    const board=args.at(-1)==='--fqbn' && /^[\w-]+:[\w-]+:[\w-]+$/.test(word);
    if (!board && word.split(/[=, ]+/).some(gitMetadata)) return null;
    args.push(word);
  }
  return steps.at(-1).length?steps:null;
}
function hardwareBuild(steps) {
  // 一套工具常兼做编译和烧录。只有能认出项目编译动作时才可沿用 build 的确认。
  if (!steps || steps.slice(0,-1).some(([tool,...args])=>tool.toLowerCase()!=='cd' || args.length!==1)) return false;
  const [exe,...args]=steps.at(-1),tool=path.win32.basename(exe).toLowerCase().replace(/\.exe$/,'');
  if (tool==='pio' || tool==='platformio') return args.length===1 && args[0]==='run';
  if (tool==='idf.py') return args.length===1 && args[0]==='build';
  if (/^(?:python3?|py)$/.test(tool)) return args.length===3 && path.win32.basename(args[0])==='fake_flash.py' && args[1]==='build' && args[2]==='.';
  const options=args.map(word=>word.startsWith('-')?word:'file').join(' ');
  if (tool==='uv4') return /\.(?:uvprojx?|uv2)$/i.test(args[1]) && /^-[br] file(?: -j\d+)?(?: -o file)?$/i.test(options);
  return tool==='arduino-cli' && args[0]==='compile' && /^file (?:--fqbn file )?(?:--output-dir file )?file$/.test(options);
}
function gitQuery(command) {
  // 旧工程可能已经配过外部监视或差异程序。只读查询不需要调用它们，也不需要刷新索引。
  return command.trimStart().replace(/^git[ \t]+([\w-]+)/i,(_,sub)=>{
    const flags=['diff','log','show'].includes(sub)?' --no-ext-diff --no-textconv':'';
    return 'git --no-pager --no-optional-locks -c core.fsmonitor=false '+sub+flags;
  });
}
class Workspaces {
  constructor(vault) { this.vault = vault; this.commands = new Set(); this.debugApprovals = new WeakMap(); }
  async close() { await Promise.allSettled([...this.commands].map(command => command.stop())); }
  async list() { return {workspaces: await this.vault.read('workspaces', [])}; }
  rename({id,name}) {
    const label=String(name||'').trim();
    if(!label||label.length>80||/[\r\n\x00-\x1f]/.test(label))throw new Error('工作区名称需要在 1 到 80 字之间，且不能换行。');
    return this.vault.update('workspaces',[],list=>{const workspace=list.find(item=>item.id===id);if(!workspace)throw new Error('工作区已移除。');workspace.name=label;return {workspace};});
  }
  remove({id}) {
    return this.vault.update('workspaces',[],list=>{const index=list.findIndex(item=>item.id===id);if(index<0)throw new Error('工作区已移除。');list.splice(index,1);return {removed:true};});
  }
  async add(folder) {
    const root = await fs.realpath(folder);
    if (!(await fs.stat(root)).isDirectory()) throw new Error('请选择文件夹。');
    if (guard.insideData(root)) throw new Error('StarTide 的数据目录受保护，不能设为工作区。');
    return this.vault.update('workspaces', [], list => {
      let workspace = list.find(item => item.path.toLowerCase() === root.toLowerCase());
      if (!workspace) { workspace = {id: crypto.randomUUID(), name: path.basename(root) || root, path: root}; list.push(workspace); }
      return {workspace};
    });
  }
  async context(id, mode = 'workspace', readRoots = []) {
    const workspace = (await this.vault.read('workspaces', [])).find(item => item.id === id);
    if (id && !workspace) throw new Error('工作区已移除，请重新选择文件夹。');
    if (workspace) await fs.access(workspace.path);
    return {workspace, mode: ['readonly', 'workspace', 'full', 'review', 'ask'].includes(mode) ? mode : 'workspace', readRoots: await this.readRoots(readRoots)};
  }
  // 用户在对话里拖入引用的文件/文件夹：工作区外也允许模型「只读」访问（写入、命令仍按原权限）。数据目录照样拒绝。
  async readRoots(list) {
    const roots = [];
    for (const value of Array.isArray(list) ? list.slice(0, 32) : []) {
      if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) continue;
      try { const real = await fs.realpath(value); if (!guard.insideProtected(real) && !roots.includes(real)) roots.push(real); } catch {}
    }
    return roots;
  }
  async coveredByReadRoots(context, root, values) {
    if (!context.readRoots?.length || !values.length) return false;
    const base=root || context.readRoots[0],debug=context.ext?.autodebug;
    for (const value of values) {
      let target;
      try {target=debug?await this.debugPath(base,value,context.readRoots):await this.resolve(base,value,true);} catch {return false;}
      if (!context.readRoots.some(item=>debug?!outsideRoot(item,target):!outsidePath(item,target))) return false;
    }
    return true;
  }
  tools(context) { return context.workspace ? TOOLS : []; }
  // 界面侧边预览：只读取工作区内的单个文件，不经过模型工具权限
  async locate({id, path: value}) {
    const {workspace} = await this.context(id);
    if (!workspace) throw new Error('请先选择工作区。');
    const file = await this.resolve(workspace.path, String(value || ''));
    const info = await fs.stat(file);
    if (!info.isFile()) throw new Error('只能预览文件。');
    return {workspace, file, info};
  }
  async preview(input) {
    const {workspace, file, info} = await this.locate(input);
    if (info.size > 20 * 1024 * 1024) throw new Error('文件超过 20 MB，无法在侧边预览。');
    return {name: path.basename(file), path: path.relative(workspace.path, file) || path.basename(file), size: info.size, modifiedAt: info.mtimeMs, data: new Uint8Array(await fs.readFile(file))};
  }
  async resolve(root, value = '.', allowOutside = false) {
    if (typeof value !== 'string' || value.includes('\0')) throw new Error('文件路径无效。');
    const requested = path.resolve(root, value);
    let ancestor = requested, tail = [];
    for (;;) {
      try { ancestor = await fs.realpath(ancestor); break; }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        // 断开的联接本身存在，不能当成尚未创建的普通目录来推断它的目标。
        const entry=await fs.lstat(ancestor).catch(err=>{if (err.code!=='ENOENT') throw err;});
        if (entry?.isSymbolicLink()) throw error;
        const parent = path.dirname(ancestor);
        if (parent === ancestor) throw error;
        tail.unshift(path.basename(ancestor)); ancestor = parent;
      }
    }
    const target = path.join(ancestor, ...tail);
    if (!allowOutside && outsidePath(await fs.realpath(root),target)) throw new Error('路径位于当前工作区之外。');
    return target;
  }
  async debugPath(root,value,readRoots=[]) {
    const file=policyPath(value);
    if (file===null) throw new Error('文件路径无法确定。');
    const target=await this.resolve(root,process.platform==='win32'?file:value,readRoots.length>0);
    if (readRoots.some(base=>!outsideRoot(base,target))) return target;
    if (outsideRoot(root,value) || outsideRoot(root,target)) throw new Error('路径无法确定或位于当前工作区之外。');
    return target;
  }
  async commandAccess(command,root) {
    const paths=commandPaths(command,root);
    if (!paths || permissionCommand(command) || guard.callDecrypts({command}) || rawSerial.test(command)) return 'ask';
    const query=readOnlyCommand(command);
    for (const value of paths) {
      let target;
      try {target=await this.resolve(root,value,true);}
      catch {return 'ask';}
      const relative=path.relative(root,target);
      if (guard.insideProtected(target)) return 'protected';
      if (outsideRoot(root,target) || gitMetadata(value) || gitMetadata(target)) return 'ask';
      if (!query && (reserved(value) || reserved(relative) || isBuildConfig(value) || isBuildConfig(relative))) return 'ask';
    }
    return query?'query':'ordinary';
  }
  async debugCommand(command,context) {
    const cmd=command.trim(),config=context.hwConfig;
    if (normalFlash.test(cmd) || cmd && cmd===config?.flash) return {kind:'flash',access:'ask'};
    if (cmd && context.hwBuildConfirmed && cmd===config?.build) {
      const steps=buildSteps(cmd);
      if (mayFlash(cmd) && !readOnlyCommand(command) && !hardwareBuild(steps)) return {access:'ask',uncertainFlash:true};
      return {kind:'build',access:steps?'ordinary':'ask'};
    }
    const access=await this.commandAccess(command,context.workspace.path);
    if (access!=='protected' && access!=='query' && mayFlash(command)) return {access:'ask',uncertainFlash:true};
    return {access};
  }
  async decision(tool, args, context) {
    if(['workspace_run','computer_automation'].includes(tool.name) && permissionCommand(args.command||args.script))return 'deny';
    // 数据目录：任何档位都拒绝（含完全权限）；解密类命令在自动审查档位一律交给用户
    if(await guard.callTouchesProtected(args, context.workspace?.path))return 'protected';
    const debug=context.ext?.autodebug;
    if (debug && tool.serverId==='__workspace__' && context.workspace) {
      const root=context.workspace.path, full=debug.mode==='full', read=tool.annotations?.readOnlyHint===true;
      if (gitMetadata(root)) return 'deny';
      if (context.mode==='readonly' && !read && tool.name!=='workspace_run') return 'deny';
      if (args.path) {
        let target;
        try {target=await this.debugPath(root,args.path,read?context.readRoots:[]);}
        catch {return 'deny';}
        const relative=path.relative(root,target);
        if (guard.insideProtected(target)) return 'protected';
        if (gitMetadata(args.path) || gitMetadata(target) || !read && (reserved(args.path) || reserved(relative))) return 'deny';
        // 全自动不改构建和烧录配置：改了 upload_flags、sdkconfig、openocd 脚本，已确认的烧录命令不变也能锁芯片
        if (!read && (isBuildConfig(args.path) || isBuildConfig(relative))) {
          if (full) return fullStop(context,'全自动不改构建和烧录配置（'+relative+'），请人确认这项改动后半自动跑一轮。');
          this.debugApprovals.set(args,{target,content:args.content,taskId:debug.taskId});
          return 'ask';
        }
      }
      if (tool.name==='workspace_run') {
        const cmd=String(args.command || ''),{kind,access,uncertainFlash}=await this.debugCommand(cmd,context),query=access==='query';
        if (access==='protected') return 'protected';
        const dangerous=dangerOf(cmd,context.hwConfig || {});
        if (context.mode==='readonly') return query && !dangerous && !kind?'allow':'deny';
        if (full && dangerous) return fullStop(context,dangerous);
        if (full && (kind==='flash' || uncertainFlash || rawSerial.test(cmd))) return 'deny';
        let why=dangerous || (elevation.test(cmd)?'需要提升系统权限。':uncertainFlash?'请核对烧录工具的操作和参数。':'');
        if ((kind || uncertainFlash) && context.hwCommands) why=await context.hwCommands.risk(kind || 'flash',cmd) || why;
        if (why || kind==='flash') {
          if (full) return fullStop(context,why);
          this.debugApprovals.set(args,{cmd,why,taskId:debug.taskId});
          args.purpose='需要人工确认：'+(why || '这条命令会烧录设备。');
          return 'ask';
        }
        if (query || kind==='build' && access==='ordinary') return 'allow';
        if (full) return 'deny';
        if (access==='ask') {
          this.debugApprovals.set(args,{cmd,taskId:debug.taskId});
          return 'ask';
        }
      }
      if (context.mode==='review' && guard.callDecrypts(args)) return 'ask';
      return read || full || context.mode==='full'?'allow':'ask';
    }
    if(context.mode==='review'&&guard.callDecrypts(args))return 'ask';
    if (context.mode === 'full') return 'allow';
    if (context.mode === 'ask') return 'ask';
    const builtin = tool.serverId === '__workspace__';
    const readOnly = builtin ? tool.annotations.readOnlyHint : tool.annotations?.readOnlyHint === true || READ_TOOLS.has(tool.name);
    if (context.mode === 'readonly' && !readOnly) return 'deny';
    if (tool.name === 'workspace_run') return context.mode === 'review' ? 'review' : 'ask';
    const paths = [args.path, args.source, args.destination, ...(Array.isArray(args.paths) ? args.paths : [])].filter(value => typeof value === 'string');
    if (context.workspace && (builtin || READ_TOOLS.has(tool.name) || WRITE_TOOLS.has(tool.name))) {
      try { for (const value of paths) await this.resolve(context.workspace.path, value); }
      catch { if (!(readOnly && await this.coveredByReadRoots(context, context.workspace.path, paths))) return context.mode === 'review' ? 'ask' : 'deny'; }
    }
    if (context.mode === 'review') return 'review';
    if (readOnly) return 'allow';
    if (builtin || (context.workspace && WRITE_TOOLS.has(tool.name) && paths.length)) return 'allow';
    return 'ask';
  }
  async call(name, args, context) {
    context.signal?.throwIfAborted();
    if (!context.workspace) throw new Error('请先选择工作区文件夹。');
    const root = context.workspace.path;
    const readOnlyTool = TOOLS.find(item => item.name === name)?.annotations?.readOnlyHint === true;
    const debug=context.ext?.autodebug;
    const value=args.path || '.';
    const target=debug?await this.debugPath(root,value,readOnlyTool?context.readRoots:[]):await this.resolve(root,value,
      context.mode==='full' || context.allowOutside || readOnlyTool && await this.coveredByReadRoots(context,root,[value]));
    if (guard.insideProtected(target) || guard.protectedCommand(args.command) || (name === 'workspace_run' && guard.insideData(root) && guard.climbsOut(args.command))) throw new Error(guard.MESSAGE);
    const relative=path.relative(root,target);
    if (debug && (gitMetadata(root) || gitMetadata(target) || args.path && gitMetadata(args.path))) throw new Error('自动调试不能直接访问 Git 元数据。');
    if (debug && name==='workspace_write') {
      if (reserved(args.path) || reserved(relative)) throw new Error('自动调试不能直接写入项目配置、调试笔记或轮次记录。');
      const ticket=this.debugApprovals.get(args);
      this.debugApprovals.delete(args);
      if (isBuildConfig(args.path) || isBuildConfig(relative)) {
        if (debug.mode==='full') throw new Error('全自动不改构建和烧录配置。');
        if (ticket?.target!==target || ticket.content!==args.content || ticket.taskId!==debug.taskId) throw new Error('写入构建或烧录配置需要人工确认。');
      }
    }
    if(name==='workspace_run') {
      if(context.mode==='readonly' && !debug)throw new Error('当前权限仅允许查看文件或运行只读查询。');
      if(permissionCommand(args.command))throw new Error('不允许修改 Windows 目录权限、所有者、系统属性或 Internet 区域标记。');
      if(typeof args.command!=='string'||!args.command.trim()||args.command.length>30000)throw new Error('命令无效或过长。');
      const seconds=args.timeoutSeconds===null?null:Math.min(RUN_MAX_SECONDS,Math.max(1,Number(args.timeoutSeconds)||RUN_DEFAULT_SECONDS));
      let commandText=args.command;
      if (debug) {
        const cmd=args.command,{kind,access}=await this.debugCommand(cmd,context),why=dangerOf(cmd,context.hwConfig || {});
        const query=access==='query';
        const ticket=this.debugApprovals.get(args),approved=ticket?.cmd===cmd && ticket.taskId===debug.taskId;
        this.debugApprovals.delete(args);
        if (access==='protected') throw new Error(guard.MESSAGE);
        if (debug.mode==='full' && (why || elevation.test(cmd) || rawSerial.test(cmd) || !query && !(kind==='build' && access==='ordinary'))) throw new Error(why || '全自动只可运行已确认的编译命令和只读查询。');
        if (context.mode==='readonly' && (why || !query)) throw new Error('当前权限仅允许查看文件或运行只读查询。');
        if ((why || elevation.test(cmd) || access==='ask') && !approved) throw new Error(why || '此命令需要人工确认。');
        if (kind) {
          if (!context.hwCommands) throw new Error('请先启动调试任务，再运行编译或烧录命令。');
          return context.hwCommands.run(kind,cmd,{seconds,signal:context.signal,onProgress:context.onProgress,approvedRisk:approved?ticket.why:''});
        }
        if (/^\s*git\s/i.test(cmd) && query) commandText=gitQuery(cmd);
      }
      if (debug && process.platform!=='win32') {
        const output=await runCommand(commandText,{cwd:root,signal:context.signal,seconds,onProgress:context.onProgress});
        return '退出码 '+output.code+'\n'+output.output;
      }
      // 调试任务里 AI 手动跑 UV4 等工具时，和 build/flash 一样带上常见工具目录
      const env=debug?await require('./hw/toolpaths.cjs').withToolDirs(process.env):undefined;
      return new Promise((resolve,reject)=>{
        const script='[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;$OutputEncoding=[System.Text.Encoding]::UTF8;$ProgressPreference="SilentlyContinue";\n'+commandText;
        const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-WindowStyle','Hidden','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
        let head='',tail='',omitted=0,timedOut=false,aborted=false,killPromise,progressTimer;
        const outputText=()=>head+(omitted?`\n…（中间省略 ${omitted} 个字符）…\n`:'')+tail;
        let finished;const done=new Promise(resolve=>{finished=resolve;});
        const stop=()=>killPromise ||= new Promise(resolve=>{
          if(!child.pid||child.exitCode!==null||child.signalCode){resolve();return;}
          const killer=spawn('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
          killer.once('error',()=>{child.kill();resolve();});killer.once('close',resolve);
        });
        const command={stop:async()=>{aborted=true;await stop();await done;}};this.commands.add(command);
        const abort=()=>{aborted=true;void stop();};context.signal?.addEventListener('abort',abort,{once:true});
        const cleanup=()=>{clearTimeout(timer);clearTimeout(progressTimer);context.signal?.removeEventListener('abort',abort);this.commands.delete(command);finished();};
        const collect=chunk=>{let text=chunk.toString();if(head.length<OUTPUT_HEAD){const take=text.slice(0,OUTPUT_HEAD-head.length);head+=take;text=text.slice(take.length);}if(text){tail+=text;if(tail.length>OUTPUT_TAIL){omitted+=tail.length-OUTPUT_TAIL;tail=tail.slice(-OUTPUT_TAIL);}}if(context.onProgress&&!progressTimer)progressTimer=setTimeout(()=>{progressTimer=undefined;context.onProgress((head+tail).slice(-12000));},120);};child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');child.stdout.on('data',collect);child.stderr.on('data',collect);
        const timer=seconds===null?null:setTimeout(()=>{timedOut=true;void stop();},seconds*1000);
        child.once('error',error=>{cleanup();reject(error);});child.once('close',code=>{cleanup();if(aborted)reject(new DOMException('命令已停止','AbortError'));else resolve(`退出码 ${code}${timedOut?` · 已达到超时限制（${seconds} 秒），命令已被结束。如果它本来就需要更久，请用更大的 timeoutSeconds（最多 ${RUN_MAX_SECONDS}）重新运行`:''}\n${outputText()}`);});
        if(context.signal?.aborted)abort();
      });
    }
    if (name === 'workspace_list') {
      const entries = (await fs.readdir(target, {withFileTypes: true})).slice(0, 300);
      return entries.map(entry => (entry.isDirectory() ? '目录 ' : '文件 ') + entry.name).join('\n');
    }
    if (name === 'workspace_read') {
      const info = await fs.stat(target); if (info.size > 2 * 1024 * 1024) throw new Error('文本文件超过 2 MB，请分拆后读取。');
      const content = await fs.readFile(target, 'utf8'); if (content.includes('\0')) throw new Error('此文件需要专用解析工具。'); return content;
    }
    if (name === 'workspace_write') {
      if (context.mode === 'readonly') throw new Error('当前权限仅允许查看文件。');
      if (typeof args.content !== 'string' || Buffer.byteLength(args.content) > 2 * 1024 * 1024) throw new Error('写入内容需要是 2 MB 以内的文本。');
      await atomicWrite(target, args.content); return '已保存 ' + path.relative(root, target);
    }
    if (name === 'workspace_search') {
      const query = String(args.query || ''); if (!query || query.length > 500) throw new Error('请提供 1 至 500 字的搜索词。');
      const pending = [target], matches = []; let scanned = 0;
      while (pending.length && scanned < 1000 && matches.length < 50) {
        const directory = pending.pop();
        for (const entry of await fs.readdir(directory, {withFileTypes: true})) {
          if (entry.isSymbolicLink() || ['node_modules', '.git'].includes(entry.name) || debug && gitMetadata(entry.name)) continue;
          const file = path.join(directory, entry.name);
          if (guard.insideProtected(file)) continue;
          if (entry.isDirectory()) { pending.push(file); continue; }
          if (!entry.isFile() || scanned++ >= 1000 || (await fs.stat(file)).size > 1024 * 1024) continue;
          const text = await fs.readFile(file, 'utf8'); if (text.includes('\0')) continue;
          text.split(/\r?\n/).forEach((line, index) => { if (matches.length < 50 && line.toLowerCase().includes(query.toLowerCase())) matches.push(`${path.relative(root, file)}:${index + 1} ${line.slice(0, 300)}`); });
          if (matches.length >= 50) break;
        }
      }
      return matches.join('\n') || '没有找到匹配内容。';
    }
    throw new Error('工作区工具不存在。');
  }
}
module.exports = {Workspaces, permissionCommand};
