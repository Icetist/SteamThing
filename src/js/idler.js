// The game idler: pick a game from the library and ArchiSteamFarm idles it. Sent to the main window the first time the
// entry in the logo menu is used. Lives in a closed shadow root like the settings panel.
globalThis.__stidler ??= (() => {
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const ask = (m, a = null) => __stp.call('', m, a);
  const TICK_MS = 30000, HOUR = 60;
  const STYLE = `
    :host{all:initial;position:fixed;inset:0;z-index:2147483647;font:13px/1.45 "Segoe UI Variable Text","Segoe UI","Motiva Sans",sans-serif;color:#f2f2f2;-webkit-app-region:no-drag;--a:var(--mc-accent,#0078d4);--t:var(--mc-accent-text,#60cdff)}
    *{box-sizing:border-box} .back{position:absolute;inset:0;background:#000000a6;animation:fade .16s ease-out}
    .box{position:absolute;inset:7vh 0;margin:auto;width:min(860px,94vw);display:flex;flex-direction:column;background:#1a1a1c;border-radius:14px;box-shadow:0 0 0 1px #ffffff17,0 24px 70px #000c;overflow:hidden;animation:rise .2s cubic-bezier(.2,.8,.2,1)}
    @keyframes fade{from{opacity:0}} @keyframes rise{from{opacity:0;transform:translateY(8px) scale(.985)}} @keyframes turn{to{transform:rotate(1turn)}}
    header{display:flex;gap:12px;align-items:center;padding:16px 20px 14px} h1{font-size:20px;font-weight:600;margin:0 auto 0 0}
    button,input{font:inherit;color:inherit;border:0;border-radius:8px;background:#ffffff14;padding:7px 14px} button{cursor:pointer} button:hover{background:#ffffff24}
    input{width:min(240px,40vw)} input::placeholder{color:#8b8b8f} :focus-visible{outline:2px solid var(--t);outline-offset:2px}
    .now{display:flex;gap:16px;align-items:center;margin:0 20px 16px;padding:12px 16px 12px 12px;border-radius:12px;background:#ffffff0d}
    .now>span{flex:none;width:44px;height:66px;border-radius:6px;background:#ffffff0d;overflow:hidden} .now img{display:block;width:100%;height:100%;object-fit:cover} .now div{flex:1;min-width:0} b{display:block;font-size:15px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    small{display:block;font-size:12px;color:#9a9a9e} .error small{color:#ff9a92} .now i{display:none;flex:none;width:18px;height:18px;border-radius:50%;border:2px solid #ffffff2e;border-top-color:var(--t);animation:turn .8s linear infinite}
    .busy i{display:block} .now button[hidden],.busy .now button{display:none} .busy main{pointer-events:none;opacity:.45}
    main{flex:1;overflow:auto;padding:4px 20px 24px;display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:18px 14px;align-content:start;transition:opacity .16s} main::-webkit-scrollbar{width:12px} main::-webkit-scrollbar-thumb{background:#ffffff33;border:4px solid transparent;background-clip:padding-box;border-radius:8px}
    main button{padding:0;background:none;text-align:left;border-radius:8px;min-width:0;content-visibility:auto;contain-intrinsic-size:auto 112px auto 208px} main button[hidden]{display:none} main button:hover{background:none}
    .art{display:grid;place-items:center;aspect-ratio:2/3;border-radius:8px;overflow:hidden;background:#ffffff0d;color:#9a9a9e;text-align:center;font-size:12px;position:relative} .art::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 2px var(--t),inset 0 0 0 3px #0006;opacity:0;transition:opacity .14s} .art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
    main button:hover .art::after,main button[aria-current=true] .art::after{opacity:1} main span{display:block;margin:8px 2px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} main small{margin:0 2px;font-size:12px}
    p{grid-column:1/-1;margin:32px 0;text-align:center;color:#9a9a9e}
    @media (prefers-reduced-motion:reduce){.back,.box{animation:none} *{transition:none!important}}`;
  let host, box, now, cover, title, note, main, search, tick, games = null, current = null, busy = null, error = '';

  const time = (minutes) => minutes < HOUR ? `${minutes} min` : `${Math.floor(minutes / HOUR)} h${minutes % HOUR ? ` ${minutes % HOUR} min` : ''}`;
  const played = (minutes) => minutes ? `${minutes < HOUR ? `${minutes} min` : `${(minutes / HOUR).toFixed(minutes < 100 * HOUR ? 1 : 0)} h`} played` : 'Never played';
  /// Tries one address after the other; without any the name stays readable behind it.
  const picture = (urls) => { const left = [...urls], img = el('img', { alt: '', loading: 'lazy', onerror: () => { if (left.length) img.src = left.shift(); else img.remove(); } }); img.onerror(); return img; };
  const minutesSince = (since) => Math.max(0, Math.floor((Date.now() / 1000 - since) / 60));

  /// The line about what goes on right now. It is always there, so that the games below never move under the mouse.
  function draw() {
    if (!host) return;
    const game = busy ?? current;
    box.classList.toggle('busy', !!busy);
    now.classList.toggle('error', !busy && !!error);
    title.textContent = busy ? (busy.stop ? `Stopping ${busy.name}` : `Starting ${busy.name}`) : current ? `Idling ${current.name}` : error ? 'That did not work' : 'Nothing is idling';
    note.textContent = busy ? (busy.stop ? '' : 'ArchiSteamFarm signs in first, which can take a minute or two. You can close this.')
      : error || (current ? `For ${time(minutesSince(current.since))}. It goes on when you close Steam, until you stop it or turn off the PC.` : 'Pick a game. It does not have to be installed, and no window opens.');
    cover.replaceChildren(...(game ? [picture(games?.find((g) => g.app === game.app)?.covers ?? [])] : []));
    now.querySelector('button').hidden = !current;
    main.querySelectorAll('button').forEach((b) => b.setAttribute('aria-current', String(Number(b.dataset.app) === game?.app)));
  }
  async function run(what, call) {
    if (busy) return;
    [busy, error] = [what, '']; draw();
    try { await call(); } catch (e) { error = e.message; }
    busy = null;
    await refresh();
  }
  const refresh = async () => { try { current = await ask('idle.state'); } catch (e) { error = e.message; } draw(); };
  const start = (g) => run(g, () => ask('idle.start', { app: g.app, name: g.name }));
  const stop = () => run({ ...current, stop: true }, () => ask('idle.stop'));

  const entry = (g) => { const b = el('button', { title: g.name, onclick: () => start(g) }, el('div', { className: 'art' }, g.name, picture(g.covers)), el('span', { textContent: g.name }), el('small', { textContent: played(g.minutes) })); b.dataset.app = g.app; return b; };
  function list() {
    if (!host || !games) return;
    main.replaceChildren(...games.map(entry), el('p', { textContent: games.length ? 'No game of that name.' : 'No games found in your library.' }));
    filter(); draw();
  }
  function filter() {
    const q = search.value.trim().toLowerCase(); let any = false;
    main.querySelectorAll('button').forEach((b) => { b.hidden = !b.title.toLowerCase().includes(q); any ||= !b.hidden; });
    const none = main.querySelector('p'); if (none && games) none.hidden = any;
  }
  const close = () => { clearInterval(tick); host?.remove(); host = null; };
  function open() {
    globalThis.__stpanel?.hide();
    // Keyboard handling of the page and its themes leaves dialogs alone.
    host = el('div', { role: 'dialog', ariaLabel: 'Idle a game' });
    const root = host.attachShadow({ mode: 'closed' }), sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE); root.adoptedStyleSheets = [sheet];
    search = el('input', { type: 'search', placeholder: 'Search your games', ariaLabel: 'Search your games', oninput: filter });
    [cover, title, note] = [el('span'), el('b'), el('small')];
    now = el('section', { className: 'now' }, cover, el('div', {}, title, note), el('i'), el('button', { textContent: 'Stop', onclick: stop }));
    now.setAttribute('role', 'status');
    main = el('main', {}, el('p', { textContent: 'Loading your games' }));
    box = el('div', { className: 'box' }, el('header', {}, el('h1', { textContent: 'Idle a game' }), search, el('button', { textContent: 'Close', onclick: close })), now, main);
    root.append(el('div', { className: 'back', onclick: close }), box);
    host.dataset.steamthingDialog = '';
    document.body.append(host);
    globalThis.__stb(JSON.stringify({ m: 'cover' }));
    search.focus();
    if (!busy) error = '';
    tick = setInterval(draw, TICK_MS);
    list(); refresh();
  }
  const life = new AbortController();
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && host) { e.stopPropagation(); close(); } }, { capture: true, signal: life.signal });
  return {
    show() { if (!host) open(); },
    hide: close,
    games(found) { games = found ?? []; list(); },
    retire() { life.abort(); close(); },
  };
})();
