const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {engineEnvironment,normalizeHistory,cacheTtl,ClaudeEngine}=require('../../desktop/claude-engine.cjs');
const provider={id:'p',kind:'anthropic',baseUrl:'https://sub.example/v1',apiKey:'k'};

test('缓存时长默认 5 分钟（与官方一致），接入里选 1 小时时传 1h 给官方引擎',()=>{
 assert.equal(cacheTtl(provider),'5m');
 assert.equal(engineEnvironment(provider,'/tmp/e',{}).CLAUDE_CODE_PROMPT_CACHE_TTL,'5m');
 assert.equal(engineEnvironment({...provider,cacheTtl:'1h'},'/tmp/e',{}).CLAUDE_CODE_PROMPT_CACHE_TTL,'1h');
});

test('下一轮带回的历史与引擎记录只差联网搜索前缀、空白或相邻同角色拆分时，视为同一段对话',()=>{
 const search='以下是 2026/11/13 针对「天气」的联网搜索结果，回答时优先依据它们，引用处用 [序号] 标注来源；结果不相关就忽略。\n\n[1] 标题\nhttps://a\n摘要\n\n——\n用户的问题：';
 const engineSaw=[{role:'user',content:search+'明天下雨吗'},{role:'assistant',content:'我先查一下。'},{role:'assistant',content:'明天有雨。\n'}];
 const nextRound=[{role:'user',content:'明天下雨吗'},{role:'assistant',content:'我先查一下。\n明天有雨。'}];
 assert.deepEqual(normalizeHistory(engineSaw),normalizeHistory(nextRound));
});

test('图片按占位比较；内容真的改了（如编辑过历史消息）仍判为不同',()=>{
 const a=[{role:'user',content:[{type:'text',text:'看图'},{type:'image_url',image_url:{url:'data:image/png;base64,AAAA'}}]}];
 const b=[{role:'user',content:[{type:'text',text:'看图'},{type:'image_url',image_url:{url:'data:image/png;base64,AAAA'}}]}];
 assert.deepEqual(normalizeHistory(a),normalizeHistory(b));
 assert.notDeepEqual(normalizeHistory([{role:'user',content:'原问题'}]),normalizeHistory([{role:'user',content:'改过的问题'}]));
});

test('闲置引擎进程不会按时间自动关闭；闲置对话超过上限时只关最久没用的',async()=>{
 const {MAX_IDLE}=require('../../desktop/claude-engine.cjs');
 const engine=new ClaudeEngine({directory:path.resolve('cache-reuse-fixture')});
 const disposed=[];engine.dispose=async state=>{state.closed=true;disposed.push(state.key);engine.sessions.delete(state.key);};
 const realSet=global.setTimeout;let timers=0;global.setTimeout=(...a)=>{timers++;return realSet(...a);};
 try{
  for(let i=0;i<=MAX_IDLE;i++){const state={key:'c'+i,closed:false};engine.sessions.set(state.key,state);engine.idle(state);await new Promise(r=>realSet(r,2));}
 }finally{global.setTimeout=realSet;}
 assert.equal(timers,0,'引擎没有设置任何自动关闭计时器');
 assert.deepEqual(disposed,['c0']);
 assert.equal(engine.sessions.size,MAX_IDLE);
});

test('对话改用不走引擎的模型后，只关这个对话闲置的引擎',async()=>{
 const engine=new ClaudeEngine({directory:path.resolve('cache-reuse-fixture')});
 const disposed=[];engine.dispose=async state=>{state.closed=true;disposed.push(state.key);engine.sessions.delete(state.key);};
 for(const [key,job] of [['p1/chatA',null],['p2/chatA',null],['p1/chatB',null],['p1/chatC',{running:true}]])engine.sessions.set(key,{key,job,closed:false});
 await engine.closeChat('chatA');await engine.closeChat('chatC');
 assert.deepEqual(disposed.sort(),['p1/chatA','p2/chatA']);
 assert.ok(engine.sessions.has('p1/chatB'));assert.ok(engine.sessions.has('p1/chatC'));
});
