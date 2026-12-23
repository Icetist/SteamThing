// The cards before the games in the row. Each has a page of its own under the row, with pictures that Down goes into.
const SHOWN = () => clamp(Math.floor((view.w - 140 + 22) / 442), 2, 8);
const noPicture = (glyph) => h('.showglyph', null, glyph ?? mdl(0xe8b9));
const showcaseTile = ({ urls, title, sub, off, open: go, glyph }, i) => {
  const t = h('.showtile', { press: () => { sound('Confirm'); go?.(); } }, h('.showpic', null, urls?.length ? art(urls, '', (img) => img.replaceWith(noPicture(glyph))) : noPicture(glyph)), h('.showchip', null, off && h('em', { textContent: off }), title && h('b', { textContent: title }), sub && h('span', { textContent: sub })));
  rise(t, i * 50, 12, 280);
  return t;
};
const trophyTile = ({ name, icon, sub, grade, third, open: go }, i) => {
  const t = h('.showtile.ach', { press: () => { sound('Confirm'); go?.(); } }, art([icon]), h('.achwords', null, text('achname', name), text('achsub', sub), h('.achline', null, trophy(grade, 20), h(`b.${grade.toLowerCase()}`, { textContent: grade }), third && h('span', { textContent: `  ·  ${third}` }))));
  rise(t, i * 50, 12, 280);
  return t;
};
/// A card's page: headline, a line of text, numbers and pictures. `fill` may add to it once an answer arrives.
const cardPage = ({ headline, about, stats, tiles = [] }, cls = '') => {
  const head = text('headline', headline), line = text('about', about), numbers = h('.stats', null, stats), show = h('.showcase', null, tiles);
  const el = h(`.cardpage${cls}`, null, head, line, numbers, show);
  fadeIn(el, 300, 60);
  for (const t of tiles) t.classList.add('f');
  return { el, head, line, numbers, show, rows: [tiles] };
};
const withPictures = (list) => (setting('cardPictures') ? list : []);
const week = () => Date.now() / 1000 - 7 * DAY;

const CARDS = {
  captures: {
    on: 'cardCaptures', title: 'Captures', glyph: () => mdl(0xeb9f), open: () => open(capturesPage()),
    page: () => {
      const list = capturesNow, first = list[0], recent = list.filter((c) => c.at > week()).length;
      return cardPage({
        headline: first ? (first.at > week() ? `New from ${first.name}` : 'Your captures') : 'No captures yet',
        about: first ? `${count(list.length, 'screenshot')} from your games, newest first. Down for the latest.` : 'Press F12 in a game to take a screenshot. It shows up here.',
        stats: [stat('CAPTURES', String(list.length)), stat('THIS WEEK', String(recent)), first && stat('LATEST', ago(first.at))],
        tiles: withPictures(list.slice(0, SHOWN()).map((c, i) => showcaseTile({ urls: [c.url], title: c.name, sub: ago(c.at), open: () => open(viewer(list, i)) }, i))),
      });
    },
  },
  activity: {
    on: 'cardActivity', title: 'Activity', glyph: () => mdl(0xe9d9), open: () => open(activityPage()),
    page: () => {
      const list = [...games()].filter(lastPlayed).sort(byLast), n = playedSince(7).length, total = games().reduce((s, o) => s + played(o), 0), most = [...games()].sort(byPlayed)[0];
      return cardPage({
        headline: n ? `${count(n, 'game')} this week` : 'Nothing played this week',
        about: total ? `${hours(total)} in all, most of them in ${nameOf(most)} (${hours(played(most))}). Down for the games you played last.` : 'Play something and your numbers show up here.',
        stats: [stat('LAST TWO WEEKS', hours(games().reduce((s, o) => s + (o.minutes_playtime_last_two_weeks || 0) * 60, 0))), stat('ALL PLAY TIME', hours(total)), stat('GAMES', games().length.toLocaleString(EN))],
        tiles: withPictures(list.slice(0, SHOWN()).map((o, i) => showcaseTile({ urls: [...wides(o), ...heroes(o)], title: nameOf(o), sub: hours(played(o)), open: () => open(detailsPage(o)) }, i))),
      });
    },
  },
  trophies: {
    on: 'cardTrophies', title: 'Achievements', glyph: () => mat(0xea23), open: () => open(trophyHub()),
    page: () => {
      const { sum, recent } = trophySums(), n = sum.reduce((a, b) => a + b, 0) - sum[0];
      return cardPage({
        headline: n ? `${count(n, 'trophy', 'trophies')} earned` : 'No achievements yet',
        about: n ? 'Gold for what few players have, silver and bronze for the rest, and a platinum for every game you finished. Down for your latest.' : 'Unlock an achievement in a game and it shows up here.',
        stats: [stat('EARNED', n.toLocaleString(EN)), ...GRADES.map((g, i) => stat(g.toUpperCase(), h('.v.plat', null, trophy(g, 24), h('span', { textContent: String(sum[i]) }))))],
        tiles: withPictures(recent.slice(0, SHOWN()).map((a, i) => trophyTile({ name: a.name, icon: a.icon, sub: nameOf(a.app), grade: a.grade, third: ago(a.at), open: () => open(trophyPage(a.app)) }, i))),
      });
    },
  },
  surprise: {
    on: 'cardSurprise', title: 'Surprise me', glyph: () => mdl(0xe8b1), open: () => open(surprisePage()),
    page: () => {
      const installed = games().filter((o) => o.installed), fresh = games().filter((o) => !played(o)), pool = [...(installed.length > 3 ? installed : games())].sort(() => Math.random() - 0.5);
      return cardPage({
        headline: 'Not sure what to play?',
        about: `Steam picks from your ${installed.length} installed games, or the ${fresh.length} you haven't played yet. Down for a few ideas.`,
        stats: [stat('INSTALLED', String(installed.length)), stat('GAMES', games().length.toLocaleString(EN))],
        tiles: withPictures(pool.slice(0, SHOWN()).map((o, i) => showcaseTile({ urls: [...wides(o), ...heroes(o)], title: nameOf(o), sub: o.installed ? 'Installed' : '', open: () => open(surprisePage(o)) }, i))),
      });
    },
  },
  news: {
    on: 'cardNews', title: 'News', glyph: () => mat(0xeb81), open: () => open(newsPage()),
    page: () => {
      const card = cardPage({ headline: "What's new", about: 'Asking for the latest headlines…', stats: [] }, '.news');
      askNews().then((list) => {
        if (!card.el.isConnected) return;
        const day = list.filter((n) => n.at > Date.now() / 1000 - DAY).length, sources = new Set(list.map((n) => n.source)).size;
        card.head.textContent = list.length ? "What's new" : 'No news right now';
        card.line.textContent = list.length ? `Latest from ${count(sources, 'source')}. Down for the headlines.` : 'News about the games you play shows up here.';
        card.numbers.replaceChildren(...(list.length ? [stat('NEW TODAY', String(day)), stat('THIS WEEK', String(list.filter((n) => n.at > week()).length)), stat('SOURCES', String(sources)), stat('LATEST', ago(list[0].at))] : []));
        const tiles = withPictures(list.slice(0, SHOWN()).map((n, i) => showcaseTile({ urls: n.urls, title: n.title, sub: '', open: () => open(articlePage(n)), glyph: mat(0xeb81) }, i)));
        tiles.forEach((t) => t.classList.add('f'));
        card.show.replaceChildren(...tiles);
        card.rows[0] = tiles;
        card.changed?.();
      }).catch((e) => { quietly('news')(e); card.head.textContent = 'No news right now'; card.line.textContent = 'Steam did not answer. Try again in a moment.'; });
      return card;
    },
  },
  store: {
    on: 'cardStore', title: 'Store', glyph: () => mdl(0xe719), open: () => open(storeHub()), art: () => featuredArt(),
    page: () => {
      const card = cardPage({ headline: 'Store', about: 'Free games, sales and new releases, all in one place.', stats: [] }, '.store');
      askStore().then((s) => {
        if (!card.el.isConnected) return;
        const best = [...s.sales].sort((a, b) => b.off - a.off)[0], fresh = s.fresh[0], free = s.free.find((x) => x.keep), trial = s.free.find((x) => x.trial);
        const turns = [free && [`Free: ${free.name}`, 'Yours to keep. Get it before the offer ends.', free], trial && [`Try ${trial.name} for free`, `Free to play for a few days${trial.price ? `, ${trial.price} to keep it` : ''}.`, trial], best && [`Up to ${best.off}% off`, `${best.name} is ${best.price} right now.`, best], fresh && ['New on Steam', `${fresh.name} just came out${fresh.price ? ` · ${fresh.price}` : ''}.`, fresh]].filter(Boolean);
        let i = 0;
        const say = () => {
          if (!card.el.isConnected) { clearInterval(timer); return; }
          if (!home.awake) return;
          const [head, line, item] = turns[i++ % turns.length];
          card.head.textContent = head; card.line.textContent = line; featured = item; home.repaint();
          fadeIn(card.head, 300); fadeIn(card.line, 300);
        };
        const timer = setInterval(say, 7000);
        if (turns.length) say(); else clearInterval(timer);
        const picks = unique2([...s.free.filter((x) => x.keep || x.trial), ...[...s.sales].sort((a, b) => b.off - a.off), ...s.fresh]);
        const tiles = withPictures(picks.slice(0, SHOWN()).map((x, k) => showcaseTile({ urls: x.urls, ...priceChip(x), open: () => open(storeGame(x.id)) }, k)));
        tiles.forEach((t) => t.classList.add('f'));
        card.show.replaceChildren(...tiles);
        card.rows[0] = tiles;
        card.changed?.();
      }).catch((e) => { quietly('store')(e); card.line.textContent = 'The store did not answer. Try again in a moment.'; });
      return card;
    },
  },
  collection: {
    on: 'cardCollection', title: 'Collection', glyph: () => mdl(0xe8f1), open: () => home.toCollection(),
    page: () => {
      const card = cardPage({ headline: 'Collection', about: 'Every game you have in one place: filter, search and sort the whole collection.', stats: [stat('GAMES', games().length.toLocaleString(EN)), stat('INSTALLED', String(games().filter((o) => o.installed).length)), stat('PLAYED THIS MONTH', String(playedSince(30).length))] }, '.big');
      card.el.append(prompt('A', 'Open your collection'));
      return card;
    },
  },
};
const unique2 = (list) => [...new Map(list.map((x) => [x.id, x])).values()];
let capturesNow = [], featured = null;
const featuredArt = () => featured?.hero ?? [];
const cards = () => Object.entries(CARDS).filter(([, c]) => setting(c.on)).map(([id, c]) => { c.card = id; return c; });
