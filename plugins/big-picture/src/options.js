// Pages that are a list of rows: Game options, and the lists inside it.
/// One row: a label, a line under it, and a switch, a value or an arrow at the right.
const optionRow = (e) => {
  const side = e.toggle ? h('.switch', null, h('i')) : h('.value', null, e.slider && h('.slider', null, h('i')), e.value && h('span'), e.opens && mat(0xe5cc), e.check && mat(0xe5ca));
  const row = h(`.option.f${e.sub ? '' : '.short'}${e.warn ? '.warn' : ''}`, null, e.icon && mat(e.icon), h('.optionwords', null, h('b', { textContent: e.name }), e.sub && h('small', { textContent: e.sub })), side);
  row.renew = () => { if (e.toggle) side.classList.toggle('yes', !!e.toggle()); if (e.value) side.querySelector('span').textContent = e.value(); if (e.slider) side.querySelector('i').style.transform = `scaleX(${e.slider() / 100})`; };
  row.press = () => { sound(e.toggle || e.turn ? 'Key' : 'Confirm'); (e.act ?? (() => e.turn?.(1)))(); row.renew(); };
  row.turn = e.turn && ((d) => { e.turn(d); sound('Key'); row.renew(); });
  row.renew();
  return row;
};
const listPage = (crumbs, title, entries) => {
  const page = { small: true }, list = h('.optionlist'), walk = walker((el) => scrollTo(list, el));
  const fill = (keep) => { const rows = entries().filter(Boolean).map(optionRow); list.replaceChildren(...rows); walk.set(rows.map((r) => [r]), keep); if (!keep) rows.slice(0, 10).forEach((r, i) => rise(r, 30 + i * 35, 12, 260)); };
  page.key = (b, repeat) => { if (b === 'B') back(); else if ((b === 'Left' || b === 'Right') && walk.el?.turn) walk.el.turn(b === 'Left' ? -1 : 1); else walk.key(b, repeat); };
  withMouse(page, walk);
  page.renew = () => fill(true);
  page.wake = () => { if (page.shown) fill(true); page.shown = true; };
  page.el = h('.options', null, h('.optionbox', null, text('crumbs', crumbs), text('optiontitle', title), h('.optionwindow', null, list)), prompts([prompt('B', 'Back')], [prompt('A', 'Select')], '.overprompts'));
  fill();
  sound('Open');
  return page;
};

const STATUSES = ['Not set', 'Plan to play', 'Playing', 'Played', 'Beaten', 'Completed', 'On hold', 'Abandoned'].map((s) => [s, s]);
const optionsPage = (o) => {
  const id = o.appid, page = listPage('GAME OPTIONS', nameOf(o), () => [
    { name: playLabel(o) === 'Install' ? 'Install' : isRunning(o) ? 'Resume' : 'Play', icon: o.installed ? 0xe037 : 0xe2c4, act: () => { close(page, 0); play(o); } },
    isRunning(o) && { name: 'Close game', icon: 0xe5cd, warn: true, act: () => askStop(o) },
    isSteamGame(o) && { name: 'Achievements', sub: "What you've unlocked in this game.", icon: 0xea65, opens: true, act: () => open(trophyPage(o)) },
    { name: 'Move', sub: 'Change its place on Spotlight.', icon: 0xe8d4, act: () => { closeAll(); if (top() !== home) open(home); if (home.find(o)) home.startMoving(); } },
    { name: 'Favorite', sub: tabIds().includes('favorites') ? 'On your Favorites tab.' : "In Steam's Favorites.", icon: 0xe838, toggle: () => isFavorite(o), act: () => setFavorite(o, !isFavorite(o)) },
    { name: 'Hidden', sub: 'Hidden games stay out of your lists.', icon: 0xe8f5, toggle: () => collectionStore.BIsHidden(id), act: () => setHidden(o, !collectionStore.BIsHidden(id)) },
    { name: 'Collections', sub: 'The Steam collections this game is in.', icon: 0xe8f1, opens: true, act: () => open(collectionsOf(o)) },
    { name: 'Completion status', icon: 0xe86c, value: () => db().status[id] ?? 'Not set', act: () => choose('Completion status', STATUSES, db().status[id] ?? 'Not set', (v) => { if (v === 'Not set') delete db().status[id]; else db().status[id] = v; save(); }) },
    steamthing.settings.key && isSteamGame(o) && { name: 'Next square art', sub: 'Show another square picture from SteamGridDB on Spotlight.', icon: 0xe41f, act: () => nextSquare(o) },
    isSteamGame(o) && { name: 'Store page', sub: 'Price, trailer and pictures.', icon: 0xe8cc, opens: true, act: () => open(storeGame(id)) },
    isSteamGame(o) && { name: 'Community hub', sub: 'Guides, discussions and screenshots.', icon: 0xe7ef, act: systemIcon(() => openWeb(`https://steamcommunity.com/app/${id}`)) },
    { name: 'Controller layout', sub: "Steam's button settings for this game.", icon: 0xe338, act: leaveTo(`/app/${id}/controllerconfigurator`) },
    { name: 'Properties', sub: 'Launch options, updates, betas, cloud saves and files.', icon: 0xe3c9, act: leaveTo(`/app/${id}/properties`) },
    { name: "Steam's page", sub: 'Friends, guides and activity, as Steam shows them.', icon: 0xe88f, act: leaveTo(`/library/app/${id}`) },
    { name: 'Refresh screenshots', sub: "Fetch this game's store pictures again.", icon: 0xe5d5, act: () => { answers.delete(`page${id}`); notice(`Getting screenshots for ${nameOf(o)} again.`); } },
    o.installed && { name: 'Uninstall', icon: 0xe872, warn: true, act: () => ask(0xe74d, `Uninstall ${nameOf(o)}?`, 'Steam takes it off this PC. It stays in your library.', 'Uninstall', () => uninstallGame(o)) },
  ]);
  return page;
};
const collectionsOf = (o) => listPage('GAME OPTIONS  ›  COLLECTIONS', nameOf(o), () => {
  const mine = collectionStore.userCollections.filter((c) => c.id.startsWith('uc-'));
  if (!mine.length) return [{ name: 'Nothing here yet', sub: 'Collections you make in Steam show up here.', act: () => {} }];
  const has = (c) => c.allApps.some((a) => a.appid === o.appid);
  return mine.map((c) => (c.bIsDynamic ? { name: c.displayName, sub: 'Steam fills this one by itself.', value: () => (has(c) ? 'Yes' : 'No'), act: () => {} } : { name: c.displayName, icon: 0xe2c7, toggle: () => has(c), act: () => { collectionStore.AddOrRemoveApp([o.appid], !has(c), c.id); relist(); } }));
});
const nextSquare = async (o) => {
  notice('Looking for another square picture…', 2000);
  const urls = db().squares[o.appid]?.urls?.length ? db().squares[o.appid].urls : await askSquares(o);
  if (!urls.length) { notice('No square art found for this game.'); return; }
  const now = urls.indexOf(knownSquare(o));
  db().squares[o.appid].pick = urls[(now + 1) % urls.length];
  save();
  sound('Success');
  notice('New square art');
  home.refill();
};
