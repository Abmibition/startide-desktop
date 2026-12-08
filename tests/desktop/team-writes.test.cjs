const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {fixture} = require('./docteam-fixture.cjs');

const fileTool={serverId:'__workspace__',name:'workspace_write'};
const commandTool={serverId:'__workspace__',name:'workspace_run'};
const signal=new AbortController().signal;
const ok={content:[{type:'text',text:'已完成'}]};

test('自动化按实际脚本持有写锁并追踪改动，即使参数里另有只读命令',async t=>{
  const h=await fixture(t,{withWorkspace:true}), writes=h.mcp.writes;
  const agent={files:new Set(),readFiles:new Map()};
  let locked;
  await writes.run({serverId:'__computer__',name:'computer_automation'},{command:'pwd',script:"Set-Content out.txt 'x'"},
    {workspace:h.workspace,mode:'full'},signal,agent,async()=>{
      locked=writes.queue.active.size===1;
      await fs.writeFile(path.join(h.workspace.path,'out.txt'),'x');
      return ok;
    },h.workspaces);
  assert.deepEqual({locked,files:[...agent.files]},{locked:true,files:['out.txt']});
});

for (const [name,useRootAlias,filePath] of [
  ['工作区根目录别名',true,()=>'out.txt'],
  ['工作区内指向外部的联接',false,()=>path.join('引用','out.txt')],
  ['同时经过根目录别名和内部联接的绝对路径',true,linkedRoot=>path.join(linkedRoot,'引用','out.txt')],
  ['工作区命令可沿联接触及的真实路径',false,(_linkedRoot,outside)=>path.join(outside,'out.txt')],
]) {
  test(name+'的文件写入与工作区命令互斥',async t=>{
    const h=await fixture(t,{withWorkspace:true}),root=h.workspace.path,writes=h.mcp.writes;
    const linkedRoot=path.join(h.data,'工作区别名'),outside=path.join(h.data,'资料');
    await fs.mkdir(outside);
    await fs.symlink(root,linkedRoot,'junction');
    await fs.symlink(outside,path.join(root,'引用'),'junction');
    const context={workspace:{path:useRootAlias?linkedRoot:root},mode:'full'};
    const file=filePath(linkedRoot,outside);
    const held=Promise.withResolvers(),release=Promise.withResolvers();
    const write=writes.run(fileTool,{path:file,content:'x'},context,signal,null,async()=>{
      held.resolve();await release.promise;return ok;
    },h.workspaces);
    await held.promise;
    // 在队列作出准入决定时释放第一把锁，磁盘快慢不会改变测试先后顺序。
    const admitted=Promise.withResolvers(),canStart=writes.queue.canStart;
    t.mock.method(writes.queue,'canStart',(...args)=>{
      const allowed=canStart(...args);admitted.resolve(allowed);return allowed;
    });
    const command=writes.run(commandTool,{command:'build-project'},context,signal,null,async()=>ok,h.workspaces);
    const overlapped=await admitted.promise;
    release.resolve();await Promise.all([write,command]);
    assert.equal(overlapped,false,'文件锁释放前不能执行工作区命令');
  });
}
