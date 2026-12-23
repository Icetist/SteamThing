// The window is black. A game's page has that game's wide art behind everything, and so does resting on its cover; leaving fades it out.
// The art is drawn once per game into a small canvas that the GPU stretches, so nothing is blurred while you scroll.
const WIDTH = 640, HEIGHT = 360, MARGIN = 1.06, BLUR = 'blur(2.4px) saturate(1.1)'; // about 5 px of blur on a 1366 px screen
const HOVER_MS = 180, LEAVE_MS = 260, RETRY_MS = 500, SMALLEST = 100;
const COVER = 'img:is([src*="library_600x900"], [src*="library_capsule"], [src*="/header"], [src*="/customimages/"]):not([src*="_hero"], [src*="_logo"])';
// After a theme update the new copy switches the old one off.
const life = new AbortController(), { signal } = life;
window.micaAmbient?.abort();
window.micaAmbient = life;
const layer = Object.assign(document.createElement('div'), { id: 'mica-ambient' });
layer.setAttribute('aria-hidden', 'true');
const canvases = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT }));
let front = 0, wanted = 0, timer = 0;

const load = async (url, size) => {
  const r = await fetch(url, { signal }), data = await r.blob();
  if (!r.ok || !data.size) throw new Error(`no picture at ${url}`);
  return createImageBitmap(data, { ...size, resizeQuality: 'medium' }); // decoded and shrunk off the main thread
};
const steam = () => window.opener;
const gameOf = (url) => Number(/\/(?:customimages|assets|apps)\/(\d+)/.exec(url)?.[1]) || 0;
const history = () => (window.MainWindowBrowserManager ?? steam()?.MainWindowBrowserManager)?.m_history;
const pageGame = () => Number(/^\/library\/app\/(\d+)/.exec(history()?.location?.pathname)?.[1]) || 0;

/// The game's wide art: the user's own, then Steam's. The cover itself, if any, when there is none.
async function artOf(id, cover) {
  const o = id && steam()?.appStore?.GetAppOverviewByAppID(id);
  const wide = o ? [steam().appStore.GetCustomHeroImageURLs?.(o)?.[0], steam().appDetailsStore?.GetHeroImage?.(o)?.strHeroURL, `/assets/${id}/library_hero.jpg`] : [];
  for (const url of new Set(wide.filter(Boolean))) try { return await load(new URL(url, 'https://steamloopback.host').href, { resizeHeight: Math.ceil(HEIGHT * MARGIN) }); } catch { if (signal.aborted) return null; }
  return cover ? load(cover, { resizeWidth: Math.ceil(WIDTH * MARGIN) }).catch(() => null) : null;
}
async function light(id, cover) {
  const key = id || cover;
  if (key === wanted) return;
  wanted = key;
  const art = await artOf(id, cover);
  if (!art) { if (wanted === key) dark(); return; }
  if (wanted === key) {
    front ^= 1;
    const ctx = canvases[front].getContext('2d'), scale = Math.max(WIDTH / art.width, HEIGHT / art.height) * MARGIN, w = art.width * scale, h = art.height * scale;
    ctx.filter = BLUR;
    ctx.drawImage(art, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    canvases.forEach((c, i) => c.classList.toggle('on', i === front));
  }
  art.close();
}
function dark() { wanted = 0; for (const c of canvases) c.classList.remove('on'); }
function rest() { const id = pageGame(); if (id) light(id); else dark(); }

const later = (fn, ms) => { clearTimeout(timer); timer = setTimeout(fn, ms); };
const onPointer = (e) => {
  const cover = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.matches(COVER) && x.getBoundingClientRect().width > SMALLEST)?.src;
  if (cover) later(() => light(gameOf(cover), cover), HOVER_MS); else if (wanted) later(rest, LEAVE_MS); else clearTimeout(timer);
};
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
  layer.append(...canvases);
  document.body.prepend(layer);
  document.documentElement.classList.add('mica-ambient');
  document.addEventListener('pointerover', onPointer, { passive: true, signal });
  document.documentElement.addEventListener('pointerleave', () => later(rest, LEAVE_MS), { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) later(rest, 0); }, { signal });
  signal.addEventListener('abort', () => { clearTimeout(timer); layer.remove(); });
  followPages();
}
start();
