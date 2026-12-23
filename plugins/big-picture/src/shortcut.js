// F11 on the desktop opens Big Picture. In Big Picture it goes back, see input.js.
// The store and the other web pages get the keys themselves and cannot reach Steam's functions, but Steam answers its own links there.
const BIG_PICTURE = 4, isWeb = /(^|\.)(steampowered|steamcommunity)\.com$/.test(window.location.hostname);
const steam = isWeb ? null : await steamthing.steam();
const onKey = (e) => {
  if (e.key !== 'F11' || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  e.preventDefault(); e.stopPropagation();
  if (steam) steam.SteamClient.UI.SetUIMode(BIG_PICTURE); else window.location.href = 'steam://open/bigpicture';
};
window.addEventListener('keydown', onKey, { capture: true });
return () => window.removeEventListener('keydown', onKey, { capture: true });
