const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { fixture, provider, answer, toolCall } = require("./docteam-fixture.cjs");


// d903481 未改动的 Ai.start 实际交给 fetcher 的原始 HTTP body。逐字节比较也覆盖字段顺序和缓存标记。
const ordinary = [
  ["openai", "gpt-5.4", '{"model":"gpt-5.4","stream":true,"messages":[{"role":"system","content":"固定提示"},{"role":"user","content":"普通对话"}],"prompt_cache_key":"st-a5e8f55f929b1867a6c306cbaadd2626","stream_options":{"include_usage":true}}'],
  ["anthropic", "claude-fixture", '{"model":"claude-fixture","stream":true,"messages":[{"role":"user","content":[{"type":"text","text":"普通对话","cache_control":{"type":"ephemeral"}}]}],"max_tokens":8192,"system":[{"type":"text","text":"固定提示","cache_control":{"type":"ephemeral"}}]}'],
  ["responses", "gpt-5.4", '{"model":"gpt-5.4","stream":true,"input":[{"role":"user","content":"普通对话"}],"store":false,"prompt_cache_key":"st-a5e8f55f929b1867a6c306cbaadd2626","instructions":"固定提示"}'],
];
const withAppearance = {
  openai: "e48f670d326ee0a38d5cb878d9fbe1d46c332d691c9e8e524164d8fb27d9f0f9",
  anthropic: "0d22d5437ed6dc00e8e8147a0215468dbd0d089f13715a0dcf45deaa27ba3167",
  responses: "de45e98a21005efb56edd40632537a4fa63ef622c10fc7782c7ee8fb00c3b134",
};
for (const [kind, model, raw] of ordinary) test("普通对话原始请求体逐字节一致 · " + kind, async (t) => {
  const h = await fixture(t, { records: [provider("main", kind)] });
  for (const ext of [undefined, {}, { docs: [{ docId: "small", name: "讲义", mode: "inline" }] }]) {
    await h.run(ext, model);
    assert.deepEqual(Buffer.from(h.posts.at(-1).raw), Buffer.from(raw));
  }
  // 主进程默认还注册外观工具，连同其旧有位置、描述、协议格式一起比较基线原始字节。
  h.mcp.appearance = {};
  await h.run(undefined, model);
  assert.equal(crypto.createHash("sha256").update(h.posts.at(-1).raw).digest("hex"), withAppearance[kind]);
});

const image = "data:image/png;base64,iVBORw0KGgo=";
const main = {provider:"main",model:"gpt-5.4"}, helper = {provider:"helper",model:"expert-model"};
const team = {main, models:[helper], askBeforeHelp:false, maxConcurrent:null};
const context = (config = team, chatId = "chat") => ({chatId, ext:{team:config}, mode:"full"});
const task = (model, name, files) => ({model, name, task:"请判断并给出证据，电路板的输出", ...(files ? {files} : {})});
for (const [mainKind, mainModel, helperKind, helperModel, legacyRole] of [
  ["anthropic","claude-fixture","openai","gpt-5.4","vision"],
  ["openai","gpt-5.4","responses","gemini-fixture","vision"],
  ["openai","deepseek-fixture","anthropic","claude-fixture","expert"],
]) test(mainModel+" 主力派 "+helperModel+" 看图，旧搭配在后端迁移", async t=>{
  const model={provider:"helper",model:helperModel}, args=task(model,"核对电路",["photo-id"]);
  const cfg={main:{provider:"main",model:mainModel},[legacyRole]:model,maxExpert:3};
  const h=await fixture(t,{records:[provider("main",mainKind),provider("helper",helperKind)],reply:({url},posts)=>{
    if (url.includes("helper-domain")) return answer("帮手的判断");
    if (posts.length>1) return answer("已核对");
    if (mainKind==="anthropic") return Response.json({content:[{type:"tool_use",id:"one",name:"agent_run",input:args}]});
    return toolCall("agent_run",args);
  }});
  await h.vault.saveChats({chats:[{id:"chat",messages:[{role:"user",attachments:[{kind:"image",id:"photo-id",data:image}]}]}],order:["chat"]});
  await h.run({team:cfg},mainModel);
  const [first,child,next]=h.posts;
  assert.equal(h.posts.length,3); assert.match(first.raw,/agent_run/); assert.doesNotMatch(first.raw,/ask_helper/);
  for (const word of ["优先","便宜","并行","推理","看图","上下文"]) assert.match(first.raw,new RegExp(word));
  assert.deepEqual(first.body.tools,next.body.tools);assert.deepEqual(first.body.system,next.body.system);
  if(mainKind==="openai") assert.deepEqual(next.body.messages.slice(0,first.body.messages.length),first.body.messages);
  assert.match(next.raw,/帮手的判断/);assert.ok(!next.raw.includes("iVBORw0"));
  assert.equal(child.url,"https://helper-domain.invalid/v1/"+({openai:"chat/completions",responses:"responses",anthropic:"messages"}[helperKind]));
  assert.equal(child.headers[helperKind==="anthropic"?"x-api-key":"Authorization"],helperKind==="anthropic"?"helper-key":"Bearer helper-key");
  assert.equal(child.body.model,helperModel);assert.equal(child.body.stream,true);
  const parts=(child.body.input||child.body.messages).at(-1).content;
  assert.match(parts[0].text,/请判断并给出证据/);
  if (helperKind==="anthropic") assert.deepEqual(parts[1].source,{type:"base64",media_type:"image/png",data:"iVBORw0KGgo="});
  else if(helperKind==="responses") assert.deepEqual(parts[1],{type:"input_image",image_url:image});
  else assert.deepEqual(parts[1],{type:"image_url",image_url:{url:image}});
  assert.equal(h.events.filter(e=>e.name==="toolApproval").length,0);
});

test("每次派活的历史独立，同名帮手也看不到上一次的问题、回答和别的对话的附件",async t=>{
  const h=await fixture(t,{records:[provider("helper","responses")],reply:()=>answer("已完成")});
  await h.vault.saveChats({chats:[{id:"other",messages:[{role:"user",attachments:[{kind:"image",id:"secret",data:image}]}]}],order:["other"]});
  for(const [name,files] of [["甲",["secret"]],["乙",[]]]) await h.call(context(),"agent_run",{model:helper,name:"核对",task:name,files},name);
  assert.equal(h.posts.length,2);
  for (const p of h.posts) {assert.equal(p.body.input.length,1);assert.ok(!p.raw.includes("iVBORw0"));assert.ok(!p.raw.includes("已完成"));}
  assert.doesNotMatch(h.posts[1].raw,/甲/);
  const bad=await h.call(context(),"agent_run",task({provider:"other",model:helper.model},"错误接入"));
  assert.ok(bad.isError); assert.equal(h.posts.length,2);
});

test("协作方案读回旧格式，保存使用新结构、保留重复项、校验并发数",async t=>{
  const h=await fixture(t),save=h.api["team.savePreset"];
  await h.vault.write("teams",[{id:"old",name:"实验",main,vision:helper,expert:helper,maxExpert:0,askBeforeHelp:false}]);
  const [old]=(await h.api["team.presets"]()).presets;
  assert.deepEqual(old,{id:"old",name:"实验",main,models:[helper,helper],dispatch:"auto",askBeforeHelp:true,maxConcurrent:null});
  const {preset}=await save({...old,dispatch:"manual",maxConcurrent:2});
  await Promise.all([save({...preset,name:"实验二"}),save({name:"独立方案",main})]);
  const {presets}=await h.api["team.presets"]();
  assert.equal(presets.length,2);assert.deepEqual(presets,await h.vault.read("teams"));
  assert.equal(presets[0].maxConcurrent,2);assert.deepEqual(presets[1].models,[]);
  assert.equal(presets[0].dispatch,"manual");assert.equal(presets[1].dispatch,"auto");
  await assert.rejects(save({...preset,dispatch:"invalid"}),/分派方式/);
  for(const value of [0,-2,1.5]) await assert.rejects(save({...preset,maxConcurrent:value}),/正整数/);
  await assert.rejects(save({...preset,models:[{model:"x"}]}),/接入/);
  await h.api["team.deletePreset"]({id:preset.id});assert.equal((await h.api["team.presets"]()).presets[0].name,"独立方案");
});

for (const kind of ["openai", "responses", "anthropic"]) test(kind + " 探测实际工具调用，同接入同模型的并发与重启命中缓存", async (t) => {
  const records = [provider("main", kind)], ref = { provider: "main", model: "tiny" };
  const h = await fixture(t, { records, reply: () => {
    if (kind === "openai") return toolCall("probe", {});
    if (kind === "responses") return Response.json({ output: [{ type: "function_call", name: "probe", arguments: "{}" }] });
    return Response.json({ content: [{ type: "tool_use", name: "probe", input: {} }] });
  } });
  const probe = h.api["team.probeTools"];
  assert.deepEqual(await Promise.all([probe(ref), probe(ref)]), [{ tools: true }, { tools: true }]);
  assert.equal(h.posts.length, 1);
  assert.equal(h.posts[0].body.tools.length, 1);
  assert.match(h.posts[0].raw, /probe/);
  const next = await fixture(t, { records, data: h.data });
  assert.deepEqual(await next.api["team.probeTools"](ref), { tools: true });
  assert.equal(next.posts.length, 0);
});
test("暂时限流不缓存，明确不支持则缓存，更换地址后重新探测", async (t) => {
  let status = 429;
  const ref = { provider: "main", model: "tiny" };
  const h = await fixture(t, { reply: () => Response.json({ error: { message: status === 429 ? "busy" : "tools are not supported" } }, { status }) });
  const probe = h.api["team.probeTools"];
  await assert.rejects(probe(ref), /429/);
  status = 400;
  assert.deepEqual(await probe(ref), { tools: false });
  assert.deepEqual(await probe(ref), { tools: false });
  assert.equal(h.posts.length, 2);
  await h.vault.write("providers", [provider("main", "openai", { baseUrl: "https://new-domain.invalid/v1" })]);
  assert.deepEqual(await probe(ref), { tools: false });
  assert.equal(h.posts.length, 3);
});
test("Claude Code 引擎的模型直接算能调用工具，不启动引擎也不发请求；普通对话始终没有探测工具", async (t) => {
  const h = await fixture(t, { records: [provider("main", "anthropic", { engine: "claude-code" })] });
  let started = false;
  h.ai.native = { run: async () => { started = true; }, closeChat: async () => {} };
  assert.deepEqual(await h.api["team.probeTools"]({ provider: "main", model: "claude-fixture" }), { tools: true });
  assert.equal(started, false);
  assert.equal(h.posts.length, 0);
  assert.deepEqual(h.extensions.tools({}), []);
});

test("同一长任务中，两种主力请求的可复用前缀占比差小于 2 个百分点（本地模拟）", async (t) => {
  // mock 只给上次请求中完整且相同的前缀块记命中。真实服务商的分块、最短长度和留存时间不在本机控制。
  async function replay(ext) {
    let previous = [], cached = 0, total = 0;
    const h = await fixture(t, { reply: ({ body }) => {
      const blocks = [JSON.stringify(body.tools || []), ...body.messages.map((m) => JSON.stringify(m))];
      const bytes = (s) => Buffer.byteLength(s);
      let i = 0;
      while (i < previous.length && previous[i] === blocks[i]) cached += bytes(blocks[i++]);
      total += blocks.reduce((sum, block) => sum + bytes(block), 0);
      previous = blocks;
      return answer("收到");
    } });
    const dialog = [{ role: "user", content: "实验记录与观测数据。".repeat(2000) }];
    for (const question of ["电流", "温度", "触发", "时序", "幅度", "频率", "采样", "误差", "校准", "结论"]) {
      dialog.push({ role: "user", content: "核对" + question });
      await h.run(ext, "gpt-5.4", { body: { model: "gpt-5.4", messages: [...dialog] } });
      dialog.push({ role: "assistant", content: "收到" });
    }
    return 100 * cached / total;
  }
  const plain = await replay(undefined), collab = await replay({ team });
  t.diagnostic("模拟可复用前缀字节占比，普通 " + plain.toFixed(3) + "%，协作 " + collab.toFixed(3) + "%");
  assert.ok(plain > 85 && Math.abs(plain - collab) < 2);
});

test("删除对话时仍清理旧版的帮手副本和文档缓存，其他对话不受影响",async t=>{
  const h=await fixture(t);
  const file=id=>"team-chat-"+crypto.createHash("sha256").update(id).digest("hex");
  for (const chatId of ["gone","kept"]) {
    await h.vault.write(file(chatId),{expert:{messages:[{role:"user",content:"旧问题"}]}});
    await h.api["doc.store"]({chatId,name:"讲义",pages:[{n:1,text:"第一页"}]});
  }
  await h.extensions.chatsRemoved(["gone"]);
  await assert.rejects(fs.access(path.join(h.vault.directory,file("gone")+".vault")));
  await fs.access(path.join(h.vault.directory,file("kept")+".vault"));
  assert.deepEqual((await h.api["doc.list"]({chatId:"gone"})).docs,[]);
  assert.equal((await h.api["doc.list"]({chatId:"kept"})).docs.length,1);
});

test("探测有时限：接入一直不回时报错可重试，不再一直转圈", async () => {
  const { probe } = require("../../desktop/team/probe.cjs");
  const ai = { turn: () => new Promise(() => {}) };
  const began = Date.now();
  await assert.rejects(probe(ai, { kind: "openai" }, "slow-model", 200), /检查超时/);
  assert.ok(Date.now() - began < 2000);
});

test("主流模型系列直接算能调用工具，不发请求；不认识的模型才去试", async () => {
  const { probe } = require("../../desktop/team/probe.cjs");
  let asked = 0;
  const ai = { turn: async () => { asked++; throw Object.assign(new Error("net::ERR_CONNECTION_TIMED_OUT"), {}); } };
  for (const model of ["claude-fable-5-2", "gpt-5.4", "gemini-3-pro", "deepseek-chat", "openrouter/claude-opus-5-5"]) assert.equal(await probe(ai, { kind: "openai" }, model), true, model);
  assert.equal(asked, 0);
  await assert.rejects(probe(ai, { kind: "openai" }, "some-local-model"), /ERR_CONNECTION_TIMED_OUT/);
  assert.equal(asked, 1);
});
