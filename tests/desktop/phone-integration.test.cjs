const test = require('node:test');
const assert = require('node:assert/strict');
const { once, EventEmitter } = require('node:events');
const { lanInterfaces } = require('../../desktop/phone/interfaces.cjs');
const { firewall, assess } = require('../../desktop/phone/firewall.cjs');
const { chatModels, pickModel } = require('../../desktop/phone/models.cjs');
const { PhoneLink } = require('../../desktop/phone/link.cjs');
const { decodeCode } = require('../../desktop/phone/crypto.cjs');
const { FIND } = require('../../desktop/phone/discovery.cjs');
const { needs } = require('./dev-repo.cjs');
const addr = (address, bits = 24) => ({ address, family: address.includes(':') ? 'IPv6' : 'IPv4', cidr: address + '/' + bits });
const wifi = '10.215.31.23', usb = '10.22.1.19';
const adapters = () => ({ 'VMware Network Adapter VMnet1': [addr('192.168.40.1')], VMnet8: [addr('192.168.50.1')],
  'Wi-Fi': [addr(wifi), addr('fd23::5', 64)], 'Remote NDIS based Internet Sharing Device': [addr(usb)] });
test('真实网卡按地址去重，保留热点、USB RNDIS、普通以太网和可路由 IPv6', () => {
  const nics = adapters();
  for (const name of ['VirtualBox Host-Only', 'vEthernet (WSL)', 'Hyper-V Virtual Switch', 'Docker Desktop', 'br-8112ab',
    'Npcap Packet Driver', 'Loopback Pseudo-Interface', 'Clash', 'Meta', 'Wintun Userspace Tunnel', 'TUN0', 'utun2', 'TAP-Windows Adapter V9', 'Teredo Tunneling']) {
    nics[name] = [addr('192.168.1.100'), addr('fd12::1', 64)];
    assert.deepEqual(lanInterfaces({ [name]: nics[name] }), [], name);
  }
  nics['以太网'] = ['192.168.56.123', '172.17.255.254', '198.18.0.1', '198.19.255.254', '127.0.0.1',
    '224.0.0.1', '0.0.0.0', '::1', 'fe80::2', '192.168.50.20', '172.18.0.5', '2001:db8::2', wifi].map(ip => addr(ip));
  nics['以太网 2'] = [{ ...addr('192.168.40.1'), mac: '00:50:56:c0:00:01' }];
  nics.lo = [{ ...addr('10.0.0.1'), internal: true }];
  assert.deepEqual(lanInterfaces(nics).map(i => i.address), [wifi, usb, '192.168.50.20', '172.18.0.5', 'fd23::5', '2001:db8::2']);
});

test('当前网络类型、程序、端口和子网共同决定防火墙提示，拒绝 UAC 保留原因', async () => {
  const policies = ['Private', 'Public'].map(name => ({ name, enabled: 'True', inbound: 'Block', allowRules: 'True' }));
  const rule = { profiles: 'Private, Public', action: 'Allow', ports: ['Any'], protocol: 'Any', remotePorts: ['Any'], local: ['Any'], remote: ['LocalSubnet'], interfaces: ['Any'], service: 'Any' };
  assert.equal(assess({ policies, rules: [rule] }, 40100).state, 'allowed');
  assert.equal(assess({ policies, rules: [{ ...rule, protocol: 'TCP', ports: ['40000-40200'] }, { ...rule, protocol: 'UDP', ports: [47822] }] }, 40100).state, 'allowed');
  for (const patch of [{ profiles: 'Private' }, { protocol: 'TCP' }, { ports: [1234] }, { remote: ['127.0.0.1'] }]) {
    assert.equal(assess({ policies, rules: [{ ...rule, ...patch }] }, 40100).state, 'needed');
  }
  assert.match(assess({ policies, rules: [rule, { ...rule, action: 'Block', profiles: 'Public' }] }, 40100).detail, /公用.*阻止/);
  const input = { interfaces: ['Wi-Fi', 'USB'], port: 40100 }, program = "C:\\Star Tide's\\StarTide.exe", calls = [];
  const execute = async (_file, args) => {
    const script = Buffer.from(args.at(-1), 'base64').toString('utf16le'); calls.push(script);
    if (script.includes('Start-Process')) return { ok: true };
    return { ok: true, stdout: JSON.stringify({ policies, rules: [rule] }) };
  };
  assert.equal(await firewall(input, true, { platform: 'linux', program, execute }), undefined);
  assert.equal(calls.length, 0);
  assert.equal((await firewall(input, false, { platform: 'win32', program, execute })).state, 'allowed');
  assert.equal(calls.length, 1); assert.doesNotMatch(calls[0], /Start-Process/);
  assert.match(calls[0], /Get-NetConnectionProfile/); assert.match(calls[0], /ExpandEnvironmentVariables\(\$_\.Program\) -ieq \$cfg\.program/);
  assert.equal((await firewall(input, true, { platform: 'win32', program, execute })).state, 'allowed');
  assert.match(calls[1], /-Verb RunAs -Wait/);
  const elevated = Buffer.from(calls[1].match(/-EncodedCommand ([A-Za-z0-9+/=]+)/)[1], 'base64').toString('utf16le');
  assert.match(elevated, /New-NetFirewallRule/); assert.match(elevated, /Set-NetFirewallRule/); assert.match(elevated, /LocalSubnet/);
  const cfg = JSON.parse(Buffer.from(elevated.match(/FromBase64String\('([^']+)'/)[1], 'base64'));
  assert.equal(cfg.program, program); assert.deepEqual(cfg.interfaces, input.interfaces);
  await assert.rejects(firewall(input, true, { platform: 'win32', execute: async () => ({ ok: false, code: 1223 }) }), /取消管理员确认.*阻止手机直连/);
  assert.equal((await firewall(input, false, { platform: 'win32', execute: async () => { throw Error(); } })).state, 'unknown');
});

test('防火墙提权与查询分别受时限保护，也能显式设为不限时', async t => {
  const previous = process.env.STARTIDE_FIREWALL_NO_TIMEOUT;
  t.after(() => { if (previous === undefined) delete process.env.STARTIDE_FIREWALL_NO_TIMEOUT; else process.env.STARTIDE_FIREWALL_NO_TIMEOUT = previous; });
  delete process.env.STARTIDE_FIREWALL_NO_TIMEOUT;
  const limits = [], input = { interfaces: ['Wi-Fi'], port: 40100 };
  const execute = async (_exe, _args, options) => {
    limits.push(options?.seconds);
    if (options?.separateStdout) throw Error('子进程已达到运行时限。');
    return { ok: true };
  };
  assert.equal((await firewall(input, true, { platform: 'win32', execute })).state, 'unknown');
  assert.deepEqual(limits.splice(0), [120, 20]);
  process.env.STARTIDE_FIREWALL_NO_TIMEOUT = '1';
  await firewall(input, true, { platform: 'win32', execute });
  assert.deepEqual(limits, [null, null]);
});

const providers = [{ id: 'art', models: ['gpt-image-1', 'vendor/FLUX.1', 'gemini-2.5-flash-image-preview', 'doubao-seedream-4-0'] },
  { id: 'chat', name: '工作接入', models: ['vision-chat', 'chat-2'], keyHint: 'private', baseUrl: 'https://secret.invalid' }];
test('模型列表只含派工所需的字段，默认模型和手机显式选择均按接入校验', () => {
  const list = chatModels(providers);
  assert.deepEqual(list, ['vision-chat', 'chat-2'].map(model => ({ provider: 'chat', providerName: '工作接入', model,
    caps: { vision: true, tools: false, reasoning: false, context: 128000 } })));
  assert.equal(pickModel(list, { provider: 'chat', model: 'chat-2' }).model, 'chat-2');
  assert.equal(pickModel(list, { provider: 'deleted', model: 'chat-2' }).model, 'vision-chat');
  assert.throws(() => pickModel(list, list[0], { provider: 'art', model: 'gpt-image-1' }), /不可用/);
  assert.throws(() => pickModel([], null), /聊天模型/);
});

test('短码通过第二张网卡兑换，先遇到不通的地址仍能完成钉扎直连；换网、派工和重连快照一致', { skip: needs('sim/phone'), timeout: 15000 }, async t => {
  const { memoryNetwork } = require('../../../../sim/phone/test-network.cjs');
  const { FakePhone } = require('../../../../sim/phone/phone.cjs');
  const network = memoryNetwork({ peerAddress: '10.22.1.11' }), dial = network.dial, listened = [], attempted = [];
  const bind = network.listen;
  network.listen = (server, port, host, ipv6Only) => { listened.push([host, ipv6Only]); return bind(server, port, host); };
  network.dial = url => { attempted.push(url.hostname); if (url.hostname !== usb) throw Error('不可达'); return dial(url); };
  let nics = adapters(), selected, stored = { enabled: false, url: '', devices: {} }, fwCalls = [];
  const events = new EventEmitter(), sequence = [], vault = { read: () => structuredClone(stored), write: async (_, v) => { stored = structuredClone(v); } };
  const deps = { data: __dirname, vault, providers: { list: () => ({ providers }) }, emit(name, ev) {
    if (ev.kind === 'newTask') sequence.push(ev);
    if (ev.kind === 'inviteUpdated') events.emit('inviteUpdated', ev.invite);
    events.emit(name, ev); pc.onEvent(name, ev);
  }, getAi: () => ({ start(input) {
    selected = input; sequence.push('start');
    deps.emit('stream', { id: input.id, line: 'data: {"choices":[{"delta":{"content":"回答正文。"}}]}\n\n' });
    deps.emit('stream', { id: input.id, tool: { callId: 'c1', name: 'build', args: { purpose: '验证' }, status: 'done' } });
    deps.emit('stream', { id: input.id, done: true });
  } }) };
  const pc = new PhoneLink(deps, { network, defaultRelay:'', networkInterfaces: () => nics, firewall: async (_, allow) => {
    fwCalls.push(allow); return { state: allow ? 'allowed' : 'needed' };
  } }), api = pc.handlers(), phone = new FakePhone({ network });
  t.after(async () => { phone.stop(); await api['phone.setEnabled']({ enabled: false }); });
  await api['phone.setEnabled']({ enabled: true });
  assert.deepEqual(listened, [['0.0.0.0', false], ['::', true]]); assert.deepEqual(fwCalls, [false]);
  assert.equal((await api['phone.allowFirewall']()).firewall.state, 'allowed'); assert.deepEqual(fwCalls, [false, true]);
  const initial = await api['phone.startPairing'](), firstCode = initial.code, shortCode = initial.shortCode, { port, addresses } = pc.status().lan;
  assert.deepEqual(addresses, [wifi, usb, 'fd23::5']);
  // 邀请有效期间插拔网卡，保持原短码和六位核对的身份。陌生网段不应得到 UDP 应答。
  nics = { 'Wi-Fi': [addr('fd23::5', 64)] };
  await api['phone.status']();
  assert.deepEqual(decodeCode(initial.code).addresses, ['[fd23::5]:' + port]);
  assert.equal(initial.shortCode, undefined); assert.match(initial.discoveryError, /IPv4/);
  nics = { ...adapters(), '以太网': [addr('192.168.88.9')] };
  const updated = once(events, 'inviteUpdated'); await api['phone.status']();
  const [invite] = await updated;
  assert.notEqual(firstCode, invite.code); assert.equal(invite.shortCode, shortCode); assert.equal(invite.pairingId, initial.pairingId);
  assert.deepEqual(decodeCode(invite.code).addresses, [wifi, usb, '192.168.88.9'].map(ip => ip + ':' + port).concat('[fd23::5]:' + port));
  const sent = t.mock.method(pc.invite.socket, 'send');
  const request = address => pc.invite.socket.emit('message', Buffer.from(FIND), { address, port: 51234 });
  request('192.168.50.2'); assert.equal(sent.mock.callCount(), 0);
  request('192.168.88.18'); request('10.215.31.11'); assert.equal(sent.mock.callCount(), 2); sent.mock.restore();
  const digits = once(phone, 'pairing'); await phone.pair(invite.shortCode); await digits;
  assert.deepEqual(attempted, [wifi, usb]); assert.deepEqual(phone.p, decodeCode(invite.code));
  const online = once(phone, 'online'), catalog = once(phone, 'tasks');
  await api['phone.setChatModel']({ provider: 'chat', model: 'chat-2' });
  phone.confirm(); await api['phone.confirmPairing']({ pairingId: invite.pairingId, ok: true });
  assert.equal((await online)[0], 'lan'); assert.equal((await catalog)[0].defaultModel.model, 'chat-2');
  const config = once(phone, 'config'); nics = { 'Remote NDIS': [addr(usb)] }; await api['phone.status']();
  assert.deepEqual((await config)[0].addresses, [usb + ':' + port]);
  const { taskId } = await phone.send('newTask', { newTask: { text: '手机提出的完整问题' }, files: [] });
  assert.equal(selected.body.model, 'chat-2'); assert.deepEqual(sequence.map(x => x.kind || x), ['newTask', 'start']);
  const detail = pc.tasks.detail(pc.tasks.task(taskId));
  assert.equal(detail.userText, '手机提出的完整问题'); assert.equal(detail.text, '回答正文。'); assert.equal(detail.status, 'done');
  assert.equal(detail.cards[0].name, 'build');
  await assert.rejects(phone.send('control', { taskId, action: 'pause' }), /已经结束/);
  const longText = '完整回答🌊'.repeat(40000), delta = once(phone, 'stream');
  pc.onEvent('stream', { id: taskId, replace: { content: longText } });
  assert.equal((await delta)[0].replace.content, longText);
  const snapshot = once(phone, 'stream'); phone.socket.close();
  assert.deepEqual((await snapshot)[0].snapshot, pc.tasks.detail(pc.tasks.task(taskId)));
  await phone.send('newTask', { newTask: { text: '换个模型', model: { provider: 'chat', model: 'vision-chat' } }, files: [] });
  assert.equal(selected.body.model, 'vision-chat'); assert.equal(stored.chatModel.model, 'chat-2');
  await assert.rejects(phone.send('newTask', { newTask: { text: '旧选择', model: { provider: 'art', model: 'gpt-image-1' } }, files: [] }), /不可用/);
});
