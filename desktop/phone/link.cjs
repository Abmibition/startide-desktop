const https = require('node:https');
const os = require('node:os');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { watch } = require('node:fs');
const path = require('node:path');
const { identity, idOf, encodeInvite, inviteKey, pairKey, revocationProof, sas, seal, open, Session, b64, un64, random, relayAuth } = require('./crypto.cjs');
const { certificate } = require('./certificate.cjs');
const { makeDiscovery, listenDiscovery } = require('./discovery.cjs');
const { connect, listen, upgrade, endpoint, deviceId, relayUrl } = require('./websocket.cjs');
const { Files, photoPart, attachmentText } = require('./files.cjs');
const { Documents } = require('../doc/store.cjs');
const { checkTaskSizes, taskAttachment, parseFailure } = require('./task-attachments.cjs');
const { Tasks, redact, clean, notesForSave } = require('./tasks.cjs');
const { Requests } = require('./requests.cjs');

const { lanInterfaces, authority } = require('./interfaces.cjs');
const { firewall } = require('./firewall.cjs');
const { chatModels, pickModel } = require('./models.cjs');
const { taskOptions } = require('./new-task.cjs');
const { projectObservation, startPhoneTask } = require('./hardware.cjs');
const config = require('./config.json');
const PAIR_TTL = 120000;
const nonceOK = v => typeof v === 'string' && /^[a-zA-Z0-9+/]{32}$/.test(v);
function decrypt(key, box) { try { return key && open(key, box); } catch { return null; } }

class PhoneLink {
  constructor(deps, options = {}) {
    this.deps = deps; this.options = options;
    this.active = new Map(); this.routes = new Map(); this.sockets = new Set(); this.tcp = new Set();
    this.closedPairings = new Map();
    this.revoking = new Set();
    this.permissionClosures = 0;
    this.defaultRelay = relayUrl(options.defaultRelay ?? config.defaultRelay);
    this.tasks = new Tasks((...args) => this.broadcast(...args), deps);
    this.requests = new Requests(this);
    this.files = new Files(deps.data);
    this.documents = new Documents(deps);
    this.tail = Promise.resolve();
    this.ready = this.queue(async () => {
      this.state = await deps.vault.read('phone', { enabled: false, url: '', devices: {} });
      if (this.state.enabled) await this.start();
    });
    this.ready.catch(e => this.report(e));
  }
  queue(work) {
    const next = this.tail.then(work);
    this.tail = next.catch(() => {});
    return next;
  }
  save(state = this.state) { return this.deps.vault.write('phone', state); }
  emit(data) { this.deps.emit?.('phone', data); }
  report(e) { this.emit({ kind: 'error', message: redact(e?.message || e).slice(0, 240) }); }
  online() { return [...this.active.keys()].some(id => !this.revoking.has(id)); }
  pairedIds() { return this.state?.enabled ? Object.keys(this.state.devices).filter(id => !this.revoking.has(id)) : []; }
  get relayAddress() { return this.state.url || this.defaultRelay; }
  get allowFullPermission() { return this.state.allowFullPermission === true && !this.permissionClosures; }
  linkConfig() { return { relay: this.relayAddress, allowFullPermission: this.allowFullPermission }; }
  device(d) {
    const via = !this.revoking.has(d.id) && this.active.get(d.id)?.via || null;
    return { id: d.id, name: d.name, pairedAt: d.pairedAt, online: !!via, via };
  }
  changed(id) {
    this.requests.connectionChanged();
    const d = this.state.devices[id];
    if (d) this.emit({ kind: 'device', device: this.device(d) });
  }
  status() {
    return { enabled: this.state.enabled, allowFullPermission: this.allowFullPermission,
      waitingForReconnect: [...this.requests.pending.values()].some(r => r.state === 'reconnecting'),
      ...(this.lan && { lan: this.lan }), ...(this.firewall && { firewall: this.firewall }),
      relay: this.relayAddress ? { url: this.relayAddress, connected: !!this.relay && !this.relay.closed } : null,
      devices: Object.values(this.state.devices).map(d => this.device(d)) };
  }
  makeServer() {
    const server = https.createServer({ ...this.state.tls, minVersion: 'TLSv1.2' }, (_req, res) => { res.writeHead(404); res.end(); });
    server.on('connection', socket => {
      this.tcp.add(socket); socket.once('close', () => this.tcp.delete(socket));
    });
    server.on('upgrade', (req, stream, head) => {
      let u;
      try { u = new URL(req.url, 'https://localhost'); } catch { stream.destroy(); return; }
      const id = u.searchParams.get('id');
      if (!this.state.enabled || u.pathname !== '/link' || !deviceId(id)) { stream.destroy(); return; }
      if (!this.expects(id)) {
        const proof = this.state.revocations?.[id]?.proof;
        stream.end('HTTP/1.1 410 Gone\r\n' + (proof ? 'StarTide-Revocation: ' + proof + '\r\n' : '') +
          'Connection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      const socket = upgrade(req, stream, head);
      if (!socket) return;
      const route = { id, via: 'lan', socket };
      this.sockets.add(socket);
      socket.on('message', m => this.input(route, m));
      socket.on('close', () => { this.sockets.delete(socket); this.lost(route); });
    });
    return server;
  }
  endpoints() {
    const addresses = (this.lan?.addresses || []).map(ip => authority(ip, this.lan.port));
    return { address: addresses[0] || '', addresses };
  }
  expects(id) { return this.state.devices[id] || this.state.revocations?.[id]?.receipt || this.invite || this.closedPairings.has(id); }
  refreshNetwork() {
    if (!this.server) return;
    const host = this.options.host;
    let all = {};
    if (!host || !host.startsWith('127.')) {
      try { all = (this.options.networkInterfaces || os.networkInterfaces)(); }
      catch { if (this.interfaces) return; }
    }
    const entries = host ? [{ name: host, address: host, family: host.includes(':') ? 6 : 4,
      cidr: host.startsWith('127.') ? host + '/8' : Object.values(all).flat().find(i => i?.address === host)?.cidr }] :
      lanInterfaces(all).filter(i => i.family === 4 || this.server6);
    if (JSON.stringify(entries) === JSON.stringify(this.interfaces)) return;
    this.interfaces = entries;
    const addresses = entries.map(i => i.address);
    this.lan = { address: addresses[0] || '', addresses, bindings: host ? [host] : this.server6 ? ['0.0.0.0', '::'] : ['0.0.0.0'], port: this.state.port };
    const endpoints = this.endpoints();
    this.broadcast('config', { ...endpoints, ...this.linkConfig() });
    if (this.invite) {
      const p = this.invite;
      Object.assign(p.payload, endpoints);
      p.result.code = encodeInvite(p.payload);
      p.socket?.updateInterfaces(entries);
      this.updateShortCode(p);
      this.emit({ kind: 'inviteUpdated', invite: p.result });
    }
    this.checkFirewall();
    this.emit({ kind: 'status', ...this.status() });
  }
  checkFirewall(allow = false) {
    const check = this.options.firewall || (process.platform === 'win32' && firewall);
    if (!check || !this.state.enabled || !this.lan) return;
    const interfaces = this.interfaces;
    if (!interfaces?.length) { this.firewall = null; return; }
    this.firewall = { state: 'checking' };
    // 用户确认可以优先于旧查询。确认期间的网卡变动合并到完成后的复查，避免重复提权或发布旧网卡状态。
    if (this.firewallJob && (!allow || this.firewallJob.allow)) return allow ? this.firewallJob.done : undefined;
    const job = this.firewallJob = { allow };
    const input = { port: this.lan.port, interfaces: [...new Set(interfaces.map(i => i.name))] };
    job.done = Promise.resolve().then(async () => {
      let result;
      try { result = await check(input, allow); }
      catch (e) {
        result = { state: 'unknown', detail: e.message };
        if (allow) throw e;
      } finally {
        if (this.firewallJob === job) {
          this.firewallJob = null;
          if (interfaces !== this.interfaces) await this.checkFirewall();
          else {
            this.firewall = result; this.firewallChecked = Date.now();
            this.emit({ kind: 'status', ...this.status() });
          }
        }
      }
    });
    return job.done;
  }
  async start() {
    if (!this.state.identity) {
      this.state.identity = identity();
      this.state.tls = certificate();
      await this.save();
    }
    try { await this.listenLan(); }
    catch (e) {
      if (!this.relayAddress) throw e;
      this.report(Error('局域网监听失败，已启用中转：' + e.message));
      this.retryLan();
    }
    this.relayStart();
    this.watchWorkspaces();
  }
  watchWorkspaces() {
    const directory = this.deps.vault.directory;
    if (!directory || !this.deps.workspaces || this.workspaceWatcher || this.workspacePoll) return;
    const changed = () => {
      if (this.online()) this.queue(async () => {
        if (!this.online()) return;
        const rows = await this.workspaceList();
        for (const r of this.active.values()) this.sendWorkspaceTasks(r, rows);
      }).catch(e => this.report(e));
    };
    const fallback = error => {
      this.workspaceWatcher?.close(); this.workspaceWatcher = null;
      if (!this.state.enabled || this.workspacePoll) return;
      this.report(error);
      this.workspacePoll = setInterval(changed, 5000);
      this.workspacePoll.unref?.();
    };
    try {
      // 保险库原子替换工作区文件，监听目录可跨过重命名，也覆盖选择、拖入等所有修改入口。
      this.workspaceWatcher = watch(directory, { persistent: false }, (_event, file) => {
        if (!file || file === 'workspaces.vault') changed();
      });
      this.workspaceWatcher.once('error', fallback);
    } catch (e) { fallback(e); }
  }
  async listenLan() {
    const server = this.makeServer(), host = this.options.host || '0.0.0.0';
    let server6;
    try {
      let port;
      try { port = await listen(server, this.state.port || 0, host, this.options.network); }
      catch (e) {
        if (!this.state.port || e.code !== 'EADDRINUSE') throw e;
        port = await listen(server, 0, host, this.options.network);
      }
      if (!this.options.host) {
        const v6 = this.makeServer();
        try { await listen(v6, port, '::', this.options.network, true); server6 = v6; }
        catch { v6.close(); }
      }
      await this.save({ ...this.state, port });
      this.server = server; this.server6 = server6; this.state.port = port;
    } catch (e) {
      server.close(); server6?.close(); throw e;
    }
    this.lanDelay = 0;
    this.refreshNetwork();
    this.networkTimer = setInterval(() => {
      this.refreshNetwork();
      if (this.firewall && this.firewall.state !== 'checking' && Date.now() - this.firewallChecked > 60000) this.checkFirewall();
    }, 3000);
    this.networkTimer.unref?.();
  }
  retryLan() {
    if (this.lanRetry || !this.state.enabled || this.server) return;
    this.lanDelay = Math.min(15000, (this.lanDelay || 300) * 2);
    // 开机时网卡可能还没准备好。仍在使用中转时恢复监听，新地址随后由已认证的连接推送。
    this.lanRetry = setTimeout(() => this.queue(async () => {
      this.lanRetry = null;
      if (!this.state.enabled || this.server) return;
      try { await this.listenLan(); } catch { this.retryLan(); }
    }).catch(e => this.report(e)), this.lanDelay);
    this.lanRetry.unref?.();
  }
  relayStart() {
    if (!this.state.enabled || !this.relayAddress || this.relayAttempt) return;
    const attempt = new AbortController();
    this.relayAttempt = attempt;
    const retry = () => {
      if (this.relayAttempt !== attempt) return;
      this.relayAttempt = null;
      this.relayDelay = Math.min(15000, (this.relayDelay || 200) * 2);
      this.retry = setTimeout(() => this.relayStart(), this.relayDelay);
      this.retry.unref?.();
    };
    connect(endpoint(this.relayAddress, this.state.identity.id, '', relayAuth(this.state.identity, '')), { network: this.options.network, signal: attempt.signal, timeout: 10000 })
      .then(socket => {
        if (this.relayAttempt !== attempt) { socket.close(); return; }
        this.relay = socket; this.relayDelay = 0;
        socket.on('message', msg => {
          if (deviceId(msg?.offline)) {
            const route = this.routes.get(msg.offline);
            if (route) { this.routes.delete(route.id); this.lost(route); }
            return;
          }
          const id = msg?.from;
          if (!deviceId(id) || (!this.expects(id) && !this.state.revocations?.[id]?.proof)) return;
          const route = this.routes.get(id) || { id, via: 'relay', socket };
          this.input(route, msg);
        });
        socket.on('close', () => {
          if (this.relay === socket) { this.relay = null; this.emit({ kind: 'status', ...this.status() }); }
          for (const r of this.routes.values()) if (r.socket === socket) { this.lost(r); this.routes.delete(r.id); }
          retry();
        });
        this.emit({ kind: 'status', ...this.status() });
      }).catch(retry);
  }
  relayStop() {
    const a = this.relayAttempt;
    this.relayAttempt = null; a?.abort();
    clearTimeout(this.retry);
    this.relay?.close(); this.relay = null;
  }
  lost(r) {
    r.dead = true;
    const active = this.active.get(r.id);
    if (active?.fallback === r) { delete active.fallback; return; }
    if (active !== r) return;
    const relay = r.fallback;
    if (relay && !relay.dead && !relay.socket.closed && this.state.enabled && relay.grant === this.state.devices[r.id] && !this.revoking.has(r.id)) {
      // 手机收到局域网 ready 才会关中转。最后一份回执丢失时，仍可沿原会话交付队首操作及待办。
      this.active.set(r.id, relay);
      this.queue(async () => {
        if (this.active.get(r.id) !== relay) return;
        this.send(relay, 'ready', { ...this.readyBody(true, relay.grant), routeRestored: true });
        await this.snapshot(relay);
      }).catch(e => this.report(e));
    } else {
      this.active.delete(r.id);
      this.queue(() => this.interruptUpload(r.grant, !r.taskBatches)).catch(e => this.report(e));
    }
    this.changed(r.id);
  }
  async stop() {
    this.workspaceWatcher?.close(); this.workspaceWatcher = null;
    clearInterval(this.workspacePoll); this.workspacePoll = null;
    clearInterval(this.networkTimer);
    clearTimeout(this.lanRetry); this.lanRetry = null; this.lanDelay = 0;
    this.firewallJob = null;
    const pendingSocket = this.invite?.candidate?.route.socket;
    this.clearInvite('cancelled'); await this.requests.close();
    for (const p of this.closedPairings.values()) clearTimeout(p.timer);
    this.closedPairings.clear();
    // 正常关闭要让手机区分「电脑已停用」和临时断网；两条路径都等加密通知写完再断开。
    const sockets = new Set(pendingSocket ? [pendingSocket] : []);
    for (const r of this.active.values()) if (this.send(r, 'config', { enabled: false, ...this.linkConfig() })) sockets.add(r.socket);
    await Promise.all([...sockets].map(socket => socket.flush()));
    this.relayStop();
    for (const peer of Object.values(this.state.devices)) await this.interruptUpload(peer);
    for (const sock of this.sockets) sock.close();
    for (const socket of this.tcp) socket.destroy();
    await Promise.all([this.server, this.server6].filter(Boolean).map(server => new Promise(resolve => server.close(resolve))));
    this.server = this.server6 = null; this.interfaces = this.lan = this.firewall = null;
  }
  clearInvite(state) {
    const p = this.invite;
    if (!p) return;
    this.invite = null;
    clearTimeout(p.timer);
    p.socket?.close();
    const c = p.candidate;
    const owner = p.discovery?.owner || c?.id;
    if (owner && state !== 'paired' && this.state.enabled && p.expiresAt > Date.now()) {
      // 手机可能还没握手，也可能没收到数字就断线。保留拒绝原邀请所需的信息，到原期限即销毁。
      clearTimeout(this.closedPairings.get(owner)?.timer);
      const timer = setTimeout(() => this.closedPairings.delete(owner), p.expiresAt - Date.now());
      timer.unref?.();
      this.closedPairings.set(owner, { pairingId: p.pairingId, expiresAt: p.expiresAt, token: p.token, key: p.key, pairKey: c?.key, state, timer });
    }
    if (c && state !== 'paired') this.wire(c.route, seal(c.key, { op: 'rejected', reason: state, nonce: c.nonce, answer: c.answer }));
    this.emit({ kind: 'pairing', pairingId: p.pairingId, state });
  }
  updateShortCode(invite) {
    if (!invite.discovery) return;
    if (this.interfaces?.some(i => i.family === 4)) {
      invite.result.shortCode = invite.discovery.shortCode;
      delete invite.result.discoveryError;
    } else {
      delete invite.result.shortCode;
      invite.result.discoveryError = '短码发现需要 IPv4 网络。现在可以扫码或复制完整配对码。';
    }
  }
  async pairing() {
    if (!this.state.enabled) throw Error('请先开启手机互通');
    this.clearInvite('replaced');
    const own = this.state.identity, pairingId = crypto.randomUUID(), token = random(), expiresAt = Date.now() + PAIR_TTL;
    this.refreshNetwork();
    const endpoints = this.endpoints();
    if (!endpoints.address && !this.relayAddress) throw Error('尚未找到可连接的网卡。请连接 Wi-Fi、手机热点或 USB 共享网络后重试。');
    const p = { pairingId, token, expiresAt, ...endpoints, pub: own.pub, fp: own.id.slice(0, 16), pin: this.state.tls.pin,
      name: os.hostname(), relay: this.relayAddress };
    const result = { pairingId, code: encodeInvite(p), expiresAt };
    const invite = { ...p, payload: p, result, key: inviteKey(token, own.id) };
    this.invite = invite;
    try {
      if (!this.lan) throw Error('需要 IPv4 局域网');
      const discovery = await makeDiscovery(() => result.code);
      const interfaces = this.interfaces;
      invite.socket = await listenDiscovery(interfaces, this.options, (request, address) =>
        this.invite === invite && !invite.candidate && Date.now() < expiresAt ? discovery.answer(request, address) : null,
      e => this.report(e));
      // 绑定端口也可能跨过一次换网，邀请和发现套接字必须使用绑定完成时的同一份网卡列表。
      if (this.interfaces !== interfaces) invite.socket.updateInterfaces(this.interfaces);
      invite.discovery = discovery;
      this.updateShortCode(invite);
    } catch {
      result.discoveryError = '短码发现未能开启。请扫码，或展开下方的完整配对码并复制。';
    }
    // 最后一方在限时内确认后，要等落盘成功或回滚，才能决定是否仍有邀请需要过期。
    invite.timer = setTimeout(() => this.queue(() => {
      if (this.invite === invite) this.clearInvite('expired');
    }).catch(e => this.report(e)), Math.max(0, expiresAt - Date.now()));
    invite.timer.unref?.();
    return result;
  }
  wire(r, box) {
    if (r.dead || r.socket.closed) return false;
    return r.socket.send({ to: r.id, box });
  }
  input(route, msg) {
    if (typeof msg?.box !== 'string' || (route.via === 'lan' && msg.to !== this.state.identity.id)) return this.invalid(route);
    this.queue(async () => {
      if (route.dead || route.socket.closed || !this.state.enabled) return;
      await this.receive(route, msg.box);
    }).catch(() => this.invalid(route));
  }
  invalid(r) {
    if (r.via === 'lan') r.socket.close();
  }
  track(r) { if (r.via === 'relay') this.routes.set(r.id, r); }
  async receive(r, box) {
    if (this.revoking.has(r.id)) return;
    const peer = this.state.devices[r.id], root = peer && un64(peer.key);
    const revoked = this.state.revocations?.[r.id];
    if (revoked?.hash && crypto.createHash('sha256').update(box).digest('hex') === revoked.hash) {
      this.wire(r, revoked.receipt); return;
    }
    if (peer && r.next && r.nextGrant === peer) {
      let ready;
      try { ready = r.next.receive(box); } catch { /* 同一路径可能仍在交付旧会话的确认 */ }
      if (ready) {
        if (ready.type === 'lanProbe' && r.via === 'lan' && this.active.get(r.id)?.via === 'relay' && !r.probed) {
          // 证书和挑战已通过，再让手机用新会话验证一次双向收发，期间中转仍是活动连接。
          r.probed = true; this.wire(r, r.next.send('lanProbe', {})); return;
        }
        if (ready.type !== 'ready') throw Error('握手未完成');
        const old = this.active.get(r.id);
        this.active.set(r.id, r); r.taskParts = ready.body?.taskParts === true; r.session = r.next; r.grant = peer; r.next = null;
        r.debugEvents = ready.body?.debug === true;
        r.taskBatches = ready.body?.taskBatches === true;
        if (old && old !== r) {
          if (r.probed && old.via === 'relay') r.fallback = old;
          else { old.session = null; if (old.via === 'lan') old.socket.close(); }
        }
        this.changed(r.id);
        this.send(r, 'ready', this.readyBody(r.probed, peer));
        await this.snapshot(r);
        return;
      }
    }
    const active = this.active.get(r.id);
    // 旧中转上已经发出的操作仍须按原序号签收。手机在新连接用同一编号补发时可直接取得收据。
    if (peer && r.grant === peer && (active === r || active?.fallback === r) && r.session) {
      let m;
      try { m = r.session.receive(box); } catch { /* 重新握手走长期密钥 */ }
      if (m) {
        if (m.type === 'getModels') {
          // 模型探测结果也可能在配对后更新。只读查询无需操作收据，大目录沿用任务快照的分段传输。
          this.sendTaskData(r, 'tasks', { modelRequestId: m.id, ...await this.readCatalog() });
        } else if (m.type === 'getWorkspaces') {
          this.sendWorkspaceTasks(r, await this.workspaceList(), true);
        } else await this.action(r, peer, m);
        return;
      }
    }
    const hello = decrypt(root, box);
    if (hello?.op === 'unpair' && typeof hello.receipt === 'string' && /^[a-zA-Z0-9+/]{64}$/.test(hello.receipt)) {
      // 只保留撤销密文的哈希与随机回执。回执丢失后能重发，旧密钥无需再保留。
      await this.revoke(r.id, r, { hash: crypto.createHash('sha256').update(box).digest('hex'), receipt: hello.receipt });
      this.wire(r, hello.receipt);
      return;
    }
    if (hello?.op === 'hello' && nonceOK(hello.nonce)) {
      this.track(r);
      const answer = random();
      r.probed = false;
      r.next = new Session(root, hello.nonce, answer, true);
      r.nextGrant = peer;
      this.wire(r, seal(root, { op: 'welcome', nonce: hello.nonce, answer }));
      return;
    }
    const ended = this.closedPairings.get(r.id);
    if (ended && Date.now() < ended.expiresAt) {
      const reconnect = decrypt(ended.pairKey, box);
      if (reconnect?.op === 'hello' && nonceOK(reconnect.nonce)) {
        this.wire(r, seal(ended.pairKey, { op: 'rejected', nonce: reconnect.nonce, reason: ended.state }));
        return;
      }
      const first = decrypt(ended.key, box);
      if (first?.op === 'pair' && first.pairingId === ended.pairingId && idOf(first.pub) === r.id && nonceOK(first.nonce)) {
        const key = pairKey(this.state.identity, first.pub, ended.token, this.state.identity.id, r.id);
        this.wire(r, seal(key, { op: 'rejected', nonce: first.nonce, reason: ended.state }));
        return;
      }
    }
    const p = this.invite && Date.now() < this.invite.expiresAt ? this.invite : null;
    const first = p && decrypt(p.key, box);
    if (!peer && revoked?.proof && !first && p?.candidate?.id !== r.id) {
      // 离线手机可能通过中转重连。只交付原配对的撤销凭据，持新邀请的手机仍可重新核对。
      this.wire(r, revoked.proof); return;
    }
    if (!p) throw Error('设备未配对');
    if (first?.op === 'pair' && first.pairingId === p.pairingId && idOf(first.pub) === r.id && nonceOK(first.nonce) &&
        (!p.discovery?.owner || p.discovery.owner === r.id) && (!p.candidate || p.candidate.id === r.id)) {
      this.track(r);
      const key = pairKey(this.state.identity, first.pub, p.token, this.state.identity.id, r.id);
      const digits = sas(key, this.state.identity.pub, first.pub, p.token);
      const c = { id: r.id, pub: first.pub, name: redact(first.name || '手机').slice(0, 64), key, route: r, nonce: first.nonce,
        answer: random(), digits, desktopOk: p.candidate?.desktopOk === true };
      p.candidate = c;
      this.wire(r, seal(key, { op: 'offer', pairingId: p.pairingId, nonce: c.nonce, answer: c.answer }));
      this.emit({ kind: 'pairing', pairingId: p.pairingId, sas: digits });
      return;
    }
    const c = p.candidate, confirm = decrypt(c?.key, box);
    // 手机已按确认、电脑还在等人时也可能换网。只给握有同一配对密钥的手机续上原核对流程。
    if (c?.id === r.id && confirm?.op === 'hello' && nonceOK(confirm.nonce)) {
      this.track(r); c.route = r; c.nonce = confirm.nonce; c.answer = random();
      this.wire(r, seal(c.key, { op: 'offer', pairingId: p.pairingId, nonce: c.nonce, answer: c.answer }));
      return;
    }
    if (c?.route !== r || confirm?.op !== 'confirm' || confirm.nonce !== c.nonce || confirm.answer !== c.answer) throw Error('配对确认无效');
    if (confirm.ok !== true) { this.clearInvite('rejected'); return; }
    c.phoneOk = true;
    await this.finishPair();
  }
  async finishPair() {
    const p = this.invite, c = p?.candidate;
    if (!c || !c.desktopOk || !c.phoneOk || p.expiresAt <= Date.now()) return {};
    const d = { id: c.id, pub: c.pub, key: b64(c.key), name: c.name, pairedAt: Date.now() };
    const old = this.active.get(d.id);
    const next = { ...this.state, devices: { ...this.state.devices, [d.id]: d }, revocations: { ...this.state.revocations } };
    delete next.revocations[d.id];
    // 刷新网卡和 TLS 握手都能在写盘期间读状态，成功落盘后才发布新授权。
    await this.save(next); this.state = next;
    if (old) { old.session = null; this.active.delete(d.id); if (old !== c.route && old.via === 'lan') old.socket.close(); }
    this.clearInvite('paired');
    this.wire(c.route, seal(c.key, { op: 'paired', pairingId: p.pairingId, nonce: c.nonce, answer: c.answer }));
    this.changed(d.id);
    return { device: this.device(d) };
  }
  send(r, type, body) {
    return !this.revoking.has(r.id) && this.active.get(r.id) === r && r.session && this.wire(r, r.session.send(type, body));
  }
  readyBody(handover, peer) {
    return { batchEnd: true, ...(peer?.upload?.interrupted && { interruptedUpload: peer.upload.id }), name: os.hostname(), modelRefresh: true, workspaceRefresh: true, lanProbe: true, ...this.linkConfig(), ...this.endpoints(),
      ...(handover && { pendingIds: [...this.tasks.approvals.keys(), ...this.requests.pending.keys()] }) };
  }
  sendTaskData(r, type, body) {
    const json = JSON.stringify(body);
    // 长回答重连时要还原完整快照。为 JSON 外壳和 GCM/Base64 留余量，按套接字写完的进度发送。
    const large = Buffer.byteLength(json) > 256 * 1024;
    if (!large && !r.taskWrites) return this.send(r, type, body);
    if (large && !r.taskParts) {
      if (body.modelRequestId) return this.send(r, type, { modelRequestId: body.modelRequestId, modelError: '模型列表较大，请更新手机端后重试。' });
      if (type === 'tasks') return this.send(r, type, { tasks: body.tasks, workspaces: body.workspaces });
      if (type === 'debug') return;
      const t = this.tasks.byId.get(body.taskId);
      if (!t) return;
      const snapshot = { ...this.tasks.detail(t), debug: undefined, userText: t.userText.slice(0, 8192), text: t.text.slice(-8192), reasoning: t.reasoning.slice(-8192) };
      return this.send(r, type, { taskId: t.taskId, snapshot });
    }
    const session = r.session;
    const write = async () => {
      if (r.session !== session) return;
      if (!large) { this.send(r, type, body); return; }
      for (let offset = 0; offset < json.length;) {
        const chunk = json.slice(offset, offset + 32768), end = offset + chunk.length;
        if (r.session !== session || !this.send(r, 'taskPart', { type, offset, chunk, last: end === json.length })) return;
        await r.socket.flush();
        offset = end;
      }
    };
    const next = (r.taskWrites || Promise.resolve()).then(write).catch(e => this.report(e));
    r.taskWrites = next;
    next.then(() => { if (r.taskWrites === next) r.taskWrites = null; });
  }
  broadcast(type, body) {
    for (const r of this.active.values()) {
      if (type === 'debug' && !r.debugEvents) continue;
      if (['stream', 'tasks', 'debug'].includes(type)) this.sendTaskData(r, type, body); else this.send(r, type, body);
    }
  }
  async models() {
    const [list, cache] = await Promise.all([this.deps.providers?.list(), this.deps.vault.read('team-tools', {})]);
    return chatModels(list?.providers || [], cache ?? {});
  }
  catalog(models) {
    const current = models.length ? pickModel(models, this.state.chatModel) : null;
    return { models, current, defaultModel: current };
  }
  async readCatalog() {
    try { return this.catalog(await this.models()); }
    catch (e) { return { modelError: redact(e?.message || '电脑暂时无法读取模型列表。') }; }
  }
  hw(method, args) {
    const fn = this.deps.getMcp?.()?.extensions?.handlers()['hw.' + method];
    if (!fn) throw Error('电脑端的硬件调试服务尚未就绪。');
    return fn(args);
  }
  async refreshDebug(task) {
    const before = task.debug, args = { taskId: task.debugId };
    const [timeline, notes] = await Promise.all([this.hw('timeline', args), this.hw('notes', args)]);
    // 读盘期间仍会收到新一轮或人工笔记。单独核对字段，避免旧快照覆盖刚推送的进度。
    const debug = task.debug;
    task.debug = { ...debug, ...(debug.rounds === before.rounds && timeline.rounds?.length && { rounds: timeline.rounds.map(r => clean(r)) }),
      ...(debug.criteria === before.criteria && timeline.criteria?.length && { criteria: timeline.criteria.map(c => clean(c)) }),
      ...(debug.notes === before.notes && typeof notes.text === 'string' && { notes: redact(notes.text) }) };
  }
  async workspaceList() {
    const list = (await this.deps.workspaces?.list())?.workspaces || [];
    return list.map(w => ({ id: w.id, name: redact(w.name) }));
  }
  sendWorkspaceTasks(r, workspaces, force = false, catalog = {}) {
    const signature = JSON.stringify(workspaces);
    if (!force && r.workspaceSignature === signature) return;
    r.workspaceSignature = signature;
    this.sendTaskData(r, 'tasks', { tasks: this.tasks.list(), ...catalog, workspaces });
  }
  async snapshot(r) {
    const workspaces = await this.workspaceList();
    for (const [id, ctl] of this.deps.getAi?.()?.active || []) {
      const t = this.tasks.task(id), w = workspaces.find(w => w.id === ctl.workspaceId);
      if (w) t.workspace = redact(w.name);
    }
    const catalog = await this.readCatalog();
    this.sendWorkspaceTasks(r, workspaces, true, catalog);
    for (const t of this.tasks.byId.values()) {
      if (r.debugEvents && t.debug && this.tasks.debugRequests.get(t.debugId) === t.taskId) await this.refreshDebug(t).catch(e => this.report(e));
      const snapshot = this.tasks.detail(t);
      if (!r.debugEvents) delete snapshot.debug;
      this.sendTaskData(r, 'stream', { taskId: t.taskId, snapshot });
    }
    for (const a of this.tasks.approvals.values()) this.send(r, 'approval', a);
    for (const req of this.requests.pending.values()) await this.requests.deliver(r, req);
  }
  ai(method, args) {
    const ai = this.deps.getAi?.();
    if (typeof ai?.[method] !== 'function') throw Error('电脑端尚未提供 ' + method + ' 接口');
    return ai[method](args);
  }
  requireGrant(r) {
    if (this.revoking.has(r.id) || !this.state.enabled || !r.grant || r.grant !== this.state.devices[r.id])
      throw Error('这台手机的连接授权已失效。');
  }
  async interruptUpload(peer, includeUntagged = true) {
    if (!peer || this.state.devices[peer.id] !== peer) return;
    const upload = peer.upload;
    if (upload && !upload.interrupted) {
      upload.interrupted = true;
      await this.save();
    }
    if (upload) await this.files.settleBatch(peer.id, upload);
    if (includeUntagged) await this.files.discardPartials(peer.id);
  }
  async endUpload(r, peer, m) {
    const { order, endOrder, uploadId, files, firstId, reason } = m.body;
    const last = peer.last;
    this.requireGrant(r);
    if (!Number.isSafeInteger(endOrder) || endOrder < order || !Array.isArray(files) || typeof uploadId !== 'string' || !uploadId) throw Error('附件结束消息无效');
    // 当前块的回执可能在切换时丢失；最终派单已成功的回执始终优先。
    if (last?.order === endOrder && last.id === m.id) return this.send(r, 'ack', last);
    if (order !== (last?.order || 0) + 1 && !(last?.order === order && last.id === firstId)) throw Error('操作序号不连续');
    if (peer.upload && peer.upload.id !== uploadId) throw Error('附件批次不匹配');
    if (peer.upload) await this.files.settleBatch(peer.id, peer.upload);
    await this.files.discardPartials(peer.id, files);
    const upload = peer.upload;
    delete peer.upload;
    peer.last = { id: m.id, order: endOrder, ok: false, error: String(reason || '附件传输已取消，请重新发送').slice(0, 240) };
    try { await this.save(); }
    catch (e) { peer.last = last; if (upload) peer.upload = upload; throw e; }
    return this.send(r, 'ack', peer.last);
  }
  async action(r, peer, m) {
    const n = m.body.order;
    if (!Number.isSafeInteger(n) || n < 1) throw Error('操作序号无效');
    if (m.type === 'skipTaskUpload' && m.body.endOrder !== undefined) return this.endUpload(r, peer, m);
    const last = peer.last;
    if (last && n === last.order && m.id === last.id) { this.send(r, 'ack', last); return; }
    if (n !== (last?.order || 0) + 1) throw Error('操作序号不连续');
    // 先记收据再执行。若进程在调用后掉电，重发会提示核实，避免重复开任务或重复批准。
    const receipt = { id: m.id, order: n, ok: false, error: '电脑处理操作时中断，请核实任务状态' };
    peer.last = receipt;
    await this.save();
    try {
      this.requireGrant(r);
      const result = await this.dispatch(r, m);
      Object.assign(receipt, { ok: true, result: result || {} });
      delete receipt.error;
    } catch (e) { receipt.error = redact(e.message).slice(0, 300); }
    await this.save();
    this.send(r, 'ack', receipt);
    if (m.type === 'unpair' && receipt.ok) await this.revoke(peer.id);
  }
  async dispatch(r, { type, body: b, id }) {
    const task = { id: b.taskId };
    if (['steer', 'control', 'pause', 'resume'].includes(type) && (typeof task.id !== 'string' || !task.id)) throw Error('缺少任务编号');
    switch (type) {
      case 'approve': {
        if (typeof b.allow !== 'boolean' || !b.callId || !this.tasks.approvals.has(b.callId)) throw Error('批准请求已关闭或参数无效');
        if (b.allow && this.tasks.approvals.get(b.callId).blind) throw Error('手机上无法核对完整参数，请在电脑上确认。');
        return this.deps.getMcp().approve({ callId: b.callId, allow: b.allow });
      }
      case 'control': case 'pause': case 'resume': {
        const method = type === 'control' ? b.action : type;
        if (['done', 'error', 'stopped'].includes(this.tasks.byId.get(task.id)?.status)) throw Error('任务已经结束，请刷新任务详情。');
        if (!['pause', 'resume', 'stop'].includes(method)) throw Error('未知的遥控操作');
        return this.ai(method === 'stop' ? 'cancel' : method, task);
      }
      case 'steer': {
        if (typeof b.text !== 'string' || !b.text.trim()) throw Error('请填写要补充的话');
        const result = await this.ai('steer', { ...task, steerId: id, message: { role: 'user', content: b.text } });
        if (result?.accepted === false) throw Error('任务已结束或暂时不能插入指示');
        return result;
      }
      case 'captureResult': return this.requests.submit('capture', b, r);
      case 'askResult': return this.requests.submit('ask', b, r);
      case 'file': {
        if (b.uploadId) {
          if (typeof b.uploadId !== 'string' || b.uploadId.length > 128) throw Error('附件批次无效');
          this.files.dir(r.id, b.fileId);
          const upload = r.grant.upload ||= { id: b.uploadId, files: [] };
          if (upload.id !== b.uploadId || upload.interrupted) throw Error('上一批附件传输中断，请重新发送');
          if (!upload.files.includes(b.fileId)) {
            upload.files.push(b.fileId);
            await this.save();
          }
        }
        return this.files.receive(r.id, b, () => this.requireGrant(r));
      }
      case 'skipTaskUpload':
        if (b.last) {
          await this.files.discardPartials(r.id);
          throw Error('已切到中转，本次附件超过中转限额。请连接局域网后重新发送，或减少附件。');
        }
        return {};
      case 'newTask':
        try { return await this.sendTask(r, b, b.taskId ? id : crypto.randomUUID()); }
        finally {
          if (r.grant.upload && r.grant.upload.id === b.uploadId) {
            await this.files.settleBatch(r.id, r.grant.upload);
            delete r.grant.upload;
          }
        }
      case 'saveNotes': {
        const t = this.tasks.byId.get(b.taskId);
        if (!t?.debugId) throw Error('找不到这项调试任务。');
        if (typeof b.text !== 'string' || Buffer.byteLength(b.text) > 128 * 1024) throw Error('调试笔记需要是 128 KB 以内的 Markdown。');
        const { text } = await this.hw('notes', { taskId: t.debugId });
        this.requireGrant(r);
        return this.hw('saveNotes', { taskId: t.debugId, text: notesForSave(text, b.text) });
      }
      case 'unpair': return {};
      default: throw Error('未知的手机消息类型');
    }
  }
  async sendTask(route, b, id) {
    const req = b.newTask ? { ...b, ...b.newTask } : b;
    const options = b.taskId ? null : taskOptions(req, await this.models(), this.state.chatModel, id);
    const debug = options?.ext.autodebug;
    const uploaded = b.files ?? req.files ?? [];
    const extra = debug ? req.autodebug.files ?? [] : [];
    if (!Array.isArray(uploaded) || !Array.isArray(extra)) throw Error('附件列表无效。');
    const files = await this.files.resolve(route.id, [...new Set([...uploaded, ...extra])]);
    if (files.length) checkTaskSizes(files, route.via);
    const ws = (await this.deps.workspaces?.list())?.workspaces || [];
    const selected = b.taskId ? this.deps.getAi()?.active?.get(b.taskId)?.workspaceId : debug ? req.autodebug.workspaceId : req.workspace ?? b.workspace;
    const workspace = ws.find(w => w.id === selected) || (!debug && ws.find(w => w.name === selected));
    if (selected && !workspace) throw Error('所选工作区已移除');
    if (debug && debug.observe == null) debug.observe = await projectObservation(this.deps, workspace);
    if (debug?.mode === 'full') {
      const env = await this.hw('envCheck', { workspaceId: workspace.id, observe: debug.observe, fixedDevice: false });
      const check = env.items?.find(item => item.key === 'full');
      if (check?.ok !== true) throw Error(check?.detail || '请先在电脑上验证工程，再发起全自动调试。');
    }
    this.requireGrant(route);
    const content = [...new Set([req.text, debug?.goal, b.note].filter(x => typeof x === 'string' && x.trim()))];
    const prompt = content.join('\n');
    const userText = [...content, ...files.map(f => '手机附件 ' + f.name)].join('\n');
    const readRoots = [], pictures = [], teamImages = [], copied = [], attachments = [];
    try {
      for (const f of files) {
        this.requireGrant(route);
        let dest = f.path;
        if (workspace) {
          const dir = await fs.mkdtemp(path.join(workspace.path, '手机附件-'));
          const entry = { dir };
          copied.push(entry);
          this.requireGrant(route);
          dest = path.join(dir, '附件-' + f.name);
          await fs.copyFile(f.path, dest, fs.constants.COPYFILE_EXCL);
          entry.file = dest;
        }
        let pic, excerpt;
        if (options) {
          const prepared = await taskAttachment(f, dest, id, options.main.caps, this.documents);
          attachments.push(prepared.attachment);
          ({ pic, excerpt } = prepared);
        } else {
          try { excerpt = await attachmentText(f); pic = await photoPart(f); }
          catch (error) { excerpt = parseFailure(error); }
        }
        readRoots.push(dest);
        content.push('手机附件 ' + f.name + '：' + dest);
        if (excerpt) content.push(excerpt);
        if (pic) {
          const url = 'data:' + pic.mimeType + ';base64,' + pic.data;
          pictures.push({ type: 'image_url', image_url: { url } });
          if (options?.ext.team) teamImages.push({ id: f.fileId, name: f.name, data: url });
        }
      }
      this.requireGrant(route);
    } catch (e) {
      // 提交前失去授权或读附件失败时，只移走这次调用已经复制的文件和空目录。
      for (const a of attachments) if (a.doc) await this.documents.remove({ chatId: id, docId: a.doc.docId }).catch(err => this.report(err));
      for (const { dir, file } of copied) {
        if (file) await fs.rm(file, { force: true }).catch(err => this.report(err));
        await fs.rmdir(dir).catch(err => this.report(err));
      }
      throw e;
    }
    if (!content.length) throw Error('请填写任务内容或选择文件');
    // 这些原件即将成为历史消息的只读路径，断线清理不得再回收。
    if (route.grant.upload && route.grant.upload.id === b.uploadId) {
      await this.files.settleBatch(route.id, route.grant.upload, new Set(files.map(f => f.fileId)));
      delete route.grant.upload;
      await this.save();
    }
    const words = content.join('\n');
    const message = { role: 'user', content: pictures.length ? [{ type: 'text', text: words }, ...pictures] : words };
    if (b.taskId) {
      const result = await this.ai('steer', { id: b.taskId, steerId: id, message });
      if (result?.accepted === false) throw Error('该任务暂时不能接收附件');
      return result;
    }
    const { kind, main: { provider, model, caps }, ext, requested } = options;
    const docs = attachments.filter(a => a.doc?.mode === 'paged').map(a => ({ docId: a.doc.docId, mode: 'paged', name: a.name }));
    const allowed = this.allowFullPermission;
    const permission = allowed ? requested : 'ask';
    const reason = allowed ? '' : '电脑尚未开启「允许手机派完全权限的任务」，本次任务按逐项确认执行。';
    const input = { id, chatId: id, provider, title: redact(content[0]).slice(0, 80),
      workspaceId: workspace?.id, permissionMode: permission, computerVision: caps.vision,
      readRoots, body: { model, messages: [caps.vision ? message : { role: 'user', content: words }] },
      ...((Object.keys(ext).length || docs.length) && { ext: { ...ext, ...(teamImages.length && { teamImages }), ...(docs.length && { docs }) } }) };
    // 模型可以同步发出第一段正文，先让两端建立任务，再交给同一条生成链路。
    this.emit({ kind: 'newTask', taskId: id, chatId: id, title: input.title, workspaceId: workspace?.id,
      provider, model, message, ...(attachments.length && { prompt, attachments }), taskKind: kind, ext: Object.keys(ext).length ? ext : undefined, permission });
    const task = this.tasks.task(id);
    task.kind = kind;
    if (debug) this.tasks.bindDebug(debug.taskId, id, debug);
    this.tasks.event('stream', { id, title: input.title, workspace: workspace?.name, userText });
    try { await startPhoneTask(this.deps.getAi(), input); }
    catch (e) { this.deps.emit?.('stream', { id, error: e.message }); throw e; }
    return { taskId: id, permission, ...(reason && { reason }) };
  }
  async revoke(id, revokingRoute, receipt) {
    this.revoking.add(id);
    if (id && (this.invite?.candidate?.id === id || this.invite?.discovery?.owner === id)) this.clearInvite('cancelled');
    const d = this.state.devices[id];
    if (d) {
      await this.interruptUpload(d);
      const r = this.active.get(id);
      const revoked = receipt || { proof: revocationProof(un64(d.key), id) };
      const next = { ...this.state, devices: { ...this.state.devices }, revocations: { ...this.state.revocations, [id]: revoked } };
      delete next.devices[id];
      await this.save(next); this.state = next;
      if (r && r === revokingRoute) { this.active.delete(id); r.session = null; }
      else if (r) {
        if (r.session) this.wire(r, r.session.send('revoked', {}));
        this.lost(r);
        if (r.via === 'lan') { await r.socket.flush(); r.socket.close(); }
      }
      this.routes.delete(id);
      this.requests.connectionChanged();
      this.emit({ kind: 'device', device: { ...this.device(d), revoked: true } });
    }
    this.revoking.delete(id);
    return {};
  }
  handlers() {
    const api = {
      setAllowFullPermission: async ({ allowFullPermission }) => {
        if (typeof allowFullPermission !== 'boolean') throw Error('请选择是否允许手机派完全权限的任务。');
        const next = { ...this.state, allowFullPermission };
        await this.save(next); this.state = next;
        this.broadcast('config', this.linkConfig());
        this.emit({ kind: 'status', ...this.status() });
        return this.status();
      },
      setChatModel: async ref => {
        const models = await this.models();
        const selected = models.find(m => m.provider === ref.provider && m.model === ref.model) ||
          models.find(m => m.provider === ref.recent?.provider && m.model === ref.recent?.model);
        if (selected && (this.state.chatModel?.provider !== selected.provider || this.state.chatModel.model !== selected.model)) {
          this.state.chatModel = { provider: selected.provider, model: selected.model };
          await this.save();
        }
        if (this.online()) this.broadcast('tasks', { tasks: this.tasks.list(), ...this.catalog(models) });
        return {};
      },
      trackChat: ({ id, title, workspace, userText }) => {
        if (this.state.enabled && typeof id === 'string' && typeof userText === 'string') this.tasks.event('stream', { id, title, workspace, userText });
        return {};
      },
      trackDebug: async ({ id, autodebug }) => {
        if (!autodebug?.taskId || !id) return {};
        const t = this.tasks.bindDebug(autodebug.taskId, id, autodebug);
        if (this.state.enabled) {
          await this.refreshDebug(t);
          this.broadcast('tasks', { tasks: this.tasks.list() });
          this.broadcast('debug', { taskId: id, debug: t.debug });
        }
        return {};
      },
      setEnabled: async ({ enabled }) => {
        if (typeof enabled !== 'boolean') throw Error('开启状态无效');
        if (enabled && (!this.state.enabled || (!this.server && !this.relayAttempt && !this.lanRetry))) {
          this.state.enabled = true;
          try { await this.start(); } catch (e) { this.state.enabled = false; await this.stop(); await this.save(); throw e; }
        } else if (!enabled) { this.state.enabled = false; await this.stop(); }
        await this.save();
        return this.status();
      },
      startPairing: () => this.pairing(),
      confirmPairing: async ({ pairingId, ok }) => {
        const p = this.invite;
        if (!p || p.pairingId !== pairingId || p.expiresAt <= Date.now()) throw Error('配对已过期');
        const c = p.candidate;
        if (!ok) { this.clearInvite(c ? 'rejected' : 'cancelled'); return {}; }
        if (!c || ok !== true) throw Error('请先核对两端显示的六位数字');
        c.desktopOk = true;
        return this.finishPair();
      },
      setRelay: async ({ url }) => {
        const next = { ...this.state, url: relayUrl(url) };
        if (this.state.url === next.url) return {};
        await this.save(next); this.state = next;
        this.broadcast('config', this.linkConfig());
        if (this.invite) {
          this.invite.payload.relay = this.relayAddress;
          this.invite.result.code = encodeInvite(this.invite.payload);
          this.emit({ kind: 'inviteUpdated', invite: this.invite.result });
        }
        if (this.relay) await this.relay.flush();
        this.relayStop(); this.relayStart();
        this.emit({ kind: 'status', ...this.status() });
        return {};
      },
      submitCapture: input => this.requests.submit('capture', input),
      submitAsk: input => this.requests.submit('ask', input),
    };
    const handlers = Object.fromEntries(Object.entries(api).map(([k, fn]) => ['phone.' + k, input => this.queue(() => fn(input || {}))]));
    // 全自动准入检查也会读取在线手机。只读查询若排在当前派单后面，两边就会一直互等。
    handlers['phone.status'] = async () => { await this.ready; this.refreshNetwork(); return this.status(); };
    handlers['phone.revoke'] = ({ deviceId: id } = {}) => {
      // 长附件和环境检查会让队列等待磁盘。点撤销时先让在途操作失去授权，再串行更新配对记录。
      if (!deviceId(id)) return Promise.reject(Error('设备编号无效。'));
      this.revoking.add(id);
      if (this.state?.devices[id]) this.changed(id);
      return this.queue(() => this.revoke(id));
    };
    const setPermission = handlers['phone.setAllowFullPermission'];
    handlers['phone.setAllowFullPermission'] = input => {
      if (input?.allowFullPermission !== false) return setPermission(input);
      // 检查工程或复制附件时也可能关掉开关。待落盘的关闭请求立即约束尚未启动的任务。
      this.permissionClosures++;
      return setPermission(input).finally(() => { this.permissionClosures--; });
    };
    // UAC 需要等人确认，等待期间已配对手机仍应收到进度、批准和回执。
    handlers['phone.allowFirewall'] = async () => {
      await this.ready;
      if (!this.state.enabled || !this.server) throw Error('请先开启手机互通');
      await this.checkFirewall(true);
      return this.status();
    };
    return handlers;
  }
  onEvent(event, value) {
    // 关闭互通期间已登记的任务仍会结束。再次开启时需要显示正确的控制状态。
    if (this.state?.enabled || (event === 'hw' && this.tasks.debugRequests.has(value?.taskId)) ||
        (event === 'stream' && (value?.done || value?.error) && this.tasks.byId.has(value.id))) this.tasks.event(event, value);
  }
}
module.exports = { PhoneLink };
