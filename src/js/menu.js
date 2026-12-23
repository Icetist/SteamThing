// Adds "SteamThing" to the menu under the Steam logo. Steam rebuilds that menu when it opens, so it is watched.
globalThis.__stmenu ??= (() => {
  const ID = 'steamthing-menu-item';
  const place = () => {
    if (document.getElementById(ID)) return;
    const exit = [...document.querySelectorAll('[role=menuitem]')].at(-1);
    if (!exit) return;
    const item = Object.assign(document.createElement('div'), { id: ID, className: exit.className, textContent: 'SteamThing' });
    item.setAttribute('role', 'menuitem');
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      globalThis.__stb(JSON.stringify({ m: 'panel' }));
      item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
    });
    // Next to Steam's own Settings, which sits above the line over Exit.
    const line = exit.previousElementSibling;
    (line?.tagName === 'HR' ? line : exit).before(item);
  };
  const watch = new MutationObserver(place);
  watch.observe(document.body, { childList: true, subtree: true });
  place();
  return { retire() { watch.disconnect(); document.getElementById(ID)?.remove(); } };
})();
