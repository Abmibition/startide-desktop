const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once, on } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { Vault } = require('../../desktop/vault.cjs');
const { Workspaces } = require('../../desktop/workspace.cjs');
const { PhoneLink } = require('../../desktop/phone/link.cjs');
const { decodeCode } = require('../../desktop/phone/crypto.cjs');
const hardware = require('../../desktop/ext/hw.cjs');
const { McpManager } = require('../../desktop/mcp.cjs');
const { Ai } = require('../../desktop/ai.cjs');
const { startPhoneTask } = require('../../desktop/phone/hardware.cjs');
const { needs } = require('./dev-repo.cjs');

const missing = needs('sim/phone', 'server/relay');
if (missing) { test('手机任务联调', { skip: missing }, () => {}); return; }
const { FakePhone, samplePhoto } = require('../../../../sim/phone/phone.cjs');
const { memoryNetwork } = require('../../../../sim/phone/test-network.cjs');
const { createRelay } = require('../../../../server/relay/relay.cjs');
const { connect, endpoint } = require('../../desktop/phone/websocket.cjs');
const { random, seal, open, Session } = require('../../desktop/phone/crypto.cjs');
const main = { provider: 'pc', model: 'gpt-5' }, second = { provider: 'pc', model: 'chat' };
const providers = [{ id: 'pc', name: '工作接入', models: ['gpt-5', 'chat', 'gpt-image-1'],
  baseUrl: 'https://private.invalid', keyHint: 'secret', modelSettings: { chat: { vision: false, tools: true, reasoning: false, context: 32000 } } }];
async function fixture(t, { relay = false, lanAvailable } = {}) {
  const data = await fs.mkdtemp(path.join(tmpdir(), 'startide-phone-kinds-'));
  const root = path.join(data, '工程'); await fs.mkdir(root);
  const vault = await new Vault(path.join(data, 'vault'), x => x, x => x).initialize();
  const workspaces = new Workspaces(vault), { workspace } = await workspaces.add(root);
  const network = memoryNetwork(), events = new EventEmitter(), starts = [];
  const ai = { active: new Map(), start(input) { starts.push(input); } };
  const mcp = { workspaces, async call() { return { called: true }; } };
  ai.mcp = mcp;
  const deps = { data, vault, workspaces, providers: { list: () => ({ providers }) }, getAi: () => ai, getMcp: () => mcp,
    emit(name, ev) { pc.onEvent(name, ev); hw.onEvent(name, ev); events.emit(name, ev); if (name==='phone' && ev.kind==='newTask') events.emit('newTask',ev); } };
  const hw = hardware.create(deps, async () => ({ ports: [], devices: [], probes: [] }));
  const server = relay && createRelay({ network });
  const defaultRelay = server ? 'ws://127.0.0.1:' + await server.listen() + '/relay/' : '';
  if (lanAvailable) {
    const listen = network.listen.bind(network);
    t.mock.method(network, 'listen', (...args) => {
      if (!lanAvailable()) throw Object.assign(Error('网卡尚未就绪'), { code: 'EADDRNOTAVAIL' });
      return listen(...args);
    });
  }
  const pc = new PhoneLink(deps, { network, host: '127.0.0.1', defaultRelay });
  const api = pc.handlers(), phone = new FakePhone({ network, probeInterval: 30 });
  mcp.extensions = { handlers: () => ({ ...hw.handlers(), ...api }) };
  t.after(async () => { phone.stop(); await api['phone.setEnabled']({ enabled: false }); if (server) server.close(); await fs.rm(data, { recursive: true, force: true }); });
  await api['phone.setEnabled']({ enabled: true });
  const invite = await api['phone.startPairing'](), digits = once(phone, 'pairing');
  await phone.pair(invite.code); await digits;
  const catalog = once(phone, 'tasks'); phone.confirm();
  await api['phone.confirmPairing']({ pairingId: invite.pairingId, ok: true });
  return { ai, api, pc, phone, vault, workspace, workspaces, hw, mcp, starts, events, network, defaultRelay, catalog: (await catalog)[0] };
}

test('真实配对后派三类任务，电脑落盘权限，设备回执、模型能力和调试笔记一致', async t => {
  const { api, pc, phone, vault, catalog, starts, workspace, workspaces, hw, events, mcp } = await fixture(t);
  const status = await api['phone.status']();
  assert.equal(status.relay, null); assert.equal(status.allowFullPermission, false); assert.equal(phone.allowFullPermission, false);
  assert.deepEqual(catalog.models.map(m => m.model), ['gpt-5', 'chat']); assert.equal(catalog.current.model, 'gpt-5');
  assert.deepEqual(catalog.models[1], { ...second, providerName: '工作接入', caps: { tools: true, vision: false, reasoning: false, context: 32000 } });
  assert.doesNotMatch(JSON.stringify(catalog), /private\.invalid|keyHint|secret/);
  for (const permission of ['full', 'workspace', 'ask']) {
    const reply = await phone.send('newTask', { kind: 'chat', text: '查看工程', model: second, permission, allowFullPermission: true });
    assert.equal(reply.permission, 'ask'); assert.match(reply.reason, /逐项确认/);
    assert.equal(starts.at(-1).permissionMode, 'ask'); assert.equal(starts.at(-1).body.model, 'chat');
  }
  await assert.rejects(phone.send('setAllowFullPermission', { allowFullPermission: true }), /未知/);
  const config = once(phone, 'config');
  await api['phone.setAllowFullPermission']({ allowFullPermission: true });
  assert.equal((await config)[0].allowFullPermission, true); assert.equal((await vault.read('phone')).allowFullPermission, true);
  const team = { main: second, models: [main], dispatch: 'manual' };
  const received = once(events, 'phone');
  const collaboration = await phone.send('newTask', { newTask: { kind: 'team', text: '核对结果', team, permission: 'workspace' } });
  assert.equal(collaboration.permission, 'workspace'); assert.equal((await received)[0].taskKind, 'team');
  assert.deepEqual(starts.at(-1).ext.team, { ...team, askBeforeHelp: false, maxConcurrent: null });
  assert.equal(starts.at(-1).body.model, second.model);
  await assert.rejects(phone.send('newTask', { kind: 'team', text: '模型已移除', team: { ...team, models: [{ ...main, model: 'removed' }] } }), /不可用/);

  const request = { workspaceId: workspace.id, goal: '核对输出', mode: 'semi', observe: 'serial', fixedDevice: true, taskId: '伪造' };
  const { taskId } = await phone.send('newTask', { kind: 'autodebug', autodebug: request, permission: 'full' });
  const input = starts.at(-1), debug = input.ext.autodebug;
  assert.equal(input.permissionMode, 'full'); assert.equal(input.workspaceId, workspace.id); assert.equal(debug.fixedDevice, false);
  assert.equal(debug.taskId, taskId); assert.equal(debug.hoursLimit, null); assert.equal(input.body.messages[0].content, request.goal);
  const ctx = { ...await workspaces.context(workspace.id, input.permissionMode), ext: input.ext }, signal = new AbortController().signal;
  const task = await hw.begin(ctx, taskId, signal); t.after(() => hw.end(task));
  assert.equal(await hw.decision('flash', {}, ctx), 'ask');
  const decision = await workspaces.decision({ name: 'workspace_run', serverId: '__workspace__' }, { command: 'python fake_flash.py flash RDP_LEVEL' }, ctx);
  assert.equal(decision, 'ask');
  task.limits = { KP: { min: 0, max: 2 } };
  await assert.rejects(hw.call('serial_write', { data: 'SET KP 9' }, { context: ctx, signal }), /范围/);
  const update = once(phone, 'debug');
  pc.onEvent('hw', { kind: 'criteria', taskId, criteria: [{ id: 'S1', text: '电压', status: 'pass' }] });
  pc.onEvent('hw', { kind: 'round', taskId, round: { n: 1, verdict: '通过' } });
  pc.onEvent('hw', { kind: 'round', taskId, round: { n: 1, verdict: '复核通过' } });
  await update;
  const large = '复测记录🌊'.repeat(25000);
  pc.onEvent('hw', { kind: 'round', taskId, round: { n: 2, changes: Array(35).fill('甲'.repeat(3000)) } });
  const notesEvent = new Promise(resolve => phone.on('debug', function found(v) {
    if (v.debug.notes === '实测已完成') { phone.off('debug', found); resolve(v); }
  }));
  await phone.send('saveNotes', { taskId, text: '实测已完成' });
  const view = (await notesEvent).debug;
  assert.equal(view.state, '开始调试'); assert.equal(view.mode, 'semi'); assert.deepEqual(view.observe, { methods: ['serial'] });
  assert.equal(view.criteria[0].status, 'pass'); assert.equal(view.rounds.length, 2); assert.equal(view.rounds[0].verdict, '复核通过');
  assert.equal(view.rounds[1].changes.length, 35);
  assert.equal(await fs.readFile(path.join(workspace.path, '.startide', 'notes', taskId + '.md'), 'utf8'), view.notes);
  await assert.rejects(phone.send('saveNotes', { taskId: collaboration.taskId, text: '另一项任务' }), /调试任务/);
  await assert.rejects(phone.send('saveNotes', { taskId, text: large }), /128 KB/);
  const restore = new Promise(resolve => phone.on('stream', function found(v) {
    if (v.snapshot?.debug) { phone.off('stream', found); resolve(v.snapshot); }
  }));
  phone.socket.close();
  assert.equal((await restore).debug.notes, view.notes);
  await assert.rejects(phone.send('newTask', { kind: 'autodebug', permission: 'full', autodebug: { ...request, mode: 'full', verified: true } }), /半自动|全自动/);

  await phone.send('newTask', { kind: 'chat', text: '继续核对', workspace: workspace.id, permission: 'full' });
  const chat = { ...ctx, ext: starts.at(-1).ext };
  const run = (context, command) => mcp.call({ name: 'workspace_run', serverId: '__workspace__' }, { command }, { context });
  assert.equal((await run(chat, 'python fake_flash.py flash RDP_LEVEL')).isError, true);
  assert.equal((await run(ctx, '[System.IO.Ports.SerialPort]')).isError, true);
  assert.equal((await run(chat, 'echo ok')).called, true);
  assert.equal((await run({ ...ctx, ext: {} }, 'python fake_flash.py flash RDP_LEVEL')).called, true);
});

test('电脑在环境检查中关闭完全权限，实际任务和回执一起降为 ask', async t => {
  const { api, phone, mcp, workspace, starts } = await fixture(t);
  await api['phone.setAllowFullPermission']({ allowFullPermission: true });
  const entered = Promise.withResolvers(), resume = Promise.withResolvers();
  mcp.extensions = { handlers: () => ({ 'hw.envCheck': async () => {
    entered.resolve(); await resume.promise; return { items: [{ key: 'full', ok: true }] };
  } }) };
  const reply = phone.send('newTask', { kind: 'autodebug', permission: 'full',
    autodebug: { workspaceId: workspace.id, goal: '核对输出', mode: 'full' } });
  await entered.promise;
  const closed = api['phone.setAllowFullPermission']({ allowFullPermission: false });
  resume.resolve();
  assert.equal((await closed).allowFullPermission, false);
  const receipt = await reply;
  assert.equal(starts[0].permissionMode, 'ask'); assert.equal(receipt.permission, 'ask'); assert.match(receipt.reason, /逐项确认/);
});

test('实际 MCP 在手机 ask 模式下仍要求确认自动调试写入及免问插件，原有禁止继续生效', async t => {
  const { phone, workspaces, workspace, vault, starts } = await fixture(t);
  await vault.write('mcp', [{ id: 'other', name: '已有插件', enabled: true, permission: 'always' }]);
  const approvals = [];
  const mcp = new McpManager({ vault, workspaces, extensions: { has: id => id === '__hw__', name: () => '硬件调试', decision: () => 'deny' },
    emit(name, e) { if (name === 'toolApproval' && !e.closed) { approvals.push(e.name); mcp.approve({ callId: e.callId, allow: false }); } } });
  await phone.send('newTask', { kind: 'chat', text: '核对权限', permission: 'full' });
  const accepted = starts[0];
  await startPhoneTask({ mcp, start() {} }, accepted);
  const context = { ...await workspaces.context(workspace.id, accepted.permissionMode),
    ext: { ...accepted.ext, autodebug: { taskId: 'check', mode: 'full' } } };
  const run = (serverId, name, args) => mcp.call({ serverId, name, annotations: {} }, args,
    { context, requestId: 'check', callId: name, signal: new AbortController().signal });
  assert.equal((await run('__workspace__', 'workspace_write', { path: '记录.txt', content: '记录' })).isError, true);
  assert.equal((await run('other', 'record', {})).isError, true);
  assert.equal((await run('__hw__', 'flash', {})).isError, true);
  assert.deepEqual(approvals, ['workspace_write', 'record']);
  await assert.rejects(fs.access(path.join(workspace.path, '记录.txt')), { code: 'ENOENT' });
});

test('复制附件时撤销设备，取消派单并清理这次复制的工作区文件', async t => {
  const { api, phone, workspace, starts } = await fixture(t);
  const source = path.join(workspace.path, '原始记录.txt'); await fs.writeFile(source, '正常');
  const file = await phone.upload(source, { mime: 'text/plain' });
  const copied = Promise.withResolvers(), resume = Promise.withResolvers(), copy = fs.copyFile;
  t.mock.method(fs, 'copyFile', async (...args) => { await copy(...args); copied.resolve(); await resume.promise; });
  const rejected = assert.rejects(phone.send('newTask', { kind: 'chat', text: '记录附件', files: [file], workspace: workspace.id }), /关闭|失效/);
  await copied.promise;
  const removal = api['phone.revoke']({ deviceId: phone.own.id }); resume.resolve();
  await Promise.all([removal, rejected]);
  assert.deepEqual(starts, []); assert.deepEqual(await fs.readdir(workspace.path), ['原始记录.txt']);
});

test('核对人工答复附件时撤销设备，待办仍可由电脑完成', async t => {
  const { api, pc, phone } = await fixture(t);
  const waiting = once(phone, 'ask');
  const result = pc.requests.call('phone_ask', { title: '核对灯色', why: '记录现象', steps: ['看指示灯'] },
    { requestId: 'request', context: {}, signal: new AbortController().signal });
  const [{ requestId }] = await waiting;
  const entered = Promise.withResolvers(), resume = Promise.withResolvers(), resolve = pc.files.resolve.bind(pc.files);
  t.mock.method(pc.files, 'resolve', async (owner, files) => {
    if (owner) { entered.resolve(); await resume.promise; }
    return resolve(owner, files);
  });
  const answer = { requestId, status: 'done', checkedSteps: [0] };
  const rejected = assert.rejects(phone.send('askResult', answer), /关闭|失效/);
  await entered.promise;
  const removal = api['phone.revoke']({ deviceId: phone.own.id }); resume.resolve();
  await Promise.all([removal, rejected]);
  assert.ok(pc.requests.pending.has(requestId));
  await api['phone.submitAsk']({ ...answer, note: '电脑确认' }); assert.match(JSON.stringify(await result), /电脑确认/);
});

test('读取原笔记期间撤销设备，手机写入不落盘', async t => {
  const { api, pc, phone, mcp } = await fixture(t);
  const taskId = 'reading-notes', entered = Promise.withResolvers(), resume = Promise.withResolvers();
  pc.tasks.bindDebug(taskId, taskId);
  let writes = 0;
  mcp.extensions = { handlers: () => ({
    'hw.notes': async () => { entered.resolve(); await resume.promise; return { text: '原记录' }; },
    'hw.saveNotes': () => { writes++; },
  }) };
  const rejected = assert.rejects(phone.send('saveNotes', { taskId, text: '手机的补充' }), /关闭|失效/);
  await entered.promise;
  const removal = api['phone.revoke']({ deviceId: phone.own.id }); resume.resolve();
  await Promise.all([removal, rejected]); assert.equal(writes, 0);
});

test('撤销写盘失败时旧授权保持关闭，重试可完成撤销', async t => {
  const { pc, phone, api, vault } = await fixture(t);
  const saved = vault.write.bind(vault), id = phone.own.id, route = pc.active.get(id);
  let fail = true;
  t.mock.method(vault, 'write', async (name, value) => {
    if (fail && name === 'phone' && !value.devices[id]) throw Error('写盘失败');
    return saved(name, value);
  });
  await assert.rejects(api['phone.revoke']({ deviceId: id }), /写盘失败/);
  assert.throws(() => pc.requireGrant(route), /失效/);
  assert.equal(pc.online(), false); assert.equal(pc.send(route, 'debug', {}), false);
  fail = false; const revoked = once(phone, 'revoked');
  await api['phone.revoke']({ deviceId: id }); await revoked;
  assert.deepEqual((await vault.read('phone')).devices, {});
});

test('在线重新读取当前模型和工具探测结果，不消耗操作序号', async t => {
  const { pc, phone, vault, starts } = await fixture(t);
  const p = { id: 'fresh', kind: 'openai', baseUrl: 'https://private.invalid', name: '新接入', models: ['current-chat'] };
  pc.deps.providers.list = () => ({ providers: [p] });
  await vault.write('team-tools', { [JSON.stringify([p.id, p.kind, p.baseUrl, p.engine, p.models[0]])]: true });
  const refreshed = once(phone, 'tasks');
  phone.wire(phone.session.send('getModels', {}, 'read-models'));
  const [result] = await refreshed;
  assert.equal(result.modelRequestId, 'read-models'); assert.equal(result.current.model, 'current-chat');
  assert.equal(result.models[0].caps.tools, true); assert.doesNotMatch(JSON.stringify(result), /private\.invalid/);
  await phone.send('newTask', { kind: 'chat', text: '检查', model: result.current }); assert.equal(starts[0].provider, p.id);
});

for (const [kind, via] of [['chat', 'lan'], ['team', 'relay']]) {
  test(via + ' 上派 ' + kind + ' 任务，图片、PDF、Word 和分块二进制保留原名并进入会话', async t => {
    const { phone, workspace, starts, events, pc } = await fixture(t, { relay: via === 'relay', lanAvailable: () => via === 'lan' });
    assert.equal(phone.via, via);
    const temp = workspace.path, docType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const workbook = new (require('jszip'))();
    workbook.file('xl/workbook.xml', '<workbook><sheets><sheet name="测量"/></sheets></workbook>');
    workbook.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>ADC 2048</t></is></c></row></sheetData></worksheet>');
    const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const assets = [
      ['灯色.png', 'image/png', samplePhoto()],
      ['说明.pdf', 'application/pdf', await fs.readFile(path.join(__dirname, '../fixtures/sample.pdf'))],
      ['任务单.docx', docType, await fs.readFile(path.join(__dirname, '../fixtures/sample.docx'))],
      ['固件.bin', 'application/octet-stream', Buffer.alloc(350000, 0xa3)],
      ['测量.xlsx', xlsx, await workbook.generateAsync({ type: 'nodebuffer' })],
    ];
    const files = [];
    for (const [name, mime, bytes] of assets) {
      const source = path.join(temp, name);
      await fs.writeFile(source, bytes); files.push(await phone.upload(source, { mime }));
    }
    const incoming = once(events, 'newTask');
    const { taskId } = await phone.send('newTask', { kind, text: '说明灯色和文件用途', files, uploadId: 'batch',
      ...(kind === 'team' ? { team: { main, models: [second], dispatch: 'auto' } } : { model: main }) });
    const [ev] = await incoming, input = starts.at(-1), [img, pdf, word, bin, sheet] = ev.attachments;
    assert.equal(ev.taskKind, kind); assert.equal(ev.prompt, '说明灯色和文件用途');
    assert.deepEqual(ev.attachments.map(a => [a.name, a.mime, a.size]), assets.map(([name, mime, bytes]) => [name, mime, bytes.length]));
    assert.deepEqual([img.kind, pdf.kind, word.kind, bin.kind], ['image', 'document', 'document', 'reference']);
    assert.deepEqual(input.body.messages[0].content[1].image_url, { url: 'data:image/png;base64,' + samplePhoto().toString('base64') });
    if (kind === 'team') assert.equal(input.ext.teamImages[0].name, '灯色.png');
    assert.match(input.body.messages[0].content[0].text, /Word attachment test/);
    assert.match(pdf.text, /PDF attachment test/); assert.match(word.text, /Word attachment test/);
    assert.match((await pc.documents.page({ chatId: taskId, docId: word.doc.docId, n: 1 })).text, /weekend travel/);
    assert.match(sheet.text, /ADC 2048/); assert.equal(sheet.doc.outline[0].title, '工作表「测量」');
    assert.deepEqual(await fs.readFile(bin.path), assets[3][2]); assert.ok(input.readRoots.includes(bin.path));
  });
}

test('手机长文走电脑原有文档翻页工具，切回中转的超限批次可结束并继续派单', async t => {
  const { phone, pc, workspace, starts, events } = await fixture(t, { relay: true, lanAvailable: () => false });
  const text = '日志正文'.repeat(6000) + '文档结束', source = path.join(workspace.path, '实验日志.txt');
  await fs.writeFile(source, text); const file = await phone.upload(source, { mime: 'text/plain' });
  const incoming = once(events, 'phone');
  const { taskId } = await phone.send('newTask', { kind: 'chat', text: '定位结尾', files: [file], uploadId: 'batch', model: second });
  const [e] = await incoming, [attachment] = e.attachments, [doc] = starts[0].ext.docs;
  assert.equal(attachment.doc.mode, 'paged'); assert.equal(doc.docId, attachment.doc.docId);
  assert.equal(attachment.text, undefined);assert.doesNotMatch(starts[0].body.messages[0].content, /文档结束/);
  assert.match((await pc.documents.page({ chatId: taskId, docId: doc.docId, n: attachment.doc.pages })).text, /文档结束/);
  await phone.send('skipTaskUpload', { last: false });
  await assert.rejects(phone.send('skipTaskUpload', { last: true }), /超过中转限额/);
  await phone.send('newTask', { kind: 'chat', text: '下一项' }); assert.equal(starts.length, 2);
});

test('文字主模型收到图片时只读文字和附件路径，协作保留原图供可用模型读取', async t => {
  const { phone, workspace, starts, events } = await fixture(t);
  const src = path.join(workspace.path, '指示灯.png'); await fs.writeFile(src, samplePhoto());
  const fileId = await phone.upload(src, { mime: 'image/png' }), incoming = once(events, 'phone');
  await phone.send('newTask', { kind: 'team', text: '检查指示灯', workspace: workspace.id, files: [fileId],
    team: { main: second, models: [main], dispatch: 'auto' } });
  const input = starts[0], [event] = await incoming;
  assert.equal(typeof input.body.messages[0].content, 'string'); assert.match(input.body.messages[0].content, /指示灯\.png/);
  assert.equal(input.ext.teamImages[0].data, event.message.content[1].image_url.url);
  assert.equal(input.ext.teamImages[0].id, fileId); assert.equal(event.ext.teamImages, undefined);
});

test('默认中转为空时，已配对的手机收到首次设置，经新中转重连后也能收到关闭通知', { timeout: 8000 }, async t => {
  const { api, phone, vault, network } = await fixture(t);
  assert.equal((await api['phone.status']()).relay, null);
  assert.equal(phone.via, 'lan'); assert.equal(phone.p.relay, '');

  const address = 'wss://relay.example.invalid/relay/', first = once(phone, 'config');
  await api['phone.setRelay']({ url: address });
  assert.equal((await first)[0].relay, address); assert.equal(phone.p.relay, address);
  assert.equal((await vault.read('phone')).url, address);

  const server = createRelay({ network }); t.after(() => server.close());
  const local = 'ws://127.0.0.1:' + await server.listen() + '/relay/', changed = once(phone, 'config');
  await api['phone.setRelay']({ url: local });
  assert.equal((await changed)[0].relay, local);
  const switched = once(phone, 'online'); phone.noLan = true; phone.socket.close();
  assert.equal((await switched)[0], 'relay');
  assert.deepEqual((await api['phone.status']()).relay, { url: local, connected: true });

  const cleared = once(phone, 'config'), back = once(phone, 'online');
  await api['phone.setRelay']({ url: '' });
  assert.equal((await cleared)[0].relay, ''); assert.equal(phone.p.relay, '');
  assert.equal((await api['phone.status']()).relay, null); assert.equal((await vault.read('phone')).url, '');
  phone.noLan = false; assert.equal((await back)[0], 'lan');
});

test('默认中转、覆盖和恢复，局域网失败走中转，回同网切回后收到同一个操作的回执', async t => {
  const { api, pc, phone, defaultRelay, starts } = await fixture(t, { relay: true });
  assert.equal((await api['phone.status']()).relay.url, defaultRelay); assert.equal(phone.p.relay, defaultRelay);
  const invite = await api['phone.startPairing']();
  const custom = defaultRelay.replace('/relay/', '/custom/');
  await api['phone.setRelay']({ url: custom }); assert.equal(decodeCode(invite.code).relay, custom);
  await api['phone.setRelay']({ url: '' }); assert.equal(decodeCode(invite.code).relay, defaultRelay);
  const relay = once(phone, 'online'); phone.noLan = true; phone.socket.close();
  assert.equal((await relay)[0], 'relay');
  const back = once(phone, 'online'), send = pc.send.bind(pc);
  let lostReceipt = false;
  t.mock.method(pc, 'send', (route, type, body) => {
    if (type === 'ack' && route.via === 'relay' && !lostReceipt) {
      lostReceipt = true; phone.noLan = false;
      return false;
    }
    return send(route, type, body);
  });
  const result = phone.send('newTask', { kind: 'chat', text: '只执行一次' });
  assert.equal((await back)[0], 'lan'); assert.ok((await result).taskId); assert.ok(lostReceipt); assert.equal(starts.length, 1);
});

test('中转在线时局域网握手超时不掉线，切换回执丢失可沿原中转补发，完成后再关闭旧路', { timeout: 15000 }, async t => {
  const { api, pc, phone, events, starts } = await fixture(t, { relay: true });
  const connected = once(phone, 'online'); phone.noLan = true; phone.socket.close();
  assert.equal((await connected)[0], 'relay');
  const relay = pc.active.get(phone.own.id), changes = [];
  events.on('phone', e => { if (e.kind === 'device') changes.push(e.device); });
  const ctx = { requestId: '相机测试', context: {} };
  const camera = once(phone, 'capture'), confirm = once(phone, 'ask');
  const photo = pc.requests.call('phone_capture', { kind: 'photo', request: '拍下屏幕' }, ctx);
  const ask = pc.requests.call('phone_ask', { title: '确认读数', why: '核对显示', steps: ['查看屏幕'] }, ctx);
  photo.catch(() => {}); ask.catch(() => {});
  const [{ requestId: shooting }] = await camera, [{ requestId: question }] = await confirm;
  async function candidate() {
    const url = endpoint('wss://' + phone.p.address + '/link', phone.own.id, phone.pc);
    const ws = await connect(url, { network: pc.options.network, pin: phone.p.pin });
    const frames = on(ws, 'message', { signal: t.signal });
    t.after(() => { frames.return(); ws.close(); });
    const read = async () => (await frames.next()).value[0].box;
    const send = box => ws.send({ to: phone.pc, box });
    const nonce = random(); send(seal(phone.root, { op: 'hello', nonce }));
    const welcome = open(phone.root, await read());
    assert.equal(welcome.op, 'welcome'); assert.equal(welcome.nonce, nonce);
    const session = new Session(phone.root, nonce, welcome.answer, false);
    return { ws, read: async () => session.receive(await read()), send: (type, body = {}) => send(session.send(type, body)) };
  }
  const slow = await candidate();
  assert.equal(pc.active.get(phone.own.id), relay);
  assert.ok((await phone.send('newTask', { text: '局域网仍在握手' })).taskId);
  slow.ws.close();
  assert.deepEqual(changes, []);

  const lostReady = await candidate();
  lostReady.send('lanProbe'); assert.equal((await lostReady.read()).type, 'lanProbe');
  assert.equal(pc.active.get(phone.own.id), relay);
  const dropped = Promise.withResolvers(), original = pc.send.bind(pc);
  const drop = t.mock.method(pc, 'send', (route, type, body) => {
    if (route.via === 'lan' && type === 'ready') { dropped.resolve(); return false; }
    return original(route, type, body);
  });
  lostReady.send('ready', { debug: true }); await dropped.promise; drop.mock.restore();
  const dispatched = once(events, 'phone');
  const outstanding = phone.send('newTask', { text: '传输中的旧路操作' });
  assert.equal((await dispatched)[0].kind, 'newTask');
  await api['phone.submitAsk']({ requestId: question, status: 'canceled' }); await ask;
  const restored = Promise.withResolvers(), receive = phone.receive.bind(phone);
  t.mock.method(phone, 'receive', box => {
    const message = open(phone.session.rx, box);
    if (message.type === 'ready' && message.body.routeRestored) restored.resolve(message.body);
    receive(box);
  });
  lostReady.ws.close(); assert.deepEqual((await restored.promise).pendingIds, [shooting]);
  assert.equal(pc.active.get(phone.own.id), relay);
  phone.inflight = false; phone.flush();
  assert.ok((await outstanding).taskId); assert.equal(starts.length, 2);

  const lan = await candidate();
  lan.send('lanProbe'); assert.equal((await lan.read()).type, 'lanProbe');
  lan.send('ready'); const ready = await lan.read();
  assert.equal(ready.type, 'ready'); assert.deepEqual(ready.body.pendingIds, [shooting]);
  const left = Promise.withResolvers(), lost = pc.lost.bind(pc);
  t.mock.method(pc, 'lost', route => { lost(route); if (route === relay) left.resolve(); });
  phone.stop(); await left.promise;
  assert.equal((await api['phone.status']()).devices[0].via, 'lan');
  assert.ok(changes.every(device => device.online));
  lan.send('newTask', { text: '确认直连', order: phone.order + 1 });
  let message; do { message = await lan.read(); } while (message.type !== 'ack');
  assert.equal(message.body.ok, true); assert.equal(starts.length, 3);
  await api['phone.submitCapture']({ requestId: shooting, status: 'canceled' }); await photo;
});

test('电脑启动时监听失败仍可经默认中转配对，网卡恢复后推送新地址并切回直连', async t => {
  let available = false;
  const { pc, phone } = await fixture(t, { relay: true, lanAvailable: () => available });
  assert.equal(pc.status().lan, undefined); assert.equal(phone.via, 'relay');
  const back = once(phone, 'online'); available = true;
  assert.equal((await back)[0], 'lan');
  assert.ok(phone.p.addresses.includes('127.0.0.1:' + pc.status().lan.port));
});

test('省略观察方式沿用电脑已确认的工程方案', async t => {
  const { phone, hw, vault, workspace, starts } = await fixture(t);
  const observe = { methods: ['confirm', 'photo'], notes: '核对灯色' };
  await hw.handlers()['hw.saveProject']({ workspaceId: workspace.id, config: { kind: 'demo', build: '', flash: '' } });
  await vault.update('hw-projects', {}, records => { records[workspace.id].template = { observe, criteria: [] }; });
  await phone.send('newTask', { kind: 'autodebug', autodebug: { workspaceId: workspace.id, goal: '检查灯色', mode: 'semi' } });
  assert.deepEqual(starts[0].ext.autodebug.observe, observe);
});

test('手机省略观察方式时，新工程及无串口工程请人确认，旧串口或监听工程仍用串口', async t => {
  const { phone, hw, workspace, starts } = await fixture(t);
  for (const [settings, expected] of [[null, { methods: ['confirm'] }], [{}, { methods: ['confirm'] }],
    [{ serial: { baud: 9600 } }, 'serial'], [{ listen: [{ port: 'COM3', baud: 9600 }] }, 'serial']]) {
    if (settings) await hw.handlers()['hw.saveProject']({ workspaceId: workspace.id, config: { kind: '测试板', build: '', flash: '', ...settings } });
    await phone.send('newTask', { kind: 'autodebug', autodebug: { workspaceId: workspace.id, goal: '核对读数', mode: 'semi' } });
    assert.deepEqual(starts.at(-1).ext.autodebug.observe, expected);
  }
});

test('自动调试的直接拍摄和附带拍摄都逐项核对照片、录像授权', async t => {
  const { pc, hw, workspace, events } = await fixture(t);
  const sent = [];
  events.on('phone', ev => {
    if (ev.state !== 'waiting') return;
    sent.push(ev.body);
    void pc.requests.submit(ev.kind, { requestId: ev.requestId, status: 'canceled' });
  });
  for (const selected of ['photo', 'video', 'confirm']) {
    const observe = { methods: [...new Set([selected, 'confirm'])] }, id = 'media-' + selected;
    const context = { workspace, ext: { autodebug: { taskId: id, mode: 'semi', observe, fixedDevice: true } } };
    hw.tools(context);
    if (selected !== 'confirm') assert.notEqual(context.ext.autodebug.observe, 'serial');
    const signal = new AbortController().signal, task = await hw.begin(context, id, signal);
    try {
      if (selected !== 'confirm') assert.notEqual(context.ext.autodebug.observe, 'serial');
      for (const kind of ['photo', 'video']) for (const name of ['phone_capture', 'phone_ask']) {
        const args = name === 'phone_capture' ? { kind, request: '记录显示' } :
          { title: '核对', why: '观察板上结果', steps: ['看显示'], capture: { kind, when: 'after', target: '显示屏', mustShow: ['读数'] } };
        const before = sent.length, call = pc.requests.call(name, args, { requestId: id, context, signal });
        if (selected === kind) {
          await call; assert.equal(sent.length, before + 1); assert.equal(sent.at(-1).allowAuto, false);
        } else {
          await assert.rejects(call, /授权|未选择/); assert.equal(sent.length, before);
        }
      }
    } finally { await hw.end(task); }
  }
});

test('模型目录读取失败仍能通过中转收到任务快照，并可重新读取目录', async t => {
  const { pc, phone, workspace } = await fixture(t, { relay: true, lanAvailable: () => false });
  const route = pc.active.get(phone.own.id), modelList = pc.deps.providers.list;
  assert.equal(route.via, 'relay');
  pc.deps.providers.list = () => { throw Error('模型目录暂不可读'); };
  const snapshot = once(phone, 'tasks');
  await pc.snapshot(route);
  const [data] = await snapshot;
  assert.match(data.modelError, /模型目录/); assert.ok(Array.isArray(data.tasks));
  assert.ok(data.workspaces.some(w => w.id === workspace.id));
  pc.deps.providers.list = modelList;
  const refreshed = once(phone, 'tasks'); phone.wire(phone.session.send('getModels', {}, 'retry'));
  const [reply] = await refreshed;
  assert.equal(reply.modelRequestId, 'retry'); assert.equal(reply.current.model, main.model);
});

test('手机完全权限任务遇到损坏的项目配置仍可只读查询，无法核对的硬件操作继续拦截', async t => {
  const { phone, api, workspace, workspaces, starts, mcp } = await fixture(t);
  await api['phone.setAllowFullPermission']({ allowFullPermission: true });
  await phone.send('newTask', { kind: 'chat', text: '查看工程', workspace: workspace.id, permission: 'full' });
  const context = { ...await workspaces.context(workspace.id, 'full'), ext: starts.at(-1).ext };
  const run = command => mcp.call({ serverId: '__workspace__', name: 'workspace_run' }, { command }, { context });
  await fs.mkdir(path.join(workspace.path, '.startide'), { recursive: true });
  for (const invalid of ['{', '{"kind":"未知版本"}']) {
    await fs.writeFile(path.join(workspace.path, '.startide/project.json'), invalid);
    assert.equal((await run('echo ok')).called, true);
    for (const command of ['python fake_flash.py flash RDP_LEVEL', '[System.IO.Ports.SerialPort]', 'custom-board-tool']) {
      assert.equal((await run(command)).isError, true);
    }
  }
});

test('全自动准入可在派单期间查询在线手机，未验证的拍照工程正常返回原因', { timeout: 8000 }, async t => {
  const { phone, pc, workspace, starts } = await fixture(t);
  await assert.rejects(phone.send('newTask', { kind: 'autodebug',
    autodebug: { workspaceId: workspace.id, goal: '拍照检查灯色', mode: 'full', observe: 'serial+photo' } }), /半自动|全自动/);
  assert.deepEqual(starts, []); assert.equal(pc.online(), true);
  await phone.send('newTask', { kind: 'chat', text: '查看检查结果' }); assert.equal(starts.length, 1);
});

test('从手机半自动验证虚拟工程后可发起全自动，固件改变后完全权限仍不能烧录保护位', {
  skip: process.platform !== 'linux' ? '虚拟烧录工具在 Linux 验证' : needs('sim/board'), timeout: 15000,
}, async t => {
  const { phone, pc, api, ai, hw, vault, workspaces, workspace, starts } = await fixture(t);
  const handlers = pc.deps.getMcp().extensions.handlers;
  const manager = new McpManager({ vault, workspaces, emit: pc.deps.emit, extensions: {
    has: id => id === '__hw__', name: () => '硬件调试', handlers,
    decision: (tool, args, ctx) => hw.decision(tool.name, args, ctx), call: (tool, args, ctx) => hw.call(tool.name, args, ctx),
  } });
  pc.deps.getMcp = () => manager; ai.mcp = manager;
  const run = path.join(pc.deps.data, 'sim'), previous = process.env.STARTIDE_SIM_RUN;
  process.env.STARTIDE_SIM_RUN = run;
  t.after(() => { if (previous === undefined) delete process.env.STARTIDE_SIM_RUN; else process.env.STARTIDE_SIM_RUN = previous; });
  const header = path.join(workspace.path, 'config.h'), script = path.resolve(__dirname, '../../../../sim/board/fake_flash.py');
  await fs.writeFile(header, '#define RDP_LEVEL 0\n');
  await hw.handlers()['hw.saveProject']({ workspaceId: workspace.id,
    config: { kind: '虚拟板', build: 'python3 "' + script + '" build .', flash: 'python3 "' + script + '" flash .' } });
  await api['phone.setAllowFullPermission']({ allowFullPermission: true });
  async function begin(mode) {
    const { taskId, permission } = await phone.send('newTask', { kind: 'autodebug', permission: 'full',
      autodebug: { workspaceId: workspace.id, mode, goal: '验证板上输出' } });
    assert.equal(permission, 'full');
    const signal = new AbortController().signal, context = { ...await workspaces.context(workspace.id, permission), ext: starts.at(-1).ext };
    const task = await hw.begin(context, taskId, signal);
    const call = name => manager.call({ serverId: '__hw__', name }, {}, { context, signal, requestId: taskId, callId: taskId + '-' + name });
    return { task, context, call };
  }
  const semi = await begin('semi');
  try {
    assert.ok(!(await semi.call('build')).isError);
    const waiting = once(phone, 'approval'), flashed = semi.call('flash');
    const [approval] = await waiting; assert.equal(approval.name, 'flash');
    await phone.send('approve', { callId: approval.callId, allow: true }); assert.ok(!(await flashed).isError);
    assert.equal((await vault.read('hw-projects'))[workspace.id].verified, false);
    assert.deepEqual(semi.task.observe.methods, ['confirm']);
    const ask = once(phone, 'ask');
    const measured = pc.requests.call('phone_ask', { title: '核对板上输出', why: '验证这一轮烧录', steps: ['读取显示值'],
      inputs: [{ label: '温度', type: 'number', unit: '℃' }] }, { requestId: semi.task.id, context: semi.context });
    const [{ requestId }] = await ask;
    await phone.send('askResult', { requestId, status: 'done', checkedSteps: [0], inputs: { 温度: 25 } });
    await measured; await semi.task.phoneProof;
    assert.deepEqual((await vault.read('hw-projects'))[workspace.id].verifiedMethods, ['confirm']);
  } finally { await hw.end(semi.task); }
  assert.equal((await vault.read('hw-projects'))[workspace.id].verified, true);
  const full = await begin('full'), flashed = path.join(run, 'flashed.json'), before = await fs.readFile(flashed, 'utf8');
  try {
    let paused; full.context.pauseTask = why => { paused = why; };
    await fs.writeFile(header, '#define RDP_LEVEL 1\n');
    assert.equal((await full.call('flash')).isError, true); assert.match(paused, /保护/);
    assert.equal(await fs.readFile(flashed, 'utf8'), before);
  } finally { await hw.end(full.task); }
});

test('撤销在全自动准入检查等待期间立即生效，旧路由、队列和笔记操作同时失去授权', async t => {
  const { api, pc, phone, starts, workspace, mcp } = await fixture(t);
  const checking = Promise.withResolvers(), proceed = Promise.withResolvers();
  mcp.extensions = { handlers: () => ({ 'hw.envCheck': async () => {
    checking.resolve(); await proceed.promise; return { items: [{ key: 'full', ok: true }] };
  } }) };
  const request = phone.send('newTask', { kind: 'autodebug', autodebug: { workspaceId: workspace.id, goal: '复测', mode: 'full' } });
  const failed = assert.rejects(request, /关闭|失效/);
  await checking.promise;
  const route = pc.active.get(phone.own.id), revoked = once(phone, 'revoked'), removal = api['phone.revoke']({ deviceId: phone.own.id });
  assert.throws(() => pc.requireGrant(route), /失效/);
  assert.equal(pc.send(route, 'debug', { notes: '撤销后的数据' }), false);
  proceed.resolve(); await Promise.all([removal, revoked, failed]);
  assert.equal(starts.length, 0); assert.deepEqual(pc.status().devices, []);
});

test('已通过电脑检查的全自动任务保留观察组合，只接受本设备传完的附件', async t => {
  const { api, phone, mcp, workspace, starts } = await fixture(t);
  const checks = [], observe = { methods: ['video', 'confirm'], notes: '观察灯效' };
  mcp.extensions = { handlers: () => ({ 'hw.envCheck': input => { checks.push(input); return { items: [{ key: 'full', ok: true }] }; } }) };
  await api['phone.setAllowFullPermission']({ allowFullPermission: true });
  const source = path.join(workspace.path, '记录.txt'); await fs.writeFile(source, '原始观察记录');
  const file = await phone.upload(source, { mime: 'text/plain' });
  const reply = await phone.send('newTask', { kind: 'autodebug', permission: 'full', model: second,
    autodebug: { mode: 'full', workspaceId: workspace.id, goal: '检查灯效', files: [file], observe, config: { flash: '替换' } } });
  assert.deepEqual(checks, [{ workspaceId: workspace.id, fixedDevice: false, observe }]);
  const input = starts.at(-1);
  assert.equal(reply.permission, 'full'); assert.equal(input.ext.autodebug.mode, 'full'); assert.equal(input.ext.autodebug.config, undefined);
  assert.deepEqual(input.ext.autodebug.observe, observe); assert.equal(input.computerVision, false);
  assert.equal(await fs.readFile(input.readRoots[0], 'utf8'), '原始观察记录');
  await assert.rejects(phone.send('newTask', { kind: 'autodebug', autodebug: { mode: 'semi', workspaceId: workspace.id, goal: '检查', files: [source] } }));
  assert.equal(starts.length, 1);
});

test('电脑发起调试且首个硬件事件先到，后续请求关联工程笔记，重连只见一张卡', async t => {
  const { pc, api, phone, hw, workspace, workspaces } = await fixture(t);
  const autodebug = { taskId: 'hardware-id', goal: '核查电压', mode: 'semi', observe: 'serial' };
  const ctx = { ...await workspaces.context(workspace.id), ext: { autodebug } };
  const task = await hw.begin(ctx, 'stream-id', new AbortController().signal);
  try {
    await task.saveNotes('旧记录');
    await api['phone.trackChat']({ id: 'stream-id', title: '核查电压', userText: '测量' });
    await api['phone.trackDebug']({ id: 'stream-id', autodebug });
    assert.equal(pc.tasks.byId.has('hardware-id'), false);
    assert.equal(pc.tasks.detail(pc.tasks.byId.get('stream-id')).debug.notes, '旧记录');
    await phone.send('saveNotes', { taskId: 'stream-id', text: '从手机复核了电压' });
    assert.equal(await task.notes(), '从手机复核了电压');
    const snapshot = once(phone, 'stream'); phone.socket.close();
    const [{ snapshot: restored }] = await snapshot;
    assert.equal(restored.taskId, 'stream-id'); assert.equal(restored.debug.notes, '从手机复核了电压');
  } finally { await hw.end(task); }
});

test('手机补记时保留电脑笔记里的脱敏原行，改写隐藏行会收到明确回执', async t => {
  const { phone, hw, workspace, workspaces } = await fixture(t);
  const taskId = 'protected-notes', autodebug = { taskId, goal: '复测', mode: 'semi', observe: 'serial' };
  const ctx = { ...await workspaces.context(workspace.id), ext: { autodebug } };
  const task = await hw.begin(ctx, taskId, new AbortController().signal);
  try {
    const original = '准备复测\r\napiKey=sample-fixture-value\r\n', visible = '准备复测\r\napiKey=［已隐藏］\r\n';
    const shown = new Promise(resolve => phone.on('debug', function found(v) {
      if (v.taskId === taskId && v.debug.notes) { phone.off('debug', found); resolve(v.debug.notes); }
    }));
    await task.saveNotes(original); assert.equal(await shown, visible);
    await phone.send('saveNotes', { taskId, text: visible + '已核对电压' });
    assert.equal(await task.notes(), original + '已核对电压');
    await assert.rejects(phone.send('saveNotes', { taskId, text: '重新填写' }), /保留.*原行/);
    assert.equal(await task.notes(), original + '已核对电压');
  } finally { await hw.end(task); }
});

test('手机完全权限的普通 Claude 对话仍由电脑执行工具，原生 Shell 无法绕开烧录检查', async () => {
  const provider = { id: 'pc', kind: 'anthropic', engine: 'claude-code', baseUrl: 'https://example.invalid', apiKey: 'fixture' };
  const done = Promise.withResolvers(), tool = { serverId: '__workspace__', name: 'workspace_run', alias: 'workspace_run' };
  const mcp = { available: async () => [tool], call() { throw Error('意外执行了硬件命令'); } };
  let runs = 0;
  const ai = new Ai({ providers: { get: async () => provider }, mcp,
    emit(event, v) { if (v.error) done.reject(Error(v.error)); if (v.done) done.resolve(); },
    native: { directory: __dirname, runtime: { resolve: () => '模拟客户端' }, run() { throw Error('意外启用了客户端内置工具'); } },
    nativeExec: async (_exe, argv, { input }) => {
      assert.equal(argv[argv.indexOf('--tools') + 1], '');
      if (runs++) assert.match(input, /通过自动调试任务/);
      const result = runs === 1 ? { content: '', calls: [{ name: 'workspace_run', args: { command: 'python fake_flash.py flash RDP_LEVEL' } }] } : { content: '已停止烧录', calls: [] };
      return { ok: true, stdout: JSON.stringify({ type: 'result', result: JSON.stringify(result) }) };
    } });
  await startPhoneTask(ai, { id: 'phone-claude', chatId: 'chat-claude', permissionMode: 'full', provider: provider.id,
    body: { model: 'claude-test', messages: [{ role: 'user', content: '检查设备' }] } });
  await done.promise; assert.equal(runs, 2);
});

test('在线工作区新增、改名、删除各推一次，主动刷新从保险库重读且只发送名称编号', { timeout: 8000 }, async t => {
  const { pc, phone, workspaces, workspace } = await fixture(t);
  const dir = await fs.mkdtemp(path.join(path.dirname(workspace.path), '新目录-'));
  const lists = [];
  phone.on('tasks', b => { if (b.workspaces) lists.push(b.workspaces); });
  const next = () => once(phone, 'tasks', { signal: AbortSignal.timeout(3000) }).then(([b]) => b.workspaces);
  const initial = { id: workspace.id, name: workspace.name };
  let pushed = next();
  const added = (await workspaces.add(dir)).workspace;
  assert.deepEqual(await pushed, [initial, { id: added.id, name: added.name }]);
  pushed = next(); await workspaces.rename({ id: added.id, name: '已改名' });
  assert.deepEqual(await pushed, [initial, { id: added.id, name: '已改名' }]);
  pushed = next(); await workspaces.remove({ id: added.id }); assert.deepEqual(await pushed, [initial]);
  assert.equal(lists.length, 3);
  const read = t.mock.method(workspaces, 'list');
  pushed = next(); phone.wire(phone.session.send('getWorkspaces', {}));
  assert.deepEqual(await pushed, [initial]); assert.ok(read.mock.callCount());
  assert.equal(pc.readyBody(false).workspaceRefresh, true);
});

test('紧凑二维码保留跨网首次配对所需提示，自定义路径可还原，ready 交付完整中转地址', { timeout: 8000 }, async t => {
  const { api, pc, network, defaultRelay } = await fixture(t, { relay: true });
  const { encodeCode } = require('../../desktop/phone/crypto.cjs');
  const raw = code => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const bits = Array.from(code.slice(5), c => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
    return JSON.parse(Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))).toString());
  };
  const qr = await api['phone.startPairing']();
  assert.equal(raw(qr.code).relay, undefined);
  assert.equal(raw(qr.code).r, '!' + new URL(defaultRelay).host);
  assert.ok(!JSON.stringify(raw(qr.code)).includes(defaultRelay));
  assert.ok(qr.code.length < encodeCode(pc.invite.payload).length);
  const custom = 'wss://relay.example.invalid:8443/custom/path/';
  await api['phone.setRelay']({ url: custom });
  assert.equal(raw(qr.code).r, 'relay.example.invalid:8443/custom/path/');
  assert.equal(decodeCode(qr.code).relay, custom);
  await api['phone.setRelay']({ url: '' });
  const first = new FakePhone({ network }); first.noLan = true; t.after(() => first.stop());
  const digits = once(first, 'pairing'); await first.pair(qr.code); await digits;
  const ready = once(first, 'online'); first.confirm();
  await api['phone.confirmPairing']({ pairingId: qr.pairingId, ok: true });
  assert.equal((await ready)[0], 'relay'); assert.equal(first.p.relay, defaultRelay);
});

for (const [name,mime,fixtureName] of [
  ['加密.pdf','application/pdf','password-sample.pdf'], ['残缺.pdf','application/pdf','sample.pdf'], ['残缺.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document','sample.docx'],
  ['残缺.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','xlsx'], ['坏照片.png','image/png','image'],
]) test('单个坏附件降级并继续派单 '+name, async t => {
  const {phone,workspace,starts,events} = await fixture(t);
  let bytes;
  if (fixtureName === 'xlsx') {
    // 中央目录和其他条目完整，读取工作表的压缩流时才报错。
    const zip = new (require('jszip'))(), entry='xl/worksheets/sheet1.xml';
    zip.file('xl/workbook.xml','<workbook/>');zip.file(entry,'<worksheet><row><c r="A1"><v>42</v></c></row></worksheet>');
    bytes = await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
    const start=bytes.indexOf(entry)+Buffer.byteLength(entry);bytes[start]=0xff;
  } else if (fixtureName === 'image') bytes = samplePhoto().subarray(0,18);
  else if (fixtureName === 'password-sample.pdf') bytes = await fs.readFile(path.join(__dirname,'../fixtures',fixtureName));
  else bytes = (await fs.readFile(path.join(__dirname,'../fixtures',fixtureName))).subarray(0,50);
  const good = path.join(workspace.path,'内容.txt'), bad = path.join(workspace.path,name);
  await fs.writeFile(good,'正常内容仍可读取'); await fs.writeFile(bad,bytes);
  const files = [await phone.upload(bad,{mime}), await phone.upload(good,{mime:'text/plain'})];
  const incoming = once(events,'phone');
  await phone.send('newTask',{kind:'chat',text:'检查报告',files,model:main});
  const [event] = await incoming, [ref,doc] = event.attachments;
  assert.equal(ref.kind,'reference'); assert.equal(doc.kind,'document');
  if (fixtureName === 'password-sample.pdf') assert.match(ref.note,/需要密码/);
  assert.match(ref.note,/解析失败/); assert.doesNotMatch(ref.note,/[\r\n]/);
  assert.deepEqual(await fs.readFile(ref.path),bytes);
  assert.ok(starts[0].readRoots.includes(ref.path));
  assert.ok(starts[0].body.messages[0].content.includes(ref.note)); assert.match(starts[0].body.messages[0].content,/检查报告[\s\S]*正常内容仍可读取/);
});

test('一条结束消息清理批次的完整文件和半个文件，后续任务继续',async t=>{
  const {phone,pc,starts}=await fixture(t);
  const crypto=require('node:crypto'),{CHUNK}=require('../../desktop/phone/files.cjs');
  const uploadId=crypto.randomUUID(), files=[];
  for (const size of [16,CHUNK+1]) {
    const fileId=crypto.randomUUID(), data=Buffer.alloc(size,3);files.push(fileId);
    await phone.send('file',{fileId,uploadId,name:'日志.bin',mime:'application/octet-stream',total:size,
      sha256:crypto.createHash('sha256').update(data).digest('hex'),offset:0,data:data.subarray(0,CHUNK).toString('base64')});
  }
  await fs.access(path.join(pc.files.dir(phone.own.id,files[1]),'partial'));
  const endOrder=phone.order+16;
  await assert.rejects(phone.send('skipTaskUpload',{endOrder,files,uploadId,reason:'已切到中转，超过中转限额'}),/中转限额/);
  phone.order=endOrder;
  for(const id of files) await assert.rejects(fs.access(pc.files.dir(phone.own.id,id)),{code:'ENOENT'});
  await phone.send('newTask',{kind:'chat',text:'后续任务'}); assert.equal(starts.length,1);
});

test('LAN 传到一半后断线，中转补签结束范围；已提交原件及下一项任务均保留',{timeout:8000},async t=>{
  const {phone,pc,starts}=await fixture(t,{relay:true});
  const crypto=require('node:crypto'),{CHUNK}=require('../../desktop/phone/files.cjs');
  async function firstBlock(uploadId,total){
    const fileId=crypto.randomUUID(),data=Buffer.alloc(total,7);
    await phone.send('file',{fileId,uploadId,name:'测量.bin',mime:'application/octet-stream',total,
      sha256:crypto.createHash('sha256').update(data).digest('hex'),offset:0,data:data.subarray(0,CHUNK).toString('base64')});
    return fileId;
  }
  const done=crypto.randomUUID(),good=await firstBlock(done,8);
  const {taskId}=await phone.send('newTask',{uploadId:done,files:[good],text:'接收第一份'});
  assert.ok(taskId);
  const uploadId=crypto.randomUUID(),fileId=await firstBlock(uploadId,9*1024*1024),peer=pc.state.devices[phone.own.id];
  const firstId=peer.last.id,firstOrder=phone.order,endOrder=firstOrder+36;
  await fs.access(path.join(pc.files.dir(phone.own.id,fileId),'partial'));
  phone.noLan=true;const reconnect=once(phone,'online');phone.socket.close();
  assert.deepEqual(await reconnect,['relay']);
  await assert.rejects(fs.access(pc.files.dir(phone.own.id,fileId)),{code:'ENOENT'});
  assert.equal(peer.upload.interrupted,true);
  // 首块曾被电脑签收，但在途 ACK 丢失；手机从同一序号起结束剩余操作。
  phone.order=firstOrder-1;
  const body={endOrder,uploadId,firstId,files:[fileId,good],reason:'超过中转限额'};
  await assert.rejects(phone.send('skipTaskUpload',body),/超过中转限额/);
  const receipt=peer.last,r=pc.active.get(phone.own.id);
  const sent=t.mock.method(pc,'send',()=>true);
  await pc.action(r,peer,{type:'skipTaskUpload',id:receipt.id,body:{...body,order:firstOrder}});
  assert.deepEqual(sent.mock.calls.at(-1).arguments.slice(1),['ack',receipt]);sent.mock.restore();
  phone.order=endOrder;await phone.send('newTask',{text:'继续'});assert.equal(starts.length,2);
  const kept=await pc.files.get(phone.own.id,good);assert.equal(kept.total,8);
});

test('追加到运行任务也校验路由限额及落盘长度',async t=>{
  const {phone,pc}=await fixture(t,{relay:true,lanAvailable:()=>false});
  const fileId=require('node:crypto').randomUUID(),dir=pc.files.dir(phone.own.id,fileId),bytes=8*1024*1024+1;
  await fs.mkdir(dir,{recursive:true});const file=path.join(dir,'media-实验.bin');
  await fs.writeFile(file,'');await fs.truncate(file,bytes);
  await fs.writeFile(path.join(dir,'meta.json'),JSON.stringify({fileId,name:'实验.bin',mime:'application/octet-stream',total:bytes}));
  await assert.rejects(phone.send('newTask',{taskId:'运行中',files:[fileId]}),/中转单个附件 8 MB/);
  await fs.truncate(file,1);await assert.rejects(phone.send('newTask',{taskId:'运行中',files:[fileId]}),/附件内容已变更/);
});

test('Windows 文件名保留扩展名、清理尾点和设备保留名',()=>{
  const {safeName}=require('../../desktop/phone/files.cjs');
  assert.equal(safeName('文'.repeat(99)+'.pdf  .'),'文'.repeat(96)+'.pdf');
  assert.equal(safeName('dir/CON.txt'),'_CON.txt');assert.equal(safeName('lpt2'),'_lpt2');assert.equal(safeName('..'),'附件');
  assert.doesNotMatch(safeName('字'.repeat(95)+'🌊🌊.docx'),/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
});

test('工作区监听失败改用五秒轮询，手机断线后停止读取',async t=>{
  const {pc,phone}=await fixture(t);t.mock.timers.enable({apis:['setInterval']});
  pc.workspaceWatcher.emit('error',Error('目录监听不可用'));
  assert.ok(pc.workspacePoll);const list=t.mock.method(pc,'workspaceList');
  t.mock.timers.tick(5000);await pc.tail;assert.equal(list.mock.callCount(),1);
  const closed=once(pc.active.get(phone.own.id).socket,'close');phone.stop();await closed;await pc.tail;
  t.mock.timers.tick(5000);await pc.tail;assert.equal(list.mock.callCount(),1);
});

for (const kind of ['team','autodebug']) test('带坏照片的'+kind+'任务照常收到正文和其他附件',async t=>{
  const {phone,workspace,events,starts}=await fixture(t);
  const files=[];
  for (const [name,mime,bytes] of [['损坏.jpg','image/jpeg',Buffer.from([0xff,0xd8,0xff,0])],['测量.txt','text/plain','测量结果为 23.5']]){
    const src=path.join(workspace.path,name);await fs.writeFile(src,bytes);files.push(await phone.upload(src,{mime}));
  }
  const incoming=once(events,'phone');
  await phone.send('newTask',{kind,text:'核对测量结果',files,...(kind==='team'?{team:{main,models:[second],dispatch:'auto'}}:
    {autodebug:{workspaceId:workspace.id,goal:'核对测量结果',mode:'semi',observe:'serial'}})});
  const [event]=await incoming;assert.equal(event.taskKind,kind);
  assert.deepEqual(event.attachments.map(a=>a.kind),['reference','document']);assert.equal(event.prompt,'核对测量结果');
  assert.match(starts[0].body.messages[0].content,/解析失败[\s\S]*测量结果为 23\.5/);
});
