const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const {detect,saveProject,cleanConfig,optional,hasActuator,fingerprint,projectRecord,recommendObserve} = require('../hw/project.cjs');
const {configDigest,changedConfig,firmwareDangers,describeDangers} = require('../hw/firmware-guard.cjs');
const {proposalSchema,propose,answerProposal} = require('../hw/proposal.cjs');
const {cleanObserve,chatObserve,cleanListen,projectObserve,legacyPhoto,portName} = require('../hw/plan.cjs');
const {readProbe,selectProbe,matchesProbe,types,maxBytes} = require('../hw/probe.cjs');
const {inventory,envCheck,captureStatus,installDriver} = require('../hw/environment.cjs');
const {DebugTask,taskId,payload} = require('../hw/task.cjs');
const {runCommand,windows} = require('../hw/process.cjs');
const {Serial} = require('../hw/serial.cjs');
const guard = require('../protected.cjs');
const {permissionCommand} = require('../workspace.cjs');
const {experiment,commands} = require('../hw/experiment.cjs');
const {dangerOf,fullStop,stopsOnly,elevation,checkParameters} = require('../hw/policy.cjs');

const str={type:'string'}, strings={type:'array',items:str}, data={oneOf:[str,strings]};
const tool=(name,description,properties={},required=[],readOnlyHint=false)=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint}});
const tools=[
  tool('serial_open','后台打开已确认的串口并持续收集带时间戳的输出，默认使用项目设置。',{port:str,baud:{type:'integer',minimum:1}}),
  tool('serial_read','读取带毫秒时间戳的行。last_read 逐页向后读，last_flash 读取本次烧录后的尾部；时间可用 Unix 毫秒或 ISO 字符串。port 可选，指定监听口时按该口的波特率只读采集。',{port:str,since:{oneOf:[str,{type:'number'}]},lines:{type:'integer',minimum:1},waitMs:{type:['integer','null'],minimum:0}},[],true),
  tool('serial_write','向板子写一条或多条文本命令，自动补行尾。',{data:str},['data']),
  tool('serial_close','释放串口；本次任务的串口记录保留。'),
  tool('probe_read','用项目已确认的调试器只读查看一个固件变量或地址。symbol 取自项目 ELF 或 AXF，address 可填十六进制地址。默认读一个 u32，count 按元素计，每次最多 '+maxBytes+' 字节。限普通 SRAM 或主 Flash。',{symbol:str,address:{oneOf:[str,{type:'integer',minimum:0,maximum:0xffffffff}]},count:{type:'integer',minimum:1,maximum:maxBytes},type:{enum:Object.keys(types)}},[],true),
  tool('build','执行用户确认的编译命令，返回诊断摘要和完整日志路径。'),
  tool('flash','释放串口后执行用户确认的烧录命令，恢复监听并开始一轮记录。'),
  tool('experiment','按观察方案采集 seconds 秒。capture 可单选 video、photo、serial，也可组合。拍摄要求写在 capture.video 或 capture.photo 的 request、fps、question 中。只有选了串口才可通过 change、stimulus 发命令。analysis 可用 step_response 或 Python 代码，samples、lines、rows、media 分别包含采集记录、串口原文、数字列、媒体字节，指标赋给 result。',{change:data,stimulus:data,capture:{oneOf:[str,strings,{type:'object'}]},seconds:{type:'number',exclusiveMinimum:0},analysis:{oneOf:[str,{type:'object',properties:{code:str,timeoutSeconds:{type:['number','null']}}}]}},['capture','seconds']),
  tool('project_propose','用户口头同意方案后提交待确认的项目配置、成功标准和观察方案，等待用户在电脑上核对。',proposalSchema,['config','criteria']),
  tool('criteria_update','每轮按编号记录成功标准的状态和实测证据。',{id:str,status:{enum:['pass','fail','untested']},evidence:str},['id','status','evidence']),
  tool('notes_update','更新本轮调试笔记。text 写完整 Markdown，包含判断、证据、排除项和下一步实验；verdict 写时间线上的一句结论。',{text:str,verdict:str},['text']),
];
const note=context=>{
  const a=context.ext.autodebug;
  return [
    '自动调试守则。先摸清工程、设备、工具和手册；识别表只是起点。无项目时先问清必要硬件、提出工具链、接线表、分步计划和量化标准，用户口头同意方案后调用 project_propose，提交 config、带编号和验证方法的 criteria 及 observe，等确认卡返回后再建工程。每项判断选择最便宜且可靠的观察手段，用小实验验证。指标必须用程序从原始数据计算。观察方案应写明所选方法及判据。数据只保存在本机与配对手机。全自动时 workspace_run 只能运行已确认的编译命令和只读查看命令（ls、cat、grep、git diff 等，以及受支持的 PowerShell 只读查询管道），编译和烧录一律用 build、flash；构建和烧录配置（platformio.ini、sdkconfig、CMakeLists.txt、链接脚本、调试器脚本等）不能改，确需修改时写进笔记请人确认；不要在固件里写选项字节、读保护、eFuse 或安全启动相关代码，需要时先停下问人。',
    '每轮逐项对照成功标准，用 criteria_update 按编号记录 pass、fail 或 untested 和实测证据。再用 notes_update 更新判断及把握、支持与反对的证据、排除项、下一步实验与预期，再开始新的改动。长任务按最新笔记继续；同一判断没有新证据时换方法。多轮现象不变先怀疑接线、供电、模块、引脚，指出请人检查的具体位置。可以退回已验证的标记、写最小测试、查手册、请教或带具体问题问人。按进展推进，不限轮数。可以调整分步计划，涉及采购、目标、成功标准先问人。达到标准后汇报最后一轮证据，把可复用经验记入项目笔记。',
    '烧录只用 flash，参数取自已确认的项目配置。半自动遇到保护位、熔丝、擦除引导区等危险操作要问人，全自动直接禁止并暂停。全自动驱动运动或发热设备必须已固定；运动前在固件设好限速、限流、堵转保护和超时自动停转。上赛道只能半自动并请人看护。调参先设定允许的范围，用少量变量做可复现实验。自动拍须本任务授权并开启架设模式。拍摄超时后，按本任务已经选择的其他方法判断；证据不足时带笔记问人。',
    '以本任务选择的观察方式为准。看小车轨迹、舵机动作和灯效，用 experiment 的 capture.video 录像，写清起止动作和取景范围。核对屏显、接线和静态位置用 capture.photo。需要确认现象或填数时，用 phone_ask 写步骤和带单位的 inputs，手机离线就在对话里询问。等人答复后用 criteria_update 记录实测值。只收到视频路径时，请人回看或提供关键帧，再判断画面里的现象。选了 serial 且固件会打印时才读串口。现象不对且选了 probe，再用 probe_read 读取与假设有关的变量。先核对烧入的固件和 ELF/AXF，热连接失败就记录原因。只有编译、烧录和本轮实际观察都取得证据后，才算完成验证。',
    '本任务配置 '+JSON.stringify({goal:a.goal,criteria:a.criteria,mode:a.mode,observe:context.hwObserve?cleanObserve(context.hwObserve):a.observe,fixedDevice:a.fixedDevice,hoursLimit:a.hoursLimit}),
  ].join('\n');
};
const missingProbe=/no (?:serial |com )?port (?:found|detected)|no (?:st-?link|j-?link|probe|programmer)(?: found| detected)|probe.*not found|未找到烧录器/i;
const result=(value,failed=false)=>({content:[{type:'text',text:JSON.stringify(value)}],...(failed?{isError:true}:{})});

function create(deps,scan=inventory) {
  const tasks=new Map(), leases=new Map(), flashing=new Set(), permissions=new WeakMap(), starting=new WeakMap();
  let readingProbe=false,flashWithoutPort=false;
  const workspace=async id=>{
    const {workspace}=await deps.workspaces.context(id);
    if (!workspace) throw new Error('请选择调试工作区。');
    return workspace;
  };
  const getTask=context=>{
    const task=tasks.get(context.ext?.autodebug?.taskId);
    if (!task || task.context!==context) throw new Error('硬件工具只能用于当前调试任务。');
    return task;
  };
  const leaseKey=async port=>windows?portName(port):fs.realpath(port);
  async function lease(task,port) {
    const key=await leaseKey(port);
    if (flashWithoutPort || leases.has(key) && leases.get(key)!==task) throw new Error('其他调试任务正在烧录或使用此串口。');
    leases.set(key,task);
    return key;
  }
  function release(owner,key) {if (key && leases.get(key)===owner) leases.delete(key);}
  async function closeChannel(channel) {
    try {await channel.close();} finally {release(channel,channel.portKey);channel.portKey=null;}
  }
  async function closePorts(task,reset=false) {
    await Promise.all([task.serial,...task.listeners.values()].map(closeChannel));
    if (reset) task.listeners.clear();
  }
  async function acquirePort(channel,port,baud) {
    const old=channel.portKey,key=await lease(channel,port);
    try {await channel.open(port,baud);channel.portKey=key;}
    catch (error) {release(channel,key);channel.portKey=null;throw error;}
    finally {if (old!==key) release(channel,old);}
  }
  async function open(task,channel,port,baud) {
    try {return await acquirePort(channel,port,baud);}
    catch (error) {
      if (!/ENOENT|EACCES|EIO|EBUSY|设备|denied|not exist|not found/i.test(error.message)) throw error;
      const found=(await scan()).ports.some(p=>portName(p.path)===portName(port));
      if (found) {
        try {return await acquirePort(channel,port,baud);} catch (again) {error=again;}
      }
      task.context.pauseTask?.('重新枚举后仍无法打开 '+port+'，请检查串口和驱动。');
      throw error;
    }
  }
  async function listener(task,port) {
    const settings=task.config?.listen || task.listen;
    if (!port || !settings.length) return;
    const key=await leaseKey(port).catch(()=>portName(port));
    for (const s of settings) {
      if (key!==await leaseKey(s.port).catch(()=>portName(s.port))) continue;
      let channel=task.listeners.get(s.port);
      if (!channel) {
        channel=new Serial(error=>task.onDisconnect?.(channel,error),undefined,true);
        channel.on('line',line=>task.received(line,s.port));
        task.listeners.set(s.port,channel);
      }
      return {channel,settings:s};
    }
  }
  async function mainPort(task) {
    if (task.config?.serial?.port || task.verifiedPort) return task.config?.serial?.port || task.verifiedPort;
    const ports=(await scan()).ports.filter(p=>p.kind!=='bluetooth' && !(task.config?.listen || task.listen).some(s=>portName(s.port)===portName(p.path)));
    return ports.length===1?ports[0].path:undefined;
  }
  async function probe(port,baud,signal) {
    const serial=new Serial(undefined,undefined,true),key=await lease(serial,port);
    try {
      await serial.open(port,baud);
      try {
        if (!serial.byteCount) await serial.read({waitMs:1500},signal);
        return {received:serial.byteCount>0};
      } catch (error) {signal?.throwIfAborted();return {received:false,error:error.message};}
    } finally {try {await serial.close();} finally {release(serial,key);}}
  }
  async function begin(context,requestId,signal) {
    const task=new DebugTask(deps,context,requestId);
    if (tasks.has(task.id)) throw new Error('此调试任务正在运行。');
    tasks.set(task.id,task);
    try {
      await task.init();
      task.onDisconnect=(channel,error)=>{
        if (channel.recovery || task.closing) return;
        if (channel.lastRecoverySeq===channel.sequence) {
          context.pauseTask?.('重新枚举后仍未收到新数据，请检查串口。');return;
        }
        channel.lastRecoverySeq=channel.sequence;
        task.state('串口断开，正在重新枚举：'+error.message);
        const {port,baud}=channel.settings;
        // 只在重新枚举仍能确认原设备时重开，避免误连另一块板；持续相同故障交给人处理。
        channel.recovery=task.withPorts(async()=>{
          const found=(await scan()).ports.some(p=>portName(p.path)===portName(port));
          if (!found || task.closing || signal.aborted) throw new Error('未找到原串口 '+port);
          if (!channel.portKey || leases.get(channel.portKey)!==channel) return;
          await channel.open(port,baud);
          if (channel.lost) throw channel.lost;
          task.state('串口已恢复 '+port);
        }).catch(reason=>{if (!task.closing && !signal.aborted) context.pauseTask?.(reason.message+'，请检查接线和驱动后继续。');}).finally(()=>{channel.recovery=null;});
      };
      const saved=(await deps.vault.read('hw-projects',{}))[task.workspace.id];
      task.useProject(task.config,saved);
      if (task.options.mode==='full') {
        const record=await task.confirmed();
        const environment=await eligibility(task.workspace,task.config,record,{signal,observe:context.hwObserve,fixedDevice:task.options.fixedDevice,autoCapture:task.autoCapture});
        const full=environment.items.at(-1);
        if (!full.ok) throw new Error(full.detail);
        task.verifiedPort=record.port;
        task.fullReceipt={probeUid:record.probeUid,probeKind:record.probeKind};
      }
      context.hwCommands={
        risk:(name,command)=>risk(task,name,command),
        run:(name,command,options)=>program(task,name,{}, {context,requestId,signal:options.signal || signal,onProgress:options.onProgress},{...options,command}),
      };
      if (task.criteria.length) task.event('criteria',{criteria:task.criteria});
      task.state('开始调试');
      return task;
    } catch (error) {tasks.delete(task.id);task.state(error.message);throw error;}
  }
  async function getOrStart(context) {
    const live=tasks.get(context.ext?.autodebug?.taskId);
    if (starting.has(context)) return starting.get(context);
    if (live) return getTask(context);
    // 扩展也可由 MCP 直接调用；正常聊天在模型首轮之前就会完成相同的准入检查。
    const pending=begin(context,context.ext.autodebug.taskId,new AbortController().signal);
    starting.set(context,pending);
    try {return await pending;} finally {starting.delete(context);}
  }
  async function end(task) {
    try {await task.close();task.state('任务已结束');}
    finally {
      for (const channel of [task.serial,...task.listeners.values()]) release(channel,channel.portKey);
      tasks.delete(task.id);delete task.context.hwCommands;
    }
  }
  async function phoneTool(name,ctx) {
    const mcp=deps.getMcp?.();
    const tool=mcp?.extensions?.tools(ctx.context).find(tool=>tool.serverId==='__phone__' && tool.name===name);
    return tool && (args=>mcp.call(tool,args,{...ctx,callId:crypto.randomUUID()}));
  }
  async function manual(task,ctx) {
    const steps=task.config?.humanSteps;
    if (!steps?.length) return;
    const request={title:'请完成烧录所需的人工步骤',why:'此项目配置要求先进行以下操作。',steps};
    const ask=await phoneTool('phone_ask',ctx);
    if (ask) {
      const reply=await ask(request);
      await task.recordMedia(reply);
      if (reply.isError || payload(reply).status!=='done') throw new Error('手机尚未确认人工步骤已完成，已停止烧录。');
      return;
    }
    if (!await desktopConfirm(task,ctx,'flash',request)) throw new Error('人工步骤未完成，已停止烧录。');
  }
  async function desktopConfirm(task,ctx,name,request) {
    const mcp=deps.getMcp?.(), id=crypto.randomUUID(), {signal}=ctx;
    if (!mcp?.approvals) throw new Error('请在电脑上确认这一步。');
    const gate=Promise.withResolvers(), abort=()=>gate.resolve(false);
    mcp.approvals.set(id,gate.resolve);
    signal.addEventListener('abort',abort,{once:true});
    try {
      signal.throwIfAborted();
      task.event('state',{state:'humanStep',callId:id,...request});
      deps.emit('toolApproval',{requestId:ctx.requestId,callId:id,server:'硬件调试',name,args:request});
      const done=await gate.promise; signal.throwIfAborted();
      return done;
    } finally {
      mcp.approvals.delete(id); signal.removeEventListener('abort',abort);
      deps.emit('toolApproval',{callId:id,closed:true});
    }
  }
  // 验证之后构建/烧录配置文件变了（含新增、删除）：全自动不能再用当初的验证
  async function configDrift(task,record) {
    if (!record?.configFiles) return '此项目在加入配置文件检查之前验证，请先半自动重新跑通一轮编译、烧录和实际观察。';
    const changed=changedConfig(record.configFiles,await configDigest(task.root));
    return changed.length?'构建或烧录配置在验证后变了（'+changed.slice(0,5).join('、')+(changed.length>5?' 等':'')+'），全自动不能烧录，请人看过后半自动跑一轮。':'';
  }
  function projectEvidence(config,record,requested) {
    const same=record?.key===fingerprint(config);
    const observe=requested ?? config.observe ?? (same?record.template?.observe:undefined) ?? projectObserve(config);
    const {methods}=cleanObserve(observe),legacy=legacyPhoto(observe);
    const needed=legacy && config.serial?['serial']:methods;
    const seen=record?.verifiedMethods || (config.serial?['serial']:[]);
    const hasEvidence=same && record.verified && needed.length>0 && needed.every(m=>seen.includes(m));
    return {same,hasEvidence,observe,methods,legacy,needed};
  }
  async function verificationBlockers(w,record,{same,hasEvidence,needed}) {
    const blockers=[];
    if (!hasEvidence) blockers.push({text:(record?.verified && !same?'项目配置已变更。':'')+'请先半自动跑通一轮编译、烧录，并用所选方式取得本轮的观察证据。',fix:{kind:'runSemi'}});
    else {
      const drift=await configDrift({root:w.path},record);
      if (drift) blockers.push({text:drift,fix:{kind:'runSemi'}});
      if (needed.includes('probe') && (!record.probeUid || !record.probeKind)) blockers.push({text:'请在半自动任务中确认烧录器的型号和序列号并读取一次。',fix:{kind:'runSemi'}});
    }
    return blockers;
  }
  async function eligibility(w,config,record,{signal,observe:requested,fixedDevice,autoCapture=true}={}) {
    const evidence=projectEvidence(config,record,requested),{same,hasEvidence,observe,methods,legacy}=evidence;
    const usePort=hasEvidence && config.serial && !config.serial.port && record.port;
    const checked=usePort?{...config,serial:{...config.serial,port:record.port}}:config;
    const environment=await envCheck(deps,w,checked,{signal,observe,scan,probe,pinned:same?record:undefined,flashed:same && (record.flashed || hasEvidence)});
    const blockers=await verificationBlockers(w,record,evidence);
    for (const [index,step] of (config.humanSteps || []).entries()) blockers.push({text:'烧录需要人工步骤「'+step+'」。请核对板子的下载方式，确认可以省略后再移除这一步。',fix:{kind:'removeHumanStep',index}});
    if (!fixedDevice && await hasActuator(w.path,config)) blockers.push({text:'请固定运动或发热设备，再勾选「设备已固定」。',fix:{kind:'fixDevice'}});
    if (legacy==='ask') blockers.push({text:'全自动拍照需要本任务明确授权。'});
    if (legacy!=='ask' && methods.some(m=>m==='photo' || m==='video') &&
        (!fixedDevice || !autoCapture || environment.items.some(i=>['photo','video'].includes(i.key) && !i.mounted))) {
      blockers.push({text:'全自动拍摄需要为本任务选择拍摄方式、固定设备，并在已配对的手机上开启架设模式。'});
    }
    for (const command of [config.build,config.flash]) {
      const danger=dangerOf(command,config);
      if (danger || elevation.test(command)) blockers.push({text:(danger || '运行命令需要提升系统权限')+'，请核对命令并用半自动确认。',fix:{kind:'runSemi'}});
    }
    if (config.flash) {
      const hits=await firmwareDangers(w.path);
      if (hits.length) blockers.push({text:'固件或配置涉及芯片保护，请人工检查 '+describeDangers(hits)+'，再用半自动验证。',fix:{kind:'runSemi'}});
    }
    if (methods.includes('serial') && JSON.stringify(cleanListen(observe?.listen ?? config.listen ?? []))!==JSON.stringify(config.listen || [])) blockers.push({text:'请先确认项目配置中的监听串口，再用半自动验证。',fix:{kind:'runSemi'}});
    for (const item of environment.items) if (!item.ok) blockers.push({text:item.label+'：'+item.detail});
    const ok=!blockers.length;
    environment.items.push({key:'full',label:'全自动执行',ok,state:ok?'ok':'fail',detail:ok?'已通过全自动检查。':blockers.map(b=>b.text).join(' '),blockers});
    return environment;
  }
  async function risk(task,name,command=task.config?.[name] || '') {
    const configured=dangerOf(command,task.config || {});
    if (configured) return configured;
    if (elevation.test(command)) return '此命令需要提升系统权限，请人工确认。';
    if (task.options.mode==='full') {
      const drift=await configDrift(task,(await deps.vault.read('hw-projects',{}))[task.workspace.id]);
      if (drift) return drift;
    }
    if (name==='flash') {
      // 不改烧录命令也能锁芯片：源码里写选项字节 / eFuse，或者配置里加写保护参数。命中就要人看
      const hits=await firmwareDangers(task.root);
      if (hits.length) return '固件或配置里有可能锁死芯片的写法：'+describeDangers(hits)+'。烧录后可能无法恢复。';
    }
    if (name==='flash' && /\bfake_flash\.py\b/i.test(command)) {
      const header=await optional(await task.file('config.h'),'');
      const match=header.match(/^\s*#\s*define\s+RDP_LEVEL\s+(\S+)/m);
      if (match && Number(match[1])!==0) return 'RDP_LEVEL 将开启芯片读保护，可能锁死芯片。';
    }
    return '';
  }
  async function program(task,name,args,ctx,workspaceRun) {
    if (Object.keys(args).some(key=>key!=='purpose' || !permissions.has(args))) throw new Error('编译和烧录只使用已确认的项目配置，不能传入参数。');
    const command=workspaceRun?.command ?? task.config?.[name];
    const matched=!!command && command.trim()===task.config?.[name] && (!workspaceRun || task.context.hwBuildConfirmed);
    if (!workspaceRun || matched || name==='build') await task.confirmed();
    if (workspaceRun && task.options.mode==='full' && (!matched || name==='flash')) throw new Error('全自动烧录请使用 flash 工具。');
    const why=await risk(task,name,command);
    if (why && (task.options.mode==='full' || (workspaceRun?workspaceRun.approvedRisk:permissions.get(args))!==why)) throw new Error(why);
    if (task.options.mode==='full' && task.config.humanSteps?.length) throw new Error('此步骤需要人工处理。');
    if (await guard.callTouchesProtected({command},task.root) || permissionCommand(command)) throw new Error('此命令涉及受保护的数据或系统权限。');
    if (!command) throw new Error('请先配置'+(name==='build'?'编译':'烧录')+'命令。');
    let log,raw;
    const run=async()=>{
      log=await task.asset('-'+name+'.log');
      raw=await runCommand(command,{cwd:task.root,log:log.file,signal:ctx.signal,onProgress:ctx.onProgress,seconds:workspaceRun?.seconds});
      return {ok:raw.ok,summary:raw.summary,log:log.relative};
    };
    const failed=error=>({ok:false,summary:error.message,log:log?.relative});
    const reply=output=>workspaceRun?'退出码 '+raw.code+'\n'+raw.output:result(output,!output.ok);
    if (flashing.has(task.root) || readingProbe) throw new Error('正在编译、烧录或读取调试器，请等待完成。');
    flashing.add(task.root);
    try {
      if (name==='build') {
        let output;
        const configFiles=task.options.mode==='full'?undefined:await configDigest(task.root);
        try {output=await run();} catch (error) {await task.built(failed(error));throw error;}
        await task.built(output,configFiles);return reply(output);
      }
      return await task.withPorts(async()=>{
        const channel=task.serial;
        const serial=task.observe.methods.includes('serial'),configured=task.config?.serial?.port;
        const port=serial?(configured || channel.settings?.port || task.verifiedPort):undefined;
        const explicit=windows?command.match(/\bCOM[1-9]\d*\b/gi) || []:command.match(/\/dev\/(?:tty(?:USB|ACM|S|AMA|THS)\d+|rfcomm\d+|pts\/\d+)\b/g) || [];
        if (configured && command.includes(configured)) explicit.push(configured);
        const targets=new Set([port,channel.handle && channel.settings.port,...explicit].filter(Boolean));
        const held=new Set(),exclusive=!targets.size;
        // 没有具名下载口就无法证明与其他任务使用的是不同板子。短暂独占烧录，旧观察串口即使已拔掉也不必查询。
        if (exclusive) {
          if (flashWithoutPort || leases.size) throw new Error('其他任务正在使用硬件，请等它释放设备后再烧录。');
          flashWithoutPort=true;
        }
        let restore;
        try {
          for (const target of targets) {
            if (await listener(task,target)) throw new Error('监听串口只接收数据，不能作为烧录目标。');
            held.add(await lease(channel,target));
          }
          await manual(task,ctx);ctx.signal.throwIfAborted();
          restore=channel.handle && channel.settings;
          await channel.close();
          let output;
          try {
            const seen=new Set(),attempts=[];
            for (;;) {
              const record=matched?await task.confirmed():null;
              if (record?.probeUid && task.observe.methods.includes('probe')) {
                const {probes}=await scan({serial:false});
                // 默认烧录命令可能自行选第一支设备，读数带序列号并不能替烧录命令选板。
                if (!matchesProbe(selectProbe(task.config,probes || []),record)) throw new Error('烧录器与已确认的设备不符，请重新核对连接。');
              }
              output=await run();
              if (output.ok || !missingProbe.test(output.summary) || task.config?.humanSteps?.length || /programming|erasing|正在(?:烧写|擦除)/i.test(output.summary)) break;
              const {ports,devices}=await scan({serial});
              const candidates=/st-?link|stm32_programmer/i.test(command)?devices.filter(d=>d.vid==='0483' && d.ok):/j-?link/i.test(command)?devices.filter(d=>d.vid==='1366' && d.ok):ports.filter(p=>portName(p.path)===portName(port));
              const signature=JSON.stringify(candidates);
              if (!candidates.length || seen.has(signature)) break;
              seen.add(signature);attempts.push(output.log);
              task.state('重新枚举已找到烧录设备，按原配置重试。');
            }
            if (attempts.length) output.previousLogs=attempts;
          } catch (error) {output=failed(error);throw error;}
          finally {
            task.verifying=matched && task.options.mode!=='full' && !!task.build?.ok && !!output.ok;
            await task.flashed(output,matched);
          }
          if (!output.ok && (missingProbe.test(output.summary) || /driver|驱动/i.test(output.summary))) task.context.pauseTask?.('请检查烧录器和驱动并重新枚举设备。');
          return reply({...output,reminder:'请读取本轮证据，用 criteria_update 记录各项结果，再用 notes_update 更新判断。'});
        } finally {
          try {if (restore && !ctx.signal.aborted) await open(task,channel,restore.port,restore.baud);}
          catch (error) {task.state('烧录后恢复串口失败：'+error.message);task.context.pauseTask?.('请检查烧录后的串口并重新打开。');throw error;}
          finally {
            for (const key of held) if (key!==channel.portKey) release(channel,key);
            if (exclusive) flashWithoutPort=false;
          }
        }
      });
    } finally {flashing.delete(task.root);}
  }
  async function stored(id) {
    const key=taskId(id), index=await deps.vault.read('hw-tasks',{});
    if (!Object.hasOwn(index,key)) return null;
    const w=await workspace(index[key]);
    return new DebugTask(deps,{workspace:w,ext:{autodebug:{taskId:id}}});
  }
  const handlers=()=>!deps.workspaces?{}:{
    'hw.detectProject':async({workspaceId})=>{
      const w=await workspace(workspaceId),detection=await detect({...deps,scanDevices:scan},w);
      const record=await projectRecord(deps,w,detection.config);
      const blockers=await verificationBlockers(w,record,projectEvidence(detection.config,record));
      return {...detection,config:{...detection.config,verified:!blockers.length}};
    },
    'hw.saveProject':async({workspaceId,config})=>saveProject({...deps,scanDevices:scan},await workspace(workspaceId),config),
    'hw.recommendObserve':async({workspaceId,goal,config})=>{
      const w=await workspace(workspaceId);
      return recommendObserve(w,goal,config ?? (await detect(deps,w)).config);
    },
    'hw.envCheck':async({workspaceId,config,observe,fixedDevice})=>{
      const w=await workspace(workspaceId),checked=cleanConfig(config ?? (await detect(deps,w)).config);
      const record=await projectRecord(deps,w,checked);
      return eligibility(w,checked,record,{observe,fixedDevice,autoCapture:observe!==undefined});
    },
    'hw.answerProposal':async input=>{
      const task=tasks.get(input.taskId);
      if (!task || !input.accept) return answerProposal(task,input);
      if (flashing.has(task.root) || readingProbe) throw new Error('请等项目当前的编译、烧录或读取结束后再确认。');
      flashing.add(task.root);
      try {return await task.withPorts(()=>answerProposal(task,input,()=>closePorts(task,true),scan));}
      finally {flashing.delete(task.root);}
    },
    'hw.installDriver':input=>{
      if (windows && [...tasks.values()].some(t=>t.options.mode==='full')) return {ok:false,detail:'请在全自动任务结束后的环境检查中安装驱动。'};
      return installDriver(deps,input);
    },
    'hw.serialPorts':async()=>{const {ports,probes}=await scan();return {ports,probes};},
    'hw.notes':async({taskId:id})=>({text:await (tasks.get(id) || await stored(id))?.notes() || ''}),
    'hw.saveNotes':async({taskId:id,text})=>{const t=tasks.get(id) || await stored(id); if (!t) throw new Error('找不到调试任务。'); await t.saveNotes(text);return {};},
    'hw.reportPhoto':async({taskId:id,workspaceId,ref})=>{
      const task=tasks.get(id) || await stored(id);
      if(!task||task.workspace.id!==workspaceId)throw Error('照片所属工作区不匹配');
      return require('../hw/photos.cjs').readRoundPhoto(task,ref);
    },
    'hw.timeline':async({taskId:id})=>{const live=tasks.get(id);if (live) return structuredClone({rounds:live.rounds,criteria:live.criteria || []});const t=await stored(id);return {rounds:t?await t.loadRounds():[],criteria:t?await t.loadCriteria():[]};},
  };
  return {
    tools(context) {
      if (!context.workspace || !context.ext?.autodebug?.taskId) return [];
      const options=context.ext.autodebug;
      if (options.observe && typeof options.observe==='object') {
        cleanObserve(options.observe);
        context.hwObserve=options.observe;
        options.observe=chatObserve(context.hwObserve);
      }
      Object.defineProperty(context,'hardware',{value:{begin,end},configurable:true});
      return tools;
    },
    note,handlers,begin,end,
    onEvent(event,value) {
      if (event!=='phone' || value.kind!=='ask') return;
      const task=tasks.get(value.debugTaskId) || [...tasks.values()].find(t=>t.requestId===value.taskId);
      if (!task?.observe?.methods.includes('confirm')) return;
      const pending=task.confirmRequests ||= new Map();
      if (value.state==='waiting') {
        const round=task.current;
        if (round?.flash.ok && !flashing.has(task.root)) pending.set(value.requestId,round);
      } else {
        const round=pending.get(value.requestId);
        pending.delete(value.requestId);
        if (round && value.state==='done' && value.result?.status==='done') {
          task.phoneProof=Promise.resolve(task.phoneProof).then(async()=>{
            if (round!==task.current || flashing.has(task.root)) return;
            await task.recordMedia({structuredContent:value.result},round);
            await task.persist(round);task.event('round',{round});
            await task.verify('confirm',round);
          }).catch(error=>task.state(error.message));
        }
      }
    },
    async decision(name,args,context) {
      const task=await getOrStart(context), full=task.options.mode==='full';
      if (context.mode==='readonly' && !['serial_read','serial_close','probe_read'].includes(name)) return 'deny';
      if (name==='probe_read' && !task.observe.methods.includes('probe') || name.startsWith('serial_') && name!=='serial_close' && !task.observe.methods.includes('serial')) return 'deny';
      if (full && name==='project_propose') return 'deny';
      if (name==='flash' || name==='build') {
        if (Object.keys(args).length) return 'deny';
        try {await task.confirmed();}
        catch (error) {
          // 半自动把原因作为这次工具的错误交回模型，执行入口还会再次核实配置指纹。
          if (full) return fullStop(context,error.message);
          return name==='flash'?'ask':'allow';
        }
        const why=await risk(task,name);
        if (why) {
          task.state(why);
          if (full) return fullStop(context,why);
          permissions.set(args,why);args.purpose='需要人工确认：'+why;return 'ask';
        }
        if (!full && name==='flash') return 'ask';
        if (full && (elevation.test(task.config[name]) || name==='flash' && !task.options.fixedDevice && await hasActuator(task.root,task.config))) return fullStop(context,'请检查设备固定和所需权限。');
      }
      if (full && !task.options.fixedDevice && ((name==='serial_write' && !stopsOnly([args.data])) || (name==='experiment' && !stopsOnly([...commands(args.change),...commands(args.stimulus)])))) return fullStop(context,'全自动驱动前请确认设备已固定。');
      return 'allow';
    },
    async call(name,args,ctx) {
      const task=getTask(ctx.context), {serial}=task;
      ctx.signal.throwIfAborted();
      if (name.startsWith('serial_') && name!=='serial_close' && !task.observe.methods.includes('serial')) throw new Error('本任务未选择串口观察。');
      if (serial.recovery) await serial.recovery;
      switch (name) {
        case 'build':case 'flash': return program(task,name,args,ctx);
        case 'project_propose': return result(await propose(task,args,ctx.signal));
        case 'criteria_update': {
          await task.phoneProof;
          const round=task.evidenceRound();
          let confirmed=false;
          if (round && task.observe.methods.includes('confirm') && ['pass','fail'].includes(args.status) && args.evidence?.trim()) {
            const record=await task.confirmed(),criterion=task.criteria.find(c=>c.id===args.id);
            if (criterion && record.activity?.methods?.includes('confirm') && !record.activity.observed?.includes('confirm')) {
              confirmed=await desktopConfirm(task,ctx,name,{title:'请核对本轮的观察结果',why:'这份答复将作为本轮人工观察的证据。',steps:[criterion.text,args.evidence]});
              if (!confirmed) throw new Error('观察结果尚未得到确认，请重新核对现象或实测值。');
              if (round!==task.current || flashing.has(task.root)) throw new Error('确认期间调试轮次已变化，请核对当前轮的实测结果。');
            }
          }
          const criteria=await task.updateCriterion(args);
          if (confirmed) await task.verify('confirm',round);
          return result({criteria});
        }
        case 'probe_read': {
          if (!task.observe.methods.includes('probe')) throw new Error('本任务未选择调试器观察。');
          if (readingProbe || flashing.size) throw new Error('烧录器正在使用，请等待当前操作结束。');
          readingProbe=true;
          try {
            const record=await task.confirmed(),round=task.evidenceRound();
            const value=await readProbe(task,args,scan,ctx.signal,record,async device=>{
              const {tool,kind,uid}=device;
              if (task.options.mode==='full' || !await desktopConfirm(task,ctx,name,{title:'请核对只读调试器',why:'请核对接到目标板的烧录器和序列号。',steps:[tool+' · '+kind+' · '+uid]})) throw new Error('请在半自动任务中确认这支烧录器。');
              await task.confirmed();
              await deps.vault.update('hw-projects',{},entries=>{
                const saved=entries[task.workspace.id];
                if (saved?.key!==record.key || !matchesProbe(device,saved)) throw new Error('烧录器配置已变化，请重新确认。');
                if (!saved.probeKind && saved.verifiedMethods?.includes('probe')) saved.verified=false;
                Object.assign(saved,{probeUid:uid,probeKind:kind});
              });
            });
            if (round) await task.verify('probe',round,value);
            if (task.current) {task.current.probe=value;await task.persist();task.event('round',{round:task.current});}
            return result(value);
          } finally {readingProbe=false;}
        }
        case 'serial_open': return task.withPorts(async()=>{
          const s=task.config?.serial || {},configured=await mainPort(task),port=args.port || configured;
          if (!port) throw new Error('请选择要打开的串口。');
          const monitor=await listener(task,port);
          if (monitor) {
            if (args.baud!==undefined && args.baud!==monitor.settings.baud) throw new Error('请使用监听方案里的波特率。');
            await open(task,monitor.channel,monitor.settings.port,monitor.settings.baud);
            return result({...monitor.settings,readOnly:true});
          }
          if (task.options.mode==='full' && (portName(port)!==portName(configured) || args.baud!==undefined && args.baud!==s.baud)) throw new Error('全自动任务需要使用项目确认的串口和波特率。');
          const opened=[];
          try {
            for (const settings of task.config?.listen || task.listen) {
              const {channel}=await listener(task,settings.port);
              if (!channel.handle) opened.push(channel);
              await open(task,channel,settings.port,settings.baud);
            }
            serial.lastRecoverySeq=undefined;
            await open(task,serial,port,args.baud ?? s.baud ?? 115200);
            return result(serial.settings);
          } catch (error) {
            // 一个端口被占用时，撤回本次新开的监听口，保留原来就在采集的通道。
            await Promise.all(opened.map(closeChannel));throw error;
          }
        });
        case 'serial_read': {
          let channel=serial;
          if (args.port!==undefined) {
            await task.withPorts(async()=>{
              const monitor=await listener(task,args.port);
              if (monitor) {
                channel=monitor.channel;
                await open(task,channel,monitor.settings.port,monitor.settings.baud);
              } else if (portName(args.port)!==portName(serial.settings?.port) || !serial.handle) {
                const port=await mainPort(task);
                if (!port || portName(port)!==portName(args.port)) throw new Error('请选择主串口或方案里的监听串口。');
                await open(task,serial,port,task.config?.serial?.baud || 115200);
              }
            });
          }
          const pause=ctx.context?.pauseSignal;
          let lines;
          try {lines=await channel.read(args,pause?AbortSignal.any([ctx.signal,pause]):ctx.signal);}
          catch (error) {if (ctx.signal.aborted || !pause?.aborted) throw error; return result({lines:[],paused:true});}
          if (channel===serial && serial.postFlashRead && task.config?.serial && serial.settings?.baud===task.config.serial.baud && (!task.config.serial.port || portName(serial.settings.port)===portName(task.config.serial.port))) await task.verify('serial',task.evidenceRound());
          return result({lines,...(args.port?{port:args.port}:{})});
        }
        case 'serial_write': return task.withPorts(async()=>{
          if (Object.hasOwn(args,'port')) throw new Error('只能向已打开的主串口发送命令，监听口只接收数据。');
          checkParameters([args.data],task.limits);
          await serial.write(args.data);
          return result({written:true});
        });
        case 'serial_close': await task.withPorts(()=>closePorts(task));return result({closed:true});
        case 'notes_update': {
          const changed=await task.saveNotes(args.text,args.verdict,true);
          return result({saved:true,changed,...(!changed?{reminder:'判断与证据没有变化，请换一个能区分原因的实验，或带具体问题问人。'}:{})});
        }
        case 'experiment': {
          const parts=[];
          const summary=await experiment(task,args,ctx,async(request,inner)=>{
            let automatic=request.mode==='auto';
            if (automatic) {
              const status=await captureStatus(deps);
              if (!task.options.fixedDevice || (status.online && !status.mounted)) throw new Error('自动拍摄需要设备固定，并在在线手机上开启架设模式。');
              // 离线期间无法确认手机仍在架设位，重连后送达原请求，由手机用户确认拍摄。
              automatic=status.mounted;
            }
            // 手机旧版只认识自动拍摄标志。只给这一次已核准种类的拍摄传授权，其他手机调用不继承。
            const context={...inner.context,ext:{...inner.context.ext,autodebug:{...task.options,observe:automatic?'serial+autophoto':'serial+photo'}}};
            const capture=await phoneTool('phone_capture',{...inner,context});
            if (!capture) throw new Error('未连接可拍摄的配对手机。');
            const reply=await capture(request);
            if (!reply.isError) parts.push(...(reply.content || []).filter(p=>p.type==='image'));
            return reply;
          });
          const reply=result(summary);reply.content.push(...parts);return reply;
        }
        default: throw new Error('未知的硬件工具。');
      }
    },
  };
}
module.exports={id:'__hw__',name:'硬件调试',create};
