// Parts that every page uses.

// --- pages lie on top of each other; the topmost gets the buttons
const screens = [];
const top = () => screens.at(-1);
const open = (s, ms = 220) => {
  top()?.sleep?.();
  top()?.el.classList.add('covered');
  screens.push(s);
  // Spotlight is kept, so it may still be fading out from the last time.
  s.el.getAnimations().forEach((a) => a.cancel());
  s.el.style.pointerEvents = '';
  s.el.classList.remove('covered', 'behind');
  s.el.classList.add('screen');
  layers.append(s.el);
  if (ms) fadeIn(s.el, ms);
  s.wake?.();
  if (!s.small) for (const x of screens.slice(0, -1)) wait(ms).then(() => { if (screens.includes(s)) x.el.classList.add('behind'); });
};
const close = (s = top(), ms = 180) => {
  const i = screens.indexOf(s);
  if (i < 1) return;
  screens.splice(i, 1);
  s.closed?.();
  const cover = screens.findLastIndex((x) => !x.small);
  screens.forEach((x, k) => { if (k >= cover) x.el.classList.remove('behind'); });
  if (ms) fadeOut(s.el, ms); else s.el.remove();
  if (i !== screens.length) return;
  top()?.el.classList.remove('covered');
  if (!resting) top()?.wake?.(); // the page under a launch screen stays asleep until the game is over
};
const back = () => { sound('Back'); close(); };
const closeAll = () => { while (screens.length > 1) close(top(), 0); };
/// Goes back to the first page and shows a game there.
const showGame = (o) => { closeAll(); return screens[0].find(o); };
const layers = h('.layers'), notes = h('.notes');

// --- button hints
const NAMES = {
  pad: { View: 'view', Menu: 'menu', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT', R3: 'R3', L3: 'L3' },
  keys: { A: '↵', B: 'Esc', X: 'X', Y: 'Y', View: 'Tab', Menu: 'M', LB: 'Q', RB: 'E', R3: 'T', LT: 'Home', RT: 'End', L3: 'L3' },
  sony: { A: '✕', B: '○', X: '□', Y: '△', LB: 'L1', RB: 'R1', LT: 'L2', RT: 'R2', View: 'view', Menu: 'menu', R3: 'R3', L3: 'L3' },
};
const ICONS = { view: '<svg viewBox="0 0 16 16"><path d="M5.5 5.5V2.8h7.7v7.7h-2.7M2.8 5.5h7.7v7.7H2.8z"/></svg>', menu: '<svg viewBox="0 0 16 16"><path d="M2.5 4.3h11M2.5 8h11M2.5 11.7h11"/></svg>' };
let mode = 'pad';
const isSony = () => { const c = SteamUIStore.MostRecentlyActiveController?.eControllerType ?? 0; return setting('buttons') === 'sony' || (setting('buttons') !== 'xbox' && [34, 45, 46].includes(c)); };
const label = (badge) => {
  const b = badge.dataset.b, name = NAMES[mode === 'keys' ? 'keys' : isSony() ? 'sony' : 'pad'][b] ?? b;
  if (ICONS[name]) badge.innerHTML = ICONS[name]; else badge.textContent = name;
  badge.classList.toggle('long', name.length > 1 && !ICONS[name]);
};
const badge = (button, cls = '') => { const b = h(`b.badge${cls}`); b.dataset.b = button; label(b); return b; };
const relabel = () => stage.querySelectorAll('.badge').forEach(label);
const setMode = (m) => { if (m === mode) return; mode = m; relabel(); };
const prompt = (button, words, hold) => {
  const p = h('.prompt.f', { press: () => press(button) }, badge(button), h('span.words', null, h('span', { textContent: words }), hold && h('small', { textContent: `Hold: ${hold}` })));
  p.dataset.click = '1';
  p.say = (t) => { p.querySelector('span span').textContent = t; };
  return p;
};
const prompts = (left, right, cls = '') => h(`.prompts${cls}`, null, h('.side', null, left), h('.side', null, right));

// --- buttons and small parts
const pill = (words, act, cls = '') => { const p = h(`.pill.f${cls}`, { press: act }, h('span', { textContent: words })); p.say = (t) => { p.firstChild.textContent = t; }; return p; };
const stat = (name, value, extra) => { const v = value instanceof Node ? value : text('v', value); return h('.stat', null, text('k', name), v, extra); };
const bar = (percent, cls = '') => h(`.bar${cls}`, null, h('i', { style: { transform: `scaleX(${clamp(percent, 0, 100) / 100})` } }));
const trophy = (grade, size) => { const t = mat(0xea23); t.classList.add('trophy', grade.toLowerCase()); if (size) t.style.fontSize = `${size}px`; return t; };
const steamMark = () => h('i.steammark', { innerHTML: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 1a11 11 0 0 0-10.96 10.1l5.9 2.44a3.1 3.1 0 0 1 1.95-.54l2.63-3.8v-.06a4.15 4.15 0 1 1 4.15 4.16h-.1l-3.75 2.67v.15a3.12 3.12 0 0 1-6.2.43L1.4 14.8A11 11 0 1 0 12 1zM7.95 17.7l-1.35-.56a2.34 2.34 0 1 0 1.25-3.2l1.4.58a1.72 1.72 0 1 1-1.3 3.18zm10.5-8.57a2.77 2.77 0 1 0-5.54 0 2.77 2.77 0 0 0 5.54 0zm-4.84 0a2.08 2.08 0 1 1 4.16 0 2.08 2.08 0 0 1-4.16 0z"/></svg>' });
const platform = (o) => h('.v.plat', null, steamMark(), h('span', { textContent: isSteamGame(o) ? 'Steam' : 'Local' }));

/// A highlight that moves over rows of elements. Each row remembers its place; `grid` rows keep the column instead.
const walker = (moved) => {
  let rows = [], r = 0;
  const now = () => rows[r]?.items[rows[r].i];
  const near = (from, to) => { const x = from.offsetLeft + from.offsetWidth / 2; return to.items.reduce((best, el, i) => (Math.abs(el.offsetLeft + el.offsetWidth / 2 - x) < Math.abs(to.items[best].offsetLeft + to.items[best].offsetWidth / 2 - x) ? i : best), 0); };
  const go = (nr, ni, quiet) => {
    const old = now();
    r = nr; rows[r].i = clamp(ni, 0, rows[r].items.length - 1);
    const el = now();
    if (el === old && !quiet) return false;
    old?.classList.remove('on');
    el.classList.add('on');
    if (!quiet) sound('navigation');
    moved?.(el, r, rows[r].i, rows[r]);
    return true;
  };
  const step = (d) => { let n = r + d; while (rows[n] && !rows[n].items.length) n += d; if (!rows[n]) return false; return go(n, rows[n].grid && rows[r].grid ? near(now(), rows[n]) : rows[n].i); };
  const walk = {
    get el() { return now(); }, get row() { return r; }, get col() { return rows[r]?.i ?? 0; }, get rows() { return rows; },
    set(list, keep = false) { const at = keep ? [r, walk.col] : [0, 0]; now()?.classList.remove('on'); rows = list.map((x) => ({ i: 0, ...(Array.isArray(x) ? { items: x } : x) })); r = clamp(at[0], 0, rows.length - 1); while (rows[r] && !rows[r].items.length && r < rows.length - 1) r++; if (now()) go(r, at[1], true); },
    go, to(el, quiet) { for (const [i, row] of rows.entries()) { const k = row.items.indexOf(el); if (k >= 0) return go(i, k, quiet); } return false; },
    key(b, repeat) {
      if (!now()) return false;
      if (b === 'Up' || b === 'Down') return step(b === 'Up' ? -1 : 1);
      if (b === 'Left' || b === 'Right') { const n = rows[r].i + (b === 'Left' ? -1 : 1); return n >= 0 && n < rows[r].items.length ? go(r, n) : false; }
      if (b === 'A' && !repeat && now().press) { now().press(); return true; }
      return false;
    },
  };
  return walk;
};
/// Adds what a page needs from its walker for the mouse.
const withMouse = (page, walk) => Object.assign(page, { hover: (el) => walk.to(el), click: (el) => { const was = walk.el === el; walk.to(el, true); if (was || !el.dataset.strip) el.press?.(); } });

const sameItems = (a, b) => a.length === b.length && a.every((x, i) => (x.card ?? x.appid) === (b[i].card ?? b[i].appid));
/// A sideways shelf: only keeps the tiles around the chosen one on the page.
const reel = (box, { make, place, before, after, renew }) => {
  let items = [], sel = 0;
  const live = new Map();
  const draw = () => {
    const from = Math.max(0, sel - before), to = Math.min(items.length - 1, sel + after);
    for (const [i, el] of live) if (i < from || i > to) { el.classList.add('gone'); el.remove(); live.delete(i); }
    for (let i = from; i <= to; i++) {
      let el = live.get(i);
      const fresh = !el;
      if (fresh) { el = make(items[i], i); el.index = i; live.set(i, el); }
      place(el, i, sel, items[i]);
      if (fresh) box.append(el);
    }
  };
  return {
    get items() { return items; }, get sel() { return sel; }, get item() { return items[sel]; }, get el() { return live.get(sel); }, tile: (i) => live.get(i), draw,
    fill(list, at = 0) { for (const el of live.values()) { el.classList.add('gone'); el.remove(); } live.clear(); items = list; sel = clamp(at, 0, Math.max(0, list.length - 1)); draw(); },
    pick(i) { sel = clamp(i, 0, items.length - 1); draw(); },
    /// Takes the same items in the same order, as Steam describes them now. The tiles stay.
    renew(list) { items = list; if (renew) for (const [i, el] of live) renew(el, items[i]); },
    swap(i, k) { const list = [...items]; [list[i], list[k]] = [list[k], list[i]]; const a = live.get(i), b = live.get(k); items = list; if (a && b) { live.set(k, a); live.set(i, b); a.index = k; b.index = i; } sel = k; draw(); },
  };
};
/// Rows of tiles that slide sideways under a fixed highlight, as on Activity, the store and Details. A tile with a `load`
/// gets its picture when it is about to come into view.
const shelf = (title, tiles, pitch, cls = '') => {
  const strip = h('.strip', null, tiles), el = h(`.shelf${cls}`, null, title && text('shelftitle', title), h('.window', null, strip));
  for (const t of tiles) { t.classList.add('f'); t.dataset.strip = '1'; }
  let at = 0, loaded = 0;
  return { el, items: tiles, show(i, room) { const fits = Math.max(1, Math.floor(room / pitch)); at = clamp(at, i - fits + 1, i); at = clamp(at, 0, Math.max(0, tiles.length - fits)); strip.style.transform = `translateX(${-at * pitch}px)`; for (; loaded < Math.min(tiles.length, at + fits + 2); loaded++) tiles[loaded].load?.(); } };
};

// --- messages
const notice = (words, ms = 4000) => {
  const n = h('.notice', null, steamMark(), h('span', { textContent: words }));
  notes.append(n);
  move(n, [{ opacity: 0, transform: 'translateY(-24px)' }, { opacity: 1, transform: 'none' }], 320);
  setTimeout(() => fadeOut(n, 260), ms);
};
const dialog = ({ icon = 0xe783, title, body, buttons }) => {
  const s = { small: true }, walk = walker();
  const pills = buttons.map(([words, act]) => pill(words, () => { sound('Confirm'); close(s); act?.(); }));
  const card = h('.dialog', null, h('.circle', null, mdl(icon)), text('dtitle', title), text('dbody', body), h('.dbuttons', null, pills));
  s.el = h('.dialogback', null, card);
  s.key = (b, r) => { if (b === 'B') back(); else walk.key(b, r); };
  withMouse(s, walk);
  walk.set([pills]);
  sound('Open');
  open(s, 160);
  move(card, [{ transform: 'scale(.94)' }, { transform: 'none' }], 260);
};
const ask = (icon, title, body, yes, act) => dialog({ icon, title, body, buttons: [[yes, act], ['Cancel']] });
/// A short list to choose from. Steps back with B.
const choose = (title, options, now, done) => {
  const s = { small: true }, list = h('.choices'), walk = walker((el) => scrollTo(list, el));
  const rows = options.map(([value, words]) => h('.choice.f', { press: () => { sound('Confirm'); close(s); done(value); } }, h('span', { textContent: words }), value === now && mdl(0xe73e)));
  list.append(...rows);
  s.el = h('.dialogback', null, h('.choosepanel', null, text('choosetitle', title), h('.choicewindow', null, list)));
  s.key = (b, r) => { if (b === 'B') back(); else walk.key(b, r); };
  withMouse(s, walk);
  walk.set(rows.map((x) => [x]));
  walk.go(Math.max(0, options.findIndex(([v]) => v === now)), 0, true);
  sound('Open');
  open(s, 140);
};
/// Slides a tall list inside its window so that `el` is in view.
const scrollTo = (list, el) => {
  const room = list.parentElement.offsetHeight, y = el.offsetTop - room / 2 + el.offsetHeight / 2;
  list.style.transform = `translateY(${-clamp(y, 0, Math.max(0, list.offsetHeight - room))}px)`;
};
