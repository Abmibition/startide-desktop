const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once, EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const crypto = require('node:crypto');
const { Vault } = require('../../desktop/vault.cjs');
const { PhoneLink } = require('../../desktop/phone/link.cjs');
const { definitions } = require('../../desktop/phone/requests.cjs');
const C = require('../../desktop/phone/crypto.cjs');
const { connect, endpoint } = require('../../desktop/phone/websocket.cjs');
const { Files, CHUNK, MAX_FILE } = require('../../desktop/phone/files.cjs');
const { card, redact } = require('../../desktop/phone/tasks.cjs');
const { needs } = require('./dev-repo.cjs');
const missing = needs('sim/phone', 'server/relay');
// 没有开发仓库的目录时整组跳过（模块级 return 让下面的 require 不执行）
if (missing) { test('手机互通联调测试', { skip: missing }, () => {}); return; }
const { testNetwork } = require('../../../../sim/phone/test-network.cjs');
const { FakePhone } = require('../../../../sim/phone/phone.cjs');
const { createRelay } = require('../../../../server/relay/relay.cjs');

const wait = async (obj, name, predicate = () => true) => {
  for (;;) {
    const [value] = await once(obj, name, { signal: AbortSignal.timeout(5000) });
    if (predicate(value)) return value;
  }
};
test('直连配对、双端核对、遥控、断线补发、中转拍照、双向文件、替交、超时和撤销', { timeout: 20000 }, async t => {
  const network = await testNetwork(t);
  const relay = createRelay({ network });
  const port = await relay.listen();
  t.after(() => relay.close());
  const data = await fs.mkdtemp(path.join(__dirname, 'startide-test-phone-'));
  const vault = await new Vault(data, x => x, x => x).initialize();
  const events = new EventEmitter(), actions = [];
  const fakeAi = { active: new Map(), start: x => actions.push(['start', x]), cancel: x => actions.push(['cancel', x]),
    steer: x => { actions.push(['steer', x]); return { accepted: true }; }, pause: x => { actions.push(['pause', x]); return { paused: true }; },
    resume: x => { actions.push(['resume', x]); return { resumed: true }; } };
  const ws = { id: 'ws', name: '工作区', path: data };
  const deps = { data, vault, emit: (name, v) => events.emit(name, v), getAi: () => fakeAi,
    getMcp: () => ({ approve: x => actions.push(['approve', x]) }),
    providers: { list: () => ({ providers: [{ id: 'provider', models: ['model'] }] }) },
    workspaces: { list: () => ({ workspaces: [ws] }) } };
  const pc = new PhoneLink(deps, { host: '127.0.0.1', network }), api = pc.handlers();
  const phone = new FakePhone({ network });
  t.after(async () => { phone.stop(); await api['phone.setEnabled']({ enabled: false }); await fs.rm(data, { recursive: true, force: true }); });
  assert.equal((await api['phone.status']()).enabled, false);
  await api['phone.setRelay']({ url: 'ws://127.0.0.1:' + port + '/relay/' });
  await api['phone.setEnabled']({ enabled: true });
  const p = await api['phone.startPairing']();
  const offer = wait(events, 'phone', e => e.kind === 'pairing'), digits = wait(phone, 'pairing');
  await phone.pair(p.code);
  assert.equal((await digits).sas, (await offer).sas);
  assert.match((await offer).sas, /^\d{6}$/);
  assert.equal(pc.online(), false);
  await api['phone.confirmPairing']({ pairingId: p.pairingId, ok: true });
  assert.deepEqual((await api['phone.status']()).devices, []);
  const online = wait(phone, 'online'); phone.confirm(); assert.equal(await online, 'lan');
  assert.equal((await api['phone.status']()).devices[0].via, 'lan');
  assert.equal(definitions.length, 2);
  assert.ok(!(await fs.readFile(path.join(data, 'phone.vault'))).includes(Buffer.from(phone.p.token)));
  const stream = wait(phone, 'stream', e => e.line);
  pc.onEvent('stream', { id: 't', line: 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'sk-' } }] }) });
  pc.onEvent('stream', { id: 't', line: 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'dontsend\n' } }] }) });
  assert.doesNotMatch((await stream).line, /dontsend|sk-/);
  const approval = wait(phone, 'approval');
  pc.onEvent('toolApproval', { callId: 'call', requestId: 't', args: { command: 'echo', headers: { Authorization: 'Bearer private' } } });
  assert.doesNotMatch(JSON.stringify(await approval), /private/);
  await assert.rejects(phone.send('approve', { callId: 'call', allow: true }), /完整参数/);
  pc.onEvent('toolApproval', { callId: 'visible', requestId: 't', args: { command: 'echo' } });
  await phone.send('approve', { callId: 'visible', allow: true });
  await phone.send('approve', { callId: 'call', allow: false });
  assert.deepEqual(actions.slice(0, 2).map(x => x[1].allow), [true, false]);
  const serial = wait(phone, 'serialTail');
  pc.onEvent('hw', { kind: 'serial', taskId: 't', lines: Array.from({ length: 70 }, (_, i) => 'PORT=' + i) });
  assert.equal((await serial).lines.length, 48);
  // 调试后端实际发的是 {lines:[{at,text}]}，手机上要看到文字而不是 [object Object]
  const realSerial = wait(phone, 'serialTail');
  pc.onEvent('hw', { kind: 'serial', taskId: 't', lines: [{ at: 1, text: 'OLED init ok' }, { at: 2, text: 'T=24 H=58' }] });
  assert.deepEqual((await realSerial).lines.slice(-2), ['OLED init ok', 'T=24 H=58']);
  await phone.send('control', { taskId: 't', action: 'pause' });
  await phone.send('resume', { taskId: 't' });
  await phone.send('steer', { taskId: 't', text: '请继续' });
  await phone.send('control', { taskId: 't', action: 'stop' });
  assert.deepEqual(actions.slice(-4).map(a => a[0]), ['pause', 'resume', 'steer', 'cancel']);
  assert.equal(actions.at(-2)[1].message.content, '请继续');
  delete fakeAi.resume;
  await assert.rejects(phone.send('resume', { taskId: 't' }), /resume 接口/);
  const relayed = wait(phone, 'online'), triedLan = wait(phone, 'attempt', a => a.via === 'lan');
  const pin = phone.p.pin;
  phone.p.pin = C.b64(crypto.randomBytes(32));
  phone.socket.close();
  const queued = phone.send('pause', { taskId: 'offline' });
  assert.match((await triedLan).error, /证书/);
  assert.equal(await relayed, 'relay'); await queued;
  phone.p.pin = pin;
  assert.equal(actions.at(-1)[1].id, 'offline');
  assert.equal((await api['phone.status']()).devices[0].via, 'relay');
  const ctx = { requestId: 't', context: { ext: {} } };
  const incoming = wait(phone, 'capture', r => !r.state);
  const result = pc.requests.call('phone_capture', { kind: 'photo', request: '看屏幕', question: '显示什么？' }, ctx);
  const capture = await incoming;
  assert.equal(capture.timeoutMinutes, 10);
  await phone.capture(capture.requestId);
  const reply = await result, photo = JSON.parse(reply.content[0].text).files[0];
  assert.equal(reply.content[1].type, 'image'); assert.ok((await fs.stat(photo.path)).size > 0);
  const attachment = wait(phone, 'file'), askEvent = wait(phone, 'ask', r => !r.state);
  const ask = pc.requests.call('phone_ask', { title: '读电压', why: '核对供电', reference: photo.fileId, steps: ['读数'],
    inputs: [{ label: '电压', type: 'number', unit: 'V' }], timeoutMinutes: null }, ctx);
  assert.equal((await attachment).sha256, photo.sha256);
  const a = await askEvent; assert.equal(a.expiresAt, null);
  await assert.rejects(api['phone.submitAsk']({ requestId: a.requestId, status: 'done', checkedSteps: [] }), /勾选/);
  await api['phone.submitAsk']({ requestId: a.requestId, status: 'done', checkedSteps: [0], inputs: { 电压: 3.3 } });
  assert.equal(JSON.parse((await ask).content[0].text).inputs.电压, 3.3);
  const v = await fs.mkdtemp(path.join(data, 'video-'));
  const file = path.join(v, 'video.mp4'), movieBytes = crypto.randomBytes(CHUNK + 7);
  movieBytes.writeUInt32BE(36); movieBytes.write('moov', 4);
  movieBytes.writeUInt32BE(28, 8); movieBytes.write('mvhd', 12); movieBytes.fill(0, 16, 28);
  movieBytes.writeUInt32BE(1000, 28); movieBytes.writeUInt32BE(6000, 32);
  movieBytes.writeUInt32BE(movieBytes.length - 36, 36); movieBytes.write('mdat', 40);
  await fs.writeFile(file, movieBytes);
  const vEvent = wait(phone, 'capture', r => !r.state);
  const vid = pc.requests.call('phone_capture', { kind: 'video', request: '录下现象', seconds: 6, fps: 60 }, ctx);
  const req = await vEvent;
  await phone.capture(req.requestId, file);
  const movie = JSON.parse((await vid).content[0].text).files[0];
  assert.equal(movie.duration, 6); assert.deepEqual(await fs.readFile(movie.path), await fs.readFile(file));
  const localEvent = wait(phone, 'capture', r => !r.state);
  const local = pc.requests.call('phone_capture', { kind: 'video', request: '替交' }, ctx);
  await api['phone.submitCapture']({ requestId: (await localEvent).requestId, status: 'done', files: [file] });
  assert.equal(JSON.parse((await local).content[0].text).files[0].total, CHUNK + 7);
  // 电脑执行卡交的是压缩后的 data URL 照片（路 D），要和手机回传一样落成附件
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c10000000049454e44ae426082', 'hex');
  const photoEvent = wait(phone, 'capture', r => !r.state);
  const deskPhoto = pc.requests.call('phone_capture', { kind: 'photo', request: '电脑替拍' }, ctx);
  const photoReq = (await photoEvent).requestId;
  await assert.rejects(api['phone.submitCapture']({ requestId: photoReq, status: 'done', files: ['data:image/png;base64,' + Buffer.from('不是图片').toString('base64')] }), /不是受支持|只能提交/);
  await api['phone.submitCapture']({ requestId: photoReq, status: 'done', files: ['data:image/jpeg;base64,' + png.toString('base64')] });
  const saved = JSON.parse((await deskPhoto).content.find(c => c.type === 'text').text).files[0];
  assert.equal(saved.mime, 'image/png'); assert.deepEqual(await fs.readFile(saved.path), png);
  const human = wait(phone, 'ask', r => !r.state);
  const humanResult = pc.requests.call('phone_ask', { title: '检查', why: '验证', steps: ['检查电源'] }, ctx);
  const h = await human; assert.equal(h.timeoutMinutes, 30);
  await phone.send('askResult', { requestId: h.requestId, status: 'cannot', checkedSteps: [], reason: '没有工具' });
  assert.equal(JSON.parse((await humanResult).content[0].text).reason, '没有工具');
  const timeout = await pc.requests.call('phone_ask', { title: '检查', why: '验证', steps: ['一步'], timeoutMinutes: 0.0001 }, ctx);
  assert.match(timeout.content[0].text, /暂停/); assert.equal(actions.at(-1)[0], 'pause');
  const short = await pc.requests.call('phone_capture', { kind: 'photo', request: '等待' }, { ...ctx, context: { ext: { phone: { captureTimeoutMinutes: 0.0001 } } } });
  assert.equal(short.content[0].text, '手机没有响应');
  await phone.send('newTask', { newTask: { text: '读附件', workspace: 'ws' }, files: [photo.fileId] });
  const input = actions.at(-1)[1];
  assert.equal(input.body.model, 'model'); assert.equal(input.permissionMode, 'ask');
  assert.deepEqual(await fs.readFile(input.readRoots[0]), await fs.readFile(photo.path));
  const oldSession = phone.session;
  await api['phone.revoke']({ deviceId: phone.own.id });
  assert.deepEqual((await api['phone.status']()).devices, []);
  assert.equal(pc.online(), false);
  const lan = 'wss://' + phone.p.address + '/link';
  await assert.rejects(connect(endpoint(lan, phone.own.id), { pin: phone.p.pin, network }));
  await assert.rejects(pc.requests.call('phone_capture', { kind: 'photo', request: '检查' }, ctx), /在线/);
  phone.stop();
  const stranger = await connect(endpoint(phone.p.relay, phone.own.id, '', C.relayAuth(phone.own, '')), { network });
  const count = actions.length;
  stranger.send({ to: phone.pc, box: oldSession.send('pause', { taskId: 'revoked', order: phone.order + 1 }) });
  await delay(40); stranger.close(); assert.equal(actions.length, count);
});

test('文件偏移、完整哈希、50 MB 边界和命令摘要', async t => {
  const data = await fs.mkdtemp(path.join(__dirname, 'startide-test-phone-'));
  t.after(() => fs.rm(data, { recursive: true, force: true }));
  const files = new Files(data), id = 'a'.repeat(32);
  const body = { fileId: crypto.randomUUID(), name: '../secret', total: 1, offset: 0, data: 'YQ==', sha256: '0'.repeat(64) };
  await assert.rejects(files.receive(id, body), /SHA-256/);
  await assert.rejects(files.get(id, body.fileId));
  await assert.rejects(files.receive(id, { ...body, total: MAX_FILE + 1 }), /50 MB/);
  await assert.rejects(files.receive(id, { ...body, offset: -1 }), /偏移/);
  assert.doesNotMatch(JSON.stringify(card({ name: 'workspace_run', args: { command: 'export SECRET=bad' }, preview: 'whoops\nsecret-content' })), /bad|secret-content/);
  assert.doesNotMatch(JSON.stringify(card({ name: 'workspace_read', args: { path: '.env' }, preview: 'lowercase=plain secret' })), /plain secret/);
  // 批准卡不能把危险参数藏起来：理由在前、命令原样可见；被截断或遮挡时标 blind（手机上只能拒绝）
  const danger = card({ name: 'workspace_run', args: { command: 'STM32_Programmer_CLI -c port=SWD -w fw.hex -ob RDP=0xBB -rst', purpose: '需要人工确认：改读保护' } });
  assert.deepEqual(Object.keys(danger.args), ['purpose', 'command']);
  assert.match(danger.args.command, /-ob RDP=0xBB -rst/); assert.equal(danger.blind, undefined);
  assert.match(card({ name: 'workspace_run', args: { command: 'echo ' + 'x'.repeat(3000) } }).blind, /太长/);
  assert.match(card({ name: 'workspace_run', args: { command: 'export SECRET=bad' } }).blind, /隐藏/);
  // 只遮像密钥的值，传感器数据和 PID 参数照常显示
  for (const [input, want] of [['T=24 H=58 KP=0.45', 'T=24 H=58 KP=0.45'], ['password: hunter2', 'password: ［已隐藏］'], ['{"apiKey": "abcd1234"}', '{"apiKey": "［已隐藏］"}'],
    ['curl -H "Authorization: Bearer xyz" http://x', 'curl -H "Authorization: ［已隐藏］" http://x'], ['push ghp_abcdefghijkl', 'push ［已隐藏］']]) assert.equal(redact(input), want);
});
