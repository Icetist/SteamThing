// News: what the makers of the games you play have announced lately.
const NEWS_GAMES = 10, NEWS_WIDE = 420, NEWS_GAP = 22, clan = (u) => u.replace('{STEAM_CLAN_IMAGE}', 'https://clan.akamai.steamstatic.com/images').replace('{STEAM_CLAN_LOC_IMAGE}', 'https://clan.akamai.steamstatic.com/images');
const pictureIn = (body) => { const m = /(?:\[img(?: src="([^"]+)")?\]|<img[^>]+src=")([^"\[\]]*)/i.exec(body); return m ? clan(m[1] || m[2]) : null; };
/// Announcements are written in BBCode; this keeps the words, the lists and the pictures.
const readBody = (body) => {
  const out = [];
  const flat = body.replace(/\r/g, '').replace(/\[img(?: src="([^"]+)")?\]([^\[]*)\[\/img\]/gi, (_, a, b) => `\n\u0001${clan(a || b)}\n`).replace(/\[\/?(?:p|list|olist|table|tr|quote|previewyoutube[^\]]*|video[^\]]*|carousel|center)\]/gi, '\n').replace(/\[\*\]/g, '\n•  ').replace(/\[\/\*\]/g, '').replace(/\[h[1-6]\](.*?)\[\/h[1-6]\]/gi, '\n\u0002$1\n').replace(/\[\/?[a-z*][^\]]*\]/gi, '').replace(/\\([[\]])/g, '$1');
  for (const line of plain(flat.replace(/</g, '&lt;').replace(/\n/g, '\u0003')).split('\u0003').map((s) => s.trim()).filter(Boolean)) {
    if (line[0] === '\u0001') { if (isSteamFile(line.slice(1))) out.push(art([line.slice(1)], '.newspic')); } else out.push(text(line[0] === '\u0002' ? 'newshead' : 'newsline', line.replace(/^\u0002/, '')));
  }
  return out;
};
const isSteamFile = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && u.hostname.endsWith('.steamstatic.com'); } catch { return false; } };
const newsKey = () => `news${Math.floor(Date.now() / 1800000)}`, forgetNews = () => answers.delete(newsKey());
const askNews = () => once(newsKey(), async () => {
  const list = [...games()].filter((o) => isSteamGame(o) && (lastPlayed(o) || o.installed)).sort(byLast).slice(0, NEWS_GAMES);
  const all = await Promise.all(list.map(async (o) => {
    try {
      const r = await request(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${o.appid}&count=6&maxlength=0&feeds=steam_community_announcements`);
      if (!r.ok) return [];
      return ((await r.json()).appnews?.newsitems ?? []).map((n) => ({ id: n.gid, title: plain(n.title), url: n.url, at: n.date, body: String(n.contents ?? ''), source: nameOf(o), app: o, urls: [pictureIn(String(n.contents ?? '')), ...wides(o), ...heroes(o)].filter((u) => u && (isSteamFile(u) || u.startsWith(HOSTED))) }));
    } catch (e) { quietly('news')(e); return []; }
  }));
  return all.flat().sort((a, b) => b.at - a.at).slice(0, 40);
});
/// The headline that is picked fills the page; the rest lie in one row below, and LB / RB keep to one game.
const NEWS_TILE = NEWS_WIDE + NEWS_GAP, NEWS_SOURCES = 5;
const summaryOf = (n) => plain(n.body.replace(/\[img[^\]]*\][^[]*\[\/img\]/gi, ' ').replace(/\[\/?[a-z*][^\]]*\]/gi, ' ').replace(/</g, '&lt;')).replace(/\s+/g, ' ').slice(0, 480).replace(/^(.{400,}?)\s\S*$/, '$1…');
const newsAge = (t) => { const s = Date.now() / 1000 - t; return s < HOUR ? 'just now' : s < DAY ? `${Math.floor(s / HOUR)} h ago` : s < 7 * DAY ? `${Math.floor(s / DAY)} ${s < 2 * DAY ? 'day' : 'days'} ago` : date(t, { month: 'short', day: 'numeric' }); };
const newsPage = () => {
  const page = { wheel: 'x' }, hero = backdrop('.storehero'), info = h('.newsinfo'), strip = h('.newsstrip'), status = text('newsstatus'), number = text('newscount'), bar = h('.newstabs');
  let all = [], list = [], sources = ['All'], at = 0, later = 0;
  const row = reel(strip, {
    before: 2, after: 6,
    make: (n) => { const t = h('.newstile.f', { press: () => { sound('Confirm'); open(articlePage(n)); } }, h('.ring'), h('.pic', null, art(n.urls, '', (img) => img.replaceWith(noPicture(mat(0xeb81))))), h('.newsname', { textContent: n.title })); t.dataset.strip = '1'; return t; },
    place: (el, i, sel) => { el.style.transform = `translateX(${i * NEWS_TILE}px) scale(${i === sel ? 1.04 : 1})`; el.classList.toggle('on', i === sel); },
  });
  const show = () => {
    const n = row.item;
    number.textContent = n ? `${row.sel + 1} / ${list.length}` : '';
    if (!n) { info.replaceChildren(); hero.show([]); return; }
    strip.style.transform = `translateX(${-row.sel * NEWS_TILE}px)`;
    info.replaceChildren(text('storename', `${n.source.toUpperCase()}  ·  ${newsAge(n.at)}`), text('newstitle', n.title), text('newssummary', summaryOf(n)));
    rise(info, 0, 8, 220);
    clearTimeout(later);
    later = setTimeout(() => hero.show(n.urls, 320), 120);
  };
  const drawTabs = (pop) => {
    const tabs = sources.map((name, i) => { const t = h('.tab.f', { textContent: name, press: () => i !== at && turn(i - at) }); t.dataset.click = '1'; t.classList.toggle('chosen', i === at); return t; });
    bar.replaceChildren(...(all.length ? [badge('LB', '.key'), ...tabs, badge('RB', '.key')] : []));
    if (pop) move(tabs[at], [{ opacity: 0.4, transform: 'scale(.86)' }, { opacity: 1, transform: 'none' }], 200);
  };
  const fill = () => { list = at ? all.filter((n) => n.source === sources[at]) : all; row.fill(list); show(); strip.childNodes.forEach((t, i) => move(t.lastChild.previousSibling, [{ opacity: 0 }, { opacity: 1 }], 260, { delay: 60 + i * 45 })); };
  const turn = (d) => { if (!all.length) return; at = (at + d + sources.length) % sources.length; sound('navigation'); drawTabs(true); fill(); };
  const load = async () => {
    status.textContent = all.length ? 'Refreshing…' : 'Loading the news…';
    try {
      all = await askNews();
      const tally = new Map();
      for (const n of all) tally.set(n.source, (tally.get(n.source) ?? 0) + 1);
      sources = ['All', ...[...tally].sort((a, b) => b[1] - a[1]).slice(0, NEWS_SOURCES).map(([s]) => s)];
      at = 0;
      drawTabs(); fill();
      status.textContent = all.length ? '' : 'News about the games you play shows up here.';
    } catch (e) { quietly('news')(e); status.textContent = 'Steam did not answer. X tries again.'; }
  };
  const pick = (i) => { i = clamp(i, 0, list.length - 1); if (i === row.sel || !list.length) return; row.pick(i); sound('navigation'); show(); };
  page.key = (b, repeat) => {
    if (b === 'B') back(); else if (b === 'Left' || b === 'Right') pick(row.sel + (b === 'Left' ? -1 : 1)); else if (b === 'LB' || b === 'RB') turn(b === 'LB' ? -1 : 1);
    else if (repeat) return; else if (b === 'A') row.el?.press(); else if (b === 'X') { sound('Key'); forgetNews(); load(); } else if (b === 'Y' && row.item) { const { url } = row.item; systemIcon(() => openWeb(url))(); }
  };
  page.click = (el) => { if (el.dataset.click || el.index === row.sel) el.press(); else pick(el.index); };
  page.closed = () => clearTimeout(later);
  page.el = h('.store.news', null, hero.el, h('.storeshade'), info, status, number, h('.newsrow', null, strip), bar, prompts([prompt('B', 'Back'), prompt('Y', 'Open in Steam'), prompt('X', 'Refresh')], [prompt('A', 'Read')], '.storeprompts'));
  load();
  return page;
};
const articlePage = (n) => {
  const page = {}, hero = backdrop('.dimhero'), sheet = h('.article', null, text('newssource', `${n.source}  ·  ${date(n.at)}`), text('articletitle', n.title), readBody(n.body)), box = h('.articlewindow', null, sheet);
  let y = 0;
  const scroll = (d) => { y = clamp(y + d, 0, Math.max(0, sheet.offsetHeight - box.offsetHeight)); sheet.style.transform = `translateY(${-y}px)`; };
  page.key = (b, repeat) => {
    if (b === 'B') back(); else if (b === 'Down') scroll(160); else if (b === 'Up') scroll(-160); else if (b === 'RB' || b === 'RT') scroll(700); else if (b === 'LB' || b === 'LT') scroll(-700);
    else if (repeat) return; else if (b === 'X') systemIcon(() => openWeb(n.url))(); else if (b === 'A') showGame(n.app);
  };
  page.click = (el) => el.press();
  page.el = h('.plainpage', null, hero.el, h('.dimshade'), box, prompts([prompt('B', 'Back')], [prompt('X', 'Open in Steam'), prompt('A', 'Show the game')], '.overprompts'));
  hero.show(n.urls);
  return page;
};
