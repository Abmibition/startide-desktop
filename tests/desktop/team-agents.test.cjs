const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {fixture,provider,answer,toolCall} = require('./docteam-fixture.cjs');
const {repo,needs} = require('./dev-repo.cjs');
const {question,IMAGE_BUDGET} = require('../../desktop/team/helpers.cjs');

const main={provider:'main',model:'主力'}, helper={provider:'worker',model:'助手'};
const records=[provider('main','openai'),provider('worker','openai')];
const config=(maxConcurrent=null,askBeforeHelp=false)=>({main,models:[helper],askBeforeHelp,maxConcurrent});
const args=(name,model=helper)=>({name,model,task:name});
const batch=names=>Response.json({choices:[{message:{tool_calls:names.map(name=>({id:name,type:'function',function:{name:'agent_run',arguments:JSON.stringify(args(name))}}))}}]});
const report=(h,id)=>h.events.filter(e=>e.event.subagent?.callId===id).at(-1).event.tool.subagent;
const childName=body=>body.messages.find(m=>m.role==='user').content;
const openRun=(h,team)=>h.run({team},main.model,{workspaceId:h.workspace?.id,permissionMode:'full'});
const doneReply=text=>Response.json({choices:[{message:{content:text}}],usage:{prompt_tokens:7,completion_tokens:5,cost:0.002}});

for (const limit of [1,2,null]) test('一轮里的派工如实受并发数约束 · '+limit,{timeout:10000},async t=>{
  const names=['一','二','三'],target=limit??names.length,started=Promise.withResolvers(),release=Promise.withResolvers();
  let busy=0,peak=0,leaderCalls=0;
  const h=await fixture(t,{records,reply:async({body})=>{
    if(body.model===main.model) return ++leaderCalls===1?batch(names):answer('汇总');
    assert.ok(!body.tools?.some(tool=>tool.function.name==='agent_run'));
    peak=Math.max(peak,++busy);if(busy===target)started.resolve();
    await release.promise;busy--;
    return doneReply(childName(body)+'完成');
  }});
  const run=openRun(h,config(limit));
  await started.promise;assert.equal(peak,target);release.resolve();await run;
  const results=h.posts.at(-1).body.messages.filter(m=>m.role==='tool');
  assert.deepEqual(results.map(m=>m.tool_call_id),names);
  for(const name of names){
    assert.deepEqual(JSON.parse(results.find(m=>m.tool_call_id===name).content),{summary:name+'完成',changedFiles:[],tests:[]});
    assert.equal(report(h,name).usage.cost,0.002);assert.equal(report(h,name).usage.totalTokens,12);
    assert.equal(report(h,name).status,'done');
  }
  assert.equal(peak,target);assert.equal(h.mcp.teamAgents.runs.size,0);
});

test('同一文件的路径别名串行写入，不同文件可同时写，改动归到实际写入的帮手',{timeout:10000},async t=>{
  const names=['甲','乙','丙'],dest={甲:'out.txt',乙:'dir/../out.txt',丙:'other.txt'};
  let first=true,shared=0,peak=0,different=false;const other=Promise.withResolvers(),same=Promise.withResolvers();
  const h=await fixture(t,{records,withWorkspace:true,reply:({body})=>{
    if(body.model===main.model){if(first){first=false;return batch(names);}return answer('完成');}
    const name=childName(body),steps=body.messages.filter(m=>m.role==='tool');
    if(!steps.length)return toolCall('workspace_read',{path:'seed.txt'},'reused');
    if(steps.length===1){assert.match(steps[0].content,/初始内容/);return toolCall('workspace_write',{path:dest[name],content:name},'reused');}
    return answer(name+'写入完成');
  }});
  await fs.writeFile(path.join(h.workspace.path,'seed.txt'),'初始内容');
  const call=h.workspaces.call.bind(h.workspaces);
  h.workspaces.call=async(name,a,context)=>{
    if(name!=='workspace_write')return call(name,a,context);
    if(a.path==='other.txt'){other.resolve();await same.promise;different=shared===1;return call(name,a,context);}
    peak=Math.max(peak,++shared);same.resolve();await other.promise;
    try{return await call(name,a,context);}finally{shared--;}
  };
  await openRun(h,config());
  assert.equal(peak,1);assert.equal(different,true);
  assert.match(await fs.readFile(path.join(h.workspace.path,'out.txt'),'utf8'),/^[甲乙]$/);
  assert.equal(await fs.readFile(path.join(h.workspace.path,'other.txt'),'utf8'),'丙');
  for(const name of names){
    const r=report(h,name);
    assert.deepEqual(r.report.changedFiles,[path.normalize(dest[name])]);assert.deepEqual(r.tools.map(t=>t.name),['workspace_read','workspace_write']);
    assert.equal(new Set(r.tools.map(t=>t.callId)).size,2);
  }
  assert.ok(!h.events.some(e=>e.event.tool?.name==='workspace_write'),'帮手步骤只在对应卡片里出现');
});

test('单独停止正在请求的帮手与排队帮手，其余照常运行，主力收到全部结果',{timeout:10000},async t=>{
  const active=Promise.withResolvers(),release=Promise.withResolvers(),started=[];let leader=0;
  const h=await fixture(t,{records,reply:async({body,signal})=>{
    if(body.model===main.model)return ++leader===1?batch(['取消','保留','排队']):answer('汇总完成');
    const name=childName(body);started.push(name);
    if(started.length===2)active.resolve();
    if(name==='取消')await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    await release.promise;return answer('保留完成');
  }});
  const run=openRun(h,config(2)),stop=h.api['team.stopAgent'];
  await active.promise;
  assert.deepEqual(await stop({id:'另一个请求',callId:'排队'}),{stopped:false});
  for(const callId of ['排队','取消'])assert.deepEqual(await stop({id:'run-0',callId}),{stopped:true});
  release.resolve();await run;
  assert.deepEqual(started.sort(),['保留','取消'].sort());assert.equal(report(h,'保留').status,'done');
  assert.equal(report(h,'排队').status,'stopped');assert.equal(report(h,'取消').status,'stopped');
  assert.deepEqual(await stop({id:'run-0',callId:'取消'}),{stopped:false});
});

test('派工和子工具审批显示帮手身份，同名服务商调用可分别批准、停止或拒绝',{timeout:10000},async t=>{
  const waiting=Promise.withResolvers(),approvals=[];let leader=0;
  const h=await fixture(t,{records,withWorkspace:true,onEvent:(event,value,mcp)=>{
    if(event!=='toolApproval'||value.closed)return;
    approvals.push(value);
    if(value.name==='agent_run')mcp.approve({callId:value.callId,allow:value.subagent.name!=='拒派'});
    if(approvals.filter(v=>v.name==='workspace_write').length===2)waiting.resolve();
  },reply:({body})=>{
    if(body.model===main.model)return ++leader===1?batch(['停止','批准','拒派']):answer('全部交回');
    if(body.messages.at(-1).role==='tool')return answer('已保存');
    return toolCall('workspace_write',{path:childName(body)+'.txt',content:'ok'},'服务商重复的编号');
  }});
  const run=h.run({team:config(null,true)},main.model,{workspaceId:h.workspace.id,permissionMode:'ask'});
  await waiting.promise;
  const writes=approvals.filter(a=>a.name==='workspace_write');
  assert.equal(new Set(writes.map(x=>x.callId)).size,2);
  for(const a of approvals){assert.equal(a.requestId,'run-0');assert.ok(a.server.includes(a.subagent.name));assert.deepEqual(a.subagent.model,helper);}
  assert.deepEqual(await h.api['team.stopAgent']({id:'run-0',callId:'停止'}),{stopped:true});
  h.mcp.approve({callId:writes.find(x=>x.subagent.callId==='批准').callId,allow:true});
  await run;
  assert.equal(report(h,'停止').status,'stopped');assert.equal(report(h,'拒派').status,'error');
  assert.equal(h.mcp.approvals.size,0);assert.deepEqual(await fs.readdir(h.workspace.path),['批准.txt']);
});

test('父任务取消时也终止派工确认和排队，清掉全部占位',{timeout:10000},async t=>{
  const gate=Promise.withResolvers(),end=Promise.withResolvers();
  const h=await fixture(t,{records,onEvent:(name,e)=>{
    if(name==='toolApproval'&&!e.closed)gate.resolve();
    if(name==='stream'&&e.error)end.resolve(e.error);
  },reply:()=>batch(['甲','乙'])});
  await h.ai.start({id:'parent',chatId:'chat',provider:'main',body:{model:main.model,messages:[{role:'user',content:'执行'}]},ext:{team:config(1,true)}});
  await gate.promise;h.ai.cancel({id:'parent'});
  assert.match(await end.promise,/已停止/);assert.equal(h.mcp.approvals.size,0);assert.equal(h.mcp.teamAgents.runs.size,0);
  assert.deepEqual(['甲','乙'].map(n=>report(h,n).status),['stopped','stopped']);assert.equal(h.posts.length,1);
});

test('可指派主力自身，独立历史中伪造的递归派工不可执行',async t=>{
  const team={main,models:[],askBeforeHelp:false};let turns=0;
  const h=await fixture(t,{records,reply:({body})=>{
    turns++;
    if(turns===1)return toolCall('agent_run',args('自己核对',main),'a');
    if(turns===2){assert.ok(!body.tools?.some(t=>t.function.name==='agent_run'));return toolCall('agent_run',args('递归',main),'nested');}
    if(turns===3){assert.match(body.messages.at(-1).content,/不可用/);return answer('独立核对完成');}
    return answer('核对完成');
  }});
  await openRun(h,team);assert.equal(turns,4);
  assert.ok(!h.events.some(e=>e.event.subagent?.callId==='nested'));
});

test('接入跨轮复用派工编号也各自成卡，回给模型的仍是原编号',async t=>{
  let leader=0;
  const h=await fixture(t,{records,reply:({body})=>{
    if(body.model!==main.model)return answer(childName(body)+'完毕');
    leader++;
    if(leader<=2)return toolCall('agent_run',args(leader===1?'第一份':'第二份'),'重复');
    const results=body.messages.filter(m=>m.role==='tool');
    assert.deepEqual(results.map(r=>r.tool_call_id),['重复','重复']);
    return answer('收到两份结果');
  }});
  await openRun(h,config());
  const cards=h.events.filter(e=>e.event.subagent?.status==='done').map(e=>e.event.subagent);
  assert.deepEqual(cards.map(c=>c.name),['第一份','第二份']);
  assert.equal(new Set(cards.map(c=>c.callId)).size,2);
});

test('子任务在调试工作区实际运行命令、收集间接改动并遵守烧录保护',{timeout:12000},async t=>{
  let leader=0,child=0;const flashApprovals=[];
  const command=process.platform==='win32'?"Set-Content checked.txt 'ok'; Get-Content checked.txt":"printf ok > checked.txt && cat checked.txt";
  const h=await fixture(t,{records,withWorkspace:true,onEvent:(event,a,mcp)=>{
    if(event==='toolApproval'&&!a.closed){
      const flashing=a.name==='workspace_run' && a.args.command==='pio run -t upload';
      if(flashing)flashApprovals.push(a);
      mcp.approve({callId:a.callId,allow:!flashing});
    }
  },reply:({body})=>{
    if(body.model===main.model)return ++leader===1?batch(['验证']):answer('汇总');
    child++;
    if(child===1)return toolCall('workspace_run',{command,purpose:'写入并核对测试结果'},'test');
    if(child===2){assert.match(body.messages.at(-1).content,/退出码 0[\s\S]*ok/);return toolCall('workspace_run',{command:'pio run -t upload'},'flash');}
    if(child===3){assert.match(body.messages.at(-1).content,/用户拒绝/);return toolCall('build',{},'build');}
    assert.doesNotMatch(body.messages.at(-1).content,/硬件工具只能用于当前调试任务/);return answer('验证通过，烧录未执行');
  }});
  await h.run({team:config(),autodebug:{taskId:'sim',mode:'semi',goal:'验证',observe:'serial',hoursLimit:null}},main.model,{workspaceId:h.workspace.id,permissionMode:'full'});
  const r=report(h,'验证');
  assert.equal(r.status,'done');assert.equal(flashApprovals.length,1);assert.equal(flashApprovals[0].subagent.name,'验证');
  assert.equal(await fs.readFile(path.join(h.workspace.path,'checked.txt'),'utf8'),process.platform==='win32'?'ok\r\n':'ok');
  assert.ok(r.report.changedFiles.includes('checked.txt'));assert.equal(r.report.tests[0].command,command);assert.equal(r.report.tests[0].ok,true);
  assert.equal(r.tools.find(t=>t.args.command==='pio run -t upload').status,'denied');
});

test('只读权限不能通过派工写文件；有进展超过一百轮，无进展依原规则停止',{timeout:15000},async t=>{
  let leader=0,child=0;
  const h=await fixture(t,{records,withWorkspace:true,reply:({body})=>{
    if(body.model===main.model)return ++leader===1?batch(['读取']):answer('已结束');
    child++;if(child===1)return toolCall('workspace_write',{path:'blocked.txt',content:'x'});
    return toolCall('workspace_search',{query:child<=101?'词'+child:'相同',path:'.'});
  }});
  await h.run({team:config()},main.model,{workspaceId:h.workspace.id,permissionMode:'readonly'});
  const r=report(h,'读取');
  assert.equal(r.tools[0].status,'denied');assert.ok(child>110);assert.equal(r.status,'error');assert.match(r.report.summary,/没有得到新结果/);
  await assert.rejects(fs.access(path.join(h.workspace.path,'blocked.txt')));
});

test('新上传尚未存盘的图片可用附件 id 派给视觉模型，文字主力和文字帮手只看见文件名',async t=>{
  const url='data:image/png;base64,iVBORw0KGgo=',textModel={provider:'worker',model:'文字'};
  const h=await fixture(t,{records:[records[0],provider('worker','openai',{modelSettings:{文字:{vision:false,tools:false},助手:{vision:true,tools:false}}})],reply:({body,raw})=>{
    if(body.model===main.model){
      assert.ok(!raw.includes('iVBORw0'));if(body.messages.at(-1).role==='tool')return answer('已完成');
      return Response.json({choices:[{message:{tool_calls:[helper,textModel].map((m,i)=>({id:'照片'+i,type:'function',function:{name:'agent_run',arguments:JSON.stringify({...args('核对',m),files:i?[]:['上传图片']})}}))}}]});
    }
    assert.equal(raw.includes('iVBORw0'),body.model===helper.model);
    assert.ok(!body.tools?.length);return answer('完成');
  }});
  await h.run({team:{...config(),models:[helper,textModel]},teamImages:[{id:'上传图片',name:'波形.png',data:url}]},main.model);
  assert.equal(h.posts.length,4);assert.match(h.posts[0].raw,/波形.png/);assert.deepEqual(['照片0','照片1'].map(n=>report(h,n).status),['done','done']);
});

test('读取工作区真图片仍走原审批，主力只收到帮手的文字报告',async t=>{
  let lead=0,turn=0;
  const h=await fixture(t,{records,withWorkspace:true,onEvent:(name,a,mcp)=>{
    if(name==='toolApproval'&&!a.closed){assert.equal(a.name,'workspace_read');assert.equal(a.subagent.name,'看图');mcp.approve({callId:a.callId,allow:true});}
  },reply:({body,raw})=>{
    if(body.model===main.model){
      assert.ok(!raw.includes('iVBORw0'));lead++;
      if(lead===1)return batch(['看图']);
      if(lead===2)return batch(['独立核对']);
      return answer('检查完毕');
    }
    if(raw.includes('独立核对'))return answer(raw.includes('iVBORw0')?'收到上一个帮手的图片':'只收到本次指令');
    if(++turn===1)return toolCall('workspace_read',{path:'photo.png'});
    assert.equal(body.messages.at(-1).content[1].image_url.url,'data:image/png;base64,iVBORw0KGgo=');return answer('已检查图片');
  }});
  await fs.writeFile(path.join(h.workspace.path,'photo.png'),Buffer.from('iVBORw0KGgo=','base64'));
  await h.run({team:config()},main.model,{workspaceId:h.workspace.id,permissionMode:'ask'});
  assert.equal(report(h,'看图').report.summary,'已检查图片');
  assert.equal(report(h,'独立核对').report.summary,'只收到本次指令');
});

test('只按图片编号或直接传原图派工也计入 12 MB，同一张原图的别名只算一次',async()=>{
  const prefix='data:image/png;base64,',a=prefix+'A'.repeat(IMAGE_BUDGET/2),b=prefix+'B'.repeat(IMAGE_BUDGET/2);
  const context={teamImages:new Map([['图片-A',a],['副本',a],['图片-B',b]])};
  const ask=files=>question(null,context,{task:'比对',files},true);
  assert.equal((await ask(['图片-A','副本',a])).user.content.length,2);
  for(const files of [['图片-A','图片-B'],['图片-A',b],[a,b]]) await assert.rejects(ask(files),/分批分派/);
});

test('首次上传的图片超过缓存张数时仍可开跑，告知主力的编号都在缓存中',async t=>{
  const teamImages=Array.from({length:25},(_,i)=>({id:'编号-'+i,name:'照片-'+i+'.png',data:'data:image/png;base64,'+Buffer.from('图'+i).toString('base64')}));
  const h=await fixture(t,{records,reply:()=>answer('开始核对')});
  await h.run({team:config(),teamImages},main.model);
  const text=h.posts[0].body.messages.findLast(m=>m.role==='user').content;
  assert.ok(!text.includes('"编号-0"') && text.includes('"编号-1"') && text.includes('"编号-24"'));
});

test('主力按编号和省略 files 指派同一批超额照片时，两个帮手都在请求模型前返回原因',async t=>{
  let turn=0;
  const h=await fixture(t,{records,reply:({body})=>{
    if(body.model!==main.model)return answer('意外收到图片');
    if(++turn===1)return toolCall('phone_capture',{request:'两张读数'},'capture');
    if(turn===2)return Response.json({choices:[{message:{tool_calls:['按编号','最近'].map((id,i)=>({
      id,type:'function',function:{name:'agent_run',arguments:JSON.stringify({...args(id),...(!i&&{files:['图片-capture-1','图片-capture-2']})})},
    }))}}]});
    return answer('已收到派工结果');
  }});
  h.extensions.groups.get('__phone__').instance={
    tools:()=>[{name:'phone_capture'}],decision:()=>'allow',
    call:()=>({content:['A','B'].map(c=>({type:'image',mimeType:'image/png',data:c.repeat(IMAGE_BUDGET/2)}))}),
  };
  await openRun(h,config());
  for(const id of ['按编号','最近']){assert.equal(report(h,id).status,'error');assert.match(report(h,id).report.summary,/分批分派/);}
  assert.ok(h.posts.every(p=>p.body.model===main.model));
});

test('同一派工既查历史又引用缓存图时，读盘期间的并发淘汰不改变已选原图',async()=>{
  const url='data:image/png;base64,YQ==',images=new Map([['图片-A',url]]);
  const reading=Promise.withResolvers(),loaded=Promise.withResolvers();
  const vault={transaction:work=>work(),read:async()=>{reading.resolve();await loaded.promise;return {items:[]};}};
  const pending=question(vault,{teamImages:images,chatId:'chat'},{task:'核对',files:['图片-A','说明.txt']},true);
  await reading.promise;images.delete('图片-A');loaded.resolve();
  const {user}=await pending;
  assert.ok(Array.isArray(user.content) && user.content.some(part=>part.image_url?.url===url));
});

test('连续采图按数量和总字节淘汰旧图，超大单图不分配编号',async t=>{
  const shots=['small','A','B','C','D','large','again'];
  let turn=0,images,afterSmall,afterLarge;
  const h=await fixture(t,{records,reply:({body})=>{
    if(turn===1)afterSmall=[!!images.get('图片-small-1'),!!images.get('图片-small-25')];
    if(shots[turn-1]==='large')afterLarge=body.messages.at(-1).content;
    const name=shots[turn++];
    return name?toolCall('phone_capture',{request:name},name==='again'?'small':name):answer('采图完成');
  }});
  h.extensions.groups.get('__phone__').instance={
    tools:()=>[{name:'phone_capture'}],decision:()=>'allow',
    call:(_name,{request},{context})=>{
      images=context.teamImages;
      const data=request==='small'?Array.from({length:25},(_,i)=>Buffer.from('图'+i).toString('base64')):
        [request==='again'?'QUJD':request==='large'?'Z'.repeat(IMAGE_BUDGET):request.repeat(9_000_000)];
      return {content:data.map(data=>({type:'image',mimeType:'image/png',data}))};
    },
  };
  await openRun(h,config());
  assert.deepEqual(afterSmall,[false,true]);
  assert.deepEqual(['A','B','C','D','large'].map(n=>!!images.get('图片-'+n+'-1')),[false,true,true,true,false]);
  assert.equal(images.get('图片-small-1'),undefined,'服务商复用调用编号时，淘汰的旧编号不能指向新图');
  assert.doesNotMatch(afterLarge,/图片-large-1/);assert.match(afterLarge,/过大|过长|超过/);
});

test('只支持图文的视觉接入可在拒绝工具后完成同一份看图任务',async t=>{
  let sent=false,sawImage=false,approved=0;
  const data='data:image/png;base64,iVBORw0KGgo=';
  const h=await fixture(t,{records,withWorkspace:true,onEvent:(event,a,mcp)=>{
    if(event==='toolApproval'&&!a.closed){assert.equal(a.name,'workspace_read');assert.equal(a.subagent.name,'读图');approved++;mcp.approve({callId:a.callId,allow:true});}
  },reply:({body})=>{
    if(body.model===main.model){
      if(sent)return answer('收到');sent=true;
      return toolCall('agent_run',{...args('读图'),files:['灯.png']},'读图');
    }
    if(body.tools?.length)return Response.json({error:{message:'This model does not support tools'}},{status:400});
    sawImage=body.messages.some(m=>Array.isArray(m.content)&&m.content.some(p=>p.image_url?.url===data));
    return answer('从原图读到红灯');
  }});
  await fs.writeFile(path.join(h.workspace.path,'灯.png'),Buffer.from(data.split(',')[1],'base64'));
  await h.run({team:config()},main.model,{workspaceId:h.workspace.id,permissionMode:'ask'});
  assert.equal(approved,1);
  assert.equal(sawImage,true);assert.equal(report(h,'读图').report.summary,'从原图读到红灯');
  assert.ok(!h.posts.filter(p=>p.body.model===main.model).some(p=>p.raw.includes('base64')));
});

test('Claude Code 主力和帮手都只生成下一步决策，实际写入仍经过 StarTide 的权限与文件锁',async t=>{
  const leader={provider:'main',model:'claude-main'},worker={provider:'worker',model:'claude-vision'};
  const h=await fixture(t,{withWorkspace:true,records:[provider('main','anthropic',{engine:'claude-code'}),provider('worker','anthropic',{engine:'claude-code'})],reply:()=>{throw new Error('官方接入不能走普通 HTTP');}});
  h.ai.native={runtime:{resolve:async()=>'fixture-cli'},directory:h.data,run:()=>{throw new Error('不能交给内置工具');}};
  let mainTurn=0,childTurn=0;
  h.ai.nativeExec=async(_exe,argv,{input:wire})=>{
    assert.equal(argv[argv.indexOf('--tools')+1],'');assert.ok(argv.includes('--strict-mcp-config'));assert.ok(argv.includes('--no-session-persistence'));
    let content='',calls=[];
    if(argv[argv.indexOf('--model')+1]==='claude-main'){
      assert.match(wire,/已选模型/);assert.match(wire,/上轮工具摘要/);
      if(++mainTurn===1)calls=[{name:'agent_run',args:args('核对',worker)}];else content='已汇总';
    }else{
      assert.ok(!wire.includes('"agent_run"'));assert.match(wire,/workspace_write/);
      if(++childTurn===1)calls=[{name:'workspace_write',args:{path:'禁止写.txt',content:'请核对'}}];
      else{assert.match(wire,/当前权限模式阻止/);content='只读权限，报告已交回';}
    }
    return {ok:true,stdout:JSON.stringify({type:'result',total_cost_usd:0.003,usage:{input_tokens:2,output_tokens:3},result:JSON.stringify({content,calls})})};
  };
  await h.run({team:{main:leader,models:[worker]}},leader.model,{workspaceId:h.workspace.id,permissionMode:'readonly',rebuildMessages:[{role:'user',content:'上轮工具摘要'}]});
  assert.equal(mainTurn,2);assert.equal(childTurn,2);assert.equal(h.posts.length,0);
  const workerReceipt=h.events.find(e=>e.event.subagent?.status==='done').event.tool.subagent.usage;
  assert.equal(workerReceipt.cost,0.006);assert.equal(workerReceipt.currency,'USD');assert.equal(workerReceipt.totalTokens,10);
  await assert.rejects(fs.access(path.join(h.workspace.path,'禁止写.txt')));
});

test('两个帮手读到同一旧版本时，后写者须重读再合并，双方改动均保留',{timeout:10000},async t=>{
  let leader=0,reads=0;const bothRead=Promise.withResolvers();
  const h=await fixture(t,{records,withWorkspace:true,reply:async({body})=>{
    if(body.model===main.model)return ++leader===1?batch(['甲','乙']):answer('均已合并');
    const name=childName(body),tools=body.messages.filter(m=>m.role==='tool'),last=tools.at(-1);
    if(!last||last.content.includes('重新读取'))return toolCall('workspace_read',{path:'shared.txt'});
    if(last.content.startsWith('已保存'))return answer('已合并');
    if(tools.length===1){if(++reads===2)bothRead.resolve();await bothRead.promise;}
    return toolCall('workspace_write',{path:'shared.txt',content:last.content+name});
  }});
  await fs.writeFile(path.join(h.workspace.path,'shared.txt'),'原文');
  await openRun(h,config());
  assert.match(await fs.readFile(path.join(h.workspace.path,'shared.txt'),'utf8'),/^原文(?:甲乙|乙甲)$/);
  const tools=['甲','乙'].flatMap(name=>report(h,name).tools);
  assert.equal(tools.filter(t=>t.name==='workspace_write'&&t.status==='error').length,1);
  assert.equal(tools.filter(t=>t.name==='workspace_write'&&t.status==='done').length,2);
});

test('文字主力从手机工具取得图片编号，原图只随 agent_run 发给所选的视觉帮手',async t=>{
  const data='iVBORw0KGgo=';let leader=0;
  const h=await fixture(t,{records,reply:({body,raw})=>{
    if(body.model===main.model){
      leader++;assert.ok(!raw.includes(data));
      if(leader===1)return toolCall('phone_capture',{request:'拍下接线',kind:'photo'},'capture');
      if(leader===2){assert.match(body.messages.at(-1).content,/图片-capture-1/);return toolCall('agent_run',{...args('读照片'),files:['图片-capture-1']},'vision');}
      return answer('已核对接线');
    }
    assert.match(raw,/iVBORw0/);return answer('照片中接线吻合');
  }});
  h.extensions.groups.get('__phone__').instance={
    tools:()=>[{name:'phone_capture'}],decision:()=>'allow',
    call:(_name,_args,{context})=>({content:[{type:'text',text:'照片已收到'},...(context.computerVision?[{type:'image',mimeType:'image/png',data}]:[])]}),
  };
  await openRun(h,config());assert.equal(report(h,'vision').report.summary,'照片中接线吻合');
});

function fastReconnect(t) {
  const waits=[],timer=global.setTimeout;
  t.mock.method(global,'setTimeout',(fn,ms,...a)=>{
    if(ms>=1000 && ms<=120000){waits.push(ms);return timer(fn,0,...a);}
    return timer(fn,ms,...a);
  });
  return waits;
}
for (const limited of ['主力','并发帮手','调试帮手']) test(limited+'连续收到相同 429 后退避恢复，已完成的派工只执行一次',async t=>{
  const names=['核对','验证'],attempts=new Map();
  const h=await fixture(t,{records,withWorkspace:limited==='调试帮手',reply:({body})=>{
    const leader=body.model===main.model;
    if(leader && !body.messages.some(m=>m.role==='tool'))return batch(names);
    const key=leader?'主力':childName(body),n=(attempts.get(key)||0)+1;attempts.set(key,n);
    if(leader===(limited==='主力') && n<=3)return Response.json({error:{message:'同一接入限流'}},{status:429,headers:{'retry-after':'4'}});
    return answer(key+'完成');
  }});
  const waits=fastReconnect(t);
  const autodebug=limited==='调试帮手'?{taskId:'重连',mode:'semi',observe:'serial',hoursLimit:null}:undefined;
  await h.run({team:config(),autodebug},main.model,{workspaceId:h.workspace?.id});
  for(const name of names){assert.equal(report(h,name).status,'done');assert.equal(attempts.get(name),limited==='主力'?1:4);}
  assert.equal(attempts.get('主力'),limited==='主力'?4:1);
  assert.deepEqual([...new Set(waits)],[4000,6000,12000]);
});

test('协作重连有新输出可超过十次，持续相同 503 到退避上限后交回错误',async t=>{
  let partial=0,waits;
  const h=await fixture(t,{records,reply:({body})=>{
    if(body.model===main.model)return body.messages.at(-1).role==='tool'?answer('收到报告'):batch(['恢复','持续失败']);
    if(childName(body)==='持续失败'){
      if(waits.filter(ms=>ms===60000).length>1)return answer('仍在空转');
      return Response.json({error:{message:'服务暂不可用'}},{status:503});
    }
    if(++partial>14)return answer('恢复成功');
    const delta={content:'读到第 '+Math.ceil(partial/2)+' 段'};
    return new Response('data: '+JSON.stringify({choices:[{delta}]})+'\n\n',{headers:{'content-type':'text/event-stream'}});
  }});
  waits=fastReconnect(t);
  await openRun(h,config(1));
  assert.equal(report(h,'恢复').report.summary,'恢复成功');assert.equal(partial,15);
  assert.equal(report(h,'持续失败').status,'error');assert.match(report(h,'持续失败').report.summary,/503/);
  assert.ok(waits.includes(60000));
});

test('并发文字帮手报告的手机图片编号各自可回传，视觉帮手能按编号和最近一组取原图',async t=>{
  const viewer={provider:'worker',model:'视觉'},photos={甲:'aW1hZ2VB',乙:'aW1hZ2VC'},received={};
  const refs=[],visualCalls=choices=>Response.json({choices:[{message:{tool_calls:choices.map(([name,ref])=>({
    id:name,type:'function',function:{name:'agent_run',arguments:JSON.stringify({...args(name,viewer),...(ref?{files:[ref]}:{})})},
  }))}}]});
  const h=await fixture(t,{records:[records[0],provider('worker','openai',{modelSettings:{助手:{vision:false},视觉:{vision:true}}})],reply:({body,raw})=>{
    if(body.model===viewer.model){
      const user=body.messages.find(m=>m.role==='user'),parts=Array.isArray(user.content)?user.content:[];
      const name=String(parts[0]?.text||user.content).split('\n')[0];
      received[name]=parts.find(p=>p.image_url)?.image_url.url;return answer('已核对');
    }
    for(const data of Object.values(photos))assert.ok(!raw.includes(data),'文字模型只能收到编号');
    const last=body.messages.at(-1);
    if(body.model===main.model){
      if(last.role!=='tool')return batch(['甲','乙']);
      if(last.tool_call_id==='乙'){
        for(const m of body.messages.filter(m=>m.role==='tool'))refs.push(JSON.parse(m.content).summary);
        return visualCalls([['看甲',refs[0]],['看乙',refs[1]],['最近']]);
      }
      return answer('已汇总');
    }
    if(last.role==='tool')return answer(last.content.match(/图片编号：(\S+)/)[1]);
    const name=childName(body);return toolCall(name==='甲'?'phone_capture':'phone_ask',{request:name},'capture');
  }});
  h.extensions.groups.get('__phone__').instance={
    tools:()=>[{name:'phone_ask'},{name:'phone_capture'}],decision:()=>'allow',
    call:(_name,{request},{context})=>({content:[{type:'text',text:'照片已收到'},...(context.computerVision?[{type:'image',mimeType:'image/png',data:photos[request]}]:[])]}),
  };
  await openRun(h,{...config(),models:[helper,viewer]});
  assert.deepEqual([received.看甲,received.看乙],Object.values(photos).map(data=>'data:image/png;base64,'+data));
  assert.equal(new Set(refs).size,2);assert.ok([received.看甲,received.看乙].includes(received.最近));
});

test('帮手完成、拒绝或停止时只发一致的终态卡片',async t=>{
  const h=await fixture(t,{records,onEvent:(event,a,mcp)=>{
    if(event==='toolApproval'&&!a.closed)mcp.approve({callId:a.callId,allow:a.subagent.name!=='拒绝'});
  },reply:({body})=>{
    if(body.model===main.model)return body.messages.at(-1).role==='tool'?answer('结束'):batch(['完成','拒绝','停止']);
    if(childName(body)==='停止')h.mcp.teamAgents.stop({id:'run-0',callId:'停止'});
    return answer('核对完成');
  }});
  await openRun(h,config(null,true));
  for(const [name,status] of [['完成','done'],['拒绝','error'],['停止','stopped']]){
    const cards=h.events.map(e=>e.event).filter(e=>e.subagent?.callId===name&&e.tool);
    assert.equal(cards.at(-1).subagent.status,status);
    assert.deepEqual(cards.filter(e=>['done','error','denied','canceled'].includes(e.tool.status)).map(e=>e.subagent.status),[status]);
  }
});

test('同一帮手写完即烧录，两种入口的轮次都包含当时的改动',{skip:needs('sim/board/fake_flash.py')},async t=>{
  const sim=path.join(repo,'sim/board/fake_flash.py'),build='python3 "'+sim+'" build .',flash='python3 "'+sim+'" flash .';
  const steps=[['workspace_write',{path:'config.h',content:'#define LED 1\n'}],['flash',{}],
    ['workspace_write',{path:'led.c',content:'int led = 1;'}],['workspace_run',{command:build}],
    ['workspace_write',{path:'main.c',content:'int main(void) { return 0; }'}],['workspace_run',{command:flash}]];
  const approvals=[];
  const h=await fixture(t,{records,withWorkspace:true,onEvent:(event,a,mcp)=>{
    if(event==='toolApproval'&&!a.closed){approvals.push(a.name);mcp.approve({callId:a.callId,allow:true});}
  },reply:({body})=>{
    if(body.model===main.model)return body.messages.some(m=>m.role==='tool')?answer('汇总'):batch(['改动并验证']);
    const n=body.messages.filter(m=>m.role==='tool').length;
    return n<steps.length?toolCall(...steps[n]):answer('完成两轮模拟烧录');
  }});
  const previous=process.env.STARTIDE_SIM_RUN;process.env.STARTIDE_SIM_RUN=path.join(h.data,'sim');
  t.after(()=>{if(previous===undefined)delete process.env.STARTIDE_SIM_RUN;else process.env.STARTIDE_SIM_RUN=previous;});
  await h.api['hw.saveProject']({workspaceId:h.workspace.id,config:{kind:'虚拟板',build,flash}});
  const taskId='帮手烧录';
  await h.run({team:config(),autodebug:{taskId,mode:'semi',observe:'serial',hoursLimit:null}},main.model,{workspaceId:h.workspace.id,permissionMode:'full'});
  const {rounds}=await h.api['hw.timeline']({taskId});
  assert.deepEqual(approvals,['flash','workspace_run']);
  assert.deepEqual(rounds.map(r=>r.flash.ok),[true,true]);assert.ok(rounds[1].build.ok);
  assert.deepEqual(rounds.map(r=>r.changes.sort()),[['config.h'],['led.c','main.c']]);
});
