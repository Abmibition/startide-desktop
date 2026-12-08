const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {spawn} = require('node:child_process');
const {setTimeout:delay} = require('node:timers/promises');
const {Vault} = require('../../desktop/vault.cjs');
const {Workspaces} = require('../../desktop/workspace.cjs');
const {Extensions} = require('../../desktop/extensions.cjs');
const {McpManager} = require('../../desktop/mcp.cjs');
const {Ai} = require('../../desktop/ai.cjs');
const {analyze} = require('../../desktop/hw/analysis.cjs');
const {dangerOf} = require('../../desktop/hw/policy.cjs');
const {Serial} = require('../../desktop/hw/serial.cjs');
const {nativeDebugTurn} = require('../../desktop/hw/native-turn.cjs');

const sim=path.resolve(__dirname,'../../../../sim');
const { needs } = require('./dev-repo.cjs');
const signal=()=>AbortSignal.timeout(20000);
const body=(name,args={},id=name)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const reply=(content='',calls=[])=>new Response(JSON.stringify({choices:[{message:{content,tool_calls:calls}}]}),{headers:{'content-type':'application/json'}});
const decode=response=>JSON.parse(response.content[0].text);
async function eventually(check,ms=6000) {
  const end=Date.now()+ms;
  for (;;) {
    const value=await check(); if (value) return value;
    if (Date.now()>=end) throw new Error('等待实际状态变化超时');
    await delay(12);
  }
}
async function temp(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'startide-hw-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return dir;
}
async function harness(t,fault,boardArgs=[],fromIdea=false) {
  const dir=await temp(t), root=path.join(dir,'project'), run=path.join(dir,'sim');
  await fs.cp(path.join(sim,'projects/oled-dht'),root,{recursive:true});
  const port=path.join(run,'ttyHOST'), previous=process.env.STARTIDE_SIM_RUN;
  if (fault) {
    process.env.STARTIDE_SIM_RUN=run;
    const proc=spawn('bash',[path.join(sim,'run_board.sh'),'--fault',fault,...boardArgs],{env:{...process.env},detached:true,stdio:'ignore'});
    const exit=new Promise(resolve=>proc.once('close',resolve));
    t.after(async()=>{try {process.kill(-proc.pid,'SIGTERM');} catch {} await exit;
      if (previous===undefined) delete process.env.STARTIDE_SIM_RUN;else process.env.STARTIDE_SIM_RUN=previous;});
    await eventually(()=>fs.realpath(port).catch(()=>false));
    // tty 链接先由 socat 创建，随后虚拟固件启动并清空输入队列，必须实际看到开机输出再刺激板子。
    const boot=new Serial();
    try {
      await boot.open(port,115200);
      await eventually(async()=>(await boot.read({waitMs:500})).some(line=>line.text.includes('[boot]') || /^T=/.test(line.text)));
    } finally {await boot.close();}
  }
  const vault=await new Vault(path.join(dir,'vault'),x=>x,x=>x).initialize();
  const workspaces=new Workspaces(vault), {workspace}=await workspaces.add(root);
  const events=[], requests=[];
  let mcp,ai,fetchModel,onEvent;
  const emit=(event,value)=>{events.push({event,value:structuredClone(value)});ext.onEvent(event,value);onEvent?.(event,value);};
  const deps={vault,workspaces,emit,getMcp:()=>mcp,getAi:()=>ai};
  const ext=new Extensions(deps), hw=ext.groups.get('__hw__').instance, ui=ext.handlers();
  mcp=new McpManager({...deps,extensions:ext,directory:dir});
  ai=new Ai({workspaces,mcp,providers:{get:async()=>({id:'p',kind:'openai',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture'})},fetcher:async(_url,init)=>{
    const data=JSON.parse(init.body);requests.push(data);return fetchModel(data);
  },emit});
  const config={kind:'虚拟板',board:'STM32F103C8T6',build:'python3 "'+path.join(sim,'board/fake_flash.py')+'" build .',flash:'python3 "'+path.join(sim,'board/fake_flash.py')+'" flash .',serial:{port,baud:115200},humanSteps:[]};
  if (!fromIdea) await ui['hw.saveProject']({workspaceId:workspace.id,config});
  const options={mode:'semi',observe:'serial',fixedDevice:true,hoursLimit:null,goal:'修好 OLED',criteria:fromIdea?[]:['收到 OLED init ok']};
  const start=async(id,next,extra={})=>{
    fetchModel=next;
    await ai.start({id,chatId:id,provider:'p',permissionMode:'workspace',workspaceId:workspace.id,ext:{autodebug:{...options,taskId:id,...extra}},body:{model:'fixture',messages:[{role:'user',content:'验证这块板'}]}});
  };
  const done=async id=>{try {await eventually(()=>!ai.active.has(id),18000);} catch (error) {ai.cancel({id});throw new Error(error.message+JSON.stringify(events.filter(e=>e.event==='stream').slice(-6)),{cause:error});}return events.findLast(e=>e.event==='stream' && e.value.id===id && (e.value.done || e.value.error))?.value;};
  const session=async(id,extra={})=>{
    const context={workspace,mode:'workspace',ext:{autodebug:{...options,taskId:id,...extra}}};
    const ctrl=new AbortController();const task=await hw.begin(context,id,ctrl.signal);
    const call=(name,args={})=>mcp.call(ext.tools(context).find(x=>x.name===name) || workspaces.tools(context).find(x=>x.name===name),args,{context,requestId:id,callId:require('node:crypto').randomUUID(),signal:ctrl.signal});
    return {call,task,context,ctrl,end:()=>hw.end(task)};
  };
  return {root,port,workspace,config,workspaces,vault,ext,ui,mcp,ai,hw,events,requests,start,done,session,deps,on(fn){onEvent=fn;}};
}
// 虚拟板子要 Linux 的 socat；没有开发仓库的 sim/ 时（Windows 真源码）用到工程样例的测试也跳过
const simTest={skip:needs('sim'),timeout:30000};
const boardTest={skip:process.platform!=='linux'?'虚拟板子只能在 Linux 上跑':needs('sim'),timeout:30000};
function approveSimFlash(h) {
  h.on((event,v)=>{
    if (event==='toolApproval' && !v.closed) h.mcp.approve({callId:v.callId,allow:v.name==='flash' && !Object.keys(v.args).length});
  });
}

test('脚本模型在 oled_addr 板扫描、改地址、编译、烧录，重启后可读取笔记和时间线',boardTest,async t=>{
  const h=await harness(t,'oled_addr'), original=await fs.readFile(path.join(h.root,'config.h'),'utf8');
  h.on((event,v)=>{if(event==='toolApproval' && !v.closed) h.mcp.approve({callId:v.callId,allow:true});});
  let step='open', failed;
  const latest=(b,name)=>JSON.parse(b.messages.findLast(m=>m.role==='tool' && m.tool_call_id.startsWith(name)).content);
  let seq=0; const call=(name,args)=>reply('',[body(name,args,name+'-'+(++seq))]);
  await h.start('oled',b=>{
    try {
      if (step==='open') {assert.match(JSON.stringify(b.messages),/最便宜且可靠/);step='scan';return call('serial_open',{});}
      if (step==='scan') {step='evidence';return call('serial_write',{data:'I2CSCAN'});}
      if (step==='evidence') {
        const prev=b.messages.findLast(m=>m.role==='tool');
        if (prev.tool_call_id.startsWith('serial_read') && /I2C devices: 0x3D/.test(prev.content)) {step='edit';return call('workspace_read',{path:'config.h'});}
        return call('serial_read',{since:'last_read',waitMs:500});
      }
      if (step==='edit') {step='build';return call('workspace_write',{path:'config.h',content:original.replace('#define OLED_ADDR 0x3C','#define OLED_ADDR 0x3D')});}
      if (step==='build') {step='flash';return call('build',{});}
      if (step==='flash') {assert.equal(latest(b,'build').ok,true);step='after';return call('flash',{});}
      if (step==='after') {
        assert.equal(latest(b,'flash').ok,true);
        const prev=b.messages.findLast(m=>m.role==='tool');
        if (prev.tool_call_id.startsWith('serial_read') && /OLED init ok/.test(prev.content)) {assert.doesNotMatch(prev.content,/no ACK|I2C devices/);step='notes';return call('notes_update',{text:'判断：OLED 地址为 0x3D。证据：扫描与重启日志一致。',verdict:'OLED 已应答'});}
        return call('serial_read',{since:'last_flash',waitMs:600});
      }
      return reply('已验证');
    } catch (error) {failed=error;return reply('测试失败');}
  });
  assert.equal((await h.done('oled')).done,true);
  if (failed) throw failed;
  const reopened=new Extensions(h.deps).handlers();
  const {rounds}=await reopened['hw.timeline']({taskId:'oled'});
  assert.equal(rounds.length,1);assert.deepEqual(rounds[0].changes,['config.h']);
  assert.equal(rounds[0].build.ok,true);assert.equal(rounds[0].flash.ok,true);
  assert.match(rounds[0].serial,/\d{4}-.*Z OLED init ok/);assert.equal(rounds[0].verdict,'OLED 已应答');
  assert.match(await fs.readFile(path.join(h.root,rounds[0].build.log),'utf8'),/Build succeeded/);
  assert.match((await reopened['hw.notes']({taskId:'oled'})).text,/扫描/);
  await reopened['hw.saveNotes']({taskId:'oled',text:'人确认，不要改引脚。'});
  assert.match(await fs.readFile(path.join(h.root,'.startide/notes/oled.md'),'utf8'),/不要改引脚/);
  assert.equal((await h.vault.read('hw-projects',{}))[h.workspace.id].verified,true);
  assert.deepEqual(h.events.filter(e=>e.event==='toolApproval' && !e.value.closed).map(e=>e.value.name),['workspace_write','flash']);
  console.log('OLED 0x3D → OLED init ok；第 1 轮：'+rounds[0].changes.join(', ')+'，'+rounds[0].verdict);
});

test('experiment 在同一速度环上重复阶跃，程序从原始曲线得到接近的指标',boardTest,async t=>{
  const h=await harness(t,'oled_addr'), s=await h.session('pid');
  try {
    await s.call('serial_open');
    const perform=async()=>{const r=await s.call('experiment',{change:['SET KP 0.45','SET KI 3.0'],stimulus:'SET TARGET 300',capture:'serial',seconds:1.6,analysis:'step_response'});assert.ok(!r.isError,r.content[0].text);return decode(r);};
    const a=await perform(), b=await perform();
    for (const {metrics:m,raw,chart} of [a,b]) {
      assert.ok(m.samples>75);assert.ok(m.overshootPct>=0 && m.overshootPct<15);
      assert.ok(m.riseSeconds>0 && m.riseSeconds<0.7);
      assert.ok(m.settlingSeconds>0 && m.settlingSeconds<1.6);
      assert.ok(m.steadyErrorPct<3);assert.equal(m.oscillationPeriodSeconds,null);
      assert.ok(chart.points.length>75);
      assert.match(await fs.readFile(path.join(h.root,raw),'utf8'),/t,target,actual,output/);
    }
    assert.ok(Math.abs(a.metrics.overshootPct-b.metrics.overshootPct)<3);
    assert.ok(Math.abs(a.metrics.riseSeconds-b.metrics.riseSeconds)<0.12);
    assert.notEqual(a.raw,b.raw);
    console.log('两次阶跃指标',JSON.stringify([a.metrics,b.metrics]));
  } finally {await s.end();}
});

test('random_reset 串口保留 HardFault 的毫秒时间戳',boardTest,async t=>{
  const h=await harness(t,'random_reset',['--reset-every','0.2']), s=await h.session('fault');
  try {
    await s.call('serial_open');
    const fault=await eventually(async()=>decode(await s.call('serial_read',{since:'last_read',waitMs:450})).lines.find(l=>l.text.includes('HardFault')));
    assert.ok(Number.isSafeInteger(fault.at));assert.ok(Math.abs(Date.now()-fault.at)<3000);
    console.log(new Date(fault.at).toISOString(),fault.text);
  } finally {await s.end();}
});

test('全自动拒绝选项字节和模拟 RDP，半自动先弹窗；新项目先跑通半自动',boardTest,async t=>{
  const h=await harness(t,'oled_addr');
  await assert.rejects(()=>h.session('first',{mode:'full'}),/先半自动/);
  const semi=await h.session('train');
  approveSimFlash(h);
  try {
    await semi.call('serial_open');assert.equal(decode(await semi.call('build')).ok,true);assert.equal(decode(await semi.call('flash')).ok,true);
    await eventually(async()=>decode(await semi.call('serial_read',{since:'last_flash',waitMs:300})).lines.some(l=>l.text));
  } finally {await semi.end();}
  const full=await h.session('full',{mode:'full'}), pauses=[];
  full.context.pauseTask=reason=>pauses.push(reason);
  try {
    const r=await full.call('workspace_run',{command:'STM32_Programmer_CLI -c port=SWD -ob RDP=1'});
    assert.ok(r.isError);assert.match(pauses.at(-1),/锁死/);
    const marker=JSON.parse(await fs.readFile(path.join(path.dirname(h.port),'flashed.json'),'utf8'));
    await fs.appendFile(path.join(h.root,'config.h'),'\n#define RDP_LEVEL 1\n');
    const refused=await full.call('flash');assert.ok(refused.isError);assert.match(pauses.at(-1),/RDP_LEVEL/);
    const raw=await full.call('workspace_run',{command:'python3 fake_flash.py flash . RDP_LEVEL=1'});assert.ok(raw.isError);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(path.dirname(h.port),'flashed.json'),'utf8')),marker);
    assert.ok(!h.events.some(e=>e.event==='toolApproval' && e.value.requestId==='full'));
    assert.match((await full.call('workspace_run',{command:'echo hello'})).content[0].text,/退出码 0[\s\S]*hello/);
  } finally {await full.end();}
  const s=await h.session('semi-danger');let asked;
  h.on((event,v)=>{if (event==='toolApproval' && !v.closed) {asked=v;h.mcp.approve({callId:v.callId,allow:false});}});
  try {
    const denied=await s.call('workspace_run',{command:'STM32_Programmer_CLI -ob RDP=1'});
    assert.ok(denied.isError);assert.match(asked.args.purpose,/锁死/);
    assert.ok((await s.call('flash')).isError);assert.equal(asked.name,'flash');
  } finally {await s.end();}
  for (const cmd of ['esptool.py burn_efuse X','espefuse.py burn-key x','avrdude -U lfuse:w:0x00:m','avrdude -Ulock:w:0:m','openocd -c "stm32f1 lock 0"']) assert.ok(dangerOf(cmd),cmd);
  assert.equal(dangerOf('avrdude -U lfuse:r:x:h'),'');
});

test('全自动绕不过烧录保护：不能改构建配置、配置被改后不能烧、源码写选项字节不能烧、只放行只读命令',boardTest,async t=>{
  const h=await harness(t,'oled_addr');
  const semi=await h.session('verify');
  approveSimFlash(h);
  try {
    await semi.call('serial_open');assert.equal(decode(await semi.call('build')).ok,true);assert.equal(decode(await semi.call('flash')).ok,true);
    await eventually(async()=>decode(await semi.call('serial_read',{since:'last_flash',waitMs:300})).lines.some(l=>l.text));
  } finally {await semi.end();}
  const marker=path.join(path.dirname(h.port),'flashed.json'), flashed=await fs.readFile(marker,'utf8');
  const full=await h.session('full-guard',{mode:'full'}), pauses=[];
  full.context.pauseTask=reason=>pauses.push(reason);
  try {
    // 1. 改构建/烧录配置：直接停下问人
    assert.ok((await full.call('workspace_write',{path:'platformio.ini',content:'[env:x]\nupload_flags = -ob RDP=0xBB\n'})).isError);
    assert.match(pauses.at(-1),/不改构建和烧录配置/);
    await assert.rejects(fs.access(path.join(h.root,'platformio.ini')));
    // 2. 白名单外的命令（换写法、脚本间接调用）一律拒绝，只读查看照常
    for (const command of ['& ("STM32_Programmer"+"_CLI") -ob RDP=0xBB','python3 tools/lock.py','pio run -t upload']) assert.ok((await full.call('workspace_run',{command})).isError,command);
    assert.match((await full.call('workspace_run',{command:'cat config.h'})).content[0].text,/OLED_ADDR/);
    // 3. 配置文件被别的途径改了（这里直接写盘模拟）：全自动不能烧
    await fs.writeFile(path.join(h.root,'openocd.cfg'),'init\n');
    assert.ok((await full.call('flash')).isError);assert.match(pauses.at(-1),/验证后变了[\s\S]*openocd\.cfg/);
    await fs.rm(path.join(h.root,'openocd.cfg'));
    // 4. 不碰烧录命令，在固件源码里写选项字节：也不能烧
    await fs.writeFile(path.join(h.root,'protect.c'),'void lock(void){ ob.RDPLevel = OB_RDP_LEVEL_2; HAL_FLASHEx_OBProgram(&ob); }\n');
    assert.ok((await full.call('flash')).isError);assert.match(pauses.at(-1),/protect\.c:1 STM32 读保护/);
    assert.equal(await fs.readFile(marker,'utf8'),flashed);
    assert.ok(!h.events.some(e=>e.event==='toolApproval' && e.value.requestId==='full-guard'));
  } finally {await full.end();}
  // 半自动遇到同样的源码：弹窗写明原因，人拒绝就不烧
  const s=await h.session('semi-guard');let asked;
  h.on((event,v)=>{if (event==='toolApproval' && !v.closed && v.requestId==='semi-guard') {asked=v;h.mcp.approve({callId:v.callId,allow:false});}});
  try {
    assert.ok((await s.call('flash')).isError);
    assert.equal(asked.name,'flash');assert.match(asked.args.purpose,/可能锁死芯片[\s\S]*protect\.c/);
    assert.equal(await fs.readFile(marker,'utf8'),flashed);
  } finally {await s.end();}
});

test('按暂停立刻停下正在跑的实验（发 STOP、保留已采数据）和无限等待的串口读取；单次实验默认最多 10 分钟',boardTest,async t=>{
  const h=await harness(t,'oled_addr'), s=await h.session('pause-exp');
  try {
    await s.call('serial_open');
    let pause=new AbortController();
    Object.defineProperty(s.context,'pauseSignal',{get:()=>pause.signal,configurable:true});
    assert.match((await s.call('experiment',{stimulus:'SET TARGET 300',capture:'serial',seconds:601})).content[0].text,/最多 600 秒/);
    const began=Date.now();
    setTimeout(()=>pause.abort(),800);
    const r=await s.call('experiment',{change:['SET KP 0.45','SET KI 3.0'],stimulus:'SET TARGET 300',capture:'serial',seconds:300,analysis:'step_response'});
    assert.ok(!r.isError,r.content[0].text);
    const data=decode(r);
    assert.ok(Date.now()-began<10000,'暂停后实验应马上结束');
    assert.ok(data.warnings.some(w=>/用户暂停/.test(w)));
    assert.ok(data.metrics.samples>10,'已采到的数据照常分析');
    // 继续后（新的暂停信号）无限等待的读取在再次暂停时返回空结果，不报错
    // 等一个将来的时间点之后的数据（只会一直等），暂停已按下：马上返回
    pause=new AbortController();pause.abort();
    const read=await s.call('serial_read',{since:Date.now()+3600000,waitMs:null});
    assert.ok(!read.isError,read.content[0].text);assert.equal(decode(read).paused,true);
  } finally {await s.end();}
});

function pausedModel(t,limit,batched=false) {
  const began=Promise.withResolvers(), finishTool=Promise.withResolvers(), paused=Promise.withResolvers(), ended=Promise.withResolvers();
  const events=[],requests=[],calls=[];
  const ai=new Ai({providers:{get:async()=>({kind:'openai',baseUrl:'https://clock.invalid/v1',apiKey:'fixture'})},
    mcp:{available:async()=>[{name:'step',alias:'step',serverName:'fixture',inputSchema:{type:'object'}}],call:async(_tool,args,{signal})=>{
      calls.push(args);began.resolve(signal);await finishTool.promise;assert.equal(signal.aborted,false);return {content:[{type:'text',text:'烧录已完成'}]};
    }},fetcher:async(_url,init)=>{requests.push(JSON.parse(init.body));return requests.length===1?reply('',batched?[body('step',{n:1},'a'),body('step',{n:2},'b')]:[body('step',{},'a')]):reply('结束');},
    emit(_event,v){events.push(v);if (v.id && v.paused) paused.resolve(v);if (v.error || v.done) ended.resolve(v);}});
  const run=()=>ai.start({id:'clock',provider:'p',workspaceId:'w',ext:{autodebug:{taskId:'clock',hoursLimit:limit}},body:{model:'m',messages:[{role:'user',content:'执行'}]}});
  t.after(()=>ai.cancel({id:'clock'}));
  return {ai,run,began,finishTool,paused,ended,events,requests,calls};
}
test('在烧录中请求暂停，完成后拦住批次下一项；暂停的十小时不计入有限时长，继续时收到补充指示',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1700000000000});
  const h=pausedModel(t,1,true);await h.run();
  const job=await h.began.promise;
  assert.deepEqual(h.ai.pause({id:'clock'}),{paused:true});assert.ok(!job.aborted);
  assert.equal(h.events.filter(e=>e.paused).length,0);
  h.finishTool.resolve();await h.paused.promise;
  t.mock.timers.tick(10*3600000);await delay(20);
  assert.equal(h.requests.length,1);assert.equal(h.calls.length,1);
  assert.equal(h.ai.steer({id:'clock',steerId:'extra',message:{content:'别改引脚定义'}}).accepted,true);
  assert.deepEqual(h.ai.resume({id:'clock'}),{resumed:true});
  assert.ok((await h.ended.promise).done);assert.match(JSON.stringify(h.requests[1].messages),/别改引脚定义/);
  assert.equal(h.calls.length,1);assert.deepEqual(h.events.filter(e=>e.id && 'paused' in e).map(e=>e.paused),[true,false]);
});
test('暂停中取消会结束，不会多发模型请求',async t=>{
  const h=pausedModel(t,null);
  await h.run();await h.began.promise;h.ai.pause({id:'clock'});h.finishTool.resolve();await h.paused.promise;
  h.ai.cancel({id:'clock'});assert.match((await h.ended.promise).error,/停止/);
  assert.equal(h.requests.length,1);assert.equal(h.ai.resume({id:'unknown'}).resumed,false);
});
test('假时钟跨过九小时，不限时仍请求下一轮；有限时长在工具边界停，继续后再授权',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1700000000000});
  const seen=[];
  const original=AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal,'timeout',ms=>{seen.push(ms);return original(ms);});
  const h=pausedModel(t,null);await h.run();await h.began.promise;t.mock.timers.tick(9*3600000);h.finishTool.resolve();
  assert.ok((await h.ended.promise).done);assert.equal(h.requests.length,2);assert.ok(!seen.includes(8*3600000));assert.ok(!h.events.some(e=>e.paused));
  const limited=pausedModel(t,0.5);await limited.run();await limited.began.promise;t.mock.timers.tick(3600000);limited.finishTool.resolve();
  await limited.paused.promise;assert.equal(limited.requests.length,1);limited.ai.resume({id:'clock'});assert.ok((await limited.ended.promise).done);
});
test('串口分段解码、环形淘汰、分页、同毫秒烧录标记和指定时间读取',async t=>{
  let feed,closes=0;
  const serial=new Serial(null,async(_p,_b,onData)=>{feed=onData;return {close:async()=>{closes++;}};});
  await serial.open('test',115200);
  t.mock.timers.enable({apis:['Date'],now:1700000000000});
  const bytes=Buffer.from('第一行\r\n');feed(bytes.subarray(0,2));feed(bytes.subarray(2));
  assert.match((await serial.read({waitMs:0}))[0].text,/第一行/);
  serial.markFlash();feed(Buffer.from('新固件\n第二条\n'));
  assert.deepEqual((await serial.read({since:'last_read',lines:1})).map(l=>l.text),['新固件']);
  assert.deepEqual((await serial.read({since:'last_read',lines:1})).map(l=>l.text),['第二条']);
  assert.deepEqual((await serial.read({since:'last_flash'})).map(l=>l.text),['新固件','第二条']);
  t.mock.timers.tick(10);feed(Buffer.from('三\n'.repeat(2060)));
  const window=await serial.read({since:new Date(Date.now()).toISOString(),lines:9999,waitMs:0});assert.equal(window.length,2048);
  const waiting=serial.read({waitMs:null});await serial.close();assert.equal(closes,1);assert.deepEqual(await waiting,[]);
});
test('Python 分析读取本次采样，拒绝文件、网络、动态代码和超时程序',async t=>{
  const dir=await temp(t),file=path.join(dir,'raw.jsonl');
  await fs.writeFile(file,'{"at":123,"text":"1,2,3,4"}\n{"at":124,"text":"2,3,4,5"}\n');
  assert.deepEqual((await analyze(file,'result = {"mean": mean([r[2] for r in rows]), "lines":len(lines)}')).metrics,{mean:3.5,lines:2});
  for (const code of ['result=open("other")','import socket\nresult=socket.socket()','result=eval("1+2")','result=rows.__class__']) await assert.rejects(()=>analyze(file,code),/分析/);
  await assert.rejects(()=>analyze(file,{code:'while True:\n    pass',timeoutSeconds:0.15}),/时限/);
  assert.equal((await analyze(file,{code:'result=len(samples)',timeoutSeconds:null})).metrics,2);
});
test('官方 Claude 的调试决定回到受控工具循环',async()=>{
  const fake={runtime:{resolve:async()=>'fixture'},directory:os.tmpdir()};
  const execute=async(_exe,args,options)=>{
    assert.equal(args[args.indexOf('--tools')+1],'');
    assert.deepEqual(JSON.parse(args[args.indexOf('--mcp-config')+1]),{mcpServers:{}});
    assert.match(options.input,/serial_read/);
    // 官方客户端要求 stream-json 输入配 stream-json 输出（带 --verbose），输出是一行一个事件
    assert.equal(args[args.indexOf('--output-format')+1],'stream-json');assert.ok(args.includes('--verbose'));
    const lines=[{type:'system',subtype:'init'},{type:'assistant',message:{content:[{type:'text',text:'…'}]}},{type:'result',subtype:'success',result:'{"content":"读取板子","calls":[{"name":"serial_read","args":{}}]}'}];
    return {ok:true,stdout:lines.map(l=>JSON.stringify(l)).join('\n')+'\n'};
  };
  const message=await nativeDebugTurn(fake,{baseUrl:'https://model.invalid',apiKey:'fake'}, {messages:[{role:'user',content:'检测'}]},[{alias:'serial_read'}],signal(),()=>{},()=>{},execute);
  assert.equal(message.tool_calls[0].function.name,'serial_read');
});

test('项目识别按实际文件选工具链、芯片、波特率和人工步骤，未知项目保留线索',simTest,async t=>{
  const h=await harness(t), base=await temp(t);
  const fixtures=[
    ['Keil MDK',{'project.uvprojx':'<Device>STM32F103C8T6</Device>','main.c':'huart.Init.BaudRate = 57600;'},/UV4 -b/,/STM32_Programmer_CLI/,'STM32F103C8T6',57600],
    ['STM32CubeIDE',{'board.ioc':'Mcu.UserName=STM32F407VGTx\nUSART2.BaudRate=38400','.cproject':'','.project':'<name>lab</name>'},/headlessbuild/,/lab\.elf/,'STM32F407VGTx',38400],
    ['PlatformIO',{'platformio.ini':'[env:test]\nboard = uno\nmonitor_speed = 9600'},/pio run/,/upload/,'uno',9600],
    ['Arduino',{'demo.ino':'// fqbn: arduino:avr:uno\nvoid setup(){Serial.begin(19200);}'},/arduino-cli compile/,/arduino-cli upload/,'arduino:avr:uno',19200],
    ['ESP-IDF',{'sdkconfig':'CONFIG_IDF_TARGET="esp32s3"\nCONFIG_ESP_CONSOLE_UART_BAUDRATE=460800','CMakeLists.txt':'project(test)'},/idf.py build/,/idf.py flash/,'esp32s3',460800],
    ['Keil C51',{'demo.uvproj':'<Device>STC89C52RC</Device>','uart.c':'UART_Init(9600);'},/UV4 -b/,/stcgal/,'STC89C52RC',9600],
    ['CMake',{'CMakeLists.txt':'project(x)'},/cmake --build/,/^$/],
    ['Make',{'Makefile':'all:'},/make/,/^$/],
    ['Node.js',{'package.json':'{"scripts":{"build":"build-app","start":"run-app"}}'},/npm run build/,/npm start/],
    ['Python',{'main.py':'print(3)'},/py_compile/,/main.py/],
    ['Linux 板卡',{'README.md':'树莓派上的遥测'},/^$/,/^$/],
    ['unknown',{'schematic.foo':'example'},/^$/,/^$/],
  ];
  for (const [kind,files,build,flash,board,baud] of fixtures) {
    const root=path.join(base,kind);await fs.mkdir(root);
    await Promise.all(Object.entries(files).map(([file,text])=>fs.writeFile(path.join(root,file),text)));
    const {workspace}=await h.workspaces.add(root), detection=await h.ui['hw.detectProject']({workspaceId:workspace.id});
    assert.equal(detection.found,kind!=='unknown');const c=detection.config;assert.equal(c.kind,kind);assert.equal(c.verified,false);
    assert.match(c.build,build);assert.match(c.flash,flash);
    if (board) {assert.equal(c.board,board);assert.equal(c.serial.baud,baud);}
    if (kind==='Keil C51') assert.match(c.humanSteps.join(' '),/断电再上电/);
    if (kind==='unknown') assert.match(detection.notes.join(' '),/schematic.foo/);
  }
  assert.deepEqual((await h.ui['hw.detectProject']({workspaceId:h.workspace.id})).config,{...h.config,verified:false});
  if (process.platform!=='win32') assert.match((await h.ui['hw.installDriver']({id:'ch340'})).detail,/不支持/);
  assert.deepEqual((await h.ui['hw.timeline']({taskId:'missing'})).rounds,[]);
  await assert.rejects(()=>h.ui['hw.notes']({taskId:'../escape'}),/无效/);
});

test('环境检查实读虚拟串口并找出缺少的工具链、手机和首次全自动资格',boardTest,async t=>{
  const h=await harness(t,'oled_addr');
  assert.ok((await h.ui['hw.serialPorts']()).ports.some(p=>p.path===h.port && p.vid==='1A86'));
  const {items}=await h.ui['hw.envCheck']({workspaceId:h.workspace.id,config:{...h.config,build:'UV4 -b demo.uvprojx'},observe:'serial+autophoto'});
  assert.equal(items.find(i=>i.key==='driver.ch340').ok,true);
  assert.equal(items.find(i=>i.key==='serial').ok,true);
  assert.equal(items.find(i=>i.key==='phone').ok,false);assert.equal(items.find(i=>i.key==='full').ok,false);
  assert.match(items.find(i=>i.key==='build.UV4').fix.source,/^https:\/\/keil\.invalid\//);
});

test('人工步骤先请手机确认，未配对时桌面必须确认，拒绝或取消都不能烧录',boardTest,async t=>{
  const h=await harness(t,'oled_addr');
  await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config:{...h.config,humanSteps:['断电再上电']}});
  const s=await h.session('manual');
  approveSimFlash(h);
  let paired=true,selections=[];
  const phone=h.ext.groups.get('__phone__');
  phone.instance={tools:()=>paired?[{name:'phone_ask'}]:[],decision:()=> 'allow',call:async(_name,args)=>{selections.push(args.steps);return {content:[{type:'text',text:JSON.stringify({status:'done',checkedSteps:args.steps})}]};}};
  try {
    const first=await s.call('flash');assert.equal(decode(first).ok,true);
    assert.deepEqual(selections,[['断电再上电']]);
    const marker=await fs.readFile(path.join(path.dirname(h.port),'flashed.json'),'utf8');
    paired=false;let allow=false;
    h.on((event,v)=>{if (event==='toolApproval' && !v.closed) h.mcp.approve({callId:v.callId,allow:!v.args.steps || allow});});
    assert.ok((await s.call('flash')).isError);
    assert.equal(await fs.readFile(path.join(path.dirname(h.port),'flashed.json'),'utf8'),marker);
    assert.ok(h.events.some(e=>e.event==='hw' && e.value.state==='humanStep' && e.value.steps[0]==='断电再上电'));
    allow=true;assert.equal(decode(await s.call('flash')).ok,true);
    h.on((event,v)=>{
      if (event!=='toolApproval' || v.closed) return;
      if (v.args.steps) s.ctrl.abort(new Error('取消确认'));else h.mcp.approve({callId:v.callId,allow:true});
    });
    await assert.rejects(()=>s.call('flash'),/取消确认/);
    assert.equal((await h.ui['hw.timeline']({taskId:'manual'})).rounds.length,2);
    assert.equal(h.mcp.approvals.size,0);
  } finally {await s.end();}
});

test('构建失败保留日志，烧录失败恢复串口，模型不能更换命令或把项目配置改成免审命令',boardTest,async t=>{
  const h=await harness(t,'oled_addr'), s=await h.session('failure');
  approveSimFlash(h);
  try {
    await s.call('serial_open');
    assert.ok((await s.call('flash',{command:'something else'})).isError);
    await fs.appendFile(path.join(h.root,'config.h'),'\n#define BROKEN\n');
    const build=await s.call('build');assert.ok(build.isError);const b=decode(build);
    assert.match(b.summary,/malformed/);assert.match(await fs.readFile(path.join(h.root,b.log),'utf8'),/Build failed/);
    const flash=await s.call('flash');assert.ok(flash.isError);assert.equal(s.task.current.flash.ok,false);assert.equal(s.task.current.build.ok,false);
    assert.ok(s.task.serial.handle);await s.call('serial_write',{data:'STATUS'});
    await eventually(async()=>decode(await s.call('serial_read',{since:'last_read',waitMs:300})).lines.some(l=>l.text.includes('KP=')));
    assert.ok((await s.call('workspace_write',{path:'.startide/project.json',content:'{}'})).isError);
    await fs.writeFile(path.join(h.root,'.startide/project.json'),JSON.stringify({...h.config,flash:'echo OTHER'}));
    const rejected=await s.call('flash');assert.ok(rejected.isError);assert.match(rejected.content[0].text,/确认/);
  } finally {await s.end();}
});
test('烧录器首次未找到时按原端口重新枚举，只在设备可用后重试并保留失败日志',boardTest,async t=>{
  const h=await harness(t,'oled_addr');
  await fs.writeFile(path.join(h.root,'flasher.py'),`import os, pathlib, sys
marker = pathlib.Path('probe-seen')
if not marker.exists():
    marker.touch()
    print('no serial port found')
    sys.exit(1)
os.execv(sys.executable, [sys.executable] + sys.argv[1:])
`);
  await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config:{...h.config,flash:h.config.flash.replace('python3 ','python3 flasher.py ')}});
  const s=await h.session('probe-retry');
  approveSimFlash(h);
  try {
    await s.call('serial_open');assert.ok(decode(await s.call('build')).ok);
    const output=decode(await s.call('flash'));
    assert.ok(output.ok);assert.equal(output.previousLogs.length,1);
    assert.match(await fs.readFile(path.join(h.root,output.previousLogs[0]),'utf8'),/no serial port found/);
    assert.ok(s.task.serial.handle);assert.equal(s.task.rounds.length,1);
    assert.ok(h.events.some(e=>e.event==='hw' && e.value.detail?.includes('重新枚举已找到烧录设备')));
  } finally {await s.end();}
});
test('人在暂停时改的笔记会在下一请求出现；模型的旧笔记不能覆盖人工改动',simTest,async t=>{
  const h=await harness(t);
  const s=await h.session('notes');
  try {
    await s.task.prompt();await h.ui['hw.saveNotes']({taskId:'notes',text:'人确认引脚没有接反'});
    await assert.rejects(()=>s.task.saveNotes('旧假设','',true),/人修改/);
    assert.match(await s.task.prompt(),/引脚没有接反/);
    assert.equal(await s.task.prompt(),'');assert.match(await s.task.prompt(true),/引脚没有接反/);
  } finally {await s.end();}
  let n=0;
  h.on((event,v)=>{if (event==='stream' && v.tool?.status==='running') h.ai.pause({id:'live-notes'});});
  await h.start('live-notes',()=>++n===1?reply('',[body('workspace_list')]):reply('继续'));
  await eventually(()=>h.events.some(e=>e.value.id==='live-notes' && e.value.paused));
  await h.ui['hw.saveNotes']({taskId:'live-notes',text:'请先量 SCL 电压'});
  h.ai.resume({id:'live-notes'});assert.ok((await h.done('live-notes')).done);
  assert.match(JSON.stringify(h.requests.at(-1).messages),/先量 SCL 电压/);
});
test('跨轮照片、判断和二次修改按烧录边界记录；实验只在授权后让配对手机拍摄',boardTest,async t=>{
  const h=await harness(t,'oled_addr'), s=await h.session('media',{observe:'serial+photo'});
  approveSimFlash(h);
  const captures=[];
  await fs.mkdir(path.join(h.root,'photos'));await fs.writeFile(path.join(h.root,'photos/screen.jpg'),Buffer.from([255,216,255,217]));
  h.ext.groups.get('__phone__').instance={tools:()=>[{name:'phone_capture'}],decision:()=> 'allow',call:async(_n,args)=>{captures.push(args);return {structuredContent:{files:['photos/screen.jpg'],answer:'OLED 亮'},content:[{type:'text',text:'OLED 亮'}]};}};
  try {
    await s.call('serial_open');await s.call('build');await s.call('flash');await s.task.prompt();
    const first=await s.call('experiment',{capture:{serial:true,photo:{request:'看第二行'}},seconds:0.1,analysis:'result=len(media[0]["data"])'});assert.ok(!first.isError,first.content[0].text);assert.equal(decode(first).metrics,4);
    assert.deepEqual(decode(first).photos,['photos/screen.jpg']);
    assert.match(await fs.readFile(path.join(h.root,decode(first).report),'utf8'),/screen.jpg/);
    await s.call('notes_update',{text:'第一轮：已拍照',verdict:'OLED 亮'});
    s.task.changes.add('src/two.c');await s.call('flash');
    const {rounds}=await h.ui['hw.timeline']({taskId:'media'});
    assert.deepEqual(rounds.map(r=>r.photos),[['photos/screen.jpg'],[]]);
    assert.deepEqual(rounds.map(r=>r.changes),[[],['src/two.c']]);
    assert.equal(rounds[0].observation,'OLED 亮');assert.equal(rounds[0].verdict,'OLED 亮');
    assert.equal(captures[0].mode,'manual');
    s.task.options.observe='serial';
    assert.ok((await s.call('experiment',{capture:'photo',seconds:0.1})).isError);
    assert.equal(captures.length,1);
    s.task.options.observe='serial+photo';h.ext.groups.get('__phone__').instance={tools:()=>[]};
    const offline=await s.call('experiment',{capture:'serial+photo',seconds:0.05,analysis:'result=len(lines)'});
    assert.ok(!offline.isError,offline.content[0].text);assert.match(decode(offline).warnings[0],/继续记录串口/);
  } finally {await s.end();}
});
test('同一串口跨任务互斥，关闭或任务结束后归还',boardTest,async t=>{
  const h=await harness(t,'oled_addr'), a=await h.session('one'), b=await h.session('two');
  approveSimFlash(h);
  try {
    assert.ok(!(await a.call('serial_open')).isError);assert.ok((await b.call('serial_open')).isError);
    assert.ok((await b.call('flash')).isError);
    await a.call('serial_close');assert.ok(!(await b.call('serial_open')).isError);
  } finally {await a.end();await b.end();}
});
test('阶跃指标可计算反向输入与震荡周期，未稳定明确返回空值',async t=>{
  const file=path.join(await temp(t),'oscillation.jsonl');
  const rows=[0,-95,-105,-110,-99,-93,-99,-106,-110,-99,-93,-99,-106,-110];
  await fs.writeFile(file,rows.map((y,i)=>JSON.stringify({at:i*100,text:[i/10,-100,y,0].join(',')})).join('\n'));
  const {metrics}=await analyze(file,'step_response');
  assert.ok(Math.abs(metrics.overshootPct-10)<1e-8);assert.ok(Math.abs(metrics.oscillationPeriodSeconds-0.5)<1e-8);
  assert.equal(metrics.settlingSeconds,null);assert.ok(metrics.riseSeconds>0);
});

test('脚本模型在全自动危险调用后停住，人工继续前不再发请求，未固定不能驱动',boardTest,async t=>{
  const h=await harness(t,'oled_addr'), setup=await h.session('qualify');
  approveSimFlash(h);
  try {
    await setup.call('serial_open');await setup.call('build');await setup.call('flash');
    await eventually(async()=>decode(await setup.call('serial_read',{since:'last_flash'})).lines.some(l=>l.text));
  } finally {await setup.end();}
  let n=0;
  await h.start('deny-model',()=>++n===1?reply('',[body('workspace_run',{command:'STM32_Programmer_CLI -ob RDP=1'}),body('serial_write',{data:'SET TARGET 300'})]):reply('等待人工处理'),{mode:'full',fixedDevice:false});
  const stopped=await eventually(()=>h.events.find(e=>e.event==='stream' && e.value.id==='deny-model' && e.value.paused));
  assert.match(stopped.value.runStatus.message,/锁死/);assert.equal(n,1);
  assert.ok(!h.events.some(e=>e.value.tool?.name==='serial_write'));
  h.ai.resume({id:'deny-model'});
  await eventually(()=>h.events.find(e=>e.event==='stream' && e.value.paused && /设备已固定/.test(e.value.runStatus?.message)));
  assert.equal(n,1);h.ai.resume({id:'deny-model'});
  assert.ok((await h.done('deny-model')).done);assert.equal(n,2);
});
test('脚本模型使用 random_reset 证据、实验指标与原始文件作答',boardTest,async t=>{
  const h=await harness(t,'random_reset',['--reset-every','0.45']);let stage=0,matched=false,metric=0;
  await h.start('scripted-fault',b=>{
    const prev=b.messages.findLast(m=>m.role==='tool');
    if (!stage++) return reply('',[body('serial_open')]);
    if (!matched) {
      if (prev?.tool_call_id==='serial_read') matched=JSON.parse(prev.content).lines.some(l=>l.text.includes('HardFault') && l.at>0);
      if (!matched) return reply('',[body('serial_read',{since:'last_read',waitMs:600})]);
      return reply('',[body('experiment',{capture:'serial',seconds:0.7,analysis:'result={"observations":len(samples)}'})]);
    }
    metric=JSON.parse(prev.content).metrics.observations;return reply('已保存故障证据');
  });
  assert.ok((await h.done('scripted-fault')).done);assert.ok(matched && metric>0);
});
test('Windows 常驻串口协议分离命令确认和异步数据帧，关闭时归还句柄',async()=>{
  const {windowsPort}=require('../../desktop/hw/serial.cjs');
  const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
  const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();
  const received=[],lost=[];
  child.stdin.on('data',msg=>{assert.equal(Buffer.from(msg.toString().trim(),'base64').toString(),'STATUS\n');child.stdout.write('OK\n');});
  child.stdin.on('end',()=>child.emit('close',0));
  const opening=windowsPort('COM7',57600,b=>received.push(b.toString()),e=>lost.push(e),(_file,args,options)=>{
    assert.match(Buffer.from(args.at(-1),'base64').toString('utf16le'),/System.IO.Ports.SerialPort/);assert.equal(options.env.STARTIDE_BAUD,'57600');return child;
  });
  child.stdout.write('READY\nD '+Buffer.from('数据\r\n').toString('base64')+'\n');
  const port=await opening;await port.write(Buffer.from('STATUS\n'));await port.close();
  assert.deepEqual(received,['数据\r\n']);assert.deepEqual(lost,[]);
});
test('普通官方会话在工具回调返回后停下，继续沿用原会话和人工补充',async()=>{
  const {withPauseHooks,nativeChat}=require('../../desktop/hw/native-pause.cjs'),{TaskClock}=require('../../desktop/hw/control.cjs');
  const started=Promise.withResolvers(), finish=Promise.withResolvers(), parked=Promise.withResolvers(), frames=[];
  const clock=new TaskClock({},new AbortController().signal,paused=>{if(paused) parked.resolve();});
  const ctrl={clock},history=[{role:'user',content:'检验结果'}],job={input:{id:'native'},transcript:history};
  const state={job,child:{stdin:{write:line=>frames.push(JSON.parse(line))}}};
  let rounds=0;
  const delegate={
    write:()=>{frames.push({user:true});},event:()=>{},jobs:new Map([['native',state]]),
    async run({source,input}) {
      rounds++;
      if (rounds===1) {
        this.write(state,'uuid','prompt');
        const init=frames[0];assert.ok(init.request.hooks.PostToolUse);
        this.event(state,{type:'control_response',response:{subtype:'success',request_id:init.request_id,response:{hooks_applied:true}}});
        assert.ok(frames[1].user);
        const callback=kind=>this.event(state,{type:'control_request',request_id:'cb',request:{subtype:'hook_callback',callback_id:'startide_'+kind,tool_use_id:'call'}});
        callback('PreToolUse');assert.deepEqual(frames.at(-1).response.response,{});
        started.resolve();await finish.promise;callback('PostToolUse');
        assert.equal(frames.at(-1).response.response.continue,false);return {text:''};
      }
      assert.equal(input.chatId,'same');assert.match(JSON.stringify(source.messages),/设备已固定/);
      return {text:'已验证'};
    },
  };
  const ai={native:withPauseHooks(delegate,()=>ctrl),steering:new Map([['native',[]]]),emit(){}};
  try {
    const running=nativeChat(ai,{input:{id:'native',chatId:'same'},source:{messages:history}},ctrl);
    await started.promise;clock.request();finish.resolve();await parked.promise;assert.equal(rounds,1);
    ai.steering.get('native').push({steerId:'go',content:'设备已固定'});clock.resume();await running;assert.equal(rounds,2);
  } finally {clock.close();}
});

test('项目确认的参数范围约束串口直写和实验，修改固件文本不能私自放宽范围',boardTest,async t=>{
  const h=await harness(t,'oled_addr'), header=path.join(h.root,'config.h');
  await fs.appendFile(header,'\n#define KP_MIN 0.1\n#define KP_MAX 0.8\n');
  await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config:h.config});
  const s=await h.session('bounds');
  try {
    assert.match(await s.task.prompt(),/0\.8/);await s.call('serial_open');
    await fs.writeFile(header,(await fs.readFile(header,'utf8')).replace('#define KP_MAX 0.8','#define KP_MAX 99'));
    assert.ok((await s.call('serial_write',{data:'SET KP 3'})).isError);
    const denied=await s.call('experiment',{capture:'serial',seconds:0.01,change:'SET KP 3',stimulus:'SET TARGET 300'});assert.ok(denied.isError);assert.match(denied.content[0].text,/参数范围/);
    assert.ok(!(await s.call('serial_write',{data:'SET KP 0.5'})).isError);
  } finally {await s.end();}
});
test('缺失驱动的修复项来自固定来源，只读工具探测不会被误认成编程',simTest,async t=>{
  const {envCheck}=require('../../desktop/hw/environment.cjs'),{normalFlash}=require('../../desktop/hw/policy.cjs');
  const h=await harness(t);
  const {items}=await envCheck(h.deps,h.workspace,{kind:'demo',build:'',flash:'"'+path.join(h.root,'esptool.py')+'" version',serial:{baud:115200}},{scan:async()=>({ports:[],devices:[{vid:'1A86',pid:'7523',label:'设备驱动缺失',ok:false}]})});
  assert.deepEqual(items.find(i=>i.key==='driver.ch340').fix,{kind:'driver',id:'ch340',source:'https://wch.invalid/ch341ser.zip'});
  assert.equal(items.find(i=>i.key==='flash.esptool.py').fix.source,'https://espressif.invalid/download');
  for (const cmd of ['STM32_Programmer_CLI --help','avrdude -U lfuse:r:x:h','esptool.py chip_id']) assert.equal(normalFlash.test(cmd),false,cmd);
  for (const cmd of ['STM32_Programmer_CLI -w x.bin','avrdude -U flash:w:x.hex:i','pio run -t upload']) assert.ok(normalFlash.test(cmd),cmd);
});
test('持续产生新证据的调试任务超过一百轮仍运行，进展中的截断续写也没有轮数上限',async()=>{
  let requests=0,steps=0;
  const done=Promise.withResolvers();
  const ai=new Ai({providers:{get:async()=>({kind:'openai',baseUrl:'https://model.invalid',apiKey:'fake'})},mcp:{available:async()=>[{name:'measure',alias:'measure',serverName:'板子'}],call:async()=>({content:[{type:'text',text:'样本 '+(++steps)}]})},
    fetcher:async()=>{
      requests++;
      if (requests<=105) return reply('',[body('measure',{},'m'+requests)]);
      if (requests<=130) return new Response(JSON.stringify({choices:[{message:{content:'新数据 '+requests},finish_reason:'length'}]}),{headers:{'content-type':'application/json'}});
      return reply('完成');
    },emit(_e,v){if (v.done || v.error) done.resolve(v);}});
  await ai.start({id:'unlimited',provider:'p',ext:{autodebug:{taskId:'unlimited',hoursLimit:null}},body:{model:'m',messages:[{role:'user',content:'测量曲线'}]}});
  assert.ok((await done.promise).done);assert.equal(steps,105);assert.equal(requests,131);
});

test('从需求开始：人修改方案后保存同一指纹，工作区编译烧录合为一轮，S1～S7 和证据可重开',boardTest,async t=>{
  const h=await harness(t,'oled_addr',[],true),id='idea';
  const criteria=Array.from({length:7},(_,i)=>({id:'S'+(i+1),text:'指标 '+(i+1),how:'核对本轮日志'}));
  const observe={serial:true,listen:[],photo:'never',notes:'以主板串口为准'};
  const expectedObserve={methods:['serial'],notes:observe.notes};
  let approval,stage=0,failed;
  const check=work=>work.catch(error=>{failed=error;h.ai.cancel({id});});
  h.on((event,v)=>{
    if (event==='hw' && v.kind==='proposal') approval=check((async()=>{
      assert.equal(v.taskId,id);assert.deepEqual(v.criteria,criteria);assert.deepEqual(v.observe,{...expectedObserve,reason:observe.notes});assert.deepEqual(v.config.observe,expectedObserve);
      await assert.rejects(h.ui['hw.answerProposal']({taskId:id,proposalId:'过期',accept:true}),/失效/);
      const edited=criteria.map(c=>c.id==='S1'?{...c,text:'主板每秒输出一帧'}:c);
      await h.ui['hw.answerProposal']({taskId:id,proposalId:v.proposalId,accept:true,config:h.config,criteria:edited});
    })());
    if (event==='toolApproval' && !v.closed) h.mcp.approve({callId:v.callId,allow:true});
  });
  await h.start(id,async packet=>{
    try {
      const last=packet.messages.findLast(m=>m.role==='tool');
      switch (stage++) {
        case 0:
          assert.match(JSON.stringify(packet.messages),/口头同意方案后调用 project_propose/);
          return reply('',[body('project_propose',{config:{...h.config,build:'待修改'},criteria,observe})]);
        case 1: assert.equal(JSON.parse(last.content).accepted,true);return reply('',[body('workspace_run',{command:h.config.build})]);
        case 2: {
          assert.match(last.content,/退出码 0\n/);
          const {rounds}=await h.ui['hw.timeline']({taskId:id});assert.equal(rounds.length,1);assert.equal(rounds[0].build.ok,true);assert.equal(rounds[0].flash.pending,true);
          return reply('',[body('workspace_run',{command:h.config.flash})]);
        }
        case 3: assert.match(last.content,/退出码 0\n/);return reply('',[body('serial_open',{})]);
        case 4: return reply('',[body('serial_read',{since:'last_flash',waitMs:1500})]);
        case 5:
          assert.ok(JSON.parse(last.content).lines.some(l=>l.text));
          return reply('',[body('criteria_update',{id:'S1',status:'pass',evidence:'第 1 轮主串口收到了固件输出。'}),body('criteria_update',{id:'S2',status:'fail',evidence:'第 1 轮 OLED 未应答。'},'criterion-2')]);
        default:return reply('已记录本轮证据。');
      }
    } catch (error) {failed=error;return reply('结束测试');}
  },{fromIdea:true});
  await h.done(id);await approval;if (failed) throw failed;
  assert.ok(stage>=7);
  const reopened=new Extensions(h.deps).handlers(),{rounds,criteria:actual}=await reopened['hw.timeline']({taskId:id});
  assert.equal(rounds.length,1);assert.equal(rounds[0].flash.ok,true);assert.match(await fs.readFile(path.join(h.root,rounds[0].flash.log),'utf8'),/Download verified successfully/);
  assert.equal(actual.length,7);assert.deepEqual(actual.map(c=>c.status),['pass','fail',...Array(5).fill('untested')]);assert.equal(actual[0].text,'主板每秒输出一帧');assert.equal(actual[0].round,1);assert.match(actual[0].evidence,/主串口/);
  const saved=(await reopened['hw.detectProject']({workspaceId:h.workspace.id})).config;
  const record=(await h.vault.read('hw-projects',{}))[h.workspace.id];assert.equal(record.key,require('../../desktop/hw/project.cjs').fingerprint(saved));assert.equal(record.verified,true);
  assert.deepEqual(saved.criteria,actual.map(c=>c.text));assert.deepEqual(record.template.observe,{...expectedObserve,reason:observe.notes});
  assert.ok(h.events.some(e=>e.event==='hw' && e.value.kind==='criteria' && e.value.criteria[1].status==='fail'));
  assert.deepEqual(h.events.filter(e=>e.event==='toolApproval' && !e.value.closed).map(e=>e.value.name),['workspace_run']);
});

test('拒绝、取消、错误编号、重复应答不改配置；标准状态和证据须通过校验',simTest,async t=>{
  const h=await harness(t,null,[],true),s=await h.session('pending'),criteria=[{id:'S1',text:'收到一帧',how:'串口读取'}];
  try {
    const offer=()=>s.call('project_propose',{config:h.config,criteria});
    const event=()=>h.events.findLast(e=>e.event==='hw' && e.value.kind==='proposal')?.value;
    const first=offer(),p=await eventually(event);
    await assert.rejects(h.ui['hw.answerProposal']({taskId:'different',proposalId:p.proposalId,accept:true}),/失效/);
    await assert.rejects(h.ui['hw.answerProposal']({...p,accept:true,criteria:[...criteria,...criteria]}),/重复/);
    await h.ui['hw.answerProposal']({...p,accept:false});assert.equal(decode(await first).accepted,false);
    await assert.rejects(h.ui['hw.answerProposal']({...p,accept:true}),/失效/);
    await assert.rejects(fs.access(path.join(h.root,'.startide/project.json')));assert.deepEqual((await h.ui['hw.timeline']({taskId:s.task.id})).criteria,[]);
    const second=offer(),next=await eventually(()=>event()?.proposalId!==p.proposalId && event());
    const accept=()=>h.ui['hw.answerProposal']({taskId:s.task.id,proposalId:next.proposalId,accept:true});
    const saving=accept();await assert.rejects(accept(),/请等|失效/);
    await saving;assert.equal(decode(await second).accepted,true);await assert.rejects(accept(),/失效/);
    for (const args of [{id:'S1',status:'done',evidence:'好'},{id:'S2',status:'pass',evidence:'已读'},{id:'S1',status:'pass',evidence:'  '}]) assert.ok((await s.call('criteria_update',args)).isError);
    assert.deepEqual(s.task.criteria.map(c=>c.status),['untested']);
    const again=offer();await eventually(()=>event()?.proposalId!==next.proposalId);s.ctrl.abort(new Error('取消方案'));await assert.rejects(again,/取消方案/);
    await assert.rejects(h.ui['hw.answerProposal']({...event(),accept:true}),/失效/);
  } finally {await s.end();}
});

test('全自动检查一次列出半自动验证、各人工步骤、固定设备和观察方式的解锁办法',simTest,async t=>{
  const h=await harness(t),config={...h.config,serial:undefined,board:'电机测试板',build:'missing-build-for-lab',humanSteps:['接好测量线','复位后切换开关']};
  const {items}=await h.ui['hw.envCheck']({workspaceId:h.workspace.id,config,observe:{serial:true,listen:[],photo:'ask',notes:''},fixedDevice:false});
  assert.ok(items.every(i=>['ok','fail','later'].includes(i.state) && typeof i.ok==='boolean'));
  const {ok,blockers}=items.find(i=>i.key==='full');assert.equal(ok,false);
  for (const fix of [{kind:'runSemi'},{kind:'removeHumanStep',index:0},{kind:'removeHumanStep',index:1},{kind:'fixDevice'}]) assert.ok(blockers.some(b=>JSON.stringify(b.fix)===JSON.stringify(fix)));
  assert.ok(blockers.some(b=>b.text.includes('missing-build-for-lab')));assert.ok(blockers.some(b=>b.text.includes('拍照')));
  assert.ok(blockers.some(b=>b.text.includes('接好测量线')));
});

test('旁听串口与主口独立采集、分开读取并互斥；别名和写入工具都不能把旁听口变成发送口',boardTest,async t=>{
  const h=await harness(t,'oled_addr'),dir=await temp(t),port=path.join(dir,'monitor'),peer=path.join(dir,'peer');
  const pair=spawn('socat',['-d0','pty,raw,echo=0,link='+port,'pty,raw,echo=0,link='+peer],{stdio:'ignore'});
  const exit=new Promise(resolve=>pair.once('close',resolve));
  t.after(async()=>{pair.kill('SIGKILL');await exit;});await eventually(()=>fs.realpath(peer).catch(()=>false));
  const alias=path.join(dir,'alias');await fs.symlink(port,alias);
  const config={...h.config,listen:[{port,baud:19200,purpose:'电源监测'}]};
  await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config});
  const a=await h.session('listen-A'),b=await h.session('listen-B');
  const peerHandle=await fs.open(peer,fs.constants.O_RDWR|fs.constants.O_NOCTTY|fs.constants.O_NONBLOCK);
  try {
    assert.ok(!(await a.call('serial_open')).isError);assert.ok((await b.call('serial_read',{port,waitMs:0})).isError);
    await peerHandle.write('supply=3.30V\n');const read=decode(await a.call('serial_read',{port,waitMs:500}));assert.equal(read.port,port);assert.deepEqual(read.lines.map(l=>l.text),['supply=3.30V']);
    assert.equal(decode(await a.call('serial_open',{port:alias})).readOnly,true);assert.equal(a.task.serial.settings.port,h.port);
    assert.ok((await a.call('serial_write',{port:alias,data:'STATUS'})).isError);
    const monitor=a.task.listeners.get(port);await assert.rejects(monitor.write('STATUS'),/监听/);
    await a.call('serial_write',{data:'I2CSCAN'});
    const lines=await eventually(async()=>decode(await a.call('serial_read',{port:h.port,waitMs:500})).lines.find(l=>l.text.includes('I2C devices')));assert.ok(lines);
    await assert.rejects(peerHandle.read(Buffer.alloc(32),0,32,null),error=>error.code==='EAGAIN');
    assert.ok((await a.call('serial_read',{port:'/dev/not-configured',waitMs:0})).isError);
    await a.call('serial_close');assert.equal(decode(await b.call('serial_open',{port})).readOnly,true);
    await b.end();assert.equal(decode(await a.call('serial_open',{port})).readOnly,true);
  } finally {await peerHandle.close();await a.end();if (!b.task.closing) await b.end();}
});

test('workspace_run 的失败编译独立留轮，普通查询不计轮，半自动完全权限照常拦烧录前的固件风险',boardTest,async t=>{
  const h=await harness(t,'oled_addr'),s=await h.session('ws-risk');s.context.mode='full';
  let ask,allow=false;
  h.on((event,v)=>{if (event==='toolApproval' && !v.closed) {ask=v;h.mcp.approve({callId:v.callId,allow});}});
  try {
    await s.call('workspace_run',{command:'echo check'});
    await s.call('workspace_write',{path:'main.c',content:'int main(){}'});assert.equal(ask,undefined);assert.equal(s.task.rounds.length,0);
    await fs.appendFile(path.join(h.root,'config.h'),'\n#define BROKEN\n');
    assert.ok((await s.call('workspace_run',{command:h.config.build})).isError);assert.equal(s.task.rounds.length,1);assert.equal(s.task.current.build.ok,false);
    await fs.writeFile(path.join(h.root,'protect.c'),'void lock(void){ HAL_FLASHEx_OBProgram(&ob); }');
    assert.ok((await s.call('workspace_run',{command:h.config.flash})).isError);assert.equal(ask.name,'workspace_run');assert.match(ask.args.purpose,/protect\.c/);
    assert.ok((await s.call('flash')).isError);assert.equal(ask.name,'flash');
    assert.equal(s.task.current.flash.pending,true);assert.equal(s.task.rounds.length,1);
    await assert.rejects(fs.access(path.join(path.dirname(h.port),'flashed.json')));
    await fs.rm(path.join(h.root,'protect.c'));allow=true;
    const rejectedBuildFlash=await s.call('workspace_run',{command:h.config.flash});assert.ok(rejectedBuildFlash.isError);
    assert.equal(s.task.rounds.length,1);assert.equal(s.task.current.flash.ok,false);assert.ok(s.task.current.flash.log);
    assert.equal((await h.vault.read('hw-projects',{}))[h.workspace.id].verified,false);
  } finally {await s.end();}
});

test('同一任务跨消息编译、烧录、读输出仍用同一轮；临时烧录命令记轮但不能给项目解锁',boardTest,async t=>{
  const h=await harness(t,'oled_addr'),id='continued';
  h.on((event,v)=>{if (event==='toolApproval' && !v.closed) h.mcp.approve({callId:v.callId,allow:true});});
  const first=await h.session(id);
  try {assert.match((await first.call('workspace_run',{command:h.config.build})).content[0].text,/Build succeeded/);} finally {await first.end();}
  const next=await h.session(id);
  try {assert.ok(!(await next.call('flash')).isError);assert.equal(next.task.rounds.length,1);assert.equal(next.task.current.build.ok,true);} finally {await next.end();}
  assert.equal((await h.vault.read('hw-projects',{}))[h.workspace.id].verified,false);
  const last=await h.session(id);
  try {
    await last.call('serial_open');
    await eventually(async()=>decode(await last.call('serial_read',{since:'last_flash',waitMs:500})).lines.some(l=>l.text));
    assert.equal((await h.vault.read('hw-projects',{}))[h.workspace.id].verified,true);
  } finally {await last.end();}
  const changed={...h.config,board:'其他板型'};await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config:changed});
  const raw=await h.session('different-command');
  try {
    await raw.call('build');
    const r=await raw.call('workspace_run',{command:h.config.flash.replace('python3 ','python3 -u ')});assert.match(r.content[0].text,/Download verified/);
    assert.equal(raw.task.rounds.length,1);assert.equal(raw.task.current.flash.ok,true);
    assert.equal(raw.task.verifying,false);assert.equal((await h.vault.read('hw-projects',{}))[h.workspace.id].verified,false);
  } finally {await raw.end();}
});

test('B-5 半自动各权限档的 flash 都经过审批，拒绝后没有烧录轮次',simTest,async t=>{
  const h=await harness(t),s=await h.session('flash-permission');
  const prompts=[];
  h.on((event,v)=>{if (event==='toolApproval' && !v.closed) {prompts.push(v);h.mcp.approve({callId:v.callId,allow:false});}});
  try {
    for (const mode of ['workspace','review','ask','full']) {
      s.context.mode=mode;
      const response=await s.call('flash');
      assert.match(response.content[0].text,/用户拒绝/,mode);
      assert.equal(prompts.at(-1).name,'flash');assert.equal(s.task.rounds.length,0);
    }
    s.context.mode='readonly';assert.match((await s.call('flash')).content[0].text,/阻止/);
    assert.equal(prompts.length,4);
  } finally {await s.end();}
});

test('B-7 小写 COM 口打开失败、断线或烧录器未就绪时，按同一枚举端口恢复',simTest,async t=>{
  const h=await harness(t),scan=async()=>({ports:[{path:'COM5'}],devices:[]});
  const hw=require('../../desktop/ext/hw.cjs').create(h.deps,scan);
  const realpath=fs.realpath;t.mock.method(fs,'realpath',(p,...args)=>/^com5$/i.test(p)?Promise.resolve('COM5'):realpath(p,...args));
  const flash=process.platform==='win32'?"if (!(Test-Path seen)) { Set-Content seen 1; Write-Output 'no serial port found'; exit 1 }; Write-Output ready":
    "if [ ! -f seen ]; then echo 1 > seen; echo 'no serial port found'; exit 1; fi; echo ready";
  await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config:{...h.config,serial:{port:'com5',baud:9600},flash}});
  const context={workspace:h.workspace,mode:'workspace',ext:{autodebug:{taskId:'com-recovery',mode:'semi'}}};
  const ctx={context,signal:signal()},task=await hw.begin(context,'request',ctx.signal);
  let opens=0,lost;
  task.serial.openPort=async(port,_baud,_data,onLost)=>{
    if (++opens===1) throw new Error('设备未就绪');
    assert.equal(port,'COM5');lost=onLost;return {close:async()=>{}};
  };
  try {
    await hw.call('serial_open',{port:'com5'},ctx);assert.equal(opens,2);
    lost(new Error('测试断线'));await task.serial.recovery;assert.equal(opens,3);
    const flash=decode(await hw.call('flash',{},ctx));
    assert.equal(flash.ok,true,JSON.stringify(flash));assert.equal(flash.previousLogs.length,1);assert.equal(opens,4);
  } finally {await hw.end(task);}
});

test('B-7 旧工程只有 COM 写法变化时保留已确认的指纹和验证结果',simTest,async t=>{
  const {cleanConfig,fingerprint}=require('../../desktop/hw/project.cjs'),{createHash}=require('node:crypto');
  const h=await harness(t,null,[],true),file=path.join(h.root,'.startide/project.json');
  const config=cleanConfig({...h.config,serial:{port:'COM5',baud:9600},listen:[{port:'COM10',baud:19200,purpose:'旁听'}]});
  const old=structuredClone(config);old.serial.port='com5';old.listen[0].port='\\\\.\\com10';
  const key=createHash('sha256').update(JSON.stringify(old)).digest('hex');
  const seed=async()=>{
    await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify(old));
    await h.vault.update('hw-projects',{},entries=>{entries[h.workspace.id]={key,verified:true,limits:{}};});
  };
  await seed();
  const s=await h.session('old-com');
  try {
    assert.equal(s.context.hwBuildConfirmed,true);
    const record=await s.task.confirmed();assert.equal(record.key,fingerprint(config));assert.equal(record.verified,true);
    await fs.writeFile(file,JSON.stringify({...old,flash:'echo changed'}));await assert.rejects(s.task.confirmed(),/重新/);
  } finally {await s.end();}
  await seed();await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config});
  assert.equal((await h.vault.read('hw-projects',{}))[h.workspace.id].verified,true);
  await seed();await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config:{...config,serial:{port:'COM6',baud:9600}}});
  assert.equal((await h.vault.read('hw-projects',{}))[h.workspace.id].verified,false);
});

test('B-8 停止任务须等已接受的方案写盘结束，取消后不发布成功标准',simTest,async t=>{
  const {propose,answerProposal}=require('../../desktop/hw/proposal.cjs');
  const h=await harness(t,null,[],true),s=await h.session('saving'),task=s.task;
  const started=Promise.withResolvers(),release=Promise.withResolvers(),update=h.vault.update.bind(h.vault);
  let writes=0,closed=false;
  t.mock.method(h.vault,'update',async(key,...args)=>{
    if (key==='hw-projects') {writes++;started.resolve();await release.promise;}
    return update(key,...args);
  });
  const offer=propose(task,{config:h.config,criteria:[{id:'S1',text:'收到数据',how:'读串口'}]},s.ctrl.signal);
  const input={proposalId:task.proposal.proposalId,accept:true};
  const answer=answerProposal(task,input,async()=>{}),outcome=answer.then(()=>true,()=>false);
  await started.promise;
  await assert.rejects(answerProposal(task,input,async()=>{}),/失效/);
  const stopped=assert.rejects(offer,/取消/);s.ctrl.abort(new Error('取消正在确认的方案'));
  await Promise.resolve();
  const closing=s.end().then(()=>{closed=true;});
  try {
    await new Promise(resolve=>setImmediate(resolve));assert.equal(closed,false);
  } finally {release.resolve();await Promise.all([outcome,stopped,closing]);}
  assert.equal(writes,1);assert.equal(await outcome,false);
  assert.equal(h.events.filter(e=>e.event==='hw' && e.value.kind==='criteria').length,0);
  await assert.rejects(fs.access(path.join(h.root,'.startide/project.json')),{code:'ENOENT'});
  await assert.rejects(answerProposal(task,input,async()=>{}),/失效/);
});

test('B-8 确认卡写盘中被取消仍收齐已开始的事务，同一张卡只能提交一次',simTest,async t=>{
  const h=await harness(t,null,[],true),s=await h.session('proposal-commit'),id=s.task.id;
  const file=path.join(h.root,'.startide/project.json'),written=Promise.withResolvers(),release=Promise.withResolvers();
  const rename=fs.rename;let commits=0,closed=false;
  t.mock.method(fs,'rename',async(from,to)=>{
    await rename(from,to);
    if (to===file) {commits++;written.resolve();await release.promise;}
  });
  const offer=s.call('project_propose',{config:h.config,criteria:[{id:'S1',text:'收到数据',how:'读串口'}]});
  const proposal=await eventually(()=>h.events.find(e=>e.value.kind==='proposal')?.value);
  const accept=()=>h.ui['hw.answerProposal']({taskId:id,proposalId:proposal.proposalId,accept:true});
  const answer=accept(),outcome=answer.then(()=>true,()=>false);
  await written.promise;
  await assert.rejects(accept(),/请等|失效/);
  const stopped=assert.rejects(offer,/取消/);s.ctrl.abort(new Error('取消确认'));
  const closing=s.end().then(()=>{closed=true;});
  try {await new Promise(resolve=>setImmediate(resolve));assert.equal(closed,false);}
  finally {release.resolve();await Promise.all([outcome,stopped,closing]);}
  assert.equal(await outcome,false);assert.equal(commits,1);
  const saved=JSON.parse(await fs.readFile(file,'utf8')),record=(await h.vault.read('hw-projects',{}))[h.workspace.id];
  assert.equal(record.key,require('../../desktop/hw/project.cjs').fingerprint(saved));
  assert.ok(!h.events.some(e=>e.event==='hw' && e.value.kind==='criteria'));
  await assert.rejects(accept(),/失效/);
});

test('B-10 全自动按归一化的监听方案核对用途、波特率和端口',simTest,async t=>{
  const h=await harness(t),config={...h.config,listen:[{port:'COM8',baud:9600,purpose:'电源'}]};
  const check=async listen=>{
    const {items}=await h.ui['hw.envCheck']({workspaceId:h.workspace.id,config,observe:{serial:true,photo:'never',notes:'',listen}});
    return items.find(i=>i.key==='full').blockers.some(b=>b.text.includes('确认项目配置中的监听串口'));
  };
  assert.equal(await check([{purpose:' 电源 ',baud:9600,port:' COM8 '}]),false);
  assert.equal(await check([{purpose:'电源',baud:19200,port:'COM8'}]),true);
  assert.equal(await check([]),true);
});

test('B-11 workspace_run 烧录的桌面人工步骤关联发起请求，拒绝后不执行',simTest,async t=>{
  const h=await harness(t),config={...h.config,serial:undefined,flash:'echo fixture',humanSteps:['检查接线']};
  await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config});
  const context={workspace:h.workspace,mode:'workspace',ext:{autodebug:{taskId:'manual-ws',mode:'semi'}}};
  const ctrl=new AbortController(),requestId='model-request',task=await h.hw.begin(context,requestId,ctrl.signal);
  const prompts=[];h.on((event,v)=>{
    if (event==='toolApproval' && !v.closed) {prompts.push(v);h.mcp.approve({callId:v.callId,allow:v.name==='workspace_run'});}
  });
  try {
    const tool=h.workspaces.tools(context).find(t=>t.name==='workspace_run');
    const reply=await h.mcp.call(tool,{command:config.flash},{context,signal:ctrl.signal,requestId,callId:'flash-cmd'});
    assert.match(reply.content[0].text,/人工步骤未完成/);
    assert.deepEqual(prompts.map(p=>[p.name,p.requestId]),[['workspace_run',requestId],['flash',requestId]]);
    assert.equal(task.rounds.length,0);
  } finally {await h.hw.end(task);}
});

test('F 无串口虚拟板按录像和人工读数验收，烧录成功、旧录像和未确认的读数均不能解锁',boardTest,async t=>{
  const h=await harness(t,'oled_addr'),observe={methods:['video','confirm'],notes:'拍整段动作，填转向角度'};
  const config={...h.config,observe,serial:{port:path.join(h.root,'已拔掉的串口'),baud:9600},listen:[{port:'COM9',baud:9600,purpose:'备用'}]};
  await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config});
  t.mock.method(Serial.prototype,'open',()=>assert.fail('这项任务不应打开串口'));
  const realpath=fs.realpath;
  t.mock.method(fs,'realpath',(p,...args)=>{
    assert.notEqual(p,config.serial.port);assert.notEqual(p,config.listen[0].port);
    return realpath(p,...args);
  });
  let installed=true,mounted=true,manual=false,answer='done',mime='video/mp4',captures=[];
  h.ext.groups.get('__phone__').instance={
    handlers:()=>({'phone.status':()=>({devices:installed?[{online:true,mounted}]:[]})}),
    tools:()=>installed?[{name:'phone_capture'}]:[],decision:()=> 'allow',call:async(_name,args,ctx)=>{
      captures.push([args.kind,args.mode,ctx.context.ext.autodebug.observe]);
      return {structuredContent:{status:answer,note:'看到小车向左转',files:answer==='done'?[{path:'小车.mp4',mime}]:[]},content:[]};
    },
  };
  h.on((event,v)=>{if (event==='toolApproval' && !v.closed) h.mcp.approve({callId:v.callId,allow:v.name==='flash' || manual && v.name==='criteria_update'});});
  const check=()=>h.ui['hw.envCheck']({workspaceId:h.workspace.id,config,observe,fixedDevice:true});
  const detected=async()=>(await h.ui['hw.detectProject']({workspaceId:h.workspace.id})).config.verified;
  const record=async()=>(await h.vault.read('hw-projects',{}))[h.workspace.id];
  const s=await h.session('visible',{observe:undefined,criteria:['小车向左转 30 度']});
  const feedback={id:'S1',status:'pass',evidence:'转向角度为 30 度'};
  try {
    const env=await check();
    assert.deepEqual(env.ports,[]);assert.ok(!env.items.some(i=>/serial|listen|driver/.test(i.key)));
    assert.ok(env.items.find(i=>i.key==='video').ok && env.items.find(i=>i.key==='confirm').ok);
    assert.deepEqual(s.task.observe,observe);
    for (const name of ['serial_read','serial_open','serial_write','probe_read']) assert.ok((await s.call(name)).isError);
    assert.ok((await s.call('experiment',{capture:'photo',seconds:0.01})).isError);
    assert.ok((await s.call('experiment',{capture:'video',stimulus:'SET TARGET 300',seconds:0.01})).isError);
    assert.ok(!(await s.call('experiment',{capture:'video',seconds:0.01})).isError);
    assert.ok(decode(await s.call('build')).ok);assert.ok(decode(await s.call('flash')).ok);
    assert.ok((await fs.stat(path.join(path.dirname(h.port),'flashed.json'))).isFile());
    assert.equal((await record()).verified,false);
    answer='cancelled';assert.ok((await s.call('experiment',{capture:'video',seconds:0.01})).isError);
    assert.deepEqual((await record()).activity.observed,[]);
    answer='done';
    mime='image/jpeg';assert.ok((await s.call('experiment',{capture:'video',seconds:0.01})).isError);
    assert.deepEqual((await record()).activity.observed,[]);mime='video/mp4';
    const measured=decode(await s.call('experiment',{capture:'video',seconds:0.01}));
    assert.deepEqual(measured.photos,['小车.mp4']);assert.match(measured.observations[0].answer,/左转/);
    assert.equal((await record()).verified,false);assert.equal((await check()).items.at(-1).ok,false);
    assert.equal(await detected(),false);
    assert.ok((await s.call('criteria_update',feedback)).isError);assert.equal((await record()).verified,false);
    manual=true;assert.ok(!(await s.call('criteria_update',feedback)).isError);
    assert.deepEqual((await record()).verifiedMethods,['video','confirm']);assert.equal((await check()).items.at(-1).ok,true);
    assert.equal(await detected(),true);
    assert.equal(s.task.current.serial,'');
  } finally {await s.end();}
  installed=false;assert.equal((await check()).items.find(i=>i.key==='video').ok,false);installed=true;
  mounted=false;await assert.rejects(h.session('no-mount',{mode:'full',observe}),/架设/);mounted=true;
  const full=await h.session('visible-full',{mode:'full',observe});
  try {
    assert.ok(!(await full.call('experiment',{capture:'video',seconds:0.01})).isError);
    assert.deepEqual(captures.at(-1),['video','auto','serial+autophoto']);
    mounted=false;
    const count=captures.length;
    assert.ok((await full.call('experiment',{capture:'video',seconds:0.01})).isError);
    assert.equal(captures.length,count);mounted=true;
    assert.ok((await full.call('experiment',{capture:'photo',seconds:0.01})).isError);
    assert.ok((await full.call('workspace_run',{command:'openocd -c "mdw 0x20000000"'})).isError);
    for (const command of ['openocd -c "mww 0x20000000 1"','STM32_Programmer_CLI -c port=SWD -w32 0x20000000 1','pyocd commander -c "write32 0x20000000 1"','pyocd commander -c "ww 0x20000000 0"','JLinkExe Write4 0x20000000 0']) {
      assert.match(dangerOf(command),/直接写入/);assert.ok((await full.call('workspace_run',{command})).isError);
    }
  } finally {await full.end();}
  await h.vault.update('hw-projects',{},entries=>{entries[h.workspace.id].verifiedMethods=['video'];});
  assert.equal(await detected(),false);assert.equal((await check()).items.at(-1).ok,false);
  await h.vault.update('hw-projects',{},entries=>{entries[h.workspace.id].verifiedMethods=observe.methods;});
  await fs.writeFile(path.join(h.root,'openocd.cfg'),'# 烧录配置已修改\n');
  assert.equal(await detected(),false);assert.equal((await check()).items.at(-1).ok,false);
});

test('F 手机勾选或填数须对应本轮请求；迟到回复、烧录前的勾选和配置变化不能验证下一轮',simTest,async t=>{
  const h=await harness(t),observe={methods:['confirm']},dir=await temp(t);
  const previous=process.env.STARTIDE_SIM_RUN;process.env.STARTIDE_SIM_RUN=dir;
  t.after(()=>{if (previous===undefined) delete process.env.STARTIDE_SIM_RUN;else process.env.STARTIDE_SIM_RUN=previous;});
  const config={...h.config,serial:undefined,observe};await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config});
  const s=await h.session('reply',{observe}),record=async()=>(await h.vault.read('hw-projects',{}))[h.workspace.id];
  approveSimFlash(h);
  const ask=(state,requestId)=>h.ext.onEvent('phone',{kind:'ask',state,requestId,taskId:s.task.id,...(state==='done'?{result:{status:'done',inputs:{角度:30}}}:{})});
  async function round() {assert.ok(decode(await s.call('build')).ok);assert.ok(decode(await s.call('flash')).ok);}
  try {
    ask('waiting','old');await round();ask('done','old');assert.equal((await record()).verified,false);
    ask('waiting','late');await round();ask('done','late');await s.task.phoneProof;
    assert.equal((await record()).verified,false);
    ask('waiting','changed');await fs.writeFile(path.join(h.root,'openocd.cfg'),'# 新的配置\n');
    ask('done','changed');await s.task.phoneProof;assert.equal((await record()).verified,false);
    await round();
    h.on((event,v)=>{if (event==='toolApproval' && v.name==='flash') h.mcp.approve({callId:v.callId,allow:true});});
    const feedback=h.hw.call('criteria_update',{id:'S1',status:'pass',evidence:'亲眼看到屏幕亮起'},{context:s.context,signal:s.ctrl.signal,requestId:s.task.requestId});
    // 桌面窗口还在等人时，另一入口已经开始下一轮，旧确认和旧读数都不能记到新轮。
    const card=await eventually(()=>h.events.findLast(e=>e.event==='toolApproval' && e.value.name==='criteria_update')?.value);
    await round();h.mcp.approve({callId:card.callId,allow:true});
    await assert.rejects(feedback,/轮次已变化/);assert.equal(s.task.criteria[0].status,'untested');
    await round();ask('waiting','current');ask('done','current');await s.task.phoneProof;
    assert.equal((await record()).verified,true);
    assert.deepEqual((await h.ui['hw.timeline']({taskId:s.task.id})).rounds.at(-1).inputs,{角度:30});
  } finally {await s.end();}
});

test('F 建议从目标和工程打印取证，录动作、拍静态显示，端口和波特率不会冒充串口日志',simTest,async t=>{
  const h=await harness(t),recommend=goal=>h.ui['hw.recommendObserve']({workspaceId:h.workspace.id,config:h.config,goal});
  await fs.writeFile(path.join(h.root,'main.c'),'void init(void){Serial.begin(9600);} // Serial.println("示例");');
  for (const goal of ['小车走直线','舵机转到 60 度','观察流水灯灯效']) {
    const r=await recommend(goal);assert.deepEqual(r.methods,['video','confirm']);assert.match(r.reason,/录像/);assert.match(r.reason,/调试器/);
  }
  assert.deepEqual((await recommend('检查屏幕显示')).methods,['photo','confirm']);
  assert.deepEqual((await recommend('以后给小车添加串口打印')).methods,['video','confirm']);
  assert.deepEqual((await recommend('小车已经有串口日志')).methods,['video','confirm','serial']);
  await fs.writeFile(path.join(h.root,'main.c'),'void loop(void){printf("%d", speed);}');
  assert.deepEqual((await recommend('小车')).methods,['video','confirm']);
  await fs.writeFile(path.join(h.root,'uart.c'),'int _write(int fd, char *p, int n){HAL_UART_Transmit(&huart, p, n, 20);return n;}');
  assert.deepEqual((await recommend('小车')).methods,['video','confirm','serial']);
  await fs.writeFile(path.join(h.root,'main.c'),'void loop(void){Serial.println(speed);}');
  assert.deepEqual((await recommend('检查小车')).methods,['video','confirm','serial']);
  assert.deepEqual((await recommend('小车不转，不接串口')).methods,['video','confirm','probe']);
});

test('F 环境检查逐项跟随五种观察方式的每一种组合，单独人工确认不需要手机或串口',simTest,async t=>{
  const h=await harness(t),{envCheck}=require('../../desktop/hw/environment.cjs'),all=['video','photo','confirm','probe','serial'];
  const input={...h.config,serial:{port:'COM3',baud:115200},listen:[{port:'COM5',baud:9600,purpose:'电源'}]};
  for (let mask=0;mask<2**all.length;mask++) {
    const methods=all.filter((_,i)=>mask & 1<<i),scans=[],opened=[],phone=[];
    const options={scan:async({serial})=>{scans.push(serial);return {ports:['COM3','COM5'].map(path=>({path})),probes:[],devices:[{vid:'1A86',pid:'7523',ok:false}]};},
      probe:async p=>{opened.push(p);return {received:true};}};
    const deps={getMcp:()=>({extensions:{handlers:()=>({'phone.status':()=>{phone.push(true);return {devices:[{online:true}]};}})}})};
    const {items}=await envCheck(deps,h.workspace,{...input,observe:{methods}},options),keys=new Set(items.map(i=>i.key));
    for (const m of all) assert.equal(keys.has(m),methods.includes(m),methods.join('+')+' / '+m);
    assert.deepEqual(scans,methods.includes('serial')?[true]:methods.includes('probe')?[false]:[]);
    assert.deepEqual(opened,methods.includes('serial')?['COM3','COM5']:[]);
    assert.equal(phone.length,Number(methods.includes('photo') || methods.includes('video')));
    assert.equal(keys.has('driver.ch340'),methods.includes('serial'));
    if (methods.includes('probe')) assert.match(items.find(i=>i.key==='probe').detail,/确认/);
  }
});

test('F 新建工程的观察建议与配置卡两处编辑同步保存，重开后保留无串口方案',simTest,async t=>{
  const h=await harness(t,undefined,[],true),id='observe-card',s=await h.session(id,{observe:undefined});
  try {
    const config={kind:'小车',build:h.config.build,flash:h.config.flash,observe:{methods:['video','confirm'],notes:'镜头要拍到两只前轮'},probe:{tool:'openocd',elf:'Debug/car.axf'}};
    const criteria=[{id:'S1',text:'小车完成转向',how:'录像并填入转向角度'}];
    const recommended=await h.ui['hw.recommendObserve']({workspaceId:h.workspace.id,goal:'小车转向',config});
    const offer=s.call('project_propose',{config,criteria,observe:recommended});
    const card=await eventually(()=>h.events.find(e=>e.value.kind==='proposal')?.value);
    assert.deepEqual(card.observe,{...config.observe,reason:recommended.reason});assert.deepEqual(card.config.observe,config.observe);assert.deepEqual(card.config.probe,config.probe);
    const changed={methods:['confirm'],notes:'量角度后填数'};
    await h.ui['hw.answerProposal']({...card,accept:true,config:{...card.config,observe:changed}});
    assert.deepEqual(decode(await offer).observe,{...changed,reason:changed.notes});assert.deepEqual(s.task.observe,changed);
    const saved=(await h.ui['hw.detectProject']({workspaceId:h.workspace.id})).config;
    assert.deepEqual(saved.observe,changed);assert.deepEqual(saved.probe,config.probe);assert.equal(saved.serial,undefined);
    const env=await h.ui['hw.envCheck']({workspaceId:h.workspace.id});
    assert.ok(!env.items.some(i=>['serial','phone','probe','video','photo'].includes(i.key)));
  } finally {await s.end();}
});

test('F 同一对话改成无串口观察后重开和模型首轮都使用新方案',simTest,async t=>{
  const h=await harness(t),id='reopen-observe';
  const first=await h.session(id);
  assert.deepEqual(first.task.observe.methods,['serial']);await first.end();
  const observe={methods:['confirm'],notes:'请人用量角器填写转向角度'};
  await h.ui['hw.saveProject']({workspaceId:h.workspace.id,config:{...h.config,observe}});
  const next=await h.session(id,{observe:undefined});
  try {assert.deepEqual(next.task.observe,observe);assert.ok((await next.call('serial_open')).isError);}
  finally {await next.end();}
  await h.start(id,()=>reply('请填写实测角度。'),{observe});
  assert.ok((await h.done(id)).done);
  const prompt=h.requests[0].messages.map(m=>m.content).join('\n');
  for (const word of ['capture.video','capture.photo','phone_ask','inputs','probe_read',observe.notes]) assert.ok(prompt.includes(word),word);
});

test('模型首轮保留已选的拍摄工具，附录像的人工请求也能到达手机',simTest,async t=>{
  const h=await harness(t),sent=[],id='video-confirm';
  h.ext.groups.get('__phone__').instance={
    tools:()=>require('../../desktop/phone/requests.cjs').definitions,decision:()=>'allow',
    call:async(name,args)=>{sent.push({name,args});return {content:[{type:'text',text:'手机已答复'}]};},
  };
  const capture={kind:'video',when:'after',target:'屏幕',mustShow:['读数']};
  const ask={title:'请看显示屏',why:'验证显示结果',steps:['操作后录像'],capture};
  await h.start(id,()=>h.requests.length===1?reply('',[body('phone_ask',ask),body('phone_capture',{kind:'video',request:'记录变化'})]):reply('已记录。'),
    {observe:{methods:['video','confirm']}});
  assert.ok((await h.done(id)).done);
  assert.ok(h.requests[0].tools.some(tool=>tool.function.name==='phone_capture'));
  assert.deepEqual(sent.map(({name,args})=>[name,args.capture?.kind || args.kind,args.mode]),[['phone_ask','video','manual'],['phone_capture','video','manual']]);
});

test('F 未指明下载端口的无串口烧录和已有串口租约互斥，释放后可烧录',boardTest,async t=>{
  const h=await harness(t,'oled_addr'),listener=await h.session('occupied'),visual=await h.session('no-port',{observe:{methods:['confirm']}});
  approveSimFlash(h);
  try {
    assert.ok(!(await listener.call('serial_open')).isError);
    const blocked=await visual.call('flash');assert.ok(blocked.isError);assert.match(blocked.content[0].text,/其他任务正在使用硬件/);
    await listener.call('serial_close');assert.ok(decode(await visual.call('flash')).ok);
  } finally {await visual.end();await listener.end();}
});
