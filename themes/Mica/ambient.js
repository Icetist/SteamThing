// The window is black. A game's page has that game's wide art behind everything, and so does resting on its cover; leaving fades it out.
// Resting on a collection goes round the art of its most played games. The ring that keys.js moves counts like the pointer.
// Everything is drawn once into a small canvas that the GPU stretches, so nothing is blurred while you scroll.
const WIDTH = 640, HEIGHT = 360;
// Drawn a little too large, which hides the soft edge that blurring leaves. The art gets about 5 px of blur on a 1366 px screen.
const ART = { filter: 'blur(2.4px) saturate(1.1)', grow: 1.06 }, DONE = { filter: 'none', grow: 1 };
const HOVER_MS = 60, LEAVE_MS = 200, RETRY_MS = 500, SMALLEST = 100;
const TOUR_GAMES = 6, TOUR_MS = 3000;
const KEPT = 60, KEPT_QUALITY = 0.9; // finished backgrounds kept as small pictures, about 30 KB each
const STEAM = 'https://steamloopback.host';
const COVER = 'img:is([src*="library_600x900"], [src*="library_capsule"], [src*="/header"], [src*="/customimages/"]):not([src*="_hero"], [src*="_logo"])';
// After a theme update the new copy switches the old one off.
const life = new AbortController(), { signal } = life;
window.micaAmbient?.abort();
window.micaAmbient = life;
const layer = Object.assign(document.createElement('div'), { id: 'mica-ambient' });
layer.setAttribute('aria-hidden', 'true');
const canvas = () => Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT });
// One coming in, one it covers, and a free one. The newest is last and lies on top.
let stack = [canvas(), canvas(), canvas()];
const kept = new Map();
let wanted = '', timer = 0, turn = 0, touring = null, focused = null;

/// Null when the pointer has moved on to another game in the meantime: decoding is the expensive part.
const load = async (url, size, key) => {
  const r = await fetch(url, { signal }), data = await r.blob();
  if (!r.ok || !data.size) throw new Error(`no picture at ${url}`);
  if (wanted !== key) return null;
  return createImageBitmap(data, { ...size, resizeQuality: 'medium' }); // decoded and shrunk off the main thread
};
const steam = () => window.opener;
const gameOf = (url) => Number(/\/(?:customimages|assets|apps)\/(\d+)/.exec(url)?.[1]) || 0;
const history = () => (window.MainWindowBrowserManager ?? steam()?.MainWindowBrowserManager)?.m_history;
const pageGame = () => Number(/^\/library\/app\/(\d+)/.exec(history()?.location?.pathname)?.[1]) || 0;

const overview = (id) => id && steam()?.appStore?.GetAppOverviewByAppID(id);
const ownArt = (o) => o && steam().appStore.GetCustomHeroImageURLs?.(o)?.[0];

/// The game's wide art: the user's own, then Steam's. The cover itself, if any, when there is none.
async function artOf({ id, cover }, key) {
  const o = overview(id), wide = o ? [ownArt(o), steam().appDetailsStore?.GetHeroImage?.(o)?.strHeroURL, `/assets/${id}/library_hero.jpg`] : [];
  for (const url of new Set(wide.filter(Boolean))) try { return await load(new URL(url, STEAM).href, { resizeHeight: Math.ceil(HEIGHT * ART.grow) }, key); } catch { if (signal.aborted || wanted !== key) return null; }
  return cover ? load(cover.src, { resizeWidth: Math.ceil(WIDTH * ART.grow) }, key).catch(() => null) : null;
}
/// Draws the picture on the canvas that has been out of use for longest, and brings that one in on top.
function show(picture, { filter, grow }) {
  const next = stack[0], ctx = next.getContext('2d');
  // It may still be fading out: end that at once, so the new picture starts from nothing.
  next.style.transition = 'none'; next.classList.remove('on'); void getComputedStyle(next).opacity; next.style.transition = '';
  const { width: w, height: h } = picture, scale = Math.max(WIDTH / w, HEIGHT / h) * grow;
  ctx.filter = filter;
  ctx.drawImage(picture, (WIDTH - w * scale) / 2, (HEIGHT - h * scale) / 2, w * scale, h * scale);
  stack = [...stack.slice(1), next];
  stack.forEach((c, i) => { c.style.zIndex = i; c.classList.toggle('on', c === next); });
  return next;
}
function keep(key, done) {
  done.toBlob((data) => {
    if (!data) return;
    kept.set(key, data);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value);
  }, 'image/jpeg', KEPT_QUALITY);
}
/// Lights the window with a game. `cover` is its picture on the page, if there is one. What was there stays until the new art is ready.
async function light({ id, cover }) {
  const key = String(ownArt(overview(id)) || id || cover.src);
  if (key === wanted) return;
  wanted = key;
  if (kept.has(key)) {
    const done = await createImageBitmap(kept.get(key));
    if (wanted === key) show(done, DONE);
    return done.close();
  }
  const art = await artOf({ id, cover }, key);
  if (wanted === key) {
    if (art) keep(key, show(art, ART)); else dark();
  }
  art?.close();
}
function dark() { wanted = ''; for (const c of stack) c.classList.remove('on'); }
/// Shows the games one after the other, round and round, while Steam is the window in use. A single game just stays.
function tour(games, at = 0, isFirst = true) {
  layer.classList.toggle('slow', !isFirst);
  light(games[at]);
  clearTimeout(turn);
  const next = () => { if (document.hasFocus()) tour(games, (at + 1) % games.length, false); else turn = setTimeout(next, TOUR_MS); };
  if (games.length > 1) turn = setTimeout(next, TOUR_MS);
}
function rest() { clearTimeout(turn); touring = null; const id = pageGame(); if (id) tour([{ id }]); else dark(); }

/// The collection's tile that the pointer is on: collections.css marks it, and everything in it inherits the mark.
function tileAt(x) {
  const isMarked = (e) => e && getComputedStyle(e).getPropertyValue('--mc-tile') === '1';
  if (!isMarked(x)) return null;
  while (isMarked(x.parentElement)) x = x.parentElement;
  return x;
}
const isLarge = (x) => x.getBoundingClientRect().width > SMALLEST;
const coversAt = (e) => document.elementsFromPoint(e.clientX, e.clientY).filter((x) => x.matches(COVER) && isLarge(x)).slice(0, 1);
/// The games of these covers, each once. A tile has its first cover twice, and the second of the two is the visible one.
const gamesOf = (covers) => [...new Map(covers.map((cover) => [gameOf(cover.src) || cover.src, cover]))].map(([, cover]) => ({ id: gameOf(cover.src), cover }));
const later = (fn, ms) => { clearTimeout(timer); timer = setTimeout(fn, ms); };
const isWalking = () => document.documentElement.classList.contains('mica-keys');
/// Lights up for a tile or for these covers. False when there is no game in them.
function visit(tile, covers) {
  const games = gamesOf(tile ? [...tile.querySelectorAll(COVER)] : covers).slice(0, TOUR_GAMES);
  if (games.length) later(() => { touring = tile; tour(games); }, HOVER_MS);
  return games.length > 0;
}
const leave = () => { if (wanted) later(rest, LEAVE_MS); else clearTimeout(timer); };
const onPointer = (e) => {
  if (isWalking()) return;
  const tile = tileAt(e.target);
  if (tile && tile === touring) return clearTimeout(timer); // still on the same collection
  if (!visit(tile, tile ? [] : coversAt(e))) leave();
};
const onFocus = (e) => {
  if (!e.target.matches(':focus-visible')) return;
  const isLit = visit(tileAt(e.target), [...e.target.querySelectorAll(COVER)].filter(isLarge).slice(0, 1));
  if (isLit) focused = e.target; else if (isWalking()) leave();
};
const onBlur = (e) => { if (e.target === focused) { focused = null; leave(); } };
function followPages() {
  if (signal.aborted) return;
  const pages = history();
  if (!pages) return setTimeout(followPages, RETRY_MS);
  signal.addEventListener('abort', pages.listen(() => { clearTimeout(timer); rest(); }));
  rest();
}
function start() {
  if (signal.aborted) return;
  if (!document.body) return setTimeout(start, 100);
  document.getElementById('mica-ambient')?.remove();
  layer.append(...stack);
  document.body.prepend(layer);
  document.documentElement.classList.add('mica-ambient');
  document.addEventListener('pointerover', onPointer, { passive: true, signal });
  document.documentElement.addEventListener('pointerleave', () => { if (!isWalking()) later(rest, LEAVE_MS); }, { signal });
  document.addEventListener('focusin', onFocus, { signal });
  document.addEventListener('focusout', onBlur, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) later(rest, 0); }, { signal });
  signal.addEventListener('abort', () => { clearTimeout(timer); clearTimeout(turn); layer.remove(); });
  followPages();
}
start();
