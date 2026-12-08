const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {readOnlyCommand,outsideCommand,dangerOf,normalFlash,reserved}=require('../../desktop/hw/policy.cjs');
const {powerShellQuery}=require('../../desktop/hw/readonly.cjs');
const {isBuildConfig}=require('../../desktop/hw/firmware-guard.cjs');
const {Workspaces}=require('../../desktop/workspace.cjs');

test('调试器的长字宽写入选项和短指令均标记为直接写入，只读查询仍可区分',()=>{
  assert.match(dangerOf('STM32_Programmer_CLI -w64'),/直接写入/);
  for (const width of [8,16,32,64]) {
    assert.match(dangerOf('pyocd commander -c "w'+width+' 0"'),/直接写入/);
    assert.equal(dangerOf('pyocd commander -c "r'+width+' 0"'),'');
  }
});

async function workspace(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hw-policy-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const service=new Workspaces(),context={workspace:{path:root},mode:'full',ext:{autodebug:{taskId:'policy',mode:'semi'}}};
  const decide=(name,args)=>service.decision(service.tools(context).find(t=>t.name===name),args,context);
  return {root,service,context,decide};
}

test('B-1 只读查询只接受无引号的独立参数和 ASCII 选项前缀',async t=>{
  const {context,decide}=await workspace(t);
  const ambiguous=String.raw`"a \" " --version " "b\"`;
  const commands=['rg '+ambiguous,'git diff '+ambiguous,'find . '+ambiguous,'rg "one"two','cat –Wait file','ls —Name','Get-Content "―Name"'];
  assert.deepEqual(commands.filter(readOnlyCommand),[]);
  for (context.ext.autodebug.mode of ['semi','full']) for (const command of commands) {
    context.mode='readonly';assert.equal(await decide('workspace_run',{command}),'deny',command);
  }
  context.mode='full';
  for (const command of commands) assert.equal(await decide('workspace_run',{command}),'deny',command);
  for (const command of ['rg word src','cat src/main.c','git diff -- sample.c']) assert.ok(readOnlyCommand(command),command);
});

test('B-2 路径边界覆盖 Provider、网络路径、数组、根相对路径、盘符和环境驱动器',async t=>{
  const {root,context,decide}=await workspace(t);
  const paths=[String.raw`FileSystem::C:\fixture\sample`,String.raw`FileSystem::\\example.invalid\fixture`,
    String.raw`'FileSystem::\\example.invalid\fixture'`,String.raw`'\\example.invalid\fixture'`,"'//example.invalid/fixture'",
    String.raw`a,..\sample`,String.raw`a,C:\fixture\sample`,String.raw`\fixture\sample`,String.raw`C:..\sample`];
  const commands=[...paths.map(p=>'Get-Content '+p),'Get-ChildItem Env:\\',"ls 'Variable:'"];
  for (const p of paths.filter(p=>!p.startsWith('a,C:'))) assert.equal(powerShellQuery('Get-Content '+p),false,p);
  assert.deepEqual(commands.filter(cmd=>!outsideCommand(cmd,root)),[]);
  for (const command of commands) {
    context.ext.autodebug.mode='full';context.mode='full';assert.equal(await decide('workspace_run',{command}),'deny',command);
    context.ext.autodebug.mode='semi';context.mode='readonly';assert.equal(await decide('workspace_run',{command}),'deny',command);
    context.mode='full';assert.equal(await decide('workspace_run',{command}),'ask',command);
  }
  for (const command of [String.raw`Get-ItemProperty HKLM:\HARDWARE\DEVICEMAP\SERIALCOMM`,'Get-Content src/a.c,src/b.c']) {
    assert.equal(await decide('workspace_run',{command}),'allow',command);assert.ok(readOnlyCommand(command),command);
  }
  assert.equal(outsideCommand('Get-Content C:\\fixture\\notes.txt','C:\\fixture'),false);
  assert.equal(outsideCommand('Get-Content "C:\\fixture\\notes.txt"','C:\\fixture'),true);
  assert.equal(outsideCommand('echo "fixture /elsewhere/notes.txt"',root),true);
  assert.equal(outsideCommand('cat '+root+',copy/notes.txt',root),true);
});

test('B-3 已有 Git 配置时，只读查询也明确关闭文件监视、外部差异和文本转换程序',async t=>{
  const {root,service,context}=await workspace(t);
  const win=process.platform==='win32',bin=path.join(root,'bin'),before=process.env.PATH;
  await fs.mkdir(bin);
  await fs.writeFile(path.join(bin,win?'git.cmd':'git'),win?'@echo %*\r\n':'#!/bin/sh\necho "$@"\n',{mode:0o755});
  process.env.PATH=bin+path.delimiter+before;t.after(()=>{process.env.PATH=before;});
  context.ext.autodebug.mode='full';
  const status=await service.call('workspace_run',{command:'git status --short'},context);
  assert.match(status,/core\.fsmonitor=false .*status --short/);
  const diff=await service.call('workspace_run',{command:'git diff -- example.c'},context);
  assert.match(diff,/diff --no-ext-diff --no-textconv -- example\.c/);
});

test('B-3 调试写入保护覆盖 Git 元数据、嵌套仓库和直接调用入口',async t=>{
  const {root,service,context,decide}=await workspace(t);
  context.ext.autodebug.mode='full';
  const args={path:'.git/config',content:'[core]\n\tbare = false\n'};
  assert.equal(await decide('workspace_write',args),'deny');
  await assert.rejects(service.call('workspace_write',args,context),/Git|受保护/i);
  await assert.rejects(fs.access(path.join(root,'.git/config')),{code:'ENOENT'});
  for (const p of ['.git','lib/.Git/config']) assert.equal(await decide('workspace_write',{...args,path:p}),'deny',p);
  assert.equal(await decide('workspace_write',{...args,path:'.gitignore'}),'allow');
  for (const command of ['git status','git diff']) assert.equal(await decide('workspace_run',{command}),'allow');
  context.ext.autodebug.mode='semi';
  assert.equal(await decide('workspace_run',{command:"Set-Content -Path:'.git/config' fixture"}),'ask');
});

test('B-4 常见烧录参数必须经过固件风险检查，半自动确认，全自动拒绝',async t=>{
  const {context,decide}=await workspace(t);
  const commands=['UV4 -j0 -f board.uvprojx','openocd -f interface/stlink.cfg -c "flash write_image erase app.bin 0x08000000"',
    'openocd -c "flash write_bank 0 app.bin 0"','STM32_Programmer_CLI -c port=SWD --download app.hex','STM32_Programmer_CLI -w=app.hex'];
  const inspected=[];
  context.hwCommands={risk:async(kind,cmd)=>{inspected.push([kind,cmd]);return '需要核对测试固件';}};
  for (const command of commands) {
    context.ext.autodebug.mode='semi';
    const args={command};assert.equal(await decide('workspace_run',args),'ask',command);assert.match(args.purpose,/核对测试固件/);
    context.ext.autodebug.mode='full';assert.equal(await decide('workspace_run',{command}),'deny',command);
  }
  assert.deepEqual(inspected,commands.map(cmd=>['flash',cmd]));
  assert.ok(dangerOf('STM32_Programmer_CLI --erase=all'));
});

test('B-4 半自动完全权限下，命名参数、括号和数组里的构建配置仍需确认',async t=>{
  const {decide}=await workspace(t);
  for (const command of ['Set-Content -Path:platformio.ini abc','Set-Content (Join-Path . Makefile) abc','Set-Content src.c,platformio.ini abc']) {
    assert.equal(await decide('workspace_run',{command}),'ask',command);
  }
  assert.equal(await decide('workspace_run',{command:'Set-Content src.c abc'}),'allow');
});

async function checkQueryApprovals({context,decide},commands) {
  for (const [debug,mode,expected] of [['semi','full','ask'],['semi','workspace','ask'],['semi','readonly','deny'],['full','full','deny']]) {
    context.ext.autodebug.mode=debug;context.mode=mode;
    for (const command of commands) assert.equal(await decide('workspace_run',{command}),expected,command);
  }
}

test('复查 1 原生参数的内嵌引号、尾反斜杠和带空格的引号参数均回到审批',async t=>{
  const fixture=await workspace(t);
  const commands=[`rg 'a" --version "b' src`,`git diff 'a" --stat "b'`,String.raw`rg 'a b\' 'x --version y'`,
    'rg "two words" src',"git diff -- 'two words.c'"];
  for (const command of commands) assert.equal(readOnlyCommand(command),false,command);
  await checkQueryApprovals(fixture,commands);
});

test('复查 2 POSIX 下带反斜杠的父目录、Git 和构建文件名都要确认',{skip:process.platform==='win32'},async t=>{
  const fixture=await workspace(t);
  const paths=[String.raw`.\./.\./fixture.txt`,String.raw`.g\it/config`];
  const commands=['cat '+paths[0],'rg word '+paths[0],'cat '+paths[1]];
  for (const command of commands) {
    assert.equal(readOnlyCommand(command),false,command);
    assert.equal(outsideCommand(command,fixture.root),true,command);
  }
  await checkQueryApprovals(fixture,[...commands,'Set-Content '+paths[1]+' sample',String.raw`Set-Content plat\formio.ini sample`]);
});

test('复查 3 当前用户及具名用户的主目录不属于工作区静态路径',async t=>{
  const fixture=await workspace(t);
  const commands=['ls ~root','cat ~fixture/.bashrc','rg "" ~fixture/src','Get-Content ~fixture/sample'];
  for (const command of commands) {
    assert.equal(readOnlyCommand(command),false,command);
    assert.ok(outsideCommand(command,fixture.root),command);
  }
  await checkQueryApprovals(fixture,commands);
});

test('复查 4 注册表仅放行串口映射查询，用户和系统环境键都要确认',async t=>{
  const fixture=await workspace(t);
  const commands=[String.raw`Get-ItemProperty HKCU:\Environment`,
    String.raw`Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment'`,
    String.raw`Get-ItemProperty HKLM:\SOFTWARE`,String.raw`Get-ItemProperty 'HKLM:\HARDWARE\DEVICEMAP\SERIALCOMM'`];
  for (const command of commands) {
    assert.equal(powerShellQuery(command),false,command);
    assert.ok(outsideCommand(command,fixture.root),command);
  }
  await checkQueryApprovals(fixture,commands);
  assert.ok(powerShellQuery(String.raw`Get-ItemProperty HKLM:\HARDWARE\DEVICEMAP\SERIALCOMM`));
});

test('复查 5 未创建的文件也按规整后的路径保护 Git、调试记录和构建配置',async t=>{
  const {root,context,service,decide}=await workspace(t);
  const gitAndState=['.git./config','.Git /config','lib/child/../.GIT. /new','.startide./project.json',
    'tmp/../.STARTIDE. /notes/new','.startide./runs /new','lib/.startide./project.json'];
  const configs=['Makefile.','sub/../PLATFORMIO.ini ','board. /OPENOCD.cfg.','.cargo. /config.toml. '];
  for (const p of gitAndState) assert.ok(reserved(p),p);
  for (const p of configs) assert.ok(isBuildConfig(p),p);
  for (context.ext.autodebug.mode of ['semi','full']) {
    for (const p of gitAndState) {
      const args={path:p,content:'fixture'};
      assert.equal(await decide('workspace_write',args),'deny',p);
      await assert.rejects(service.call('workspace_write',args,context));
    }
    for (const p of configs) {
      const args={path:p,content:'fixture'};
      assert.equal(await decide('workspace_write',args),context.ext.autodebug.mode==='full'?'deny':'ask',p);
      if (context.ext.autodebug.mode==='full') await assert.rejects(service.call('workspace_write',args,context));
    }
    assert.equal(await decide('workspace_write',{path:'.. /fixture.txt',content:''}),'deny');
  }
  assert.deepEqual(await fs.readdir(root),[]);
});

test('复查 5 命令里的转义、通配符和带尾点的受保护路径交回确认',async t=>{
  const fixture=await workspace(t);
  await checkQueryApprovals(fixture,['Set-Content plat`formio.ini sample','Set-Content .gi`t/config sample',
    'Set-Content .git./config sample','Set-Content .g?t/config sample','Set-Content .startide./project.json sample',
    'Set-Content lib/.startide/project.json sample','Set-Content Makefile. sample','cat .git./config']);
});

test('复查 6 已知烧录动作先过固件检查，未识别的烧录器参数也需人工确认',async t=>{
  const {context,decide,service}=await workspace(t);
  const commands=['avrdude -c usbasp -p m328p -U "flash:w:app.hex"', "avrdude -U 'flash:w:app.hex'",
    'nrfjprog --program app.hex --chiperase','nrfjprog --chiperase','nrfjprog --eraseall','nrfjprog --erasepage 0','nrfjprog --recover','pio run -t upl`oad'];
  const inspected=[];
  context.hwCommands={risk:async(kind,cmd)=>{inspected.push([kind,cmd]);return '核对测试固件';},run:()=>assert.fail('不能执行烧录')};
  for (const command of commands) {
    assert.ok(normalFlash.test(command),command);
    context.ext.autodebug.mode='semi';
    const args={command};
    assert.equal(await decide('workspace_run',args),'ask',command);
    assert.match(args.purpose,/核对测试固件/);
    await assert.rejects(service.call('workspace_run',{command},context),/确认/);
    context.ext.autodebug.mode='full';
    assert.equal(await decide('workspace_run',{command}),'deny',command);
  }
  assert.deepEqual(inspected,commands.map(cmd=>['flash',cmd]));
  context.ext.autodebug.mode='semi';
  const args={command:commands[0]};
  context.hwCommands.run=(kind,cmd,{approvedRisk})=>{
    assert.deepEqual([kind,cmd,approvedRisk],['flash',args.command,'核对测试固件']);
    return '模拟烧录完成';
  };
  assert.equal(await decide('workspace_run',args),'ask');
  assert.equal(await service.call('workspace_run',args,context),'模拟烧录完成');
  for (const command of ['avrdude -U fixture','nrfjprog --fixture','openocd -f probe.txt','pio run -t fixture','make flash','fixture-tool upload image.hex']) {
    context.ext.autodebug.mode='semi';
    assert.equal(await decide('workspace_run',{command}),'ask',command);
    context.ext.autodebug.mode='full';
    assert.equal(await decide('workspace_run',{command}),'deny',command);
  }
});

test('复查 1、5 两个查询入口拒绝未列入白名单的字符、非规范路径和筛选块以外的变量',async t=>{
  const fixture=await workspace(t);
  const operands=['"file"',"'file'",'name`part','wild*','wild?','[abc]','~user','$name','%name%','a;b','a&b',
    'a>b','a<b','a::b','a—b','a／b','file.','name./file','file ','a\tb','a\nb','a\u00a0b','file\n','@file'];
  for (const arg of operands) {
    assert.equal(readOnlyCommand('cat '+arg),false,JSON.stringify(arg));
    assert.equal(powerShellQuery('Get-Content '+arg),false,JSON.stringify(arg));
  }
  await checkQueryApprovals(fixture,operands.map(arg=>'Get-Content '+arg));
  for (const command of ['Get-Content $_.Name','Get-Process | Where-Object { $_.Id -eq $true }','Get-Process || Get-Service',
    'Get-Service | Where-Object Status -eq name.'])
    assert.equal(powerShellQuery(command),false,command);
});

test('路径比较按工作区平台处理大小写、分隔符和目录边界',()=>{
  assert.ok(!outsideCommand('Get-Content C:\\PROJECT\\src\\a.c','c:\\project'));
  assert.ok(outsideCommand('Get-Content C:\\PROJECT2\\a.c','c:\\project'));
  assert.ok(outsideCommand('Get-Content D:/project/a.c','c:\\project'));
  assert.ok(outsideCommand('cat /tmp/PROJECT/a.c','/tmp/project'));
  assert.ok(!outsideCommand('cat /tmp/project/src/a.c','/tmp/project'));
  assert.ok(isBuildConfig('区段/../板子.uvprojx. '));
  assert.ok(reserved('.git/../other'));
});

test('显式操作数的链接、未创建的后缀和构建配置别名在调试入口均受保护',async t=>{
  const fixture=await workspace(t),{root,decide,context,service}=fixture;
  const outside=await fs.mkdtemp(path.join(os.tmpdir(),'hw-policy-external-'));
  t.after(()=>fs.rm(outside,{recursive:true,force:true}));
  await fs.mkdir(path.join(root,'.Git'));
  await fs.symlink(outside,path.join(root,'external'),'junction');
  await fs.symlink(path.join(root,'.Git'),path.join(root,'metadata'),'junction');
  for (const dir of ['external','metadata']) {
    await checkQueryApprovals(fixture,['cat '+dir+'/file']);
    assert.equal(await decide('workspace_read',{path:dir+'/file'}),'deny');
    assert.equal(await decide('workspace_write',{path:dir+'/new',content:'sample'}),'deny');
  }
  await fs.writeFile(path.join(root,'Makefile'),'sample');
  if (process.platform!=='win32') {
    await fs.symlink('Makefile',path.join(root,'build-input'));
    await checkQueryApprovals(fixture,['Set-Content build-input sample']);
    await assert.rejects(service.call('workspace_write',{path:'build-input',content:'sample'},context),/构建/);
  }
  assert.equal(await decide('workspace_run',{command:'Get-Content Makefile'}),'allow');
  context.workspace.path=path.join(root,'.Git');
  assert.equal(await decide('workspace_list',{}),'deny');
  await assert.rejects(service.call('workspace_list',{},context),/Git/);
});

test('POSIX 的尾点兄弟目录保有独立的物理边界',{skip:process.platform==='win32'},async t=>{
  const {root,context,decide}=await workspace(t);
  const board=path.join(root,'board'),sibling=path.join(root,'board.');
  await fs.mkdir(board);await fs.mkdir(sibling);
  await fs.symlink(sibling,path.join(board,'other'));
  context.workspace.path=board;context.ext.autodebug.mode='full';
  assert.equal(await decide('workspace_run',{command:'cat other/sample.txt'}),'deny');
  assert.equal(await decide('workspace_read',{path:'other/sample.txt'}),'deny');
});

test('把未知烧录参数填成已确认的 build 也要确认，普通硬件工程仍可按配置编译',async t=>{
  const {context,decide}=await workspace(t);
  context.hwBuildConfirmed=true;
  for (const command of ['nrfjprog --fixture','pio run -t fixture']) {
    context.hwConfig={build:command};
    context.ext.autodebug.mode='semi';
    assert.equal(await decide('workspace_run',{command}),'ask',command);
    context.ext.autodebug.mode='full';
    assert.equal(await decide('workspace_run',{command}),'deny',command);
  }
  for (const command of ['pio run','cd "board" && idf.py build','UV4 -b "sample board.uvprojx" -j0 -o "build.log"',
    'arduino-cli compile --fqbn "arduino:avr:uno" --output-dir ".startide/arduino-build" "."']) {
    context.hwConfig={build:command};
    assert.equal(await decide('workspace_run',{command}),'allow',command);
  }
});

test('普通带引号的查看命令在半自动确认后仍可执行',async t=>{
  const {context,service,decide}=await workspace(t);
  const args={command:'echo "sample words"'};
  assert.equal(await decide('workspace_run',args),'ask');
  assert.match(await service.call('workspace_run',args,context),/退出码 0[\s\S]*sample words/);
});

test('半自动写入构建配置的确认只适用于当次的实际目标和内容',async t=>{
  const {root,context,service,decide}=await workspace(t);
  const args={path:'Makefile',content:'sample'};
  await assert.rejects(service.call('workspace_write',{...args},context),/确认/);
  assert.equal(await decide('workspace_write',args),'ask');
  assert.match(await service.call('workspace_write',args,context),/已保存/);
  assert.equal(await fs.readFile(path.join(root,'Makefile'),'utf8'),'sample');
  assert.equal(await decide('workspace_write',args),'ask');
  args.content='changed';
  await assert.rejects(service.call('workspace_write',args,context),/确认/);
  assert.equal(await fs.readFile(path.join(root,'Makefile'),'utf8'),'sample');
});

test('跨路 3 半自动子任务按人的答复拒绝或执行工作区烧录，只有执行才记轮',async t=>{
  const {fixture,provider,toolCall,answer}=require('./docteam-fixture.cjs');
  const main={provider:'main',model:'主力'},helper={provider:'worker',model:'助手'};
  const upload='pio run -t upload',simulated='echo simulated-upload',approvals=[];
  let leader=0,child=0;
  const h=await fixture(t,{records:[provider('main','openai'),provider('worker','openai')],withWorkspace:true,onEvent:(name,value,mcp)=>{
    if (name==='toolApproval' && !value.closed) {
      approvals.push(value.args.command);mcp.approve({callId:value.callId,allow:value.args.command===simulated});
    }
  },reply:({body})=>{
    if (body.model===main.model) return ++leader===1?toolCall('agent_run',{model:helper,name:'验证',task:'验证烧录审批'},'delegate'):answer();
    if (++child===1) return toolCall('workspace_run',{command:upload},'decline');
    if (child===2) return toolCall('workspace_run',{command:simulated},'accept');
    return answer('验证结束');
  }});
  await h.api['hw.saveProject']({workspaceId:h.workspace.id,config:{kind:'模拟板',build:'',flash:simulated}});
  await h.run({team:{main,models:[helper],askBeforeHelp:false},autodebug:{taskId:'child-flash',mode:'semi',observe:'serial'}},main.model,{workspaceId:h.workspace.id,permissionMode:'full'});
  const report=h.events.findLast(e=>e.event.subagent?.callId==='delegate').event.tool.subagent;
  assert.deepEqual(approvals,[upload,simulated]);
  assert.deepEqual(report.tools.filter(t=>t.name==='workspace_run').map(t=>t.status),['denied','done']);
  const {rounds}=await h.api['hw.timeline']({taskId:'child-flash'});
  assert.equal(rounds.length,1);assert.equal(rounds[0].flash.ok,true);assert.match(rounds[0].flash.summary,/simulated-upload/);
});
