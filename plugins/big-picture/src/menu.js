// The menu along the bottom, and the small panels that open above it.
const systemIcon = (act) => () => { closeAll(); act(); };
const leaveTo = (path) => systemIcon(() => steamPage(path));
const toDesktop = systemIcon(() => SteamClient.UI.ExitBigPictureMode?.() ?? SteamClient.UI.SetUIMode(7));
const POWER = [
  [0xef44, 'Sleep', 'The PC goes to sleep.', () => SteamClient.System.SuspendPC()],
  [0xf053, 'Restart', 'The PC restarts. Anything unsaved is lost.', () => SteamClient.System.RestartPC()],
  [0xe8ac, 'Shut down', 'The PC shuts down. Anything unsaved is lost.', () => SteamClient.System.ShutdownPC()],
  [0xe9ba, 'Exit Steam', 'Steam closes. Running games are closed too.', () => SteamClient.User.StartShutdown(false)],
];
const WALLPAPERS = [['0-dot-hands', 'Dot hands'], ['1-twisted-stairs', 'Twisted stairs'], ['2-layers-deep', 'Layers deep'], ['3-layers-stacked', 'Layers stacked'], ['none', 'Plain black']];
const pickWallpaper = () => choose('Wallpaper', WALLPAPERS, setting('wallpaper'), (v) => setSetting('wallpaper', v));

const menuPage = () => {
  const page = { small: true, wheel: 'x' }, o = running(), sortTab = screens.findLast((s) => s.tabs).tabs.id;
  const items = [
    o && { icon: 0xe5cd, name: `Close ${nameOf(o)}`, sub: 'Close game', act: () => { close(page); askStop(o); } },
    { icon: 0xe853, picture: account.avatar, name: account.name || 'Switch profile', sub: 'Switch profile', act: () => { close(page, 0); open(whoPage()); } },
    { icon: 0xe3c9, name: 'Edit profile', act: systemIcon(() => openWeb('https://steamcommunity.com/my/edit/info')) },
    { icon: 0xe40a, name: 'Theme', sub: 'Vantablack', act: () => { close(page, 0); pickWallpaper(); } },
    { icon: 0xe429, name: 'Steam settings', sub: 'How Big Picture looks', act: () => { close(page, 0); open(settingsPage()); } },
    { icon: 0xe050, name: 'Sound', sub: `${setting('volume')}%`, act: (cell) => panel(cell, soundRows()) },
    { icon: 0xe164, name: 'Sort this tab', sub: SORTS[db().sorts[sortTab] ?? ''], act: () => { close(page, 0); sortBy(sortTab); } },
    { icon: 0xe405, name: 'Music', sub: 'Your music player', act: (cell) => panel(cell, MUSIC) },
    { icon: 0xe8ac, name: 'Power', act: (cell) => panel(cell, POWER.map(([icon, name, body, act]) => ({ icon, name, act: () => { close(page); ask(name === 'Sleep' ? 0xe708 : 0xe7e8, `${name}?`, body, name, act); } }))) },
    { icon: 0xe2c4, name: 'Downloads', sub: 'Updates and installs', act: leaveTo('/downloads') },
    { icon: 0xe8b8, name: 'System settings', sub: "Steam's own settings", act: leaveTo('/settings') },
    { icon: 0xe627, name: 'Update library', act: () => { close(page); refresh(); answers.clear(); changed.dispatchEvent(new Event('library')); notice('Your library is up to date.'); } },
    { icon: 0xe30c, name: 'Desktop mode', act: toDesktop },
  ].filter(Boolean);
  const cells = items.map((x) => h('.cell.f', { press: () => { sound('Confirm'); x.act(cells[items.indexOf(x)]); } }, h('.cellwords', null, h('b', { textContent: x.name }), x.sub && h('small', { textContent: x.sub })), h('.dot', null, h('.dotring'), x.picture ? art([x.picture], '.round') : mat(x.icon))));
  const walk = walker(), bar = h('.menubar', null, cells);
  let side = null;
  const panel = (cell, rows) => {
    const inner = walker(), lines = rows.map((r) => { const l = h('.line.f', { press: () => { sound(r.stay ? 'Key' : 'Confirm'); r.act(1); renew(); } }, mat(r.icon), h('span', { textContent: r.name }), r.value && h('em')); l.turn = r.turn && ((d) => { r.turn(d); sound('Key'); renew(); }); l.value = r.value; return l; });
    const renew = () => lines.forEach((l) => { if (l.value) l.lastChild.textContent = l.value(); });
    side?.el.remove();
    side = { el: h('.panel', { style: { left: clamp(cell.offsetLeft + bar.offsetLeft + 48, 160, view.w - 240) } }, lines), walk: inner, lines };
    renew();
    page.el.append(side.el);
    rise(side.el.firstChild.parentElement, 0, 12, 200);
    inner.set(lines.map((l) => [l]));
    if (rows.length > 2) inner.go(rows.length - 1, 0, true);
    sound('Open');
  };
  const shut = () => { side.el.remove(); side = null; };
  page.key = (b, repeat) => {
    if (b === 'Menu') { back(); return; }
    if (b === 'B') { if (side) { sound('Back'); shut(); } else back(); return; }
    if (side && (b === 'Left' || b === 'Right') && side.walk.el.turn) { side.walk.el.turn(b === 'Left' ? -1 : 1); return; }
    if (side && (b === 'Left' || b === 'Right')) { shut(); walk.key(b, repeat); return; }
    (side ? side.walk : walk).key(b, repeat);
  };
  page.hover = (el) => { if (side?.lines.includes(el)) side.walk.to(el); else if (cells.includes(el) && !side) walk.to(el); };
  page.click = (el) => { if (side?.lines.includes(el)) { side.walk.to(el, true); el.press(); } else if (cells.includes(el)) { if (side) shut(); walk.to(el, true); el.press(); } else el.press(); };
  page.el = h('.menu', null, bar, prompts([prompt('B', 'Close')], [prompt('A', 'Select')], '.overprompts'));
  cells.forEach((c, i) => rise(c, 40 + i * 25, 24, 260));
  walk.set([cells]);
  sound('Open');
  return page;
};
const soundRows = () => [
  { icon: 0xe050, name: 'Interface sounds', value: () => `◂ ${setting('volume')}% ▸`, stay: true, turn: (d) => setSetting('volume', clamp(setting('volume') + d * 10, 0, 100)), act: () => setSetting('volume', setting('volume') ? 0 : 80) },
  { icon: 0xe04b, name: 'Trailer sound', value: () => (trailerSound ? 'On' : 'Off'), stay: true, act: () => { trailerSound = !trailerSound; } },
];
const MUSIC = [
  { icon: 0xe045, name: 'Previous', stay: true, act: () => SteamClient.Music.PlayPrevious() },
  { icon: 0xe037, name: 'Play or pause', stay: true, act: () => SteamClient.Music.TogglePlayPause() },
  { icon: 0xe044, name: 'Next', stay: true, act: () => SteamClient.Music.PlayNext() },
];
const sortBy = (tab) => {
  if (TABS[tab].sort) { notice(`${TABS[tab].name} always shows the last played first.`); return; }
  choose('Sort this tab', Object.entries(SORTS), db().sorts[tab] ?? '', (v) => { if (v) db().sorts[tab] = v; else delete db().sorts[tab]; save(); changed.dispatchEvent(new Event('library')); });
};
const askStop = (o) => ask(0xe711, `Close ${nameOf(o)}?`, 'Anything you have not saved in the game is lost.', 'Close game', () => stopGame(o));
