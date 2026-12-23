// Controller, keyboard and mouse, all turned into the same button names.
const PAD = { 1: 'A', 2: 'B', 3: 'X', 4: 'Y', 5: 'LB', 6: 'RB', 7: 'LT', 8: 'RT', 9: 'Up', 10: 'Down', 11: 'Left', 12: 'Right', 13: 'View', 14: 'Menu', 15: 'L3', 16: 'R3' };
const KEYS = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'A', Escape: 'B', Backspace: 'B', x: 'X', y: 'Y', q: 'LB', e: 'RB', Tab: 'View', m: 'Menu', t: 'R3', Home: 'LT', End: 'RT', PageUp: 'LB', PageDown: 'RB' };
const HOLD_MS = 600, held = new Map();
let lastTouch = Date.now(), usedAt = 0;

const press = (button, repeat = false) => {
  lastTouch = Date.now();
  if (resting) { usedAt = lastTouch; settle(); }
  if (idle.showing()) { idle.stop(); return; }
  try { top()?.key(button, repeat); } catch (e) { quietly(`button ${button}`)(e); }
};
// View and Menu do one thing when tapped and another when held.
const change = (button, down, repeat) => {
  if (button !== 'View' && button !== 'Menu') { if (down) press(button, repeat); return; }
  if (down && !repeat && !held.has(button)) held.set(button, setTimeout(() => { held.set(button, null); press(`${button}+`); }, HOLD_MS));
  if (down) return;
  const timer = held.get(button);
  held.delete(button);
  if (timer) { clearTimeout(timer); press(button); }
};

/// Whether the page is ours right now, or belongs to something Steam has put on top.
const steamIsBusy = () => {
  const w = bpm();
  return !w || w.MenuStore?.GetOpenSideMenu() > 0 || w.VirtualKeyboardManager?.IsShowingVirtualKeyboard?.Value || w.GetShowingGlobalModal?.() || steamModal();
};
const ours = () => host.isConnected && !host.hidden && !steamIsBusy();

const buttonOf = (e) => KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
/// Keys that are answered below. Combinations with Ctrl, Alt or the Windows key stay Steam's.
const isMyKey = (e) => !e.ctrlKey && !e.altKey && !e.metaKey && (!!buttonOf(e) || e.key.length === 1);
// Steam hears the keyboard first and turns keys into button presses, so one key would count twice: once from Steam and
// once from the key itself. Its presses for my keys are dropped, and so are the repeats it makes while the key is down.
const fromKeys = new Set();
const isKeyCopy = (number, down) => {
  const e = steam.event ?? window.event, key = /^key/.test(e?.type ?? '');
  if (key ? !isMyKey(e) : !fromKeys.has(number)) return false;
  if (down) fromKeys.add(number); else fromKeys.delete(number);
  return true;
};

const pad = SteamUIStore.NavigationManager.SetCatchAllGamepadInput((number, down, repeat) => {
  const button = PAD[number], isCopy = isKeyCopy(number, down);
  if (!button || !ours()) return false;
  if (isCopy) return true;
  setMode('pad');
  change(button, down, repeat);
  return true;
});
atEnd(() => pad.Unregister());

const keyed = (down) => (e) => {
  if (!ours() || !isMyKey(e)) return;
  const typed = down && top()?.type?.(e.key, e), button = buttonOf(e);
  if (!typed && !button) return;
  e.preventDefault(); e.stopImmediatePropagation();
  setMode('keys');
  if (!typed) change(button, down, e.repeat);
};
// F11 goes to the desktop from everywhere, also from Steam's own pages. The way here is in shortcut.js.
on(window, 'keydown', (e) => {
  if (e.key !== 'F11' || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  e.preventDefault(); e.stopImmediatePropagation();
  toDesktop();
}, { capture: true });
on(window, 'keydown', keyed(true), { capture: true });
on(window, 'keyup', keyed(false), { capture: true });

const target = (e) => e.composedPath().find((x) => x.press && x.classList?.contains('f'));
on(stage, 'click', (e) => { lastTouch = Date.now(); const el = target(e); if (idle.showing()) idle.stop(); else if (el) top()?.click ? top().click(el) : el.press(); });
on(stage, 'contextmenu', (e) => { e.preventDefault(); press('B'); });
let wheel = 0;
on(stage, 'wheel', (e) => { e.preventDefault(); if (e.timeStamp - wheel < 90) return; wheel = e.timeStamp; const side = top()?.wheel ?? 'y'; press(side === 'x' ? (e.deltaY > 0 ? 'Right' : 'Left') : e.deltaY > 0 ? 'Down' : 'Up'); }, { passive: false });
on(stage, 'pointermove', (e) => {
  if (!e.movementX && !e.movementY) return;
  lastTouch = Date.now();
  host.classList.remove('nomouse');
  hideMouse();
  const el = target(e);
  if (el && !el.dataset.click && top()?.hover) top().hover(el);
});
const hideMouse = debounce(() => host.classList.add('nomouse'), 3000);
atEnd(() => hideMouse.stop());
