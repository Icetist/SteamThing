// What you play and how much.
const activityPage = () => {
  const page = {}, hero = backdrop('.acthero'), sheet = h('.sheet'), side = h('.topgame');
  const all = [...games()], total = all.reduce((s, o) => s + played(o), 0), most = all.filter(played).sort(byPlayed), last = all.filter(lastPlayed).sort(byLast), ROW = 318;
  const again = all.filter((o) => played(o) >= HOUR && lastPlayed(o) && lastPlayed(o) < Date.now() / 1000 - 45 * DAY).sort(byPlayed), fresh = all.filter((o) => o.installed && !played(o)).sort(byName), waiting = fresh.length ? fresh : all.filter((o) => !played(o)).sort((a, b) => (b.review_percentage || 0) - (a.review_percentage || 0));
  const cover = (note) => (o) => { const t = h('.actcover', { press: () => { sound('Confirm'); showGame(o); } }, h('.ring'), h('.pic', null, art(covers(o), '', (img) => img.replaceWith(text('noart', nameOf(o))))), text('actnote', note(o))); t.game = o; return t; };
  const rows = [['Most played', most, (o) => hours(played(o))], ['Played last', last, (o) => ago(lastPlayed(o))], ['Pick up again', again, (o) => ago(lastPlayed(o))], ['Still waiting', waiting, () => 'Not played yet']].filter(([, l]) => l.length).map(([name, l, note]) => shelf(name, l.slice(0, 20).map(cover(note)), 172, '.actshelf'));
  sheet.append(...rows.map((r) => r.el));
  const showGame = debounce((o) => {
    hero.show(heroes(o), 400);
    const share = total ? (played(o) / total) * 100 : 0, c = trophyCounts(o);
    side.replaceChildren(text('k', o === most[0] ? 'YOUR TOP GAME' : played(o) ? `NO. ${most.indexOf(o) + 1} OF YOUR GAMES` : 'NOT PLAYED YET'), h('.sidelogo', null, logoArt(o)), h('.stats.flip', null, stat('PLAYED', hours(played(o))), stat('OF YOUR PLAY TIME', `${share < 1 && share > 0 ? '<1' : Math.round(share)}%`, bar(share, '.wide'))), text('sidenote', lastPlayed(o) ? `Last played ${agoIn(lastPlayed(o))}` : 'Never played'), c && h('.sidenote.cup', null, trophy(c.got === c.total ? 'Platinum' : 'Gold', 16), h('span', { textContent: `${Math.floor((c.got / c.total) * 100)}%  ·  ${c.got} of ${c.total} trophies` })));
    fadeIn(side, 260);
  }, 160);
  const walk = walker((el, r, c) => { sheet.style.transform = `translateY(${-clamp(r - 1, 0, Math.max(0, rows.length - 2)) * ROW}px)`; rows[r].show(c, view.w - 96); rows.forEach((s, i) => s.el.classList.toggle('below', i > Math.max(1, r))); showGame(el.game); });
  const week = Array.from({ length: 7 }, (_, i) => { const from = today() - (6 - i) * DAY; return { from, s: playedBetween(from, from + DAY) }; }), peak = Math.max(...week.map((d) => d.s), 1);
  const chart = week.some((d) => d.s) && h('.weekchart', null, text('k', 'THIS WEEK'), h('.bars', null, week.map((d, i) => { const b = h('.day', null, h('i', { style: { height: Math.max(3, (d.s / peak) * 60) } }), h('span', { textContent: date(d.from, { weekday: 'narrow' }) })); move(b.firstChild, [{ transform: 'scaleY(0)' }, { transform: 'none' }], 420, { delay: 120 + i * 30 }); return b; })));
  page.key = (b, repeat) => { if (b === 'B') back(); else if (b === 'X' && !repeat && walk.el) play(walk.el.game); else if (b === 'Y' && !repeat && walk.el) open(detailsPage(walk.el.game)); else walk.key(b, repeat); };
  withMouse(page, walk);
  page.closed = () => showGame.stop();
  page.el = h('.activity', null, hero.el, h('.actshade'), text('pagetitle', 'Activity'), h('.actnumbers', null, h('.stats.flip', null, stat('GAMES THIS WEEK', String(playedSince(7).length)), stat('GAMES THIS MONTH', String(playedSince(30).length)), stat('PLAY TIME', hours(total)), stat('GAMES PLAYED', String(most.length)), stat(`${all.filter((o) => o.installed).length} INSTALLED  ·  ${all.length - most.length} NEVER PLAYED`, all.length.toLocaleString(EN)))), chart, side, h('.actwindow', null, sheet), prompts([prompt('B', 'Back')], [prompt('X', 'Play'), prompt('Y', 'Details'), prompt('A', 'Show on Spotlight')], '.overprompts'));
  if (rows.length) walk.set(rows.map((r) => r.items)); else page.el.append(h('.capempty', null, text('emptytitle', 'Nothing played yet'), text('emptybody', 'Play something and your numbers show up here.')));
  sound('Open');
  return page;
};
