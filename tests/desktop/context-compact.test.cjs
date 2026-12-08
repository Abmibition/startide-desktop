const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Ai}=require('../../desktop/ai.cjs');
const {compactSource,compactPolicy,contextOverflow}=require('../../desktop/context-compact.cjs');
const tool={alias:'write',name:'write',serverName:'fixture',inputSchema:{type:'object'}};
async function run({automatic=true,overflow=false,actual=200,result='written once',transientBeforeOverflow=0,request='写入一次，并核对实际结果'}={}){
 const events=[],turns=[],summaries=[];let writes=0,resolve;const done=new Promise(yes=>resolve=yes);
 const ai=new Ai({providers:{get:async()=>({kind:'openai',id:'p',baseUrl:'https://fixture.example/v1',apiKey:'fake'})},mcp:{available:async()=>[tool],call:async()=>{writes++;return {content:[{type:'text',text:result}]};}},emit(_name,event){events.push(event);if(event.done||event.error)resolve(event);}});
 ai.complete=async input=>{summaries.push(input);return {text:'用户要求写入文件，已写入一次，结果已确认；继续核对，不重复写入。'};};
 ai.turn=async(_provider,source,_tools,_signal,_delta,onUsage)=>{turns.push(structuredClone(source));if(turns.length===1){onUsage({prompt_tokens:actual});return {role:'assistant',content:'准备写入',tool_calls:[{id:'write-once',type:'function',function:{name:'write',arguments:'{}'}}]};}if(overflow&&turns.length>1&&turns.length<2+transientBeforeOverflow){const error=new Error('upstream unavailable');error.status=503;throw error;}if(overflow&&turns.length===2+transientBeforeOverflow){_delta('未完成片段','');const error=new Error('maximum context length exceeded: too many input tokens');error.status=400;throw error;}onUsage({prompt_tokens:500});_delta('最终完成','');return {role:'assistant',content:'完成',tool_calls:[]};};
 await ai.start({id:'compact-run',provider:'p',compactUpto:'u1',contextPolicy:{automatic,context:overflow?1000000:4000,reserve:500,threshold:90,keep:2},body:{model:'deepseek-flash',messages:[{role:'system',content:'保留原有权限限制'},{role:'user',content:request}]}});
 const final=await done;return {events,turns,summaries,writes,final};
}
test('a normal short task never starts compression',async()=>{const r=await run();assert.equal(r.summaries.length,0);assert.equal(r.writes,1);assert.equal(r.final.done,true);});
test('actual provider input plus growing tool output triggers compression between steps',async()=>{const r=await run({actual:3400,result:'已写入\n'+'数据'.repeat(2200)});assert.equal(r.final.done,true);assert.ok(r.summaries.length>0);assert.equal(r.writes,1);assert.ok(r.events.some(event=>event.runStatus?.phase==='compacting'));assert.ok(r.events.some(event=>event.summary?.upto==='u1'));assert.ok(r.turns.at(-1).messages.some(message=>message.role==='system'&&message.content==='保留原有权限限制'));const compact=r.events.find(event=>event.compaction).compaction;assert.ok(compact.afterTokens<compact.beforeTokens);});
test('DeepSeek context overflow first prunes the oversized tool result and retries once without repeating a tool',async()=>{const r=await run({overflow:true,result:'写入结果：'+'文件内容'.repeat(2000)});assert.equal(r.final.done,true);assert.equal(r.writes,1);assert.equal(r.summaries.length,0);assert.equal(r.turns.length,3);const tool=r.turns[2].messages.find(message=>message.role==='tool');assert.match(tool.content,/较早的工具输出已精简/);assert.ok(tool.content.length<4000);assert.ok(tool.content.startsWith('写入结果：'));assert.ok(!('summary' in (r.events.find(event=>event.compaction)||{})));});
test('DeepSeek context overflow falls back to a summary when there is nothing to prune',async()=>{const r=await run({overflow:true,request:'写入一次，并核对实际结果。'+'背景资料'.repeat(6000)});assert.equal(r.final.done,true);assert.equal(r.writes,1);assert.ok(r.summaries.length>0);assert.equal(r.turns.length,3);assert.ok(r.turns[2].messages.some(message=>String(message.content).includes('已写入一次')));});
test('manual-only mode keeps the original overflow error and does not run a summary',async()=>{const r=await run({automatic:false,overflow:true});assert.match(r.final.error,/context length/);assert.equal(r.summaries.length,0);assert.equal(r.writes,1);});
test('a failed summary does not mutate request history',async()=>{const source={contextPolicy:{context:4000,reserve:500},messages:[{role:'user',content:'原文'.repeat(4000)}]},before=structuredClone(source);await assert.rejects(compactSource({source,measure:messages=>JSON.stringify(messages).length,complete:async()=>({text:''})}),/空摘要/);assert.deepEqual(source,before);});
test('near-limit defaults and overflow detection do not misclassify unrelated 400 errors',()=>{assert.equal(compactPolicy().threshold,80);assert.equal(contextOverflow({status:400,message:'invalid API key'}),false);assert.equal(contextOverflow({status:400,message:'context window exceeded'}),true);});

test('overflow recovery still retries after transient retries and replaces any incomplete output',async()=>{const r=await run({overflow:true,transientBeforeOverflow:2,result:'结果：'+'文件内容'.repeat(1200)});assert.equal(r.final.done,true);assert.equal(r.writes,1);assert.equal(r.turns.length,5);assert.ok(!r.events.at(-2)?.error);assert.ok(r.events.some(event=>event.replace&&!event.replace.content.includes('未完成片段')&&event.replace.content.includes('最终完成')));});
test('in-turn compaction never summarizes away the step the model is working on',async()=>{
 const big='结果'+'数'.repeat(5000),history='<tool_history>\n以下是上一轮工具执行记录\n\n[1] read {} · 完成\n'+'旧'.repeat(500)+'\n</tool_history>\n\n';
 const source={contextPolicy:{context:20000,reserve:1000,threshold:80},messages:[{role:'system',content:'规则'},{role:'user',content:'第一轮'+'甲'.repeat(6000)},{role:'assistant',content:'好'},{role:'user',content:history+'第二轮'+'乙'.repeat(6000)},{role:'assistant',content:'',tool_calls:[{id:'c1',type:'function',function:{name:'read',arguments:'{}'}}]},{role:'tool',tool_call_id:'c1',content:big}]};
 const measure=messages=>messages.reduce((n,m)=>n+String(typeof m.content==='string'?m.content:JSON.stringify(m.content)).length,0);
 const result=await compactSource({source,measure,complete:async()=>({text:'摘要'})});
 assert.ok(result&&!result.pruned,'没有可剪的内容时应走摘要');
 const tail=result.messages.slice(-2);
 assert.equal(tail[0].tool_calls[0].id,'c1');assert.equal(tail[1].content,big,'最新一步的工具结果保留原文');
 assert.ok(!result.messages.some((m,i)=>i>0&&m.role==='assistant'&&result.messages[i-1].role==='assistant'),'不出现连续两条 assistant');
});
test('in-turn pruning also shrinks tool records carried over from earlier turns',async()=>{
 const record=n=>'<tool_history>\n以下是上一轮工具执行记录\n\n[1] read {"path":"big-'+n+'.txt"} · 完成\n第'+n+'号开头'+'中'.repeat(4000)+'第'+n+'号结尾\n</tool_history>\n\n';
 const source={contextPolicy:{context:20000,reserve:1000,threshold:80},messages:[{role:'system',content:'规则'},{role:'user',content:'读 1'},{role:'assistant',content:'好'},{role:'user',content:record(1)+'读 2'},{role:'assistant',content:'好'},{role:'user',content:record(2)+'读 3'},{role:'assistant',content:'',tool_calls:[{id:'c3',type:'function',function:{name:'read',arguments:'{}'}}]},{role:'tool',tool_call_id:'c3',content:'第3号'+'中'.repeat(3000)}]},before=structuredClone(source);
 const measure=messages=>messages.reduce((n,m)=>n+String(typeof m.content==='string'?m.content:JSON.stringify(m.content)).length,0)+5000;
 let summaries=0;const result=await compactSource({source,measure,complete:async()=>{summaries++;return {text:'摘要'};}});
 assert.equal(result.pruned,true);assert.equal(summaries,0);
 const users=result.messages.filter(m=>m.role==='user');
 assert.ok(users[1].content.length<2000&&users[1].content.includes('第1号开头')&&users[1].content.endsWith('读 2'));
 assert.ok(users[1].content.includes('</tool_history>'),'结构保留');
 assert.equal(result.messages.at(-1).content,source.messages.at(-1).content,'最新一步原文不动');
 assert.deepEqual(source,before,'不改原对象');
});
