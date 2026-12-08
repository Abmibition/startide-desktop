const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const {
  Client,
  StreamableHTTPClientTransport,
  SSEClientTransport,
} = require("@modelcontextprotocol/client");
const {
  StdioClientTransport,
  getDefaultEnvironment,
} = require("@modelcontextprotocol/client/stdio");
const { checkedFetch, limitedBody } = require("./network.cjs");
const { webDecision } = require("./web.cjs");
const guard = require("./protected.cjs");
const { TeamAgents, scope, approval, recordTest, workspaceImage } = require("./team/helpers.cjs");
const { WorkspaceWrites } = require("./team/writes.cjs");
const { previewOf, saveSpill } = require("./tool-output.cjs");
// 只读查看外观设置：模型需要了解当前皮肤时用它，不必去碰加密的数据目录（不含任何 Key 或对话）
const APP_TOOLS = [{name:"startide_appearance",alias:"startide_appearance",serverId:"__app__",serverName:"StarTide",description:"只读查看 StarTide 当前的外观设置：是否启用、正在使用的外观包、已安装的外观包列表、各项参数与选项取值、背景和开场素材类型。不含 API Key、对话或任何账号信息。",inputSchema:{type:"object",properties:{},additionalProperties:false},annotations:{readOnlyHint:true}}];
const appearanceSummary = (state) => { const media = (item) => item ? {kind:item.kind, file:decodeURIComponent(String(item.url||"").split("/").pop()||"")} : null; return {enabled:state.enabled, activeId:state.activeId, active:state.plugins.find((plugin)=>plugin.id===state.activeId)||null, installed:state.plugins.map(({id,name,version,source,description})=>({id,name,version,source,description})), settings:state.settings, options:state.options, optionValues:state.optionValues, background:media(state.background), intro:media(state.intro)}; };

const STARTERS = [
  {
    id: "filesystem",
    name: "文件系统",
    description:
      "读取、搜索、编辑你选择目录中的文件。安装时选择可访问的文件夹。",
    package: "@modelcontextprotocol/server-filesystem",
    folder: true,
    website:
      "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
  },
  {
    id: "memory",
    name: "知识记忆",
    description: "用本地知识图谱保存实体、关系和观察记录，供模型后续查询。",
    package: "@modelcontextprotocol/server-memory",
    website:
      "https://github.com/modelcontextprotocol/servers/tree/main/src/memory",
  },
  {
    id: "thinking",
    name: "分步思考",
    description: "为复杂问题提供分步分析和思考修订工具。",
    package: "@modelcontextprotocol/server-sequential-thinking",
    website:
      "https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking",
  },
];
const secretHints = (values) =>
  Object.fromEntries(Object.keys(values || {}).map((key) => [key, "已保存"]));
const publicServer = (server) => ({
  ...server,
  env: secretHints(server.env),
  headers: secretHints(server.headers),
});
function remoteUrl(value, allowLocal) {
  const url = new URL(value);
  if (url.username || url.password || url.hash)
    throw new Error("MCP 地址格式无效。");
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      (allowLocal || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw new Error("远程 MCP 需要 HTTPS，本机服务可使用 HTTP。");
  return url.href;
}
class McpManager {
  constructor({
    vault,
    directory,
    runtime,
    fetcher,
    emit,
    chooseFolder,
    workspaces,
    computer,
    web,
    appearance,
    extensions,
    allowLocal = false,
  }) {
    Object.assign(this, {
      vault,
      directory,
      runtime,
      fetch: fetcher,
      emit,
      chooseFolder,
      allowLocal,
      workspaces,
      computer,
      web,
      appearance,
      extensions,
    });
    this.connections = new Map();
    this.connecting = new Map();
    this.approvals = new Map();
    this.teamAgents = new TeamAgents(emit);
    this.writes = new WorkspaceWrites();
    this.installing = new Set();
  }
  async list() {
    const servers = await this.vault.read("mcp", []);
    return {
      servers: servers.map((server) => ({
        ...publicServer(server),
        connected: this.connections.has(server.id),
        tools: this.connections.get(server.id)?.tools || [],
      })),
    };
  }
  async save(input) {
    await this.disconnect(input.id);
    return this.vault.update("mcp", [], (servers) => {
      const old = servers.find((server) => server.id === input.id);
      const server = this.configuration(input, old);
      if (old) servers.splice(servers.indexOf(old), 1, server);
      else {
        if (servers.length >= 50) throw new Error("最多保存 50 个 MCP 插件。");
        servers.push(server);
      }
      return { server: publicServer(server) };
    });
  }
  configuration(input, old) {
    const name = String(input.name || "")
      .trim()
      .slice(0, 80);
    if (!name || !["stdio", "http", "sse"].includes(input.transport))
      throw new Error("请填写插件名称与传输方式。");
    const mergeSecrets = (previous, changes) =>
      Object.fromEntries(
        Object.entries(changes || {}).map(([key, value]) => {
          if (
            !/^[\w.-]+$/.test(key) ||
            key.length > 200 ||
            typeof value !== "string" ||
            value.length > 10000
          )
            throw new Error("环境变量或请求头无效。");
          return [
            key,
            value && value !== "已保存" ? value : previous?.[key] || "",
          ];
        }),
      );
    const server = {
      id: old?.id || crypto.randomUUID(),
      name,
      transport: input.transport,
      enabled: input.enabled ?? old?.enabled ?? false,
      permission: input.permission === "always" ? "always" : "ask",
      env: mergeSecrets(old?.env, input.env),
      headers: mergeSecrets(old?.headers, input.headers),
    };
    if (server.transport === "stdio") {
      if (
        typeof input.command !== "string" ||
        !input.command.trim() ||
        input.command.length > 2000
      )
        throw new Error("请填写启动命令。");
      if (
        !Array.isArray(input.args) ||
        input.args.length > 200 ||
        input.args.some(
          (value) => typeof value !== "string" || value.length > 10000,
        )
      )
        throw new Error("参数需要是字符串数组。");
      server.command = input.command.trim();
      server.args = input.args;
      server.cwd = input.cwd || "";
    } else server.url = remoteUrl(input.url, this.allowLocal);
    if (old?.managed) server.managed = old.managed;
    return server;
  }
  async import({ servers: inputs }) {
    if (!Array.isArray(inputs) || !inputs.length || inputs.length > 50)
      throw new Error("插件配置数量无效。");
    const additions = inputs.map((input) =>
      this.configuration({ ...input, enabled: false, permission: "ask" }),
    );
    await this.vault.update("mcp", [], (servers) => {
      if (servers.length + additions.length > 50)
        throw new Error("最多保存 50 个插件。");
      servers.push(...additions);
    });
    return { count: additions.length };
  }
  async toggle({ id, enabled }) {
    await this.disconnect(id);
    await this.vault.update("mcp", [], (servers) => {
      const server = servers.find((item) => item.id === id);
      if (!server) throw new Error("插件已删除。");
      server.enabled = !!enabled;
    });
    if (enabled) return this.connect(id);
    return { tools: [] };
  }
  async remove({ id }) {
    await this.disconnect(id);
    let managed;
    await this.vault.update("mcp", [], (servers) => {
      const at = servers.findIndex((item) => item.id === id);
      if (at >= 0) {
        managed = servers[at].managed;
        servers.splice(at, 1);
      }
    });
    if (managed && /^[\da-f-]{36}$/.test(managed))
      await fs.rm(path.join(this.directory, managed), {
        recursive: true,
        force: true,
      });
  }
  async disconnect(id) {
    if (!id) return;
    const connecting = this.connecting.get(id);
    if (connecting) await connecting.catch(() => {});
    const connection = this.connections.get(id);
    this.connections.delete(id);
    if (connection) await connection.client.close().catch(() => {});
  }
  connect(id) {
    if (this.connecting.has(id)) return this.connecting.get(id);
    if (this.connections.has(id))
      return Promise.resolve({ tools: this.connections.get(id).tools });
    const pending = this.open(id).finally(() => this.connecting.delete(id));
    this.connecting.set(id, pending);
    return pending;
  }
  async open(id) {
    const server = (await this.vault.read("mcp", [])).find(
      (item) => item.id === id,
    );
    if (!server) throw new Error("插件已删除。");
    const client = new Client(
      { name: "StarTide", version: "1.0.10" },
      { capabilities: {} },
    );
    let transport;
    if (server.transport === "stdio") {
      let command = server.command,
        args = server.args || [];
      const env = { ...getDefaultEnvironment(), ...server.env };
      env.PATH =
        path.dirname(this.runtime.node) +
        path.delimiter +
        (process.env.PATH || "");
      env.npm_config_cache = path.join(this.directory, "npm-cache");
      if (/^(node|node.exe)$/i.test(command)) command = this.runtime.node;
      if (/^(npx|npx.cmd)$/i.test(command)) {
        command = this.runtime.node;
        args = [this.runtime.npx, ...args];
      }
      if (/^(npm|npm.cmd)$/i.test(command)) {
        command = this.runtime.node;
        args = [this.runtime.npm, ...args];
      }
      transport = new StdioClientTransport({
        command,
        args,
        env,
        stderr: "pipe",
        cwd: server.cwd || this.directory,
        maxBufferSize: 10 * 1024 * 1024,
      });
      // 插件的 stderr 可能包含凭据，仅消费以免管道阻塞。
      transport.stderr?.on("data", () => {});
    } else {
      const options = {
        requestInit: { headers: server.headers || {}, redirect: "error" },
        fetch: this.fetch,
      };
      transport =
        server.transport === "sse"
          ? new SSEClientTransport(new URL(server.url), options)
          : new StreamableHTTPClientTransport(new URL(server.url), options);
    }
    try {
      await client.connect(transport, { timeout: 45000 });
      const result = await client.listTools({}, { timeout: 30000 });
      const tools = result.tools
        .slice(0, 200)
        .map((tool) => ({
          name: tool.name,
          description: tool.description || "",
          inputSchema: tool.inputSchema || { type: "object", properties: {} },
          annotations: tool.annotations,
        }));
      const connection = { client, transport, tools, server };
      this.connections.set(id, connection);
      client.onclose = () => {
        if (this.connections.get(id) === connection)
          this.connections.delete(id);
      };
      return { tools };
    } catch (error) {
      await client.close().catch(() => {});
      throw new Error(`连接「${server.name}」失败 · ${error.message}`);
    }
  }
  async available(signal, context = {}) {
    const servers = (await this.vault.read("mcp", [])).filter(
      (server) => server.enabled,
    );
    const tools = [...(this.workspaces?.tools(context) || []),...(this.computer?.tools(context)||[]),...(this.web?.tools(context)||[]),...(this.appearance?APP_TOOLS:[]),...(this.extensions?.tools(context)||[])];
    for (const server of servers) {
      signal.throwIfAborted();
      try {
        await this.connect(server.id);
        for (const tool of this.connections.get(server.id).tools) {
          const digest = crypto
            .createHash("sha256")
            .update(server.id + "/" + tool.name)
            .digest("hex")
            .slice(0, 12);
          tools.push({
            ...tool,
            alias:
              "mcp_" +
              digest +
              "_" +
              tool.name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 46),
            serverId: server.id,
            serverName: server.name,
          });
        }
      } catch (error) {
        throw new Error(error.message + "。可在插件市场停用后继续对话。");
      }
    }
    return tools.slice(0, 128);
  }
  approve({ callId, allow }) {
    const pending = this.approvals.get(callId);
    if (pending) {
      this.approvals.delete(callId);
      pending(!!allow);
    }
  }
  async call(tool, args, options) {
    if (tool.serverId === '__team__' && tool.name === 'agent_run') {
      if (scope.getStore() || options.context?.subagent) return {isError:true,content:[{type:'text',text:'帮手不能继续指派帮手。'}]};
      return this.teamAgents.run(args, options, dispatch => this.callTool(tool, args, {...options, signal:dispatch.signal, dispatch}));
    }
    return this.callTool(tool, args, options);
  }
  async callTool(tool, args, { requestId, callId, signal, context = {mode:"ask"}, review, dispatch, clock }) {
    signal.throwIfAborted();
    // 新功能工具组（大文档、多模型、手机、硬件、录屏等）走 extensions.cjs 插槽，和内置工具一样不经插件配置
    const extension=!!this.extensions?.has(tool.serverId);
    const builtin=extension||['__workspace__','__computer__','__web__','__app__'].includes(tool.serverId);
    const server = builtin ? {enabled:true,name:extension?this.extensions.name(tool.serverId):tool.serverId==='__computer__'?'此计算机':tool.serverId==='__web__'?'联网':tool.serverId==='__app__'?'StarTide':'工作区',permission:"ask"} : (await this.vault.read("mcp", [])).find(item => item.id === tool.serverId);
    if (!server?.enabled) throw new Error("插件已停用。");
    const event = {
      callId,
      server: server.name,
      name: tool.name,
      args,
      status: "waiting",
      startedAt: Date.now(),
    };
    const agent = scope.getStore();
    const publish = (name, value) => {
      if (name === 'toolApproval') return this.emit(name, approval(value, agent || dispatch));
      if (agent) return agent.publish({tool:value.tool});
      if (dispatch) {
        dispatch.outer = value.tool;
        if (value.tool.status === 'waiting') dispatch.publish({phase:'approval'});
        if (value.tool.status === 'running') dispatch.publish({phase:'working'});
        return;
      }
      this.emit(name, value);
    };
    // 硬件任务校验上下文对象的身份。帮手复用主力已经准入的任务，不能另开一次或跳过烧录检查。
    if (agent && tool.serverId === '__hw__') context = context.parentContext || context;
    const approvalId = agent || dispatch ? crypto.randomUUID() : callId;
    publish("stream", { id: requestId, tool: event });
    // 联网：搜索直接执行；打开网页仅在「完全权限」或链接在对话/工具结果中原样出现过时直接执行，模型自拼的链接需确认（见 web.cjs webDecision）
    let decision = tool.serverId==='__app__' ? 'allow' : extension ? await this.extensions.decision(tool,args,context) : tool.serverId==='__web__' ? webDecision(tool.name,args,context) : this.workspaces ? await this.workspaces.decision(tool,args,context) : 'ask';
    if(decision==='protected'){publish('stream',{id:requestId,tool:{...event,status:'denied',preview:'已阻止：StarTide 数据目录受保护'}});return {isError:true,content:[{type:'text',text:guard.MESSAGE}]};}
    if(context.mode==='ask'&&server.permission==='always')decision='allow';
    if(decision==='review') {try {decision=await review(tool,args,signal);}catch {decision='ask';}}
    if(decision==='deny') {publish('stream',{id:requestId,tool:{...event,status:'denied',preview:'当前权限模式阻止了此工具调用。'}});return {isError:true,content:[{type:'text',text:'当前权限模式阻止了此工具调用。请说明需要的权限，由用户调整。'}]};}
    let approvedOutside=false;
    if (decision !== "allow") {
      const allowed = await new Promise((resolve) => {
        const finish = (value) => {
          signal.removeEventListener("abort", abort);
          this.approvals.delete(approvalId);
          publish("toolApproval", { callId:approvalId, closed: true });
          resolve(value);
        };
        const abort = () => finish(false);
        this.approvals.set(approvalId, finish);
        signal.addEventListener("abort", abort, { once: true });
        publish("toolApproval", {
          requestId,
          callId:approvalId,
          server: server.name,
          name: tool.name,
          args,
        });
        if (signal.aborted) abort();
      });
      signal.throwIfAborted();
      if (!allowed) {
        publish("stream", {
          id: requestId,
          tool: { ...event, status: "denied", preview: "用户拒绝了此次调用" },
        });
        return {
          content: [
            { type: "text", text: "用户拒绝了此次工具调用，请尊重这一决定。" },
          ],
          isError: true,
        };
      }
      approvedOutside = context.mode === "review";
    }
    publish("stream", {
      id: requestId,
      tool: { ...event, status: "running" },
    });
    try {
      let result;
      const onProgress=preview=>{if(!signal.aborted)publish('stream',{id:requestId,tool:{...event,status:'running',preview}});};
      const execute = async () => {
        signal.throwIfAborted();
        if (agent && context.computerVision && tool.serverId==='__workspace__' && tool.name==='workspace_read' && /\.(?:jpe?g|png|webp)$/i.test(args.path))
          return workspaceImage(this.workspaces,args.path,context,approvedOutside,signal);
        if (tool.serverId === '__workspace__') return {content:[{type:'text',text:await this.workspaces.call(tool.name,args,{...context,allowOutside:approvedOutside,signal,onProgress})}]};
        if (tool.serverId === '__web__') return this.web.call(tool.name,args,{signal,onProgress,via:context.searchVia});
        if (tool.serverId === '__app__') return {content:[{type:'text',text:JSON.stringify(appearanceSummary(this.appearance.state()),null,1)}]};
        if (extension) {
          // 先接收手机原图，再由工具循环交给所选的视觉模型；主力只需收到图片引用。
          const receiver = tool.serverId === '__phone__' && context.ext?.team && !context.computerVision ? {...context, computerVision:true} : context;
          return this.extensions.call(tool,args,{signal,context:receiver,requestId,callId,onProgress,review,dispatch,clock});
        }
        if (tool.serverId === '__computer__') return this.computer.call(tool.name,args,{signal,context,requestId,onProgress});
        await this.connect(tool.serverId);
        return this.connections.get(tool.serverId).client.callTool({name:tool.name,arguments:args},{signal,timeout:120000});
      };
      result = await this.writes.run(tool,args,context,signal,agent,execute,this.workspaces);
      const text=toolText(result);context.links?.add(text);if(['workspace_run','computer_automation'].includes(tool.name)&&/^退出码 (?!0(?:\s|$))/.test(text))result.isError=true;
      if (agent) recordTest(agent,tool,args,result,text);
      // 首尾节选 + 原始字数；超长全文落盘（读文件的结果不落盘：原文件本身可以重读）
      const preview = previewOf(text);
      const spill = context.workspace && tool.name !== "workspace_read" ? await saveSpill(context.spillDir, callId, tool.name, text).catch(() => undefined) : undefined;
      publish("stream", {
        id: requestId,
        tool: { ...event, status: result.isError ? "error" : "done", preview, size: text.length, ...(spill ? { spill } : {}), finishedAt:Date.now() },
      });
      return result;
    } catch (error) {
      if(signal.aborted)publish('stream',{id:requestId,tool:{...event,status:'canceled',preview:'执行已停止。',finishedAt:Date.now()}});
      signal.throwIfAborted();
      if (agent) recordTest(agent,tool,args,{isError:true},error.message);
      publish("stream", {
        id: requestId,
        tool: { ...event, status: "error", preview: error.message, finishedAt:Date.now() },
      });
      return {
        content: [{ type: "text", text: error.message }],
        isError: true,
      };
    }
  }
  async catalog({ query = "", cursor = "" } = {}) {
    const url = new URL("https://registry.modelcontextprotocol.io/v0/servers");
    url.searchParams.set("limit", "24");
    if (query) url.searchParams.set("search", String(query).slice(0, 120));
    if (cursor) url.searchParams.set("cursor", String(cursor).slice(0, 2000));
    const response = await checkedFetch(this.fetch, url.href, {
      signal: AbortSignal.timeout(25000),
    });
    const value = JSON.parse(
      (await limitedBody(response, 4 * 1024 * 1024)).toString("utf8"),
    );
    return {
      starters: STARTERS,
      entries: (value.servers || []).map((item) => {
        const server = item.server || item;
        return {
          id: server.name,
          name: server.title || server.name,
          description: server.description || "",
          version: server.version,
          website: server.websiteUrl || server.repository?.url || "",
          remotes: server.remotes || [],
          packages: server.packages || [],
        };
      }),
      cursor: value.metadata?.nextCursor || "",
    };
  }
  async install({starter, packageName, source, registry='official', version='latest', args=[],kind='tool'}) {
    const template=STARTERS.find(item=>item.id===starter);
    const input=String(template?.package||source||packageName||'').trim();
    if(!input)throw new Error('请输入 npm 包名、GitHub 仓库地址或本地目录。');
    let spec,name=input;
    if(/^https:\/\/github\.com\//i.test(input)) {
      const url=new URL(input),parts=url.pathname.replace(/\.git\/?$/,'').split('/').filter(Boolean);
      if(url.username||url.password||url.search||parts.length!==2||parts.some(part=>!/^[\w.-]+$/.test(part)))throw new Error('请输入 GitHub 仓库根地址。');
      spec='https://codeload.github.com/'+parts.join('/')+'/tar.gz/'+encodeURIComponent(url.hash.slice(1)||'HEAD');name=parts[1];
    } else if(path.isAbsolute(input)||input.startsWith('.')) {
      const directory=await fs.realpath(input),manifest=JSON.parse(await fs.readFile(path.join(directory,'package.json'),'utf8'));
      if(!manifest.name)throw new Error('本地目录需要包含有效的 package.json。');spec='file:'+directory;name=manifest.name;
    } else {
      const match=/^((?:@[\w.-]+\/)?[\w.-]+)(?:@([\w.^~+-]+))?$/.exec(input);
      if(!match||!/^[\w.^~+-]+$/.test(version))throw new Error('npm 包名或版本无效。');name=match[1];spec=name+'@'+(match[2]||version);
    }
    if(this.installing.has(input))throw new Error('此插件正在安装。');
    this.installing.add(input);const id=crypto.randomUUID(),target=path.join(this.directory,id);
    try {
      if(template?.folder){const folder=await this.chooseFolder({title:'选择文件系统插件可访问的文件夹'});if(!folder)throw new Error('已取消选择目录。');args=[folder];}
      await fs.mkdir(target,{recursive:true});
      const env={...process.env,npm_config_registry:registry==='mirror'?'https://registry.npmmirror.com/':'https://registry.npmjs.org/',npm_config_fetch_timeout:'60000',npm_config_fetch_retries:'1',PATH:path.dirname(this.runtime.node)+path.delimiter+(process.env.PATH||''),npm_config_cache:path.join(this.directory,'npm-cache')};
      const run=argumentsList=>new Promise((resolve,reject)=>{const child=spawn(this.runtime.node,[this.runtime.npm,...argumentsList],{windowsHide:true,env,stdio:'ignore'});const timer=setTimeout(()=>{child.kill();reject(new Error('插件安装或构建超时，请检查网络及项目说明。'));},240000);child.once('error',error=>{clearTimeout(timer);reject(error);});child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(new Error('安装失败，请检查安装源、项目依赖和包的发布内容。'));});});
      await run(['install','--prefix',target,'--install-links','--omit=dev','--ignore-scripts','--no-audit','--no-fund',spec]);
      const installed=JSON.parse(await fs.readFile(path.join(target,'package.json'),'utf8'));
      name=Object.keys(installed.dependencies||{})[0]||name;
      if(!/^(@[\w.-]+\/)?[\w.-]+$/.test(name))throw new Error('插件包名无效。');
      const directory=path.join(target,'node_modules',name),manifest=JSON.parse(await fs.readFile(path.join(directory,'package.json'),'utf8'));
      if(kind==='appearance'){
        if(!this.appearance)throw new Error('当前版本未启用外观插件。');
        const result=await this.appearance.importDirectory(directory,{source:input});await fs.rm(target,{recursive:true,force:true});return {...result,kind:'appearance'};
      }
      const bin=typeof manifest.bin==='string'?manifest.bin:Object.values(manifest.bin||{})[0];
      if(!bin||!path.resolve(directory,bin).startsWith(directory+path.sep))throw new Error('项目需要在 package.json 中提供 MCP 启动命令 bin。');
      const executable=path.join(directory,bin);
      if(!await fs.access(executable).then(()=>true,()=>false)) {
        if(!manifest.scripts?.build)throw new Error('插件启动文件尚未构建，请按项目说明构建后从本地目录安装。');
        await run(['install','--prefix',directory,'--include=dev','--ignore-scripts','--no-audit','--no-fund']);
        await run(['run','build','--prefix',directory]);await fs.access(executable);
      }
      const envConfig=starter==='memory'?{MEMORY_FILE_PATH:path.join(target,'memory.json')}:{};
      await this.vault.update('mcp',[],servers=>{if(servers.length>=50)throw new Error('最多保存 50 个插件。');servers.push({id,name:template?.name||manifest.name,description:manifest.description||'',source:input,version:manifest.version,transport:'stdio',command:'node',args:[executable,...args],cwd:target,env:envConfig,headers:{},enabled:false,permission:'ask',managed:id});});
      return {id,version:manifest.version};
    }catch(error){await fs.rm(target,{recursive:true,force:true});throw error;}finally{this.installing.delete(input);}
  }
  async close() {
    for (const id of this.connections.keys()) await this.disconnect(id);
  }
}
function toolText(result) {
  const text = (result.content || [])
    .map((item) =>
      item.type === "text"
        ? item.text
        : item.type === "resource"
          ? item.resource?.text || "[资源内容]"
          : `[${item.type} 内容，${item.mimeType || ""}]`,
    )
    .join("\n");
  return (text || JSON.stringify(result.structuredContent || {})).slice(
    0,
    100000,
  );
}
module.exports = { McpManager, toolText, STARTERS, remoteUrl };
