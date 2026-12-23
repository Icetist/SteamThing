// Side navigation. Steam's own window objects do the navigating, so back/forward and the menus keep working.
const ICONS = {
  back: 'M20 12H4M11 5l-7 7 7 7',
  store: 'M5 8h14l1 12H4zM8.5 8V6.5a3.5 3.5 0 0 1 7 0V8',
  library: 'M5 4v16M9.5 4v16M14 5l5 15',
  collections: 'M4 4h11v11H4zM15 9h5v11H9v-5M9.5 7v5M7 9.5h5',
  community: 'M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M6.500 20a5.500 5.500 0 0 1 11 0M5 11a2.200 2.200 0 1 1 1.500-3.800M19 11a2.200 2.200 0 1 0-1.500-3.800M2.500 17a4 4 0 0 1 3-3.500M21.500 17a4 4 0 0 0-3-3.500',
  market: 'M4 9h16l-1.500-5h-13zM5 9v11h14V9M10 20v-6h4v6',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  downloads: 'M12 4v11M7 11l5 5 5-5M5 20h14',
};
const host = () => { for (const w of [window, window.opener]) try { if (w?.MainWindowBrowserManager) return w; } catch {} };
const manager = () => host()?.MainWindowBrowserManager;
const go = (path) => manager().m_history.push(path);
const COMMUNITY = 'https://steamcommunity.com';
// name, open, is it the current page?
const ITEMS = [
  ['store', () => manager().ActivateTab('store'), (p, url) => url.startsWith('https://store.steampowered.com')],
  ['library', () => go('/library/home'), (p) => p.startsWith('/library') && !/^\/library\/(collections|downloads)/.test(p)],
  ['collections', () => go('/library/collections'), (p) => p.startsWith('/library/collections')],
  ['community', () => manager().ActivateTab('community'), (p, url) => url.startsWith(COMMUNITY)],
  ['market', () => manager().ShowURL(`${COMMUNITY}/market/`), (p, url) => url.startsWith(`${COMMUNITY}/market`)],
  ['activity', () => manager().ShowURL(`${COMMUNITY}/my/home/`), (p, url) => /^https:\/\/steamcommunity\.com\/(my|(id|profiles)\/[^/]+)\/home/.test(url)],
  ['downloads', () => go('/library/downloads'), (p) => p.startsWith('/library/downloads')],
];

const SVG = 'http://www.w3.org/2000/svg';
const icon = (name) => {
  const svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]); svg.append(path);
  return svg;
};
const button = (name, act) => {
  const b = document.createElement('button');
  b.append(icon(name));
  b.setAttribute('aria-label', name[0].toUpperCase() + name.slice(1));
  b.addEventListener('click', () => { act(); mark(); });
  return b;
};

// After a theme update the new copy switches the old one off.
const life = new AbortController();
window.micaRail?.abort();
window.micaRail = life;

let rail, shown;
function mark() {
  const m = manager(), path = m?.m_history?.location?.pathname ?? '';
  const url = path.startsWith('/library') ? '' : m?.m_URLRequested ?? m?.m_URL ?? '';
  // The most specific page wins: Market and Activity are part of Community.
  const now = ITEMS.findLast(([name, , is]) => name !== 'community' && is(path, url)) ?? ITEMS.find(([, , is]) => is(path, url));
  if (now?.[0] === shown) return;
  shown = now?.[0];
  for (const b of rail.children) b.dataset.page === shown ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
}

function build() {
  document.querySelectorAll('#mica-rail, #mica-back').forEach((e) => e.remove());
  rail = Object.assign(document.createElement('nav'), { id: 'mica-rail' });
  rail.setAttribute('aria-label', 'Steam');
  for (const [name, act] of ITEMS) {
    const b = button(name, act), label = document.createElement('span');
    b.dataset.page = name;
    label.textContent = b.title = b.getAttribute('aria-label');
    b.append(label);
    rail.append(b);
  }
  const back = button('back', () => { const h = manager().m_history; (h.goBack ?? h.back).call(h); });
  back.id = 'mica-back';
  document.body.append(rail, back);
  document.documentElement.classList.add('mica-rail');
  mark();
  // Steam changes page without telling this window; the title bar and page content do change.
  let queued = false;
  const watch = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; mark(); }, 150);
  });
  watch.observe(document.body, { childList: true, subtree: true });
  life.signal.addEventListener('abort', () => watch.disconnect());
}

// Without Steam's navigation objects the rail would be dead buttons, so Steam's own menu stays.
const start = (tries = 0) => !life.signal.aborted && (manager()?.m_history && document.body ? build() : tries < 1800 && setTimeout(start, 100, tries + 1));
start();
