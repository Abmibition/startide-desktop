const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once, EventEmitter } = require('node:events');
const { Vault } = require('../../desktop/vault.cjs');
const ext = require('../../desktop/ext/phone.cjs');
const { needs } = require('./dev-repo.cjs');
const missing = needs('sim/phone', 'server/relay');
// 没有开发仓库的目录时整组跳过（模块级 return 让下面的 require 不执行）
if (missing) { test('手机互通联调测试', { skip: missing }, () => {}); return; }
const { createRelay } = require('../../../../server/relay/relay.cjs');
const { FakePhone } = require('../../../../sim/phone/phone.cjs');
const { testNetwork } = require('../../../../sim/phone/test-network.cjs');
const C = require('../../desktop/phone/crypto.cjs');
const { connect, endpoint } = require('../../desktop/phone/websocket.cjs');

async function until(source, kind, predicate) {
  for (;;) {
    const [value] = await once(source, kind, { signal: AbortSignal.timeout(5000) });
    if (!predicate || predicate(value)) return value;
  }
}
function samplePdf() {
  const stream = 'BT /F1 14 Tf 20 50 Td (StarTide shared PDF) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream'];
  let pdf = '%PDF-1.4\n'; const offsets = [];
  for (const [i, obj] of objects.entries()) { offsets.push(pdf.length); pdf += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n'; }
  const xref = pdf.length;
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(pdf + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
}

test('扩展真实入口、中转配对、重启、丢失回执、看图帮手、分享 PDF 和手机撤销', { timeout: 18000 }, async t => {
  const network = await testNetwork(t), relay = createRelay({ network }), port = await relay.listen();
  const data = await fs.mkdtemp(path.join(__dirname, 'startide-test-recovery-'));
  const vault = await new Vault(data, x => x, x => x).initialize(), events = new EventEmitter(), actions = [];
  const ai = { steer: x => { actions.push(x); return { accepted: true }; },
    complete: x => { assert.equal(x.model, 'vision'); assert.match(x.messages[0].content[1].image_url.url, /^data:image\/png/); return { text: '绿灯亮起' }; } };
  const deps = { vault, data, getAi: () => ai, emit: (name, e) => events.emit(name, e) };
  let group = ext.create(deps, { network, host: '127.0.0.1' }), api = group.handlers();
  const phone = new FakePhone({ network }); phone.noLan = true;
  t.after(async () => { phone.stop(); await api['phone.setEnabled']({ enabled: false }); relay.close(); await fs.rm(data, { force: true, recursive: true }); });
  assert.deepEqual(group.tools(), []);
  await api['phone.setRelay']({ url: 'ws://127.0.0.1:' + port + '/relay/' });
  await api['phone.setEnabled']({ enabled: true });
  const invite = await api['phone.startPairing'](), p = C.decodeCode(invite.code);
  assert.equal(p.fp.length, 16); assert.equal(p.fp, C.idOf(p.pub).slice(0, 16));
  assert.equal(p.expiresAt, invite.expiresAt); assert.ok(p.expiresAt - Date.now() <= 300000);
  assert.throws(() => C.decodeCode(C.encodeCode({ ...p, expiresAt: Date.now() - 1 })), /过期/);
  const digits = until(phone, 'pairing'), desktop = until(events, 'phone', e => e.kind === 'pairing');
  await phone.pair(invite.code); assert.equal((await digits).sas, (await desktop).sas);
  const first = until(phone, 'online'); phone.confirm(); await api['phone.confirmPairing']({ pairingId: p.pairingId, ok: true });
  assert.equal(await first, 'relay');
  await assert.rejects(api['phone.confirmPairing']({ pairingId: p.pairingId, ok: true }), /过期/);
  assert.deepEqual(group.tools().map(t => t.name), ['phone_capture', 'phone_ask']);
  assert.equal(group.decision('phone_capture'), 'allow');
  const pairedBefore = (await api['phone.status']()).devices[0];
  // 在队首操作已经执行、回执尚未被手机消费时掉线；重连后用原操作编号补发。
  const receive = phone.receive.bind(phone);
  let drop = true;
  phone.receive = box => {
    if (drop && phone.session) {
      const m = C.open(phone.session.rx, box);
      if (m.type === 'ack') { drop = false; phone.socket.close(); return; }
    }
    receive(box);
  };
  await phone.send('steer', { taskId: 'chat', text: '只执行一次' });
  assert.equal(actions.length, 1);
  const db = await vault.read('phone');
  assert.equal(db.devices[phone.own.id].last.order, 1);
  // 模拟退出与重新启动；正常持久化配置应能在没有界面调用 setEnabled 时自动恢复监听。
  await api['phone.setEnabled']({ enabled: false });
  db.enabled = true; await vault.write('phone', db);
  const again = until(phone, 'online');
  group = ext.create(deps, { network, host: '127.0.0.1' }); api = group.handlers();
  assert.equal((await api['phone.status']()).enabled, true);
  assert.equal(await again, 'relay'); assert.equal((await api['phone.status']()).devices[0].pairedAt, pairedBefore.pairedAt);
  const incoming = until(phone, 'capture', e => !e.state);
  const request = group.call('phone_capture', { kind: 'photo', request: '看灯', question: '灯亮了吗？' }, {
    requestId: 'chat', context: { computerVision: false, ext: { team: { vision: { provider: 'p', model: 'vision' } },
      autodebug: { mode: 'full', observe: 'serial+autophoto', fixedDevice: true } } } });
  const capture = await incoming; assert.equal(capture.allowAuto, true);
  await phone.capture(capture.requestId); assert.equal((await request).content[1].text, '绿灯亮起');
  const record = await vault.read('phone-request-' + capture.requestId);
  assert.equal(record.request.question, '灯亮了吗？'); assert.equal(record.answer.files[0].name, '模拟照片.png');
  const helper = { serverId: '__team__', name: 'ask_helper' };
  deps.getMcp = () => ({ extensions: { tools: () => [helper] }, call: async (tool, args, ctx) => {
    assert.equal(tool, helper); assert.equal(args.role, 'vision'); assert.match(args.images[0], /^data:image\/png/);
    assert.equal(ctx.context.ext.team.askBeforeHelp, true); assert.equal(ctx.requestId, 'chat');
    return { content: [{ type: 'text', text: '已走协作组批准流程' }] };
  } });
  const nextCapture = until(phone, 'capture', e => !e.state);
  const approvedVision = group.call('phone_capture', { kind: 'photo', request: '再看一次' }, { requestId: 'chat',
    context: { computerVision: false, ext: { team: { askBeforeHelp: true, vision: { provider: 'p', model: 'vision' } } } } });
  await phone.capture((await nextCapture).requestId);
  assert.equal((await approvedVision).content[1].text, '已走协作组批准流程');
  const pdf = path.join(data, '分享.pdf'); await fs.writeFile(pdf, samplePdf());
  const id = await phone.upload(pdf, { mime: 'application/pdf' });
  await phone.send('newTask', { taskId: 'chat', files: [id] });
  assert.match(actions.at(-1).message.content, /StarTide shared PDF/);
  const receipt = C.random() + C.random();
  const revokeBox = C.seal(phone.root, { op: 'unpair', receipt });
  phone.stop();
  const revoked = until(events, 'phone', e => e.device?.revoked === true);
  const sock = await connect(endpoint(p.relay, phone.own.id, '', C.relayAuth(phone.own, '')), { network });
  const ack = until(sock, 'message', m => m.box === receipt);
  sock.send({ to: phone.pc, box: revokeBox }); await revoked; await ack;
  const replay = until(sock, 'message', m => m.box === receipt);
  sock.send({ to: phone.pc, box: revokeBox }); await replay; sock.close();
  assert.deepEqual(group.tools(), []); assert.deepEqual((await api['phone.status']()).devices, []);
});

test('拒绝配对后旧口令不能完成握手，等待中的工具可被任务取消', { timeout: 10000 }, async t => {
  const data = await fs.mkdtemp(path.join(__dirname, 'startide-test-pair-')), network = await testNetwork(t);
  const vault = await new Vault(data, x => x, x => x).initialize();
  const group = ext.create({ data, vault }, { network, host: '127.0.0.1' }), api = group.handlers();
  const phone = new FakePhone({ network });
  t.after(async () => { phone.stop(); await api['phone.setEnabled']({ enabled: false }); await fs.rm(data, { recursive: true, force: true }); });
  await api['phone.setEnabled']({ enabled: true }); const p = await api['phone.startPairing']();
  const offered = until(phone, 'pairing'); await phone.pair(p.code); await offered;
  await api['phone.confirmPairing']({ pairingId: p.pairingId, ok: false });
  await assert.rejects(api['phone.confirmPairing']({ pairingId: p.pairingId, ok: true }));
  const refused = C.decodeCode(p.code);
  const url = 'wss://' + refused.address + '/link';
  await assert.rejects(connect(endpoint(url, C.identity().id), { network, pin: refused.pin }), e => e.statusCode === 410);
  const reconnect = await connect(endpoint(url, phone.own.id), { network, pin: refused.pin });
  const reply = once(reconnect, 'message'), nonce = C.random();
  reconnect.send({ to: phone.pc, box: C.seal(C.inviteKey(refused.token, phone.pc), {
    op: 'pair', pairingId: refused.pairingId, pub: phone.own.pub, nonce,
  }) });
  assert.deepEqual(C.open(phone.root, (await reply)[0].box), { op: 'rejected', nonce, reason: 'rejected' });
  reconnect.close(); assert.deepEqual((await api['phone.status']()).devices, []);
  assert.deepEqual(group.tools(), []);
  const p2 = await api['phone.startPairing'](), other = new FakePhone({ network }); t.after(() => other.stop());
  const sas = until(other, 'pairing'); await other.pair(p2.code); await sas;
  const online = until(other, 'online'); other.confirm(); await api['phone.confirmPairing']({ pairingId: p2.pairingId, ok: true }); await online;
  const p3 = await api['phone.startPairing'](), third = new FakePhone({ network }); t.after(() => third.stop());
  const sas3 = until(third, 'pairing'); await third.pair(p3.code); await sas3;
  const online3 = until(third, 'online'); third.confirm(); await api['phone.confirmPairing']({ pairingId: p3.pairingId, ok: true }); await online3;
  assert.equal((await api['phone.status']()).devices.filter(d => d.online).length, 2);
  const c1 = until(other, 'capture', e => !e.state), c2 = until(third, 'capture', e => !e.state);
  const capture = group.call('phone_capture', { kind: 'photo', request: '任一部手机拍照' }, { requestId: 'shared' });
  const first = await c1, second = await c2; assert.equal(first.requestId, second.requestId);
  await third.capture(first.requestId); assert.equal((await capture).content[1].mimeType, 'image/png');
  await assert.rejects(other.send('captureResult', { requestId: first.requestId, status: 'canceled' }), /已结束/);
  await api['phone.revoke']({ deviceId: third.own.id });
  assert.equal((await api['phone.status']()).devices[0].id, other.own.id);
  const signal = new AbortController(), ask = until(other, 'ask', e => !e.state);
  const result = group.call('phone_ask', { title: '核对', why: '需要确认', steps: ['读数'], timeoutMinutes: null },
    { requestId: 'aborted', signal: signal.signal });
  const req = await ask; signal.abort(Error('用户停止任务'));
  await assert.rejects(result, /停止/);
  await assert.rejects(api['phone.submitAsk']({ requestId: req.requestId, status: 'cannot', reason: '迟到' }), /已结束/);
});
