// Trophies: all your games together, and one page for each game.
const trophyGames = () => games().filter((o) => isSteamGame(o) && (played(o) || lastPlayed(o)));
/// Everything already known: how many of each grade, and the latest ones.
const trophySums = () => {
  const sum = [0, 0, 0, 0], recent = [];
  for (const [id, t] of Object.entries(db().trophies)) {
    const app = game(id);
    if (!app) continue;
    if (t.u === t.t) sum[0]++;
    t.g.forEach((n, i) => { sum[i + 1] += n; });
    for (const [name, icon, at, grade] of t.recent) recent.push({ app, name, icon, at, grade });
  }
  return { sum, recent: recent.sort((a, b) => b.at - a.at) };
};
/// Reads the trophies of every played game whose numbers are out of date, a few at a time. A game that takes the screen stops it.
let checking = null;
const checkTrophies = () => (checking ??= (async () => {
  const todo = trophyGames().filter((o) => { const t = db().trophies[o.appid], none = db().notes[`no${o.appid}`]; return t ? t.p !== lastPlayed(o) : none !== lastPlayed(o); }), state = { done: 0, total: todo.length };
  const next = async () => { for (let o; !resting && (o = todo.shift());) { state.name = nameOf(o); changed.dispatchEvent(new CustomEvent('checking', { detail: state })); try { const t = await askTrophies(o); if (!t.total) { db().notes[`no${o.appid}`] = lastPlayed(o); save(); } } catch (e) { quietly('trophies')(e); } state.done++; } };
  await Promise.all([next(), next()]);
  state.total = state.done;
  changed.dispatchEvent(new CustomEvent('checking', { detail: state }));
  checking = null;
})());

const FULL_LIST = 6;
const HUB_SORTS = ['Most complete', 'Last played', 'Most trophies', 'Name A to Z'];
const cupsOf = (t, cls = '') => h(`.cupcells${cls}`, null, GRADES.map((g, i) => h(`.cupcell${i || t.u === t.t ? '' : '.unearned'}`, null, trophy(g, 28), i > 0 && h('span', { textContent: t.g[i - 1] }))));
const trophyHub = () => {
  const page = {}, sums = h('.trophysums'), note = h('.checkline'), list = h('.trophylist'), sorts = text('sortlabel', HUB_SORTS[0]), status = text('pagenote');
  let sort = 0;
  const walk = walker((el) => scrollTo(list, el));
  const showSums = () => {
    const { sum } = trophySums();
    sums.replaceChildren(h('.sumcell', null, h('b', { textContent: sum.slice(1).reduce((a, b) => a + b, 0).toLocaleString(EN) }), h('small', { textContent: 'EARNED' })), ...GRADES.map((g, i) => h('.sumcell', null, h('.sumtop', null, trophy(g, 28), h('b', { textContent: sum[i] })), h('small', { textContent: g.toUpperCase() }))));
  };
  const draw = (keep) => {
    showSums();
    const share = (t) => t.u / t.t, all = Object.entries(db().trophies).map(([id, t]) => ({ o: game(id), t })).filter((x) => x.o && x.t.t);
    all.sort([(a, b) => share(b.t) - share(a.t) || b.t.u - a.t.u, (a, b) => byLast(a.o, b.o), (a, b) => b.t.u - a.t.u, (a, b) => byName(a.o, b.o)][sort]);
    const old = keep && walk.row > 0 && walk.el?.game;
    const rows = all.map(({ o, t }) => { const p = Math.floor(share(t) * 100), r = h('.trophyrow.f', { press: () => { sound('Confirm'); open(trophyPage(o)); } }, squareArt(o), h('.rowwords', null, h('b', { textContent: nameOf(o) }), h('.tag', { textContent: 'Steam' })), h('.rowshare', null, h('b', { textContent: `${p}%` }), bar(p, '.thin')), cupsOf(t)); r.game = o; return r; });
    list.replaceChildren(...rows);
    status.textContent = rows.length ? '' : 'Your trophies show up here as soon as the first game is checked.';
    walk.set(rows.map((r) => [r]));
    const i = old ? rows.findIndex((r) => r.game === old) : -1;
    if (i > 0) walk.go(i, 0, true);
    if (!keep) rows.slice(0, 7).forEach((r, k) => rise(r, k * 40, 12, 280));
  };
  const progress = (e) => {
    const { done, total, name } = e.detail;
    if (done >= total) { note.replaceChildren(); draw(true); return; }
    note.replaceChildren(h('span', null, h('b', { textContent: `Checking your games  ·  ${done} of ${total}` }), `  ·  ${name}`), bar((done / total) * 100, '.check'));
    // Rebuilding the list would make its pictures blink, so that waits for the end unless there is hardly a list yet.
    if (done && list.children.length < FULL_LIST) draw(true); else showSums();
  };
  page.key = (b, repeat) => { if (b === 'B') back(); else if (b === 'Y' && !repeat) { sort = (sort + 1) % HUB_SORTS.length; sorts.textContent = HUB_SORTS[sort]; sound('Key'); draw(); } else walk.key(b, repeat); };
  withMouse(page, walk);
  changed.addEventListener('checking', progress);
  page.closed = () => changed.removeEventListener('checking', progress);
  page.el = h('.trophies', null, h('.solidshade'), text('pagetitle', 'Achievements'), note, sums, text('gamestitle', 'Your games'), sorts, h('.trophywindow', null, list), status, prompts([prompt('B', 'Back')], [prompt('Y', 'Order'), prompt('A', 'Open')], '.overprompts'));
  draw();
  checkTrophies().catch(quietly('trophies'));
  sound('Open');
  return page;
};

const ROW_SORTS = ['Default order', 'Rarest first', 'Easiest first', 'Newest first'];
const trophyPage = (o) => {
  const page = {}, hero = backdrop('.acthero'), head = h('.trophyhead', null, h('.sidelogo', null, logoArt(o))), right = h('.trophyright'), strip = h('.strip'), latest = h('.latest', null, text('gamestitle', 'Recently unlocked'), h('.window', null, strip), text('latestline')), list = h('.trophylist'), status = text('pagenote', 'Asking Steam for the trophies…'), order = text('sortlabel', ROW_SORTS[0]), tabs = h('.pilltabs');
  let data = null, tab = 0, sort = 0, shown = [], recents = [];
  const secret = (a) => a.hidden && !a.got && !a.seen;
  const walk = walker((el, r) => { if (!walk.rows[r].strip) scrollTo(list, el); const a = el.item, line = latest.querySelector('.latestline'); line.textContent = walk.rows[r].strip ? `${a.name}  ·  ${a.grade}  ·  ${ago(a.at)}` : ''; });
  const row = (a) => {
    const r = h(`.trophyitem.f${a.got ? '' : '.locked'}`, { press: () => popup(a) }, art([a.icon]), h('.rowwords', null, h('b', { textContent: secret(a) ? 'Hidden achievement' : a.name }), h('small', { textContent: secret(a) ? 'Keep playing to find out. X shows it.' : a.about })), !a.got && a.of > 0 && h('.steps', null, h('span', { textContent: `${Math.floor(a.done)} / ${Math.floor(a.of)}` }), bar((a.done / a.of) * 100, '.thin')), h('.rowgrade', null, h(`.gradeline.${a.grade.toLowerCase()}`, null, trophy(a.grade, 17), h('b', { textContent: a.grade }), h('span', { textContent: `  ·  ${a.rarity < 1 ? a.rarity.toFixed(1) : Math.round(a.rarity)}%` })), h('small', { textContent: a.got ? `Unlocked ${date(a.at)}` : 'Locked' })));
    r.item = a;
    return r;
  };
  // Long lists: rows are only made when the highlight comes near.
  const BATCH = 40;
  const fill = (keep) => {
    const sorted = data.items.filter((a) => (tab === 1 ? a.got : tab === 2 ? !a.got : true)).map((a, i) => ({ a, i })).sort([(x, y) => y.a.got - x.a.got || y.a.at - x.a.at || x.i - y.i, (x, y) => x.a.rarity - y.a.rarity, (x, y) => y.a.rarity - x.a.rarity, (x, y) => y.a.at - x.a.at || x.i - y.i][sort]).map((x) => x.a);
    shown = sorted;
    tabs.replaceChildren(badge('LB', '.key'), ...[['All', data.total], ['Unlocked', data.got], ['Locked', data.total - data.got]].map(([n, c], i) => { const p = h(`.pilltab.f${i === tab ? '.chosen' : ''}`, { press: () => turn(i - tab) }, h('span', { textContent: `${n}  ${c}` })); p.dataset.click = '1'; return p; }), badge('RB', '.key'));
    const rows = shown.slice(0, keep ? Math.max(BATCH, list.children.length) : BATCH).map(row);
    list.replaceChildren(...rows);
    status.textContent = shown.length ? '' : tab === 1 ? 'Nothing unlocked yet.' : "Everything's unlocked.";
    walk.set([{ items: recents, strip: true }, ...rows.map((r) => [r])], keep);
    if (!keep) { list.style.transform = ''; if (rows[0]) walk.to(rows[0], true); rows.slice(0, 6).forEach((r, i) => rise(r, i * 40, 12, 280)); }
  };
  const extend = () => { if (list.children.length < shown.length && walk.row > list.children.length - 12) { const rows = shown.slice(list.children.length, list.children.length + BATCH).map(row); list.append(...rows); walk.rows.push(...rows.map((r) => ({ items: [r], i: 0 }))); } };
  const turn = (d) => { if (!data || !d) return; tab = (tab + d + 3) % 3; sound('navigation'); fill(); };
  const popup = (a) => {
    const s = { small: true }, hide = secret(a);
    sound('Open');
    s.el = h('.dialogback', null, h('.trophypop', null, art([a.icon]), text('dtitle', hide ? 'Hidden achievement' : a.name), text('dbody', hide ? 'Keep playing to find out.' : a.about), h(`.gradeline.${a.grade.toLowerCase()}`, null, trophy(a.grade, 22), h('b', { textContent: a.grade }), h('span', { textContent: `  ·  ${a.rarity.toFixed(1)}% of players have it` })), text('dnote', a.got ? `Unlocked ${date(a.at)}` : a.of > 0 ? `${Math.floor(a.done)} of ${Math.floor(a.of)}` : 'Not unlocked yet')));
    s.key = (b) => { if (b === 'A' || b === 'B') back(); };
    s.click = () => back();
    open(s, 160);
  };
  const celebrate = () => {
    const c = h('.celebration', null, h('.medal', null, h('i.glow'), trophy('Platinum', 68), Array.from({ length: 10 }, (_, i) => h('i.star', { textContent: '✦', style: { left: 130 + Math.cos(i * 0.63) * (92 + (i % 3) * 14), top: 100 + Math.sin(i * 0.63) * (78 + (i % 2) * 16), 'animation-delay': `${i * 140}ms` } }))), text('dtitle', 'Every trophy'), text('dbody', `You finished ${nameOf(o)}.`));
    page.el.append(c);
    move(c, [{ opacity: 0, transform: 'scale(.9) translateY(20px)' }, { opacity: 1, transform: 'none' }], 420);
    sound('Success');
    setTimeout(() => fadeOut(c, 500), 3600);
  };
  askTrophies(o).then((t) => {
    data = t;
    if (!t.total) { status.textContent = 'This game has no achievements on Steam.'; latest.hidden = order.hidden = true; return; }
    const got = t.items.filter((a) => a.got).sort((a, b) => b.at - a.at);
    right.replaceChildren(h('.righttop', null, h('.share', null, h('b', { textContent: `${Math.floor(t.percent)}%` }), bar(t.percent, '.thin')), GRADES.map((g, i) => h('.gradecell', null, trophy(g, 34), h('span', null, h('b', { textContent: i ? t.gotGrades[i - 1] : t.platinum ? 1 : 0 }), ` / ${i ? t.grades[i - 1] : 1}`)))), text('rightline', `${t.got} of ${t.total} unlocked${got[0] ? `  ·  last one ${date(got[0].at)}` : ''}`));
    rise(right, 80, 12);
    recents = got.slice(0, 14).map((a, i) => { const e = h('.recent.f', { press: () => popup(a) }, art([a.icon]), h('.ring')); e.item = a; rise(e, 120 + i * 40, 12, 280); return e; });
    strip.replaceChildren(...recents);
    if (!recents.length) strip.append(text('nothing', 'Nothing unlocked yet.'));
    fill();
    if (t.platinum && !db().notes[`party${o.appid}`]) { db().notes[`party${o.appid}`] = 1; save(); celebrate(); }
  }).catch((e) => { quietly('trophies')(e); status.textContent = 'Steam did not answer. Open this page again in a moment.'; });
  page.key = (b, repeat) => {
    if (b === 'B') back(); else if (!data?.total) return; else if (b === 'LB' || b === 'RB') turn(b === 'LB' ? -1 : 1);
    else if (b === 'Y' && !repeat) { sort = (sort + 1) % ROW_SORTS.length; order.textContent = ROW_SORTS[sort]; sound('Key'); fill(); }
    else if (b === 'X' && walk.el?.item && secret(walk.el.item)) { walk.el.item.seen = true; const at = walk.row; fill(true); walk.go(at, 0, true); }
    else { walk.key(b, repeat); extend(); }
  };
  withMouse(page, walk);
  page.el = h('.trophies.one', null, hero.el, h('.actshade.deep'), head, right, latest, tabs, order, h('.trophywindow.low', null, list), status, prompts([prompt('B', 'Back')], [prompt('Y', 'Order'), prompt('A', 'Open')], '.overprompts'));
  hero.show(heroes(o), 600);
  sound('Open');
  return page;
};
