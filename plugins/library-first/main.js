// Steam only hides its window when you close it, and shows the same page the next time. This goes to the library while the
// window is hidden, so nothing is seen of it.
const SETTLE_MS = 300, HOME = '/library/home';
const steam = await steamthing.steam();
const isClosed = async () => document.visibilityState === 'hidden' && !(await window.SteamClient.Window.IsWindowMinimized());
const goHome = async () => {
  if (!(await isClosed())) return;
  // Minimising hides the page a moment before the window says it is minimised, so look again.
  await new Promise((r) => setTimeout(r, SETTLE_MS));
  if (!(await isClosed())) return;
  const mine = [...steam.SteamUIStore.WindowStore.SteamUIWindows].find((w) => w.BrowserWindow === window);
  if (mine && mine.LocationPathName !== HOME) mine.NavigateWithoutChangingFocus(HOME);
};
const onChange = () => goHome().catch((e) => steamthing.log('could not go to the library:', e));
document.addEventListener('visibilitychange', onChange);
return () => document.removeEventListener('visibilitychange', onChange);
