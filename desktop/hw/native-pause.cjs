const crypto = require('node:crypto');

const events=['PreToolUse','PostToolUse','PostToolUseFailure'];
const stopReason='StarTide 已在工具边界暂停，请等待用户继续。';

// 官方引擎拥有自己的工具循环。通过 stream-json 注册工具前后回调，让 CLI 在边界结束这一轮，
// 工作中的子进程可以收尾。等待人期间没有挂起的限时 hook，继续时沿用原来的官方会话。
function withPauseHooks(engine,controllerOf) {
  if (!engine?.write || !engine.event) return engine;
  const registrations=new WeakMap();
  function frame(state,value) {
    if (!state.closed && !state.child.stdin.destroyed) state.child.stdin.write(JSON.stringify(value)+'\n');
  }
  function write(state,id,content) {
    if (state.oneShot) return engine.write.call(this,state,id,content);
    let record=registrations.get(state);
    if (!record) {
      const request_id=crypto.randomUUID(),hooks={};
      for (const event of events) hooks[event]=[{hookCallbackIds:['startide_'+event]}];
      record={request_id,queue:[],active:new Set()};
      registrations.set(state,record);
      frame(state,{type:'control_request',request_id,request:{subtype:'initialize',hooks}});
    }
    if (record.queue) record.queue.push({id,content});
    else engine.write.call(this,state,id,content);
  }
  function event(state,item) {
    const record=registrations.get(state);
    if (record && item.type==='control_response' && item.response?.request_id===record.request_id) {
      record.supported=item.response.subtype==='success' && item.response.response?.hooks_applied!==false;
      const queue=record.queue || [];
      record.queue=null;
      for (const prompt of queue) engine.write.call(this,state,prompt.id,prompt.content);
      return;
    }
    const req=item.request, callback=req?.callback_id;
    if (!record || item.type!=='control_request' || req?.subtype!=='hook_callback' || !events.some(e=>callback==='startide_'+e)) return engine.event.call(this,state,item);
    const job=state.job, controller=job && controllerOf(job.input.id);
    const toolId=req.tool_use_id || req.input?.tool_use_id;
    let output={};
    if (controller) {
      if (record.job!==job) {record.job=job;record.active.clear();}
      const before=callback==='startide_PreToolUse';
      if (!before) record.active.delete(toolId);
      if (controller.clock.requested && !record.active.size) {
        controller.nativeBoundary=job;
        output={continue:false,stopReason};
      } else if (controller.clock.requested && before) {
        // 并行工具还在收尾，延后这一项，最后一项的完成回调再停住整个循环。
        output={hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:stopReason}};
      } else if (before) record.active.add(toolId);
    }
    frame(state,{type:'control_response',response:{subtype:'success',request_id:item.request_id,response:output}});
  }
  return new Proxy(engine,{get(target,key,receiver) {
    if (key==='write') return write;
    if (key==='event') return event;
    if (key==='canPause') return id=>{
      const state=target.jobs?.get(id);
      return !state || registrations.get(state)?.supported!==false;
    };
    return Reflect.get(target,key,receiver);
  }});
}
async function nativeChat(ai,options,controller) {
  const {clock}=controller,{id}=options.input;
  let source=options.source,input=options.input;
  for (;;) {
    await clock.checkpoint();
    controller.nativeBoundary=null;
    let answer;
    try {answer=await ai.native.run({...options,input,source});}
    catch (error) {
      clock.signal.throwIfAborted();
      if (!controller.nativeBoundary || !/工具边界暂停|stopped by hook/i.test(error.message)) throw error;
    }
    const boundary=controller.nativeBoundary;
    await clock.checkpoint();
    const pending=ai.steering.get(id)?.splice(0) || [];
    if (!boundary && !pending.length) return;
    const history=boundary?.transcript || [...source.messages.filter(m=>!['system','developer'].includes(m.role)),...(answer?.text?[{role:'assistant',content:answer.text}]:[])];
    const content=[{type:'text',text:'从上次工具边界继续当前任务。按已收到的工具结果判断下一步，已完成的命令不要重跑。'}];
    for (const item of pending) {
      content.push(...(typeof item.content==='string'?[{type:'text',text:item.content}]:item.content));
      ai.emit('stream',{id,steered:{steerId:item.steerId}});
    }
    source={...source,messages:[...source.messages.filter(m=>['system','developer'].includes(m.role)),...history,{role:'user',content}]};
    input={...input,rebuildMessages:source.messages};
  }
}
module.exports={withPauseHooks,nativeChat};
