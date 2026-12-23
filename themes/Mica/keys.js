// Arrow keys walk over the covers on the library home, the collections page and in a collection. Enter opens the one with the ring.
// Without this, Steam uses the arrows there for the game list on the left. Typing in a field is left alone.
const PAGES = /^\/library\/(home|collections|collection\/)/;
const STEPS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const FIELDS = 'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="slider"], [role="dialog"], .FullModalOverlay';
const SMALLEST = 100, ROOM_ABOVE = 84, ROOM_BELOW = 48; // px kept free around the cover, enough for a shelf's title
const MARKS = ['--mc-cover', '--mc-tile'];
const WAIT_FRAMES = 30, WAIT_SCROLL = 40; // Steam fills in rows while the page scrolls, so a missing row is scrolled to and waited for
// After a theme update the new copy switches the old one off.
const life = new AbortController(), { signal } = life;
window.micaKeys?.abort();
window.micaKeys = life;
const root = document.documentElement;
let last = null, column = 0, isWalking = false;

const path = () => (window.MainWindowBrowserManager ?? window.opener?.MainWindowBrowserManager)?.m_history?.location?.pathname ?? '';
/// covers.css and collections.css mark what can be walked to.
const isMarked = (x) => { const style = getComputedStyle(x); return MARKS.some((mark) => style.getPropertyValue(mark) === '1'); };
const isStop = (x) => x?.matches?.('[role="link"]') && isMarked(x);
const place = (x) => { const r = x.getBoundingClientRect(); return { x, top: r.top, bottom: r.bottom, high: r.height, wide: r.width, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; };
/// The size comes first: it rules out the rows of the game list without asking for their style.
const stops = () => [...document.querySelectorAll('[role="link"]')].map(place).filter((s) => s.wide > SMALLEST && s.high > SMALLEST && isMarked(s.x));
const closest = (list, far) => list.reduce((best, s) => (!best || far(s) < far(best) ? s : best), null);
const picture = (x) => x.querySelector('img')?.src;

/// The next cover. A row's end leads to the next row, and up and down keep to the column the walk is in.
function next(here, [dx, dy], all) {
  const inRow = (s, y) => Math.abs(s.cy - y) < here.high / 2;
  const beside = closest(all.filter((s) => dx && inRow(s, here.cy) && dx * (s.cx - here.cx) > 1), (s) => Math.abs(s.cx - here.cx));
  if (beside) return beside;
  const way = dx || dy, beyond = closest(all.filter((s) => way * (s.cy - here.cy) > here.high / 2), (s) => Math.abs(s.cy - here.cy));
  if (!beyond) return null;
  return closest(all.filter((s) => inRow(s, beyond.cy)), (s) => (dx ? dx * s.cx : Math.abs(s.cx - column)));
}
function scrollerOf(x) {
  while ((x = x.parentElement)) if (x.scrollHeight > x.clientHeight && /auto|scroll/.test(getComputedStyle(x).overflowY)) return x;
  return null;
}
function goTo(stop) {
  last = { ...stop, picture: picture(stop.x) };
  root.classList.add('mica-keys');
  stop.x.focus({ preventScroll: true });
  const pane = scrollerOf(stop.x), view = pane?.getBoundingClientRect();
  if (!pane) return;
  const above = stop.top - view.top - ROOM_ABOVE, below = stop.bottom - view.bottom + ROOM_BELOW;
  if (above < 0 || below > 0) pane.scrollBy({ top: above < 0 ? above : below, behavior: 'smooth' });
}
/// Where a walk begins when no cover has the ring: the last one if it is in view, such as after coming back to the page, else the first one in view.
function begin(all) {
  const inView = all.filter((s) => s.top >= 0 && s.bottom <= innerHeight), choice = inView.length ? inView : all;
  const back = last?.picture && closest(choice.filter((s) => picture(s.x) === last.picture), (s) => Math.hypot(s.cx - last.cx, s.cy - last.cy));
  return back || closest(choice, (s) => s.cy * innerWidth + s.cx);
}
/// `all` is where the covers are now. They are looked up again only after scrolling to a row that was not there.
async function walk(from, step, all) {
  const pane = scrollerOf(from), way = step[0] || step[1];
  for (let i = 0; i < WAIT_FRAMES && from.isConnected && !signal.aborted; i++) {
    const to = next(place(from), step, i ? stops() : all);
    if (to) { if (step[0]) column = to.cx; return goTo(to); }
    const before = pane?.scrollTop;
    pane?.scrollBy({ top: way * WAIT_SCROLL });
    if (!pane || pane.scrollTop === before) return; // the end of the page
    await new Promise(requestAnimationFrame);
  }
}
function onKey(e) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest?.(FIELDS) || !PAGES.test(path())) return;
  const active = isStop(document.activeElement) ? document.activeElement : null, step = STEPS[e.key];
  if (!step && !(e.key === 'Enter' && active)) return;
  if (step && isWalking) { e.preventDefault(); e.stopPropagation(); return; }
  const all = stops();
  if (!all.length) return;
  e.preventDefault(); e.stopPropagation();
  if (!step) { if (!e.repeat) active.click(); return; }
  // A mouse that lies still does not count here either: its cover can go on matching :hover for a while after the first key.
  const from = active ?? (root.classList.contains('mica-keys') ? null : all.find((s) => s.x.matches(':hover'))?.x);
  if (!from) { const first = begin(all); column = first.cx; return goTo(first); }
  if (from !== last?.x) column = place(from).cx; // the ring was put there by something else, such as Tab or the mouse
  isWalking = true;
  walk(from, step, all).finally(() => { isWalking = false; });
}
/// Covers do not react to a mouse that lies still while the page scrolls under it. Moving it takes over again.
function onMouse(e) {
  if (!root.classList.contains('mica-keys') || (!e.movementX && !e.movementY)) return;
  root.classList.remove('mica-keys');
  if (isStop(document.activeElement)) document.activeElement.blur();
}
window.addEventListener('keydown', onKey, { capture: true, signal });
window.addEventListener('pointermove', onMouse, { capture: true, passive: true, signal });
signal.addEventListener('abort', () => root.classList.remove('mica-keys'));
