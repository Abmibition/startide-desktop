const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const run = require('node:util').promisify(execFile);
const C = require('../../desktop/phone/crypto.cjs');
const { makeDiscovery, FIND } = require('../../desktop/phone/discovery.cjs');
const { needs } = require('./dev-repo.cjs');
const { certificate } = require('../../desktop/phone/certificate.cjs');
const root = path.resolve(__dirname, '../../../..');
const cpp = path.join(root, '手机端/startide-android/android/app/src/main/java/com/startide/app');

test('安卓拍照、录像和确认通知保留要求与任务名，按完整字符截短', { skip: needs('sim/phone', '手机端/startide-android') }, async t => {
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'startide-notice-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await run('javac', ['-encoding', 'UTF-8', '-d', dir, path.join(cpp, 'PhoneRequestNotice.java'), path.join(root, 'sim/phone/RequestNoticeTest.java')]);
  const { stdout } = await run('java', ['-cp', dir, 'com.startide.app.RequestNoticeTest']);
  t.diagnostic(stdout.trim());
});

test('互通前台服务使用独立最低重要性静默渠道，关闭时移除自身通知', { skip: needs('手机端/startide-android') }, async () => {
  const phone = await fs.readFile(path.join(cpp, 'PhoneLink.java'), 'utf8'), chat = await fs.readFile(path.join(cpp, 'StreamService.java'), 'utf8');
  const service = phone.split('class LinkService extends Service')[1].split('static final class Peer')[0];
  assert.match(service, /new NotificationChannel\(CONNECTION, "手机互通", NotificationManager\.IMPORTANCE_MIN\)/);
  assert.doesNotMatch(service, /"startide\.pc\.link"/, '旧设备已按 LOW 创建过这个渠道');
  assert.match(service, /setSilent\(true\)/); assert.match(service, /setSound\(null, null\)/); assert.match(service, /enableVibration\(false\)/);
  assert.match(service, /stopForeground\(STOP_FOREGROUND_REMOVE\)/);
  assert.match(service, /startForeground\(43, n, ServiceInfo\.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE\)/);
  assert.match(service, /restoreService\(this, title, intent == null\);\s*return START_STICKY/);
  assert.match(service, /stopSelf\(startId\); return START_NOT_STICKY/);
  assert.match(chat, /正在回答/); assert.doesNotMatch(service, /正在回答|startide\.running/);
});

test('自签 TLS 证书、序号、防反射、跨连接防重放', () => {
  const cert = certificate(), x = new crypto.X509Certificate(cert.cert);
  assert.ok(x.verify(x.publicKey)); assert.equal(cert.pin, C.b64(C.hash(x.raw)));
  const key = crypto.randomBytes(32), n = C.random(), a = C.random();
  const p = new C.Session(key, n, a, true), s = new C.Session(key, n, a, false);
  const box = s.send('steer', { text: 'hi' }); assert.equal(p.receive(box).seq, 1);
  assert.throws(() => p.receive(box), /序号/);
  assert.throws(() => s.receive(box));
  assert.throws(() => new C.Session(key, n, C.random(), true).receive(box));
  assert.throws(() => C.decodeCode('STL1-DEAD1'));
});

test('会话只接收 1 至 64 位字母、数字或连字符的消息编号，格式错误不占用序号', () => {
  const key = crypto.randomBytes(32), client = C.random(), server = C.random();
  const tx = new C.Session(key, client, server, false), rx = new C.Session(key, client, server, true);
  const envelope = { v: 1, type: 'ready', seq: 1, at: 1, body: {} };
  for (const id of ['..', '.', 'a/b', 'a_b', '', 'a'.repeat(65), 12]) {
    assert.throws(() => rx.receive(C.seal(tx.tx, { ...envelope, id })), /格式/);
    assert.throws(() => tx.send('ready', {}, id), /编号/);
  }
  for (const id of ['A', 'b9-0'.repeat(16), crypto.randomUUID()]) assert.equal(rx.receive(tx.send('ready', {}, id)).id, id);
});

test('javac 纯 Java 回归及 Node ↔ Java 独立生成密钥双向加解密', { timeout: 30000, skip: needs('sim/phone', '手机端/startide-android') }, async t => {
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'startide-test-javac-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const files = ['LinkCrypto.java', 'LinkProtocol.java', 'LinkFiles.java'].map(f => path.join(cpp, f));
  await run('javac', ['-encoding', 'UTF-8', '-d', dir, ...files, path.join(root, 'sim/phone/InteropTest.java')]);
  const main = ['-cp', dir, 'com.startide.app.InteropTest'];
  const { stdout } = await run('java', main, { cwd: dir }); t.diagnostic(stdout.trim());
  const child = spawn('java', [...main, 'interop'], { cwd: dir, stdio: ['pipe', 'pipe', 'inherit'] });
  const exit = once(child, 'exit');
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const line = async () => { const x = await lines.next(); assert.ok(!x.done, 'Java 进程应返回一行'); return x.value; };
  const pc = C.identity(), token = C.random(), n1 = C.random(), n2 = C.random();
  child.stdin.write([pc.pub, token, n1, n2, ''].join('\n'));
  const phonePub = await line(), sas = await line();
  const key = C.pairKey(pc, phonePub, token, pc.id, C.idOf(phonePub));
  assert.equal(C.sas(key, pc.pub, phonePub, token), sas);
  const proof = await line();
  assert.equal(C.revocationProof(key, C.idOf(phonePub)), proof);
  assert.notEqual(C.revocationProof(key, pc.id), proof);
  assert.notEqual(C.revocationProof(crypto.randomBytes(32), C.idOf(phonePub)), proof);
  const session = new C.Session(key, n1, n2, true);
  const offer = { pub: pc.pub, fp: pc.id.slice(0, 16), token, expiresAt: Date.now() + 300000, pin: 'test',
    name: '中文实验室电脑', relay: 'wss://relay.example.invalid/' + 'local/'.repeat(200) };
  const code = C.encodeCode(offer), discovery = await makeDiscovery(code);
  const packet = discovery.answer(FIND, '127.0.0.1'), secret = await C.shortSecret(discovery.shortCode, packet.split(' ')[2]);
  child.stdin.write([session.send('capture', { request: '请拍屏幕' }), C.seal(C.inviteKey(token, pc.id), { op: 'pair' }), code, discovery.shortCode, packet, ''].join('\n'));
  const back = session.receive(await line());
  assert.equal(back.type, 'captureResult'); assert.equal(back.body.note, '屏幕正常');
  assert.deepEqual(JSON.parse(await line()), offer);
  // 安卓用自己的身份钥匙签的中转登记，电脑端（中转）认得；换对端或 ID 就不认
  const q = new URLSearchParams(await line()), auth = { id: C.idOf(phonePub), peer: pc.id, pub: q.get('pub'), ts: q.get('ts'), sig: q.get('sig') };
  assert.equal(C.checkRelayAuth(auth), true);
  assert.equal(C.checkRelayAuth({ ...auth, peer: 'f'.repeat(32) }), false); assert.equal(C.checkRelayAuth({ ...auth, id: pc.id }), false);
  assert.equal(await line(), secret.toString('hex'));
  assert.equal(C.openShort(secret, 'offer', await line()), '来自 Java 的邀请');
  const claim = await line(), legacy = discovery.answer(claim, '127.0.0.1');
  assert.ok(legacy.length > 1472); assert.equal(discovery.owner, C.idOf(phonePub));
  child.stdin.write(legacy + '\n'); assert.equal(await line(), code);
  const parts = discovery.answer(claim + ' M', '127.0.0.1');
  assert.ok(Array.isArray(parts) && parts.length > 1 && parts.every(p => Buffer.byteLength(p) <= 1472));
  assert.deepEqual(discovery.answer(claim + ' M', '127.0.0.1'), parts);
  const last = parts.at(-1), damaged = last.slice(0, -4) + '!!!!';
  child.stdin.end([damaged, last, last, ...parts.slice(0, -1).reverse(), ''].join('\n'));
  assert.equal(await line(), code);
  t.diagnostic('Node 与 Java 双向认证解密通过，旧版整包和乱序、重复的认证分片还原出同一完整邀请');
  assert.equal((await exit)[0], 0);
});
test('安卓桥接方法和 Manifest 分享入口与 4.2 静态接线一致', { skip: needs('手机端/startide-android') }, async () => {
  const plugin = await fs.readFile(path.join(cpp, 'StarTidePlugin.java'), 'utf8');
  const block = plugin.split('// ==== 互通 ====')[1].split('// ==== 互通 结束 ====')[0];
  const methods = [...block.matchAll(/@PluginMethod public void (link\w+)\(/g)].map(m => m[1]);
  assert.deepEqual(methods, ['linkStatus', 'linkBatterySettings', 'linkPair', 'linkConfirm', 'linkUnpair', 'linkTasks', 'linkTask', 'linkModels', 'linkSaveNotes',
    'linkControl', 'linkSteer', 'linkApprove', 'linkCaptureResult', 'linkAskResult', 'linkSend']);
  const manifest = await fs.readFile(path.join(root, '手机端/startide-android/android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:usesCleartextTraffic="false"/);
  assert.match(manifest, /android\.permission\.ACCESS_NETWORK_STATE/);
  assert.match(manifest, /PhoneLink\$LinkService[^>]+foregroundServiceType="connectedDevice"/);
  assert.match(manifest, /\.StreamService"[^>]+foregroundServiceType="dataSync"/);
  for (const permission of ['FOREGROUND_SERVICE_CONNECTED_DEVICE', 'CHANGE_WIFI_MULTICAST_STATE'])
    assert.ok(manifest.includes('android.permission.' + permission));
  const filter = [...manifest.matchAll(/<intent-filter>[\s\S]*?<\/intent-filter>/g)].map(m => m[0]).find(t => t.includes('android.intent.action.SEND"'));
  assert.match(filter, /android\.intent\.action\.SEND_MULTIPLE/);
  assert.match(filter, /android\.intent\.category\.DEFAULT/); assert.match(filter, /android:mimeType="\*\/\*"/);
});
