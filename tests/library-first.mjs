// Runs the "Open on the library" plugin against a made-up Steam window: node tests/library-first.mjs
import fs from 'node:fs'; import assert from 'node:assert/strict'; import test from 'node:test';
const code = fs.readFileSync(new URL('../plugins/library-first/main.js', import.meta.url), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const start = async (path) => {
  const went = [], heard = new Set(), state = { visible: 'visible', minimised: false };
  const document = { get visibilityState() { return state.visible; }, addEventListener: (_, f) => heard.add(f), removeEventListener: (_, f) => heard.delete(f) };
  const window = { SteamClient: { Window: { IsWindowMinimized: async () => state.minimised } } };
  const mine = { BrowserWindow: window, LocationPathName: path, NavigateWithoutChangingFocus: (to) => went.push(to) };
  const steam = { SteamUIStore: { WindowStore: { SteamUIWindows: new Set([{ BrowserWindow: {} }, mine]) } } };
  const stop = await new Function('steamthing', 'window', 'document', `return (async()=>{${code}\n})()`)({ steam: async () => steam, log: (...a) => { throw new Error(a.join(' ')); } }, window, document);
  const set = (visible, minimised = false) => { Object.assign(state, { visible, minimised }); for (const f of heard) f(); };
  return { went, heard, set, state, stop };
};
test('closing the window on the store goes to the library', async () => { const s = await start('/steamweb'); s.set('hidden'); await wait(400); assert.deepEqual(s.went, ['/library/home']); });
test('minimising keeps the page', async () => { const s = await start('/steamweb'); s.set('hidden', true); await wait(400); assert.deepEqual(s.went, []); });
test('minimising that is noticed late keeps the page', async () => { const s = await start('/steamweb'); s.set('hidden'); await wait(50); s.state.minimised = true; await wait(400); assert.deepEqual(s.went, []); });
test('opening it again at once keeps the page', async () => { const s = await start('/steamweb'); s.set('hidden'); await wait(50); s.set('visible'); await wait(400); assert.deepEqual(s.went, []); });
test('nothing happens when the library is already there, and it stops cleanly', async () => { const s = await start('/library/home'); s.set('hidden'); await wait(400); assert.deepEqual(s.went, []); s.stop(); assert.equal(s.heard.size, 0); });
