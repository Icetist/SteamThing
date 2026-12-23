// Every screenshot you took, five in a row, newest first.
const PER_LINE = 5, LINE = 250;
const capturesPage = () => {
  const page = {}, hero = backdrop('.blurhero'), grid = h('.capgrid'), caption = text('capcaption'), status = h('.capempty');
  const tabs = [['all', 'All'], ['shots', 'Screenshots'], ['clips', 'Clips']], bar = h('.tabs');
  let at = 0, list = [], tiles = [], later = 0;
  // Only the lines near the chosen one are on the page; there can be thousands of pictures.
  const make = (c, i) => { const t = h('.capture.f', { press: () => { sound('Confirm'); open(viewer(list, i, (k) => pick(k, true))); }, style: { left: (i % PER_LINE) * 352, top: Math.floor(i / PER_LINE) * LINE } }, h('.pic', null, art([c.url])), h('.ring'), h('.capwords', null, mdl(0xe722), h('b', { textContent: c.name }), h('span', { textContent: date(c.at) }))); t.index = i; return t; };
  const live = new Map();
  let sel = 0, top = 0;
  const pick = (i, quiet) => {
    if (!list.length) return;
    live.get(sel)?.classList.remove('on');
    sel = clamp(i, 0, list.length - 1);
    const line = Math.floor(sel / PER_LINE), lines = Math.ceil(list.length / PER_LINE);
    top = clamp(clamp(top, line - 2, line), 0, Math.max(0, lines - 3));
    const from = Math.max(0, (top - 1) * PER_LINE), to = Math.min(list.length, (top + 5) * PER_LINE);
    for (const [k, el] of live) if (k < from || k >= to) { el.remove(); live.delete(k); }
    for (let k = from; k < to; k++) if (!live.has(k)) { const el = make(list[k], k); live.set(k, el); grid.append(el); }
    grid.style.transform = `translateY(${-top * LINE}px)`;
    live.get(sel).classList.add('on');
    if (!quiet) sound('navigation');
    clearTimeout(later);
    later = setTimeout(() => hero.show([list[sel].url], 400), 220);
  };
  const fill = () => {
    for (const el of live.values()) el.remove();
    live.clear();
    list = tabs[at][0] === 'clips' ? [] : capturesNow;
    caption.textContent = `${count(capturesNow.length, 'screenshot')}, newest first`;
    status.replaceChildren(...(list.length ? [] : tabs[at][0] === 'clips'
      ? [text('emptytitle', 'Clips open in Steam'), text('emptybody', "Steam plays its own recordings. Press A for Steam's recordings page.")]
      : [text('emptytitle', 'No captures yet'), text('emptybody', 'Press F12 in a game to take a screenshot. It shows up here.')]));
    if (list.length) { sel = Math.min(sel, list.length - 1); pick(sel, true); [...live.values()].slice(0, 15).forEach((t, i) => fadeIn(t, 240, i * 20)); } else hero.show([]);
  };
  const turn = (d) => { at = (at + d + tabs.length) % tabs.length; sel = 0; top = 0; drawTabs(true); sound('navigation'); fill(); };
  const drawTabs = (pop) => { tiles = tabs.map(([, n], i) => { const t = h('.tab.f', { textContent: n, press: () => i !== at && turn(i - at) }); t.dataset.click = '1'; t.classList.toggle('chosen', i === at); return t; }); bar.replaceChildren(...tiles); if (pop) move(tiles[at], [{ opacity: 0.4, transform: 'scale(.86)' }, { opacity: 1, transform: 'none' }], 200); };
  page.key = (b, repeat) => {
    if (b === 'B') back(); else if (b === 'LB' || b === 'RB') turn(b === 'LB' ? -1 : 1);
    else if (b === 'Left' && sel > 0) pick(sel - 1); else if (b === 'Right' && sel < list.length - 1) pick(sel + 1);
    else if (b === 'Up' && sel >= PER_LINE) pick(sel - PER_LINE); else if (b === 'Down' && Math.floor(sel / PER_LINE) < Math.floor((list.length - 1) / PER_LINE)) pick(sel + PER_LINE);
    else if (b === 'A' && !repeat) { if (list.length) live.get(sel).press(); else if (tabs[at][0] === 'clips') leaveTo('/media/grid')(); }
  };
  page.hover = (el) => { if (el.index !== undefined && el.index !== sel) pick(el.index, true); };
  page.click = (el) => { if (el.index === undefined) el.press(); else { pick(el.index, true); el.press(); } };
  page.wake = () => fill();
  page.closed = () => clearTimeout(later);
  page.el = h('.captures', null, hero.el, h('.dimshade'), text('pagetitle', 'Captures'), caption, h('.tabbar.top36', null, badge('LB', '.key'), bar, badge('RB', '.key')), h('.capwindow', null, grid), status, prompts([prompt('B', 'Back')], [prompt('A', 'Open')], '.overprompts'));
  drawTabs();
  sound('Open');
  return page;
};
