import { chromium } from 'playwright-core';

export const STREAMKIT_ORIGIN = 'https://streamkit.discord.com';
export const STREAMKIT_CSS_LIMIT = 2 * 1024 * 1024;

export function isStreamkitUrl(value) {
  try {
    const u = new URL(value);
    return u.origin === STREAMKIT_ORIGIN && !u.username && !u.password &&
      /^\/overlay\/voice\/\d+\/\d+\/?$/.test(u.pathname);
  } catch { return false; }
}

// Streamkit forbids embedding. Keep its official origin and security headers in
// an isolated top-level page; only transparent pixels reach the local camera.
// No Discord credentials, HTML, or RPC payloads are relayed to camera clients.
export function createStreamkitCamera({ launch = () => chromium.launch({ channel: 'msedge', headless: true }), idleMs = 30_000 } = {}) {
  const slots = new Map();
  let browserPromise, closed = false;
  async function browser() {
    if (!browserPromise) {
      browserPromise = launch().then(b => {
        b.on('disconnected', () => { browserPromise = null; for (const e of slots.values()) { e.status = 'browser-unavailable'; e.frame = null; e.failed = true; } });
        return b;
      }).catch(error => { browserPromise = null; throw error; });
    }
    return browserPromise;
  }
  async function dispose(e) {
    e.disposed = true; e.frame = null;
    await e.context?.close().catch(() => {});
  }
  async function start(e, source) {
    try {
      const b = await browser();
      if (closed || e.disposed) return;
      e.context = await b.newContext({ viewport: { width: 560, height: 620 }, serviceWorkers: 'block', acceptDownloads: false });
      if (closed || e.disposed) { await dispose(e); return; }
      // Only this official origin gets permission to talk to the Discord client.
      await e.context.grantPermissions(['local-network-access'], { origin: STREAMKIT_ORIGIN });
      // Do not allow a saved CSS URL to probe this computer or other LAN hosts.
      await e.context.route('**/*', route => {
        const u = new URL(route.request().url());
        const allowed = u.protocol === 'data:' || u.protocol === 'https:' &&
          (['streamkit.discord.com', 'discord.com', 'cdn.discordapp.com', 'media.discordapp.net'].includes(u.hostname));
        if (route.request().isNavigationRequest() && route.request().frame() === e.page?.mainFrame() && !isStreamkitUrl(u.href)) return route.abort();
        return allowed ? route.continue() : route.abort();
      });
      e.page = await e.context.newPage();
      e.context.on('page', page => { if (page !== e.page) void page.close(); });
      e.page.on('websocket', socket => {
        const u = new URL(socket.url());
        if (u.hostname !== '127.0.0.1' || +u.port < 6463 || +u.port > 6472) return;
        socket.on('framereceived', ({ payload }) => {
          try {
            const packet = JSON.parse(String(payload));
            if (packet.evt === 'ERROR') { e.status = 'discord-authorization-required'; e.connected = false; e.frame = null; }
            else if (packet.cmd === 'GET_CHANNEL' && Array.isArray(packet.data?.voice_states)) { e.connected = true; e.status = 'connected'; }
          } catch { /* Discord keepalives are not camera data. */ }
        });
        socket.on('close', () => { e.connected = false; e.frame = null; e.status = 'discord-disconnected'; });
      });
      e.page.on('crash', () => { e.failed = true; e.frame = null; e.status = 'browser-unavailable'; });
      const response = await e.page.goto(source.url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
      if (!response?.ok() || !isStreamkitUrl(e.page.url())) throw new Error('Streamkit unavailable');
      await e.page.addStyleTag({ content: 'html,body{background:transparent!important;margin:0;overflow:hidden}\n' + (source.css || '') });
      e.ready = true;
      if (!e.connected && e.status === 'starting') e.status = 'connecting-discord';
    } catch {
      if (!e.disposed) { e.status = 'streamkit-unavailable'; e.failed = true; e.frame = null; }
      await e.context?.close().catch(() => {});
    }
  }
  const cleanup = setInterval(() => {
    for (const [slot, e] of slots) if (Date.now() - e.touched > idleMs) { slots.delete(slot); void dispose(e); }
  }, Math.min(idleMs, 5000));
  cleanup.unref();
  return {
    status(slot, key) { const e = slots.get(slot); return e?.key === key ? e.status : 'starting'; },
    async frame(slot, source) {
      if (closed || !['1', '2'].includes(slot) || !isStreamkitUrl(source.url)) return null;
      let e = slots.get(slot);
      if (!e || e.key !== source.key || e.failed && Date.now() - e.created > 10_000) {
        const previous = e;
        e = { key: source.key, touched: Date.now(), created: Date.now(), status: 'starting', frame: null };
        slots.set(slot, e); e.starting = (previous ? dispose(previous) : Promise.resolve()).then(() => start(e, source));
      }
      e.touched = Date.now();
      if (!e.ready || !e.connected || e.disposed) return null;
      if (e.frame && Date.now() - e.captured < 125) return e.frame;
      if (!e.capturing) e.capturing = e.page.screenshot({ type: 'png', omitBackground: true, timeout: 2000 }).then(frame => {
        if (!e.disposed && e.connected) { e.frame = frame; e.captured = Date.now(); }
        return e.frame;
      }).catch(() => { e.frame = null; e.failed = true; e.status = 'render-unavailable'; return null; }).finally(() => { e.capturing = null; });
      return e.capturing;
    },
    async clear(slot) { const e = slots.get(slot); if (e) { slots.delete(slot); await dispose(e); } },
    async close() {
      closed = true; clearInterval(cleanup);
      await Promise.all([...slots.values()].map(dispose)); slots.clear();
      const b = await browserPromise?.catch(() => null); await b?.close();
    },
  };
}
