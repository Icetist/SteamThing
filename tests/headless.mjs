// Headless Chrome for the theme tests: serves one page and drives it.
import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'; import assert from 'node:assert/strict';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const THEME = new URL('../themes/Mica/', import.meta.url);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/// A file of the theme. The test pages use Steam's readable class names without the module in front.
export const read = (name) => fs.readFileSync(new URL(name, THEME), 'utf8').replace(/\.(allcollections|appportrait|libraryassetimage)_/g, '.');
/// What Steam gives the theme's scripts: the page history and the games.
export const steam = (page) => `window.hist = { location: { pathname: '${page}' }, subs: new Set(), listen(f) { this.subs.add(f); return () => this.subs.delete(f); }, go(p) { this.location = { pathname: p }; for (const f of this.subs) f(); } };
window.opener = { MainWindowBrowserManager: { m_history: hist }, appStore: { GetAppOverviewByAppID: (id) => ({ id }), GetCustomHeroImageURLs: () => [] }, appDetailsStore: { GetHeroImage: () => null } };`;

/// `answer(request, response)` returns true when it took care of a request; every other one gets the page. The port after `port` is Chrome's.
export async function open({ port, page, answer, out }) {
  const server = http.createServer(async (q, r) => { if (!await answer(q, r)) r.writeHead(200, { 'content-type': 'text/html' }).end(page); });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'steamthing-test-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port + 1}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
  const close = () => {
    server.close(); server.closeAllConnections();
    // Chrome's helpers hold files for a moment longer. Retrying the whole folder is quick; rmSync's own retries wait for every single file.
    const clear = async () => { for (let i = 0; i < 10; i++) { await wait(300); try { return fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ } } };
    chrome.once('exit', clear);
    chrome.kill();
  };
  try {
    let tab; for (let i = 0; i < 240 && !tab; i++) { await wait(250); tab = await fetch(`http://localhost:${port + 1}/json/list`).then((r) => r.json()).then((l) => l.find((x) => x.type === 'page')).catch(() => null); }
    assert.ok(tab, 'Chrome did not start');
    const ws = new WebSocket(tab.webSocketDebuggerUrl), waiting = new Map(); let n = 0;
    await new Promise((r) => { ws.onopen = r; });
    ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id); };
    const send = (method, params = {}) => new Promise((r) => { waiting.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
    const js = async (expression) => { const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); assert.ok(!result.exceptionDetails, result.exceptionDetails?.exception?.description); return result.result.value; };
    await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 767, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/` }); await wait(1000);
    return {
      js, close,
      move: (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }),
      key: async (key, more = {}) => { for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13 }[key], ...more }); },
      shot: async (name) => out && fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64')),
      /// Waits until `what()` gives `expected`. Drawing is slow without a graphics card, so the time it takes is not judged.
      until: async (what, expected) => { let now; for (let i = 0; i < 80; i++) { now = await what(); if (now === expected) return; await wait(50); } assert.equal(now, expected); },
    };
  } catch (e) { close(); throw e; }
}
