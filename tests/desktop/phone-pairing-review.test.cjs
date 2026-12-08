const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter, once } = require('node:events');
const { PhoneLink } = require('../../desktop/phone/link.cjs');
const { FIND, PORT, makeDiscovery } = require('../../desktop/phone/discovery.cjs');
const C = require('../../desktop/phone/crypto.cjs');
const { needs } = require('./dev-repo.cjs');

async function desktop(t, options = {}, write = async () => {}) {
  const { memoryNetwork } = require('../../../../sim/phone/test-network.cjs');
  const events = new EventEmitter(), pc = new PhoneLink({ data: __dirname, emit: (...args) => events.emit(...args),
    vault: { read: (_, fallback) => fallback, write } }, { host: '127.0.0.1', network: memoryNetwork(), ...options });
  const api = pc.handlers();
  t.after(() => api['phone.setEnabled']({ enabled: false }));
  await api['phone.setEnabled']({ enabled: true });
  return { pc, api, events };
}

test('无 Wi-Fi 时开启互通，虚拟网卡在前，UDP 绑定期间再次换网仍可用同一邀请发现', { skip: needs('sim/phone') }, async t => {
  const entry = address => ({ address, cidr: address + '/24' });
  const nics = { 'vEthernet (WSL)': [entry('172.20.1.1')], 'VMware VMnet8': [entry('192.168.50.1')] };
  const { pc, api } = await desktop(t, { host: undefined, defaultRelay:'', networkInterfaces: () => nics });
  await assert.rejects(api['phone.startPairing'](), /连接 Wi-Fi/);
  nics.WLAN = [entry('10.1.1.4')];
  const datagram = pc.options.network.datagram;
  pc.options.network.datagram = () => {
    const socket = datagram(), bind = socket.bind;
    socket.bind = (...args) => {
      nics.WLAN = [entry('10.2.2.4')]; pc.refreshNetwork();
      return bind(...args);
    };
    return socket;
  };
  const invite = await api['phone.startPairing']();
  assert.ok(invite.shortCode); assert.equal(C.decodeCode(invite.code).address, '10.2.2.4:' + pc.lan.port);
  const socket = pc.invite.socket, sent = t.mock.method(socket, 'send', () => {});
  for (const address of ['10.2.2.8', '10.1.1.8', '192.168.50.2']) socket.emit('message', Buffer.from(FIND), { address, port: 51300 });
  assert.deepEqual(sent.mock.calls.map(c => c.arguments[2]), ['10.2.2.8']);
});

test('确认 UAC 期间换网，重复点击共用一次提权，结束后按最新网卡复查', { skip: needs('sim/phone') }, async t => {
  const started = Promise.withResolvers(), confirm = Promise.withResolvers(), calls = [];
  let nics = { WLAN: [{ address: '10.1.1.2', cidr: '10.1.1.2/24' }] }, installed = false;
  const { pc, api } = await desktop(t, { host: undefined, networkInterfaces: () => nics, firewall: async ({ interfaces }, allow) => {
    calls.push([interfaces, allow, installed]);
    if (allow) { started.resolve(); await confirm.promise; installed = true; }
    return { state: installed ? 'allowed' : 'needed', detail: interfaces.join(',') };
  } });
  const first = api['phone.allowFirewall'](); await started.promise;
  const second = api['phone.allowFirewall']();
  nics = { USB: [{ address: '10.2.1.2', cidr: '10.2.1.2/24' }] };
  const during = await api['phone.status']();
  confirm.resolve();
  const results = await Promise.all([first, second]);
  assert.equal(during.firewall.state, 'checking');
  assert.deepEqual(calls, [[['WLAN'], false, false], [['WLAN'], true, false], [['USB'], false, true]]);
  for (const s of [...results, pc.status()]) assert.deepEqual(s.firewall, { state: 'allowed', detail: 'USB' });
});

test('仅有虚拟网卡时轮询和手动放行均不查防火墙，掉线前的查询不得恢复提示', { skip: needs('sim/phone') }, async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
  const virtual = { 'VMware VMnet8': [{ address: '192.168.50.1', cidr: '192.168.50.1/24' }] };
  const real = { WLAN: [{ address: '10.1.1.2', cidr: '10.1.1.2/24' }] };
  const pending = Promise.withResolvers(), calls = [];
  let nics = virtual;
  const { pc, api } = await desktop(t, { host: undefined, networkInterfaces: () => nics, firewall: async ({ interfaces }, allow) => {
    calls.push([interfaces, allow]); if (interfaces.length) await pending.promise;
    return { state: 'needed' };
  } });
  t.mock.timers.tick(63000); await api['phone.allowFirewall']();
  assert.deepEqual(calls, []); assert.equal(pc.status().firewall, undefined);
  nics = real; await api['phone.status']();
  nics = virtual; await api['phone.status'](); pending.resolve();
  await new Promise(setImmediate);
  assert.equal(pc.status().firewall, undefined);
  nics = real; await api['phone.status'](); await new Promise(setImmediate);
  assert.equal(pc.status().firewall.state, 'needed');
  assert.deepEqual(calls, [[['WLAN'], false], [['WLAN'], false]]);
});

test('提权超时可再次查询，放行前发出的迟到结果不会覆盖当前状态', { skip: needs('sim/phone') }, async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
  const old = Promise.withResolvers(); let queries = 0;
  const { pc, api } = await desktop(t, { firewall: async (_, allow) => {
    if (allow) throw Error('子进程已达到运行时限。');
    return ++queries === 1 ? old.promise : { state: 'allowed' };
  } });
  await assert.rejects(api['phone.allowFirewall'](), /达到运行时限/);
  assert.equal(pc.status().firewall.state, 'unknown');
  t.mock.timers.tick(63000); await new Promise(setImmediate);
  old.resolve({ state: 'needed' }); await new Promise(setImmediate);
  assert.equal(queries, 2); assert.equal(pc.status().firewall.state, 'allowed');
});

test('查找时间不限时，交替的旧 OFFER 及其他来源共用派生预算，错误格式不占用预算', { skip: needs('sim/phone') }, async t => {
  const { discover } = require('../../../../sim/phone/discovery.cjs');
  const socket = Object.assign(new EventEmitter(), { bind: (_, cb) => cb(), setBroadcast() {}, setMulticastTTL() {}, close() {}, send() {} });
  const stop = new AbortController(), done = discover('STL-ABCD-2345', '0'.repeat(32),
    { network: { datagram: () => socket }, idleMs: 0, signal: stop.signal });
  t.after(async () => { stop.abort(); await assert.rejects(done, /已取消/); });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const derivations = t.mock.method(C, 'shortSecret', async () => { now += 500; throw Error('测试用旧邀请'); });
  const offer = salt => 'STL-D1 OFFER ' + salt.repeat(32) + ' ' + 'A'.repeat(203) + '=';
  const receive = (address, message) => socket.emit('message', Buffer.from(message), { address, port: PORT });
  receive('first', 'STL-D1 OFFER incomplete'); receive('first', offer('a')); receive('first', offer('b'));
  receive('other', offer('c')); await Promise.resolve();
  assert.equal(derivations.mock.callCount(), 1);
  now += 3000; receive('first', offer('b')); await Promise.resolve();
  now += 3000; receive('first', offer('a')); receive('first', offer('b')); receive('other', offer('c'));
  await Promise.resolve();
  assert.deepEqual(derivations.mock.calls.map(c => c.arguments[1][0]), ['a', 'b', 'c']);
  now += 3000; receive('first', offer('d')); await Promise.resolve();
  now += 3000; receive('first', offer('e')); receive('other', offer('f')); await Promise.resolve();
  assert.deepEqual(derivations.mock.calls.map(c => c.arguments[1][0]), ['a', 'b', 'c', 'd', 'f']);
});

test('CLAIM 验证有每来源及全局滑动窗口，下一窗口可正常兑换，重发沿用已认证的回包', async t => {
  let now = 5000; t.mock.method(performance, 'now', () => now);
  const d = await makeDiscovery('STL1-TEST'), [, , salt, box] = d.answer(FIND, 'local').split(' ');
  const secret = await C.shortSecret(d.shortCode, salt), phone = C.identity();
  const key = C.shortKey(phone, C.openShort(secret, 'offer', box), secret);
  const claim = encryptionKey => ['STL-D1 CLAIM', salt, phone.pub, C.sealShort(encryptionKey, 'claim', phone.id)].join(' ');
  const stale = claim(Buffer.alloc(32)), current = claim(key);
  const parsePrivate = t.mock.method(crypto, 'createPrivateKey'), verify = t.mock.method(crypto, 'diffieHellman');
  for (const source of Array(8).fill('old')) assert.equal(d.answer(stale, source), null);
  assert.ok(verify.mock.callCount() <= 5, '单一来源超过窗口预算');
  for (const source of Array.from({ length: 12 }, (_, i) => 'peer' + i)) assert.equal(d.answer(stale, source), null);
  assert.ok(verify.mock.callCount() <= 10, '多个来源超过全局预算');
  assert.equal(d.owner, undefined); now += 1001;
  const reply = d.answer(current, 'old');
  assert.ok(reply); const count = verify.mock.callCount();
  assert.equal(d.answer(current, 'old'), reply); assert.equal(verify.mock.callCount(), count);
  assert.equal(parsePrivate.mock.callCount(), 0, '临时私钥应只在生成邀请时解析');
});

for (const failWrite of [false, true]) test('到期前完成两端确认，落盘跨过到期时刻，' +
  (failWrite ? '写入失败后回滚再通知过期' : '手机只收到配对成功'), { skip: needs('sim/phone') }, async t => {
  const saving = Promise.withResolvers(), saved = Promise.withResolvers(), persisted = [], messages = [], states = [];
  const { pc, api, events } = await desktop(t, {}, async (_, value) => {
    if (!Object.keys(value.devices).length) return;
    saving.resolve(); await saved.promise;
    if (failWrite) throw Error('保险库写入失败');
    persisted.push(...Object.keys(value.devices));
  });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const invite = await api['phone.startPairing'](), p = C.decodeCode(invite.code), phone = C.identity(), nonce = C.random();
  const pcId = C.idOf(p.pub), key = C.pairKey(phone, p.pub, p.token, pcId, phone.id);
  const route = { id: phone.id, via: 'lan', socket: { send: ({ box }) => messages.push(C.open(key, box)) } };
  events.on('phone', e => { if (e.state) states.push(e.state); });
  await pc.receive(route, C.seal(C.inviteKey(p.token, pcId), { op: 'pair', pairingId: p.pairingId, pub: phone.pub, nonce }));
  await pc.receive(route, C.seal(key, { op: 'confirm', ok: true, nonce, answer: messages[0].answer }));
  t.mock.timers.tick(p.expiresAt - Date.now() - 1);
  const confirm = api['phone.confirmPairing']({ pairingId: p.pairingId, ok: true });
  await saving.promise; t.mock.timers.tick(2);
  const visibleDuringSave = pc.status().devices, beforeReceipt = messages.map(m => m.op);
  saved.resolve();
  if (failWrite) await assert.rejects(confirm, /保险库写入失败/);
  else assert.equal((await confirm).device.id, phone.id);
  await pc.tail;
  assert.deepEqual(beforeReceipt, ['offer']);
  assert.deepEqual(visibleDuringSave, [], '刷新网卡时也只能公布已保存的配对');
  assert.deepEqual(persisted, failWrite ? [] : [phone.id]);
  assert.deepEqual(Object.keys(pc.state.devices), persisted);
  assert.deepEqual(messages.map(m => m.op), ['offer', failWrite ? 'rejected' : 'paired']);
  assert.deepEqual(states, [failWrite ? 'expired' : 'paired']);
});

test('两端已确认但写盘期间手机断线，过期后可用原密钥识别电脑保存的配对结果', { skip: needs('sim/phone'), timeout: 5000 }, async t => {
  const { FakePhone } = require('../../../../sim/phone/phone.cjs');
  const saving = Promise.withResolvers(), saved = Promise.withResolvers();
  const { pc, api } = await desktop(t, {}, async (_, state) => {
    if (Object.keys(state.devices).length) { saving.resolve(); await saved.promise; }
  });
  const phone = new FakePhone({ network: pc.options.network }); t.after(() => phone.stop());
  const p = await api['phone.startPairing'](), digits = once(phone, 'pairing'); await phone.pair(p.code); await digits;
  let now = p.expiresAt - 1; t.mock.method(Date, 'now', () => now);
  phone.confirm(); const confirm = api['phone.confirmPairing']({ pairingId: p.pairingId, ok: true });
  await saving.promise;
  const outcome = Promise.race([once(phone, 'online'), once(phone, 'fault')]);
  phone.socket.close(); now = p.expiresAt + 1; saved.resolve(); await confirm;
  assert.deepEqual(await outcome, ['lan']); assert.equal(pc.status().devices[0].online, true);
});

test('仅手机确认后断线，只有过期后钉扎电脑的明确答复才能结束待确认记录', { skip: needs('sim/phone'), timeout: 5000 }, async t => {
  const { FakePhone } = require('../../../../sim/phone/phone.cjs');
  const { pc, api } = await desktop(t), phone = new FakePhone({ network: pc.options.network });
  t.after(() => phone.stop());
  const p = await api['phone.startPairing'](), digits = once(phone, 'pairing'); await phone.pair(p.code); await digits;
  const terminal = once(phone, 'fault'); phone.confirm(); phone.socket.close();
  t.mock.method(Date, 'now', () => p.expiresAt + 1); pc.clearInvite('expired');
  assert.match((await terminal)[0].message, /电脑没有保存/); assert.deepEqual(pc.status().devices, []);
  const { connect, endpoint } = require('../../desktop/phone/websocket.cjs');
  const url = endpoint('wss://' + pc.endpoints().address + '/link', phone.own.id);
  await assert.rejects(connect(url, { network: pc.options.network, pin: '其他电脑的证书' }), e => e.statusCode === undefined);
});

test('中文主机名和长中转 URL 的完整邀请在 1472 字节 MTU 内兑换，丢包仍能恢复', { skip: needs('sim/phone') }, async t => {
  const { discover } = require('../../../../sim/phone/discovery.cjs');
  const { pc, api } = await desktop(t), phone = C.identity();
  t.mock.method(require('node:os'), 'hostname', () => '星潮实验室开发电脑');
  pc.state.url = 'wss://relay.example.invalid/' + 'relay/'.repeat(68);
  const invite = await api['phone.startPairing'](), sizes = [];
  const socket = pc.invite.socket, send = socket.send.bind(socket);
  let lost = false;
  t.mock.method(socket, 'send', (packet, ...args) => {
    if (!packet.startsWith('STL-D1 OFFER ')) {
      sizes.push(Buffer.byteLength(packet));
      if (Buffer.byteLength(packet) > 1472 || !lost) { lost = true; return; }
    }
    return send(packet, ...args);
  });
  const code = await discover(invite.shortCode, phone.id, { network: pc.options.network, idleMs: 2500 });
  assert.ok(lost); assert.equal(code, invite.code);
  assert.ok(sizes.every(n => n <= 1472), '邀请 UDP 载荷大小：' + sizes.join(', '));
  t.diagnostic('完整邀请 ' + invite.code.length + ' 字符，认证分片最大 ' + Math.max(...sizes) + ' 字节');
});

test('新版手机在旧电脑忽略分片标记时自动兑换原协议的邀请', { skip: needs('sim/phone') }, async t => {
  const { discover } = require('../../../../sim/phone/discovery.cjs');
  const { pc, api } = await desktop(t), invite = await api['phone.startPairing'](), socket = pc.invite.socket;
  const [receive] = socket.listeners('message');
  socket.off('message', receive).on('message', (packet, remote) => {
    if (!packet.toString().endsWith(' M')) receive(packet, remote);
  });
  assert.equal(await discover(invite.shortCode, C.identity().id, { network: pc.options.network }), invite.code);
});

test('从设置关闭互通时，在线手机在断开前收到加密停用状态，重新开启保留配对', { skip: needs('sim/phone'), timeout: 8000 }, async t => {
  const { FakePhone } = require('../../../../sim/phone/phone.cjs');
  const { pc, api } = await desktop(t), phone = new FakePhone({ network: pc.options.network });
  t.after(() => phone.stop());
  const p = await api['phone.startPairing'](), digits = once(phone, 'pairing');
  await phone.pair(p.code); await digits;
  const online = once(phone, 'online'); phone.confirm();
  await api['phone.confirmPairing']({ pairingId: p.pairingId, ok: true }); await online;
  const config = [], closed = once(phone.socket, 'close'); phone.on('config', m => config.push(m));
  await api['phone.setEnabled']({ enabled: false }); await closed;
  assert.ok(config.some(m => m.enabled === false), '断开前未收到关闭互通通知');
  const reconnected = once(phone, 'online'); await api['phone.setEnabled']({ enabled: true }); await reconnected;
  assert.equal(pc.status().devices[0].id, phone.own.id);
});

for (const scan of [false, true]) test((scan ? '扫码' : '短码') + '配对还没看到六位数字，手机重连能收到电脑刷新、取消的原因', { skip: needs('sim/phone'), timeout: 5000 }, async t => {
  const { discover } = require('../../../../sim/phone/discovery.cjs');
  const { FakePhone } = require('../../../../sim/phone/phone.cjs');
  const { pc, api } = await desktop(t);
  const scenarios = scan ? [['replaced', true], ['rejected', true]] :
    [['replaced', false], ['cancelled', false], ['replaced', true], ['rejected', true]];
  for (const [reason, lostOffer] of scenarios) {
    const invite = await api['phone.startPairing'](), phone = new FakePhone({ network: pc.options.network });
    t.after(() => phone.stop());
    const code = scan ? invite.code : await discover(invite.shortCode, phone.own.id, { network: pc.options.network });
    if (lostOffer) {
      // 电脑已发出核对数字，原连接在手机收到之前断开。
      const p = C.decodeCode(code), route = { id: phone.own.id, via: 'lan', socket: { send: () => true } };
      await pc.receive(route, C.seal(C.inviteKey(p.token, C.idOf(p.pub)), {
        op: 'pair', pairingId: p.pairingId, pub: phone.own.pub, nonce: C.random(),
      }));
      assert.equal(pc.invite.candidate.route, route); pc.lost(route);
    }
    if (reason === 'replaced') await api['phone.startPairing']();
    else await api['phone.confirmPairing']({ pairingId: invite.pairingId, ok: false });
    const messages = [], receive = phone.receive.bind(phone);
    t.mock.method(phone, 'receive', box => { messages.push(C.open(phone.root, box)); receive(box); });
    const closed = Promise.race([once(phone, 'offline'), once(phone, 'attempt')]);
    await phone.pair(code); await closed; phone.stop();
    assert.equal(messages[0]?.reason, reason); assert.equal(messages[0]?.nonce, phone.nonce);
    assert.equal(messages[0]?.op, 'rejected'); assert.deepEqual(pc.status().devices, []);
  }
});

for (const via of ['lan', 'relay']) test('电脑撤销离线手机的最后一项配对，手机通过 ' + via + ' 重连后收到撤销并结束连接', {
  skip: needs('sim/phone', 'server/relay'), timeout: 8000,
}, async t => {
  const { FakePhone } = require('../../../../sim/phone/phone.cjs');
  const { pc, api, events } = await desktop(t), network = pc.options.network;
  if (via === 'relay') {
    const { createRelay } = require('../../../../server/relay/relay.cjs');
    const relay = createRelay({ network }); t.after(() => relay.close());
    await api['phone.setRelay']({ url: 'ws://127.0.0.1:' + await relay.listen() + '/relay/' });
  }
  const phone = new FakePhone({ network }); t.after(() => phone.stop());
  const p = await api['phone.startPairing'](), digits = once(phone, 'pairing');
  await phone.pair(p.code); await digits;
  const online = once(phone, 'online'); phone.confirm();
  await api['phone.confirmPairing']({ pairingId: p.pairingId, ok: true }); await online;
  const disconnected = once(events, 'phone'); phone.stop();
  assert.equal((await disconnected)[0].device.online, false);
  await api['phone.revoke']({ deviceId: phone.own.id }); assert.deepEqual(pc.status().devices, []);
  phone.stopped = false; phone.noLan = via === 'relay';
  const revoked = once(phone, 'revoked', { signal: AbortSignal.timeout(2200) });
  await phone.dial(); await revoked;
  assert.ok(phone.stopped); assert.equal(pc.online(), false);
});

test('应用退出通过扩展关闭互通，在途配对手机收到取消回执', {skip:needs('sim/phone')}, async t=>{
  const {Extensions}=require('../../desktop/extensions.cjs'), ext=require('../../desktop/ext/phone.cjs');
  const fs=require('node:fs/promises'), path=require('node:path'), os=require('node:os');
  const {memoryNetwork}=require('../../../../sim/phone/test-network.cjs');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'st-quit-')),network=memoryNetwork();
  const deps={data:dir,vault:{read:(_,fallback)=>fallback,write:async()=>{}}};
  const hub=new Extensions(), instance=ext.create(deps,{host:'127.0.0.1',network});
  hub.groups.set(ext.id,{group:ext,instance});const api=hub.handlers();
  t.after(async()=>{await api['phone.setEnabled']({enabled:false});await fs.rm(dir,{recursive:true,force:true});});
  await api['phone.setEnabled']({enabled:true});
  const {FakePhone}=require('../../../../sim/phone/phone.cjs'),phone=new FakePhone({network});
  t.after(()=>phone.stop());const invite=await api['phone.startPairing'](),digits=once(phone,'pairing');
  const received=[],wire=phone.receive.bind(phone);phone.receive=(...args)=>{if(phone.root){try{received.push(C.open(phone.root,args[0]));}catch{}}return wire(...args);};
  await phone.pair(invite.code);await digits;
  await hub.close();await new Promise(resolve=>setImmediate(resolve));
  assert.ok(received.some(m=>m.op==='rejected'&&m.reason==='cancelled'));
  const main=await fs.readFile(path.join(__dirname,'../../desktop/main.cjs'),'utf8');
  assert.match(main.slice(main.indexOf('async function closeApplication'),main.indexOf('app.quit()',main.indexOf('async function closeApplication'))),/extensionHub\?\.close\(\)/);
});

test('手机确认后断线再被电脑拒绝，新的 hello 立即取得对应决定', {skip:needs('sim/phone')},async t=>{
  const {pc,api}=await desktop(t),invite=await api['phone.startPairing'](),p=C.decodeCode(invite.code);
  const phone=C.identity(),pcId=C.idOf(p.pub),key=C.pairKey(phone,p.pub,p.token,pcId,phone.id);
  const nonce=C.random(),messages=[],route={id:phone.id,via:'lan',socket:{send:({box})=>messages.push(C.open(key,box))}};
  await pc.receive(route,C.seal(C.inviteKey(p.token,pcId),{op:'pair',pairingId:p.pairingId,pub:phone.pub,nonce}));
  await pc.receive(route,C.seal(key,{op:'confirm',ok:true,nonce,answer:messages[0].answer}));route.dead=true;
  await api['phone.confirmPairing']({pairingId:invite.pairingId,ok:false});
  const reconnect=C.random();await pc.receive({...route,dead:false},C.seal(key,{op:'hello',nonce:reconnect}));
  assert.deepEqual(messages.at(-1),{op:'rejected',nonce:reconnect,reason:'rejected'});assert.deepEqual(pc.status().devices,[]);
});
