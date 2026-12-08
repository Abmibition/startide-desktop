const fs = require('node:fs/promises');
const {configDigest,changedConfig}=require('./firmware-guard.cjs');
const path = require('node:path');
const crypto = require('node:crypto');
const {atomicWrite} = require('../vault.cjs');
const {inside,optional,readProject,fingerprint,projectRecord} = require('./project.cjs');
const {checkedText,cleanCriteria,cleanObserve,chatObserve,cleanListen,projectObserve,legacyPhoto} = require('./plan.cjs');
const {keepRoundPhoto}=require('./photos.cjs');
const {Serial} = require('./serial.cjs');
const {matchesProbe} = require('./probe.cjs');

function taskId(id) {
  if (typeof id!=='string' || !/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,119}$/u.test(id) || /\.$|^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(id)) throw new Error('调试任务 ID 无效。');
  return id;
}
function payload(result) {
  if (result?.structuredContent) return result.structuredContent;
  for (const part of result?.content || []) if (part.type==='text') {
    try {const obj=JSON.parse(part.text); if (obj && typeof obj==='object') return obj;} catch {}
  }
  return {};
}
const digest=text=>crypto.createHash('sha256').update(text).digest('hex');
const historyKey=id=>'hw-task-history-'+digest(id);
function excerpt(text,bytes) {
  if (typeof text!=='string') return '';
  if (Buffer.byteLength(text)<=bytes) return text;
  const head=Buffer.alloc(bytes-Buffer.byteLength('…'));
  const written=head.write(text);
  return head.toString('utf8',0,written)+'…';
}
function previousSummary(goal,rounds,criteria) {
  const verdicts=rounds.map(r=>'第 '+(Number.isSafeInteger(r?.n)?r.n:'?')+' 轮：'+(excerpt(r?.verdict,480) || '尚无结论'));
  const files=new Set(rounds.flatMap(r=>Array.isArray(r?.changes)?r.changes.filter(f=>typeof f==='string'):[]));
  const pending=criteria.filter(c=>c && c.status!=='pass').map(c=>typeof c==='string'?c:c.text);
  return ['上次任务摘要','原目标：'+(excerpt(goal,768) || '未记录'),
    '最近几轮的结论：'+(verdicts.length?'\n'+verdicts.join('\n'):'无记录'),
    '这些轮次改过的文件：'+(excerpt([...files].join('、'),1024) || '无记录'),
    '未达成的成功标准：'+(excerpt(pending.join('；'),1024) || (criteria.length?'全部已通过':'无记录'))].join('\n');
}
class DebugTask {
  constructor(deps,context,requestId) {
    this.deps=deps; this.context=context; this.requestId=requestId;
    this.options=context.ext.autodebug;
    this.id=taskId(this.options.taskId);
    this.workspace=context.workspace;
    if (!this.workspace) throw new Error('自动调试需要选择工作区。');
    this.root=this.workspace.path;
    this.dir=path.join('.startide','runs',this.id);
    this.notePath=path.join('.startide','notes',this.id+'.md');
    this.rounds=[]; this.changes=new Set(); this.nextPhotos=new Set(); this.serialTail=[];
    this.saving=Promise.resolve(); this.writes=new Map();
    this.listeners=new Map(); this.portQueue=Promise.resolve();
    this.serial=new Serial(error=>this.onDisconnect?.(this.serial,error));
    this.serial.on('line',line=>this.received(line));
  }
  file(relative) {return inside(this.deps.workspaces,this.root,relative);}
  event(kind,data={}) {this.deps.emit?.('hw',{taskId:this.id,kind,...data});}
  state(detail,state) {this.event('state',{detail,...(state?{state}:{}),...(this.observe?{observe:this.observe}:{})});}
  async init() {
    this.rounds=await this.loadRounds();
    const index=await this.deps.vault.update('hw-tasks',{},entries=>{
      if (Object.hasOwn(entries,this.id) && entries[this.id]!==this.workspace.id) throw new Error('此任务 ID 已绑定到其他工作区。');
      Object.defineProperty(entries,this.id,{value:this.workspace.id,enumerable:true,writable:true,configurable:true});
      return entries;
    });
    this.config=await readProject(this.deps.workspaces,this.root);
    const record=await projectRecord(this.deps,this.workspace,this.config);
    const key=this.config && fingerprint(this.config),saved=this.savedPlan(record),template=key && record?.key===key?record.template:null;
    const texts=this.options.criteria?.length?this.options.criteria:this.config?.criteria || [];
    const fromTemplate=template && (!texts.length || JSON.stringify(texts)===JSON.stringify(template.criteria.map(c=>c.text)));
    this.criteria=saved?.criteria || cleanCriteria(fromTemplate?template.criteria:texts,true);
    const requested=this.context.hwObserve ?? this.options.observe;
    // 同一对话换过项目配置时，旧轮次仍可回看，旧方案里的串口或拍摄方式不能盖过这次确认。
    const prior=saved?.key===key || !saved?.key && !this.config?.observe?saved?.observe:undefined;
    const observation=requested ?? prior ?? this.config?.observe ?? template?.observe ?? projectObserve(this.config);
    this.setObservation(observation,requested!==undefined);
    if (prior?.notes && typeof observation==='string') this.observe.notes=prior.notes;
    if (!saved || !prior || JSON.stringify(cleanObserve(prior))!==JSON.stringify(this.observe)) await this.deps.vault.update('hw-projects',{},entries=>{
      const project=entries[this.workspace.id] ||= {};
      project.plans={...project.plans,[this.id]:{key,criteria:this.criteria,observe:this.observe}};
    });
    await this.initHistory(index,record);
    if (this.previous) this.state('已接续上次任务。','continued');
    this.current=this.rounds.at(-1);
    // 同一对话可以分几次发起模型请求。跨请求的验证只接续后端签收的步骤，工程里的轮次 JSON 只用于展示。
    const receipt=record?.activity;
    if (this.config && record?.key===fingerprint(this.config) && receipt?.taskId===this.id && receipt.n===this.current?.n) {
      if (receipt.build && this.current.flash?.pending) this.build=receipt.build;
      this.verifying=receipt.awaitingObservation===true || receipt.awaitingSerial===true;
    }
    return this;
  }
  async legacyHistory() {
    const {vault}=this.deps;
    // 旧索引里只有会话 ID。逐个查到任务就停，避免把所有会话的图片同时留在内存里。
    return vault.transaction(async()=>{
      const {items}=await vault.read('history',{items:[]});
      for (const {file} of items) {
        const chat=await vault.read('chat-'+file,null),setup=chat?.ext?.autodebug;
        if (chat?.workspaceId===this.workspace.id && setup?.taskId===this.id) {
          const record=chat.debugRecord,texts=record?.plan?.config?.criteria ?? setup.criteria ?? [];
          const criteria=record?.criteria?.length?record.criteria:texts.map((text,i)=>{
            const last=record?.rounds?.findLast(r=>typeof r?.criteria?.[i]==='boolean');
            return {text,status:last?.criteria[i]?'pass':'untested'};
          });
          return {goal:setup.goal,at:setup.startedAt || chat.updatedAt,criteria};
        }
      }
    });
  }
  async initHistory(index,record) {
    const {vault}=this.deps,key=historyKey(this.id);
    const saved=await vault.read(key,null),info=saved || {goal:excerpt(this.options.goal,768),at:Date.now()};
    let id;
    if (this.options.continueFrom!==undefined) {
      try {
        id=taskId(this.options.continueFrom);
        if (id.toLowerCase()===this.id.toLowerCase()) throw Error('不能接续任务自身。');
        if (!Object.hasOwn(index,id) || index[id]!==this.workspace.id) throw Error('所选任务未登记在当前工作区。');
        if (saved?.previous && saved.previous.id!==id) throw Error('本任务已从其他任务接续。');
      } catch (error) {this.state('已忽略接续请求：'+error.message,'continuationIgnored');id=undefined;}
    }
    if (!id || saved?.previous) {
      this.previous=id?saved.previous:undefined;
      if (!saved) await vault.write(key,info);
      return;
    }
    const old=new DebugTask(this.deps,{workspace:this.workspace,ext:{autodebug:{taskId:id}}});
    const details=await vault.read(historyKey(id),null) ?? await old.legacyHistory();
    const rounds=await old.loadRounds(5),criteria=old.savedPlan(record)?.criteria ?? details?.criteria ?? [];
    const notes=await old.notes(),previous={id,summary:previousSummary(details?.goal,rounds,criteria)};
    await this.withNotes(async()=>{
      if (notes.trim()) {
        const at=rounds.at(-1)?.at || details?.at || (await fs.stat(await old.file(old.notePath))).mtimeMs;
        const copy='接续自上次任务（'+new Date(at).toLocaleDateString('zh-CN')+'）\n\n'+notes;
        const present=await this.notes(),empty=!present.trim();
        if (empty) {await atomicWrite(await this.file(this.notePath),copy);this.event('notes',{text:copy});}
        if (empty || present===copy) previous.noteDigest=digest(copy);
      }
      // 每条后续消息都会重新初始化。记下这次接续，用户日后清空笔记也不会再从旧任务抄回来。
      await vault.write(key,{...info,previous});
    });
    this.previous=previous;
  }
  setObservation(value,explicit=false) {
    this.observe=cleanObserve(value);
    this.context.hwObserve=value ?? 'serial';
    this.listen=cleanListen(value?.listen ?? this.config?.listen ?? [],this.config?.serial?.port);
    const legacy=legacyPhoto(value);
    this.autoCapture=legacy==='auto' || !legacy && explicit && this.options.fixedDevice===true;
    this.options.observe=chatObserve(value);
  }
  proofMethods() {
    return legacyPhoto(this.context.hwObserve) && this.config?.serial?['serial']:this.observe.methods;
  }
  evidenceRound() {
    return this.verifying && this.current?.flash.ok && !this.closing?this.current:null;
  }
  savedPlan(record) {
    return record?.plans && Object.hasOwn(record.plans,this.id)?record.plans[this.id]:null;
  }
  async loadCriteria() {
    return this.savedPlan((await this.deps.vault.read('hw-projects',{}))[this.workspace.id])?.criteria || [];
  }
  useProject(config,record) {
    this.config=config;this.context.hwConfig=config;
    this.limits=record?.limits || {};
    this.context.hwBuildConfirmed=!!config && record?.key===fingerprint(config);
    this.initialKey=this.context.hwBuildConfirmed?record.key:undefined;
  }
  async updateCriterion({id,status,evidence}) {
    if (!['pass','fail','untested'].includes(status)) throw new Error('成功标准状态无效。');
    const proof=checkedText(evidence,'验证证据',status==='untested');
    const round=this.current?.n;
    this.criteria=await this.deps.vault.update('hw-projects',{},entries=>{
      const plan=this.savedPlan(entries[this.workspace.id]),item=plan?.criteria.find(c=>c.id===id);
      if (!item) throw new Error('请先确认包含这个编号的成功标准。');
      Object.assign(item,{status,evidence:proof,round});
      return plan.criteria;
    });
    this.event('criteria',{criteria:this.criteria});return this.criteria;
  }
  withPorts(work) {
    const next=this.portQueue.then(work);
    this.portQueue=next.catch(()=>{});
    return next;
  }
  async confirmed() {
    const current=await readProject(this.deps.workspaces,this.root);
    const saved=(await this.deps.vault.read('hw-projects',{}))[this.workspace.id];
    if (!current || saved?.key!==fingerprint(current) || this.initialKey && this.initialKey!==saved.key) throw new Error('请在电脑的项目配置面板确认编译、烧录和观察设置；配置变化后请重新开始任务。');
    if (this.fullReceipt && (!saved.verified || saved.probeUid!==this.fullReceipt.probeUid || saved.probeKind!==this.fullReceipt.probeKind || saved.port!==this.verifiedPort ||
        !this.proofMethods().every(m=>(saved.verifiedMethods || ['serial']).includes(m)))) throw new Error('全自动验证记录或设备已变化，请重新开始任务。');
    this.useProject(current,saved);
    return saved;
  }
  async notes() {return optional(await this.file(this.notePath),'');}
  async prompt(force=false) {
    const text=await this.notes();
    const first=this.lastShown===undefined, changed=text!==this.lastShown, messages=[];
    this.lastShown=text;
    if (first && this.previous) messages.push(this.previous.summary);
    if ((first || force) && this.criteria.length) messages.push('已确认的成功标准及证据 '+JSON.stringify(this.criteria));
    if ((first || force) && this.observe) messages.push('本任务观察方案 '+JSON.stringify(this.observe));
    if ((first || force) && Object.keys(this.limits || {}).length) messages.push('项目确认的在线参数范围 '+JSON.stringify(this.limits));
    if (text && (changed || force)) {
      const inherited=this.previous?.noteDigest && digest(text)===this.previous.noteDigest;
      const shown=inherited?excerpt(text,2048):text;
      messages.push((shown===text?'当前调试笔记（含人的最新判断，按此安排下一步）':'上次调试笔记节选，完整笔记见 '+this.notePath)+'\n'+shown);
    }
    return messages.join('\n');
  }
  async saveNotes(text,verdict,model=false) {
    if (typeof text!=='string' || Buffer.byteLength(text)>128*1024) throw new Error('调试笔记需要是 128 KB 以内的 Markdown。');
    return this.withNotes(async()=>{
      const previous=await this.notes();
      if (model && this.lastShown!==undefined && previous!==this.lastShown) throw new Error('笔记已被人修改，请先阅读最新笔记并合并判断。');
      await atomicWrite(await this.file(this.notePath),text);
      if (model) this.lastShown=text;
      if (this.current && model) {this.current.verdict=String(verdict || text); await this.persist(); this.event('round',{round:this.current});}
      this.event('notes',{text});
      return previous!==text;
    });
  }
  withNotes(work) {
    const next=(this.noteQueue || Promise.resolve()).then(work);
    this.noteQueue=next.catch(()=>{});
    return next;
  }
  received(line,port) {
    const formatted=new Date(line.at).toISOString()+(port?' ['+port+'] ':' ')+line.text;
    if (this.current) {
      // 时间线是串口尾巴，实验完整原始数据由独立采集器流式写盘。
      this.current.serial=(this.current.serial+formatted+'\n').slice(-64000);
      this.dirty=true;
    }
    this.serialTail.push({at:line.at,text:line.text,...(port?{port}:{})});
    if (this.serialTail.length>80) this.serialTail.shift();
    if (!this.publishTimer) this.publishTimer=setTimeout(()=>{
      this.publishTimer=null;
      this.event('serial',{lines:this.serialTail.splice(0)});
      if (this.dirty) void this.persist().catch(error=>this.state(error.message));
    },250);
  }
  async loadRounds(latest) {
    const directory=path.join(this.dir,'rounds');
    let entries;
    try {entries=await fs.readdir(await this.file(directory));}
    catch (error) {if (error.code==='ENOENT') return [];throw error;}
    const names=entries.filter(name=>/^\d+\.json$/.test(name)).sort((a,b)=>parseInt(a)-parseInt(b));
    const rounds=[];
    for (const name of latest?names.slice(-latest):names) {
      rounds.push(JSON.parse(await fs.readFile(await this.file(path.join(directory,name)),'utf8')));
    }
    return rounds;
  }
  persist(round=this.current) {
    if (round===this.current) this.dirty=false;
    if (!round) return this.saving;
    // 长任务只重写当前轮。磁盘较慢时合并同一轮的串口更新，旧轮的最后一次写入仍先落盘。
    const pending=this.writes.get(round.n);
    if (pending) {pending.revision++;return pending.promise;}
    const batch={revision:0};
    const work=async()=>{
      try {
        const file=await this.file(path.join(this.dir,'rounds',round.n+'.json'));
        let written;
        do {written=batch.revision;await atomicWrite(file,JSON.stringify(round));} while (written!==batch.revision);
      } finally {this.writes.delete(round.n);}
    };
    batch.promise=this.saving.then(work);
    this.writes.set(round.n,batch);
    this.saving=batch.promise.catch(()=>{});
    return batch.promise;
  }
  recordChanges(tracker) {
    if (!tracker) return;
    const previous=this.baseline || tracker.before;
    for (const file of new Set([...previous.keys(),...tracker.current.keys()])) {
      if (!/^\.startide(?:[\\/]|$)/.test(file) && previous.get(file)!==tracker.current.get(file)) this.changes.add(file);
    }
    this.tracker=tracker;
  }
  async recordMedia(result,round=this.current) {
    const value=payload(result);
    const refs=[value.photos,value.files].filter(Array.isArray).flat();
    const photos=[];
    for (const ref of new Set(refs.map(f=>typeof f==='string'?f:f?.path || f?.uri).filter(Boolean))) {
      // 已接收的回执可在磁盘恢复后重读；保存报告副本失败时仍保留本轮观察。
      try {photos.push(await keepRoundPhoto(this,ref));} catch {photos.push(ref);}
    }
    if (!photos.length) for (const part of result?.content || []) {
      const ext={'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp'}[part.mimeType];
      if (ext && part.type==='image' && typeof part.data==='string' && part.data.length<=12*1024*1024) {
        const {file,relative}=await this.asset(ext);
        await fs.writeFile(file,Buffer.from(part.data,'base64'),{flag:'wx',mode:0o600}); photos.push(relative);
      }
    }
    if (round) {
      round.photos=[...new Set([...round.photos,...photos])];
      if (value.answer || value.note) round.observation=String(value.answer || value.note);
      if (value.status==='done' && value.inputs) round.inputs={...round.inputs,...value.inputs};
      if (round===this.current) this.dirty=true;
      else await this.persist(round);
    } else if (!this.current) for (const photo of photos) this.nextPhotos.add(photo);
    return photos;
  }
  async sampleMedia(result,paths) {
    const media=[];
    for (const part of result?.content || []) {
      if (part.type==='image' && /^image\/(png|jpeg|webp)$/.test(part.mimeType) && typeof part.data==='string' && part.data.length<=22*1024*1024) media.push({mime:part.mimeType,data:part.data});
    }
    // 配对手机交回的工作区媒体才可复制到本次数据集。手机 URI 和工作区外的私有缓存交给手机组件提供字节。
    if (!media.length) for (const ref of paths) {
      if (typeof ref!=='string' || /^\w+:\/\//.test(ref) || !/\.(?:png|jpe?g|webp|mp4|webm|mov)$/i.test(ref)) continue;
      let file;
      try {file=await this.file(ref);} catch {continue;}
      const stat=await fs.stat(file).catch(()=>null);
      if (!stat?.isFile() || stat.size>16*1024*1024) continue;
      media.push({name:path.basename(file),data:(await fs.readFile(file)).toString('base64')});
    }
    return media;
  }
  newRound(build,flash) {
    this.current={n:(this.rounds.at(-1)?.n || 0)+1,at:Date.now(),changes:[...this.changes],build,flash,serial:'',photos:[...this.nextPhotos],verdict:''};
    this.rounds.push(this.current);
    this.changes.clear();this.nextPhotos.clear();
    if (this.tracker) this.baseline=new Map(this.tracker.current);
  }
  async receipt(step,flashed=false) {
    if (!this.initialKey) return;
    await this.deps.vault.update('hw-projects',{},entries=>{
      const record=entries[this.workspace.id];
      if (record?.key!==this.initialKey) return;
      if (flashed) record.flashed=true;
      if (step?.awaitingObservation) {
        const build=record.activity;
        if (build?.taskId===this.id && build.n===this.current.n && build.build?.ok && build.configFiles) step.configFiles=build.configFiles;
        else {step=null;this.verifying=false;}
      }
      if (step) record.activity={taskId:this.id,n:this.current.n,...step};
      else delete record.activity;
    });
  }
  async built(output,configFiles) {
    if (this.dirty) await this.persist();
    this.build=output;this.verifying=false;
    this.newRound(output,{ok:false,pending:true,summary:'本轮尚未烧录'});
    await this.persist();await this.receipt({build:output,configFiles});this.event('round',{round:this.current});
  }
  async flashed(output,matched) {
    if (this.dirty) await this.persist();
    this.serial.markFlash();
    for (const channel of this.listeners.values()) channel.markFlash();
    if (this.current?.flash?.pending && this.build) {
      this.current.build=this.build;this.current.flash=output;
      this.current.changes=[...new Set([...this.current.changes,...this.changes])];
      this.changes.clear();
      if (this.tracker) this.baseline=new Map(this.tracker.current);
    } else this.newRound({ok:false,summary:'本轮未编译'},output);
    this.build=null;
    await this.persist();await this.receipt(this.verifying?{awaitingObservation:true,methods:this.proofMethods(),observed:[]}:null,matched && output.ok);this.event('round',{round:this.current});
  }
  async verify(method,round,device) {
    if (!round || this.evidenceRound()!==round || !this.observe.methods.includes(method)) return;
    const key=this.initialKey,n=round.n;
    // 同时记下这时的构建和烧录配置文件指纹：全自动只认这一份，之后谁改了都要人再看
    const configFiles=await configDigest(this.root);
    const verified=await this.deps.vault.update('hw-projects',{},entries=>{
      const record=entries[this.workspace.id];
      const activity=record?.activity;
      if (record?.key!==key || activity?.taskId!==this.id || activity.n!==n || !(activity.awaitingObservation || activity.awaitingSerial)) return false;
      // 人可能隔很久才回传观察结果，只能验证当初编译的那份构建和烧录配置。
      if (!activity.configFiles || changedConfig(activity.configFiles,configFiles).length) {
        delete record.activity;this.verifying=false;
        this.state('编译时的配置与当前不一致，请重新半自动编译、烧录并观察。');return false;
      }
      const methods=activity.methods || ['serial'];
      if (!methods.includes(method) || method==='probe' && (!record.probeUid || !record.probeKind || !matchesProbe(device,record))) return false;
      const observed=new Set(activity.observed);
      observed.add(method);activity.observed=[...observed];
      if (method==='serial') activity.port=this.serial.settings?.port;
      if (!methods.every(m=>observed.has(m))) return false;
      Object.assign(record,{verified:true,verifiedMethods:methods,port:activity.port,configFiles});
      delete record.activity;return true;
    });
    if (verified && this.current===round) {this.verifying=false;this.state('已按所选观察方式验证本轮编译和烧录。');}
  }
  async asset(suffix) {
    const relative=path.join(this.dir,crypto.randomUUID()+suffix);
    const file=await this.file(relative);
    await fs.mkdir(path.dirname(file),{recursive:true});
    return {relative,file};
  }
  async close() {
    this.closing=true;
    this.proposal?.cancel();
    // 写盘的结果由应答方接收；即使写盘失败，串口、笔记和轮次也要完成收尾。
    await this.proposalSaving?.catch(()=>{});
    await this.phoneProof;
    await this.portQueue;
    await Promise.all([this.serial,...this.listeners.values()].map(async channel=>{await channel.recovery;await channel.close();}));
    clearTimeout(this.publishTimer);
    if (this.serialTail.length) this.event('serial',{lines:this.serialTail.splice(0)});
    if (this.dirty) await this.persist();
    await this.saving;
    await this.noteQueue;
    if (this.current) this.event('round',{round:this.current});
  }
}
module.exports={DebugTask,taskId,payload};
