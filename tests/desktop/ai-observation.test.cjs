const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture,answer} = require('./docteam-fixture.cjs');
const {configDigest} = require('../../desktop/hw/firmware-guard.cjs');
const {PhoneLink} = require('../../desktop/phone/link.cjs');
const {definitions} = require('../../desktop/phone/requests.cjs');

test('工作区按实际观察方案列出拍摄工具，确认与读变量仍能发普通询问',async t=>{
  const h=await fixture(t,{withWorkspace:true});
  h.extensions.groups.get('__phone__').instance={tools:()=>definitions};
  for(const [observe,capture] of [[{methods:['photo']},true],[{methods:['video']},true],[{methods:['confirm','probe']},false],['serial',false],['serial+photo',true]]){
    const {byName}=await h.ai.prepare({provider:'main',workspaceId:h.workspace.id,body:{model:'gpt-5.4',messages:[]},
      ext:{autodebug:{taskId:'observe',mode:'semi',observe}}},new AbortController().signal);
    assert.equal(byName.has('phone_capture'),capture,JSON.stringify(observe));assert.ok(byName.has('phone_ask'));
  }
});

for(const [observe,mode,kind,expected,fixedDevice=true,verified=false] of [
  [{methods:['photo']},'full','photo','auto',true,true],[{methods:['video']},'full','video','auto',true,true],
  [{methods:['photo']},'full','photo','manual'],
  [{methods:['photo']},'semi','photo','manual'],[{methods:['photo']},'full','photo','manual',false],
  [{methods:['video']},'semi','photo',null],[{methods:['confirm','probe']},'semi','photo',null],
  ['serial+photo','full','photo','manual'],['serial+autophoto','full','video','auto'],['serial','semi','photo',null],
]){
  test('手机收到的直接与附带拍摄请求 · '+JSON.stringify(observe)+' · '+[mode,kind,'设备固定='+fixedDevice,'已验证='+verified].join('/'),async t=>{
    const h=await fixture(t,{withWorkspace:verified,reply:({body})=>{
      if(body.messages.some(m=>m.role==='tool'))return answer('已核对');
      const ask={title:'请核对',why:'验证显示',steps:['看屏幕']};
      const calls=[['直接','phone_capture',{kind,request:'核对显示'}],
        ['附带','phone_ask',{...ask,capture:{kind,when:'after',target:'屏幕',mustShow:['读数']}}],
        ['仅询问','phone_ask',ask]];
      return Response.json({choices:[{message:{tool_calls:calls.map(([id,name,args])=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}}))}}]});
    }});
    const phone=new PhoneLink({vault:h.vault,data:h.data}),sent=[];
    t.after(()=>phone.requests.close());
    await phone.ready;
    const grant={id:'paired'},replyFailed=Promise.withResolvers();
    phone.state.enabled=true;phone.state.devices[grant.id]=grant;
    phone.active.set(grant.id,{id:grant.id,grant});
    phone.send=(device,event,body)=>{
      if(body.requestId&&!body.state){
        sent.push({event,body});
        phone.requests.submit(event,{requestId:body.requestId,status:'cancelled',files:[]},device).catch(replyFailed.reject);
      }
      return true;
    };
    h.extensions.groups.get('__phone__').instance={tools:()=>definitions,decision:()=>'allow',call:(...args)=>phone.requests.call(...args),
      handlers:()=>({'phone.status':()=>({devices:[{online:true,mounted:true}]})})};
    if(verified){
      // 模拟重开已有半自动验证记录的工程，全自动准入及手机请求都走实际入口。
      const config={kind:'模拟工程',build:'node --version',flash:'node --version',observe};
      await h.api['hw.saveProject']({workspaceId:h.workspace.id,config});
      const configFiles=await configDigest(h.workspace.path);
      await h.vault.update('hw-projects',{},projects=>{Object.assign(projects[h.workspace.id],{verified:true,verifiedMethods:observe.methods,configFiles});});
    }
    const run=h.run({autodebug:{taskId:'camera',mode,observe,fixedDevice,hoursLimit:null}},'gpt-5.4',{workspaceId:h.workspace?.id});
    // 回执出错时立即让用例收尾，否则模型会一直等到拍摄或询问超时。
    await Promise.race([run,replyFailed.promise]);
    const direct=sent.find(r=>r.event==='capture'),attached=sent.find(r=>r.body.capture);
    assert.ok(sent.some(r=>r.event==='ask'&&!r.body.capture));
    if(expected){
      assert.equal(direct?.body.mode,expected);assert.equal(direct.body.allowAuto,expected==='auto');
      assert.equal(attached?.body.capture.kind,kind);assert.equal(attached.body.allowAuto,false);
    }else{
      assert.equal(direct,undefined);assert.equal(attached,undefined);
      assert.equal(h.posts[0].body.tools.some(t=>t.function.name==='phone_capture'),observe?.methods?.includes('video')===true);
    }
  });
}
