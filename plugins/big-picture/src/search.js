// Find a game by typing with the controller, or on a keyboard.
const LETTERS = ['1234567890', 'qwertyuiop', "asdfghjkl'", 'zxcvbnm-.'].map((r) => [...r]), MAX_LETTERS = 30, MAX_FOUND = 24;
const simple = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]/gu, '');
const findGames = (q) => {
  const want = simple(q).trim(), rank = (n) => (n.startsWith(want) ? 0 : n.split(' ').some((w) => w.startsWith(want)) ? 1 : n.includes(want) ? 2 : want.length > 1 && n.split(' ').map((w) => w[0]).join('').startsWith(want) ? 1 : 9);
  return want ? games().map((o) => ({ o, r: rank(simple(nameOf(o))) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r || byLast(a.o, b.o)).slice(0, MAX_FOUND).map((x) => x.o) : [];
};
/// The typing page itself; `find` returns what to show for the letters so far, `make` turns one into a tile, `pick` opens it.
const typingPage = ({ title, placeholder, nothing, none, find, make, pick, cls = '' }) => {
  const page = { small: true };
  let q = '', found = [];
  const typed = h('span.typed'), hint = text('placeholder', placeholder), field = h('.field', null, mdl(0xe721), typed, h('i.caret'), hint), strip = h('.found'), note = text('foundnote', nothing);
  const key = (id, words, act, corner) => { const k = h(`.key.f.k-${id}`, { press: act }, words, corner && badge(corner, '.corner')); return k; };
  const keys = LETTERS.map((r) => r.map((c) => key('letter', c, () => type(c))));
  const last = [key('space', 'Space', () => type(' '), 'Y'), key('erase', mdl(0xe750), () => erase(), 'X'), key('open', 'Open', () => first(), 'Menu')];
  const walk = walker((el, r) => {
    if (!walk.rows[r].found) return;
    const room = view.w - 160, x = el.offsetLeft + el.offsetWidth / 2, over = strip.offsetWidth - room;
    strip.style.transform = over > 0 ? `translateX(${clamp(room / 2 - x, -over, 0)}px)` : '';
  });
  const shape = (keep) => walk.set([{ items: found.map((f) => f.el), found: true }, ...[...keys, last].map((items) => ({ items, grid: true }))], keep);
  const look = debounce(() => {
    const at = walk.rows[walk.row]?.found ? null : walk.el;
    found = find(q).map((x, i) => { const el = make(x); el.classList.add('f', 'result'); el.press = () => { sound('Confirm'); pick(x, page); }; rise(el, Math.min(i, 6) * 30, 10, 220); return { x, el }; });
    strip.replaceChildren(...found.map((f) => f.el));
    strip.style.transform = '';
    strip.classList.toggle('centred', strip.offsetWidth <= view.w - 160);
    note.textContent = !q ? nothing : found.length ? '' : none;
    shape();
    walk.to(at ?? keys[1][0], true);
  }, 120);
  const write = (noise = 'Key') => { typed.textContent = q; hint.hidden = !!q; sound(noise); look(); };
  const type = (c) => { if (q.length < MAX_LETTERS) { q += c; write(c === ' ' ? 'KeySpace' : 'Key'); } };
  const erase = () => { if (q) { q = q.slice(0, -1); write(); } };
  const first = () => found[0]?.el.press();
  page.type = (k, e) => {
    if (k === 'Backspace') { erase(); return true; }
    if (k.length !== 1 || e.repeat) return false;
    type(k.toLowerCase());
    return true;
  };
  page.key = (b, repeat) => {
    if (b === 'B') back(); else if (b === 'X') erase(); else if (b === 'Y') type(' ');
    else if (b === 'Menu' && !repeat) first(); else walk.key(b, repeat && b !== 'A');
  };
  withMouse(page, walk);
  page.closed = () => look.stop();
  page.el = h(`.search${cls}`, null, text('searchtitle', title), field, h('.foundbox', null, strip, note), h('.board', null, [...keys, last].map((r) => h('.keys', null, r))), prompts([prompt('B', 'Close'), prompt('X', 'Erase')], [prompt('Y', 'Space'), prompt('Menu', 'Open first'), prompt('A', 'Select')], '.overprompts'));
  shape();
  walk.to(keys[1][0], true);
  page.el.querySelectorAll('.keys').forEach((r, i) => rise(r, 80 + i * 45, 14, 260));
  sound('Open');
  warmKeys();
  return page;
};
const searchPage = () => typingPage({
  title: 'Find a game', placeholder: "Type a game's name", nothing: 'Your games show here as you type.', none: 'No game called that.', find: findGames,
  make: (o) => h('div', null, h('.ring'), h('.pic', null, art(covers(o), '', (img) => img.replaceWith(text('noart', nameOf(o)))))),
  pick: (o, page) => { close(page, 0); open(detailsPage(o)); },
});
