// Everything shown comes from Steam's own data; nothing is requested from other sites.
const steam = await steamthing.steam();
const isDesktop = document.title === 'Steam';
const currentApp = () => {
  const path = isDesktop ? steam.MainWindowBrowserManager?.m_history?.location?.pathname ?? '' : '';
  const art = document.querySelector('.sharedappdetailsheader_ImgSrc, .sharedappdetailsheader_TopCapsule img')?.src ?? '';
  return Number(/\/app\/(\d+)/.exec(path)?.[1] ?? /\/(?:assets|apps|customimages)\/(\d+)/.exec(art)?.[1] ?? 0);
};
const show = (url) => (isDesktop ? steam.MainWindowBrowserManager.ShowURL(url) : steam.SteamClient.System.OpenInSystemBrowser(url));
const size = (bytes) => (bytes >= 1e9 ? `${(bytes / 1073741824).toFixed(1)} GB` : `${Math.round(bytes / 1048576)} MB`);

const bar = document.createElement('div');
bar.id = 'game-info';
bar.style.cssText = 'position:absolute;top:14px;left:18px;z-index:40;display:flex;flex-wrap:wrap;gap:6px;max-width:calc(100% - 150px);font:12px "Segoe UI","Motiva Sans",sans-serif;-webkit-app-region:no-drag';
const CHIP = 'all:unset;color:#fff;background:#0000008c;border-radius:14px;padding:5px 12px;';
const chip = (text, url) => {
  const e = document.createElement(url ? 'button' : 'span');
  e.textContent = text;
  e.style.cssText = CHIP + (url ? 'cursor:pointer' : '');
  if (url) e.addEventListener('click', (ev) => { ev.stopPropagation(); show(url); });
  return e;
};

let shown = 0;
function fill(app) {
  shown = app;
  const o = steam.appStore.GetAppOverviewByAppID(app), chips = [];
  if (o?.review_percentage_with_bombs) chips.push(chip(`${o.review_percentage_with_bombs}% positive`));
  if (o?.metacritic_score) chips.push(chip(`Metacritic ${o.metacritic_score}`));
  if (Number(o?.size_on_disk)) chips.push(chip(size(Number(o.size_on_disk))));
  if (o && steamthing.settings.links === 'Yes') {
    const name = encodeURIComponent(o.display_name);
    chips.push(chip('How long to beat', `https://howlongtobeat.com/?q=${name}`));
    // Games added from outside Steam have no store number to link to.
    if (!o.BIsModOrShortcut?.()) chips.push(chip('PCGamingWiki', `https://www.pcgamingwiki.com/api/appid.php?appid=${app}`), chip('SteamDB', `https://steamdb.info/app/${app}/`));
  }
  bar.replaceChildren(...chips);
}

let timer = 0;
const place = () => {
  timer = 0;
  const header = document.querySelector('.appdetailsheader_Container'), app = header && currentApp();
  if (!app) return;
  if (app !== shown) fill(app);
  if (bar.parentNode !== header) header.append(bar);
};
const watch = new MutationObserver(() => { timer ||= setTimeout(place, 150); });
watch.observe(document.body, { childList: true, subtree: true });
place();
return () => { watch.disconnect(); clearTimeout(timer); bar.remove(); };
