// The settings of this interface. Steam's own settings are a page of Steam's.
const YES = (key, name, sub) => ({ key, name, sub, toggle: () => setting(key), act: () => setSetting(key, !setting(key)) });
const ONE = (key, name, sub, values) => ({ key, name, sub, value: () => values.find(([v]) => v === setting(key))?.[1] ?? String(setting(key)), turn: (d) => { const i = values.findIndex(([v]) => v === setting(key)); setSetting(key, values[(i + d + values.length) % values.length][0]); } });
const SETTINGS = {
  'Start-up': [0xeb9b, () => [
    YES('who', "Who's playing?", 'Pick an account when Big Picture opens, if more than one is signed in on this PC.'),
    ONE('start', 'Start on', 'The page Big Picture opens on, from the next time.', [['collection', 'Collection'], ['spotlight', 'Spotlight']]),
    YES('firstGame', 'Spotlight starts on the first game', 'Off: it starts on the cards before it.'),
  ]],
  Navigation: [0xe88a, () => [
    YES('hints', 'Button hints', 'What each button does, along the bottom.'),
    ONE('buttons', 'Button names', "Which controller's buttons the hints name.", [[undefined, 'Automatic'], ['xbox', 'Xbox'], ['sony', 'PlayStation']]),
  ]],
  Spotlight: [0xe8f1, () => [
    YES('cardCaptures', 'Captures card', 'Your screenshots, before the games.'), YES('cardActivity', 'Activity card', 'What you play and how much.'), YES('cardTrophies', 'Achievements card', 'Your trophies from every game.'),
    YES('cardSurprise', 'Surprise me card', 'Steam picks a game for you.'), YES('cardNews', 'News card', 'Headlines about the games you play.'), YES('cardStore', 'Store card', 'Free games, sales and new releases.'), YES('cardCollection', 'Collection card', 'Opens Collection. The View button does that too.'),
    YES('cardPictures', 'Pictures under cards', 'The latest captures, games and ideas under their cards.'),
    ONE('trailerDelay', 'Trailer delay', 'How long to rest on a game before its trailer plays.', [[1000, '1 s'], [2500, '2.5 s'], [5000, '5 s'], [0, 'Never']]),
    YES('trailerSound', 'Trailer sound', 'Trailers start with their sound on.'),
    ONE('firstTab', 'First tab', 'Your favorites, or one of your Steam collections.', [['favorites', 'Favorites'], ...myCollections().map((c) => [c.id, c.displayName])]),
    ONE('startTab', 'Starting tab', 'The tab Big Picture opens on.', [['first', 'The first tab'], ...['installed', 'recent', 'all'].map((id) => [id, TABS[id].name])]),
    ONE('manyTabs', 'Filter tabs', 'The four tabs, your own Steam collections, or both.', [['usual', 'The four'], ['collections', 'My collections'], ['both', 'Both']]),
    YES('rememberGame', 'Remember the game in each tab', 'Switching tabs comes back to the game you were on.'),
    YES('screenshots', 'Screenshots on Spotlight', "The game's pictures under its buttons."),
    YES('moreLike', 'More like this', "Similar games from your library on a game's page."),
  ]],
  'Sound & music': [0xe050, () => [
    YES('sounds', 'Interface sounds', 'Sounds when you move, select and go back.'),
    { ...ONE('volume', 'Sound volume', 'How loud those sounds are.', [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((n) => [n, `${n}%`])), slider: () => setting('volume') },
    YES('quietLaunch', 'Quiet loading screen', 'A starting game stays quiet until it shows.'),
    YES('nowPlaying', 'Show what is playing', "The song Steam's music player plays, in the top bar."),
  ]],
  Look: [0xe40a, () => [
    ONE('wallpaper', 'Wallpaper', 'The picture behind the cards and games without art.', WALLPAPERS),
    ONE('sizing', 'Background sizing', 'Fill crops the picture, Fit shows all of it, Stretch changes its shape.', [['cover', 'Fill'], ['contain', 'Fit'], ['fill', 'Stretch']]),
    ONE('shade', 'Background shade', 'How dark the shade over the pictures is.', [['light', 'Lighter'], ['normal', 'As needed'], ['deep', 'Deeper']]),
    YES('avatar', 'Profile in the top bar', 'Your avatar beside the clock.'), YES('topTrophies', 'Achievements in the top bar', 'A button for your trophies beside the clock.'), YES('battery', 'Battery in the top bar', 'Shown when this PC has a battery.'),
    YES('clock24', '24-hour clock', ''), YES('textShadow', 'Text shadow', 'A soft halo behind text so it reads over bright pictures.'),
    ONE('square', 'Square art format', 'Which kind comes first from SteamGridDB. Game options > Next square art shows another one.', [['png', 'PNG'], ['jpg', 'JPG']]),
  ]],
  Games: [0xe338, () => [
    ONE('launchStyle', 'Launch screen style', 'What shows while a game starts.', [['art-logo', 'Art and logo'], ['art', 'Art only'], ['logo', 'Logo on black'], ['title', 'Minimal title']]),
    YES('launchMotion', 'Launch screen motion', 'The art zooms in slowly.'),
    ONE('launchShade', 'Launch screen shade', 'How dark the art is.', [['none', 'None'], ['soft', 'Soft'], ['dark', 'Dark']]),
    YES('storeTrailers', 'Store trailers', "A game's trailer plays behind its Store page."),
    ONE('storeTab', 'Store opens on', 'The tab the Store page starts on.', STORE_TABS.map((t) => [t.id, t.name])),
    ONE('surprise', 'Surprise me games', 'Which games it picks from.', [['installed', 'Installed'], ['unplayed', 'Not played yet'], ['all', 'All']]),
  ]],
  Collection: [0xe8ef, () => [ONE('logoPlace', 'Logo position', "The game's logo and details centered or at the left.", [['center', 'Center'], ['left', 'Left']]), YES('collectionTrailers', 'Collection trailers', 'Rest on a game and its trailer plays.')]],
  Advanced: [0xe869, () => [
    ONE('idleMinutes', 'Idle screen', 'When nothing is pressed for this long, your games drift by.', [[0, 'Never'], [2, '2 min'], [5, '5 min'], [10, '10 min'], [30, '30 min']]),
    { name: 'Reset settings', sub: 'Every switch and choice goes back to how it was. Your order, hearts and statuses stay.', act: () => ask(0xe72c, 'Reset these settings?', 'Every switch and choice goes back to how it was.', 'Reset', () => { db().settings = {}; save(); sound('Success'); changed.dispatchEvent(new CustomEvent('setting', { detail: '' })); top().renew?.(); }) },
  ]],
};
const settingsPage = () => {
  const page = { small: true }, groups = Object.keys(SETTINGS), names = ['Search', 'Changed', ...groups], ICON = { Search: 0xe8b6, Changed: 0xe889 };
  const list = h('.optionlist'), title = text('grouptitle'), note = text('groupnote');
  let inside = false, options = [];
  const inner = walker((el) => scrollTo(list, el));
  const all = () => groups.flatMap((g) => SETTINGS[g][1]().map((e) => ({ ...e, group: g })));
  const rows = names.map((n) => h('.group.f', { press: () => enter() }, mat(ICON[n] ?? SETTINGS[n][0]), h('span', { textContent: n })));
  const outer = walker(() => showGroup());
  const showGroup = (keep) => {
    const n = names[outer.row];
    if (!n) return;
    title.textContent = n.toUpperCase();
    options = n === 'Search' ? [] : n === 'Changed' ? all().filter((e) => e.key && e.key in db().settings) : SETTINGS[n][1]();
    note.textContent = n === 'Search' ? 'Press A and type what you are looking for.' : options.length ? '' : 'Nothing is changed. Every setting is as it came.';
    const made = options.map(optionRow);
    list.replaceChildren(...made);
    inner.set(made.map((r) => [r]), keep);
    if (!keep) { list.style.transform = ''; made.slice(0, 9).forEach((r, i) => rise(r, i * 40, 10, 220)); }
    mark();
  };
  const mark = () => { page.el?.classList.toggle('inside', inside); if (!inside) inner.el?.classList.remove('on'); else inner.el?.classList.add('on'); rows.forEach((r, i) => r.classList.toggle('chosen', i === outer.row)); };
  const enter = () => { if (names[outer.row] === 'Search') { open(findSetting()); return; } if (options.length) { inside = true; sound('navigation'); mark(); } };
  const findSetting = () => typingPage({
    title: 'Find a setting', placeholder: 'Type what it does', nothing: 'Settings show here as you type.', none: 'No setting like that.', cls: '.findsetting',
    find: (q) => { const want = simple(q).trim(); return want ? all().filter((e) => simple(`${e.name} ${e.sub ?? ''}`).includes(want)).slice(0, 12) : []; },
    make: (e) => h('.settinghit', null, h('b', { textContent: e.name }), h('small', { textContent: e.group })),
    pick: (e, p) => { close(p, 0); outer.go(names.indexOf(e.group), 0, true); showGroup(); inside = true; inner.go(options.findIndex((x) => x.name === e.name), 0, true); mark(); },
  });
  page.renew = () => showGroup(true);
  page.key = (b, repeat) => {
    if (b === 'Y' && !repeat) { copyLog(); return; }
    if (!inside) { if (b === 'B' || b === 'Menu') back(); else if (b === 'Right') enter(); else outer.key(b, repeat); return; }
    if ((b === 'Left' || b === 'Right') && inner.el.turn) { inner.el.turn(b === 'Left' ? -1 : 1); return; }
    if (b === 'B' || b === 'Left') { inside = false; sound('Back'); mark(); return; }
    inner.key(b, repeat);
  };
  page.click = (el) => { if (rows.includes(el)) { inside = false; outer.to(el, true); showGroup(); mark(); } else if (el.dataset.click) el.press(); else { inside = true; inner.to(el, true); mark(); el.press(); } };
  page.el = h('.settings', null, h('.settingsleft', null, h('.settingshead', null, steamMark(), h('div', null, text('settingstitle', 'Settings'), text('settingssub', 'Steam Big Picture'))), rows[0], rows[1], h('.rule'), rows.slice(2)), h('.settingsright', null, title, note, h('.optionwindow', null, list)), prompts([prompt('B', 'Back'), prompt('Y', 'Copy log')], [prompt('A', 'Select')], '.overprompts'));
  outer.set(rows.map((r) => [r]));
  outer.go(2, 0, true);
  showGroup();
  rows.forEach((r, i) => rise(r, 40 + i * 40, 12, 260));
  sound('Open');
  return page;
};
/// What helps to find a fault, without names or keys.
const copyLog = () => {
  const facts = { window: `${innerWidth} x ${innerHeight} at ${devicePixelRatio}`, games: games().length, page: top()?.el.className, settings: db().settings, sessions: db().sessions.length, brokenPictures: [...broken].slice(-20), browser: navigator.userAgent };
  const area = h('textarea', { value: JSON.stringify(facts, null, 1) });
  root.append(area); area.select();
  document.execCommand('copy');
  area.remove();
  notice('Copied. Paste it into a message to report a problem.');
};
