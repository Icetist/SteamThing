// What Steam knows about the library, in the words the pages use.
const HOSTED = 'https://steamloopback.host', ASSETS = 'https://shared.steamstatic.com/store_item_assets/steam/apps';
const absolute = (u) => (u?.startsWith('/') ? HOSTED + u : u);
const bpm = () => SteamUIStore.WindowStore.GamepadUIMainWindowInstance;
const unique = (list) => [...new Set(list.filter(Boolean).map(absolute))];

// --- games. Steam filters the whole library on every read, so the result is kept until something changes.
let library = null;
const games = () => (library ??= [...collectionStore.allGamesCollection.visibleApps]);
const game = (id) => appStore.GetAppOverviewByAppID(Number(id));
const nameOf = (o) => o.display_name;
const played = (o) => (o.minutes_playtime_forever ?? 0) * 60;
const lastPlayed = (o) => o.rt_last_time_played || 0;
const released = (o) => o.rt_original_release_date || o.rt_steam_release_date || 0;
const byName = (a, b) => a.sort_as.localeCompare(b.sort_as);
const byLast = (a, b) => lastPlayed(b) - lastPlayed(a) || byName(a, b);
const byPlayed = (a, b) => played(b) - played(a) || byName(a, b);
const isFavorite = (o) => collectionStore.BIsFavorite(o.appid);
const isSteamGame = (o) => !o.BIsModOrShortcut();
const genres = (o, n = 4) => [...(o.GetStoreTags?.() ?? o.store_tag ?? [])].slice(0, n).map((t) => appStore.GetLocalizationForStoreTag(t)).filter(Boolean);
const relist = debounce(() => { library = null; changed.dispatchEvent(new Event('library')); }, 600);
const refresh = () => { library = null; };

const setFavorite = (o, yes) => { collectionStore.SetAppsAsFavorite([o.appid], yes); relist(); };
const setHidden = (o, yes) => { collectionStore.SetAppsAsHidden([o.appid], yes); relist(); };

// --- starting, stopping, installing
const RUNNING = 4, UPDATING = [3, 5, 6, 7, 18, 19, 22, 23];
const running = () => { const o = SteamUIStore.MainRunningApp; return o ? game(o.appid) ?? null : null; };
const isRunning = (o) => SteamUIStore.RunningApps.some((r) => r.appid === o.appid) || o.display_status === RUNNING;
const progressOf = (o) => (UPDATING.includes(o.display_status) && o.status_percentage > 0 ? o.status_percentage : 0);
const playLabel = (o) => (isRunning(o) ? 'Resume' : o.installed ? 'Play' : progressOf(o) ? `${progressOf(o)}%` : 'Install');
const LAUNCH_FROM_LIBRARY = 100;
const startGame = (o) => SteamClient.Apps.RunGame(o.GetGameID(), '', -1, LAUNCH_FROM_LIBRARY);
const stopGame = (o) => SteamClient.Apps.TerminateApp(o.GetGameID(), false);
const resumeGame = (o) => { SteamUIStore.SetRunningApp(o.appid); SteamClient.Apps.RaiseWindowForGame(o.GetGameID()); };
const installGame = (o) => SteamClient.Installs.OpenInstallWizard([o.appid], '0');
const uninstallGame = (o) => SteamClient.Installs.OpenUninstallWizard([o.appid], '0', true);
const go = (path) => bpm().Navigate(path);
const openWeb = (url) => bpm().NavigateToSteamWeb(url);

// --- pictures: the user's own first, then Steam's, each a list to try in order
const details = (o) => appDetailsStore.GetAppDetails(o.appid);
const askDetails = async (o) => details(o) ?? (await Promise.race([appDetailsStore.RequestAppDetails(o.appid), wait(5000)])) ?? null;
const storeFile = (o, file) => (isSteamGame(o) ? `${ASSETS}/${o.appid}/${file}` : null);
const covers = (o) => unique([...appStore.GetCustomVerticalCapsuleURLs(o), appStore.GetVerticalCapsuleURLForApp(o), appStore.GetPregeneratedVerticalCapsuleForApp(o), storeFile(o, 'library_600x900.jpg'), storeFile(o, 'header.jpg')]);
const heroes = (o) => {
  const large = innerHeight * devicePixelRatio > 900, lib = details(o)?.libraryAssets;
  return unique([...appStore.GetCustomHeroImageURLs(o), large && storeFile(o, 'library_hero_2x.jpg'), appDetailsStore.GetHeroImage(o)?.strHeroURL, lib?.strHeroURL, storeFile(o, 'library_hero.jpg'), storeFile(o, 'page_bg_raw.jpg'), storeFile(o, 'header.jpg')]);
};
const logos = (o) => unique([...(appDetailsStore.GetLogoImages(o)?.rgLogoImages ?? []), storeFile(o, 'logo.png')]);
const wides = (o) => unique([...appStore.GetCustomLandcapeImageURLs(o), ...appDetailsStore.GetHeaderImages(o), storeFile(o, 'header.jpg')]);

// Steam has no square art. SteamGridDB does, with the key of the Artwork plugin; without one the cover is cropped.
const SQUARE_TTL = 30 * DAY * 1000, SQUARE_RETRY_MS = 60000, squareAsked = new Map();
const knownSquare = (o) => { const s = db().squares[o.appid]; return s?.pick ?? (s && Date.now() - s.at < SQUARE_TTL ? s.urls[0] : undefined); };
const squares = (o) => unique([knownSquare(o), ...covers(o)]);
const gridUrl = (o) => `https://www.steamgriddb.com/api/v2/${isSteamGame(o) ? `grids/steam/${o.appid}` : ''}?dimensions=512x512,1024x1024&types=static&nsfw=false&humor=false`;
async function loadSquares(o) {
  const r = await request(gridUrl(o), { headers: { Authorization: `Bearer ${steamthing.settings.key}` } });
  if (r.status !== 404 && !r.ok) throw new Error(`SteamGridDB answered ${r.status}`);
  const found = r.ok ? (await r.json()).data ?? [] : [], first = setting('square') === 'jpg' ? 'image/jpeg' : 'image/png';
  const urls = found.sort((a, b) => (b.mime === first) - (a.mime === first)).slice(0, 12).map((x) => x.thumb).filter((u) => /^https:\/\/[\w.-]+\.steamgriddb\.com\//.test(u));
  db().squares[o.appid] = { ...db().squares[o.appid], at: Date.now(), urls };
  save();
  return urls;
}
const hasSquares = (o) => !!steamthing.settings.key && isSteamGame(o);
/// What there is for a game. An answer is kept; a question that failed may be asked again after a while.
const askSquares = (o) => {
  const id = o.appid;
  if (!hasSquares(o)) return Promise.resolve([]);
  if (!squareAsked.has(id)) squareAsked.set(id, loadSquares(o).catch((e) => { quietly('square art')(e); setTimeout(() => squareAsked.delete(id), SQUARE_RETRY_MS); return []; }));
  return squareAsked.get(id);
};
// Tiles without square art wait here. A few are asked for at a time, the one nearest to the highlight first, and none for
// a tile that has left the page meanwhile.
const SQUARES_AT_ONCE = 3, squareQueue = new Map();
let squaresBusy = 0;
const askNearest = () => {
  const chosen = new Map(), place = (row) => { if (!chosen.has(row)) chosen.set(row, row?.querySelector(':scope > .on')?.index ?? 0); return chosen.get(row); };
  const far = (box) => { const tile = box.closest('.f'); return Math.abs((tile?.index ?? 0) - place(tile?.parentElement)); };
  for (const box of squareQueue.keys()) if (!box.isConnected) squareQueue.delete(box);
  while (squaresBusy < SQUARES_AT_ONCE && squareQueue.size) {
    const box = [...squareQueue.keys()].map((b) => [far(b), b]).reduce((a, b) => (b[0] < a[0] ? b : a))[1], [o, done] = squareQueue.get(box);
    squareQueue.delete(box); squaresBusy++;
    askSquares(o).then(done).catch(quietly('square art')).finally(() => { squaresBusy--; askNearest(); });
  }
};
/// Calls `done` with the square pictures of a game once they are known, if there may be some.
const wantSquare = (o, box, done) => {
  if (!hasSquares(o) || Date.now() - (db().squares[o.appid]?.at ?? 0) < SQUARE_TTL) return;
  if (!squareQueue.size) setTimeout(askNearest); // the tile is on the page by then
  squareQueue.set(box, [o, done]);
};

// --- store facts: description, pictures, scores, prices and trailers, for many games in one question
const answers = new Map();
const once = (key, ask) => {
  if (!answers.has(key)) answers.set(key, ask().catch((e) => { answers.delete(key); throw e; }));
  return answers.get(key);
};
const plain = (html) => new DOMParser().parseFromString(String(html ?? ''), 'text/html').body.textContent.trim();
const country = () => once('country', async () => { const c = await SteamClient.User.GetIPCountry(); return /^[A-Z]{2}$/.test(c) ? c : 'US'; });
const PART = 40, TAGS = 8, FILES = 'https://shared.steamstatic.com/store_item_assets/', FILMS = 'https://video.akamai.steamstatic.com/store_trailers/';
const readItem = (x) => {
  const a = x.assets ?? {}, file = (n) => (a[n] ? FILES + a.asset_url_format.replace('${FILENAME}', a[n]) : null), buy = x.best_purchase_option, off = buy?.discount_pct ?? 0;
  return {
    id: x.appid, name: x.name, about: plain(x.basic_info?.short_description), developer: x.basic_info?.developers?.map((d) => d.name).join(', ') ?? '',
    genres: (x.tagids ?? []).map((t) => appStore.GetLocalizationForStoreTag(t)).filter(Boolean), at: x.release?.steam_release_date ?? 0, soon: !!x.release?.is_coming_soon, soonText: x.release?.custom_release_date_message ?? '',
    players: x.reviews?.summary_filtered?.percent_positive ?? 0, reviews: x.reviews?.summary_filtered?.review_score_label ?? '',
    // Free to keep (all of the price taken off), free to try for a few days, or free to play for good.
    keep: off === 100, trial: !!x.is_free_temporarily && off < 100, free: !!x.is_free && !x.is_free_temporarily, isGame: x.type === 0, price: buy?.formatted_final_price ?? '', was: off ? buy.formatted_original_price : '', off, until: buy?.active_discounts?.[0]?.discount_end_date ?? 0,
    urls: [file('main_capsule'), file('header')].filter(Boolean), covers: [file('library_capsule'), file('hero_capsule'), file('main_capsule'), file('header')].filter(Boolean), logos: [`${FILES}steam/apps/${x.appid}/logo.png`],
    hero: [innerHeight * devicePixelRatio > 900 && file('library_hero_2x'), file('library_hero'), file('raw_page_background'), file('main_capsule')].filter(Boolean),
    shots: (x.screenshots?.all_ages_screenshots ?? []).map((s) => ({ thumb: FILES + s.filename.replace('.jpg', '.600x338.jpg'), full: FILES + s.filename })),
    movies: (x.trailers?.highlights ?? []).map((t) => ({ name: t.trailer_name, src: t.adaptive_trailers?.find((v) => v.encoding === 'dash_h264')?.cdn_path })).filter((t) => t.src).map((t) => ({ ...t, src: FILMS + t.src })),
  };
};
async function askItems(ids) {
  const question = { ids: ids.map((appid) => ({ appid })), context: { language: 'english', country_code: await country() }, data_request: { include_assets: true, include_release: true, include_basic_info: true, include_reviews: true, include_screenshots: true, include_trailers: true, include_tag_count: TAGS } };
  const r = await request(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(question))}`);
  if (!r.ok) throw new Error(`the store answered ${r.status}`);
  return ((await r.json()).response?.store_items ?? []).filter((x) => x.success === 1 && x.visible && x.name).map(readItem);
}
const storeItems = async (ids) => {
  const missing = [...new Set(ids)].filter((id) => !answers.has(`page${id}`));
  for (const part of chunk(missing, PART)) {
    const asked = askItems(part);
    for (const id of part) once(`page${id}`, async () => (await asked).find((x) => x.id === id) ?? null).catch(() => {});
  }
  return (await Promise.all(ids.map((id) => answers.get(`page${id}`)))).filter(Boolean);
};
const storePage = async (id) => (await storeItems([Number(id)]))[0] ?? null;
const moreLike = async (o) => {
  const mine = new Set([...(o.GetStoreTags?.() ?? [])].slice(0, 8));
  return games().filter((g) => g.appid !== o.appid).map((g) => ({ g, n: [...(g.GetStoreTags?.() ?? [])].slice(0, 8).filter((t) => mine.has(t)).length }))
    .filter((x) => x.n > 1).sort((a, b) => b.n - a.n || byLast(a.g, b.g)).slice(0, 12).map((x) => x.g);
};

// --- time to beat, with the IGDB key of the Trailers plugin
let token;
async function igdb(path, body) {
  const { client_id: id, client_secret: secret } = steamthing.settings;
  token ??= request('https://id.twitch.tv/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: String(new URLSearchParams({ client_id: id, client_secret: secret, grant_type: 'client_credentials' })) })
    .then(async (r) => { if (!r.ok) throw new Error('Twitch did not accept the IGDB key'); return (await r.json()).access_token; });
  token.catch(() => { token = undefined; });
  const r = await request(`https://api.igdb.com/v4/${path}`, { method: 'POST', headers: { 'Client-ID': id, Authorization: `Bearer ${await token}`, Accept: 'application/json' }, body });
  if (!r.ok) throw new Error(`IGDB answered ${r.status}`);
  return r.json();
}
const timeToBeat = async (o) => {
  const kept = db().facts[o.appid];
  if (kept && Date.now() - kept.at < 60 * DAY * 1000) return kept.beat;
  if (!steamthing.settings.client_id || !steamthing.settings.client_secret || !isSteamGame(o)) return null;
  const [found] = await igdb('external_games', `fields game; where uid = "${o.appid}" & external_game_source = 1; limit 1;`);
  const [t] = found ? await igdb('game_time_to_beats', `fields hastily,normally,completely; where game_id = ${Number(found.game)}; limit 1;`) : [];
  const beat = t ? [t.hastily, t.normally, t.completely].map((s) => Number(s) || 0) : null;
  db().facts[o.appid] = { at: Date.now(), beat };
  save();
  return beat;
};

// --- trophies: Steam's achievements, graded by how few players have them
const GRADES = ['Platinum', 'Gold', 'Silver', 'Bronze'];
const gradeOf = (rarity) => (rarity < 5 ? 'Gold' : rarity < 25 ? 'Silver' : 'Bronze');
const askTrophies = (o) => once(`trophies${o.appid}:${lastPlayed(o)}`, async () => {
  const r = await Promise.race([SteamClient.Apps.GetMyAchievementsForApp(String(o.appid)), wait(8000)]);
  const items = (r?.data?.rgAchievements ?? []).map((a) => ({ id: a.strID, name: a.strName, about: a.strDescription, icon: a.strImage, hidden: a.bHidden, got: a.bAchieved, at: a.rtUnlocked, rarity: a.flAchieved ?? 100, grade: gradeOf(a.flAchieved ?? 100), done: a.flCurrentProgress, of: a.flMaxProgress }));
  const got = items.filter((a) => a.got), tally = (list) => GRADES.slice(1).map((g) => list.filter((a) => a.grade === g).length);
  if (items.length) {
    const last = got.reduce((m, a) => (a.at > m.at ? a : m), { at: 0 });
    db().trophies[o.appid] = { p: lastPlayed(o), t: items.length, u: got.length, g: tally(got), at: last.at, recent: [...got].sort((a, b) => b.at - a.at).slice(0, 4).map((a) => [a.name, a.icon, a.at, a.grade]) };
    save();
  }
  return { items, got: got.length, total: items.length, percent: items.length ? (got.length / items.length) * 100 : 0, platinum: items.length > 0 && got.length === items.length, grades: tally(items), gotGrades: tally(got) };
});
const trophyCounts = (o) => {
  const s = db().trophies[o.appid];
  if (s) return { got: s.u, total: s.t };
  const c = steam.appAchievementProgressCache?.m_achievementProgress?.mapCache?.get(o.appid);
  return c?.total ? { got: c.unlocked, total: c.total } : null;
};

// --- captures
const captures = () => once('captures', async () => {
  const n = await SteamClient.Screenshots.GetAllAppsLocalScreenshotsCount(), PAGE = 1000, all = [];
  for (let i = 0; i < n; i += PAGE) all.push(...(await SteamClient.Screenshots.GetAllAppsLocalScreenshotsRange(i, Math.min(n, i + PAGE) - 1)));
  return all.map((s) => ({ handle: s.hHandle, gameId: s.strGameID, app: game(s.nAppID), name: game(s.nAppID)?.display_name ?? s.strShortcutName ?? 'Screenshot', at: s.nCreated, url: `${HOSTED}/${s.strUrl.replace(/^\/+/, '')}` })).sort((a, b) => b.at - a.at);
});
const forgetCaptures = () => { answers.delete('captures'); changed.dispatchEvent(new Event('captures')); };

// --- what was played when: Steam's totals plus the sessions this plugin has seen
const sessions = () => db().sessions.map(([id, from, to]) => ({ id, from, to }));
const playedBetween = (from, to) => sessions().reduce((sum, s) => sum + Math.max(0, Math.min(s.to, to) - Math.max(s.from, from)), 0);
const playedSince = (days) => games().filter((o) => lastPlayed(o) > Date.now() / 1000 - days * DAY);

// --- the signed-in account
const account = { name: '', avatar: '', others: [] };
const askAccount = async () => {
  const users = await SteamClient.User.GetLoginUsers(), me = steam.App.m_CurrentUser?.strAccountName;
  const mine = users.find((u) => u.accountName === me) ?? users[0];
  account.others = users.map((u) => ({ login: u.accountName, name: u.personaName, avatar: absolute(u.avatarUrl), mine: u === mine, at: u.rtLastLogin }));
  account.name = mine?.personaName ?? ''; account.avatar = absolute(mine?.avatarUrl) ?? '';
};
