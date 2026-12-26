// The store inside Big Picture: free games, sales and new releases, and a page for each game.
const STORE_TABS = [
  { id: 'all', name: 'Featured' }, { id: 'sales', name: 'On sale' }, { id: 'top', name: 'Top sellers' }, { id: 'fresh', name: 'New' }, { id: 'soon', name: 'Coming soon' }, { id: 'free', name: 'Free' },
];
const LISTS = { free: 'maxprice=free&specials=1', sales: 'specials=1&filter=topsellers', fresh: 'filter=popularnew&sort_by=Released_DESC', top: 'filter=globaltopsellers', soon: 'filter=popularcomingsoon' };
const STORE_REST = { words: 120, art: 200 };
const storeIds = async (what) => {
  const r = await request(`https://store.steampowered.com/search/results/?${LISTS[what]}&infinite=1&count=50&l=english&cc=${await country()}`);
  if (!r.ok) throw new Error(`the store answered ${r.status}`);
  const page = new DOMParser().parseFromString((await r.json()).results_html ?? '', 'text/html');
  return [...page.querySelectorAll('a[data-ds-appid]')].map((a) => Number(a.dataset.dsAppid)).filter(Boolean).slice(0, 42);
};
const askStore = () => once(`store${Math.floor(Date.now() / 3600000)}`, async () => {
  const kinds = Object.keys(LISTS), ids = await Promise.all(kinds.map((k) => storeIds(k).catch((e) => { quietly(`store list ${k}`)(e); return []; })));
  if (!ids.some((x) => x.length)) throw new Error('the store has no lists right now');
  await storeItems(ids.flat());
  const lists = Object.fromEntries(await Promise.all(kinds.map(async (k, i) => [k, await storeItems(ids[i])])));
  const rank = (x) => (x.keep ? 0 : x.trial ? 1 : 2);
  lists.free = lists.free.filter((x) => x.isGame && (x.keep || x.trial || x.free)).sort((a, b) => rank(a) - rank(b));
  return lists;
});
const isOwned = (id) => !!game(id) && !game(id).BIsBorrowed?.() && collectionStore.allGamesCollection.allApps.some((a) => a.appid === id);
const untilText = (x) => (x.trial ? 'Free to try for a few days' : x.until ? `${x.keep ? 'Free' : 'Sale'} until ${date(x.until, { month: 'short', day: 'numeric' })}` : '');
const soonWhen = (x) => x.soonText || (x.at ? date(x.at, { month: 'short', day: 'numeric' }) : 'Coming soon');
const priceText = (x) => (x.free || x.keep ? 'Free' : x.price || (x.soon ? soonWhen(x) : ''));
const priceChip = (x) => (x.keep ? { off: 'FREE', sub: untilText(x) } : x.trial ? { off: 'FREE', sub: 'to try' } : x.off ? { off: `-${x.off}%`, sub: x.price } : { sub: priceText(x) });
const storeArt = (x) => { const box = h('.logo'); box.append(art([...(isOwned(x.id) ? logos(game(x.id)) : []), ...x.logos], '', () => box.replaceChildren(text('logoname', x.name)))); return box; };
const priceStat = (x) => stat(x.off > 0 && x.off < 100 ? 'ON SALE' : 'PRICE', h('.v.price', null, x.off > 0 && h('em', { textContent: x.keep ? 'Free to keep' : `-${x.off}%` }), h('span', { textContent: priceText(x) }), x.was && h('s', { textContent: x.was })));
const storeStats = (x) => h('.stats', null, ...[
  x.free || x.keep || x.price ? priceStat(x) : null,
  x.soon ? stat('COMING', soonWhen(x)) : null,
  x.trial ? stat('FREE TO TRY', 'For a few days') : x.until ? stat(x.keep ? 'FREE UNTIL' : 'SALE ENDS', date(x.until, { month: 'short', day: 'numeric' })) : null,
  x.at && !x.soon ? stat('RELEASED', String(new Date(x.at * 1000).getFullYear())) : null,
  isOwned(x.id) ? stat('YOUR LIBRARY', 'Owned') : null,
].filter(Boolean));
const storeWeb = (id) => systemIcon(() => openWeb(`https://store.steampowered.com/${id ? `app/${id}` : ''}`))();
/// One of each list in turn, so the first tab shows a bit of everything.
const mixed = (s) => { const from = [s.free.filter((x) => x.keep || x.trial), s.sales, s.top, s.fresh]; return unique2(Array.from({ length: 14 }, (_, i) => from.map((l) => l[i])).flat().filter(Boolean)); };

/// The store looks like the library: the game's art over the whole screen, its logo and facts, and covers along the bottom.
const storeHub = () => {
  const { time, who, power, tick } = topParts(), page = { wheel: 'x', tick }, hero = backdrop('.homehero'), info = h('.info'), side = h('.cups'), strip = h('.coverstrip');
  const status = h('.storeloading', null, steamMark(), h('b', { textContent: 'Loading the store…' }), h('span', { textContent: 'Fetching prices and deals.' }));
  let at = Math.max(0, STORE_TABS.findIndex((t) => t.id === setting('storeTab'))), lists = null, turn = 0, rest = [];
  const details = (x) => { sound('Confirm'); open(storeGame(x.id)); };
  const cover = (x) => [h('.pic', null, art(x.covers, '', (img) => img.replaceWith(text('noart', x.name)))), h('.coverprice', null, x.off > 0 && x.off < 100 && h('em', { textContent: `-${x.off}%` }), h('span', { textContent: isOwned(x.id) ? 'Owned' : priceText(x) }))];
  const row = coverRow(strip, cover, details);
  const say = (head, body) => { status.replaceChildren(steamMark(), h('b', { textContent: head }), h('span', { textContent: body })); status.hidden = false; };
  const show = () => {
    const x = row.item, mine = ++turn;
    rest.forEach(clearTimeout); rest = [];
    info.classList.add('leaving'); side.classList.add('leaving');
    row.follow();
    if (!x) { hero.show([]); say('Nothing here right now', 'LB / RB show the other tabs.'); return; }
    const after = (ms, fn) => rest.push(setTimeout(() => { if (mine === turn) fn(); }, ms));
    after(STORE_REST.words, () => {
      info.replaceChildren(h('.logobox', null, storeArt(x)), storeStats(x), text('genres', x.genres.slice(0, 3).join('  ·  ')), text('storeabout', x.about));
      info.classList.remove('leaving');
      slideIn(info, -24, 0, 300);
      if (!x.players) return;
      side.replaceChildren(h('.cupcircle', null, mdl(0xe8e1)), h('.cupwords', null, text('k', 'REVIEWS'), h('.cupline', null, h('span', { textContent: x.reviews }), h('em', { textContent: `${x.players}%` })), bar(x.players)));
      side.classList.remove('leaving');
    });
    after(STORE_REST.art, () => hero.show(x.hero));
  };
  const fill = (d = 0) => {
    if (!lists) return;
    status.hidden = true;
    row.start();
    row.fill(lists[STORE_TABS[at].id]);
    if (d) move(strip.parentElement, [{ opacity: 0, transform: `translateX(${d * 60}px)` }, { opacity: 1, transform: 'none' }], 220);
    show();
  };
  const tabs = h('.tabs');
  const drawTabs = (pop) => {
    tabs.replaceChildren(...STORE_TABS.map((t, i) => { const e = h('.tab.f', { textContent: t.name, press: () => turnTab(i - at) }); e.dataset.click = '1'; e.classList.toggle('chosen', i === at); return e; }));
    if (pop) move(tabs.children[at], [{ opacity: 0.4, transform: 'scale(.86)' }, { opacity: 1, transform: 'none' }], 200);
  };
  const turnTab = (d) => { if (!d) return; at = (at + d + STORE_TABS.length) % STORE_TABS.length; drawTabs(true); sound('navigation'); fill(Math.sign(d)); };
  const pick = (i) => { i = clamp(i, 0, row.items.length - 1); if (i === row.sel || !row.item) return; row.pick(i); sound('navigation'); show(); };
  page.key = (b, repeat) => {
    const x = row.item;
    if (b === 'B') back();
    else if (b === 'LB' || b === 'RB') turnTab(b === 'LB' ? -1 : 1);
    else if (b === 'Left' || b === 'Right') pick(row.sel + (b === 'Left' ? -1 : 1));
    else if (b === 'Up' || b === 'Down') pick(row.sel + (b === 'Up' ? -PER_VIEW() : PER_VIEW()));
    else if (b === 'LT') pick(0); else if (b === 'RT') pick(row.items.length - 1);
    else if (repeat) return;
    else if (b === 'Menu') open(menuPage());
    else if (b === 'View+') open(searchPage());
    else if (b === 'Y') storeWeb();
    else if (b === 'X' && x) storeWeb(x.id);
    else if (b === 'A' && x) details(x);
  };
  page.click = (el) => { if (el.dataset.click || el.index === row.sel) el.press(); else pick(el.index); };
  page.wake = tick;
  page.closed = () => { turn++; rest.forEach(clearTimeout); };
  page.el = h('.collection.storehub', null, hero.el, h('.shades'), h('.topbar', null, power, h('.tabbar', null, badge('LB', '.key'), tabs, badge('RB', '.key')), h('.right', null, who, time)), info, side, h('.covers', null, strip), status, prompts([prompt('B', 'Back'), prompt('Menu', 'Menu')], [prompt('A', 'Details'), prompt('X', 'Open in Steam'), prompt('Y', 'Steam Store')], '.collectionprompts'));
  drawTabs();
  askStore().then((s) => { lists = { ...s, all: mixed(s) }; fill(); }).catch((e) => { quietly('store')(e); say('The store did not answer', 'Check the connection and open this page again.'); });
  return page;
};

/// One game of the store, laid out like a game's own page: logo, price, what it is, pictures, and more to look at below.
const SHOT_PITCH = 292;
const storeGame = (id) => {
  const page = {}, hero = backdrop('.detailshero'), film = h('.collectionfilm'), sheet = h('.sheet'), head = h('.top');
  let playing = null, waiting = 0, item = null;
  const rows = [];
  const walk = walker((el, r) => {
    sheet.style.transform = `translateY(${r > 1 ? -BAND : 0}px)`;
    rows.forEach((b, i) => b.el.classList.toggle('below', i > 0 && r < 2));
    walk.rows[r].shelf?.show(walk.col, view.w - 220);
  });
  const trailer = () => {
    if (!setting('storeTrailers') || !item?.movies[0] || running()) return;
    waiting = setTimeout(() => { playing = startTrailer(film, item.movies[0], 800, () => film.classList.add('in'), () => film.classList.remove('in')); }, 1200);
  };
  const still = () => { clearTimeout(waiting); playing?.stop(); playing = null; film.classList.remove('in'); };
  let acts = [];
  const band = (name, tiles) => {
    const s = shelf(name, tiles, SHOT_PITCH), el = h('.band', { style: { top: BAND_TOP + rows.length * BAND } }, s.el);
    el.classList.toggle('below', rows.length > 0);
    rows.push({ el, items: s.items, shelf: s });
    sheet.append(el);
    tiles.slice(0, 7).forEach((t, k) => rise(t, k * 40, 12, 280));
    walk.set([acts, ...rows.map((b) => ({ items: b.items, shelf: b.shelf }))], true);
  };
  const buyWords = (x) => (x.soon ? 'See it on Steam' : x.keep || x.free || x.trial ? 'Get it on Steam' : 'Buy on Steam');
  const load = async () => {
    item = await storePage(id);
    if (!item) { head.replaceChildren(h('.logobox', null, text('logoname', 'This game has no store page'))); return; }
    const o = game(id), mine = isOwned(id);
    acts = [mine && pill(playLabel(o), () => play(o)), pill(mine ? 'View on Steam' : buyWords(item), () => storeWeb(id)), mine && pill('Show in library', () => showGame(o))].filter(Boolean);
    const maker = h('.maker', null, h('span', { textContent: item.developer }), item.players > 0 && h('.score', null, h('span', { textContent: item.reviews || 'Players' }), h('b', { textContent: `${item.players}%` })));
    head.replaceChildren(h('.logobox', null, storeArt(item)), maker, h('.pills', null, acts), storeStats(item), h('.genrechips', null, item.genres.slice(0, 5).map((g) => text('genre', g))), text('story', item.about));
    hero.show(item.hero);
    walk.set([acts]);
    rise(head, 40, 16);
    if (item.shots.length) band('Screenshots', item.shots.slice(0, 14).map((s, i) => h('.shot.small', { press: () => { sound('Confirm'); open(viewer(item.shots.map((x) => ({ url: x.full, name: item.name })), i)); } }, art([s.thumb, s.full]))));
    if (page.awake) trailer();
    const s = await askStore(), like = unique2([...s.sales, ...s.top, ...s.fresh]).filter((x) => x.id !== id).map((x) => [x, x.genres.filter((g) => item.genres.includes(g)).length]).sort((a, b) => b[1] - a[1]).slice(0, 12);
    band('More like this', like.map(([x]) => h('.shot.small.named', { press: () => { sound('Confirm'); open(storeGame(x.id)); } }, art(x.urls), h('.shotname', null, h('span', { textContent: x.name }), h('b', { textContent: isOwned(x.id) ? 'Owned' : priceText(x) })))));
  };
  page.key = (b, repeat) => {
    if (b === 'B') back();
    else if (b === 'R3' && !repeat) { trailerSound = !trailerSound; if (playing) playing.video.muted = !trailerSound; }
    else if (b === 'X' && !repeat) storeWeb(id); else walk.key(b, repeat);
  };
  withMouse(page, walk);
  page.wake = () => { page.awake = true; trailer(); };
  page.sleep = () => { page.awake = false; still(); };
  page.closed = page.sleep;
  page.el = h('.details.storegame', null, hero.el, film, h('.shades'), sheet, h('.foot'), prompts([prompt('B', 'Back')], [prompt('R3', 'Trailer sound'), prompt('X', 'Open in Steam'), prompt('A', 'Select')], '.detailsprompts'));
  sheet.append(head);
  load().catch((e) => { quietly('store page')(e); if (!item) head.replaceChildren(h('.logobox', null, text('logoname', 'The store did not answer')), text('story', 'Check the connection and open this page again.')); });
  return page;
};
