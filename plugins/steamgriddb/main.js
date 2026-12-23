const API = 'https://www.steamgriddb.com/api/v2/';
// Steam's artwork numbers, and what to ask SteamGridDB for.
const PHOTOS = 'image/png,image/jpeg';
const KINDS = [
  { name: 'Cover', type: 0, path: 'grids', query: 'dimensions=600x900,342x482,660x930', mimes: PHOTOS, ratio: '2/3' },
  { name: 'Wide cover', type: 3, path: 'grids', query: 'dimensions=460x215,920x430', mimes: PHOTOS, ratio: '92/43' },
  { name: 'Hero', type: 1, path: 'heroes', query: '', mimes: PHOTOS, ratio: '96/31' },
  // Logos have no JPEGs; asking for them makes SteamGridDB refuse the whole question.
  { name: 'Logo', type: 2, path: 'logos', query: '', mimes: 'image/png', ratio: '2/1' },
];
const PAGE = 50;
const steam = await steamthing.steam();

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
// The pages this window has gone through. Steam sets it up a moment after the window opens.
const pages = () => [...(steam.SteamUIStore?.WindowStore?.SteamUIWindows ?? [])].find((w) => w.BrowserWindow === window)?.History;
const currentApp = () => Number(/^\/library\/app\/(\d+)/.exec(pages()?.location.pathname)?.[1] ?? 0);

async function api(path) {
  if (!steamthing.settings.key) throw new Error('Add your SteamGridDB API key first: press Ctrl+Shift+K and open SteamGridDB.');
  const r = await steamthing.fetch(API + path, { headers: { Authorization: `Bearer ${steamthing.settings.key}` } });
  if (r.status === 401) throw new Error('SteamGridDB did not accept the API key.');
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`SteamGridDB answered with error ${r.status}.`);
  return (await r.json()).data;
}
// Games added from outside Steam have no store number, so look them up by name.
async function gameId(app) {
  const o = steam.appStore.GetAppOverviewByAppID(app);
  if (o?.BIsModOrShortcut?.()) return (await api(`search/autocomplete/${encodeURIComponent(o.display_name)}`))[0]?.id;
  const game = await api(`games/steam/${app}`);
  return game.id;
}
async function apply(app, kind, url) {
  const r = await steamthing.fetch(url, { base64: true });
  if (!r.ok) throw new Error(`The image could not be downloaded (error ${r.status}).`);
  await steam.SteamClient.Apps.ClearCustomArtworkForApp(app, kind.type);
  await steam.SteamClient.Apps.SetCustomArtworkForApp(app, await r.text(), /\.jpe?g($|\?)/i.test(url) ? 'jpg' : 'png', kind.type);
}

const STYLE = `
  :host{all:initial;position:fixed;inset:0;z-index:100000;font:13px/1.4 "Segoe UI","Motiva Sans",sans-serif;color:#f3f3f3;-webkit-app-region:no-drag}
  *{box-sizing:border-box} .back{position:absolute;inset:0;background:#000a}
  .box{position:absolute;inset:5vh 0;margin:auto;width:min(980px,94vw);display:flex;flex-direction:column;background:#202020;border:1px solid #454545;border-radius:8px;overflow:hidden}
  header{display:flex;gap:6px;align-items:center;padding:10px 14px;background:#1b1b1b} h1{font-size:15px;font-weight:600;margin:0 auto 0 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  button{font:inherit;color:inherit;background:#363636;border:0;border-radius:4px;padding:7px 12px;cursor:pointer} button:hover{background:#474747}
  button[aria-pressed=true]{background:var(--mc-accent,#cb2525)} :focus-visible{outline:2px solid #fff;outline-offset:1px}
  main{overflow:auto;padding:14px;flex:1;display:grid;gap:12px;align-content:start;grid-auto-rows:max-content}
  main button{padding:0;background:#2b2b2b;overflow:hidden;position:relative;min-height:0} main img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
  p{grid-column:1/-1;margin:20px;text-align:center;color:#b4b4b4;font-size:14px} .busy{opacity:.4;pointer-events:none}`;

let dialog;
const close = () => { dialog?.remove(); dialog = null; };
function open(app) {
  close();
  const main = el('main'), tabs = [];
  let turn = 0, id;
  const say = (text) => main.replaceChildren(el('p', { textContent: text }));
  async function show(kind, page = 0) {
    const mine = page ? turn : ++turn;
    tabs.forEach((t, i) => t.setAttribute('aria-pressed', KINDS[i] === kind));
    if (!page) say('Loading…');
    try {
      id ??= await gameId(app);
      if (!id) { if (mine === turn) say('SteamGridDB does not know this game.'); return; }
      const types = steamthing.settings.animated === 'Yes' ? 'static,animated' : 'static';
      const list = await api(`${kind.path}/game/${id}?${kind.query && kind.query + '&'}mimes=${kind.mimes}&types=${types}&limit=${PAGE}&page=${page}`);
      if (mine !== turn) return;
      if (!page) main.replaceChildren();
      main.querySelector('.more')?.remove();
      main.style.gridTemplateColumns = `repeat(auto-fill,minmax(${kind.type === 0 ? 130 : kind.type === 1 ? 300 : 210}px,1fr))`;
      if (!list.length && !page) return say('Nothing here yet for this game.');
      for (const item of list) {
        const b = el('button', { title: item.author?.name ? `by ${item.author.name}` : '' }, el('img', { src: item.thumb, loading: 'lazy', alt: `${kind.name} ${item.id}` }));
        b.style.aspectRatio = kind.ratio;
        b.onclick = async () => {
          main.classList.add('busy');
          try { await apply(app, kind, item.url); close(); } catch (e) { say(e.message); } finally { main.classList.remove('busy'); }
        };
        main.append(b);
      }
      if (list.length === PAGE) { const more = el('button', { className: 'more', textContent: 'Show more', onclick: () => show(kind, page + 1) }); more.style.cssText = 'grid-column:1/-1;padding:10px'; main.append(more); }
    } catch (e) { if (mine === turn) say(e.message); }
  }
  let active = KINDS[0];
  for (const k of KINDS) tabs.push(el('button', { textContent: k.name, onclick: () => { active = k; show(k); } }));
  const reset = el('button', { textContent: 'Use original', onclick: async () => { try { await steam.SteamClient.Apps.ClearCustomArtworkForApp(app, active.type); close(); } catch (e) { say(e.message); } } });
  dialog = el('div', { id: 'steamgriddb-dialog' });
  const root = dialog.attachShadow({ mode: 'open' }), sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLE); root.adoptedStyleSheets = [sheet];
  root.append(el('div', { className: 'back', onclick: close }), el('div', { className: 'box', role: 'dialog', ariaLabel: 'Choose artwork' },
    el('header', {}, el('h1', { textContent: steam.appStore.GetAppOverviewByAppID(app)?.display_name ?? 'Artwork' }), ...tabs, reset, el('button', { textContent: 'Close', onclick: close })), main));
  document.body.append(dialog);
  tabs[0].focus();
  show(active);
}

const life = new AbortController();
const button = el('button', { id: 'steamgriddb-open', title: 'Change artwork', ariaLabel: 'Change artwork', onclick: (e) => { e.stopPropagation(); const app = currentApp(); if (app) open(app); } });
button.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4"/></svg>';
// Big Picture has no gear menu to add to, so there a faint icon goes on the banner.
const style = el('style', { textContent: `
#steamgriddb-open { all: unset; position: absolute; bottom: 10px; right: 14px; z-index: 40; display: flex; padding: 8px; border-radius: 50%; color: #fff; opacity: .4; cursor: pointer; transition: opacity .18s ease; }
#steamgriddb-open:hover, #steamgriddb-open:focus-visible { opacity: 1; background: #ffffff29; }` });
document.head.append(style);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && dialog) { e.stopPropagation(); close(); } }, { capture: true, signal: life.signal });
const isDesktop = document.title === 'Steam';
const DRAWN_MS = 150, RETRY_MS = 500;
let timer = 0, leave;
const place = () => {
  timer = 0;
  const header = currentApp() && document.querySelector('.appdetailsheader_Container');
  if (header && button.parentNode !== header) header.append(button);
};
const soon = () => { timer ||= setTimeout(place, DRAWN_MS); };
const addToGearMenu = () => {
  const menu = document.querySelector('.basiclibrary_LibraryContextMenu');
  if (!menu || menu.querySelector('#steamgriddb-item')) return;
  const plain = [...menu.querySelectorAll('[role=menuitem]')].filter((i) => !i.querySelector('svg')), last = plain.at(-1), app = currentApp();
  if (!last || !app) return;
  const item = el('div', { id: 'steamgriddb-item', className: last.className, textContent: 'Change artwork...', onclick: (e) => {
    e.stopPropagation();
    closeMenu(menu);
    open(app);
  } });
  item.setAttribute('role', 'menuitem');
  last.before(item);
};
const closeMenu = (menu) => menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
// The menu entry has to be there before the menu is first drawn, so on the desktop there is no delay.
const watch = new MutationObserver(isDesktop ? addToGearMenu : () => { if (!button.isConnected) soon(); });
const look = () => watch.observe(document.body, { childList: true, subtree: true });
// The same kind of menu opens on a right click in the game list, for another game, so it is looked for only after a click on the gear.
const onClick = (e) => { if (e.type === 'click' && e.target.closest?.('.appdetailsplaysection_MenuButtonContainer')) look(); else watch.disconnect(); };
// Steam draws a game's page some time after going to it, and may draw it again, so the window is watched while such a page is open.
const follow = () => {
  if (!currentApp()) return watch.disconnect();
  look();
  soon();
};
const start = () => {
  leave = pages()?.listen(follow);
  if (!leave) { timer = setTimeout(start, RETRY_MS); return; }
  place();
  follow();
};
if (isDesktop) for (const type of ['click', 'contextmenu']) addEventListener(type, onClick, { capture: true, signal: life.signal });
else start();
return () => { leave?.(); watch.disconnect(); clearTimeout(timer); life.abort(); button.remove(); style.remove(); document.getElementById('steamgriddb-item')?.remove(); close(); };
