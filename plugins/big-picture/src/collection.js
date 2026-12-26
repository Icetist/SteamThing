// Every game as a cover, by name, with the chosen game above.
const COVER = 201.8, PER_VIEW = () => Math.max(4, Math.floor((view.w - 2 * 66 + 15) / COVER)), COVER_REST = 120;
/// The row of covers along the bottom, as the library and the store have it. `make` gives the inside of a cover.
const coverRow = (strip, make, press) => {
  let first = 0;
  const row = reel(strip, {
    before: 12, after: 14,
    make: (x) => { const t = h('.cover.f', { press: () => press(row.item) }, h('.ring'), make(x)); t.dataset.strip = '1'; return t; },
    place: (el, i, sel) => { el.style.transform = `translateX(${i * COVER}px) scale(${i === sel ? 1.05 : 1})`; el.classList.toggle('on', i === sel); },
  });
  row.start = () => { first = 0; };
  /// Slides just far enough to show the chosen cover.
  row.follow = () => {
    const n = PER_VIEW();
    first = clamp(clamp(first, row.sel - n + 1, row.sel), 0, Math.max(0, row.items.length - n));
    strip.style.transform = `translateX(${-first * COVER}px)`;
  };
  return row;
};
const collectionPage = (tab) => {
  const { time, who, power, tick } = topParts(), page = { wheel: 'x', tick }, hero = backdrop('.homehero'), film = h('.collectionfilm'), info = h(`.info${setting('logoPlace') === 'left' ? '.leftlogo' : ''}`), cups = h('.cups');
  let turn = 0, rest = [], playing = null, seen = '';
  const facts = (o) => JSON.stringify(o ? [o.appid, isRunning(o), played(o), lastPlayed(o)] : []);
  const strip = h('.coverstrip'), empty = h('.collectionempty');
  const row = coverRow(strip, (o) => h('.pic', null, art(covers(o), '', (img) => img.replaceWith(text('noart', nameOf(o))))), (o) => play(o));
  const show = () => {
    const o = row.item, mine = ++turn;
    row.follow();
    rest.forEach(clearTimeout); rest = [];
    playing?.stop(); playing = null; film.classList.remove('in');
    info.classList.add('leaving'); cups.classList.add('leaving');
    empty.hidden = !!o; seen = facts(o);
    playHint.say(o ? playLabel(o) : 'Play');
    if (!o) { hero.show([]); return; }
    const after = (ms, fn) => rest.push(setTimeout(() => { if (mine === turn && page.awake) fn(); }, ms));
    after(COVER_REST, () => {
      const logo = logoArt(o), stats = h('.stats', null, stat('PLAYTIME', hours(played(o))), stat('LAST PLAYED', ago(lastPlayed(o))), stat('PLATFORM', platform(o)), released(o) ? stat('RELEASED', String(new Date(released(o) * 1000).getFullYear())) : null);
      info.replaceChildren(h('.logobox', null, logo), stats, text('genres', genres(o, 3).join('  ·  ')));
      info.classList.remove('leaving');
      slideIn(info, -24, 0, 300);
      timeToBeat(o).then((t) => { if (mine === turn && t?.some(Boolean)) stats.append(stat('TIME TO BEAT', hours(t[1] || t[0] || t[2]))); }).catch(quietly('time to beat'));
      const cup = (c) => {
        if (mine !== turn || !c?.total) return;
        const p = (c.got / c.total) * 100;
        cups.replaceChildren(h('.cupcircle', null, trophy('Platinum', 28)), h('.cupwords', null, text('k', 'ACHIEVEMENTS'), h('.cupline', null, h('b', { textContent: c.got }), h('span', { textContent: ` / ${c.total}` }), h('em', { textContent: `${Math.floor(p)}%` })), bar(p)));
        cups.classList.remove('leaving');
      };
      const known = trophyCounts(o);
      if (known) cup(known); else if (isSteamGame(o)) askTrophies(o).then(cup).catch(quietly('trophies'));
    });
    after(REST.art, () => { if (isSteamGame(o)) askDetails(o); hero.show(heroes(o)); });
    if (setting('collectionTrailers') && setting('trailerDelay')) after(setting('trailerDelay') + 500, async () => {
      const movie = await trailerOf(o).catch(quietly('trailer'));
      if (!movie || mine !== turn || !page.awake || running()) return;
      playing = startTrailer(film, movie, 800, () => film.classList.add('in'), () => { film.classList.remove('in'); });
    });
  };
  const list = () => { const all = gamesIn(tabs.id); return db().sorts[tabs.id] || TABS[tabs.id].sort ? all : all.sort(byName); };
  const fill = (d = 0, keep) => {
    const all = list(), at = keep ? all.findIndex((o) => o.appid === keep.appid) : 0;
    if (!keep) row.start();
    row.fill(all, Math.max(0, at));
    if (d) move(strip.parentElement, [{ opacity: 0, transform: `translateX(${d * 60}px)` }, { opacity: 1, transform: 'none' }], 220);
    show();
  };
  const renew = () => { tabs.renew(); const all = list(); if (!sameItems(row.items, all)) { fill(0, row.item); return false; } row.renew(all); return true; };
  const tabs = tabBar((_, d) => fill(d));
  tabs.set(tab);
  const pick = (i) => { i = clamp(i, 0, row.items.length - 1); if (i === row.sel) return; row.pick(i); sound('navigation'); show(); };
  const filter = () => {
    const all = games().length, options = myCollections().map((c) => [c.id, `${c.displayName} (${c.visibleApps.filter(isPlayable).length})`]);
    if (!options.length) { notice('You have no collections yet. Make one in Steam and it shows up here.'); return; }
    choose('Collections', [['all', `All games (${all})`], ...options], tabs.id, (id) => { pickedTab = id === 'all' ? '' : id; tabs.set(id); fill(); });
  };
  const filterHint = prompt('R3', 'Filter'), playHint = prompt('A', 'Play');
  const toSpotlight = () => { if (setting('rememberGame') && row.item) home.find(row.item); else home.tabs.set(tabs.id); home.refill(); open(home); sound('Open'); };
  page.tabs = tabs;
  page.key = (b, repeat) => {
    const o = row.item;
    if (screens[0] !== page && (b === 'View' || b === 'B')) { back(); return; }
    if (b === 'View') { toSpotlight(); return; }
    if (b === 'B') { if (!repeat) open(menuPage()); return; } // the first page: there is nothing to go back to
    if (b === 'View+') { open(searchPage()); return; }
    if (b === 'Menu') { open(menuPage()); return; }
    if (b === 'Menu+') { open(settingsPage()); return; }
    if (b === 'LB' || b === 'RB') tabs.turn(b === 'LB' ? -1 : 1);
    else if (b === 'Left' || b === 'Right') pick(row.sel + (b === 'Left' ? -1 : 1));
    else if (b === 'Up' || b === 'Down') pick(row.sel + (b === 'Up' ? -PER_VIEW() : PER_VIEW()));
    else if (b === 'LT') pick(0); else if (b === 'RT') pick(row.items.length - 1);
    else if (repeat) return;
    else if (b === 'R3') filter();
    else if (!o) return;
    else if (b === 'A') play(o);
    else if (b === 'X') { sound('Confirm'); open(detailsPage(o)); }
    else if (b === 'Y') open(optionsPage(o));
  };
  page.click = (el) => { if (el.dataset.click) el.press(); else if (el.index === row.sel) el.press(); else pick(el.index); };
  // The first time it opens on the game played last, so its picture and Play are there at once.
  page.wake = () => { page.awake = true; tick(); const { stale, news } = page; page.stale = page.news = false; if (!row.items.length) fill(0, [...list()].sort(byLast)[0]); else if (stale) fill(0, row.item); else if (!news || renew()) show(); };
  page.sleep = () => { page.awake = false; turn++; rest.forEach(clearTimeout); playing?.stop(); playing = null; film.classList.remove('in'); };
  /// Shows a game here, in the tab that is open or else in All games.
  page.find = (o) => { if (!list().some((x) => x.appid === o.appid)) tabs.set('all'); fill(0, o); return row.item?.appid === o.appid; };
  page.closed = () => { page.sleep(); if (row.item && setting('rememberGame')) home.find(row.item); };
  page.refill = () => { tabs.renew(); if (page.awake) fill(0, row.item); else page.stale = true; };
  /// Something in the library changed, while a game downloads mostly its progress.
  page.update = () => {
    if (!page.awake) { page.news = true; return; }
    if (!renew()) return;
    if (facts(row.item) !== seen) show(); else if (row.item) playHint.say(playLabel(row.item));
  };
  empty.append(text('emptytitle', 'Nothing in this tab yet'), text('emptybody', 'LB / RB show the other tabs.'));
  page.el = h('.collection', null, hero.el, film, h('.shades'), h('.topbar', null, power, tabs.el, h('.right', null, who, time)), info, cups, h('.covers', null, strip), empty, prompts([prompt('View', 'Spotlight', 'Search'), prompt('Menu', 'Menu', 'Settings')], [playHint, prompt('X', 'Details'), prompt('Y', 'Game options'), filterHint], '.collectionprompts'));
  return page;
};
