// Two cards at the top of a game page's right column: store trailers and time to beat.
const steam = await steamthing.steam();
const { settings } = steamthing;
const DAY_MS = 86400000, TIMES_TTL = 30 * DAY_MS, MOVIES_TTL = 7 * DAY_MS, KEEP = 300;
const STEAM_SOURCE = 1; // IGDB's number for Steam in external_games
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
// The pages this window has gone through. Steam sets it up a moment after the window opens.
const pages = () => [...(steam.SteamUIStore?.WindowStore?.SteamUIWindows ?? [])].find((w) => w.BrowserWindow === window)?.History;
const currentApp = () => Number(/^\/library\/app\/(\d+)/.exec(pages()?.location.pathname)?.[1] ?? 0);

// --- saved answers, so a page asks the network once
const saved = { movies: {}, times: {}, volume: 0.5, speed: 2e6, ...(await steamthing.storage.get()) };
const save = () => {
  for (const kind of ['movies', 'times']) {
    const all = Object.entries(saved[kind]);
    if (all.length > KEEP) saved[kind] = Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, KEEP));
  }
  steamthing.storage.set(saved).catch((e) => steamthing.log('could not save', e));
};
// A game that is only passed on the way through the list is not asked about.
const SETTLE_MS = 250;
let hasNews = false;
const remember = async (kind, app, ttl, ask, isOpen) => {
  const old = saved[kind][app];
  if (old && Date.now() - old.at < ttl) return old.v;
  await new Promise((r) => setTimeout(r, SETTLE_MS));
  if (!isOpen()) return null;
  const v = await ask(app);
  saved[kind][app] = { at: Date.now(), v };
  hasNews = true;
  return v;
};

// --- trailers
const isSteamFile = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && u.hostname.endsWith('.steamstatic.com'); } catch { return false; } };
async function askMovies(app) {
  const r = await steamthing.fetch(`https://store.steampowered.com/api/appdetails?appids=${app}&filters=movies`);
  if (!r.ok) throw new Error(`store answered ${r.status}`);
  const list = (await r.json())?.[app]?.data?.movies ?? [];
  return list.map((m) => ({ name: String(m.name), thumb: m.thumbnail, src: m.dash_h264 ?? m.mp4?.max ?? m.mp4?.['480'] }))
    .filter((m) => isSteamFile(m.src) && isSteamFile(m.thumb));
}

// Steam's trailers come as numbered pieces of a few seconds, in several sizes. This feeds them to a <video> just ahead of
// the picture, each piece in the largest size the connection has room for.
const AHEAD_S = 15, BEHIND_S = 30, MAX_HEIGHT = 1080, HEADROOM = 1.4;
const seconds = (iso) => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?/.exec(iso ?? ''); return m ? (m[1] ?? 0) * 3600 + (m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0; };
const settled = (target, events, signal) => new Promise((resolve, reject) => {
  // One switch turns every listener off again, however this ends.
  const off = new AbortController(), end = (f, v) => () => { off.abort(); f(v); };
  for (const e of [].concat(events)) target.addEventListener(e, end(resolve), { signal: off.signal });
  signal.addEventListener('abort', end(reject, new Error('stopped')), { signal: off.signal });
  if (signal.aborted) end(reject, new Error('stopped'))();
});
function readTracks(doc, base, height) {
  return ['video', 'audio'].flatMap((type) => {
    const set = doc.querySelector(`AdaptationSet[contentType=${type}]`);
    if (!set) return [];
    const sizes = [...set.querySelectorAll('Representation')].map((rep) => {
      const t = rep.querySelector('SegmentTemplate'), of = (e, name) => e.getAttribute(name);
      const file = (name, n) => new URL(of(t, name).replaceAll('$RepresentationID$', of(rep, 'id')).replace(/\$Number(?:%0(\d+)d)?\$/, (_, w) => String(n).padStart(w ?? 0, '0')), base).href;
      return { mime: `${of(rep, 'mimeType')}; codecs="${of(rep, 'codecs')}"`, height: Number(of(rep, 'height')), bits: Number(of(rep, 'bandwidth')), step: of(t, 'duration') / of(t, 'timescale'), first: Number(of(t, 'startNumber') ?? 1), init: file('initialization'), piece: (n) => file('media', n) };
    }).sort((x, y) => y.bits - x.bits);
    const fitting = sizes.filter((x) => x.height <= height);
    return [fitting.length ? fitting : sizes.slice(-1)];
  });
}
async function feed(video, source, sizes, total, signal) {
  const [{ mime, step, first }] = sizes, buffer = source.addSourceBuffer(mime), last = Math.ceil(total / step) - 1, absent = new Set();
  const append = async (data) => { const wait = (buffer.appendBuffer(data), settled(buffer, 'updateend', signal)); await wait; };
  const load = async (url) => {
    const start = performance.now(), r = await fetch(url, { signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`trailer piece: ${r.status}`);
    return { data: await r.arrayBuffer(), ms: performance.now() - start };
  };
  let size = null;
  const add = async (n) => {
    const best = sizes.find((x) => x.bits * HEADROOM <= saved.speed) ?? sizes.at(-1);
    if (best !== size) { const head = await load(best.init); if (!head) throw new Error('trailer header is missing'); await append(head.data); size = best; }
    const got = await load(size.piece(first + n));
    // Sound can be one piece shorter than the picture.
    if (!got && n === last) { absent.add(n); return; }
    if (!got) throw new Error(`trailer piece ${n} is missing`);
    if (sizes.length > 1) {
      // Believe a slow piece at once, a fast one only by halves, so the picture does not stop.
      const measured = (got.data.byteLength * 8000) / got.ms;
      saved.speed = Math.min(measured, (saved.speed + measured) / 2);
    }
    await append(got.data);
  };
  const ranges = (b) => Array.from({ length: b.buffered.length }, (_, i) => [b.buffered.start(i), b.buffered.end(i)]);
  const has = (t) => ranges(buffer).some(([from, to]) => from <= t + 0.2 && to > t + 0.2);
  while (!signal.aborted) {
    const now = video.currentTime, until = Math.min(last, Math.floor((now + AHEAD_S) / step));
    let next = Math.floor(now / step);
    while (next <= until && (absent.has(next) || has(Math.min((next + 0.5) * step, total - 0.5)))) next++;
    if (next <= until) { await add(next); continue; }
    if (source.readyState === 'open' && until === last && [...source.sourceBuffers].every((b) => !b.updating && ranges(b).at(-1)?.[1] > total - step)) source.endOfStream();
    if (source.readyState === 'open' && ranges(buffer)[0]?.[0] < now - BEHIND_S * 2) { const wait = (buffer.remove(0, now - BEHIND_S), settled(buffer, 'updateend', signal)); await wait; }
    await settled(video, ['timeupdate', 'seeking'], signal);
  }
}
async function playTrailer(video, url, signal) {
  if (!url.includes('.mpd')) { video.src = url; return; }
  const doc = new DOMParser().parseFromString(await (await fetch(url, { signal })).text(), 'text/xml');
  const total = seconds(doc.documentElement.getAttribute('mediaPresentationDuration'));
  const source = new MediaSource(), link = URL.createObjectURL(source);
  video.src = link;
  await settled(source, 'sourceopen', signal);
  URL.revokeObjectURL(link);
  source.duration = total;
  await Promise.all(readTracks(doc, url, Math.min(MAX_HEIGHT, video.clientHeight * devicePixelRatio)).map((t) => feed(video, source, t, total, signal)));
}

// --- time to beat
let token;
async function igdb(path, body) {
  const id = settings.client_id;
  token ??= (async () => {
    const r = await steamthing.fetch('https://id.twitch.tv/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: String(new URLSearchParams({ client_id: id, client_secret: settings.client_secret, grant_type: 'client_credentials' })) });
    if (!r.ok) throw new Error('Twitch did not accept the IGDB key. Check both parts in SteamThing settings.');
    return (await r.json()).access_token;
  })().catch((e) => { token = undefined; throw e; });
  const r = await steamthing.fetch(`https://api.igdb.com/v4/${path}`, { method: 'POST', headers: { 'Client-ID': id, Authorization: `Bearer ${await token}`, Accept: 'application/json' }, body });
  if (r.status === 401) token = undefined;
  if (!r.ok) throw new Error(`IGDB answered ${r.status}`);
  return r.json();
}
async function askTimes(app) {
  const [found] = await igdb('external_games', `fields game; where uid = "${app}" & external_game_source = ${STEAM_SOURCE}; limit 1;`);
  if (!found) return null;
  const [t] = await igdb('game_time_to_beats', `fields hastily,normally,completely; where game_id = ${Number(found.game)}; limit 1;`);
  return t ? [t.hastily, t.normally, t.completely].map((s) => Number(s) || 0) : null;
}

// --- cards
const STYLE = `
  :host{all:initial;display:block;margin:0 10px 14px;font:13px/1.4 var(--mc-font,"Segoe UI","Motiva Sans",sans-serif);color:var(--mc-text,#e8e8e8)}
  :host([hidden]){display:none}
  *{box-sizing:border-box} section{background:var(--mc-card,#0003);border-radius:var(--mc-r,8px);padding:14px 16px 16px} section+section{margin-top:14px}
  h2{margin:0 0 10px;font-size:15px;font-weight:600} button{all:unset;cursor:pointer} :focus-visible{outline:2px solid var(--mc-accent-text,#60cdff);outline-offset:2px}
  .main{position:relative;display:block;width:100%;aspect-ratio:16/9;border-radius:10px;overflow:hidden;background:#0006} img{display:block;width:100%;height:100%;object-fit:cover;transition:transform .45s cubic-bezier(.2,.8,.2,1)} button:hover>img{transform:scale(1.05)}
  .main::after{content:"";position:absolute;inset:0;background:linear-gradient(#0000 45%,#000c)} .main b{position:absolute;z-index:1;left:12px;right:12px;bottom:9px;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .main i{position:absolute;z-index:1;inset:0;margin:auto;width:48px;height:48px;border-radius:50%;background:#000000a6;transition:background .18s} .main:hover i{background:var(--mc-accent,#0078d4)}
  .main i::before{content:"";position:absolute;inset:0;margin:auto;width:16px;height:18px;translate:2px;background:#fff;clip-path:polygon(0 0,100% 50%,0 100%)}
  .more{display:flex;gap:8px;margin-top:8px} .more button{flex:1 1 0;max-width:calc(33.4% - 5px);aspect-ratio:16/9;border-radius:7px;overflow:hidden;background:#0006}
  .time{display:grid;grid-template-columns:1fr auto;gap:5px 12px;margin-top:10px} .time span{color:var(--mc-text-2,#b8bcbf)} .time b{font-weight:600}
  .bar{grid-column:1/-1;height:4px;border-radius:2px;background:#ffffff1a;overflow:hidden} .bar div{height:100%;border-radius:2px;background:var(--mc-accent-text,#60cdff)}
  p{margin:12px 0 0;font-size:12px;color:var(--mc-text-3,#8b929a)} .link{color:var(--mc-accent-text,#60cdff)} .link:hover{text-decoration:underline}`;
const THEATRE = `
  :host{all:initial;position:fixed;inset:0;z-index:2147483000;font:14px/1.4 var(--mc-font,"Segoe UI",sans-serif);color:#f2f2f2;-webkit-app-region:no-drag}
  *{box-sizing:border-box} .back{position:absolute;inset:0;background:#000000d9;animation:in .18s ease-out} @keyframes in{from{opacity:0}}
  .box{position:absolute;inset:0;margin:auto;width:min(1120px,88vw,calc((100vh - 220px)*16/9));height:fit-content;animation:up .24s cubic-bezier(.2,.8,.2,1)} @keyframes up{from{opacity:0;transform:translateY(10px) scale(.985)}}
  header{display:flex;align-items:center;gap:16px;margin-bottom:12px} h2{flex:1;margin:0;font-size:17px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  button{all:unset;cursor:pointer} .close{width:36px;height:36px;border-radius:50%;background:#ffffff1f;display:grid;place-items:center} .close:hover{background:#ffffff3d} :focus-visible{outline:2px solid var(--mc-accent-text,#60cdff);outline-offset:2px}
  video{display:block;width:100%;aspect-ratio:16/9;border-radius:14px;background:#000;box-shadow:0 24px 70px #000}
  nav{display:flex;gap:10px;margin-top:14px;overflow-x:auto;padding:3px} nav button{flex:0 0 132px;aspect-ratio:16/9;border-radius:8px;overflow:hidden;opacity:.6;transition:opacity .18s} nav button:hover,nav [aria-current]{opacity:1} nav [aria-current]{box-shadow:0 0 0 2px var(--mc-accent-text,#60cdff)}
  img{display:block;width:100%;height:100%;object-fit:cover} .error{color:#ff9a92} @media (prefers-reduced-motion:reduce){*{animation:none!important}}`;
const shadow = (host, css, ...kids) => {
  const root = host.attachShadow({ mode: 'open' }), sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];
  root.append(...kids);
};

let closeTheatre = () => {};
function openTheatre(movies, start) {
  closeTheatre();
  const open = new AbortController(), { signal } = open, before = document.activeElement;
  const host = el('div', { id: 'steamthing-theatre' }), title = el('h2'), error = el('p', { className: 'error' }), video = el('video', { controls: true, autoplay: true, volume: saved.volume });
  let one = new AbortController();
  const pick = (i) => {
    one.abort();
    one = new AbortController();
    title.textContent = movies[i].name;
    error.textContent = '';
    [...strip.children].forEach((b, n) => b.toggleAttribute('aria-current', n === i));
    const now = one.signal;
    video.poster = movies[i].thumb;
    playTrailer(video, movies[i].src, now).catch((e) => { if (!now.aborted) { error.textContent = 'This trailer could not be played.'; steamthing.log('trailer', e); } });
  };
  const strip = el('nav', { ariaLabel: 'Trailers', hidden: movies.length < 2 }, ...movies.map((m, i) => el('button', { ariaLabel: m.name, onclick: () => pick(i) }, el('img', { src: m.thumb, alt: '' }))));
  closeTheatre = () => { closeTheatre = () => {}; one.abort(); open.abort(); video.removeAttribute('src'); video.load(); host.remove(); before?.focus?.(); };
  const close = el('button', { className: 'close', ariaLabel: 'Close', textContent: '✕', onclick: () => closeTheatre() });
  shadow(host, THEATRE, el('div', { className: 'back', onclick: () => closeTheatre() }), el('div', { className: 'box', role: 'dialog', ariaLabel: 'Trailer' }, el('header', {}, title, close), video, error, strip));
  video.addEventListener('volumechange', () => { saved.volume = video.volume; }, { signal });
  signal.addEventListener('abort', save);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeTheatre(); } }, { capture: true, signal });
  // Starting a game or minimising Steam must not leave a trailer talking.
  document.addEventListener('visibilitychange', () => { if (document.hidden) video.pause(); }, { signal });
  const games = steam.SteamClient.GameSessions?.RegisterForAppLifetimeNotifications?.(({ bRunning }) => { if (bRunning) closeTheatre(); });
  signal.addEventListener('abort', () => games?.unregister?.());
  document.body.append(host);
  close.focus();
  pick(start);
}

const SHOWN_THUMBS = 3;
const trailerCard = (movies) => {
  const [first, ...rest] = movies;
  return el('section', {}, el('h2', { textContent: movies.length > 1 ? 'Trailers' : 'Trailer' }),
    el('button', { className: 'main', ariaLabel: `Play ${first.name}`, onclick: () => openTheatre(movies, 0) }, el('img', { src: first.thumb, alt: '' }), el('i'), el('b', { textContent: first.name })),
    ...(rest.length ? [el('div', { className: 'more' }, ...rest.slice(0, SHOWN_THUMBS).map((m, i) => el('button', { ariaLabel: `Play ${m.name}`, title: m.name, onclick: () => openTheatre(movies, i + 1) }, el('img', { src: m.thumb, alt: '' }))))] : []));
};
const hours = (h) => `${h >= 10 ? Math.round(h) : Math.round(h * 2) / 2} h`;
const timesCard = (o, times, problem) => {
  const site = el('button', { className: 'link', textContent: 'HowLongToBeat', onclick: () => steam.MainWindowBrowserManager.ShowURL(`https://howlongtobeat.com/?q=${encodeURIComponent(o.display_name)}`) });
  const card = el('section', {}, el('h2', { textContent: 'Time to beat' }));
  if (problem) { card.append(el('p', { style: 'margin:0' }, `${problem} `, site)); return card; }
  const played = o.minutes_playtime_forever / 60;
  ['Main story', 'Main story and extras', 'Everything'].forEach((name, i) => {
    if (!times[i]) return;
    const h = times[i] / 3600;
    card.append(el('div', { className: 'time' }, el('span', { textContent: name }), el('b', { textContent: hours(h) }), el('div', { className: 'bar' }, el('div', { style: `width:${Math.min(100, (played / h) * 100)}%` }))));
  });
  card.append(el('p', {}, `You: ${hours(played)}. Times from IGDB. `, site));
  return card;
};

let host, shown = 0;
async function build(app, into) {
  const o = steam.appStore.GetAppOverviewByAppID(app);
  if (!o || o.BIsModOrShortcut?.()) return;
  const quiet = (what) => (e) => { steamthing.log(what, e); return null; };
  const hasKey = settings.client_id && settings.client_secret, isOpen = () => into === host;
  const [movies, times] = await Promise.all([
    settings.trailers === 'Yes' ? remember('movies', app, MOVIES_TTL, askMovies, isOpen).catch(quiet('trailers')) : null,
    settings.times === 'Yes' && hasKey ? remember('times', app, TIMES_TTL, askTimes, isOpen).catch((e) => { quiet('time to beat')(e); return { problem: e.message }; }) : null,
  ]);
  if (hasNews) { hasNews = false; save(); }
  if (!isOpen()) return;
  const cards = [];
  if (movies?.length) cards.push(trailerCard(movies));
  if (times) cards.push(timesCard(o, times, times.problem));
  else if (settings.times === 'Yes' && !hasKey) cards.push(timesCard(o, null, 'Add a free IGDB key under SteamThing, Plugins to see the hours here, or open'));
  if (cards.length) { shadow(into, STYLE, ...cards); into.hidden = false; }
}
const DRAWN_MS = 150, RETRY_MS = 500;
let timer = 0, leave;
const place = () => {
  timer = 0;
  const app = currentApp(), column = app && document.querySelector('.appdetailsoverview_RightColumn');
  if (app !== shown) { closeTheatre(); host?.remove(); host = null; shown = app; }
  if (!column) return;
  if (!host) { host = el('div', { id: 'steamthing-media', hidden: true }); build(app, host).catch((e) => steamthing.log('cards', e)); }
  if (host.parentNode !== column) column.prepend(host);
};
const soon = () => { timer ||= setTimeout(place, DRAWN_MS); };
// Steam draws a game's page some time after going to it, and may draw it again, so the window is watched while such a page is open.
const watch = new MutationObserver(() => { if (!host?.isConnected) soon(); });
const follow = () => {
  if (currentApp()) watch.observe(document.body, { childList: true, subtree: true }); else watch.disconnect();
  soon();
};
const start = () => {
  leave = pages()?.listen(follow);
  if (!leave) { timer = setTimeout(start, RETRY_MS); return; }
  place();
  follow();
};
start();
return () => { leave?.(); watch.disconnect(); clearTimeout(timer); closeTheatre(); host?.remove(); };
