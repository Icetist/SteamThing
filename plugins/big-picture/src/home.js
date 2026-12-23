// The first page: a row of square tiles, and below it the chosen game or card.
const SLOT = 178, GROW = 52.2, WIDE_GROW = 270.2, ANCHOR = 2, ROW_X = 72, SMALL = 160 / 208;
const REST = { block: 110, art: 250, shots: 420 }, TRAILER_MS = 30000;

// --- tabs
const MONTH = 30 * DAY;
const TABS = {
  all: { name: 'All games', list: () => games(), empty: ['No games yet', 'Games you own on Steam show up here.'] },
  installed: { name: 'Installed', list: () => games().filter((o) => o.installed), empty: ['Nothing installed', 'Install a game from the Library or a store and it shows up here.'] },
  recent: { name: 'Recently played', sort: byLast, list: () => games().filter((o) => lastPlayed(o) > Date.now() / 1000 - MONTH), empty: ['Nothing played lately', 'Games you play show up here for a month.'] },
  favorites: { name: 'Favorites', list: () => games().filter(isFavorite), empty: ['No favorites yet', 'Pick the heart under a game to add it to your favorites.'] },
};
/// Your own Steam collections, in Steam's order. Each one can be a tab.
const myCollections = () => collectionStore.userCollections.filter((c) => c.id.startsWith('uc-') && c.visibleApps?.some(isPlayable));
const isPlayable = (o) => o.app_type !== 0;
let pickedTab = ''; // the collection chosen under Filter: one more tab at the end, until another is chosen
const tabIds = () => {
  const mine = myCollections(), own = mine.map((c) => c.id), many = setting('manyTabs'), wanted = setting('firstTab');
  for (const c of mine) TABS[c.id] = { name: c.displayName, list: () => collectionStore.GetCollection(c.id)?.visibleApps.filter(isPlayable) ?? [], empty: ['No games yet', 'Add games to this collection in Steam and they show up here.'] };
  const usual = [own.includes(wanted) ? wanted : 'favorites', 'installed', 'recent', 'all'];
  const ids = many === 'collections' && own.length ? own : many === 'both' ? [...usual, ...own] : usual;
  return [...new Set(own.includes(pickedTab) ? [...ids, pickedTab] : ids)];
};
const SORTS = { '': "Steam's order", lastplayed: 'Last played', name: 'Name A to Z', namedesc: 'Name Z to A', added: 'Recently added', playtime: 'Most played' };
const COMPARE = { lastplayed: byLast, name: byName, namedesc: (a, b) => byName(b, a), added: (a, b) => (b.rt_purchased_time || 0) - (a.rt_purchased_time || 0) || byName(a, b), playtime: byPlayed };
/// Games of a tab in its order: the user's own order first, then the last played, then by name.
const gamesIn = (tab) => {
  const t = TABS[tab] ?? TABS.all, sort = t.sort ?? COMPARE[db().sorts[tab]], list = [...t.list()];
  if (sort) return list.sort(sort);
  const place = new Map(db().order.map((id, i) => [id, i])), at = (o) => place.get(o.appid) ?? Infinity;
  return list.sort((a, b) => (at(a) === at(b) ? byLast(a, b) : at(a) - at(b)));
};
const canMove = (tab) => !TABS[tab]?.sort && !db().sorts[tab];

/// The tab strip in the middle of the top bar, shared by the first page and the collection.
const tabBar = (picked) => {
  let ids = tabIds(), at = Math.max(0, ids.indexOf(setting('startTab'))), drawn = '';
  const look = () => [at, ...ids.map((id) => TABS[id].name)].join('\n');
  const strip = h('.tabs'), el = h('.tabbar', null, badge('LB', '.key'), h('.tabwindow', null, strip), badge('RB', '.key'));
  for (const [i, b] of [el.firstChild, el.lastChild].entries()) { b.classList.add('f'); b.dataset.click = '1'; b.press = () => press(i ? 'RB' : 'LB'); }
  const show = (pop) => {
    const tabs = ids.map((id, i) => { const t = h('.tab.f', { textContent: TABS[id].name, press: () => { if (i !== at) turn(i - at); } }); t.dataset.click = '1'; t.classList.toggle('chosen', i === at); return t; });
    strip.replaceChildren(...tabs);
    drawn = look();
    el.classList.toggle('sliding', ids.length > 5);
    if (ids.length > 5) requestAnimationFrame(() => { strip.style.transform = `translateX(${450 - tabs[at].offsetLeft - tabs[at].offsetWidth / 2}px)`; }); else strip.style.transform = '';
    if (pop) move(tabs[at], [{ opacity: 0.4, transform: 'scale(.86)' }, { opacity: 1, transform: 'none' }], 200);
  };
  const turn = (d) => { at = (at + d + ids.length) % ids.length; show(true); sound('navigation'); picked(ids[at], d); };
  show();
  return { el, turn, get id() { return ids[at]; }, set(id) { ids = tabIds(); at = Math.max(0, ids.indexOf(id)); show(); }, renew() { const id = ids[at]; ids = tabIds(); at = Math.max(0, ids.indexOf(id)); if (look() !== drawn) show(); } };
};

/// The clock, the picture of who is signed in, and the battery: at the top of the first page and of the collection.
const topParts = () => {
  const time = text('time', clock()), who = h('.topavatar'), power = h('.battery');
  let shown = '';
  const tick = () => {
    const now = clock();
    if (now !== time.textContent) time.textContent = now;
    const face = setting('avatar') && account.avatar;
    if (face !== who.face) { who.face = face; who.replaceChildren(...(face ? [art([face])] : [])); }
    const p = steam.SystemPowerStore, level = p?.m_flBatteryLevel, percent = `${Math.round(level * 100)}%`;
    power.hidden = !setting('battery') || !p?.m_bHasBattery;
    if (!power.hidden && percent !== shown) { shown = percent; power.replaceChildren(h('span.cell', null, h('i', { style: { transform: `scaleX(${level})` } })), percent); }
  };
  return { time, who, power, tick };
};
atEnd(clearInterval.bind(null, setInterval(() => { if (!resting && !host.hidden) top()?.tick?.(); }, 10000)));

const home = (() => {
  const page = { wheel: 'x' }, hero = backdrop('.homehero');
  let level = 'row', wide = null, moving = false, rest = [], turn = 0;
  const kept = {};

  // --- top bar
  const { time, who, power, tick } = topParts(), song = h('.song');
  page.tick = tick;
  const topTrophies = h('.toptrophies.f', { press: () => open(trophyHub()) }, mat(0xea23));
  topTrophies.dataset.click = '1';

  // --- the row
  const strip = h('.rowstrip'), name = text('rowname'), empty = h('.rowempty'), rowBox = h('.row', null, strip, name, empty);
  const face = (item) => (item.card ? h('.pic.cardface', null, item.glyph()) : h('.pic', null, squareArt(item)));
  const row = reel(strip, {
    before: 7, after: 14,
    make: (item, i) => {
      const t = h('.tile.f', { press: () => act() }, h('.glow'), h('.ring', null, h('i')), h('.lift', null, face(item), h('.shine', null, h('i'))));
      t.dataset.strip = '1';
      progress(t, item);
      return t;
    },
    renew: (t, item) => progress(t, item),
    place: (el, i, sel) => {
      const big = i === sel, first = Math.max(0, sel - ANCHOR);
      const x = i * SLOT + (big ? 10.1 : 8) + (i > sel ? (wide ? WIDE_GROW : GROW) : 0);
      el.style.transform = `translate(${x}px,${big ? 2.4 : 0}px) scale(${big ? 1 : SMALL})`;
      el.classList.toggle('on', big);
      el.classList.toggle('past', i < first);
    },
  });
  const progress = (t, item) => {
    const p = item.card ? 0 : progressOf(item);
    if (p === (t.percent ?? 0)) return;
    t.percent = p;
    t.querySelector('.loading')?.remove();
    if (p) t.append(h('.loading', null, h('i', { style: { transform: `scaleX(${p / 100})` } })));
  };
  const showRow = () => {
    const sel = row.sel, first = Math.max(0, sel - ANCHOR), item = row.item;
    strip.style.transform = `translateX(${-first * SLOT}px)`;
    name.style.transform = `translateX(${(sel - first) * SLOT + 230.2 + 14}px)`;
    name.textContent = item ? item.card ? item.title : nameOf(item) : '';
    name.getAnimations().forEach((a) => a.cancel());
    if (item) fadeIn(name, 200, 60);
  };

  // --- the block under it
  const block = h('.block'), shots = h('.shots'), hold = h('.hold', null, block, h('.shotsbox', null, shots));
  const walk = walker((el) => {
    if (el.dataset.strip) current?.shelf?.show(walk.col, view.w - 144);
    hints();
  });
  let current = null, seen = '';
  /// What the page says about the chosen game, or about all of them on a card. The progress is not part of it.
  const facts = (item) => JSON.stringify((item?.card ? games() : item ? [item] : []).map((o) => [o.appid, o.installed, isRunning(o), played(o), lastPlayed(o)]));
  const gameBlock = (o) => {
    const main = pill(playLabel(o), () => play(game(o.appid) ?? o)), more = pill('Details', () => { sound('Confirm'); open(detailsPage(o)); });
    const heart = h('.pill.round.f', { press: () => { const yes = !isFavorite(o); setFavorite(o, yes); sound('Key'); heart.classList.toggle('loved', yes); move(heart, [{ transform: 'scale(.8)' }, { transform: 'none' }], 260); } }, h('i.mdl.empty', { textContent: '\uEB51' }), h('i.mdl.full', { textContent: '\uEB52' }));
    heart.classList.toggle('loved', isFavorite(o));
    const stats = h('.stats', null, stat('PLAYTIME', hours(played(o))), stat('LAST PLAYED', ago(lastPlayed(o))), stat('PLATFORM', platform(o)));
    const logo = logoArt(o), chip = isRunning(o) && h('.chip', { textContent: 'NOW PLAYING' });
    const el = h('.gameblock', null, h('.logobox', null, logo), chip, h('.pills', null, main, more, heart), stats);
    slideIn(logo, -30, 0, 300);
    const add = (s) => { if (el.isConnected) { stats.append(s); fadeIn(s, 200); } };
    timeToBeat(o).then((t) => { if (t?.some(Boolean)) add(stat('TIME TO BEAT', hours(t[1] || t[0] || t[2]))); }).catch(quietly('time to beat'));
    const cupStat = (c) => stat('ACHIEVEMENTS', `${c.got} / ${c.total}`, bar((c.got / c.total) * 100)), known = trophyCounts(o);
    if (known?.total) stats.append(cupStat(known)); // the block is not on the page yet, which `add` asks for
    if (!known && isSteamGame(o)) askTrophies(o).then((c) => { if (c?.total) add(cupStat(c)); }).catch(quietly('trophies'));
    return { el, main, rows: [[main, more, heart]] };
  };
  const showShots = async (o, mine) => {
    if (!setting('screenshots')) return;
    let list = [];
    try { list = isSteamGame(o) ? (await storePage(o.appid))?.shots ?? [] : []; } catch (e) { quietly('screenshots')(e); }
    if (mine !== turn || !page.awake) return;
    if (!list.length) { shots.replaceChildren(text('noshots', 'No screenshots for this game')); fadeIn(shots, 300); return; }
    const tiles = list.slice(0, 12).map((s, i) => { const t = h('.shot', { press: () => { sound('Confirm'); open(viewer(list.map((x) => ({ url: x.full, name: nameOf(o) })), i)); } }); t.load = () => t.append(art([s.thumb, s.full])); return t; });
    current.shelf = shelf(null, tiles, 470);
    current.shelf.show(0, view.w - 144);
    shots.replaceChildren(current.shelf.el);
    tiles.forEach((t, i) => i < 5 && rise(t, i * 40, 12, 280));
    walk.set([...current.rows, tiles], true);
    if (level === 'row') walk.el?.classList.remove('on');
  };
  /// Fills everything below the row. While the row is moving nothing is built; it waits until the highlight rests.
  const show = () => {
    const item = row.item, mine = ++turn;
    rest.forEach(clearTimeout); rest = [];
    seen = facts(item);
    narrow();
    showRow();
    hold.classList.add('leaving');
    if (!item) { hero.show([]); block.replaceChildren(); shots.replaceChildren(); hold.classList.remove('leaving'); walk.set([[]]); return; }
    const after = (ms, fn) => rest.push(setTimeout(() => { if (mine === turn && page.awake) fn(); }, ms));
    if (!item.card && isSteamGame(item)) after(60, () => askDetails(item));
    after(REST.block, () => {
      current = item.card ? item.page() : gameBlock(item);
      block.replaceChildren(current.el);
      shots.replaceChildren();
      hold.classList.remove('leaving');
      hold.classList.toggle('low', !item.card && !setting('screenshots'));
      walk.set(current.rows);
      if (level === 'row') walk.el?.classList.remove('on');
      current.changed = () => { walk.set(current.rows, true); if (level === 'row') walk.el?.classList.remove('on'); };
      hints();
    });
    after(REST.art, () => hero.show(item.card ? item.art?.() ?? [] : heroes(item)));
    if (item.card) return;
    after(REST.shots, () => showShots(item, mine));
    if (setting('trailerDelay')) after(setting('trailerDelay'), () => widen(item, mine));
  };

  // --- the trailer inside the chosen tile
  const widen = async (o, mine) => {
    if (level !== 'row' || moving || running() || top() !== page || steamIsBusy()) return;
    const movie = await trailerOf(o).catch(quietly('trailer'));
    if (!movie || mine !== turn || level !== 'row' || top() !== page) return;
    const tile = row.el, box = tile.querySelector('.pic');
    const mark = h('i.mdl.soundmark', { textContent: trailerSound ? '\uE767' : '\uE74F' });
    const film = startTrailer(box, movie, 240, () => {
      if (mine !== turn) return;
      wide = { ...wide, on: true };
      tile.classList.add('wide');
      hold.classList.add('down');
      name.style.opacity = 0;
      row.draw();
      box.append(mark);
    }, narrow);
    wide = { film, mark, tile, timer: setTimeout(narrow, TRAILER_MS) };
  };
  const narrow = () => {
    if (!wide) return;
    clearTimeout(wide.timer);
    wide.film.stop(); wide.mark.remove(); wide.tile.classList.remove('wide');
    wide = null;
    hold.classList.remove('down');
    name.style.opacity = '';
    row.draw();
  };

  // --- hints
  const left = [prompt('View', 'Collection', 'Search'), prompt('Menu', 'Menu', 'Settings')], right = h('.side');
  const hints = () => {
    const item = row.item, keys = moving ? [['Left', '◄ ►'], ['A', 'Done']] : level !== 'row' ? [['B', 'Back'], ['A', 'Select']] : !item ? [] : item.card ? [['A', 'Open']] : [['R3', 'Trailer sound'], ['X', 'Details'], ['Y', 'Game options'], ['A', playLabel(item)]];
    const now = JSON.stringify(keys);
    if (now === right.dataset.now) return;
    right.dataset.now = now;
    right.replaceChildren(...keys.map(([b, w]) => (b === 'Left' ? h('.prompt', null, h('span.words', { textContent: `${w}  Move` })) : prompt(b, w))));
  };

  // --- what is in the row
  const items = () => [...cards(), ...gamesIn(tabs.id)];
  const at = (list) => { const i = kept[tabs.id] && list.findIndex((x) => x.appid === kept[tabs.id]); return i > 0 ? i : cards().length; };
  const fill = (d = 0, keep = true) => {
    const old = row.item, list = items(), nCards = cards().length;
    let i = keep && old ? list.findIndex((x) => (old.card ? x.card === old.card : x.appid === old.appid)) : -1;
    if (i < 0) i = keep && old ? Math.min(row.sel, list.length - 1) : at(list);
    row.fill(list, Math.min(i, list.length - 1));
    const t = TABS[tabs.id];
    empty.replaceChildren(...(list.length > nCards ? [] : [text('emptytitle', t.empty[0]), text('emptybody', t.empty[1])]));
    empty.style.left = `${ROW_X + Math.min(nCards, 7) * SLOT + 80}px`;
    if (d) move(rowBox, [{ opacity: 0, transform: `translateX(${d * 60}px)` }, { opacity: 1, transform: 'none' }], 220);
    show();
  };
  /// Takes what Steam says now. The row is only built again when other games belong in it.
  const renew = () => { tabs.renew(); const list = items(); if (!sameItems(row.items, list)) { fill(); return false; } row.renew(list); return true; };
  const tabs = tabBar((id, d) => { toRow(); if (!setting('rememberGame')) delete kept[id]; fill(d, false); });
  const toRow = () => { if (level === 'row') return; level = 'row'; walk.el?.classList.remove('on'); row.el?.classList.remove('dim'); hints(); };
  const toBlock = (el) => { narrow(); level = 'block'; walk.to(el, true); };
  const pick = (i) => {
    i = clamp(i, 0, row.items.length - 1);
    if (i === row.sel) return;
    if (moving) { if (row.items[i].card) return; row.swap(row.sel, i); showRow(); sound('navigation'); return; }
    row.pick(i); sound('navigation');
    if (row.item.appid) kept[tabs.id] = row.item.appid;
    show();
  };
  const stopMoving = () => { moving = false; rowBox.classList.remove('moving'); db().order = row.items.filter((x) => !x.card).map((o) => o.appid); save(); if (renew()) show(); notice('The new order is saved.'); };
  const act = () => { const item = row.item; if (!item) return; if (item.card) { sound('Confirm'); item.open(); } else play(item); };

  page.toCollection = () => { if (screens[0] === page) { open(collectionPage(tabs.id)); sound('Open'); } else back(); };
  page.key = (b, repeat) => {
    const isLeaving = b === 'B' && level === 'row' && !moving;
    if (b === 'View' || (isLeaving && screens[0] !== page)) { page.toCollection(); return; }
    if (isLeaving && !repeat) { open(menuPage()); return; } // there is nothing to go back to
    if (b === 'View+') { open(searchPage()); return; }
    if (b === 'Menu') { open(menuPage()); return; }
    if (b === 'Menu+') { open(settingsPage()); return; }
    const item = row.item;
    if (moving) { if (b === 'Left') pick(row.sel - 1); else if (b === 'Right') pick(row.sel + 1); else if (b === 'A' || b === 'B') { sound('Confirm'); stopMoving(); } return; }
    if (b === 'LB' || b === 'RB') { tabs.turn(b === 'LB' ? -1 : 1); return; }
    if (level === 'row') {
      const wasWide = wide?.on;
      if (wasWide && b !== 'R3' && b !== 'Left' && b !== 'Right') narrow();
      if (b === 'Left' || b === 'Right') pick(row.sel + (b === 'Left' ? -1 : 1));
      else if (b === 'LT') pick(cards().length); else if (b === 'RT') pick(row.items.length - 1);
      else if (b === 'Down' && walk.el) { sound('navigation'); toBlock(walk.rows[0].items[0] ?? walk.el); }
      else if (repeat || !item) return;
      else if (b === 'A') act();
      else if (item.card) return;
      else if (b === 'X') { sound('Confirm'); open(detailsPage(item)); }
      else if (b === 'Y') open(optionsPage(item));
      else if (b === 'R3') { trailerSound = !trailerSound; if (wide) { wide.film.video.muted = !trailerSound; wide.mark.textContent = trailerSound ? '\uE767' : '\uE74F'; } sound('Key'); }
      return;
    }
    if (b === 'B' || (b === 'Up' && walk.row === 0)) { sound('navigation'); toRow(); return; }
    if (walk.key(b, repeat)) return;
    if (item && !item.card && b === 'X') open(detailsPage(item)); else if (item && !item.card && b === 'Y') open(optionsPage(item));
  };
  page.hover = (el) => { if (!el.classList.contains('tile') && walk.rows.some((r) => r.items.includes(el)) && (level === 'row' || walk.el !== el)) toBlock(el); };
  page.click = (el) => {
    if (el.dataset.click) { el.press(); return; }
    if (el.classList.contains('tile')) { toRow(); if (el.index === row.sel) act(); else pick(el.index); return; }
    toBlock(el); el.press();
  };
  page.wake = () => { page.awake = true; tick(); topTrophies.hidden = !setting('topTrophies'); const { stale, news } = page; page.stale = page.news = false; if (stale) { tabs.renew(); fill(); } else if (!news || renew()) show(); };
  page.sleep = () => { page.awake = false; turn++; rest.forEach(clearTimeout); narrow(); };
  page.closed = () => { toRow(); page.sleep(); };
  page.el = h('.home', null, hero.el, h('.shades'), h('.topbar', null, power, tabs.el, h('.right', null, song, topTrophies, who, time)), rowBox, hold, prompts(left, []));
  page.el.querySelector('.prompts').lastChild.replaceWith(right);
  return Object.assign(page, {
    tabs, isOn: (card) => row.item?.card === card, refill: () => { if (page.awake) { tabs.renew(); fill(); } else page.stale = true; },
    /// Something in the library changed. While a game downloads that is every second or so, mostly for its progress alone.
    update() {
      if (!page.awake || moving) { page.news = true; return; }
      if (!renew()) return;
      if (facts(row.item) !== seen) { show(); return; }
      if (row.item && !row.item.card) current?.main?.say(playLabel(row.item));
      hints();
    },
    /// Shows a game on this page, in the tab that is open or else in All games.
    find(o) { let list = items(), i = list.findIndex((x) => x.appid === o.appid); if (i < 0) { tabs.set('all'); list = items(); i = list.findIndex((x) => x.appid === o.appid); } if (i < 0) return false; toRow(); row.fill(list, i); if (page.awake) show(); return true; },
    begin(tab) { tabs.set(tab); row.fill(items(), setting('firstGame') ? cards().length : 0); },
    startMoving() { if (!canMove(tabs.id)) { notice(`${TABS[tabs.id].name} is sorted by itself. Choose "Steam's order" under Menu > Sort this tab to arrange it.`); return; } moving = true; rowBox.classList.add('moving'); hints(); },
    repaint() { if (page.awake && row.item?.card) hero.show(row.item.art?.() ?? []); },
    song: (words) => { song.replaceChildren(...(words && setting('nowPlaying') ? [mdl(0xe8d6), h('span', { textContent: words })] : [])); },
  });
})();

/// Play, resume or install, whichever fits.
const play = (o) => {
  if (isRunning(o)) { sound('Confirm'); resumeGame(o); return; }
  if (!o.installed) { sound('Confirm'); if (progressOf(o)) go('/downloads'); else installGame(o); return; }
  launch(o);
};
