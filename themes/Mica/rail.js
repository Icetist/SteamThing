// Side navigation. Steam's own window objects do the navigating, so back/forward and the menus keep working.
// Everything here follows Steam's events: nothing watches the page and nothing runs on a timer once the rail is up.
const ICONS = {
  back: 'M20 12H4M11 5l-7 7 7 7',
  store: 'M5 8h14l1 12H4zM8.5 8V6.5a3.5 3.5 0 0 1 7 0V8',
  library: 'M5 4v16M9.5 4v16M14 5l5 15',
  collections: 'M4 4h11v11H4zM15 9h5v11H9v-5M9.5 7v5M7 9.5h5',
  community: 'M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M6.500 20a5.500 5.500 0 0 1 11 0M5 11a2.200 2.200 0 1 1 1.500-3.800M19 11a2.200 2.200 0 1 0-1.500-3.800M2.500 17a4 4 0 0 1 3-3.500M21.500 17a4 4 0 0 0-3-3.500',
  market: 'M4 9h16l-1.500-5h-13zM5 9v11h14V9M10 20v-6h4v6',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  friends: 'M5.500 5h13A1.500 1.500 0 0 1 20 6.500v8a1.500 1.500 0 0 1-1.500 1.500H11l-5 4v-4h-.5A1.500 1.500 0 0 1 4 14.500v-8A1.500 1.500 0 0 1 5.500 5M8.500 10.500h7',
  downloads: 'M12 4v11M7 11l5 5 5-5M5 20h14',
};
const MENU_DELAY = 300, MENU_GAP = 6, COUNT_DELAY = 1000, THIS_PC = '0';
const COMMUNITY = 'https://steamcommunity.com';

const host = () => { for (const w of [window, window.opener]) try { if (w?.MainWindowBrowserManager) return w; } catch {} };
const manager = () => host()?.MainWindowBrowserManager;
const go = (path) => { const h = manager().m_history; if (h.location.pathname !== path) h.push(path); };
// name, open, is it the current page?
const PAGES = [
  ['store', () => manager().ActivateTab('store'), (p, url) => url.startsWith('https://store.steampowered.com')],
  ['library', () => go('/library/home'), (p) => p.startsWith('/library') && !/^\/library\/(collections|downloads)/.test(p)],
  ['collections', () => go('/library/collections'), (p) => p.startsWith('/library/collections')],
  ['community', () => manager().ActivateTab('community'), (p, url) => url.startsWith(COMMUNITY)],
  ['market', () => manager().ShowURL(`${COMMUNITY}/market/`), (p, url) => url.startsWith(`${COMMUNITY}/market`)],
  ['activity', () => manager().ShowURL(`${COMMUNITY}/my/home/`), (p, url) => /^https:\/\/steamcommunity\.com\/(my|(id|profiles)\/[^/]+)\/home/.test(url)],
];
const TOOLS = [
  ['friends', () => host().SteamClient.URL.ExecuteSteamURL('steam://open/friends'), () => false],
  ['downloads', () => go('/library/downloads'), (p) => p.startsWith('/library/downloads')],
];

// After a theme update the new copy switches the old one off. Steam outlives this window, so its events are given back too.
const life = new AbortController();
window.micaRail?.abort();
window.micaRail = life;
addEventListener('pagehide', () => life.abort(), { signal: life.signal });
const keep = (undo) => life.signal.addEventListener('abort', undo, { once: true });
const follow = (registration) => keep(() => (registration?.unregister ?? registration?.Unregister)?.call(registration));

const SVG = 'http://www.w3.org/2000/svg';
const make = (tag, props, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const icon = (name) => {
  const svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]); svg.append(path);
  return svg;
};
const button = (name, act) => {
  const label = name[0].toUpperCase() + name.slice(1), b = make('button', { title: label, onclick: act }, icon(name), make('span', { textContent: label }));
  b.dataset.page = name;
  b.setAttribute('aria-label', label);
  return b;
};
const onRightClick = (b, act) => b.addEventListener('contextmenu', (e) => { e.preventDefault(); act(); });

/* Where we are */
let rail, shown;
function mark() {
  const { pathname: path = '', state } = manager()?.m_history?.location ?? {};
  const url = path.startsWith('/library') ? '' : state?.strURL ?? manager()?.m_URL ?? '';
  // The most specific page wins: Market and Activity are part of Community.
  const all = [...PAGES, ...TOOLS], now = (all.findLast(([name, , is]) => name !== 'community' && is(path, url)) ?? all.find(([, , is]) => is(path, url)))?.[0];
  if (now === shown) return;
  shown = now;
  for (const b of rail.querySelectorAll('button')) b.dataset.page === shown ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
}

/* Steam's own menus, from the bar this rail replaces. Steam keeps them ready in windows of their own, so they also show above a store page. */
const MENUS = ['store', 'library', 'community', 'activity'];
const menuOf = (name) => {
  const bar = document.querySelector('svg > path[d^="M9.75467"]')?.parentElement.parentElement, all = [...bar?.children ?? []].filter((e) => e.localName === 'div');
  return all.length >= MENUS.length ? all[MENUS.indexOf(name)] : undefined;
};
const tell = (menu, type) => menu.dispatchEvent(new MouseEvent(type, { bubbles: true }));
function addMenu(b, name) {
  let menu, timer;
  const open = () => {
    clearTimeout(timer);
    menu = menuOf(name);
    if (!menu) return;
    const at = b.getBoundingClientRect(), put = (x, y) => { menu.style.left = `${x}px`; menu.style.top = `${y}px`; };
    // Steam places a menu under its button, so the unseen button goes next to ours. Something around it may shift it: measure from where it lands.
    put(0, 0);
    const zero = menu.getBoundingClientRect();
    put(at.right + MENU_GAP - zero.x, at.top - zero.y);
    tell(menu, 'mouseover');
  };
  const leave = () => { clearTimeout(timer); if (menu) tell(menu, 'mouseout'); menu = undefined; };
  b.addEventListener('pointerenter', () => { if (menuOf(name)) b.title = ''; clearTimeout(timer); timer = setTimeout(open, MENU_DELAY); });
  b.addEventListener('pointerleave', leave);
  b.addEventListener('click', leave);
  onRightClick(b, open);
  keep(leave);
}

/* Friends: how many are online, green while one of them plays */
const isPlaying = (friend) => friend.persona?.is_ingame;
function followFriends(b) {
  const store = host().g_FriendsUIApp?.FriendStore, badge = make('b', {});
  if (!store) return;
  b.append(badge);
  let queued = 0;
  const count = () => {
    queued = 0;
    const online = store.online_friends ?? [], text = online.length ? String(online.length) : '';
    if (badge.textContent !== text) badge.textContent = text;
    badge.toggleAttribute('data-playing', online.some(isPlaying));
  };
  // One friend coming online sends several events, and the whole list arrives at once after a login.
  const soon = () => { queued ||= setTimeout(count, COUNT_DELAY); };
  follow(store.AddPersonaStateChangedCallback(soon));
  follow(store.AddPlayerGameChangedCallback(soon));
  keep(() => clearTimeout(queued));
  b.addEventListener('pointerenter', () => {
    const online = store.online_friends ?? [];
    b.title = [online.length ? `${online.length} online` : 'Friends', ...online.filter(isPlaying).map((f) => `${f.display_name}: ${f.current_game_name || 'in a game'}`)].join('\n');
  });
  count();
}

/* Downloads: a ring that fills up; right-click pauses and resumes */
function followDownloads(b) {
  const { Downloads } = host().SteamClient;
  let now, drawn;
  follow(Downloads.RegisterForDownloadOverview((o) => {
    if ((o.remote_client_id ?? THIS_PC) !== THIS_PC) return;
    now = o;
    const state = !o.update_appid ? '' : o.paused ? 'paused' : 'on', percent = Math.round(o.overall_percent_complete ?? 0), key = state && `${state} ${percent}`;
    if (key === drawn) return;
    drawn = key;
    if (state) b.dataset.download = state; else delete b.dataset.download;
    b.style.setProperty('--done', `${percent}%`);
  }));
  b.addEventListener('pointerenter', () => {
    if (!now?.update_appid) return void (b.title = 'Downloads');
    const name = host().appStore.GetAppOverviewByAppID(now.update_appid)?.display_name ?? 'Download', left = Math.ceil((now.overall_estimated_time_remaining_sec ?? -1) / 60);
    b.title = [`${name}: ${Math.round(now.overall_percent_complete ?? 0)}%`, now.paused ? 'Paused' : left > 0 && `${left} min left`, `Right-click to ${now.paused ? 'resume' : 'pause'}`].filter(Boolean).join('\n');
  });
  onRightClick(b, () => { if (now?.update_appid) Downloads.EnableAllDownloads(now.paused, THIS_PC); });
}

function build() {
  document.querySelectorAll('#mica-rail, #mica-back').forEach((e) => e.remove());
  const pages = PAGES.map(([name, act]) => button(name, act)), tools = TOOLS.map(([name, act]) => button(name, act));
  rail = make('nav', { id: 'mica-rail', ariaLabel: 'Steam' }, ...pages, ...tools);
  const step = (way) => () => { const h = manager().m_history; way === 'back' ? h.goBack() : h.goForward(); };
  const back = make('button', { id: 'mica-back', title: 'Back\nRight-click: forward', ariaLabel: 'Back', onclick: step('back') }, icon('back'));
  onRightClick(back, step('forward'));
  document.body.append(rail, back);
  document.documentElement.classList.add('mica-rail');
  mark();
  // Pages of the store and the community go through the same history as the library.
  keep(manager().m_history.listen(() => mark()));
  for (const b of pages) if (MENUS.includes(b.dataset.page)) addMenu(b, b.dataset.page);
  // Each part stands alone: if a Steam update takes one of these away, the rest of the rail still works.
  for (const part of [() => followFriends(tools[0]), () => followDownloads(tools[1])]) try { part(); } catch (e) { console.warn('Mica rail:', e); }
}

// Without Steam's navigation objects the rail would be dead buttons, so Steam's own menu stays.
const start = (tries = 0) => !life.signal.aborted && (manager()?.m_history && document.body ? build() : tries < 1800 && setTimeout(start, 100, tries + 1));
start();
