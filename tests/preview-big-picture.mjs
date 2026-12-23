// Shows the Big Picture plugin in headless Chrome with a made-up Steam behind it, without touching the real one.
//   node tests/preview-big-picture.mjs serve            keeps the page and Chrome running (stop it with Ctrl+C)
//   node tests/preview-big-picture.mjs <out dir> <step>...   steps: key:Right*3  hold:Menu  wait:800  shot:home  js:<code>  set:name=value  size:1920x1080  fresh  film (fresh, with the start-up movie)  many (fresh, with 216 games)
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process';
const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname.slice(1)), '..'), PLUGIN = path.join(HERE, 'plugins/big-picture'), WEB = 9632, PORT = 9631;
const TYPES = { css: 'text/css', js: 'text/javascript', jpg: 'image/jpeg', wav: 'audio/wav', ttf: 'font/ttf', html: 'text/html; charset=utf-8' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const page = () => {
  const scripts = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'plugin.json'), 'utf8')).scripts, read = (s) => [].concat(s.src).map((f) => fs.readFileSync(path.join(PLUGIN, f), 'utf8')).join('\n').replace('https://steamloopback.host', `http://127.0.0.1:${WEB}`);
  return `<!doctype html><meta charset=utf-8><title>Steam Big Picture Mode</title><body style="margin:0;background:#123"><script src="/mock.js"></script><script>(async()=>{await (async(steamthing)=>{${read(scripts[0])}\n})(makeApi());window.stopIt=await (async(steamthing)=>{${read(scripts[1])}\n})(makeApi());window.ready=1})().catch(e=>{console.error('START '+e.stack)})</script>`;
};
if (process.argv[2] === 'serve') {
  http.createServer(async (q, r) => {
    const u = decodeURIComponent(q.url.split('?')[0]);
    if (u === '/proxy') {
      let body = ''; for await (const c of q) body += c;
      const { url, options } = JSON.parse(body);
      try { const a = await fetch(url, options); r.writeHead(a.status, { 'content-type': a.headers.get('content-type') ?? 'text/plain' }).end(Buffer.from(await a.arrayBuffer())); } catch (e) { r.writeHead(502).end(String(e)); }
      return;
    }
    if (u.startsWith('/shot-')) { r.writeHead(302, { location: `https://shared.steamstatic.com/store_item_assets/steam/apps/${u.slice(6)}/library_hero.jpg` }).end(); return; }
    if (u === '/') { r.writeHead(200, { 'content-type': TYPES.html, 'cache-control': 'no-store' }).end(page()); return; }
    const f = u === '/mock.js' ? path.join(HERE, 'tests/mock-steam.js') : u.startsWith('/movies/') ? path.join(PLUGIN, 'startup.webm') : path.join(PLUGIN, u);
    if (!f.startsWith(HERE) || !fs.existsSync(f)) { r.writeHead(404).end(); return; }
    r.writeHead(200, { 'content-type': TYPES[f.split('.').pop()] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(fs.readFileSync(f));
  }).listen(WEB, '127.0.0.1');
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(os.tmpdir(), 'steamthing-preview')}`, '--no-first-run', '--disable-extensions', '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { chrome.kill(); process.exit(); });
  console.log('ready');
} else {
  const [out, ...steps] = process.argv.slice(2);
  const tab = (await (await fetch(`http://localhost:${PORT}/json/list`)).json()).find((x) => x.type === 'page'), ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let n = 0; const asked = new Map(), said = new Map();
  const say = (t) => said.set(t, (said.get(t) ?? 0) + 1);
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) asked.get(d.id)?.(d);
    if (d.method === 'Runtime.exceptionThrown') say(`EXCEPTION ${d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text}`.slice(0, 500));
    if (d.method === 'Runtime.consoleAPICalled') say(`${d.params.type}: ${d.params.args.map((a) => a.value ?? a.description).join(' ')}`.slice(0, 500));
  };
  const c = (method, params = {}) => new Promise((r) => { asked.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const js = async (expression) => (await c('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result;
  const size = (w, h) => c('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await c('Runtime.enable'); await c('Emulation.setFocusEmulationEnabled', { enabled: true }); await c('Performance.enable'); await c('Page.enable');
  const KEYS = { Up: ['ArrowUp', 38], Down: ['ArrowDown', 40], Left: ['ArrowLeft', 37], Right: ['ArrowRight', 39], A: ['Enter', 13], B: ['Escape', 27], X: ['x', 88], Y: ['y', 89], LB: ['q', 81], RB: ['e', 69], View: ['Tab', 9], Menu: ['m', 77], R3: ['t', 84], LT: ['Home', 36], RT: ['End', 35] };
  const start = async (query = '') => { await size(1600, 900); await c('Page.navigate', { url: `http://127.0.0.1:${WEB}/${query}` }); for (let i = 0; i < 600; i++) { await wait(100); if ((await js('window.ready')).result?.value) return; } console.log('did not start'); };
  const tap = async (k, ms = 0) => { const [key, code] = KEYS[k] ?? [k, k.toUpperCase().charCodeAt(0)], p = { key, windowsVirtualKeyCode: code }; await c('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...p }); if (ms) await wait(ms); await c('Input.dispatchKeyEvent', { type: 'keyUp', ...p }); };
  for (const s of steps) {
    const i = s.indexOf(':'), what = i < 0 ? s : s.slice(0, i), arg = s.slice(i + 1);
    if (what === 'fresh') { said.clear(); await start(); }
    else if (what === 'film' || what === 'many') { said.clear(); await start(`?${what}`); }
    else if (what === 'key') { const [k, times = 1] = arg.split('*'); for (let t = 0; t < times; t++) { await tap(k); await wait(60); } }
    else if (what === 'hold') await tap(arg, 750);
    else if (what === 'wait') await wait(Number(arg));
    else if (what === 'size') await size(...arg.split('x').map(Number));
    else if (what === 'js') { const r = await js(arg); console.log(JSON.stringify(r.result?.value ?? r.exceptionDetails?.exception?.description)); }
    else if (what === 'cost') { const m = Object.fromEntries((await c('Performance.getMetrics')).result.metrics.map((x) => [x.name, x.value])); console.log(arg, 'script', Math.round(m.ScriptDuration * 1000), 'layout', Math.round(m.LayoutDuration * 1000), 'style', Math.round(m.RecalcStyleDuration * 1000), 'task', Math.round(m.TaskDuration * 1000), 'ms, heap', (m.JSHeapUsedSize / 1e6).toFixed(1), 'MB, nodes', m.Nodes, 'listeners', m.JSEventListeners); }
    else if (what === 'shot') { fs.writeFileSync(path.join(out, `${arg}.png`), Buffer.from((await c('Page.captureScreenshot')).result.data, 'base64')); }
  }
  for (const [t, k] of said) console.log(k > 1 ? `(${k}x) ${t}` : t);
  ws.close();
}
