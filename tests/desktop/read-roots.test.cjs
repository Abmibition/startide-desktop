// 拖入引用的路径（readRoots）：工作区外只读放行，写入/命令仍按原权限
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {Vault}=require('../../desktop/vault.cjs');
const {Workspaces}=require('../../desktop/workspace.cjs');
async function setup(t){
 const directory=await fs.mkdtemp(path.resolve(__dirname,'../../../readroots-test-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const vault=await new Vault(path.join(directory,'vault'),value=>value,value=>value).initialize();
 const root=path.join(directory,'project');await fs.mkdir(root);
 const outside=path.join(directory,'资料');await fs.mkdir(outside);await fs.writeFile(path.join(outside,'说明.txt'),'工作区外的内容');
 const sibling=path.join(directory,'资料2');await fs.mkdir(sibling);await fs.writeFile(path.join(sibling,'x.txt'),'不该读到');
 const service=new Workspaces(vault);const {workspace}=await service.add(root);
 return {service,workspace,outside,sibling};
}
test('a dragged-in folder outside the workspace is readable but not writable',async t=>{
 const {service,workspace,outside,sibling}=await setup(t);
 const context=await service.context(workspace.id,'workspace',[outside,'relative/ignored',123]);
 assert.equal(context.readRoots.length,1,'只接受存在的绝对路径');
 const tools=service.tools(context),read=tools.find(tool=>tool.name==='workspace_read'),write=tools.find(tool=>tool.name==='workspace_write');
 const file=path.join(outside,'说明.txt');
 assert.equal(await service.decision(read,{path:file},context),'allow');
 assert.match(await service.call('workspace_read',{path:file},context),/工作区外的内容/);
 assert.equal(await service.decision(write,{path:path.join(outside,'new.txt')},context),'deny');
 await assert.rejects(service.call('workspace_write',{path:path.join(outside,'new.txt'),content:'no'},context),/之外/);
 assert.equal(await service.decision(read,{path:path.join(sibling,'x.txt')},context),'deny','同前缀的兄弟目录不算');
 await assert.rejects(service.call('workspace_read',{path:path.join(sibling,'x.txt')},context),/之外/);
});
test('without a reference the same outside path stays blocked',async t=>{
 const {service,workspace,outside}=await setup(t);
 const context=await service.context(workspace.id,'workspace');
 const read=service.tools(context).find(tool=>tool.name==='workspace_read');
 assert.equal(await service.decision(read,{path:path.join(outside,'说明.txt')},context),'deny');
});
