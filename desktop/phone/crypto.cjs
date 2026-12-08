const crypto = require('node:crypto');

const b64 = bytes => Buffer.from(bytes).toString('base64');
const un64 = text => Buffer.from(text, 'base64');
const hash = data => crypto.createHash('sha256').update(data).digest();
const idOf = pub => hash(un64(pub)).toString('hex').slice(0, 32);
const random = () => b64(crypto.randomBytes(24));
const derive = (secret, salt, info) => Buffer.from(crypto.hkdfSync('sha256', secret, salt, 'STL1/' + info, 32));
const inviteKey = (token, pc) => derive(un64(token), pc, 'invite');
// 电脑删除配对密钥后仍能投递撤销凭据。重新配对会换根密钥，旧凭据随即失效。
const revocationProof = (root, phone) => b64(derive(root, phone, 'revoked'));

function identity() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = b64(publicKey.export({ format: 'der', type: 'spki' }));
  return { id: idOf(pub), pub, priv: b64(privateKey.export({ format: 'der', type: 'pkcs8' })) };
}

// 中转登记的身份证明（安全审查 #3）：设备用身份私钥签「STL1/relay、自己的 ID、对端、时间」，
// 中转核对 ID 就是公钥的哈希、签名有效、时间在两分钟内。这样知道 ID 的人（配对码里就有电脑公钥）也冒充不了。
// 放进 WebSocket 升级请求的查询参数里，不需要多一个来回；hex 编码免转义，安卓端同样写法。
const RELAY_WINDOW = 120000;
const relayPayload = (id, peer, ts) => Buffer.from('STL1/relay\n' + id + '\n' + (peer || '') + '\n' + ts);
function relayAuth(own, peer, ts = Date.now()) {
  const key = crypto.createPrivateKey({ key: un64(own.priv), format: 'der', type: 'pkcs8' });
  return { pub: un64(own.pub).toString('hex'), ts: String(ts), sig: crypto.sign('sha256', relayPayload(own.id, peer, ts), key).toString('hex') };
}
function checkRelayAuth({ id, peer, pub, ts, sig }, now = Date.now()) {
  if (!/^[0-9a-f]{100,400}$/.test(pub || '') || !/^[0-9a-f]{16,300}$/.test(sig || '') || !/^\d{10,16}$/.test(ts || '') ||
      Math.abs(now - Number(ts)) > RELAY_WINDOW) return false;
  try {
    const der = Buffer.from(pub, 'hex'), key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1' || hash(der).toString('hex').slice(0, 32) !== id) return false;
    return crypto.verify('sha256', relayPayload(id, peer, ts), key, Buffer.from(sig, 'hex'));
  } catch { return false; }
}

function sharedSecret(own, pub) {
  const publicKey = crypto.createPublicKey({ key: un64(pub), format: 'der', type: 'spki' });
  if (publicKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw Error('设备公钥曲线错误');
  const privateKey = own instanceof crypto.KeyObject ? own : crypto.createPrivateKey({ key: un64(own.priv), format: 'der', type: 'pkcs8' });
  return crypto.diffieHellman({ privateKey, publicKey });
}

const pairKey = (own, pub, token, pc, phone) => derive(sharedSecret(own, pub), un64(token), 'root/' + pc + '/' + phone);

function sas(key, pcPub, phonePub, token) {
  const h = crypto.createHmac('sha256', key).update([pcPub, phonePub, token].join(':')).digest();
  return String(h.readUInt32BE() % 1000000).padStart(6, '0');
}

function sealText(key, text, aad, iv = crypto.randomBytes(12)) {
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = cipher.update(text, 'utf8');
  return b64(Buffer.concat([iv, data, cipher.final(), cipher.getAuthTag()]));
}

function openText(key, box, aad) {
  const bytes = un64(box);
  if (bytes.length < 30) throw Error('加密消息过短');
  const cipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(aad));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString('utf8');
}

const seal = (key, message, iv) => sealText(key, JSON.stringify(message), 'STL1', iv);
const open = (key, box) => JSON.parse(openText(key, box, 'STL1'));

const shortAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newShortCode() {
  // 字母表恰好 32 个符号，每个独立随机字节的低五位都均匀，不会有取模偏差。
  const s = Array.from(crypto.randomBytes(8), n => shortAlphabet[n & 31]).join('');
  return 'STL-' + s.slice(0, 4) + '-' + s.slice(4);
}
const shortFormat = /^STL-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
async function shortSecret(code, salt) {
  if (!shortFormat.test(code) || !/^[0-9a-f]{32}$/.test(salt)) throw Error('短码或发现消息格式错误');
  return new Promise((resolve, reject) => crypto.pbkdf2(code, 'STL-D1/' + salt, 120000, 32, 'sha256',
    (e, key) => e ? reject(e) : resolve(key)));
}
// 每份邀请和每次查找都用临时 ECDH。即使日后猜中短码，旁听者也没有收取邀请的密钥。
const shortKey = (own, pub, secret) => derive(sharedSecret(own, pub), secret, 'short/v1');
const sealShort = (key, purpose, text) => sealText(key, text, 'STL-D1/' + purpose);
const openShort = (key, purpose, box) => openText(key, box, 'STL-D1/' + purpose);

const messageIdOK = id => typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id);
class Session {
  constructor(root, clientNonce, serverNonce, desktop) {
    const salt = clientNonce + ':' + serverNonce;
    this.tx = derive(root, salt, desktop ? 'down' : 'up');
    this.rx = derive(root, salt, desktop ? 'up' : 'down');
    this.sent = this.received = 0;
  }
  send(type, body, id = crypto.randomUUID()) {
    if (!messageIdOK(id)) throw Error('消息编号格式错误');
    // 双向密钥分开；每次重连双方都换随机挑战，序号从一开始也不会重用 GCM nonce。
    const seq = ++this.sent;
    if (!Number.isSafeInteger(seq)) throw Error('请重新连接');
    const iv = Buffer.alloc(12);
    iv.writeBigUInt64BE(BigInt(seq), 4);
    return seal(this.tx, { v: 1, id, seq, type, at: Date.now(), body }, iv);
  }
  receive(box) {
    const m = open(this.rx, box);
    if (m.v !== 1 || !Number.isSafeInteger(m.seq) || m.seq !== this.received + 1 ||
        !messageIdOK(m.id) || typeof m.type !== 'string' || !Number.isFinite(m.at) ||
        !m.body || typeof m.body !== 'object' || Array.isArray(m.body)) throw Error('消息序号或格式错误');
    this.received = m.seq;
    return m;
  }
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(bytes) {
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += alphabet[(value >>> bits) & 31]; }
  }
  return out + (bits ? alphabet[(value << (5 - bits)) & 31] : '');
}

function decodeCode(code) {
  const s = String(code).replace(/\s/g, '').toUpperCase();
  if (!/^STL1-[A-Z2-7]+$/.test(s) || s.length > 8192) throw Error('配对码格式错误');
  let bits = 0, value = 0;
  const bytes = [];
  for (const char of s.slice(5)) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 255); }
  }
  const p = JSON.parse(Buffer.from(bytes).toString('utf8'));
  if (!p.pub || idOf(p.pub).slice(0, 16) !== p.fp || !p.pin || !p.token ||
      !(p.expiresAt > Date.now())) throw Error('配对码无效或已过期');
  if (p.r) {
    const local = p.r.startsWith('!'), hint = local ? p.r.slice(1) : p.r;
    p.relay = (local ? 'ws://' : 'wss://') + hint + (hint.includes('/') ? '' : '/relay/');
    delete p.r;
  }
  if ('address' in p && !p.addresses) p.addresses = p.address ? [p.address] : [];
  return p;
}

function encodeInvite({ name, relay, addresses, ...fields }) {
  // 手机要先找到中转才能收 ready。部署约定的 wss 和 /relay/ 可省，自定义端口、路径必须保留。
  if (relay) {
    const url = new URL(relay);
    fields.r = (url.protocol === 'ws:' ? '!' : '') + url.host + (url.pathname === '/relay/' ? '' : url.pathname);
  }
  if (addresses.length > 1) fields.addresses = addresses;
  return encodeCode(fields);
}
const encodeCode = p => 'STL1-' + base32(Buffer.from(JSON.stringify(p)));
module.exports = { relayAuth, checkRelayAuth, RELAY_WINDOW, identity, idOf, inviteKey, pairKey, revocationProof, sas, seal, open, Session, encodeCode, encodeInvite, decodeCode, b64, un64, random, hash,
  shortFormat, newShortCode, shortSecret, shortKey, sealShort, openShort };
