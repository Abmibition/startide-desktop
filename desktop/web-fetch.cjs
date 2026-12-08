// 读网页工具专用的单跳请求：Electron 的 net.fetch 不支持 redirect:'manual'（会报 "Redirect was cancelled"），
// 这里改用 net.request，遇到跳转时不跟随，而是返回带 Location 的响应，由 web.cjs 逐跳校验目标地址后再请求。
// 仍走 Chromium 网络栈，系统代理照常生效；不携带应用会话 Cookie。
// 传入 session 与 peerCheck 时：直连（不经代理）的请求会在返回正文前核对实际连上的服务器 IP（来自 webRequest），
// 防止 DNS 重绑定把请求导向本机/局域网；经代理时实际 IP 是代理本身，此项核对跳过，由 web.cjs 的 DNS/DoH 检查负责。
function headersOf(raw = {}) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) headers.append(name, String(item));
  }
  return headers;
}

function peerTracker(session) {
  const seen = new Map(), waiters = new Map();
  const record = (details) => {
    if (!details?.url) return;
    seen.set(details.url, { ip: details.ip || "", at: Date.now() });
    for (const resolve of waiters.get(details.url) || []) resolve(details.ip || "");
    waiters.delete(details.url);
    if (seen.size > 200) for (const [key, value] of seen) if (Date.now() - value.at > 30000) seen.delete(key);
  };
  session.webRequest.onResponseStarted(record);
  session.webRequest.onBeforeRedirect(record);
  return {
    forget(url) { seen.delete(url); },
    wait(url, timeout = 2000) {
      const known = seen.get(url);
      if (known) { seen.delete(url); return Promise.resolve(known.ip); }
      return new Promise((resolve) => {
        const timer = setTimeout(() => { done(""); }, timeout);
        const done = (ip) => { clearTimeout(timer); const list = waiters.get(url) || []; const index = list.indexOf(done); if (index >= 0) list.splice(index, 1); seen.delete(url); resolve(ip); };
        waiters.set(url, [...(waiters.get(url) || []), done]);
      });
    },
  };
}

function hopFetcher(net, { session, peerCheck } = {}) {
  const peers = session && peerCheck ? peerTracker(session) : null;
  return async (url, init = {}) => {
    const href = new URL(url).href;
    const direct = peers ? String(await session.resolveProxy(href)).trim().toUpperCase() === "DIRECT" : false;
    if (peers) peers.forget(href);
    const response = await send(net, session, href, init);
    if (direct) {
      const ip = await peers.wait(href);
      try { if (!ip) throw new Error("无法确认网页服务器的实际地址，已阻止。"); peerCheck(ip); }
      catch (error) { try { await response.body?.cancel(); } catch {} throw error; }
    }
    return response;
  };
}

function send(net, session, url, init) {
  return new Promise((resolve, reject) => {
    const signal = init.signal;
    if (signal?.aborted) { reject(signal.reason || new Error('已停止。')); return; }
    let settled = false;
    const done = (fn, value) => { if (settled) return; settled = true; signal?.removeEventListener('abort', onAbort); fn(value); };
    const request = net.request({ url, method: init.method || 'GET', redirect: 'manual', useSessionCookies: false, ...(session ? { session } : {}) });
    for (const [name, value] of Object.entries(init.headers || {})) request.setHeader(name, value);
    const onAbort = () => { try { request.abort(); } catch {} done(reject, signal.reason || new Error('已停止。')); };
    signal?.addEventListener('abort', onAbort, { once: true });
    request.on('redirect', (status, _method, location, raw) => {
      const headers = headersOf(raw);
      headers.set('location', location);
      try { request.abort(); } catch {}
      done(resolve, new Response(null, { status, headers }));
    });
    request.on('response', response => {
      const status = response.statusCode;
      const body = [101, 204, 205, 304].includes(status) || (init.method || 'GET') === 'HEAD' ? null : new ReadableStream({
        start(controller) {
          response.on('data', chunk => { try { controller.enqueue(new Uint8Array(chunk)); } catch {} });
          response.on('end', () => { try { controller.close(); } catch {} });
          response.on('error', error => { try { controller.error(error); } catch {} });
        },
        cancel() { try { request.abort(); } catch {} },
      });
      done(resolve, new Response(body, { status, statusText: response.statusMessage || '', headers: headersOf(response.headers) }));
    });
    request.on('error', error => done(reject, error));
    request.end();
  });
}

module.exports = { hopFetcher };
