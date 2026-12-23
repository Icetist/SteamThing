// Surprise me: covers spin past and one game stays.
const SPIN = [55, 55, 60, 65, 70, 80, 90, 105, 125, 150, 185, 230, 290];
const POOLS = [['installed', 'Installed', (o) => o.installed, 'No installed games'], ['unplayed', 'Not played yet', (o) => !played(o), "You've played them all"], ['all', 'All games', () => true, 'No games yet']];
const surprisePage = (start) => {
  const page = {}, hero = backdrop('.surprisehero'), face = h('.spinface'), tile = h('.spintile', null, h('.ring'), face), name = text('spinname'), facts = text('spinfacts'), acts = h('.pills'), hint = text('spinhint', 'Not sure what to play? Steam picks one.'), bar = h('.tabs');
  let at = Math.max(0, POOLS.findIndex(([id]) => id === setting('surprise'))), picked = null, turn = 0;
  const walk = walker();
  const drawTabs = (pop) => { const tabs = POOLS.map(([, n], i) => { const t = h('.tab.f', { textContent: n, press: () => i !== at && change(i - at) }); t.dataset.click = '1'; t.classList.toggle('chosen', i === at); return t; }); bar.replaceChildren(...tabs); if (pop) move(tabs[at], [{ opacity: 0.4, transform: 'scale(.86)' }, { opacity: 1, transform: 'none' }], 200); };
  const show = (o, last) => { const pic = art(covers(o), '', (img) => img.replaceWith(text('noart', nameOf(o)))); face.replaceChildren(pic); if (!last) rise(pic, 0, 10, 90); };
  const land = (o) => {
    picked = o;
    show(o, true);
    move(tile, [{ transform: 'scale(1.06)' }, { transform: 'none' }], 320);
    sound('Confirm');
    name.textContent = nameOf(o);
    facts.textContent = [played(o) ? `${hours(played(o))} played` : 'Not played yet', genres(o, 2).join(', '), o.review_percentage ? `${o.review_percentage}% positive` : ''].filter(Boolean).join('  ·  ');
    const list = [pill(playLabel(o), () => play(o)), pill('Show in library', () => showGame(o))];
    acts.replaceChildren(...list);
    walk.set([list]);
    [name, facts, acts].forEach((el, i) => rise(el, 60 + i * 60, 10, 300));
    hero.show(heroes(o), 600);
  };
  const spin = async (only) => {
    const mine = ++turn, pool = games().filter(POOLS[at][2]).filter((o) => o !== picked || games().length < 3);
    picked = null; name.textContent = facts.textContent = ''; acts.replaceChildren(); walk.set([[]]); hero.show([]);
    if (!pool.length) { face.replaceChildren(text('noart', POOLS[at][3])); hint.textContent = 'Try another pool with LB / RB.'; return; }
    hint.textContent = 'Not sure what to play? Steam picks one.';
    if (only) { land(only); return; }
    const shuffled = [...pool].sort(() => Math.random() - 0.5), run = SPIN.map((_, i) => shuffled[i % shuffled.length]);
    await Promise.race([Promise.all(run.map((o) => { const i = new Image(); i.src = covers(o)[0]; return i.decode().catch(() => {}); })), wait(1000)]);
    for (const [i, ms] of SPIN.entries()) { if (mine !== turn) return; show(run[i]); sound('navigation'); await wait(ms); }
    if (mine === turn) land(run.at(-1));
  };
  const change = (d) => { at = (at + d + POOLS.length) % POOLS.length; drawTabs(true); sound('navigation'); picked = null; spin(); };
  page.key = (b, repeat) => {
    if (b === 'B') back(); else if (b === 'LB' || b === 'RB') change(b === 'LB' ? -1 : 1);
    else if (b === 'Y' && !repeat) spin(); else if (b === 'X' && picked && !repeat) { showGame(picked); }
    else walk.key(b, repeat);
  };
  withMouse(page, walk);
  page.closed = () => { turn++; };
  page.el = h('.surprise', null, hero.el, h('.dimshade'), h('.tabbar.top36', null, badge('LB', '.key'), bar, badge('RB', '.key')), h('.spincolumn', null, text('spintitle', 'Surprise me'), hint, tile, name, facts, acts), prompts([prompt('B', 'Back')], [prompt('Y', 'Spin again'), prompt('X', 'Show on Spotlight'), prompt('A', 'Play')], '.overprompts'));
  drawTabs();
  spin(start);
  return page;
};
