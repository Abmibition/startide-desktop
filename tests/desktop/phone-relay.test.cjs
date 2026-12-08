const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { needs } = require('./dev-repo.cjs');
const missing = needs('sim/phone', 'server/relay');
// 没有开发仓库的目录时整组跳过（模块级 return 让下面的 require 不执行）
if (missing) { test('手机互通联调测试', { skip: missing }, () => {}); return; }
const { createRelay } = require('../../../../server/relay/relay.cjs');
const { testNetwork } = require('../../../../sim/phone/test-network.cjs');
const { connect, endpoint, relayUrl } = require('../../desktop/phone/websocket.cjs');
const { seal, identity, relayAuth } = require('../../desktop/phone/crypto.cjs');

test('中转只交付来源 ID 和密文，按设备限制并发、速率与大小', { timeout: 8000 }, async t => {
  const network = await testNetwork(t), relay = createRelay({ network, perDevice: 2, perSecond: 2, maxFrame: 1024 });
  const port = await relay.listen(), url = 'ws://127.0.0.1:' + port + '/relay/';
  const sockets = [];
  const devs = new Map([0, 1, 2, 3].map(() => identity()).map(d => [d.id, d]));
  const open = async (id, peer) => { const s = await connect(endpoint(url, id, peer, relayAuth(devs.get(id), peer)), { network }); sockets.push(s); return s; };
  t.after(() => { for (const s of sockets) s.close(); relay.close(); });
  const [pc, phone, other, spare] = devs.keys();
  const a = await open(pc), b = await open(phone, pc);
  await open(phone, other);
  await assert.rejects(open(phone, spare));
  await assert.rejects(open(phone, pc));
  const box = seal(crypto.randomBytes(32), { instruction: '不可在中转出现的文字' });
  const inbound = once(a, 'message');
  b.send({ to: pc, from: other, box, body: { text: '多余字段' } });
  const [got] = await inbound;
  assert.deepEqual(got, { from: phone, box }); assert.doesNotMatch(JSON.stringify(got), /文字|多余字段/);
  const offline = once(a, 'message'); a.send({ to: spare, box }); assert.deepEqual((await offline)[0], { offline: spare });
  const limited = once(b, 'close');
  b.send({ to: pc, box }); b.send({ to: pc, box }); await limited;
  const c = await open(other, pc);
  const tooLarge = once(c, 'close');
  c.send({ to: pc, box: 'A'.repeat(2048) }); await tooLarge;
  const d = await open(spare, pc), bad = once(d, 'close');
  d.send({ to: pc, box: '未加密的消息' }); await bad;
  assert.throws(() => relayUrl('ws://example.invalid/relay/'));
  assert.throws(() => relayUrl('wss://user:pass@example.invalid/relay/'));
});
test('WebSocket 分片间可穿插 ping，未掩码的客户端帧会关闭连接', { timeout: 5000 }, async t => {
  const network = await testNetwork(t), relay = createRelay({ network });
  const port = await relay.listen(), base = 'ws://127.0.0.1:' + port + '/relay/';
  const d = identity(), s = identity(), dst = d.id, src = s.id;
  const receiver = await connect(endpoint(base, dst, '', relayAuth(d, '')), { network }), sender = await connect(endpoint(base, src, dst, relayAuth(s, dst)), { network });
  t.after(() => { sender.close(); receiver.close(); relay.close(); });
  const box = seal(crypto.randomBytes(32), { text: '分片' });
  const message = Buffer.from(JSON.stringify({ to: dst, box }));
  function fragment(op, part, final) {
    const mask = crypto.randomBytes(4), masked = Buffer.from(part);
    for (let i = 0; i < part.length; i++) masked[i] ^= mask[i % 4];
    assert.ok(part.length < 126);
    return Buffer.concat([Buffer.from([(final ? 128 : 0) + op, 128 + part.length]), mask, masked]);
  }
  const got = once(receiver, 'message');
  sender.stream.write(Buffer.concat([fragment(1, Buffer.alloc(0), false), fragment(0, message.subarray(0, 90), false),
    fragment(9, Buffer.from('p'), true), fragment(0, message.subarray(90), true)]));
  assert.deepEqual((await got)[0], { from: src, box });
  const closed = once(sender, 'close'); sender.stream.write(Buffer.from([0x81, 2, 123, 125])); await closed;
});

test('中转登记要有设备身份签名：知道 ID 也抢注不了、冒发不了掉线、耗不光别人的限流；签名过期或重放都不行', { timeout: 8000 }, async t => {
  const network = await testNetwork(t), relay = createRelay({ network, perSecond: 3, perAddress: 6 });
  const port = await relay.listen(), url = 'ws://127.0.0.1:' + port + '/relay/';
  const sockets = [];
  const open = async (href) => { const s = await connect(href, { network }); sockets.push(s); return s; };
  t.after(() => { for (const s of sockets) s.close(); relay.close(); });
  const pc = identity(), phone = identity(), attacker = identity();
  // 没签名、拿自己的钥匙签别人的 ID、过期的签名，都登记不上
  await assert.rejects(open(endpoint(url, pc.id)));
  await assert.rejects(open(endpoint(url, pc.id, '', { ...relayAuth(attacker, ''), pub: relayAuth(attacker, '').pub })));
  const forged = relayAuth(attacker, ''); await assert.rejects(open(endpoint(url, pc.id, '', forged)));
  await assert.rejects(open(endpoint(url, pc.id, '', relayAuth(pc, '', Date.now() - 10 * 60000))));
  // 真电脑照常登记；同一份签名重放不行
  const auth = relayAuth(pc, '');
  const desk = await open(endpoint(url, pc.id, '', auth));
  await assert.rejects(open(endpoint(url, pc.id, 'b'.repeat(32), auth)));
  const mobile = await open(endpoint(url, phone.id, pc.id, relayAuth(phone, pc.id)));
  // 攻击者用自己的身份连上并狂发：只关掉它自己的连接，真手机照常能发
  const bad = await open(endpoint(url, attacker.id, pc.id, relayAuth(attacker, pc.id)));
  const box = seal(crypto.randomBytes(32), { text: 'x' });
  const kicked = once(bad, 'close'); for (let i = 0; i < 5; i++) bad.send({ to: pc.id, box }); await kicked;
  const inbound = once(desk, 'message'); mobile.send({ to: pc.id, box });
  const [got] = await inbound; assert.equal(got.from, phone.id);
});
