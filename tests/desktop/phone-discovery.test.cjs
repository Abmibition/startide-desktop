const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { PhoneLink } = require('../../desktop/phone/link.cjs');
const { makeDiscovery, FIND } = require('../../desktop/phone/discovery.cjs');
const C = require('../../desktop/phone/crypto.cjs');
const { needs } = require('./dev-repo.cjs');

test('40 位随机短码、域分离、错码和篡改不消费、一次兑换与丢包重发', async () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  assert.equal(new Set(alphabet).size ** 8, 2 ** 40);
  const id = C.identity(), full = C.encodeCode({ pub: id.pub, token: C.random() });
  const d = await makeDiscovery(full);
  assert.match(d.shortCode, /^STL-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(d.answer('STL-D1 FIND', 'lan'), null);
  const offer = d.answer(FIND, 'lan'), [, , salt, box] = offer.split(' ');
  assert.ok(offer.length <= FIND.length);
  for (const value of [full, id.pub, d.shortCode]) assert.ok(!offer.includes(value));
  const otherCode = d.shortCode.slice(0, -1) + (d.shortCode.endsWith('A') ? 'B' : 'A');
  const wrong = await C.shortSecret(otherCode, salt);
  assert.throws(() => C.openShort(wrong, 'offer', box));
  const secret = await C.shortSecret(d.shortCode, salt), pc = C.openShort(secret, 'offer', box);
  assert.notEqual(pc, id.pub);
  const phone = C.identity(), key = C.shortKey(phone, pc, secret);
  const claim = (who, k, aad = 'claim') => ['STL-D1 CLAIM', salt, who.pub, C.sealShort(k, aad, who.id)].join(' ');
  assert.equal(d.answer(claim(phone, wrong), 'lan'), null);
  assert.equal(d.answer(claim(phone, key, 'invite'), 'lan'), null);
  const request = claim(phone, key);
  const tamper = request.slice(0, -1) + (request.endsWith('A') ? 'B' : 'A');
  assert.equal(d.answer(tamper, 'lan'), null); assert.equal(d.owner, undefined);
  const reply = d.answer(request, 'lan'), invite = reply.split(' ')[3];
  assert.equal(d.owner, phone.id); assert.equal(C.openShort(key, 'invite', invite), full);
  assert.throws(() => C.openShort(secret, 'invite', invite));
  assert.equal(d.answer(request, 'lan'), reply); assert.equal(d.answer(request, 'other'), null);
  const other = C.identity();
  assert.equal(d.answer(claim(other, C.shortKey(other, pc, secret)), 'other'), null);
  assert.equal(d.answer(FIND, 'lan'), null);
  const next = await makeDiscovery(full); assert.equal(next.answer(request, 'lan'), null);
});

test('假手机只拿短码发现、双端核对与撤销；刷新和过期立即阻止发现', { skip: needs('sim/phone'), timeout: 20000 }, async t => {
  const { testNetwork } = require('../../../../sim/phone/test-network.cjs');
  const { FakePhone } = require('../../../../sim/phone/phone.cjs');
  const { discover } = require('../../../../sim/phone/discovery.cjs');
  const network = await testNetwork(t), data = await fs.mkdtemp(path.join(__dirname, 'startide-test-discovery-'));
  const events = new EventEmitter(), vault = { read: (_name, fallback) => fallback, write: async () => {} };
  const pc = new PhoneLink({ data, vault, emit: (name, event) => events.emit(name, event) },
    { network, host: '127.0.0.1', ...(!network && { discoveryPort: 0 }) });
  const api = pc.handlers(), phone = new FakePhone({ network });
  t.after(async () => { phone.stop(); await api['phone.setEnabled']({ enabled: false }); await fs.rm(data, { recursive: true, force: true }); });
  // 虚拟局域网使用产品的广播、组播和固定发现端口。能绑定端口的开发机只在回环网段测试，避免向真实 Wi-Fi 发包。
  const lookup = () => ({ network, idleMs: 350, ...(!network && { hosts: ['127.0.0.1'], port: pc.invite.socket.address().port }) });
  await api['phone.setEnabled']({ enabled: true });
  const old = await api['phone.startPairing']();
  const before = Date.now(), p = await api['phone.startPairing']();
  assert.ok(p.expiresAt >= before + 120000 && p.expiresAt <= Date.now() + 120000);
  assert.notEqual(old.code, p.code); assert.notEqual(old.shortCode, p.shortCode);
  await assert.rejects(discover(old.shortCode, phone.own.id, lookup()), /扫码或粘贴完整配对码/);
  await assert.rejects(api['phone.confirmPairing']({ pairingId: old.pairingId, ok: true }), /过期/);
  phone.discovery = { ...lookup(), idleMs: 0 };
  const socket = pc.invite.socket, send = socket.send.bind(socket);
  let lost, delivered;
  t.mock.method(socket, 'send', (packet, ...args) => {
    if (packet.startsWith('STL-D1 INVITE ')) {
      if (!lost) { lost = packet; return; }
      delivered = packet;
    }
    return send(packet, ...args);
  });
  const digits = once(phone, 'pairing'), pcDigits = once(events, 'phone');
  await phone.pair(p.shortCode);
  assert.ok(lost); assert.equal(delivered, lost);
  assert.deepEqual(phone.p, C.decodeCode(p.code));
  const [phonePrompt] = await digits, [desktopPrompt] = await pcDigits;
  assert.match(phonePrompt.sas, /^\d{6}$/); assert.equal(phonePrompt.sas, desktopPrompt.sas);

  const intruder = C.identity(), pcId = C.idOf(phone.p.pub);
  const first = C.seal(C.inviteKey(phone.p.token, pcId), { op: 'pair', pub: intruder.pub, nonce: C.random(), pairingId: p.pairingId });
  await assert.rejects(pc.receive({ id: intruder.id }, first), /确认无效/);
  await assert.rejects(discover(p.shortCode, intruder.id, lookup()), /没有找到/);
  await api['phone.confirmPairing']({ pairingId: p.pairingId, ok: true });
  assert.deepEqual((await api['phone.status']()).devices, []);
  const online = once(phone, 'online'); phone.confirm(); assert.equal((await online)[0], 'lan');
  assert.equal(pc.invite, null); assert.equal((await api['phone.status']()).devices[0].id, phone.own.id);
  const revoked = once(phone, 'revoked'); await api['phone.revoke']({ deviceId: phone.own.id }); await revoked;
  assert.deepEqual((await api['phone.status']()).devices, []);

  const last = await api['phone.startPairing'](), route = lookup();
  const now = t.mock.method(Date, 'now', () => last.expiresAt);
  await assert.rejects(discover(last.shortCode, intruder.id, route), /没有找到/);
  await assert.rejects(api['phone.confirmPairing']({ pairingId: last.pairingId, ok: true }), /过期/);
  assert.throws(() => C.decodeCode(last.code), /过期/); now.mock.restore();
  await api['phone.setEnabled']({ enabled: false }); assert.equal(pc.invite, null);
  // 用户的防火墙或端口策略可能只限制 UDP，仍要通过原入口发出可扫码、可粘贴的邀请。
  pc.options.network = { ...network, datagram() { throw Error('UDP 端口不可用'); } };
  await api['phone.setEnabled']({ enabled: true });
  const fallback = await api['phone.startPairing']();
  assert.equal(fallback.shortCode, undefined); assert.match(fallback.discoveryError, /扫码.*完整配对码/);
  const qrPhone = new FakePhone({ network }); t.after(() => qrPhone.stop());
  const sas = once(qrPhone, 'pairing'); await qrPhone.pair(fallback.code);
  assert.match((await sas)[0].sas, /^\d{6}$/);
  const paired = once(qrPhone, 'online'); qrPhone.confirm();
  await api['phone.confirmPairing']({ pairingId: fallback.pairingId, ok: true }); await paired;
});
