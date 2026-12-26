// The side rail, in headless Chrome: node tests/mica-rail.mjs [folder for pictures]
import assert from 'node:assert/strict'; import test, { after, before } from 'node:test'; import { open, read, wait } from './headless.mjs';
// A stand-in for Steam: its history, games, friends, downloads, and the bar with the menus, inside something that shifts it.
const page = `<!doctype html><style>${['css/colors.css', 'css/frame.css', 'css/glass.css'].map(read).join('')}
body { margin: 0; height: 100vh; background: #000 } #shift { transform: translate(120px, 9px); width: 300px }</style>
<body><div id="shift"><div class="steamdesktop_SuperNavBar"><div class="supernav_SuperNav"><svg><path d="M9.75467 6.5L5"/></svg><svg><path d="M9.75467 6.5L5"/></svg><div>Store</div><div>Library</div><div>Community</div><div>Me</div></div></div></div><script>
window.observers = 0; window.MutationObserver = class { constructor() { observers++; } observe() {} disconnect() {} };
window.timers = 0; const later = window.setTimeout; window.setTimeout = (f, ms, ...a) => { timers++; return later(f, ms, ...a); };
window.done = []; const list = () => { const subs = new Set(); return { subs, Register(f) { subs.add(f); return { Unregister: () => subs.delete(f) }; }, native(f) { subs.add(f); return { unregister: () => subs.delete(f) }; }, send(v) { for (const f of subs) f(v); } }; };
window.sessions = list(); window.downloads = list(); window.persona = list(); window.playing = list(); window.routes = new Set();
const app = (appid, rt_last_time_played, installed = true) => ({ appid, display_name: 'Game ' + appid, rt_last_time_played, installed, GetGameID: () => 'id' + appid });
window.library = [app(1, 10), app(2, 90), app(3, 50), app(4, 99, false), app(5, 0), ...[6, 7, 8, 9, 10].map((n) => app(n, n))];
window.friends = [{ display_name: 'Ada', persona: {} }, { display_name: 'Bo', persona: {} }];
const move = (path, state, how = 'push') => { hist.location = { pathname: path, state }; done.push(how + ' ' + path); for (const f of routes) f(); };
window.hist = { location: { pathname: '/library/home' }, push: (p) => move(p), goBack: () => done.push('back'), goForward: () => done.push('forward'), listen(f) { routes.add(f); return () => routes.delete(f); } };
window.browse = (strURL) => move('/browser/', { strURL });
window.opener = {
  MainWindowBrowserManager: { m_history: hist, m_URL: '', ActivateTab: (t) => browse(t === 'store' ? 'https://store.steampowered.com/' : 'https://steamcommunity.com/'), ShowURL: browse },
  collectionStore: { localGamesCollection: { get allApps() { return library; } } }, SteamUIStore: { RunningApps: [] },
  appStore: { GetIconURLForApp: (a) => a.appid === 3 ? null : 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="hsl(' + a.appid * 47 + ' 60% 45%)"/></svg>'), GetAppOverviewByAppID: (id) => library.find((a) => a.appid === id) },
  g_FriendsUIApp: { FriendStore: { get online_friends() { return friends; }, AddPersonaStateChangedCallback: (f) => persona.Register(f), AddPlayerGameChangedCallback: (f) => playing.Register(f) } },
  SteamClient: { URL: { ExecuteSteamURL: (u) => done.push(u) }, Apps: { RunGame: (...a) => done.push('run ' + a.join()) }, GameSessions: { RegisterForAppLifetimeNotifications: (f) => sessions.native(f) },
    Downloads: { RegisterForDownloadOverview: (f) => downloads.native(f), EnableAllDownloads: (on, id) => done.push('downloads ' + on + ' ' + id) } },
};
window.menus = [...document.querySelectorAll('.supernav_SuperNav > div')];
for (const m of menus) for (const type of ['mouseover', 'mouseout']) m.addEventListener(type, () => { const r = m.getBoundingClientRect(); done.push(type + ' ' + m.textContent + ' ' + Math.round(r.x) + ',' + Math.round(r.bottom)); });
${read('rail.js')}</script>`;
let chrome;
before(async () => { chrome = await open({ port: 9735, page, answer: async () => false, out: process.argv[2] }); });
after(() => chrome?.close());

const at = () => chrome.js("document.querySelector('#mica-rail [aria-current]')?.dataset.page");
const did = async (what) => { await chrome.js(`done.length = 0; ${what}`); return chrome.js('done'); };
const b = (name) => `document.querySelector('#mica-rail [data-page="${name}"]')`;
const point = async (name) => { const [x, y] = await chrome.js(`(() => { const r = ${b(name)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`); await chrome.move(x, y); };
const rightClick = (name) => did(`${b(name)}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
const shownGames = () => chrome.js("[...document.querySelectorAll('#mica-games button')].map((b) => b.dataset.page + (b.hasAttribute('data-running') ? '!' : '')).join()");

test('the current page is marked, the most specific one', async () => {
  assert.equal(await at(), 'library');
  for (const [go, expected] of [["hist.push('/library/collections')", 'collections'], ["browse('https://store.steampowered.com/app/1/')", 'store'], ["browse('https://steamcommunity.com/market/')", 'market'], ["browse('https://steamcommunity.com/id/me/home/')", 'activity'],
    ["browse('https://steamcommunity.com/discussions/')", 'community'], ["hist.push('/library/downloads')", 'downloads'], ["hist.push('/library/app/2')", '2'], ["hist.push('/library/app/77')", 'library']]) { await chrome.js(go); assert.equal(await at(), expected, go); }
});
test('it stays still while the page changes', async () => {
  await wait(300);
  const quiet = await chrome.js(`(async () => { const before = timers; for (let i = 0; i < 500; i++) document.body.append(document.createElement('i')); document.querySelectorAll('i').forEach((e) => e.remove()); await new Promise((r) => later(r, 400)); return [observers, timers - before]; })()`);
  assert.deepEqual(quiet, [0, 0]);
});
test('it lists the installed games played last, and opens and starts them', async () => {
  assert.equal(await shownGames(), '2,3,1,10,9,8');
  assert.equal(await chrome.js(`${b(3)}.textContent + ${b(2)}.querySelectorAll('img').length`), 'G1');
  assert.deepEqual(await did(`${b(2)}.click()`), ['push /library/app/2']);
  assert.deepEqual(await did(`${b(2)}.click(); ${b(2)}.dispatchEvent(new MouseEvent('dblclick'))`), ['run id2,,-1,500'], 'a second click does not fill the history');
});
test('a running game comes first with a mark, and stays first when it ends', async () => {
  await chrome.js('sessions.send({ unAppID: 8, bRunning: true })');
  assert.equal(await shownGames(), '8!,2,3,1,10,9');
  assert.deepEqual(await did(`${b(8)}.dispatchEvent(new MouseEvent('dblclick'))`), []);
  await chrome.shot('rail');
  await chrome.js('sessions.send({ unAppID: 8, bRunning: false })');
  assert.equal(await shownGames(), '8,2,3,1,10,9');
});
test("Steam's own menus open next to their button", async () => {
  const top = await chrome.js(`Math.round(${b('community')}.getBoundingClientRect().top)`), right = await chrome.js(`Math.round(${b('community')}.getBoundingClientRect().right)`);
  assert.deepEqual(await rightClick('community'), [`mouseover Community ${right + 6},${top}`]);
  await chrome.js('done.length = 0'); await point('store'); await chrome.until(() => chrome.js('done.length'), 1);
  assert.match((await chrome.js('done'))[0], /^mouseover Store/);
  assert.equal(await chrome.js(`${b('store')}.title`), '', 'a hint would cover the menu');
  await chrome.js('done.length = 0'); await point('collections'); await chrome.until(() => chrome.js('done.length'), 1);
  assert.match((await chrome.js('done'))[0], /^mouseout Store/);
  assert.deepEqual(await rightClick('market'), []);
  await point('activity'); await point('friends'); await chrome.js('done.length = 0'); await wait(500);
  assert.deepEqual(await chrome.js('done'), [], 'passing over a button opens nothing');
});
test('friends: how many are online and who plays', async () => {
  const badge = () => chrome.js("(() => { const e = document.querySelector('#mica-rail b'); return e.textContent + (e.hasAttribute('data-playing') ? '!' : ''); })()");
  assert.equal(await badge(), '2');
  await chrome.js("friends.push({ display_name: 'Cy', current_game_name: 'Chess', persona: { is_ingame: true } }); for (let i = 0; i < 50; i++) persona.send({})");
  await chrome.until(badge, '3!');
  await point('store'); await point('friends');
  assert.equal(await chrome.js(`${b('friends')}.title`), '3 online\nCy: Chess');
  assert.deepEqual(await did(`${b('friends')}.click()`), ['steam://open/friends']);
  await chrome.js('friends.length = 0; persona.send({})'); await chrome.until(badge, '');
});
test('downloads: a ring, and the right button pauses and resumes', async () => {
  const ring = () => chrome.js(`${b('downloads')}.dataset.download + ' ' + ${b('downloads')}.style.getPropertyValue('--done')`);
  assert.deepEqual(await rightClick('downloads'), []);
  await chrome.js("window.load = (o) => downloads.send({ remote_client_id: '0', update_appid: 3, paused: false, overall_percent_complete: 41.7, overall_estimated_time_remaining_sec: 130, ...o }); load(); load({ remote_client_id: '9', overall_percent_complete: 1 })");
  assert.equal(await ring(), 'on 42%');
  await point('store'); await point('downloads');
  assert.equal(await chrome.js(`${b('downloads')}.title`), 'Game 3: 42%\n3 min left\nRight-click to pause');
  await chrome.shot('download');
  assert.deepEqual(await rightClick('downloads'), ['downloads false 0']);
  await chrome.js('load({ paused: true })'); assert.equal(await ring(), 'paused 42%');
  assert.deepEqual(await rightClick('downloads'), ['downloads true 0']);
  await chrome.js("library.push({ appid: 11, display_name: 'New', rt_last_time_played: 1000, installed: true }); load({ update_appid: 0 })");
  assert.equal((await ring()).split(' ')[0], 'undefined');
  assert.equal(await shownGames(), '8,11,2,3,1,10', 'a finished download may have brought a game');
});
test('back, and forward with the right button', async () => {
  assert.deepEqual(await did("document.querySelector('#mica-back').click(); document.querySelector('#mica-back').dispatchEvent(new MouseEvent('contextmenu', { cancelable: true }))"), ['back', 'forward']);
});
test('a new copy takes over and gives every event back', async () => {
  const counts = "[routes.size, ...[sessions, downloads, persona, playing].map((l) => l.subs.size)].join()";
  assert.equal(await chrome.js(counts), '1,1,1,1,1');
  await chrome.js(`(() => { const s = document.createElement('script'); s.textContent = '{' + ${JSON.stringify(read('rail.js')).replace(/</g, '\\u003c')} + '}'; document.body.append(s); })()`);
  assert.equal(await chrome.js(counts), '1,1,1,1,1'); assert.equal(await chrome.js("document.querySelectorAll('#mica-rail').length"), 1);
  await chrome.js("delete opener.g_FriendsUIApp; opener.SteamClient.GameSessions = undefined; { const s = document.createElement('script'); s.textContent = '{' + document.scripts[document.scripts.length - 1].textContent.slice(1, -1) + '}'; document.body.append(s); }");
  assert.equal(await chrome.js(counts), '1,0,1,0,0', 'what is left still works');
  await chrome.js('micaRail.abort()'); assert.equal(await chrome.js(counts), '0,0,0,0,0');
});
