// The store inside Big Picture: free games, sales and new releases, and a page for each game.
const STORE_TABS = [
  { id: 'all', name: 'All' }, { id: 'free', name: 'Free' }, { id: 'sales', name: 'On sale' }, { id: 'fresh', name: 'New' }, { id: 'top', name: 'Top sellers' }, { id: 'soon', name: 'Coming soon' },
];
const LISTS = { free: 'maxprice=free&specials=1', sales: 'specials=1&filter=topsellers', fresh: 'filter=popularnew&sort_by=Released_DESC', top: 'filter=globaltopsellers', soon: 'filter=popularcomingsoon' };
const ROWS = { free: 'Free now', sales: 'On sale', fresh: 'New releases', top: 'Top sellers', soon: 'Coming soon' }, PER_ROW = 14;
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
const priceText = (x) => (x.free || x.keep ? 'Free' : x.price || (x.soon ? x.soonText || (x.at ? date(x.at, { month: 'short', day: 'numeric' }) : 'Coming soon') : ''));
const priceChip = (x) => (x.keep ? { off: 'FREE', sub: untilText(x) } : x.trial ? { off: 'FREE', sub: 'to try' } : x.off ? { off: `-${x.off}%`, sub: x.price } : { sub: priceText(x) });
const priceLine = (x) => h('.priceline', null, x.off > 0 && h('.off', { textContent: x.keep ? 'Free to keep' : `-${x.off}%` }), x.was && h('s', { textContent: x.was }), h('strong', { textContent: priceText(x) }), isOwned(x.id) && h('.owned', { textContent: 'In your library' }));
const storeName = () => h('.storename', null, steamMark(), h('span', { textContent: 'STEAM' }));

const storeHub = () => {
  const page = { wheel: 'y' }, hero = backdrop('.storehero'), info = h('.storeinfo'), sheet = h('.storerows'), status = h('.storeloading', null, steamMark(), h('b', { textContent: 'Loading the store…' }), h('span', { textContent: 'Fetching prices and deals.' }));
  let at = Math.max(0, STORE_TABS.findIndex((t) => t.id === setting('storeTab'))), lists = null, rows = [], later = 0;
  const bar = h('.tabs'), LAST = 90, ROW = 318;
  const drawTabs = (pop) => {
    const tabs = STORE_TABS.map((t, i) => { const e = h('.tab.f', { textContent: t.name, press: () => turn(i - at) }); e.dataset.click = '1'; e.classList.toggle('chosen', i === at); return e; });
    bar.replaceChildren(...tabs);
    if (pop) move(tabs[at], [{ opacity: 0.4, transform: 'scale(.86)' }, { opacity: 1, transform: 'none' }], 200);
  };
  const walk = walker((el, r, c) => {
    const x = el.item, last = r > 0 && r === walk.rows.length - 1;
    sheet.style.transform = `translateY(${-r * ROW + (last ? LAST : 0)}px)`;
    rows.forEach((s, i) => s.el.classList.toggle('below', i !== r));
    rows[r].show(c, view.w - 96);
    info.replaceChildren(storeName(), text('storetitle', x.name), priceLine(x), text('storenote', untilText(x)), text('storefacts', [x.genres.slice(0, 3).join(', '), x.at && !x.soon ? date(x.at) : '', x.reviews].filter(Boolean).join('   ·   ')), text('storeabout', x.about));
    move(info, [{ opacity: 0.4 }, { opacity: 1 }], 180);
    clearTimeout(later);
    later = setTimeout(() => hero.show(x.hero, 300), 160);
  });
  const tile = (x) => {
    const t = h('.storetile', { press: () => { sound('Confirm'); open(storeGame(x.id)); } }, h('.pic', null, art(x.urls, '', (img) => img.replaceWith(text('noart', x.name)))), h('.ring'), h('.pricechip', null, x.off > 0 && x.off < 100 && h('em', { textContent: `-${x.off}%` }), h('b', { textContent: priceText(x) })), isOwned(x.id) && text('ownedchip', 'Owned'));
    t.item = x;
    return t;
  };
  const fill = () => {
    if (!lists) return;
    const id = STORE_TABS[at].id, all = id === 'all' ? Object.keys(LISTS).map((k) => [ROWS[k], lists[k].slice(0, PER_ROW)]) : chunk(lists[id], PER_ROW).map((l, i) => [i ? `More: ${ROWS[id].toLowerCase()}` : ROWS[id], l]);
    rows = all.filter(([, l]) => l.length).map(([name, l]) => shelf(name, l.map(tile), 446, '.storeshelf'));
    sheet.replaceChildren(...rows.map((r) => r.el));
    if (!rows.length) { status.replaceChildren(steamMark(), h('b', { textContent: 'Nothing here right now' }), h('span', { textContent: 'LB / RB show the other tabs.' })); status.hidden = false; info.replaceChildren(); hero.show([]); walk.set([[]]); return; }
    status.hidden = true;
    walk.set(rows.map((r) => r.items));
  };
  const turn = (d) => { if (!d) return; at = (at + d + STORE_TABS.length) % STORE_TABS.length; drawTabs(true); sound('navigation'); fill(); };
  page.key = (b, repeat) => {
    if (b === 'B') back(); else if (b === 'LB' || b === 'RB') turn(b === 'LB' ? -1 : 1);
    else if (b === 'Y' && !repeat) systemIcon(() => openWeb('https://store.steampowered.com/'))();
    else if (b === 'X' && !repeat && walk.el?.item) systemIcon(() => openWeb(`https://store.steampowered.com/app/${walk.el.item.id}`))();
    else if (b === 'View+') open(searchPage()); else walk.key(b, repeat);
  };
  withMouse(page, walk);
  page.closed = () => clearTimeout(later);
  page.el = h('.store', null, hero.el, h('.storeshade'), h('.tabbar.top36', null, badge('LB', '.key'), bar, badge('RB', '.key')), info, h('.storewindow', null, sheet), status, prompts([prompt('B', 'Back'), prompt('Y', 'Steam Store'), prompt('X', 'Store page')], [prompt('A', 'Details')], '.storeprompts'));
  drawTabs();
  askStore().then((s) => { lists = s; fill(); rise(info, 60, 16); }).catch((e) => { quietly('store')(e); status.replaceChildren(steamMark(), h('b', { textContent: 'The store did not answer' }), h('span', { textContent: 'Check the connection and open this page again.' })); });
  return page;
};

/// One game of the store: price, trailer, screenshots, and more to look at below.
const storeGame = (id) => {
  const page = {}, hero = backdrop('.storehero'), film = h('.collectionfilm'), sheet = h('.sheet'), side = h('.storecolumn');
  let film1 = null, more = null, waiting = 0, shots = null, item = null;
  const act = pill('View on Steam', () => systemIcon(() => openWeb(`https://store.steampowered.com/app/${id}`))());
  const walk = walker((el, r) => {
    const low = walk.rows[r].more;
    sheet.style.transform = `translateY(${low ? -300 : 0}px)`;
    page.el?.classList.toggle('low', !!low);
    walk.rows[r].shelf?.show(walk.col, view.w - 96);
  });
  const trailer = () => {
    if (!setting('storeTrailers') || !item?.movies[0] || running()) return;
    waiting = setTimeout(() => { film1 = startTrailer(film, item.movies[0], 800, () => film.classList.add('in'), () => film.classList.remove('in')); }, 1200);
  };
  const still = () => { clearTimeout(waiting); film1?.stop(); film1 = null; film.classList.remove('in'); };
  const load = async () => {
    item = await storePage(id);
    if (!item) { side.replaceChildren(storeName(), text('storetitle.big', 'This game has no store page')); return; }
    const o = game(id), mine = isOwned(id) && pill(playLabel(o), () => play(o)), show = isOwned(id) && pill('Show in library', () => showGame(o));
    const acts = [mine, act, show].filter(Boolean);
    side.replaceChildren(storeName(), text('storetitle.big', item.name), text('storefacts', [item.genres.join(', '), item.soon ? item.soonText || 'Coming soon' : item.at ? date(item.at) : '', item.players ? `${item.players}% positive` : ''].filter(Boolean).join('   ·   ')), priceLine(item), text('storenote', untilText(item)), text('storeabout', item.about), h('.pills', null, acts));
    hero.show(item.hero);
    shots = item.shots.length && shelf(null, item.shots.slice(0, 14).map((s, i) => h('.shot.small', { press: () => { sound('Confirm'); open(viewer(item.shots.map((x) => ({ url: x.full, name: item.name })), i)); } }, art([s.thumb, s.full]))), 292, '.storeshots');
    if (shots) sheet.append(shots.el);
    walk.set([acts, shots && { items: shots.items, shelf: shots }].filter(Boolean));
    rise(side, 40, 16);
    if (page.awake) trailer();
    const s = await askStore(), like = unique2([...s.sales, ...s.top, ...s.fresh]).filter((x) => x.id !== id).map((x) => [x, x.genres.filter((g) => item.genres.includes(g)).length]).sort((a, b) => b[1] - a[1]).slice(0, 12);
    more = shelf('More from Steam', like.map(([x]) => h('.shot.wide', { press: () => { sound('Confirm'); open(storeGame(x.id)); } }, art(x.urls), h('.pricechip', null, x.off > 0 && x.off < 100 && h('em', { textContent: `-${x.off}%` }), h('b', { textContent: priceText(x) })))), 404, '.storemore');
    sheet.append(more.el);
    walk.set([acts, shots && { items: shots.items, shelf: shots }, { items: more.items, shelf: more, more: true }].filter(Boolean), true);
  };
  page.key = (b, repeat) => { if (b === 'B') back(); else if (b === 'R3' && !repeat) { trailerSound = !trailerSound; if (film1) film1.video.muted = !trailerSound; } else walk.key(b, repeat); };
  withMouse(page, walk);
  page.wake = () => { page.awake = true; trailer(); };
  page.sleep = () => { page.awake = false; still(); };
  page.closed = page.sleep;
  page.el = h('.store.storegame', null, hero.el, film, h('.storeshade'), sheet, h('.foot'), prompts([prompt('B', 'Back')], [prompt('R3', 'Trailer sound'), prompt('A', 'Select')], '.storeprompts'));
  sheet.append(side);
  load().catch((e) => { quietly('store page')(e); if (!item) side.replaceChildren(storeName(), text('storetitle.big', 'The store did not answer'), text('storeabout', 'Check the connection and open this page again.')); });
  return page;
};
