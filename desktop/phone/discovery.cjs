const crypto = require('node:crypto');
const dgram = require('node:dgram');
const net = require('node:net');
const { newShortCode, shortSecret, shortKey, sealShort, openShort } = require('./crypto.cjs');

const PORT = 47822, GROUP = '239.255.83.84';
const PART_SIZE = 960, MAX_CODE = 8192;
// 匿名查询补足到应答的大小，伪造源地址也不能借发现广播放大流量。
const FIND = 'STL-D1 FIND'.padEnd(256);
const CLAIM = /^STL-D1 CLAIM ([0-9a-f]{32}) ([A-Za-z0-9+/]{122}==) ([A-Za-z0-9+/]{80})$/;

async function makeDiscovery(code) {
  const shortCode = newShortCode(), salt = crypto.randomBytes(16).toString('hex');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const secret = await shortSecret(shortCode, salt);
  const offer = 'STL-D1 OFFER ' + salt + ' ' + sealShort(secret, 'offer', publicKey.export({ format: 'der', type: 'spki' }).toString('base64'));
  const attempts = [];
  let claimed;
  return {
    shortCode,
    get owner() { return claimed?.id; },
    answer(request, address) {
      // 同一个 UDP 请求可能因回包丢失重发。只重发原密文，不再给另一部手机兑换。
      if (typeof request !== 'string' || request.length > 256) return null;
      const acceptsParts = request.endsWith(' M');
      if (acceptsParts) request = request.slice(0, -2);
      if (claimed) {
        if (request !== claimed.request || address !== claimed.address) return null;
        if (acceptsParts) { claimed.acceptsParts = true; return claimed.parts || claimed.reply; }
        return claimed.acceptsParts ? null : claimed.reply;
      }
      if (!acceptsParts && request === FIND) return offer;
      const match = CLAIM.exec(request);
      if (!match || match[1] !== salt) return null;
      // 在解析对端公钥前分配验证时间。窗口内至多保留十条记录，换来源也不会撑大表。
      const now = performance.now();
      while (attempts.length && now - attempts[0].at >= 1000) attempts.shift();
      if (attempts.length >= 10 || attempts.filter(a => a.address === address).length >= 5) return null;
      attempts.push({ address, at: now });
      try {
        const key = shortKey(privateKey, match[2], secret), id = openShort(key, 'claim', match[3]);
        if (!/^[0-9a-f]{32}$/.test(id)) return null;
        const full = typeof code === 'function' ? code() : code;
        if (full.length > MAX_CODE) return null;
        const reply = 'STL-D1 INVITE ' + salt + ' ' + sealShort(key, 'invite', full);
        let parts;
        if (reply.length > 1472) {
          // 旧手机仍能解读原应答。支持分片的手机在 GCM 认证后才接收片号和总数，丢包可重取。
          parts = [];
          const count = Math.ceil(full.length / PART_SIZE);
          for (let offset = 0; offset < full.length; offset += PART_SIZE) {
            const piece = parts.length + '/' + count + ' ' + full.slice(offset, offset + PART_SIZE);
            parts.push('STL-D1 PART ' + salt + ' ' + sealShort(key, 'invite-part', piece));
          }
        }
        claimed = { id, request, address, reply, parts, acceptsParts };
        return acceptsParts && parts ? parts : reply;
      } catch { return null; }
    },
  };
}

async function listenDiscovery(interfaces, options, answer, onError) {
  const socket = options.network?.datagram?.() || dgram.createSocket('udp4');
  let subnet, joined = new Set();
  socket.updateInterfaces = entries => {
    subnet = new net.BlockList();
    const current = new Set();
    for (const { address, family, cidr } of entries) {
      if (family !== 4) continue;
      current.add(address);
      const prefix = Number(cidr?.split('/')[1] ?? 32);
      subnet.addSubnet(address, prefix);
      if (!joined.has(address)) {
        // 有些网卡禁用组播，广播和单播仍可独立工作。
        try { socket.addMembership(GROUP, address); } catch {}
      }
    }
    for (const old of joined) if (!current.has(old)) { try { socket.dropMembership(GROUP, old); } catch {} }
    joined = current;
  };
  try {
    await new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(options.discoveryPort ?? PORT, '0.0.0.0', resolve);
    });
    socket.removeAllListeners('error');
    socket.on('error', onError);
    socket.updateInterfaces(interfaces);
    socket.on('message', (packet, remote) => {
      if (packet.length > 256 || !remote.port || !subnet.check(remote.address)) return;
      const reply = answer(packet.toString('latin1'), remote.address);
      if (reply) for (const part of Array.isArray(reply) ? reply : [reply]) socket.send(part, remote.port, remote.address, () => {});
    });
    socket.unref();
    return socket;
  } catch (e) { socket.close(); throw e; }
}

module.exports = { PORT, GROUP, FIND, PART_SIZE, MAX_CODE, makeDiscovery, listenDiscovery };
