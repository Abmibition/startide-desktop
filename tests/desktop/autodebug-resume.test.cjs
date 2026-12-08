const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {Vault}=require('../../desktop/vault.cjs');
const {Workspaces}=require('../../desktop/workspace.cjs');
const {DebugTask}=require('../../desktop/hw/task.cjs');

async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'startide-resume-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const vault=await new Vault(path.join(dir,'vault'),v=>v,v=>v).initialize();
  const workspaces=new Workspaces(vault),root=path.join(dir,'project');
  await fs.mkdir(root);
  const {workspace}=await workspaces.add(root),events=[];
  const task=(id,options={})=>new DebugTask({vault,workspaces,emit:(_name,ev)=>events.push(ev)},
    {workspace,ext:{autodebug:{taskId:id,goal:'本次目标',criteria:[],observe:{methods:['confirm']},...options}}});
  return {vault,workspace,events,task};
}

test('轮次照片保留手机原件，兼容任务相对路径、旧缓存回执和 Windows 文件 URL',async t=>{
  const {task,vault,workspace}=await fixture(t),run=await task('photo-task').init();
  run.deps.data=path.dirname(vault.directory);
  const {Files}=require('../../desktop/phone/files.cjs'),{readRoundPhoto}=require('../../desktop/hw/photos.cjs');
  const {pathToFileURL}=require('node:url');
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGOUAAAAASUVORK5CYII=';
  const original=await new Files(run.deps.data).inline(png);
  const bytes=await fs.readFile(original.path),result={structuredContent:{files:[original]}};
  const [ref]=await run.recordMedia(result);assert.match(ref,/^\.startide\/runs\/photo-task\/.+\.png$/);
  assert.deepEqual(await run.recordMedia(result),[ref]);
  for(const alias of [ref,ref.replaceAll('/','\\'),path.basename(ref),pathToFileURL(path.join(workspace.path,ref)).href]){
    assert.deepEqual(Buffer.from((await readRoundPhoto(run,alias)).data),bytes);
  }
  await assert.rejects(readRoundPhoto(run,original.path),/接收记录/);
  await vault.write('phone-request-abc',{debugTaskId:run.id,answer:{files:[original]}});
  assert.deepEqual(Buffer.from((await readRoundPhoto(run,original.path)).data),bytes);
  await run.close();
});

test('接续时完整保留旧笔记，只给模型最近五轮摘要，新任务自己累计轮次和证据',async t=>{
  const {vault,workspace,task}=await fixture(t);
  const old=await task('source',{goal:'核对 OLED 亮度',criteria:['点亮屏幕','维持亮度','检查温升']}).init();
  await old.updateCriterion({id:'S1',status:'pass',evidence:'屏幕已亮'});
  await old.updateCriterion({id:'S2',status:'fail',evidence:'亮度下降'});
  const note='记录亮度变化。'.repeat(3000)+'旧笔记末尾';
  await old.saveNotes(note);
  const day=new Date(2026,5,15).getTime();
  for (const n of [1,2,3,4,5,6,7,8,9,10,11]) {
    old.newRound({ok:true,summary:'旧编译记录'},{ok:true});
    Object.assign(old.current,{at:day,verdict:'实验结论'+n+'。'+'长'.repeat(800),
      changes:['板子.c','第'+n+'轮.c'],serial:'旧串口原文',photos:['旧照片.jpg']});
    await old.persist();
  }
  await old.close();
  const dir=await old.file(path.join(old.dir,'rounds'));
  // 旧轮次数可能很多，最早的损坏文件也不应影响读取最后几轮。
  await fs.writeFile(path.join(dir,'1.json'),'{');
  const receipt={taskId:old.id,n:11,awaitingObservation:true,observed:['confirm']};
  await vault.update('hw-projects',{},entries=>{entries[workspace.id].activity=receipt;});

  const fresh=await task('next',{continueFrom:old.id,criteria:['本次实测']}).init();
  assert.equal(await fresh.notes(),'接续自上次任务（'+new Date(day).toLocaleDateString('zh-CN')+'）\n\n'+note);
  assert.equal(await old.notes(),note);
  const first=await fresh.prompt();
  assert.match(first,/上次任务摘要[\s\S]*核对 OLED 亮度/);
  for (const n of [7,8,9,10,11]) {assert.ok(first.includes('实验结论'+n+'。'));assert.ok(first.includes('第'+n+'轮.c'));}
  assert.match(first,/未达成的成功标准：维持亮度；检查温升/);
  assert.doesNotMatch(first,/点亮屏幕|旧编译记录|旧串口原文|旧照片|实验结论6。|第6轮\.c|旧笔记末尾|�/);
  assert.ok(Buffer.byteLength(first)<8*1024);
  assert.equal(await fresh.prompt(),'');assert.doesNotMatch(await fresh.prompt(true),/上次任务摘要/);
  assert.deepEqual(fresh.rounds,[]);assert.deepEqual(await fresh.loadRounds(),[]);assert.equal(fresh.evidenceRound(),null);
  assert.deepEqual(fresh.criteria.map(c=>[c.text,c.status]),[['本次实测','untested']]);
  const record=(await vault.read('hw-projects'))[workspace.id];
  assert.deepEqual(record.activity,receipt);assert.equal(record.verifiedMethods,undefined);
  fresh.newRound({ok:true,summary:'本次编译'},{ok:false});assert.equal(fresh.current.n,1);assert.deepEqual(fresh.current.photos,[]);
});

test('支持升级前会话 ID 与任务 ID 不同的记录，编辑或清空的新笔记在重开后保持原样',async t=>{
  const {vault,workspace,task}=await fixture(t);
  const old=task('legacy-run');
  await vault.write('hw-tasks',{[old.id]:workspace.id});
  const date=new Date(2025,3,12).getTime();
  const chat={id:'chat-id',workspaceId:workspace.id,updatedAt:date,messages:[],
    ext:{autodebug:{taskId:old.id,goal:'上次的测量目标',criteria:['旧初稿']}},
    debugRecord:{criteria:[{text:'已测过',status:'pass'},{text:'待测温度',status:'untested'}]}};
  const foreign={...chat,id:'foreign-chat',workspaceId:'other',ext:{autodebug:{taskId:old.id,goal:'其他工作区内容'}}};
  await vault.saveChats({chats:[foreign,chat],order:[foreign.id,chat.id]});
  await old.saveNotes('上次的实验安排');
  const source={continueFrom:old.id},fresh=await task('current',source).init();
  assert.match(await fresh.notes(),/^接续自上次任务（2025\/4\/12）\n\n上次的实验安排$/);
  const prompt=await fresh.prompt();assert.match(prompt,/上次的测量目标/);assert.match(prompt,/待测温度/);
  assert.doesNotMatch(prompt,/已测过|旧初稿|其他工作区内容/);
  await fresh.saveNotes('自己的笔记');
  let reopened=await task('current',source).init();
  assert.equal(await reopened.notes(),'自己的笔记');
  await reopened.saveNotes('');await old.saveNotes('后来又改过的旧笔记');
  reopened=await task('current',source).init();
  assert.equal(await reopened.notes(),'');assert.doesNotMatch(await reopened.prompt(),/后来又改过/);
  const drafted=task('draft',source);await drafted.saveNotes('人先写好的笔记');
  await drafted.init();assert.equal(await drafted.notes(),'人先写好的笔记');
});

test('无来源的旧请求照常运行，非法、同名、未登记或跨工作区的来源会被忽略并说明',async t=>{
  const {vault,task,workspace,events}=await fixture(t);
  await vault.write('hw-tasks',{foreign:'另一工作区',same:workspace.id});
  await task('foreign').saveNotes('不能从这个路径读取');
  await task('unregistered').saveNotes('不能从这个路径读取');
  const legacy=await task('plain').init();assert.equal(await legacy.notes(),'');
  assert.doesNotMatch(await legacy.prompt(),/上次任务/);
  for (const [i,id] of ['../目录','CON',null,'same','foreign','unregistered','constructor'].entries()) {
    const current=await task(id==='same'?'same':'fresh'+i,{continueFrom:id}).init();
    assert.equal(await current.notes(),'');assert.doesNotMatch(await current.prompt(),/上次任务摘要|不能从这个路径读取/);
    assert.ok(events.some(e=>e.taskId===current.id && e.kind==='state' && e.state==='continuationIgnored' && e.detail.includes('已忽略接续请求')));
  }
  assert.equal(events.some(e=>e.taskId===legacy.id && e.kind==='state'),false);
});
