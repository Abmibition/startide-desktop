// Node 的 X509Certificate 能读证书；这里仅编码本机固定格式的自签证书，签名仍由 crypto 完成。
const crypto = require('node:crypto');
const { hash, b64 } = require('./crypto.cjs');

function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  const size = [];
  for (let n = body.length; n > 0; n = Math.floor(n / 256)) size.unshift(n % 256);
  const length = body.length < 128 ? [body.length] : [128 + size.length, ...size];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}

function certificate() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const int = bytes => der(2, Buffer.from(bytes));
  const oid = hex => der(6, Buffer.from(hex, 'hex'));
  const seq = (...parts) => der(48, ...parts);
  const time = date => {
    const stamp = date.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z';
    return date.getUTCFullYear() < 2050 ? der(23, Buffer.from(stamp.slice(2))) : der(24, Buffer.from(stamp));
  };
  const algorithm = seq(oid('2a8648ce3d040302'));
  const name = seq(der(49, seq(oid('550403'), der(12, Buffer.from('StarTide LAN')))));
  const from = new Date(Date.now() - 86400000);
  const until = new Date(from);
  until.setUTCFullYear(until.getUTCFullYear() + 20);
  const serial = crypto.randomBytes(16);
  serial[0] = (serial[0] & 0x7f) || 1;
  const tbs = seq(der(160, int([2])), int(serial), algorithm, name, seq(time(from), time(until)), name,
    publicKey.export({ format: 'der', type: 'spki' }));
  const raw = seq(tbs, algorithm, der(3, Buffer.from([0]), crypto.sign('sha256', tbs, privateKey)));
  return { key: privateKey.export({ format: 'pem', type: 'pkcs8' }), cert: new crypto.X509Certificate(raw).toString(), pin: b64(hash(raw)) };
}
module.exports = { certificate };
