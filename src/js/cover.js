// Steam draws the store and community pages as a browser on top of its window, where they would hide SteamThing's dialogs.
// This keeps that browser hidden for as long as such a dialog is open. It runs in the page itself and asks SteamThing for
// nothing, so the store comes back even if SteamThing ends meanwhile.
(() => {
  const isOpen = () => !!document.querySelector('[data-steamthing-dialog]');
  const steam = [window, window.opener].find((w) => { try { return w?.MainWindowBrowserManager; } catch { return false; } })?.MainWindowBrowserManager;
  const browser = steam?.m_browser;
  if (!browser?.SetVisible || document.__stcover || !isOpen()) return;
  const setVisible = browser.SetVisible;
  // Steam says so only when it changes, so the first answer comes from the page it is on.
  let wanted = /^\/browser(\/|$)/.test(steam.m_history?.location?.pathname ?? '');
  const watch = new MutationObserver(() => { if (!isOpen()) { release(); if (wanted) browser.SetVisible(true); } });
  const release = () => { watch.disconnect(); removeEventListener('pagehide', release); browser.SetVisible = setVisible; document.__stcover = false; };
  document.__stcover = true;
  browser.SetVisible = (on) => { wanted = on; };
  setVisible.call(browser, false);
  watch.observe(document.body, { childList: true });
  addEventListener('pagehide', release);
})()
