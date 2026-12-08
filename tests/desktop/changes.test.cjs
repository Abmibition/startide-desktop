const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {WorkspaceChanges}=require('../../desktop/changes.cjs');
const {Vault}=require('../../desktop/vault.cjs');
const {Workspaces}=require('../../desktop/workspace.cjs');
test('workspace diff records real command edits, new files and reverting to the original',async t=>{
 const root=await fs.mkdtemp(path.resolve(__dirname,'../../../changes-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.writeFile(path.join(root,'main.py'),'old\nkeep\n');const tracker=await new WorkspaceChanges(root).initialize();t.after(()=>tracker.close());
 await fs.writeFile(path.join(root,'main.py'),'new\nkeep\nadded\n');await fs.writeFile(path.join(root,'extra.js'),'new file\n');let result=await tracker.checkpoint();assert.equal(result.files.length,2);assert.equal(result.added,3);assert.equal(result.removed,1);assert.ok(result.files.find(file=>file.path==='main.py').patch.some(part=>part.removed&&part.value.includes('old')));
 await fs.writeFile(path.join(root,'main.py'),'old\nkeep\n');await fs.unlink(path.join(root,'extra.js'));result=await tracker.checkpoint();assert.equal(result.files.length,0);
});
test('flat workspaces reaching the snapshot limit report incomplete change tracking',async t=>{
 const parent=path.resolve(__dirname,'../../../'),root=await fs.mkdtemp(path.join(parent,'changes-limit-test-'));assert.ok(root.startsWith(parent+path.sep));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 for(let index=0;index<1501;index++)await fs.writeFile(path.join(root,String(index).padStart(4,'0')+'.txt'),'before\n');
 const tracker=await new WorkspaceChanges(root).initialize();t.after(()=>tracker.close());assert.equal(tracker.before.size,1500);assert.equal(tracker.partial,true);
 await fs.writeFile(path.join(root,'1500.txt'),'after\n');const result=await tracker.checkpoint();assert.equal(result.partial,true);assert.equal(result.files[0].unavailable,true);assert.equal(result.added,0);assert.equal(result.removed,0);
});
test('PowerShell progress arrives before the command completes',async t=>{
 const root=await fs.mkdtemp(path.resolve(__dirname,'../../../progress-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const vault=await new Vault(path.join(root,'vault'),value=>value,value=>value).initialize(),service=new Workspaces(vault);t.after(()=>service.close());const {workspace}=await service.add(root);let finished=false;const progress=[];
 const output=await service.call('workspace_run',{command:"Write-Output 'STEP_ONE'; Start-Sleep -Milliseconds 600; Write-Output 'STEP_TWO'",timeoutSeconds:8},{workspace,mode:'full',onProgress:text=>{assert.equal(finished,false);progress.push(text);}});finished=true;assert.ok(progress.some(text=>text.includes('STEP_ONE')&&!text.includes('STEP_TWO')));assert.match(output,/STEP_TWO/);
});
test('files outside an incomplete snapshot still get an exact diff from the official tool original content',async t=>{
 const parent=path.resolve(__dirname,'../../../'),root=await fs.mkdtemp(path.join(parent,'changes-original-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 for(let index=0;index<1501;index++)await fs.writeFile(path.join(root,String(index).padStart(4,'0')+'.txt'),'before\n');
 await fs.writeFile(path.join(root,'zz-page.html'),'<p>a</p>\n<p>b</p>\n');
 const tracker=await new WorkspaceChanges(root).initialize();t.after(()=>tracker.close());assert.equal(tracker.partial,true);assert.equal(tracker.before.has('zz-page.html'),false);
 await fs.writeFile(path.join(root,'zz-page.html'),'<p>a</p>\n<p>B</p>\n<p>c</p>\n');tracker.remember(path.join(root,'zz-page.html'),'<p>a</p>\n<p>b</p>\n');
 await fs.writeFile(path.join(root,'zz-new.html'),'x\n');tracker.remember(path.join(root,'zz-new.html'),null);
 tracker.remember(path.join(parent,'outside.txt'),'ignored');
 const result=await tracker.checkpoint(),page=result.files.find(file=>file.path==='zz-page.html'),created=result.files.find(file=>file.path==='zz-new.html');
 assert.equal(page.unavailable,false);assert.equal(page.added,2);assert.equal(page.removed,1);assert.equal(page.kind,'modified');
 assert.equal(created.unavailable,false);assert.equal(created.added,1);assert.equal(created.kind,'added');
 assert.ok(!result.files.some(file=>file.path.includes('outside')));
});
