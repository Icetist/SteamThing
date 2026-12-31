// Runs at document start in an isolated world of every Steam page.
((SELECTORS) => {
  if (self !== top) return;
  const WEB = self.origin !== 'https://steamloopback.host';
  const DEEP_SCAN_MS = 10000;
  const RETIRE = 'steamthing-retire';
  // Context numbers repeat across renderer processes; this identifies the document itself.
  const DOC = (globalThis.__stdoc ??= crypto.getRandomValues(new Uint32Array(1))[0]);
  let last = '', link, extra = [], queued = 0, again = false;
  const send = (m, a) => globalThis.__stb?.(JSON.stringify({ m, a }));

  // --- what this window is
  const report = (force) => {
    // After a navigation the bridge is re-added a moment later, followed by a call to report().
    if (!document.documentElement || !globalThis.__stb) return;
    const s = [];
    SELECTORS.forEach((q, i) => { try { if (document.querySelector(q)) s.push(i); } catch {} });
    const ctx = { t: WEB ? '' : document.title, u: location.href, w: WEB, s, d: DOC }, c = JSON.stringify(ctx);
    if (force || c !== last) { last = c; send('ctx', ctx); }
  };
  // The first change is reported at once, so new menus are styled right away; bursts are merged.
  const soon = () => { if (queued) { again = true; return; } report(); queued = setTimeout(() => { queued = 0; if (again) { again = false; soon(); } }, 30); };
  const shallow = new MutationObserver(soon), deep = new MutationObserver(soon);
  const watch = () => {
    shallow.disconnect();
    const attrs = { attributes: true, attributeFilter: ['class'] };
    shallow.observe(document.documentElement, attrs);
    if (document.body) shallow.observe(document.body, attrs);
    if (document.head && !WEB) shallow.observe(document.head, { childList: true, subtree: true, characterData: true });
  };
  const ready = () => { watch(); report(); };

  // --- styling. Marked so that a later run of SteamThing can replace what this one left behind.
  const MARK = 'steamthing-sheet';
  const others = () => [...document.adoptedStyleSheets].filter((s) => s.cssRules[0]?.selectorText !== MARK);
  const mine = () => [...document.querySelectorAll('link[data-steamthing]')];
  const makeLink = (href) => { const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href }); l.dataset.steamthing = ''; return l; };
  const extras = (hrefs) => { extra = hrefs.map(makeLink); (document.head ?? document.documentElement).append(...extra); };

  const life = new AbortController();
  globalThis.__st?.stop();
  globalThis.__st = {
    report,
    css(text, hrefs) {
      const s = new CSSStyleSheet();
      s.replaceSync(`${MARK}{}${text}`);
      document.adoptedStyleSheets = [...others(), s];
      mine().forEach((l) => l.remove());
      link = null;
      extras(hrefs);
    },
    // Chromium can share one parsed copy of a linked sheet between windows.
    // Placed after <body> to stay behind sheets Steam adds to <head> later.
    href(url, hrefs) {
      const old = mine(), next = (link = makeLink(url));
      next.onload = () => { old.forEach((l) => l.remove()); document.adoptedStyleSheets = others(); };
      next.onerror = () => { next.remove(); if (link === next) send('inline'); };
      document.documentElement.append(next);
      extras(hrefs);
    },
    stop() { life.abort(); clearTimeout(settle); clearTimeout(queued); shallow.disconnect(); deep.disconnect(); },
  };
  // Structure settles early; after that only cheap shallow observers remain.
  const settle = setTimeout(() => deep.disconnect(), DEEP_SCAN_MS);

  // A world left over from a previous run of SteamThing must not keep acting on this page.
  if (!globalThis.__stfirst) { globalThis.__stfirst = true; document.dispatchEvent(new Event(RETIRE)); }
  document.addEventListener(RETIRE, () => { globalThis.__st.stop(); globalThis.__stpanel?.retire(); globalThis.__stidler?.retire(); globalThis.__stmenu?.retire(); globalThis.__stp?.keep([]); }, { signal: life.signal });

  if (!WEB && SELECTORS.length) deep.observe(document, { childList: true, subtree: true });
  if (document.documentElement) ready();
  for (const e of ['DOMContentLoaded', 'load']) addEventListener(e, ready, { once: true, signal: life.signal });
})
