// Walking over the covers with the arrow keys, in headless Chrome: node tests/mica-keys.mjs [folder for pictures]
import assert from 'node:assert/strict'; import test, { after, before } from 'node:test'; import { open, read, steam, wait } from './headless.mjs';
// Two shelves with five covers in a row. Like in Steam, a row only has its covers while it is near the visible part.
const page = `<!doctype html><style>${['css/colors.css', 'css/glass.css', 'css/covers.css', 'css/collections.css'].map(read).join('')}
body { margin: 0; height: 767px } #list { position: absolute; inset: 48px auto 0 60px; width: 256px } #pane { position: absolute; inset: 48px 0 0 318px; overflow: hidden auto } #search { position: absolute; top: 8px; left: 450px }
.shelf { padding: 56px 34px 0 } .row { display: flex; gap: 50px; height: 255px } .Draggable { width: 154px; height: 231px } .LibraryItemBox { height: 100%; background: hsl(var(--hue) 60% 40%) } .Collection { width: 230px; height: 230px }</style>
<body><div id="list" tabindex="0"></div><input id="search"><div id="pane"></div><script>
${steam('/library/home')} window.keys = []; window.opened = [];
list.addEventListener('keydown', (e) => keys.push(e.key)); search.addEventListener('keydown', (e) => keys.push('search ' + e.key));
const shelves = [10, 18]; let id = 0;
pane.innerHTML = shelves.map((n, s) => '<div class="shelf"><b>Shelf ' + (s + 1) + '</b>' + Array.from({ length: Math.ceil(n / 5) }, (_, r) => '<div class="row" data-games="' + Array.from({ length: Math.min(5, n - r * 5) }, () => ++id).join() + '"></div>').join('') + '</div>').join('');
const fill = () => { for (const row of pane.querySelectorAll('.row')) {
  const r = row.getBoundingClientRect(), isNear = r.bottom > -150 && r.top < innerHeight + 150;
  if (isNear === !!row.childElementCount) continue;
  row.innerHTML = isNear ? row.dataset.games.split(',').map((g) => '<div class="Draggable"><div class="LibraryItemBox" role="link" tabindex="0" id="g' + g + '" style="--hue:' + g * 37 + '"><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=#' + g + '"></div></div>').join('') : '';
} };
pane.addEventListener('scroll', () => requestAnimationFrame(fill)); fill();
pane.addEventListener('click', (e) => opened.push(e.target.closest('[role=link]')?.id));
${read('keys.js')}</script>`;
let chrome;
before(async () => { chrome = await open({ port: 9675, page, answer: async () => false, out: process.argv[2] }); });
after(() => chrome?.close());

const at = () => chrome.js("document.activeElement.id || document.activeElement.tagName");
const press = async (...keys) => { for (const k of keys) { await chrome.key(k); await wait(60); } };
/// Waits until the page has stopped scrolling, counted in frames because a busy PC draws few of them.
const settle = () => chrome.js(`new Promise((done) => { let last = -1, same = 0; const look = () => { same = pane.scrollTop === last ? same + 1 : 0; last = pane.scrollTop; same > 10 ? done() : requestAnimationFrame(look); }; look(); })`);
const [L, R, U, D] = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

test('the first arrow lands on the first cover, also when the game list has the focus', async () => {
  await chrome.js('list.focus()'); await press(D);
  assert.equal(await at(), 'g1'); assert.deepEqual(await chrome.js('keys'), []);
  assert.ok(await chrome.js("g1.matches(':focus-visible') && getComputedStyle(g1.parentElement).getPropertyValue('--mc-grow') === 'scale(1.05)'"));
  await chrome.shot('ring');
});
test('arrows move by one, and a row leads to the next one', async () => {
  await press(R, R); assert.equal(await at(), 'g3');
  await press(D); assert.equal(await at(), 'g8');
  await press(L, L); assert.equal(await at(), 'g6');
  await press(L); assert.equal(await at(), 'g5');
  await press(R); assert.equal(await at(), 'g6');
  await press(U, U); assert.equal(await at(), 'g1');
});
test('a cover reached in another way keeps its own column', async () => {
  await press(R, R); assert.equal(await at(), 'g3'); await chrome.js('g5.focus()'); await press(D); assert.equal(await at(), 'g10');
  await chrome.js('g1.focus()');
});
test('it goes on into the next shelf, scrolls along and keeps the column over a short row', async () => {
  await press(R, R, R, R, D); assert.equal(await at(), 'g10');
  await press(D); await chrome.until(at, 'g15'); await press(D); await chrome.until(at, 'g20'); await press(D); await chrome.until(at, 'g25');
  await press(D); await chrome.until(at, 'g28');
  await settle(); assert.ok(await chrome.js('(() => { const r = g28.getBoundingClientRect(); return r.top > 48 && r.bottom < innerHeight; })()'), 'the cover is in view');
  await press(D); await wait(200); assert.equal(await at(), 'g28');
  await press(U); await chrome.until(at, 'g25');
});
let spot;
test('the mouse does not count until it moves, and then takes over', async () => {
  await chrome.js("window.over = 0; pane.addEventListener('pointerover', (e) => { over += !!e.target.closest('[role=link]'); })");
  await press(U, U); await settle();
  assert.equal(await chrome.js('over'), 0);
  const [x, y] = spot = await chrome.js("(() => { const r = [...document.querySelectorAll('.row')].find((r) => r.getBoundingClientRect().top > 60).children[1].getBoundingClientRect(); return [r.x + 70, r.y + 90]; })()");
  for (let i = 0; i < 4; i++) { await chrome.move(x + i * 2, y); await wait(50); }
  assert.equal(await at(), 'BODY'); assert.ok(await chrome.js('over > 0'));
});
test('from a cover under the mouse, the arrows go on from there', async () => {
  const under = Number((await chrome.js("document.querySelector('[role=link]:hover').id")).slice(1));
  await press(R); assert.equal(await at(), `g${under + 1}`);
});
test('without a ring, a walk goes on from its last cover and not from the one under a mouse that lies still', async () => {
  await settle(); for (let i = 0; i < 4; i++) { await chrome.move(spot[0] + 20 + i * 2, spot[1]); await wait(50); }
  await chrome.until(() => chrome.js("!!document.querySelector('[role=link]:hover')"), true); assert.equal(await at(), 'BODY');
  const under = Number((await chrome.js("document.querySelector('[role=link]:hover').id")).slice(1));
  // Both presses in one go, while the cover under the mouse still matches :hover.
  const rings = await chrome.js(`(async () => { const press = (key) => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); return document.activeElement.id; };
    const first = press('ArrowRight'); document.activeElement.blur(); for (let i = 0; i < 9; i++) await null; return [first, press('ArrowDown')]; })()`);
  assert.deepEqual(rings, [`g${under + 1}`, `g${under + 1}`]);
});
test('Enter opens the cover, and coming back goes on from it', async () => {
  await settle(); const here = await at(); await press('Enter'); assert.deepEqual(await chrome.js('opened'), [here]);
  await chrome.js("document.activeElement.blur(); hist.go('/library/app/1')"); await press(D); assert.equal(await at(), 'BODY');
  await chrome.js("hist.go('/library/home')"); await press(D); assert.equal(await at(), here);
});
test('after scrolling away with the mouse, the arrows start from what is in view', async () => {
  await press(D); await chrome.js('document.activeElement.blur(); pane.scrollTop = pane.scrollTop > 400 ? 0 : 900'); await wait(300); await press(D);
  assert.ok(await chrome.js('(() => { const r = document.activeElement.getBoundingClientRect(); return document.activeElement.id && r.top >= 0 && r.bottom <= innerHeight; })()'));
});
test('typing in the search field and shortcuts are left alone', async () => {
  await chrome.js('search.focus(); keys.length = 0'); await press(L, D); assert.equal(await at(), 'search'); assert.equal(await chrome.js('keys.length'), 2);
  await chrome.js('list.focus(); keys.length = 0'); await chrome.key(L, { modifiers: 2 }); assert.equal(await at(), 'list'); assert.deepEqual(await chrome.js('keys'), [L]);
});
test('collections work the same', async () => {
  await chrome.js(`hist.go('/library/collections'); pane.innerHTML = '<div class="shelf" style="display:flex;gap:16px;flex-wrap:wrap">' + [1, 2, 3, 4, 5].map((c) => '<div class="Collection" role="link" id="c' + c + '" tabindex="0">' + c + '</div>').join('') + '</div>'; list.focus()`);
  await press(D, R); assert.equal(await at(), 'c2'); await press(D); assert.equal(await at(), 'c5'); await chrome.shot('collections');
});
test('switching the theme off gives the arrows back to Steam', async () => {
  await chrome.js('micaKeys.abort(); list.focus(); keys.length = 0'); await press(D); assert.deepEqual(await chrome.js('keys'), [D]);
});
