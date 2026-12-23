// A game's own page: facts on top, then bands of pictures that glide up as you go down.
const BAND_TOP = 720, BAND = 230;
const detailsPage = (o) => {
  const page = {}, hero = backdrop('.detailshero'), sheet = h('.sheet'), bands = [];
  const facts = h('.stats'), beat = h('.beat'), chips = h('.genrechips'), story = h('.story'), maker = h('.maker');
  const main = pill(playLabel(o), () => play(o)), more = pill('Game Options', () => open(optionsPage(o)));
  const walk = walker((el, r) => {
    const at = walk.rows[r].band ?? 0, to = at <= 1 ? 0 : -(at - 1) * BAND - (at === 3 ? 100 : 0);
    sheet.style.transform = `translateY(${to}px)`;
    for (const [i, b] of bands.entries()) b?.classList.toggle('below', i > Math.max(1, at));
    walk.rows[r].shelf?.show(walk.col, view.w - 220);
  });
  const shape = () => walk.set([[main, more], ...bands.map((b, i) => (b?.tiles.length ? { items: b.tiles, band: i, shelf: b.shelf } : null)).filter(Boolean)], true);
  const band = (i, name, tiles, extra) => {
    const s = shelf(name, tiles, 292), el = h(`.band.below`, { style: { top: BAND_TOP + (i - 1) * BAND + (i === 3 ? 100 : 0) } }, s.el, extra);
    bands[i]?.remove();
    bands[i] = Object.assign(el, { tiles, shelf: s });
    sheet.append(el);
    tiles.forEach((t, k) => k < 7 && rise(t, k * 40, 12, 280));
    shape();
    if (walk.row === 0) el.classList.toggle('below', i > 1);
  };
  const score = (name, n) => n > 0 && h('.score', null, h('span', { textContent: name }), h('b', { textContent: n }));

  const fillFacts = () => {
    facts.replaceChildren(...[stat('PLAYTIME', played(o) ? hours(played(o)) : 'Not Played'), stat('LAST PLAYED', ago(lastPlayed(o))), released(o) ? stat('RELEASED', new Date(released(o) * 1000).toLocaleDateString(EN)) : null, stat('PLATFORM', o.BIsBorrowed?.() ? h('.v.plat', null, steamMark(), h('span', { textContent: 'Steam Family Sharing' })) : platform(o))].filter(Boolean));
  };
  const activity = () => {
    const recent = (o.minutes_playtime_last_two_weeks || 0) * 60, rank = [...games()].sort(byPlayed).findIndex((g) => g.appid === o.appid) + 1;
    return h('.youractivity', null, text('shelftitle', 'Your activity'), h('.actgrid', null, stat('PLAY TIME', hours(played(o))), stat('LAST PLAYED', ago(lastPlayed(o))), stat('LAST TWO WEEKS', hours(recent)), stat('AMONG YOUR MOST PLAYED', played(o) ? `No. ${rank}` : 'Not yet')));
  };
  const load = async () => {
    const mine = capturesNow.filter((c) => c.app?.appid === o.appid);
    band(2, 'Your captures', mine.length ? mine.slice(0, 12).map((c, i) => h('.shot.small', { press: () => open(viewer(mine, i)) }, art([c.url]))) : [], activity());
    if (!mine.length) bands[2].querySelector('.window').append(h('.nocaptures', null, mdl(0xe722), h('span', { textContent: 'Screenshots you take in this game show up here.' })));
    askDetails(o).then(() => { hero.show(heroes(o)); }).catch(quietly('details'));
    timeToBeat(o).then((t) => {
      if (!t?.some(Boolean)) return;
      const parts = [[t[0] || t[1], 'main story'], [t[1], 'with extras'], [t[2], 'completionist']].filter(([s]) => s);
      beat.replaceChildren(text('k', 'TIME TO BEAT'), h('.beatline', null, parts.map(([s, name]) => h('span', null, h('b', { textContent: hours(s) }), ` ${name}`))));
      fadeIn(beat);
    }).catch(quietly('time to beat'));
    if (setting('moreLike')) moreLike(o).then((list) => { if (list.length) band(3, 'More like this', list.map((g) => h('.shot.small.named', { press: () => { sound('Confirm'); open(detailsPage(g)); } }, art([...wides(g), ...heroes(g)]), text('shotname', nameOf(g))))); }).catch(quietly('more like this'));
    if (!isSteamGame(o)) return;
    askTrophies(o).then((t) => { if (!t.total) return; const s = stat('ACHIEVEMENTS', h('.v.plat', null, trophy(t.platinum ? 'Platinum' : 'Gold', 22), h('span', { textContent: t.got }), h('em', { textContent: ` / ${t.total}` })), bar(t.percent, '.wide')); facts.append(s); fadeIn(s); page.cups = true; }).catch(quietly('trophies'));
    const d = await storePage(o.appid);
    if (!d) return;
    maker.prepend(h('span', { textContent: d.developer ?? '' }));
    maker.append(...[score('Critics', o.metacritic_score)].filter(Boolean));
    if (o.review_percentage) maker.append(score('Players', o.review_percentage));
    story.textContent = d.about;
    chips.replaceChildren(...(d.genres.length ? d.genres : genres(o)).slice(0, 5).map((g) => text('genre', g)));
    fadeIn(story, 300); fadeIn(chips, 300);
    if (d.shots.length) band(1, 'Screenshots', d.shots.slice(0, 18).map((s, i) => h('.shot.small', { press: () => { sound('Confirm'); open(viewer(d.shots.map((x) => ({ url: x.full, name: nameOf(o) })), i)); } }, art([s.thumb, s.full]))));
  };
  page.key = (b, repeat) => {
    if (b === 'B') { back(); return; }
    if (b === 'Y' && !repeat) { if (isSteamGame(o)) { sound('Confirm'); open(trophyPage(o)); } return; }
    if (b === 'X' && !repeat) { open(optionsPage(o)); return; }
    if (b === 'View+') { open(searchPage()); return; }
    walk.key(b, repeat);
  };
  withMouse(page, walk);
  page.wake = () => main.say(playLabel(o));
  page.el = h('.details', null, hero.el, h('.shades'), sheet, h('.foot'), prompts([prompt('B', 'Back')], [isSteamGame(o) && prompt('Y', 'Achievements'), prompt('A', 'Select')].filter(Boolean), '.detailsprompts'));
  sheet.append(h('.top', null, h('.logobox', null, logoArt(o)), maker, h('.pills', null, main, more), facts, beat, chips, story));
  fillFacts();
  walk.set([[main, more]]);
  hero.show(heroes(o));
  load().catch(quietly('details page'));
  return page;
};

/// Pictures one at a time over the whole screen, as opened from a strip of them.
const viewer = (list, at, from) => {
  const page = { wheel: 'x' }, box = h('.viewbox'), name = text('viewname'), when = text('viewdate'), number = text('viewcount');
  const show = (d = 0) => {
    const c = list[at], img = art([c.url], '.viewimg');
    box.replaceChildren(img);
    if (d) slideIn(img, d * 60, 0, 240);
    name.textContent = c.name ?? ''; when.textContent = c.at ? `${date(c.at)}, ${clock(c.at * 1000)}` : ''; number.textContent = `${at + 1} / ${list.length}`;
    page.sees?.(at);
  };
  const step = (d) => { const n = at + d; if (n < 0 || n >= list.length) return; at = n; sound('navigation'); show(d); };
  const remove = () => {
    const c = list[at];
    if (!c.handle) return;
    ask(0xe74d, 'Delete this screenshot?', 'It is removed from this PC. A copy you uploaded to Steam stays.', 'Delete', async () => {
      await SteamClient.Screenshots.DeleteLocalScreenshot(c.gameId, c.handle);
      forgetCaptures();
      list = list.filter((x) => x !== c);
      if (!list.length) { close(page); return; }
      at = Math.min(at, list.length - 1);
      show();
    });
  };
  page.key = (b, repeat) => {
    if (b === 'B') { back(); from?.(at); }
    else if (b === 'Left' || b === 'LB') step(-1); else if (b === 'Right' || b === 'RB' || (b === 'A' && !repeat)) step(1);
    else if (b === 'X' && !repeat) remove();
    else if (b === 'Y' && !repeat) page.el.classList.toggle('bare');
  };
  page.click = (el) => el.press();
  page.el = h('.viewer', null, box, h('.viewfoot', null, h('.viewwords', null, name, when), number), prompts([prompt('B', 'Back')], [list[at]?.handle && prompt('X', 'Delete'), prompt('Y', 'Hide text'), prompt('LB', 'Previous'), prompt('RB', 'Next')].filter(Boolean)));
  show();
  return page;
};
