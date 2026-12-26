// What the store inside Big Picture says about a game, with made-up answers from the store: node tests/big-picture-store.mjs
import fs from 'node:fs'; import assert from 'node:assert/strict'; import test from 'node:test';
const src = (name) => fs.readFileSync(new URL(`../plugins/big-picture/src/${name}.js`, import.meta.url), 'utf8');
const steam = src('steam'), reader = steam.slice(steam.indexOf('const PART = 40'), steam.indexOf('const moreLike'));
const DAY = 86400, NOW = Date.UTC(2026, 11, 26) / 1000, asked = [];
const item = (appid, more = {}) => ({ appid, name: `Game ${appid}`, success: 1, visible: true, type: 0, tagids: [19, 122, 21], assets: { asset_url_format: `steam/apps/${appid}/\${FILENAME}?t=1`, library_capsule: 'cover.jpg', header: 'header.jpg', library_hero: 'hero.jpg' }, release: { steam_release_date: NOW - 700 * DAY }, best_purchase_option: { formatted_final_price: '$59.99' }, ...more });
const off = (percent, price) => ({ best_purchase_option: { discount_pct: percent, formatted_final_price: price, formatted_original_price: '$59.99', active_discounts: [{ discount_end_date: NOW + 9 * DAY }] } });
const ITEMS = [item(1, off(35, '$38.99')), item(2, off(100, 'Free')), item(3, { is_free: true, best_purchase_option: undefined }), item(4, { release: { steam_release_date: NOW + 20 * DAY, is_coming_soon: true }, best_purchase_option: undefined }), item(5, { release: { is_coming_soon: true, custom_release_date_message: 'Q1 2027' } }), item(6, { is_free: true, is_free_temporarily: true, ...off(80, '$5.99') }), item(7), item(8, { visible: false })];
// Elements become plain text here: what matters is which facts are shown.
const h = (_, __, ...children) => { const [props, ...rest] = [__, ...children]; return [props?.textContent, ...rest].flat(Infinity).filter(Boolean).join(' '); };
const answers = new Map(), once = (key, ask) => { if (!answers.has(key)) answers.set(key, ask()); return answers.get(key); };
const world = {
  h, once, answers, stat: (k, v) => `${k}: ${v}`, text: (_, t) => t, plain: (t) => t ?? '', country: async () => 'US', innerHeight: 768, devicePixelRatio: 1,
  chunk: (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n)),
  date: (at, how) => new Date(at * 1000).toLocaleDateString('en-US', { timeZone: 'UTC', ...how }), unique2: (list) => list.filter((x, i) => list.findIndex((y) => y.id === x.id) === i),
  appStore: { GetLocalizationForStoreTag: (t) => ({ 19: 'Action', 122: 'RPG', 21: 'Adventure' })[t] }, game: (id) => (id === 7 ? { appid: 7 } : null), collectionStore: { allGamesCollection: { allApps: [{ appid: 7 }] } },
  request: async (url) => { const question = JSON.parse(new URL(url).searchParams.get('input_json')); asked.push(question); return { ok: true, json: async () => ({ response: { store_items: ITEMS.filter((x) => question.ids.some((i) => i.appid === x.appid)) } }) }; },
};
const made = new Function(...Object.keys(world), `${reader}\n${src('store')}\nreturn { storeItems, priceText, storeStats, mixed, isOwned, STORE_TABS };`)(...Object.values(world));
const all = await made.storeItems(ITEMS.map((x) => x.appid)), by = (id) => all.find((x) => x.id === id), facts = (id) => made.storeStats(by(id));

test('it asks once for each game, with its genres, and leaves hidden games out', async () => {
  assert.equal(asked.length, 1); assert.ok(asked[0].data_request.include_tag_count > 0);
  assert.deepEqual(by(1).genres, ['Action', 'RPG', 'Adventure']); assert.equal(by(8), undefined);
  await made.storeItems([1, 2, 3]); assert.equal(asked.length, 1);
});
test('a cover falls back to the next picture', () => {
  assert.deepEqual(by(1).covers.map((u) => u.split('/').pop()), ['cover.jpg?t=1', 'header.jpg?t=1']);
  assert.match(by(1).logos[0], /apps\/1\/logo\.png$/);
});
test('the price under a cover', () => { assert.deepEqual([1, 2, 3, 4, 5, 7].map((id) => made.priceText(by(id))), ['$38.99', 'Free', 'Free', 'Jan 15', '$59.99', '$59.99']); });
test('a sale shows what it saves and when it ends', () => { assert.equal(facts(1), 'ON SALE: -35% $38.99 $59.99 SALE ENDS: Jan 4 RELEASED: 2025'); });
test('free to keep, free to play and free for a few days are told apart', () => {
  assert.equal(facts(2), 'PRICE: Free to keep Free $59.99 FREE UNTIL: Jan 4 RELEASED: 2025');
  assert.equal(facts(3), 'PRICE: Free RELEASED: 2025');
  assert.equal(facts(6), 'ON SALE: -80% $5.99 $59.99 FREE TO TRY: For a few days RELEASED: 2025');
});
test('a game that is not out yet shows when it comes', () => { assert.equal(facts(4), 'COMING: Jan 15'); assert.equal(facts(5), 'PRICE: $59.99 COMING: Q1 2027'); });
test('a game from your library says so', () => { assert.ok(made.isOwned(7)); assert.match(facts(7), /YOUR LIBRARY: Owned$/); });
test('Featured takes one game of each list in turn, and none twice', () => {
  assert.deepEqual(made.mixed({ free: [by(3), by(2)], sales: [by(1), by(6)], top: [by(7), by(1)], fresh: [by(5)] }).map((x) => x.id), [2, 1, 7, 5, 6]);
  assert.equal(new Set(made.STORE_TABS.map((t) => t.id)).size, made.STORE_TABS.length);
});
