// The Mica theme's background in headless Chrome, with made-up covers and art: node tests/mica-background.mjs [folder for pictures]
import assert from 'node:assert/strict'; import test, { after, before } from 'node:test'; import { open, read, steam, wait } from './headless.mjs';
const READ_MS = 400;
// Every game has its own colour, and its cover the same one in darker. Game 6 has no wide art.
const COLORS = { 1: [200, 0, 0], 2: [0, 200, 0], 3: [0, 0, 200], 4: [200, 200, 0], 5: [0, 200, 200], 6: [200, 0, 200] };
const bmp = (width, height, [r, g, b]) => {
  const row = Math.ceil(width * 3 / 4) * 4, data = Buffer.alloc(54 + row * height);
  data.write('BM'); data.writeUInt32LE(data.length, 2); data.writeUInt32LE(54, 10); data.writeUInt32LE(40, 14); data.writeInt32LE(width, 18); data.writeInt32LE(height, 22); data.writeUInt16LE(1, 26); data.writeUInt16LE(24, 28);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([b, g, r], 54 + y * row + x * 3);
  return data;
};
const cover = (id) => `<img src="/assets/${id}/library_600x900.jpg">`;
// Like Steam's: a hidden copy of the first cover, then the covers. The theme shows three of them.
const tile = (id, games) => `<div class="Collection" id="${id}"><div class="CollectionBG">${games.slice(0, 1).map(cover).join('')}</div><div class="AppGrid">${games.map((g) => `<div class="CapsuleImage">${cover(g)}</div>`).join('')}</div><div class="CollectionLabel">Name</div></div>`;
const page = `<!doctype html><style>${read('css/colors.css')}${read('css/glass.css')}${read('css/collections.css')}
body { margin: 0; height: 767px } #ring { position: absolute; top: 40px; left: 1150px } #ring img { width: 150px } body > img { position: absolute; top: 40px; width: 150px; height: 225px } .Collection { position: absolute; top: 400px; width: 240px; height: 240px }</style>
<body>${[1, 2, 6].map(cover).join('')}${tile('three', [3, 4, 5])}${tile('empty', [])}<div id="ring" tabindex="0">${cover(4)}</div><script>
document.querySelectorAll('body > img').forEach((x, i) => { x.style.left = 100 + i * 200 + 'px'; }); three.style.left = '100px'; empty.style.left = '500px';
window.bitmaps = { made: 0, open: 0 }; const make = createImageBitmap; // counts the decoded pictures and the ones not freed yet
window.createImageBitmap = async (...a) => { const b = await make(...a), close = b.close.bind(b); bitmaps.made++; bitmaps.open++; b.close = () => { bitmaps.open--; close(); }; return b; };
${steam('/library/home')}${read('ambient.js').replace("'https://steamloopback.host'", 'location.origin')}</script>`;
let reads = 0, held = null, chrome; // while `held` is set, wide art waits for it
const answer = async (q, r) => {
  const [, id, kind] = /^\/assets\/(\d)\/library_(\w+)/.exec(q.url) ?? [];
  if (!id) return false;
  if (kind === 'hero') { reads++; await (held ?? wait(READ_MS)); }
  if (kind === 'hero' && id === '6') return r.writeHead(200).end();
  return r.writeHead(200, { 'content-type': 'image/bmp' }).end(kind === 'hero' ? bmp(384, 124, COLORS[id]) : bmp(60, 90, COLORS[id].map((v) => v / 2)));
};
before(async () => { chrome = await open({ port: 9655, page, answer, out: process.argv[2] }); });
after(() => chrome?.close());

/// The colours of the picture in front at the left, in the middle and at the right, or 'black'.
const colors = () => chrome.js(`(() => { const c = document.querySelector('#mica-ambient .on'); return c ? [40, 320, 600].map((x) => [...c.getContext('2d').getImageData(x, 180, 1, 1).data].slice(0, 3).map((v) => Math.round(v / 100)).join('')).join(' ') : 'black'; })()`);
const until = (expected) => chrome.until(colors, expected);
const onto = { game1: [170, 150], game2: [370, 150], noArt: [570, 150], three: [220, 520], empty: [620, 520], nothing: [1000, 300] };
const go = (name) => chrome.move(...onto[name]);
const GAME1 = '200 200 200', GAME2 = '020 020 020', GAME3 = '002 002 002', GAME4 = '220 220 220', GAME5 = '022 022 022';

test('nothing under the pointer is black', async () => { await go('nothing'); await wait(300); assert.equal(await colors(), 'black'); });
test('a cover brings its art straight away, with nothing else before it', async () => {
  const seen = new Set(); await go('game1');
  for (let now; now !== GAME1 && seen.size < 9; await wait(20)) seen.add(now = await colors());
  assert.deepEqual([...seen], ['black', GAME1]); await chrome.shot('game');
});
test('leaving goes back to black', async () => { await go('nothing'); await until('black'); });
test('a game seen before comes back finished, without reading it again', async () => {
  const before = reads, seen = new Set(); await go('game1');
  for (let now; now !== GAME1 && seen.size < 9; await wait(20)) seen.add(now = await colors());
  seen.delete('black'); assert.deepEqual([...seen], [GAME1]); assert.equal(reads, before); // it can be there before the first look
});
test('a collection goes round the art of its games', async () => {
  await go('three'); await until(GAME3); await chrome.shot('collection');
  await chrome.move(onto.three[0] + 60, onto.three[1] + 90); await wait(300); assert.equal(await colors(), GAME3); // moving inside the tile does not start it again
  await until(GAME4); await until(GAME5); await until(GAME3);
});
test('the round waits while another window is in use', async () => {
  await chrome.js('document.hasFocus = () => false'); await wait(3800); assert.equal(await colors(), GAME3);
  await chrome.js('delete document.hasFocus'); await until(GAME4);
});
test('an empty collection is black', async () => { await go('empty'); await until('black'); });
test('art that arrives after the pointer has moved on is not decoded', async () => {
  const asked = reads, made = await chrome.js('bitmaps.made'); let release; held = new Promise((r) => { release = r; });
  await go('game2'); await chrome.until(() => reads, asked + 1); await go('game1'); await until(GAME1); // game 1 is kept, so it needs one picture and no reading
  held = null; release(); await wait(500); assert.equal(await chrome.js('bitmaps.made') - made, 1); assert.equal(await colors(), GAME1);
});
test('sweeping over several covers ends on the last one', async () => {
  await go('game1'); await wait(90); await go('noArt'); await wait(90); await go('three'); await wait(20); await go('game2');
  await until(GAME2); await wait(700); assert.equal(await colors(), GAME2);
});
test('the ring of the arrow keys lights up its cover, whatever the mouse lies on', async () => {
  await go('nothing'); await until('black');
  await chrome.js("document.documentElement.classList.add('mica-keys'); ring.focus()"); await until(GAME4);
  await go('game1'); await wait(400); assert.equal(await colors(), GAME4);
  await chrome.js("document.documentElement.classList.remove('mica-keys'); ring.blur()"); await go('game2'); await until(GAME2);
});
test('the cover stands in for a game without wide art', async () => { await go('noArt'); await until('101 101 101'); });
test("a game's page keeps its art, also after hovering another game", async () => {
  await go('nothing'); await until('black'); await chrome.js("hist.go('/library/app/1')"); await until(GAME1);
  await go('game2'); await until(GAME2); await go('nothing'); await until(GAME1);
  await chrome.js("hist.go('/library/home')"); await until('black');
});
test('every decoded picture is freed again', async () => { await chrome.until(() => chrome.js('bitmaps.open'), 0); assert.ok(await chrome.js('bitmaps.made') > 9); });
test('switching the theme off leaves nothing behind', async () => {
  await chrome.js('micaAmbient.abort()'); assert.equal(await chrome.js("document.querySelectorAll('#mica-ambient').length + hist.subs.size"), 0);
});
