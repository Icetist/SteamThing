// A made-up Steam for the preview: well-known games, invented numbers. ?many makes it a library of 216 games.
// gameStarts(620) gives the screen to a game and gameEnds() takes it back; steamChanges() is Steam saying that something about a game changed.
const NOW = Math.floor(Date.now() / 1000), D = 86400;
const LIST = [[1245620, 'ELDEN RING', 3780, 0, 1, 1645660800], [413150, 'Stardew Valley', 11520, 0, 1, 1456444800], [105600, 'Terraria', 13536, 2, 1, 1305558000], [1091500, 'Cyberpunk 2077', 2940, 5, 1, 1607510000], [1145360, 'Hades', 2210, 9, 0, 1600300800], [367520, 'Hollow Knight', 1890, 14, 1, 1487894400], [292030, 'The Witcher 3: Wild Hunt', 6100, 21, 0, 1431907200], [1174180, 'Red Dead Redemption 2', 4300, 33, 0, 1575504000], [620, 'Portal 2', 900, 60, 0, 1303189200], [400, 'Portal', 240, 90, 0, 1191999600], [632360, 'Risk of Rain 2', 5100, 100, 0, 1597136400], [212680, 'FTL: Faster Than Light', 1400, 200, 0, 1347642000], [504230, 'Celeste', 700, 300, 0, 1516901000], [268910, 'Cuphead', 610, 400, 0, 1506639600], [588650, 'Dead Cells', 1200, 500, 0, 1533654000], [1086940, "Baldur's Gate 3", 0, -1, 0, 1691078400], [814380, 'Sekiro: Shadows Die Twice', 0, -1, 0, 1553180400], [1593500, 'God of War', 0, -1, 1, 1642176000], [1817070, "Marvel's Spider-Man Remastered", 0, -1, 0, 1660316400], [553850, 'HELLDIVERS 2', 480, 3, 0, 1707382800], [440, 'Team Fortress 2', 9000, 700, 0, 1191999600], [570, 'Dota 2', 20, 900, 0, 1373328000], [730, 'Counter-Strike 2', 45200, 1, 0, 1345572000], [252490, 'Rust', 60, 1000, 0, 1518091200], [22380, 'Fallout: New Vegas', 3000, 1100, 0, 1287471600]];
const TAGS = { 19: 'Action', 122: 'RPG', 492: 'Indie', 1695: 'Open World', 29482: 'Souls-like', 597: 'Casual', 21: 'Adventure', 9: 'Strategy' }, TAG_IDS = Object.keys(TAGS).map(Number);
// The games that fill the large library carry a number and the pictures of a real one, each under an address of its own.
const MANY = 216, COPY = 9000000, isCopy = (id) => id >= COPY;
if (location.search.includes('many')) for (let i = LIST.length, real = i; i < MANY; i++) { const [, name, minutes, days, , rt] = LIST[i % real]; LIST.push([COPY + i, `${name} ${Math.floor(i / real) + 1}`, i % 3 ? Math.round(minutes / (i % 7 + 1)) : 0, i % 3 ? Math.abs(days) + i * 4 : -1, i % 5 ? 0 : 1, rt + i * D]); }
const file = (id, f) => `https://shared.steamstatic.com/store_item_assets/steam/apps/${isCopy(id) ? `${LIST[(id - COPY) % 25][0]}/${f}?${id}` : `${id}/${f}`}`, copied = (o, f) => (isCopy(o.appid) ? [file(o.appid, f)] : []);
const apps = LIST.map(([appid, display_name, minutes_playtime_forever, days, installed, rt], i) => ({
  appid, display_name, sort_as: display_name.toLowerCase(), minutes_playtime_forever, minutes_playtime_last_two_weeks: days >= 0 && days < 14 ? Math.min(minutes_playtime_forever, 300 - days * 20) : 0, rt_last_time_played: days < 0 ? 0 : NOW - days * D - 3600, installed: !!installed, display_status: installed ? 11 : 9, status_percentage: 0,
  rt_original_release_date: rt, rt_steam_release_date: rt, rt_purchased_time: rt + 90 * D, review_percentage: 97 - (i % 60), metacritic_score: 95 - (i % 60), app_type: 1, store_tag: [TAG_IDS[i % 8], TAG_IDS[(i + 1) % 8], TAG_IDS[(i + 3) % 8], TAG_IDS[(i * 3) % 8]],
  BIsModOrShortcut: () => false, GetGameID: () => String(appid), BIsBorrowed: () => false,
}));
for (const a of apps) a.GetStoreTags = () => a.store_tag;
const byId = new Map(apps.map((a) => [a.appid, a])), favs = new Set([1245620, 413150, ...apps.slice(25).filter((_, i) => i % 9 === 0).map((a) => a.appid)]), hooks = [];
const icon = (i) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${i * 47} 45% 32%)"/><circle cx="32" cy="32" r="16" fill="hsl(${i * 47} 60% 70%)"/></svg>`)}`;
const NAMES = ['Elden Lord', 'First Steps', 'The Long Road', 'Collector', 'Against All Odds', 'Untouchable', 'Night Owl', 'Speed Demon', 'Well Read', 'Treasure Hunter'];
const reg = (list = []) => (fn) => { list.push(fn); return { unregister() { list.splice(list.indexOf(fn), 1); } }; }, changes = [];
const COLLECTIONS = [['favorite', 'Favorites', 0, 2], ['uc-gems', 'The Big Gems', 0, 12], ['uc-short', 'Short Ones', 8, 13], ['uc-valve', 'Valve Classics', 19, 25], ['uc-empty', 'Nothing Here', 0, 0]].map(([id, displayName, from, to]) => ({ id, displayName, visibleApps: apps.slice(from, to) }));
const node = { Navigate(p) { this.LocationPathName = p; console.log('navigate', p); }, NavigateToSteamWeb: (u) => console.log('web', u), LocationPathName: '/library/home', MenuStore: { GetOpenSideMenu: () => 0 }, VirtualKeyboardManager: { IsShowingVirtualKeyboard: { Value: false } }, ModalManager: { modals: [], ModalCountChangedCallbacks: { Register: () => ({ Unregister() {} }) } }, History: { listen: () => () => {} } };
Object.assign(window, {
  SystemPowerStore: { m_bHasBattery: false, m_flBatteryLevel: 0.8 }, App: { m_CurrentUser: { strAccountName: 'player' } },
  appStore: { GetAppOverviewByAppID: (id) => byId.get(id), GetLocalizationForStoreTag: (t) => TAGS[t] ?? '', GetCustomVerticalCapsuleURLs: () => [], GetVerticalCapsuleURLForApp: (o) => file(o.appid, 'library_600x900.jpg'), GetPregeneratedVerticalCapsuleForApp: () => null, GetCustomHeroImageURLs: (o) => copied(o, 'library_hero.jpg'), GetCustomLandcapeImageURLs: () => [] },
  appDetailsStore: { GetAppDetails: () => null, RequestAppDetails: async () => null, GetHeroImage: () => null, GetLogoImages: (o) => (isCopy(o.appid) ? { rgLogoImages: copied(o, 'logo.png') } : null), GetHeaderImages: (o) => [file(o.appid, 'header.jpg')] },
  collectionStore: { allGamesCollection: { visibleApps: apps, allApps: apps }, userCollections: COLLECTIONS, BIsFavorite: (id) => favs.has(id), BIsHidden: () => false, SetAppsAsFavorite: ([id], y) => (y ? favs.add(id) : favs.delete(id)), SetAppsAsHidden() {}, GetCollection: (id) => COLLECTIONS.find((c) => c.id === id) },
  SteamUIStore: { RunningApps: [], MainRunningApp: null, WindowStore: { GamepadUIMainWindowInstance: node }, NavigationManager: { SetCatchAllGamepadInput: (fn) => { window.padInput = fn; return { Unregister() {} }; } }, SetRunningApp() {} },
  SteamClient: {
    Apps: { RegisterForAppOverviewChanges: reg(changes), RunGame: (...a) => { console.log('run', ...a); }, TerminateApp() {}, RaiseWindowForGame() {}, async GetMyAchievementsForApp(id) { const seed = Number(id) % 7, n = 12 + seed * 5, got = Math.min(n, seed * 5 + 2); return { result: 1, data: { rgAchievements: id === '570' ? [] : Array.from({ length: n }, (_, i) => ({ strID: `a${i}`, strName: NAMES[i % 10] + (i > 9 ? ` ${Math.floor(i / 10) + 1}` : ''), strDescription: 'Finish the task that this achievement describes.', bAchieved: i < got, rtUnlocked: i < got ? NOW - i * 2 * D - seed * D : 0, strImage: icon(i + seed), bHidden: i % 5 === 4, flAchieved: (i * 13 + seed) % 90, flCurrentProgress: i % 6 === 5 ? 3 : 0, flMaxProgress: i % 6 === 5 ? 10 : 0 })) } }; } },
    GameSessions: { RegisterForAppLifetimeNotifications: reg(hooks) },
    Screenshots: { GetAllAppsLocalScreenshotsCount: async () => 24, GetAllAppsLocalScreenshotsRange: async () => Array.from({ length: 24 }, (_, i) => ({ nAppID: apps[i % 6].appid, strGameID: String(apps[i % 6].appid), hHandle: i + 1, nCreated: NOW - i * D * 1.5, strUrl: `shot-${apps[i % 6].appid}` })), DeleteLocalScreenshot: async () => {} },
    User: { GetLoginUsers: async () => [{ personaName: 'Player One', accountName: 'player', avatarUrl: icon(3), rtLastLogin: NOW }, { personaName: 'Player Two', accountName: 'two', avatarUrl: icon(5), rtLastLogin: NOW - 9 * D }], GetIPCountry: async () => 'US', RestartAsUser() {}, RestartToUserChooser() {} },
    Music: { RegisterForMusicPlaybackChanges: reg() }, Installs: { OpenInstallWizard() {}, OpenUninstallWizard() {} }, System: {}, UI: {},
  },
});
let isInFront = true;
document.hasFocus = () => isInFront;
const inFront = (yes) => { isInFront = yes; dispatchEvent(new Event(yes ? 'focus' : 'blur')); };
window.steamChanges = () => changes.forEach((f) => f());
window.gameStarts = (id) => { const o = byId.get(id); SteamUIStore.RunningApps.push(o); SteamUIStore.MainRunningApp = o; o.display_status = 4; [...hooks].forEach((f) => f({ unAppID: id, bRunning: true })); inFront(false); steamChanges(); };
window.gameEnds = (id = SteamUIStore.MainRunningApp.appid) => { SteamUIStore.RunningApps = []; SteamUIStore.MainRunningApp = null; byId.get(id).display_status = 11; [...hooks].forEach((f) => f({ unAppID: id, bRunning: false })); inFront(true); steamChanges(); };
let kept = {};
try { kept = JSON.parse(localStorage.kept ?? '{}'); } catch {}
kept.sessions = [[1245620, NOW - 2 * D, NOW - 2 * D + 7200], [413150, NOW - D, NOW - D + 11000], [105600, NOW - 4 * D, NOW - 4 * D + 5000]];
window.makeApi = () => ({ steam: async () => window, settings: {}, url: (p) => `/${p}`, log: (...a) => console.warn('log', ...a), storage: { get: async () => kept, set: async (v) => { localStorage.kept = JSON.stringify(v); } }, fetch: (url, options) => fetch('/proxy', { method: 'POST', body: JSON.stringify({ url, options }) }) });

// Steam hears every key before the page does, passes it on as a button press, and repeats it while it is held.
const STEAM_KEYS = { Enter: 1, Escape: 2, Backspace: 3, ArrowUp: 9, ArrowDown: 10, ArrowLeft: 11, ArrowRight: 12 };
let steamRepeat = 0;
addEventListener('keydown', (e) => {
  const button = STEAM_KEYS[e.key];
  if (!button) return;
  e.preventDefault(); e.stopPropagation();
  if (e.repeat) return;
  window.padInput?.(button, true, false);
  clearInterval(steamRepeat);
  steamRepeat = setInterval(() => window.padInput?.(button, true, true), 120);
}, true);
addEventListener('keyup', (e) => { const button = STEAM_KEYS[e.key]; if (!button) return; clearInterval(steamRepeat); window.padInput?.(button, false, false); }, true);
// ?film: the start-up movie, in the box Steam puts it in. It ends by itself, and any key skips it.
if (location.search.includes('film')) {
  const box = Object.assign(document.createElement('div'), { id: 'film', style: 'position:absolute;inset:0;z-index:10;background:#000' }), end = () => { box.style.transition = 'opacity .25s'; box.style.opacity = 0; setTimeout(() => box.remove(), 400); };
  box.innerHTML = '<video src="/movies/bigpicture_startup.webm" autoplay style="width:100%;height:100%"></video><video src="/movies/bigpicture_startup.webm" autoplay muted style="display:none"></video>';
  box.firstChild.addEventListener('ended', end);
  addEventListener('keydown', end, { once: true, capture: true });
  document.body.append(box);
}
