// The Big Picture interface. These files are joined in the order given in plugin.json and share one scope.
// Everything is laid out in units of a 1920 x 1080 screen; the stage is zoomed to fit the window.
const steam = await steamthing.steam();
const { SteamClient, appStore, appDetailsStore, collectionStore, SteamUIStore } = steam;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
while (!steam.steamthingBigPicture) await wait(50);
const db = () => steam.steamthingBigPicture.saved;
const save = () => steam.steamthingBigPicture.save();

const life = new AbortController(), closing = [];
const on = (target, type, fn, options) => target.addEventListener(type, fn, { signal: life.signal, ...options });
const atEnd = (fn) => { closing.push(fn); return fn; };
const quietly = (what) => (e) => { if (!life.signal.aborted) steamthing.log(what, e?.message ?? e); };

// --- building pages
const h = (tag, props, ...kids) => {
  const [name, ...classes] = tag.split('.'), e = document.createElement(name || 'div');
  if (classes.length) e.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null) continue;
    if (k === 'style') for (const [p, x] of Object.entries(v)) e.style.setProperty(p, typeof x === 'number' && !p.startsWith('--') ? `${x}px` : x);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e[k] = v;
  }
  e.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return e;
};
const mdl = (code) => h('i.mdl', { textContent: String.fromCharCode(code) });
const mat = (code) => h('i.mat', { textContent: String.fromCharCode(code) });
const text = (cls, content) => h(`.${cls}`, { textContent: content ?? '' });

// --- settings, with the values they start with
const DEFAULTS = {
  start: 'collection', hints: true, who: false,
  cardCaptures: true, cardActivity: true, cardTrophies: true, cardSurprise: true, cardNews: true, cardStore: true, cardCollection: false,
  cardPictures: true, trailerDelay: 2500, trailerSound: false, startTab: 'first', firstTab: 'favorites', manyTabs: 'usual', rememberGame: false, screenshots: true, firstGame: true,
  sounds: true, volume: 80, quietLaunch: true,
  wallpaper: '0-dot-hands', sizing: 'cover', avatar: true, textShadow: false, collectionTrailers: true, shade: 'normal', battery: true, clock24: false, topTrophies: false, nowPlaying: true, square: 'png',
  launchStyle: 'art-logo', launchMotion: true, launchShade: 'soft', storeTrailers: true, storeTab: 'all', surprise: 'installed',
  logoPlace: 'center', idleMinutes: 5, moreLike: true, steamHeroes: true,
};
const setting = (name) => db().settings[name] ?? DEFAULTS[name];
const changed = new EventTarget();
const setSetting = (name, value) => {
  if (value === DEFAULTS[name]) delete db().settings[name]; else db().settings[name] = value;
  save();
  changed.dispatchEvent(new CustomEvent('setting', { detail: name }));
};

// --- the stage
/// Set while a game has the screen or nobody can see this window: no animation, no video, no timer that draws.
let resting = false;
const host = h('div', { id: 'steamthing-big-picture' });
const root = host.attachShadow({ mode: 'open' });
const stage = h('.stage');
root.append(h('link', { rel: 'stylesheet', href: steamthing.url('style.css') }), stage);
const view = { w: 1920, h: 1080, scale: 1 };
const fit = () => {
  view.scale = Math.min(innerWidth / 1920, innerHeight / 1080) || 1;
  view.w = innerWidth / view.scale; view.h = innerHeight / view.scale;
  stage.style.cssText = `zoom:${view.scale};width:${view.w}px;height:${view.h}px;--w:${view.w}px;--h:${view.h}px`;
};
fit();
on(window, 'resize', () => { fit(); changed.dispatchEvent(new Event('resize')); });

// --- words and numbers
const HOUR = 3600, DAY = 86400, EN = 'en-US';
const today = () => new Date().setHours(0, 0, 0, 0) / 1000;
const hours = (s) => {
  if (!s) return 'Not played';
  if (s < 60) return 'Under a minute';
  const hrs = Math.floor(s / HOUR), min = Math.floor((s % HOUR) / 60);
  return hrs >= 100 ? `${hrs.toLocaleString(EN)} h` : hrs ? `${hrs}h ${min}m` : `${min}m`;
};
const date = (t, options = { month: 'short', day: 'numeric', year: 'numeric' }) => new Date(t * 1000).toLocaleDateString(EN, options);
const ago = (t) => {
  if (!t) return 'Never';
  const days = Math.ceil((today() - t) / DAY);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 7 ? `${days} days ago` : date(t);
};
/// The same inside a sentence: "Last played yesterday".
const agoIn = (t) => ago(t).replace(/^(Today|Yesterday|Never)$/, (w) => w.toLowerCase());
const clock = (t = Date.now()) => new Date(t).toLocaleTimeString(EN, { hour: 'numeric', minute: '2-digit', hour12: !setting('clock24') });
const count = (n, one, many = `${one}s`) => `${n.toLocaleString(EN)} ${n === 1 ? one : many}`;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const debounce = (fn, ms) => { let t = 0; const run = (...a) => { clearTimeout(t); t = setTimeout(fn, ms, ...a); }; run.stop = () => clearTimeout(t); return run; };

/// Lets only a few of these run at once; the rest wait their turn.
const queue = (most) => {
  const waiting = [];
  let busy = 0;
  const next = () => { if (busy < most && waiting.length) { busy++; waiting.shift()(); } };
  return (job) => new Promise((ok, no) => { waiting.push(() => job().then(ok, no).finally(() => { busy--; next(); })); next(); });
};
const online = queue(6), isRefused = (e) => /too many requests/.test(e?.message ?? e);
const REFUSED_MS = 500, REFUSED_TIMES = 20;
/// Asks the web. All plugins share a limit; a question over it is asked again a moment later, and keeps its place meanwhile.
const request = (...a) => online(async () => {
  for (let i = 1; ; i++) try { return await steamthing.fetch(...a); } catch (e) { if (!isRefused(e) || i > REFUSED_TIMES || life.signal.aborted) throw e; await wait(REFUSED_MS); }
});

// --- motion: only transforms and opacity, so the graphics card does the work
const OUT = 'cubic-bezier(.215,.61,.355,1)', GLIDE = 'cubic-bezier(.16,1,.3,1)', IN_OUT = 'cubic-bezier(.645,.045,.355,1)';
const move = (el, frames, ms, options = {}) => el.animate(frames, { duration: ms, easing: OUT, fill: 'backwards', ...options });
const rise = (el, delay = 0, from = 18, ms = 320) => move(el, [{ opacity: 0, transform: `translateY(${from}px)` }, { opacity: 1, transform: 'none' }], ms, { delay });
const slideIn = (el, from = -30, delay = 100, ms = 300) => move(el, [{ opacity: 0, transform: `translateX(${from}px)` }, { opacity: 1, transform: 'none' }], ms, { delay });
const fadeIn = (el, ms = 220, delay = 0) => move(el, [{ opacity: 0 }, { opacity: 1 }], ms, { delay });
const fadeOut = (el, ms = 220) => {
  el.style.pointerEvents = 'none';
  const going = move(el, [{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }], ms, { fill: 'forwards' });
  // Cancelled at the end, or a page that comes back later would still be see-through. Cancelled earlier: it is back already.
  return going.finished.then(() => { el.remove(); going.cancel(); }, () => {});
};
