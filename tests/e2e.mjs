// End-to-end check against headless Chrome posing as Steam. Usage: node tests/e2e.mjs [path to steamthing.exe]
// On a busy machine set SLOW=5 to stretch the time limits; a real hang still fails.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import https from 'node:https'; import net from 'node:net';
import assert from 'node:assert/strict';
import { buildAsf } from './fake-asf.mjs';

const EXE = process.argv[2] ?? 'target/x86_64-pc-windows-msvc/release/steamthing.exe';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SLOW = Number(process.env.SLOW ?? 1);
const PORT = 9391, WEB_PORT = 9392, ASF_PORT = 9393;
// A loopback address of its own, so the usual https port is free on it.
const SITE = '127.93.91.1';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'steamthing-e2e-'));
const at = (...p) => path.join(tmp, ...p);
const put = (p, s) => { fs.mkdirSync(path.dirname(at(p)), { recursive: true }); fs.writeFileSync(at(p), typeof s === 'string' ? s : JSON.stringify(s)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, f, ms = 8000) {
  const end = Date.now() + ms * SLOW; let v, err;
  while (Date.now() < end) { try { if ((v = await f())) return v; } catch (e) { err = e; } await sleep(15); }
  throw new Error(`timed out: ${what} (last: ${err ?? JSON.stringify(v)})`);
}

// --- fake Steam folder, theme in each format, plugin
put('steam/steamui/index.html', `<!doctype html><title>Steam</title><body class="x"><div class="app">hi</div><script>
  const game = (appid, display_name, rt_last_time_played, more) => ({ appid, display_name, app_type: 1, rt_last_time_played, minutes_playtime_forever: 90, ...more });
  window.appStore = { allApps: [game(10, 'Older', 5), game(20, 'Newer', 9), game(30, 'Secret', 8), game(40, 'Lent', 7, { BIsBorrowed: () => true }), game(50, 'A Tool', 6, { app_type: 4 })], GetCachedVerticalCapsuleURL: () => [] };
  window.collectionStore = { BIsHidden: (id) => id === 30 };
  // The browser with the store, which Steam draws over its window.
  window.MainWindowBrowserManager = { m_history: { location: { pathname: '/browser/' } }, m_browser: { shown: true, SetVisible(on) { this.shown = on; } } };</script>`);
put('steam/steamui/shared.html', '<!doctype html><title>SharedJSContext</title><body>');
const T = 'home/roaming/themes/Mill Theme/';
put(T + 'skin.json', { name: 'Mill Theme', author: 'a', 'Steam-WebKit': 'web.css', UseDefaultPatches: true, RootColors: 'root.css',
  Conditions: { Big: { default: 'no', tab: 'General', values: { no: {}, yes: { TargetCss: { affects: ['^Steam$'], src: 'big.css' } } } },
    Radius: { default: 8, slider: { cssVariable: '--r', min: 0, max: 16, unit: 'px' } } } });
put(T + 'root.css', ':root{--c:rgb(1, 2, 3)}');
put(T + 'libraryroot.custom.css', '@import "sub/a.css"; .app{color:var(--c);border-radius:var(--r)}');
put(T + 'sub/a.css', '.app{background:url(i.svg)}'); put(T + 'sub/i.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
put(T + 'friends.custom.css', '.friends{color:rgb(9, 9, 9)}');
put(T + 'libraryroot.custom.js', 'globalThis.themeJs=(globalThis.themeJs??0)+1');
put(T + 'big.css', '.app{font-size:40px}'); put(T + 'web.css', 'body{color:rgb(7, 7, 7);background:url(sub/i.svg)}');
put('home/roaming/themes/Decky/theme.json', { name: 'Decky', manifest_version: 9, inject: { 'd.css': ['desktop'], '--dv': ['12px', 'desktop'] },
  patches: { Mode: { default: 'A', values: { A: {}, B: { 'b.css': ['desktop'] } } } } });
put('home/roaming/themes/Decky/d.css', '.OLD_cls{padding:var(--dv)}'); put('home/roaming/themes/Decky/b.css', '.app{margin:5px}');
put('home/local/classes.txt', 'app OLD_cls uid1\n');
put('home/roaming/plugins/demo/plugin.json', { name: 'Demo', scripts: [{ match: ['^SharedJSContext$'], src: ['parts/first.js', 'main.js'], world: 'main' }, { match: ['https://store\\.steampowered\\.com/'], src: 'web.js' }], permissions: { http: ['api.deckthemes.com', SITE] }, settings: [{ name: 'size', default: 'M', values: ['S', 'M'] }, { name: 'key', same_as: 'other' }], startup_movie: 'movie.webm' });
put('home/roaming/plugins/other/plugin.json', { name: 'Other', scripts: [], settings: [{ name: 'key' }] });
put('home/roaming/plugins/demo/parts/first.js', 'const fromFirst = 7;'); put('home/roaming/plugins/demo/hello.txt', 'hello'); put('home/roaming/plugins/demo/movie.webm', 'a film');
put('home/roaming/plugins/demo/main.js', `await steamthing.storage.set({n:1}); globalThis.demo=(await steamthing.storage.get()).n; globalThis.size=steamthing.settings.size; globalThis.joined=fromFirst; globalThis.lent=steamthing.settings.key;
  globalThis.file=await (await fetch(steamthing.url('hello.txt'))).text();
  globalThis.denied=await steamthing.fetch('https://example.com/').catch(e=>e.message); globalThis.burst=(n)=>Promise.all(Array.from({length:n},()=>steamthing.fetch('https://${SITE}/').then(()=>'answered',(e)=>e.message)));
  globalThis.ready=steamthing.settings.size; return ()=>{globalThis.demo='stopped'}`);
put('home/roaming/plugins/demo/web.js', `document.body.dataset.plugin=steamthing.id`);
put('home/roaming/config.json', { themes: ['Mill Theme'], plugins: ['demo'], options: { 'plugin:other': { key: 'k1' } }, colors: {} });
// Stands in for GitHub, with nothing newer to offer.
put('releases/latest.json', { version: '0.0.1', sha256: '0'.repeat(64) });

// --- https stand-in for steamloopback.host and the store
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=test', '-keyout', at('k.pem'), '-out', at('c.pem')], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
let blockSheets = false;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.css': 'text/css; charset=utf-8' };
const server = https.createServer({ key: fs.readFileSync(at('k.pem')), cert: fs.readFileSync(at('c.pem')) }, (q, r) => {
  const p = decodeURIComponent(q.url.split('?')[0]);
  if (q.headers.host !== 'steamloopback.host') return r.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "default-src 'none'; img-src data:" }).end('<!doctype html><title>Steam</title><body>store');
  const f = at('steam/steamui', p); if (blockSheets && p.includes('-sheets/')) return r.writeHead(404).end();
  fs.existsSync(f) ? r.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'text/plain' }).end(fs.readFileSync(f)) : r.writeHead(404).end();
}).listen(WEB_PORT);

// A site that takes a while and then hangs up; counts how many are talking to it at once.
let talking = 0, busiest = 0, calls = 0;
const site = net.createServer((c) => { calls++; busiest = Math.max(busiest, ++talking); c.on('error', () => {}).on('close', () => talking--).resume(); setTimeout(() => c.destroy(), 100); }).listen(443, SITE);

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${at('chrome')}`, '--no-first-run', '--disable-extensions',
  // Chrome runs hidden tabs at idle priority; on a busy PC they stop answering for many seconds.
  '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--ignore-certificate-errors', '--disable-popup-blocking',
  '--disable-background-networking', '--disable-component-update', `--host-resolver-rules=MAP * 127.0.0.1:${WEB_PORT}`, 'about:blank'], { stdio: 'ignore' });
let app;
const list = async () => (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
async function attach(find) {
  const t = await until('page', async () => (await list()).find(find));
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let n = 0; const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); wait.get(d.id)?.(d); };
  const cmd = (method, params = {}) => new Promise((r, j) => { wait.set(++n, r); setTimeout(() => j(new Error('no reply to ' + method + ' ' + JSON.stringify(params).slice(0, 120))), 4000 * SLOW).unref(); ws.send(JSON.stringify({ id: n, method, params })); });
  const js = async (expression) => { const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); return r.result.result.value; };
  const style = (sel, prop) => js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});return e&&getComputedStyle(e).getPropertyValue(${JSON.stringify(prop)})})()`);
  return { cmd, js, style };
}
const open = (u) => fetch(`http://127.0.0.1:${PORT}/json/new?${u}`, { method: 'PUT' });
const config = (f) => { const p = at('home/roaming/config.json'), c = JSON.parse(fs.readFileSync(p)); f(c); fs.writeFileSync(p, JSON.stringify(c)); };
const results = []; const ok = (name, extra = '') => { results.push(name); console.log(`ok  ${name} ${extra}`); };

let failed = false;
try {
  await until('chrome', list, 15000);
  await open('https://steamloopback.host/index.html'); await open('https://steamloopback.host/shared.html'); await open('https://store.steampowered.com/app/1');
  const start = () => { app = spawn(EXE, ['--home', at('home'), '--steam', at('steam'), '--port', String(PORT), '--assume-running', '--updates-from', at('releases'), '--asf', at('asf')], { stdio: 'inherit' }); };
  start();

  const main = await attach((t) => t.url.endsWith('/index.html'));
  await until('theme css', async () => (await main.style('.app', 'color')) === 'rgb(1, 2, 3)');
  assert.equal(await main.style('.app', 'border-radius'), '8px');
  assert.match(await main.style('.app', 'background-image'), /steamloopback\.host\/steamthing\/Mill%20Theme\/sub\/i\.svg/);
  ok('Millennium theme: default patches, @import, url rebasing, root colors, slider');
  await until('theme js', async () => (await main.js('themeJs')) === 1); ok('theme script loaded through the junction, once');
  assert.equal(await main.js('typeof __stb + typeof __st + typeof __stp'), 'undefinedundefinedundefined'); ok('page world sees nothing of ours');

  await main.js(`(()=>{const w=window.open('about:blank','m','popup');w.document.title='Root Menu';w.document.body.innerHTML='<div class="app">m</div>';
    const f=window.open('about:blank','f','popup');f.document.title='Friends';f.document.documentElement.className='friendsui-container';f.document.body.innerHTML='<div class="friends">f</div>';window.pops=[w,f];return 0})()`);
  const pop = (i, s) => main.js(`getComputedStyle(pops[${i}].document.querySelector('${s}')).color`);
  await until('popup by title', async () => (await pop(0, '.app')) === 'rgb(1, 2, 3)');
  await until('popup by selector', async () => (await pop(1, '.friends')) === 'rgb(9, 9, 9)'); ok('about:blank popups matched by title and by selector');

  // A stalled SteamThing must never freeze Steam: while it is suspended, windows still open and run.
  const freeze = (verb) => execFileSync('powershell.exe', ['-NoProfile', '-Command', `$n=Add-Type -PassThru -Name N -Namespace W -MemberDefinition '[DllImport("ntdll.dll")] public static extern int Nt${verb}Process(IntPtr h);'; $r=$n::Nt${verb}Process((Get-Process -Id ${app.pid}).Handle); if($r -ne 0){exit 1}`]);
  freeze('Suspend');
  try { assert.equal(await main.js(`(()=>{const w=window.open('about:blank?createflags=2','late','width=300,height=200');w.document.write('<title>Root Menu</title><p class="app">x');w.document.close();window.pops.push(w);return w.document.title})()`), 'Root Menu'); }
  finally { freeze('Resume'); }
  await until('late popup styled', async () => (await pop(2, '.app')) === 'rgb(1, 2, 3)');
  ok('Steam keeps opening windows while SteamThing is stalled');

  const store = await attach((t) => t.url.includes('store.steampowered'));
  await until('store css', async () => (await store.style('body', 'color')) === 'rgb(7, 7, 7)');
  assert.match(await store.style('body', 'background-image'), /data:image\/svg/);
  assert.equal(await store.js('typeof themeJs'), 'undefined'); ok('store page: styled despite strict CSP, assets embedded, no theme scripts');
  await until('store plugin', async () => (await store.js('document.body.dataset.plugin')) === 'demo');
  assert.equal(await store.js('typeof __stb + typeof __stm'), 'undefinedundefined'); ok('store page: plugin content script runs, bridge hidden from the site');
  await store.cmd('Page.navigate', { url: 'https://store.steampowered.com/app/2' });
  await until('after navigation', async () => (await store.js('location.pathname')) === '/app/2' && (await store.style('body', 'color')) === 'rgb(7, 7, 7)' && (await store.js('document.body.dataset.plugin')) === 'demo'); ok('survives navigation');

  const shared = await attach((t) => t.url.endsWith('/shared.html'));
  await until('plugin', async () => (await shared.js('globalThis.demo')) === 1);
  await until('denied fetch', async () => /not listed/.test(await shared.js('globalThis.denied'))); ok('plugin storage works, undeclared host refused');
  assert.equal(await shared.js('joined'), 7); assert.equal(await shared.js('file'), 'hello'); assert.equal(await shared.js('lent'), 'k1'); ok('plugin: several files in one scope, its own files by address, a setting borrowed from another plugin');
  const answers = await shared.js('burst(60)');
  assert.equal(answers.length, 60); assert.ok(!answers.some((a) => /too many/.test(a)), 'none refused'); 
  // 16 requests run at once; one that is hung up on may call again before its last call is seen to end.
  assert.ok(busiest > 1 && busiest <= 32, `${busiest} at once`); ok('many plugin requests at once wait in line', `${busiest} at a time, ${calls} calls`);
  await main.js(`document.querySelector('html>link[href*=steamthing-sheets]').dataset.kept=1`);
  const movie = at('steam/config/uioverrides/movies/bigpicture_startup.webm');
  assert.equal(fs.readFileSync(movie, 'utf8'), 'a film'); ok('plugin start-up movie is put in place');
  put('home/roaming/plugins/demo/hello.txt', 'changed'); await until('changed plugin file', async () => (await shared.js('globalThis.file')) === 'changed'); ok('plugin restarts when any of its files changes');
  assert.equal(await main.js(`document.querySelectorAll('html>link[data-kept]').length`), 1); ok('a change that does not touch the styling of a window leaves it alone');
  assert.equal(await shared.js('size'), 'M'); config((c) => { c.options['plugin:demo'] = { size: 'S' }; });
  await until('changed setting', async () => (await shared.js('globalThis.size')) === 'S' && (await shared.js('globalThis.demo')) === 1); ok('plugin settings: default, then restarted with the new value');
  await shared.js(`__stm(JSON.stringify({p:'demo',i:9,m:'storage.set',a:'stolen'}));__stm(JSON.stringify({p:'demo',i:9,m:'storage.set',a:'stolen',k:'guess'}));0`); await sleep(200);
  assert.equal(fs.readFileSync(at('home/local/storage/demo.json'), 'utf8'), '{"n":1}'); ok('bridge calls without the document secret are ignored');

  assert.equal(await main.js("document.querySelectorAll('html>link[href*=steamthing-sheets]').length"), 1);
  blockSheets = true; await open('https://steamloopback.host/index.html?fallback'); const fb = await attach((t) => t.url.endsWith('?fallback'));
  await until('fallback', async () => (await fb.style('.app', 'color')) === 'rgb(1, 2, 3)' && (await fb.js('document.adoptedStyleSheets.length')) === 1); blockSheets = false; ok('falls back to direct CSS when linked sheets cannot load');
  const lat = [];
  for (let i = 0; i < 5; i++) {
    const t = performance.now(); fs.writeFileSync(at(T + 'root.css'), `:root{--c:rgb(${i}, 50, 60)}`);
    await until('hot reload', async () => (await main.style('.app', 'color')) === `rgb(${i}, 50, 60)`); lat.push(performance.now() - t); await sleep(120);
  }
  ok('hot reload on save', `${Math.max(...lat).toFixed(0)} ms worst of 5`);
  config((c) => { c.options = { 'Mill Theme': { Big: 'yes', Radius: '3' } }; });
  await until('options', async () => (await main.style('.app', 'font-size')) === '40px' && (await main.style('.app', 'border-radius')) === '3px'); ok('theme options apply live');
  // The options above also reset the plugin's; one that is cut off while starting has no cleanup to run.
  await until('plugin settled', async () => (await shared.js('globalThis.ready')) === 'M');
  app.kill(); await sleep(200); config((c) => { c.themes = []; c.plugins = []; }); start();
  await until('leftovers removed', async () => (await main.style('.app', 'font-size')) !== '40px' && (await main.style('.app', 'color')) !== 'rgb(4, 50, 60)' && (await store.style('body', 'color')) !== 'rgb(7, 7, 7)');
  await until('old plugin stopped', async () => (await shared.js('globalThis.demo')) === 'stopped'); ok('restart while Steam stays open: disabled theme and plugin are cleaned up');
  await shared.js('globalThis.__stp={keep(){},run(){throw 1}};0');
  config((c) => { c.plugins = ['demo']; }); await until('plugin back', async () => (await shared.js('globalThis.demo')) === 1); ok('a window still holding the helper of an older version gets the new one');
  config((c) => { c.themes = ['Decky']; c.options = { Decky: { Mode: 'B' } }; });
  await until('decky', async () => (await main.style('.app', 'padding-top')) === '12px' && (await main.style('.app', 'margin-top')) === '5px' && (await main.style('.app', 'color')) !== 'rgb(4, 50, 60)');
  ok('CSS Loader theme: tabs, variables, patches, class translation; old theme fully removed');

  // Steam has one window of this name; the fallback page above must not pass for a second one.
  await fb.js(`document.title='Fallback'`);
  await main.js(`(()=>{const d=window.open('about:blank','logo','popup').document;d.title='Steam Root Menu';d.body.innerHTML='<div><div role="menuitem" class="mi">Settings</div><hr><div role="menuitem" class="mi">Exit</div></div>'})()`);
  const logo = await attach((t) => t.title === 'Steam Root Menu');
  const entries = () => logo.js(`[...document.querySelectorAll('[role=menuitem]')].map((e) => e.textContent + ':' + e.className).join()`);
  await until('entry in the logo menu', async () => (await entries()) === 'Settings:mi,SteamThing:mi,Exit:mi');
  await logo.js(`document.querySelector('div').innerHTML='<div role="menuitem" class="mi">Settings</div><hr><div role="menuitem" class="mi">Exit</div>'`);
  await until('entry after Steam redraws the menu', async () => (await entries()) === 'Settings:mi,SteamThing:mi,Exit:mi');
  const panels = () => main.js(`[...document.body.children].filter((e) => getComputedStyle(e).zIndex === '2147483647').length`);
  await logo.js(`document.getElementById('steamthing-menu-item').click()`);
  await until('panel from the logo menu', async () => (await panels()) === 1); ok('Steam logo menu gets a SteamThing entry that opens the settings in the main window');
  const storeView = (js = 'shown') => main.js(`MainWindowBrowserManager.m_browser.${js}`), escape = async () => { for (const type of ['keyDown', 'keyUp']) await main.cmd('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); };
  const reopen = async () => { await logo.js(`document.getElementById('steamthing-menu-item').click()`); await until('store hidden', async () => (await storeView()) === false); };
  await until('store hidden', async () => (await storeView()) === false); await storeView('SetVisible(true)'); assert.equal(await storeView(), false);
  await escape(); await until('store back', async () => (await storeView()) === true); ok('the store makes room for the settings and comes back afterwards');
  await reopen(); await storeView('SetVisible(false)'); await escape(); await until('panel closed', async () => (await panels()) === 0); await sleep(100); assert.equal(await storeView(), false);
  await storeView('SetVisible(true)'); assert.equal(await storeView(), true); ok('the store stays away if Steam left it meanwhile, and obeys Steam again');
  await reopen();

  // --- the game idler: only with ArchiSteamFarm on the PC
  const redraw = () => logo.js(`document.querySelector('div').innerHTML='<div role="menuitem" class="mi">Settings</div><hr><div role="menuitem" class="mi">Exit</div>'`);
  await sleep(300); assert.equal(await entries(), 'Settings:mi,SteamThing:mi,Exit:mi'); ok('no idler in the logo menu without ArchiSteamFarm');
  const asf = buildAsf(at('asf'), ASF_PORT);
  await redraw(); await until('idler entry', async () => (await entries()) === 'Settings:mi,SteamThing:mi,Idle a game:mi,Exit:mi'); ok('with ArchiSteamFarm the idler appears right below SteamThing');
  await main.cmd('DOM.enable');
  const tree = async () => { await main.cmd('DOM.getDocument'); return (await main.cmd('DOM.getFlattenedDocument', { depth: -1, pierce: true })).result.nodes; };
  const attrOf = (n, k) => { const i = n.attributes?.indexOf(k) ?? -1; return i < 0 ? null : n.attributes[i + 1]; };
  const texts = async (tag) => { const all = await tree(); return all.filter((n) => n.nodeName === tag).map((n) => all.filter((t) => t.parentId === n.nodeId && t.nodeName === '#text').map((t) => t.nodeValue).join('')); };
  const press = async (find) => {
    const node = await until('button', async () => { const all = await tree(); return all.find((n) => n.nodeName === 'BUTTON' && find(n, all)); });
    const q = (await main.cmd('DOM.getBoxModel', { nodeId: node.nodeId })).result.model.content;
    for (const type of ['mousePressed', 'mouseReleased']) await main.cmd('Input.dispatchMouseEvent', { type, x: q[0] + 8, y: q[1] + 8, button: 'left', clickCount: 1 });
  };
  const pick = (name) => press((n) => attrOf(n, 'title') === name), isStop = (n, all) => all.some((t) => t.parentId === n.nodeId && t.nodeValue === 'Stop');
  const says = async (text) => { const seen = []; try { await until(text, async () => { const now = [...await texts('B'), ...await texts('SMALL')].join(' / '); if (seen.at(-1) !== now) seen.push(now); return (await texts('B')).includes(text); }, 12000); } catch (e) { throw new Error(`${e.message}; the picker said: ${seen.join(' -> ')}`); } };
  await logo.js(`document.getElementById('steamthing-idler-item').click()`);
  await until('games', async () => (await tree()).filter((n) => n.nodeName === 'BUTTON').map((n) => attrOf(n, 'title')).filter(Boolean).join() === 'Newer,Older'); ok('idler lists owned games, last played first, without hidden, lent and other apps');
  if (process.env.SHOT_IDLER) fs.writeFileSync(process.env.SHOT_IDLER, Buffer.from((await main.cmd('Page.captureScreenshot')).result.data, 'base64'));
  assert.equal(asf.alive(), false); await pick('Older'); await says('Starting Older'); await says('Idling Older');
  // The stand-in turns to its own game a while after signing in, as the real one does.
  assert.equal(asf.state().playing, 10); assert.ok(asf.state().args.includes('--service')); ok('a click starts ArchiSteamFarm unseen and the chosen game wins over the one in its settings');
  await until('label', async () => /Idling Older:mi/.test(await entries()));
  await pick('Newer'); await says('Idling Newer'); assert.equal(asf.state().playing, 20); ok('another click switches the game');
  await press(isStop); await until('stopped', async () => !asf.alive(), 10000); await until('label', async () => /Idle a game:mi/.test(await entries())); ok('Stop ends the ArchiSteamFarm it started');
  await asf.start(); await until('signed in', () => asf.state().playing === asf.OWN_GAME, 15000);
  await pick('Older'); await says('Idling Older'); assert.equal(asf.state().playing, 10);
  await press(isStop); await until('own game again', () => asf.state().playing === asf.OWN_GAME); assert.equal(asf.alive(), true); ok('Stop hands an ArchiSteamFarm of the user back to its own settings');
  // Until the picker shows that it has stopped, it takes no clicks.
  await says('Nothing is idling'); await asf.need('sign in'); await pick('Older'); await until('advice', async () => (await texts('SMALL')).some((t) => /sign in again/.test(t))); ok('says what to do when ArchiSteamFarm lost its sign-in');
  // Its outer program closes a moment later, and on Windows Node's own retries do not wait for that.
  await asf.exit(); await until('stand-in closed', async () => { try { fs.rmSync(at('asf/ArchiSteamFarm.exe'), { force: true }); return true; } catch { return false; } }, 5000);
  await redraw(); await until('entry gone', async () => (await entries()) === 'Settings:mi,SteamThing:mi,Exit:mi'); ok('the idler leaves the menu with ArchiSteamFarm');
  assert.deepEqual(await texts('H1'), ['Idle a game']); await logo.js(`document.getElementById('steamthing-menu-item').click()`);
  await until('panel instead of idler', async () => (await texts('H1')).join() === 'SteamThing'); assert.equal(await storeView(), false); ok('settings and idler take each other\'s place');

  const key = (type) => main.cmd('Input.dispatchKeyEvent', { type, modifiers: 10, key: 'K', code: 'KeyK', windowsVirtualKeyCode: 75 });
  await key('keyDown'); await key('keyUp'); await until('panel closed', async () => (await panels()) === 0);
  await key('keyDown'); await key('keyUp'); await sleep(400);
  await main.cmd('DOM.getDocument');
  const nodes = (await main.cmd('DOM.getFlattenedDocument', { depth: -1, pierce: true })).result.nodes;
  const attr = (n, k) => { const i = n.attributes?.indexOf(k) ?? -1; return i < 0 ? null : n.attributes[i + 1]; };
  assert.equal(nodes.filter((n) => n.nodeName === 'H1').length, 1, 'only one panel, although SteamThing was restarted');
  const box = nodes.find((n) => n.nodeName === 'INPUT' && attr(n, 'aria-label') === 'Demo'); assert.ok(box, 'panel lists plugin');
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, Buffer.from((await main.cmd('Page.captureScreenshot')).result.data, 'base64'));
  const click = async (node) => {
    const q = (await main.cmd('DOM.getBoxModel', { nodeId: node.nodeId })).result.model.content;
    for (const type of ['mousePressed', 'mouseReleased']) await main.cmd('Input.dispatchMouseEvent', { type, x: q[0] + 6, y: q[1] + 6, button: 'left', clickCount: 1 });
  };
  // Before the plugin below, because the panel draws itself again after that one.
  const updates = nodes.find((n) => n.nodeName === 'INPUT' && nodes.find((p) => p.nodeId === n.parentId)?.nodeName === 'LABEL'), saved = () => JSON.parse(fs.readFileSync(at('home/roaming/config.json'))).manual_updates;
  assert.equal(saved(), undefined); await click(updates); await until('updates off', async () => saved() === true);
  await click(updates); await until('updates on', async () => saved() === undefined); ok('automatic updates can be turned off and on in the panel');
  const label = nodes.find((n) => n.nodeName === '#text' && n.nodeValue === 'Plugins' && nodes.find((p) => p.nodeId === n.parentId)?.nodeName === 'BUTTON');
  await click(nodes.find((n) => n.nodeId === label.parentId));
  await click(box);
  await until('plugin stopped', async () => (await shared.js('globalThis.demo')) === 'stopped');
  assert.deepEqual(JSON.parse(fs.readFileSync(at('home/roaming/config.json'))).plugins, []); assert.ok(!fs.existsSync(movie), 'start-up movie removed'); ok('settings panel opens with Ctrl+Shift+K and disables a plugin, whose cleanup runs');

  const ps = (c) => execFileSync('powershell', ['-NoProfile', '-Command', c]).toString().trim();
  const stat = () => JSON.parse(ps(`$p=Get-Process -Id ${app.pid};@{ws=$p.WorkingSet64;priv=$p.PrivateMemorySize64;cpu=$p.TotalProcessorTime.TotalMilliseconds;th=$p.Threads.Count}|ConvertTo-Json`));
  const a = stat(); await sleep(6500); const b = stat();
  assert.ok(!/disconnected/.test(fs.readFileSync(at('home/local/log.txt'), 'utf8'))); ok('connection survives being idle');
  console.log(`idle: working set ${(b.ws / 1048576).toFixed(1)} MB, private ${(b.priv / 1048576).toFixed(1)} MB, ${b.th} threads, CPU while idle: ${b.cpu - a.cpu} ms, total CPU ${b.cpu} ms; exe ${(fs.statSync(EXE).size / 1024).toFixed(0)} KB`);
} catch (e) { failed = true; console.error('FAILED', e.message); console.error('SteamThing is', !app ? 'not started yet' : app.exitCode === null ? 'running' : `gone, code ${app.exitCode}`); console.error((await list().catch(() => [])).map((t) => `${t.type} ${t.title} ${t.url}`).join('\n')); }
finally {
  const log = at('home/local/log.txt'); if (fs.existsSync(log)) console.log('--- log\n' + fs.readFileSync(log, 'utf8').slice(0, 3000));
  // The next run cannot open its debugging port while this Chrome still holds it.
  const gone = (p) => p && p.exitCode === null && p.signalCode === null ? new Promise((r) => { p.once('exit', r); p.kill(); }) : null;
  await fetch(`http://127.0.0.1:${ASF_PORT}/Api/ASF/Exit`, { method: 'POST' }).catch(() => {});
  await Promise.all([gone(app), gone(chrome)]); server.close(); server.closeAllConnections(); site.close();
  await sleep(500);
  // Unlink the junction before the recursive delete.
  for (const l of ['steamthing', 'steamthing-sheets', 'steamthing-plugins']) try { fs.rmdirSync(at('steam/steamui', l)); } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}
console.log(failed ? 'e2e failed' : `all ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
