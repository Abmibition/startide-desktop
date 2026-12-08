const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {AsyncLocalStorage} = require('node:async_hooks');
const {savedChat} = require('./chat.cjs');
const {WorkQueue} = require('./queue.cjs');
const {normalizeTeam, sameModel} = require('./config.cjs');
const {previewOf} = require('../tool-output.cjs');
const {sniffImage} = require('../network.cjs');
const {run} = require('../hw/process.cjs');
const guard = require('../protected.cjs');

const scope = new AsyncLocalStorage();
const IMAGE_BUDGET=12_000_000;
const MAX_CACHED_IMAGES=24, IMAGE_CACHE_BYTES=3*IMAGE_BUDGET;
const imageUrl = url => typeof url === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/i.test(url);
class TeamImages {
  entries=[];
  bytes=0;
  group=Symbol();
  beginGroup() { this.group=Symbol(); }
  get latest() { return this.entries.filter(image=>image.group===this.group); }
  get(ref) { return this.entries.findLast(image=>image.id===ref || image.name===ref)?.url; }
  add(url,id,name) {
    if (typeof url!=='string' || url.length>IMAGE_BUDGET || !imageUrl(url)) return false;
    // 编号和文件名引用同一份原图，淘汰后其他子任务也不会继续持有。
    this.entries.push({url,id,name,group:this.group});
    this.bytes+=url.length;
    while (this.entries.length>MAX_CACHED_IMAGES || this.bytes>IMAGE_CACHE_BYTES) this.bytes-=this.entries.shift().url.length;
    return true;
  }
}
function checkDispatchBytes(bytes) {
  if (bytes>IMAGE_BUDGET) throw new Error('子任务的原图过多，请分批分派。');
}
const identity = agent => ({callId:agent.callId, name:agent.name, model:agent.model});
function approval(value, agent = scope.getStore()) {
  return agent && !value.closed && !value.subagent ? {...value, server:value.server+' · 子任务「'+agent.name+'」', subagent:identity(agent)} : value;
}

function dispatchDenial(args, context, team = normalizeTeam(context.ext?.team)) {
  if (scope.getStore() || context.subagent) return '子任务不能继续分派子任务。';
  if (team?.dispatch === 'manual' && context.dispatchRequested !== true)
    return '当前为手动分派。用户尚未在当前对话明确要求分派子任务，请由主模型继续处理。';
  if (!team || ![team.main, ...team.models].some(ref => sameModel(ref, args?.model)))
    return '只能向本对话已选的模型分派子任务。';
}

function decision(args, context) {
  const team = normalizeTeam(context.ext?.team);
  if (dispatchDenial(args, context, team)) return 'deny';
  return team.askBeforeHelp ? 'ask' : 'allow';
}

async function question(vault, context, args, vision) {
  const files = args.files || [];
  const names=files.filter(f=>!imageUrl(f));
  const text = args.task + (names.length ? '\n\n相关文件或附件\n'+names.join('\n') : '');
  const user = {role:'user', content:text};
  // 读历史期间其他子任务可能继续采图，先保留本次点名的原图。
  const images=new Map();
  for (const name of names) {
    const url=context.teamImages?.get(name);
    if (url) images.set(name,url);
  }
  if (!vision) {
    if (files.length!==names.length || images.size) throw new Error('这个模型不能看图，请把子任务分派给能看图的模型。');
    return {user, paths:[]};
  }
  const missing=new Set(names.filter(f=>!images.has(f)));
  if (missing.size && context.chatId && vault) {
    const chat = await savedChat(vault, context.chatId);
    for (const m of chat?.messages || []) {
      if (m.role !== 'user') continue;
      for (const a of m.attachments || []) if (a.kind==='image' && (missing.has(a.id)||missing.has(a.name)) && imageUrl(a.data)) {
        if (missing.has(a.id)) images.set(a.id,a.data);
        if (missing.has(a.name)) images.set(a.name,a.data);
      }
    }
  }
  // 附件编号只在当前对话解析。普通文件名交给工作区工具，沿用其读权限和目录边界。
  const selected=files.length ? files.map(f=>images.get(f)||(imageUrl(f)?f:null)).filter(Boolean) : context.teamImages?.latest?.map(image=>image.url);
  const urls=new Set(selected);
  let bytes=0;
  for (const url of urls) bytes+=url.length;
  checkDispatchBytes(bytes);
  if (urls.size) user.content = [{type:'text', text}, ...[...urls].map(url => ({type:'image_url', image_url:{url}}))];
  const paths=[...missing].filter(f=>!images.has(f)&&/\.(?:jpe?g|png|webp)$/i.test(f));
  return {user,paths};
}

async function attachWorkspaceImages(paths,source,mcp,options) {
  if (!paths.length || !options.context.workspace) return;
  const tool=mcp.workspaces?.tools(options.context).find(t=>t.name==='workspace_read');
  if (!tool) return;
  const message=source.messages.findLast(m=>m.role==='user');
  const parts=Array.isArray(message.content)?message.content:[{type:'text',text:message.content}];
  const included=new Set(parts.map(p=>p.image_url?.url).filter(Boolean));
  let bytes=parts.reduce((total,p)=>total+(p.image_url?.url.length||0),0);
  // 主模型在 files 中点名的工作区图片也走读取审批，让仅支持图文的接入能在第一轮收到原图。
  for (const file of paths) {
    await options.clock.checkpoint();
    const read=await mcp.call(tool,{path:file},{...options,callId:crypto.randomUUID()});
    if (read.isError) {parts.push({type:'text',text:file+' 的读取结果：'+read.content[0].text});continue;}
    for (const part of read.content) if (part.type==='image') {
      const url='data:'+part.mimeType+';base64,'+part.data;
      if (included.has(url)) continue;
      bytes+=url.length;
      checkDispatchBytes(bytes);included.add(url);
      parts.push({type:'image_url',image_url:{url}});
    }
  }
  message.content=parts;
}

async function workspaceImage(workspaces, value, context, approvedOutside, signal) {
  const root=context.workspace.path;
  const outside=!context.ext?.autodebug && (context.mode==='full'||approvedOutside) || await workspaces.coveredByReadRoots(context,root,[value]);
  const file=await workspaces.resolve(root,value,outside);
  if (guard.insideProtected(file)) throw new Error(guard.MESSAGE);
  const stat=await fs.stat(file);
  if (!stat.isFile() || stat.size>6*1024*1024) throw new Error('请选择 6 MiB 以内的工作区图片。');
  const data=await fs.readFile(file,{signal});
  return {content:[{type:'image',mimeType:sniffImage(data),data:data.toString('base64')}]};
}

class AgentRun {
  constructor(manager, options, args) {
    this.manager = manager;
    this.id = options.requestId;
    this.callId = options.callId;
    this.name = typeof args.name === 'string' ? args.name.trim() : '';
    this.model = {provider:args.model?.provider, model:args.model?.model};
    this.controller = new AbortController();
    this.signal = AbortSignal.any([options.signal, this.controller.signal]);
    this.startedAt = Date.now();
    this.outer = {callId:this.callId, name:'agent_run', server:'多模型协作', args, startedAt:this.startedAt};
    this.text = '';
    this.tools = new Map();
    this.files = new Set();
    this.readFiles = new Map();
    this.tests = [];
    this.status = 'running';
    this.phase = 'queued';
  }
  get snapshot() {
    return {...identity(this), status:this.status, phase:this.phase, text:this.text, tools:[...this.tools.values()], usage:this.usage,
      startedAt:this.startedAt, finishedAt:this.finishedAt, report:this.report};
  }
  publish(update = {}, save = true) {
    if (update.tool) this.tools.set(update.tool.callId, update.tool);
    if (update.usage) this.usage = update.usage;
    if (update.text !== undefined) this.text = update.text;
    if (update.phase) this.phase = update.phase;
    // 运行事件给订阅者，外层工具快照随原有聊天历史保存。离开对话再回来仍能展开整个过程。
    const subagent = {...identity(this), status:this.status, ...update};
    const tool=save ? {...this.outer, status:this.outer.status || 'running', subagent:this.snapshot} : undefined;
    this.manager.emit('stream', {id:this.id, subagent, ...(tool ? {tool} : {})});
  }
  output(text, replace = false) {
    this.text = replace ? text : this.text + text;
    // 模型通常逐字回传，合并相邻片段，避免聊天记录为每个字复制一遍工具列表。
    this.timer ||= setTimeout(() => { this.timer = null; this.publish({text:this.text},false); }, 100);
  }
  end(status, summary) {
    clearTimeout(this.timer);
    this.status = status;
    this.finishedAt = Date.now();
    if (status !== 'done') for (const [id,tool] of this.tools) {
      if (['waiting','running'].includes(tool.status)) this.tools.set(id,{...tool,status:'canceled',finishedAt:this.finishedAt});
    }
    this.report = {summary, changedFiles:[...this.files], tests:this.tests, ...(this.partialChanges ? {partialChanges:true} : {})};
    const isError = status !== 'done';
    this.outer = {...this.outer, status:status === 'stopped' ? 'canceled' : isError ? 'error' : 'done', finishedAt:this.finishedAt, preview:previewOf(JSON.stringify(this.report))};
    this.publish({text:this.text, usage:this.usage});
    return {content:[{type:'text', text:JSON.stringify(this.report)}], structuredContent:this.report, ...(isError ? {isError:true} : {})};
  }
}

class TeamAgents {
  constructor(emit) { this.emit = emit; this.runs = new Map(); }
  stop({id, callId}) {
    const agent = this.runs.get(id)?.agents.get(callId);
    if (!agent || agent.signal.aborted) return {stopped:false};
    agent.controller.abort(new Error('已停止这个子任务。'));
    return {stopped:true};
  }
  async run(args, options, execute) {
    const {requestId, callId, context} = options;
    const team = normalizeTeam(context.ext?.team);
    const denied = dispatchDenial(args, context, team);
    if (denied) return {isError:true, content:[{type:'text', text:denied}]};
    let group = this.runs.get(requestId);
    if (!group) {
      group = {agents:new Map(), queue:new WorkQueue((_item, active) => active.size < (team?.maxConcurrent ?? Infinity))};
      this.runs.set(requestId, group);
    }
    if (group.agents.has(callId)) throw new Error('这个子任务的调用编号正在使用。');
    const agent = new AgentRun(this, options, args);
    group.agents.set(callId, agent);
    try {
      agent.publish({phase:'queued'});
      if (!agent.name || typeof args.task !== 'string' || !args.task.trim()) throw new Error('请填写子任务名称和具体要求。');
      if (args.files != null && (!Array.isArray(args.files) || !args.files.every(f => typeof f === 'string' && f.trim()))) throw new Error('相关文件应为文件名或附件编号列表。');
      const result = await group.queue.run(agent, agent.signal, () => execute(agent));
      agent.signal.throwIfAborted();
      return agent.end(result.isError ? 'error' : 'done', result.content[0].text);
    } catch (error) {
      return agent.end(agent.signal.aborted ? 'stopped' : 'error', String(agent.signal.aborted ? agent.signal.reason?.message || '已停止' : error.message));
    } finally {
      group.agents.delete(callId);
      if (!group.agents.size) this.runs.delete(requestId);
    }
  }
}

async function forgetLegacy(vault, chatId) {
  if (!vault || typeof chatId !== 'string' || !chatId) return;
  const file = 'team-chat-'+crypto.createHash('sha256').update(chatId).digest('hex')+'.vault';
  await fs.rm(path.join(vault.directory, file), {force:true});
}
function recordTest(agent, tool, args, result, text) {
  if (tool.name === 'workspace_run' || tool.serverId === '__hw__' && ['build','flash'].includes(tool.name)) {
    agent.tests.push({command:args.command || tool.name, ok:!result.isError, output:previewOf(text)});
  }
}

function withNativeCost(onUsage, execute = run) {
  return async (...args) => {
    const output=await execute(...args);
    // 官方客户端把美元金额放在 result 顶层，按轮累计时还要保留独立的 token 用量。
    for (const line of (output.stdout || '').split(/\r?\n/).reverse()) {
      if (!line.includes('"total_cost_usd"')) continue;
      let frame;
      try {frame=JSON.parse(line);} catch {continue;}
      if (frame.type!=='result') continue;
      if (Number.isFinite(frame.total_cost_usd)) onUsage({total_cost_usd:frame.total_cost_usd});
      break;
    }
    return output;
  };
}
module.exports = {TeamAgents, TeamImages, approval, scope, question, decision, dispatchDenial, forgetLegacy, recordTest, IMAGE_BUDGET, imageUrl, workspaceImage, attachWorkspaceImages, withNativeCost};
