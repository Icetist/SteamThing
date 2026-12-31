// Adds "SteamThing" to the menu under the Steam logo, and below it the game idler if ArchiSteamFarm is on this PC.
// Steam rebuilds that menu when it opens, so it is watched.
globalThis.__stmenu ??= (() => {
  const ID = 'steamthing-menu-item', IDLER = 'steamthing-idler-item';
  let label = null;
  const add = (id, text, message, before, look) => {
    const item = Object.assign(document.createElement('div'), { id, className: look, textContent: text });
    item.setAttribute('role', 'menuitem');
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      globalThis.__stb(JSON.stringify({ m: message }));
      item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
    });
    before(item);
  };
  const place = () => {
    if (document.getElementById(ID)) return;
    const exit = [...document.querySelectorAll('[role=menuitem]')].at(-1);
    if (!exit) return;
    // Next to Steam's own Settings, which sits above the line over Exit.
    const line = exit.previousElementSibling, end = line?.tagName === 'HR' ? line : exit;
    add(ID, 'SteamThing', 'panel', (item) => end.before(item), exit.className);
    placeIdler();
    // The answer comes as a call to `idler`.
    globalThis.__stb(JSON.stringify({ m: 'idle.label' }));
  };
  const placeIdler = () => {
    const own = document.getElementById(ID), old = document.getElementById(IDLER);
    if (!label || !own) return old?.remove();
    if (!old) add(IDLER, label, 'idler', (item) => own.after(item), own.className); else if (old.textContent !== label) old.textContent = label;
  };
  const watch = new MutationObserver(place);
  watch.observe(document.body, { childList: true, subtree: true });
  place();
  return {
    idler(text) { label = text; placeIdler(); },
    retire() { watch.disconnect(); document.getElementById(ID)?.remove(); document.getElementById(IDLER)?.remove(); },
  };
})();
