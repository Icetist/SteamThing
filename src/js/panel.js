// Settings panel. Lives in a closed shadow root, built only when first opened.
globalThis.__stpanel ??= (() => {
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const ui = (m, a = null) => __stp.call('', m, a);
  // Up to this many options are shown at once; larger themes get one closed section per tab.
  const MAX_OPEN_OPTIONS = 16;
  const REDRAW_MS = 250;
  const STYLE = `
    :host{all:initial;position:fixed;inset:0;z-index:2147483647;font:13px/1.45 "Segoe UI Variable Text","Segoe UI","Motiva Sans",sans-serif;color:#f2f2f2;-webkit-app-region:no-drag;--a:var(--mc-accent,#0078d4);--t:var(--mc-accent-text,#60cdff)}
    *{box-sizing:border-box} .back{position:absolute;inset:0;background:#000000a6;animation:fade .16s ease-out}
    .box{position:absolute;inset:7vh 0;margin:auto;width:min(860px,94vw);display:grid;grid-template-columns:200px 1fr;background:#1a1a1c;border-radius:14px;box-shadow:0 0 0 1px #ffffff17,0 24px 70px #000c;overflow:hidden;animation:rise .2s cubic-bezier(.2,.8,.2,1)}
    @keyframes fade{from{opacity:0}} @keyframes rise{from{opacity:0;transform:translateY(8px) scale(.985)}}
    nav{display:flex;flex-direction:column;gap:4px;padding:18px 12px;background:#141416} h1{font-size:17px;font-weight:600;margin:0 8px 12px}
    nav button{text-align:left;padding:8px 12px;border-radius:8px;background:none;color:#c4c4c6;display:flex;justify-content:space-between} nav button:hover{background:#ffffff0d}
    nav button[aria-pressed=true]{background:#ffffff14;color:#fff} nav button[aria-pressed=true]::before{content:"";position:absolute;margin:3px 0 0 -12px;width:3px;height:14px;border-radius:2px;background:var(--t)} nav span{color:#8b8b8f}
    nav small{margin:12px 8px 0} nav label{margin:auto 8px 0;display:flex;gap:10px;align-items:center;justify-content:space-between;cursor:pointer}
    button,input,select{font:inherit;color:inherit;border:0;border-radius:8px;background:#ffffff14;padding:6px 12px} button{cursor:pointer} button:hover,select:hover{background:#ffffff24}
    select{max-width:220px;padding-right:8px;cursor:pointer} option{background:#242426;color:#f2f2f2} input[type=search]{margin:0 0 10px;width:100%} input::placeholder{color:#8b8b8f}
    :focus-visible{outline:2px solid var(--t);outline-offset:1px}
    main{overflow:auto;padding:16px 20px 24px} main::-webkit-scrollbar{width:12px} main::-webkit-scrollbar-thumb{background:#ffffff33;border:4px solid transparent;background-clip:padding-box;border-radius:8px}
    .top{display:flex;justify-content:space-between;align-items:center;margin:0 0 10px} h2{font-size:20px;font-weight:600;margin:0} h3{font-size:12px;font-weight:600;color:#9a9a9e;margin:20px 0 8px}
    section{display:none} section.on{display:block} section+section.on{margin-top:26px}
    .card{background:#ffffff0a;border-radius:12px;margin:0 0 8px;padding:0 16px}
    .row{display:flex;gap:16px;align-items:center;padding:12px 0} .row+.row,.row+details,details+details,details .row{border-top:1px solid #ffffff0f} .row>:first-child{flex:1;min-width:0} .head{font-weight:600} .head small{font-weight:400}
    small{display:block;color:#9a9a9e;font-size:12px;white-space:pre-line}
    input[type=checkbox]{appearance:none;flex:none;width:40px;height:22px;padding:0;border-radius:11px;background:#ffffff2e;cursor:pointer;position:relative;transition:background .16s}
    input[type=checkbox]::before{content:"";position:absolute;left:3px;top:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .16s} input[type=checkbox]:checked{background:var(--a)} input[type=checkbox]:checked::before{transform:translateX(18px)}
    input[type=range]{width:180px;padding:0;background:none;accent-color:var(--a)} input[type=color]{width:44px;height:28px;padding:3px} .slider{display:flex;gap:10px;align-items:center} output{min-width:36px;text-align:right;color:#c4c4c6}
    summary{cursor:pointer;padding:11px 0;color:var(--t)} .error{color:#ff9a92}
    @media (max-width:620px){.box{grid-template-columns:1fr;grid-template-rows:auto 1fr} nav small{display:none} nav label{margin:8px}} @media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}`;
  let host, main, search, nav, about, page = 'Themes';
  const fail = (e) => main.prepend(el('p', { className: 'error', textContent: String(e) }));
  const row = (title, note, control, head) => {
    (control.querySelector?.('input') ?? control).setAttribute('aria-label', title);
    return el('div', { className: head ? 'row head' : 'row' }, el('div', {}, title, ...(note ? [el('small', { textContent: note })] : [])), control);
  };
  const check = (on, change) => el('input', { type: 'checkbox', checked: on, onchange: (e) => change(e.target.checked).catch(fail) });
  const slider = (o, set) => {
    const text = (v) => `${v}${o.slider.unit ?? ''}`, out = el('output', { textContent: text(o.value) });
    return el('div', { className: 'slider' }, el('input', { type: 'range', min: o.slider.min, max: o.slider.max, step: o.slider.step ?? 1, value: o.value,
      oninput: (e) => { out.textContent = text(e.target.value); }, onchange: (e) => set(e.target.value) }), out);
  };
  const control = (id, o) => {
    const set = (value) => ui('ui.option', { id, name: o.name, value: String(value) }).catch(fail);
    if (o.slider) return slider(o, set);
    if (o.color) return el('input', { type: 'color', value: o.value.slice(0, 7), onchange: (e) => set(e.target.value) });
    if (!o.values.length) return el('input', { type: o.secret ? 'password' : 'text', value: o.value, onchange: (e) => set(e.target.value.trim()) });
    const yes = o.values.find((v) => /^yes$/i.test(v)), no = o.values.find((v) => /^no$/i.test(v));
    if (yes && no && o.values.length === 2) return check(o.value === yes, (on) => set(on ? yes : no));
    const s = el('select', { onchange: () => set(s.value) }, ...o.values.map((v) => el('option', { value: v, textContent: v })));
    s.value = o.value;
    return s;
  };
  const options = (t) => {
    const rows = (list) => list.map((o) => row(o.label || o.name, o.description ?? '', control(t.key ?? t.id, o)));
    if (t.options.length <= MAX_OPEN_OPTIONS) return rows(t.options);
    return [...Map.groupBy(t.options, (o) => o.tab || 'Options')].map(([tab, list]) => {
      const d = el('details', {}, el('summary', { textContent: `${tab} (${list.length})` }));
      // Themes ship 100+ options; build a section only when it is opened.
      d.addEventListener('toggle', () => d.append(...rows(list)), { once: true });
      return d;
    });
  };
  const by = (x) => [x.version, x.author && `by ${x.author}`, x.kind, x.hosts?.length && `connects to ${x.hosts.join(', ')}`].filter(Boolean).join(' · ');
  const card = (x, method) => el('div', { className: 'card' },
    row(x.name, [x.description, by(x)].filter(Boolean).join('\n'), check(x.active, async (on) => { await ui(method, { id: x.id, on }); setTimeout(() => draw().catch(fail), REDRAW_MS); }), true),
    ...(x.active ? options(x) : []));
  const section = (name, list, method, folder) => {
    const on = list.filter((x) => x.active), off = list.filter((x) => !x.active);
    // What can be adjusted comes first.
    on.sort((a, b) => !!b.options.length - !!a.options.length);
    const s = el('section', {}, el('div', { className: 'top' }, el('h2', { textContent: name })), ...on.map((x) => card(x, method)));
    if (off.length) s.append(el('h3', { textContent: 'Turned off' }), ...off.map((x) => card(x, method)));
    if (!list.length) s.append(el('p', { textContent: `Nothing here yet. Put folders in %APPDATA%\\SteamThing\\${folder}.` }));
    s.dataset.page = name;
    return s;
  };
  async function draw() {
    const s = await ui('ui.state');
    main.replaceChildren(section('Themes', s.themes, 'ui.theme', 'themes'), section('Plugins', s.plugins, 'ui.plugin', 'plugins'));
    nav.replaceChildren(...[['Themes', s.themes], ['Plugins', s.plugins]].map(([name, list]) =>
      el('button', { onclick: () => { page = name; search.value = ''; main.scrollTop = 0; filter(); } }, name, el('span', { textContent: String(list.filter((x) => x.active).length) }))));
    about.replaceChildren(...(s.updates === null ? [] : [el('label', {}, 'Update automatically', check(s.updates, (on) => ui('ui.updates', { on })))]),
      el('small', { textContent: `Version ${s.version}\nChanges apply at once.\nCtrl+Shift+K opens this too.`, style: s.updates === null ? 'margin-top:auto' : '' }));
    filter();
  }
  const filter = () => {
    const q = search.value.trim().toLowerCase();
    main.querySelectorAll('section').forEach((s) => s.classList.toggle('on', !!q || s.dataset.page === page));
    [...nav.children].forEach((b) => b.setAttribute('aria-pressed', String(!q && b.textContent.startsWith(page))));
    if (q) main.querySelectorAll('details').forEach((d) => { d.open = true; });
    // Opening a section fills it on the next task.
    setTimeout(() => main.querySelectorAll('.card').forEach((c) => {
      const rows = [...c.querySelectorAll('.row')], hit = (r) => !q || r.textContent.toLowerCase().includes(q);
      // A match on the name shows everything that belongs to it.
      const all = hit(rows[0]), any = all || rows.some(hit);
      c.style.display = any ? '' : 'none';
      rows.forEach((r, i) => { r.style.display = all || i === 0 || hit(r) ? '' : 'none'; });
    }));
  };
  const close = () => { host?.remove(); host = null; };
  const open = () => {
    globalThis.__stidler?.hide();
    host = el('div', { role: 'dialog', ariaLabel: 'SteamThing settings' });
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet(); sheet.replaceSync(STYLE); root.adoptedStyleSheets = [sheet];
    search = el('input', { type: 'search', placeholder: 'Search settings', oninput: filter });
    main = el('main'); [nav, about] = [0, 0].map(() => el('div', { style: 'display:contents' }));
    root.append(el('div', { className: 'back', onclick: close }), el('div', { className: 'box' },
      el('nav', {}, el('h1', { textContent: 'SteamThing' }), search, nav, about, el('button', { textContent: 'Close', onclick: close, style: 'margin-top:12px;justify-content:center;background:#ffffff14' })), main));
    host.dataset.steamthingDialog = '';
    document.body.append(host);
    globalThis.__stb(JSON.stringify({ m: 'cover' }));
    search.focus();
    return draw().catch(fail);
  };
  const life = new AbortController();
  addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyK') { e.preventDefault(); e.stopPropagation(); host ? close() : open(); }
    else if (e.key === 'Escape' && host) { e.stopPropagation(); close(); }
  }, { capture: true, signal: life.signal });
  return { show() { if (!host) open(); }, hide: close, retire() { life.abort(); close(); } };
})();
