// Plugin host, present in any world that runs plugin code. Idempotent. Steam's windows outlive SteamThing, so after an
// update they still hold the host of the version before: raise the number whenever this file changes.
if (globalThis.__stp?.version !== 2) { globalThis.__stp?.keep([]); globalThis.__stp = (() => {
  const calls = new Map(), running = new Map();
  let next = 1;
  const call = (p, m, a) => new Promise((ok, no) => {
    const i = next++;
    calls.set(i, [ok, no]);
    globalThis.__stb(JSON.stringify({ p, i, m, a, k: globalThis.__sttok }));
  });
  const STEAM_POLL_MS = 250, STEAM_WAIT_MS = 180000;
  // Steam creates its own functions some time after a window opens, on slow starts much later.
  const findSteam = () => [globalThis, globalThis.opener].find((w) => { try { return w?.SteamClient?.Apps && w.appStore; } catch { return false; } });
  const waitForSteam = (entry) => new Promise((ok, no) => {
    const end = Date.now() + STEAM_WAIT_MS;
    const look = () => {
      if (entry.dead) return;
      const w = findSteam();
      if (w) ok(w); else if (Date.now() > end) no(new Error('Steam functions did not appear in this window')); else setTimeout(look, STEAM_POLL_MS);
    };
    look();
  });
  const domReady = () => document.readyState !== 'loading' ? null : new Promise((ok) => addEventListener('DOMContentLoaded', ok, { once: true }));
  const makeApi = (id, settings, entry, [folder, version]) => ({
    id, settings,
    // Address of a file in the plugin's own folder: a picture, font, sound or stylesheet.
    url: (path) => `${folder}${path}?v=${version}`,
    // Main world only: the window that holds SteamClient and appStore, once they exist.
    steam: () => waitForSteam(entry),
    storage: { get: () => call(id, 'storage.get'), set: (v) => call(id, 'storage.set', v ?? null) },
    // `base64: true` is for images: `text()` then gives the bytes as base64.
    async fetch(url, { method = 'GET', headers = {}, body = '', base64 = false } = {}) {
      const r = await call(id, 'fetch', { url: String(url), method, headers, body, base64 });
      return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.body, json: async () => JSON.parse(r.body) };
    },
    log: (...a) => call(id, 'log', a.map((x) => (typeof x === 'string' ? x : x instanceof Error ? x.stack : JSON.stringify(x))).join(' ')),
  });
  return {
    version: 2, call,
    reply(i, ok, v) { const c = calls.get(i); calls.delete(i); c?.[ok ? 0 : 1](ok ? v : new Error(v)); },
    async run(key, id, settings, files, main) {
      if (running.has(key)) return;
      const entry = { stop: null, dead: false }, api = makeApi(id, settings, entry, files);
      running.set(key, entry);
      try {
        await domReady();
        if (entry.dead) return;
        entry.stop = await main(api);
        if (entry.dead) entry.stop?.();
      } catch (e) { api.log('crashed:', e); }
    },
    keep(keys) {
      for (const [k, e] of running) if (!keys.includes(k)) {
        running.delete(k); e.dead = true;
        try { e.stop?.(); } catch (err) { call(k.split('/')[0], 'log', 'cleanup failed: ' + err); }
      }
    },
  };
})(); }
