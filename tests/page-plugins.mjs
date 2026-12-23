// The small plugins on a made-up game page, in headless Chrome: node tests/page-plugins.mjs
import fs from 'node:fs'; import assert from 'node:assert/strict'; import test, { after, before } from 'node:test'; import { open } from './headless.mjs';
const source = (id) => fs.readFileSync(new URL(`../plugins/${id}/main.js`, import.meta.url), 'utf8').replaceAll('</script', '<\\/script');
const PAGES = ['game-info', 'steamgriddb', 'trailers-times'], IDS = [...PAGES, 'store-prices'];
// Counts what is watching or waiting, and answers instead of the network. Pictures from outside are refused by the page itself.
const page = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="img-src 'self' data:"><title>Steam</title><body><div id="main"></div><div id="menus"></div><script>
const live = { watching: new Set(), timers: new Set() };
window.MutationObserver = class extends MutationObserver { observe(...a) { live.watching.add(this); super.observe(...a); } disconnect() { live.watching.delete(this); super.disconnect(); } };
const later = window.setTimeout, never = window.clearTimeout;
window.setTimeout = (f, ms, ...a) => { const id = later(() => { live.timers.delete(id); f(...a); }, ms); live.timers.add(id); return id; };
window.clearTimeout = (id) => { live.timers.delete(id); never(id); };
const web = window.fetch; window.fetch = (url, options) => (String(url).includes('steamstatic') ? Promise.reject(new Error('no network')) : web(url, options));
const hist = { location: { pathname: '/library/home' }, subs: new Set(), listen(f) { this.subs.add(f); return () => this.subs.delete(f); }, go(p) { this.location = { pathname: p }; for (const f of this.subs) f(this.location, 'PUSH'); } };
const mine = { BrowserWindow: window, History: hist }, games = new Set(), asked = [];
const steam = { SteamUIStore: { WindowStore: { SteamUIWindows: [{ BrowserWindow: {} }, mine] } }, MainWindowBrowserManager: { ShowURL() {} },
  appStore: { GetAppOverviewByAppID: (appid) => ({ appid, display_name: 'Game ' + appid, review_percentage_with_bombs: appid % 100, minutes_playtime_forever: 60 }) },
  SteamClient: { System: {}, Apps: {}, GameSessions: { RegisterForAppLifetimeNotifications(f) { games.add(f); return { unregister: () => games.delete(f) }; } } } };
const reply = (url) => {
  const app = /appids=(\\d+)/.exec(url)?.[1];
  if (app) return { [app]: { data: { movies: [1, 2].map((n) => ({ name: 'Trailer ' + n, thumbnail: 'https://a.steamstatic.com/' + n + '.jpg', dash_h264: 'https://a.steamstatic.com/' + n + '.mpd' })) } } };
  if (url.includes('oauth2')) return { access_token: 'T' };
  if (url.includes('external_games')) return [{ game: 1 }];
  if (url.includes('time_to_beats')) return [{ hastily: 3600, normally: 7200, completely: 36000 }];
  if (url.endsWith('/stores')) return [{ storeID: '7', storeName: 'GOG' }];
  if (url.includes('steamAppID')) return [{ gameID: '9' }];
  return { cheapestPriceEver: { price: '2.50', date: 1700000000 }, deals: [{ storeID: '7', dealID: 'd', price: '4.99' }] };
};
const kept = {}, saves = {}, running = {}, settings = { links: 'Yes', trailers: 'Yes', times: 'Yes', client_id: 'a', client_secret: 'b', key: 'k', animated: 'No' };
const api = (id) => ({ settings, steam: async () => steam, log() {}, storage: { get: async () => kept[id] ?? null, set: async (v) => { saves[id] = (saves[id] ?? 0) + 1; kept[id] = JSON.parse(JSON.stringify(v)); } },
  fetch: async (url) => { asked.push(url); await new Promise((r) => later(r, 30)); return { ok: true, status: 200, json: async () => reply(url) }; } });
const plugins = { ${IDS.map((id) => `'${id}': async (steamthing) => {${source(id)}\n}`).join(',\n')} };
const start = async (id) => { running[id] = await plugins[id](api(id)); };
const stop = (...ids) => ids.forEach((id) => { running[id]?.(); delete running[id]; });
const draw = (n = 0) => { main.innerHTML = '<div class="appdetailsheader_Container" data-n="' + n + '"></div><div class="appdetailsplaysection_MenuButtonContainer"><button id="gear">Gear</button></div><div class="appdetailsoverview_RightColumn"><p>Friends</p></div>'; };
const openMenu = () => { menus.innerHTML = '<div class="basiclibrary_LibraryContextMenu"><div role="menuitem" class="item">Manage</div><div role="menuitem" class="item">Properties...</div></div>'; };
const home = () => { main.innerHTML = '<div id="covers"></div>'; hist.go('/library/home'); };
const state = () => ({ info: document.querySelector('.appdetailsheader_Container > #game-info')?.innerText ?? '', art: !!document.querySelector('.appdetailsheader_Container > #steamgriddb-open'), media: document.querySelector('.appdetailsoverview_RightColumn')?.firstElementChild?.id === 'steamthing-media' ? document.getElementById('steamthing-media').shadowRoot?.querySelectorAll('section').length ?? 0 : -1 });
</script>`;
const DRAWN_MS = 250, LOADED_MS = 60000;
let chrome, js, until;
before(async () => {
  chrome = await open({ port: 9715, page, answer: async () => false }); js = chrome.js;
  until = async (code, expected) => assert.deepEqual(await js(`(async () => { const want = ${JSON.stringify(JSON.stringify(expected))}; let now; for (let i = 0; i < 80; i++) { now = ${code}; if (JSON.stringify(now) === want) break; await new Promise((r) => later(r, 50)); } return now; })()`), expected);
  for (const end = Date.now() + LOADED_MS; Date.now() < end && await js('typeof state') !== 'function';) await new Promise((r) => setTimeout(r, 100));
});
after(() => chrome?.close());
// On the page's own clock: whatever a plugin does within this time has then been done, however busy the processor is.
const wait = (ms) => js(`new Promise((r) => later(() => r(1), ${ms}))`);
const quiet = async () => { const now = await js('({ watching: live.watching.size, timers: live.timers.size, listening: hist.subs.size, games: games.size })'); return JSON.stringify(now); };
const NOTHING = JSON.stringify({ watching: 0, timers: 0, listening: 0, games: 0 });
const left = () => js(`document.querySelectorAll('#game-info, #steamgriddb-open, #steamgriddb-item, #steamgriddb-dialog, #steamthing-media, #steamthing-theatre, #steamthing-prices, head > style').length`);

test('a page that is drawn late, drawn again or changed for another game gets its extras', async () => {
  // The desktop window has a menu entry for the artwork, Big Picture a button.
  await js(`(async () => { document.title = 'Steam Big Picture Mode'; await start('steamgriddb'); document.title = 'Steam'; await start('game-info'); await start('trailers-times'); })()`);
  await js(`hist.go('/library/app/42')`); await wait(DRAWN_MS);
  await js('draw()'); await until('state()', { info: '42% positive\nHow long to beat\nPCGamingWiki\nSteamDB', art: true, media: 2 });
  await js('draw(1)'); await until('state()', { info: '42% positive\nHow long to beat\nPCGamingWiki\nSteamDB', art: true, media: 2 });
  await js(`hist.go('/library/app/77/achievements'); draw(2)`); await until('state()', { info: '77% positive\nHow long to beat\nPCGamingWiki\nSteamDB', art: true, media: 2 });
});
test('nothing watches the window on any other page', async () => {
  assert.equal(await js('live.watching.size'), 3);
  await js('home()'); await wait(DRAWN_MS);
  await js(`covers.append(...Array.from({ length: 50 }, () => document.createElement('i')))`); await wait(DRAWN_MS);
  assert.equal(await quiet(), JSON.stringify({ watching: 0, timers: 0, listening: 3, games: 0 }));
  assert.equal(await js(`!!document.getElementById('steamthing-media')`), false);
});
test('games that are only passed on the way are not asked about, and answers are kept', async () => {
  await js('asked.length = 0; for (const id in saves) delete saves[id]');
  await js(`(async () => { for (let app = 100; app < 105; app++) { hist.go('/library/app/' + app); draw(); await new Promise((r) => later(r, 180)); } })()`);
  await until('state().media', 2);
  assert.deepEqual(await js(`asked.map((u) => /appids=(\\d+)/.exec(u)?.[1]).filter(Boolean)`), ['104']);
  assert.equal(await js(`saves['trailers-times']`), 1);
  await js(`home(); asked.length = 0; hist.go('/library/app/104'); draw()`); await until('state().media', 2); assert.deepEqual(await js('asked'), []);
});
test('a trailer ends when a game starts and when its page is left', async () => {
  const play = () => js(`document.getElementById('steamthing-media').shadowRoot.querySelector('.main').click(); !!document.getElementById('steamthing-theatre')`), isOpen = () => js(`!!document.getElementById('steamthing-theatre')`);
  assert.equal(await play(), true);
  await js('for (const f of games) f({ unAppID: 104, bRunning: false })'); assert.equal(await isOpen(), true);
  await js('for (const f of games) f({ unAppID: 104, bRunning: true })'); assert.equal(await isOpen(), false); assert.equal(await js('games.size'), 0);
  await play(); await js('home()'); await wait(DRAWN_MS); assert.equal(await isOpen(), false);
});
test('switched off on an open page, the plugins leave nothing behind', async () => {
  await js(`hist.go('/library/app/104'); draw()`); await until('state().media', 2);
  await js(`stop(${PAGES.map((id) => `'${id}'`)})`); await wait(50);
  assert.equal(await quiet(), NOTHING); assert.equal(await left(), 0);
});
test('a window whose pages come late is waited for', async () => {
  await js(`mine.History = undefined; Promise.all([start('game-info'), start('trailers-times')])`); assert.equal(await js('state().info'), '');
  await js('mine.History = hist'); await until('[state().info.slice(0, 2), state().media]', ['4%', 2]);
  await js(`mine.History = undefined; stop('game-info', 'trailers-times'); start('game-info')`); await js(`stop('game-info'); mine.History = hist; 1`); assert.equal(await quiet(), NOTHING);
});
test('the menu entry for the artwork is there before the menu is drawn, and only under the gear', async () => {
  await js(`start('steamgriddb')`); assert.equal(await js('live.watching.size'), 0);
  const items = () => js(`[...document.querySelectorAll('[role=menuitem]')].map((e) => e.innerText)`);
  await js(`window.seen = new Promise((r) => requestAnimationFrame(() => r(!!document.getElementById('steamgriddb-item')))); gear.click(); openMenu()`); assert.equal(await js('seen'), true);
  assert.deepEqual(await items(), ['Manage', 'Change artwork...', 'Properties...']);
  await js('openMenu()'); assert.deepEqual(await items(), ['Manage', 'Change artwork...', 'Properties...']);
  await js(`main.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); openMenu()`); assert.deepEqual(await items(), ['Manage', 'Properties...']); assert.equal(await js('live.watching.size'), 0);
  await js(`gear.click(); openMenu(); 1`); await js(`document.getElementById('steamgriddb-item').click(); 1`);
  assert.equal(await js(`!!document.getElementById('steamgriddb-dialog')`), true); assert.equal(await js('live.watching.size'), 0);
  await js(`stop('steamgriddb')`); assert.equal(await quiet(), NOTHING); assert.equal(await left(), 0);
});
test('store prices ask for the shops once, and for a game once a day', async () => {
  const visit = async (app) => { await js(`asked.length = 0; history.replaceState(null, '', '/app/${app}/'); main.innerHTML = '<div id="game_area_purchase"></div>'; start('store-prices')`); await until(`/Best now/.test(document.getElementById('steamthing-prices').innerText)`, true); const seen = await js(`[asked.length, document.getElementById('steamthing-prices').innerText]`); await js(`stop('store-prices')`); return seen; };
  const [first, text] = await visit(1); assert.equal(first, 3); assert.match(text, /Lowest ever: \$2\.50/); assert.match(text, /Best now: \$4\.99 at GOG/);
  assert.equal((await visit(2))[0], 2); assert.match((await visit(1))[1], /at GOG/); assert.equal((await visit(1))[0], 0); assert.equal(await left(), 0);
});
