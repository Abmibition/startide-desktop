const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { isUtf8 } = require('node:buffer');

const MAX_FRAME = 640 * 1024; // 256 KiB 文件块经内外两次 Base64 后仍装得下。
const acceptKey = key => crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
function frame(op, payload, mask) {
  const size = payload.length;
  const extra = size < 126 ? 0 : size < 65536 ? 2 : 8;
  const header = Buffer.alloc(2 + extra + (mask ? 4 : 0));
  header[0] = 128 | op;
  header[1] = (mask ? 128 : 0) | (extra === 0 ? size : extra === 2 ? 126 : 127);
  if (extra === 2) header.writeUInt16BE(size, 2);
  if (extra === 8) header.writeBigUInt64BE(BigInt(size), 2);
  if (!mask) return Buffer.concat([header, payload]);
  const key = crypto.randomBytes(4);
  key.copy(header, 2 + extra);
  const data = Buffer.from(payload);
  for (let i = 0; i < size; i++) data[i] ^= key[i % 4];
  return Buffer.concat([header, data]);
}

class Socket extends EventEmitter {
  constructor(stream, client, head, limit = MAX_FRAME) {
    super();
    this.stream = stream;
    this.client = client;
    this.limit = limit;
    this.buf = Buffer.alloc(0);
    this.parts = [];
    this.bytes = 0;
    this.alive = true;
    stream.pause();
    if (head?.length) stream.unshift(head);
    stream.on('data', data => this.read(data));
    stream.on('error', () => this.close());
    stream.on('end', () => this.close());
    stream.on('close', () => this.close());
    this.beat = setInterval(() => {
      if (!this.alive) return this.close();
      this.alive = false;
      this.write(9, Buffer.alloc(0));
    }, 30000);
    this.beat.unref?.();
    // HTTP Upgrade 和第一帧可能落在同一次读取里，先让调用方注册消息处理函数。
    setImmediate(() => { if (!this.closed) stream.resume(); });
  }
  write(op, data) {
    if (this.closed) return false;
    if (data.length > this.limit || this.stream.writableLength > 4 * this.limit) {
      this.close();
      return false;
    }
    this.stream.write(frame(op, data, this.client));
    return true;
  }
  send(value) { return this.write(1, Buffer.from(JSON.stringify(value))); }
  flush() {
    if (this.closed) return Promise.resolve();
    return new Promise(resolve => {
      const done = () => { this.off('close', done); resolve(); };
      this.once('close', done);
      this.stream.write(Buffer.alloc(0), done);
    });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.beat);
    this.stream.destroy();
    this.emit('close');
  }
  read(data) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, data]) : data;
    while (!this.closed && this.buf.length >= 2) {
      const b = this.buf, op = b[0] & 15, final = !!(b[0] & 128), mask = !!(b[1] & 128);
      if (b[0] & 112 || mask === this.client || ![0, 1, 8, 9, 10].includes(op)) return this.close();
      let pos = 2, n = b[1] & 127;
      if (op >= 8 && (!final || n > 125)) return this.close();
      if (n === 126) {
        if (b.length < 4) return;
        n = b.readUInt16BE(2); pos = 4;
        if (n < 126) return this.close();
      } else if (n === 127) {
        if (b.length < 10) return;
        const wide = b.readBigUInt64BE(2);
        if (wide > BigInt(this.limit) || wide < 65536n) return this.close();
        n = Number(wide); pos = 10;
      }
      if (n > this.limit || (op < 8 && this.bytes + n > this.limit)) return this.close();
      const start = pos + (mask ? 4 : 0);
      if (b.length < start + n) return;
      const payload = b.subarray(start, start + n);
      if (mask) for (let i = 0; i < n; i++) payload[i] ^= b[pos + i % 4];
      this.buf = b.subarray(start + n);
      this.alive = true;
      if (op === 8) { this.write(8, payload); return this.close(); }
      if (op === 9) { this.write(10, payload); continue; }
      if (op === 10) continue;
      if ((op === 0) !== !!this.fragmented) return this.close();
      this.fragmented = !final;
      if (n) this.parts.push(payload);
      this.bytes += n;
      if (final) {
        const all = this.parts.length === 1 ? payload : Buffer.concat(this.parts);
        this.parts = []; this.bytes = 0;
        if (!isUtf8(all)) return this.close();
        let value;
        try { value = JSON.parse(all.toString()); } catch { return this.close(); }
        this.emit('message', value);
      }
    }
  }
}

function upgrade(req, stream, head, limit) {
  const key = req.headers['sec-websocket-key'];
  if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket' ||
      req.headers['sec-websocket-version'] !== '13' || !/^[a-zA-Z0-9+/]{22}==$/.test(key || '')) {
    stream.destroy();
    return null;
  }
  stream.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ' + acceptKey(key) + '\r\n\r\n');
  return new Socket(stream, false, head, limit);
}

function connect(url, { pin, timeout = 0, network, signal } = {}) {
  return new Promise((resolve, reject) => {
    const dest = new URL(url), secure = dest.protocol === 'wss:';
    if (!secure && (pin || dest.protocol !== 'ws:')) throw Error('WebSocket 地址无效');
    const transport = secure ? https : http;
    const agent = new transport.Agent({ keepAlive: false });
    if (network?.dial) agent.createConnection = options => {
      const socket = network.dial(dest);
      return secure ? tls.connect({ ...options, socket }) : socket;
    };
    const key = crypto.randomBytes(16).toString('base64');
    const req = transport.request({ hostname: dest.hostname.replace(/^\[|\]$/g, ''), port: dest.port || (secure ? 443 : 80),
      path: dest.pathname + dest.search, agent, signal, rejectUnauthorized: !pin, minVersion: 'TLSv1.2',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' } });
    const timer = timeout ? setTimeout(() => req.destroy(Error('连接超时')), timeout) : null;
    const matchesPin = stream => {
      if (!pin) return true;
      const der = stream?.getPeerCertificate?.()?.raw;
      return !!der && crypto.createHash('sha256').update(der).digest('base64') === pin;
    };
    req.once('error', error => { clearTimeout(timer); reject(error); });
    req.on('response', res => {
      clearTimeout(timer);
      const error = Error('WebSocket 连接被拒绝');
      if (matchesPin(res.socket)) {
        error.statusCode = res.statusCode;
        error.revocation = res.headers['startide-revocation'];
      }
      res.destroy(); reject(error);
    });
    req.on('upgrade', (res, stream, head) => {
      clearTimeout(timer);
      // LAN 证书是自签的，只有核对整张证书的 SHA-256 后才交出可发业务消息的连接。
      if (res.statusCode !== 101 || res.headers['sec-websocket-accept'] !== acceptKey(key) ||
          !matchesPin(stream)) {
        stream.destroy(); reject(Error('握手或证书指纹不匹配')); return;
      }
      resolve(new Socket(stream, true, head));
    });
    req.end();
  });
}

async function listen(server, port, host, network, ipv6Only = false) {
  if (network?.listen) return network.listen(server, port, host, ipv6Only);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port, host, ipv6Only }, () => { server.off('error', reject); resolve(server.address().port); });
  });
}

const deviceId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
function relayUrl(input) {
  if (input === '') return '';
  const u = new URL(input);
  if (u.username || u.password || u.hash || u.search || (u.protocol !== 'wss:' &&
      !(u.protocol === 'ws:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))) throw Error('中转地址需要 wss://；本机测试可用 ws://');
  return u.toString();
}
function endpoint(url, id, peer, auth) {
  const u = new URL(url);
  u.searchParams.set('id', id);
  if (peer) u.searchParams.set('peer', peer);
  // 连中转时带上身份证明（crypto.relayAuth）；局域网直连靠证书钉住，不需要
  if (auth) for (const key of ['pub', 'ts', 'sig']) u.searchParams.set(key, auth[key]);
  return u.toString();
}

module.exports = { MAX_FRAME, upgrade, connect, listen, endpoint, deviceId, relayUrl };
