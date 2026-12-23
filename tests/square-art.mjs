// Square art in Big Picture: a few questions at a time, the nearest tile first, and a refused question is not an answer: node tests/square-art.mjs
import fs from 'node:fs'; import assert from 'node:assert/strict'; import test from 'node:test';
const read = (name) => fs.readFileSync(new URL(`../plugins/big-picture/src/${name}`, import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r));
/// The part of a file between two pieces of text.
const part = (text, from, to) => { const a = text.indexOf(from), b = text.indexOf(to, a); assert.ok(a >= 0 && b > a, `${from} is there`); return text.slice(a, b); };
const base = read('base.js'), steam = read('steam.js');
const CODE = `const DAY = 86400, HOSTED = '', ASSETS = '', later = [];
const setTimeout = (fn, ms) => { if (ms) later.push([fn, ms]); else globalThis.setTimeout(fn); };
const wait = async () => {}, life = new AbortController(), saved = { squares: {} }, db = () => saved, save = () => {}, setting = () => 'png', quietly = () => () => {}, isSteamGame = () => true, covers = () => [], unique = (l) => l.filter(Boolean);
${part(base, 'const queue =', '// --- motion')}
${part(steam, 'const SQUARE_TTL', '// --- store facts')}
return { saved, later, askSquares, wantSquare, knownSquare, squareAsked };`;
/// Tiles in a row with one highlighted, as far as the queue looks at them.
const row = (n, on) => { const parent = { querySelector: () => tiles[on] }, tiles = Array.from({ length: n }, (_, index) => ({ index, parentElement: parent })); return tiles.map((tile) => ({ isConnected: true, closest: () => tile })); };
const picture = (url) => ({ ok: true, status: 200, json: async () => ({ data: [{ mime: 'image/png', thumb: `https://cdn2.steamgriddb.com${url}` }] }) });
const idOf = (url) => Number(/steam\/(\d+)/.exec(url)[1]);
const start = (fetch) => new Function('steamthing', CODE)({ settings: { key: 'k' }, fetch });

test('a refused question is asked again and its answer is kept', async () => {
  let asked = 0;
  const s = start(async (url) => { if (++asked < 4) throw new Error('too many requests in flight'); return picture(`/${idOf(url)}.png`); });
  assert.deepEqual(await s.askSquares({ appid: 620 }), ['https://cdn2.steamgriddb.com/620.png']);
  assert.equal(asked, 4); assert.equal(s.knownSquare({ appid: 620 }), 'https://cdn2.steamgriddb.com/620.png');
});
test('a question that failed is not remembered as "no square art"', async () => {
  let isDown = true;
  const s = start(async () => { if (isDown) throw new Error('no connection'); return picture('/a.png'); }), o = { appid: 620 };
  assert.deepEqual(await s.askSquares(o), []);
  assert.equal(s.saved.squares[620], undefined);
  isDown = false; for (const [fn] of s.later) fn();
  assert.equal((await s.askSquares(o)).length, 1);
});
test('a game that has no square art is only asked for once', async () => {
  let asked = 0; const s = start(async () => { asked++; return { ok: false, status: 404 }; }), o = { appid: 620 };
  await s.askSquares(o); s.squareAsked.clear(); s.wantSquare(o, row(1, 0)[0], () => {}); await tick(); await tick();
  assert.equal(asked, 1);
});
test('a few at a time, the nearest to the highlight first, and none for a tile that is gone', async () => {
  const order = [], open = []; let most = 0;
  const s = start((url) => { order.push(idOf(url)); return new Promise((r) => { open.push(() => r(picture(`/${idOf(url)}.png`))); most = Math.max(most, open.length); }); });
  const boxes = row(12, 6), shown = [];
  boxes.forEach((box, i) => s.wantSquare({ appid: 100 + i }, box, () => shown.push(i)));
  boxes[11].isConnected = false;
  for (let i = 0; i < 30; i++) { await tick(); if (i) open.shift()?.(); }
  assert.equal(most, 3); assert.deepEqual(new Set(order.slice(0, 3)), new Set([106, 105, 107]));
  assert.equal(shown.length, 11); assert.ok(!order.includes(111));
});
