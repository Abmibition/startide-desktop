const test = require('node:test');
const assert = require('node:assert/strict');
const {PhoneLink} = require('../../desktop/phone/link.cjs');
const {Requests} = require('../../desktop/phone/requests.cjs');

function bench(paired = true) {
  const events = [], sent = [], progress = [];
  const link = Object.assign(Object.create(PhoneLink.prototype), {
    state: {enabled: true, devices: paired ? {phone: {id: 'phone'}} : {}},
    revoking: new Set(), active: new Map(), tasks: {bindDebug() {}},
    files: {resolve: async () => []}, deps: {vault: {write: async () => {}}},
    emit: ev => events.push(ev), send: (peer, kind, body) => { sent.push({peer, kind, body}); return true; },
    broadcast() {},
  });
  link.requests = new Requests(link);
  function capture(minutes = null, signal) {
    return link.requests.call('phone_capture', {kind: 'photo', request: '请确认屏幕'}, {
      requestId: 'run', callId: 'shot', signal, onProgress: text => progress.push(text),
      context: {ext: {phone: {captureTimeoutMinutes: minutes}}},
    });
  }
  return {link, events, sent, progress, capture};
}

test('已配对离线拍摄等待，认证重连后按原编号只投递一次，保留原截止时间', async () => {
  const {link, events, sent, progress, capture} = bench();
  const answer = capture(5);
  const [r] = link.requests.pending.values();
  assert.equal(events[0].state, 'reconnecting');
  assert.equal(events[0].callId, 'shot');
  assert.deepEqual(progress, ['等待手机重连']);
  assert.equal(sent.length, 0);
  const deadline = r.body.expiresAt;
  const device = {id:'phone',session:{}};
  link.active.set(device.id, device);
  await link.requests.deliver(device, r);
  await link.requests.deliver(device, r);
  assert.deepEqual(sent.map(item=>item.body.requestId), [r.requestId]);
  assert.equal(sent[0].body.expiresAt, deadline);
  assert.equal(events.at(-1).state, 'waiting');
  link.active.clear(); link.requests.connectionChanged();
  assert.equal(events.at(-1).state, 'reconnecting');
  device.session = {}; link.active.set(device.id, device);
  await link.requests.deliver(device, r);
  assert.equal(sent.length, 2);
  await link.requests.submit('capture', {requestId:r.requestId, status:'cannot', reason:'未架设'});
  assert.equal((await answer).isError, undefined);
  assert.equal(link.requests.pending.size, 0);
});

test('等待到拍照期限提示打开手机，逾期重连不再投递', async () => {
  const {link,events,sent,capture} = bench();
  const job = capture(0.0002), [r] = link.requests.pending.values();
  const result = await job;
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /等待手机重连已超时，请打开手机上的 StarTide/);
  assert.equal(events.at(-1).state, 'timeout');
  await link.requests.deliver({id:'phone',session:{}}, r);
  assert.equal(sent.length, 0);
});
test('从未配对或已关闭互通立即报错，不创建等待卡片', async () => {
  const {link,events,capture} = bench(false);
  await assert.rejects(capture(), /配对/);
  link.state.devices.phone={id:'phone'}; link.state.enabled=false;
  await assert.rejects(capture(), /互通/);
  assert.equal(events.length, 0);
});
test('不限时等待可停止，最后一个原授权撤销后新配对手机收不到旧请求', async () => {
  const {link,capture,sent}=bench(), ctl=new AbortController();
  const canceled=capture(null,ctl.signal);
  assert.equal([...link.requests.pending.values()][0].body.expiresAt, null);
  ctl.abort(); await assert.rejects(canceled);
  const gone=capture(), [r]=link.requests.pending.values();
  delete link.state.devices.phone; link.state.devices.other={id:'other'};
  await link.requests.deliver({id:'other',session:{}},r);
  link.requests.connectionChanged();
  await assert.rejects(gone,/撤销/); assert.equal(sent.length,0);
});

test('两部原手机中的一部撤销后重新配对，旧请求只向另一部补发', async () => {
  const {link,capture,sent}=bench();
  link.state.devices.second={id:'second'};
  const job=capture(), [r]=link.requests.pending.values();
  delete link.state.devices.phone;
  link.requests.connectionChanged();
  link.state.devices.phone={id:'phone'};
  await link.requests.deliver({id:'phone',session:{}},r);
  await assert.rejects(link.requests.submit('capture',{requestId:r.requestId,status:'cannot'},{id:'phone'}),/未发给/);
  await link.requests.deliver({id:'second',session:{}},r);
  assert.deepEqual(sent.map(row=>row.peer.id),['second']);
  await link.requests.submit('capture',{requestId:r.requestId,status:'cannot'});
  await job;
});
