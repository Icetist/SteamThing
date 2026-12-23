// F11 opens Big Picture from the desktop: node tests/shortcut.mjs
import fs from 'node:fs'; import assert from 'node:assert/strict'; import test from 'node:test';
const read = (name) => fs.readFileSync(new URL(`../plugins/big-picture/${name}`, import.meta.url), 'utf8');
const start = async (hostname, modes = []) => {
  const heard = new Set(), window = { location: { href: 'here', hostname }, addEventListener: (_, f) => heard.add(f), removeEventListener: (_, f) => heard.delete(f) };
  const steamthing = { steam: async () => { assert.ok(!/com$/.test(hostname), 'a web page has no Steam functions'); return { SteamClient: { UI: { SetUIMode: (m) => modes.push(m) } } }; } };
  const stop = await new Function('steamthing', 'window', `return (async()=>{${read('src/shortcut.js')}\n})()`)(steamthing, window);
  const press = (key, more = {}) => { let isTaken = false; for (const f of heard) f({ key, preventDefault: () => { isTaken = true; }, stopPropagation() {}, ...more }); return isTaken; };
  return { window, heard, stop, press };
};
test("in Steam's window F11 switches to Big Picture, once per press", async () => {
  const modes = [], s = await start('steamloopback.host', modes);
  assert.ok(s.press('F11')); s.press('F11', { repeat: true }); assert.deepEqual(modes, [4]); assert.equal(s.window.location.href, 'here');
});
test("on a web page it follows Steam's own link", async () => { const s = await start('store.steampowered.com'); assert.ok(s.press('F11')); assert.equal(s.window.location.href, 'steam://open/bigpicture'); });
test('other keys and combinations are left alone', async () => {
  const s = await start('steamcommunity.com'); for (const [key, more] of [['F10'], ['f'], ['F11', { ctrlKey: true }], ['F11', { altKey: true }]]) assert.ok(!s.press(key, more));
  assert.equal(s.window.location.href, 'here'); s.stop(); assert.equal(s.heard.size, 0);
});
test("it runs in Steam's window and on Steam's sites, and nowhere else", () => {
  const rules = JSON.parse(read('plugin.json')).scripts.filter((s) => s.src === 'src/shortcut.js').map((s) => new RegExp(s.match.join('|')));
  const isOn = (x) => rules.some((r) => r.test(x));
  for (const x of ['Steam', 'https://store.steampowered.com/app/620', 'https://steamcommunity.com/market/', 'https://help.steampowered.com/en/']) assert.ok(isOn(x), x);
  for (const x of ['Steam Big Picture Mode', 'https://example.com/', 'https://example.com/?u=https://store.steampowered.com/']) assert.ok(!isOn(x), x);
});
