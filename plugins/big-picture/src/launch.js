// The screen between pressing Play and the game showing itself, and what is said when a game closes.
const GIVE_UP_MS = 90000, SETTLE_MS = 1200;
let launching = null;
const launch = (o) => {
  if (launching) return;
  if (SteamUIStore.RunningApps.length) { const other = running(); if (other && other.appid !== o.appid) { ask(0xe768, `Start ${nameOf(o)}?`, `${nameOf(other)} is still running. Both will run at the same time.`, 'Start', () => begin(o)); return; } }
  begin(o);
};
const begin = (o) => {
  const style = setting('launchStyle'), page = {}, hero = backdrop(`.launchart${setting('launchMotion') ? '.moving' : ''}`), logo = h('.launchlogo', null, style === 'title' ? text('launchname', nameOf(o)) : style === 'art' ? null : logoArt(o)), line = text('launchline');
  sound('Start');
  page.el = h(`.launch.shade-${setting('launchShade')}`, null, style === 'art-logo' || style === 'art' ? hero.el : null, h('.launchshade'), logo, line, prompts([prompt('B', 'Back')], [], '.overprompts.late'));
  if (style.startsWith('art')) hero.show(heroes(o), 500);
  const stop = () => { clearTimeout(slow); clearTimeout(never); hooks.forEach((x) => x?.unregister?.()); off.abort(); if (launching === page) launching = null; };
  const done = () => { stop(); if (!screens.includes(page)) return; const black = h('.blackout'); page.el.append(black); fadeIn(black, 300); setTimeout(() => close(page, 300), 700); };
  const failed = (words) => { stop(); if (screens.includes(page)) close(page); if (words) notice(words, 6000); };
  const off = new AbortController();
  // The game has the screen as soon as this window loses it while the game runs.
  let started = false;
  const seen = () => { if (started && !document.hasFocus()) setTimeout(done, SETTLE_MS); };
  window.addEventListener('blur', seen, { signal: off.signal });
  const hooks = [SteamClient.GameSessions.RegisterForAppLifetimeNotifications(({ unAppID, bRunning }) => { if (unAppID !== o.appid) return; if (bRunning) { started = true; seen(); } else failed(`${nameOf(o)} closed.`); })];
  const slow = setTimeout(() => { line.textContent = progressOf(o) ? `Steam is updating the game: ${progressOf(o)}%` : 'Still starting…'; }, 12000), never = setTimeout(() => failed(started ? '' : `${nameOf(o)} did not start.`), GIVE_UP_MS);
  page.key = (b) => { if (b === 'B') { sound('Back'); failed(); } };
  page.click = (el) => el.press();
  launching = page;
  open(page, 260);
  move(logo, [{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], 500, { delay: 160 });
  startGame(o);
};
/// Refreshes the page after a game closed and says how long it ran.
const lifetime = SteamClient.GameSessions.RegisterForAppLifetimeNotifications(({ unAppID, bRunning }) => {
  const o = game(unAppID);
  host.classList.toggle('rest', bRunning && !document.hasFocus());
  if (!o) return;
  if (!bRunning) setTimeout(() => {
    const s = sessions().findLast((x) => x.id === unAppID);
    if (s && Date.now() / 1000 - s.to < 20) notice(`You played ${nameOf(o)} for ${hours(s.to - s.from)}.`, 6000);
    answers.delete('captures');
    loadCaptures();
    askTrophies(o).catch(quietly('trophies'));
  }, 1500);
  relist();
});
atEnd(() => lifetime.unregister());
