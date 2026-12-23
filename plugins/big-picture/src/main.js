// Puts the interface over Steam's own page while Steam is on one of its library pages, and takes it away everywhere else.
const OURS = /^\/($|library($|\/home|\/tab|\/collections?|\/app\/)|apprunning)/;
let away = null, seenPath = '';
const steamModal = () => (bpm()?.ModalManager?.modals?.length ?? 0) > 0;
/// Shows one of Steam's own pages. The interface is back as soon as Steam returns home.
const steamPage = (path) => { away = path; go(path); follow(); };
// Steam plays the start-up movie itself, over its own page and under this one. Nothing of ours shows until it is over.
const FILM = 'video[src*="movies/"]', FILM_POLL_MS = 100, FILM_WATCH_MS = 10000;
let film = null, filmOver = false;
const endFilm = () => { if (filmOver) return; filmOver = true; follow(); };
const filmPlays = () => {
  if (filmOver) return false;
  const now = document.querySelector(FILM);
  if (now && now !== film) {
    film = now;
    for (const type of ['ended', 'error']) on(film, type, endFilm);
    // A button skips the movie: Steam then fades the box it is in.
    on(film.parentElement, 'transitionrun', endFilm);
  }
  if (film && !now) filmOver = true;
  return !!now && !filmOver;
};
/// Lets go of everything that moves while a game has the screen or the window is hidden, and picks it up again after.
/// A button that still arrives without the focus counts as being used, for a while.
const IN_USE_MS = 10000;
const settle = () => {
  const now = document.hidden || (!document.hasFocus() && Date.now() - usedAt > IN_USE_MS && !!running());
  if (now === resting) return;
  resting = now;
  host.classList.toggle('rest', now);
  if (host.hidden || launching || idle.showing()) return;
  if (now) top()?.sleep?.(); else { lastTouch = Date.now(); top()?.wake?.(); }
};
const follow = () => {
  settle();
  const path = bpm()?.LocationPathName ?? '/library/home';
  if (away && path !== away && path !== seenPath && OURS.test(path)) away = null;
  seenPath = path;
  const show = !filmPlays() && !away && OURS.test(path), modal = steamModal();
  host.classList.toggle('under', modal);
  if (show === !host.hidden) return;
  host.hidden = !show;
  if (show) { if (film) { film = null; fadeIn(layers, 600); } lastTouch = Date.now(); if (!resting) top()?.wake?.(); } else top()?.sleep?.();
};

// --- looks that settings change
const wall = h('.wall');
const dress = () => {
  const w = setting('wallpaper');
  wall.style.backgroundImage = w === 'none' ? '' : `url("${steamthing.url(`wallpaper/${w}.jpg`)}")`;
  stage.dataset.shade = setting('shade'); stage.dataset.sizing = setting('sizing');
  stage.classList.toggle('nohints', !setting('hints'));
  stage.classList.toggle('halo', setting('textShadow'));
};
const loadCaptures = () => captures().then((list) => { capturesNow = list; if (home.isOn('captures')) home.refill(); }).catch(quietly('captures'));

dress();
stage.append(wall, layers, notes);
const first = setting('start') === 'spotlight' ? home : collectionPage(setting('startTab'));
screens.push(first);
first.el.classList.add('screen');
layers.append(first.el);
if (first === home) home.begin(setting('startTab')); else home.stale = true;
host.hidden = true;
document.body.append(host);
atEnd(() => host.remove());

const LOOKS = ['wallpaper', 'shade', 'sizing', 'hints', 'textShadow', ''], ROWS_CHANGE = /^(card|manyTabs|startTab|firstTab|screenshots|square|avatar|topTrophies|battery|clock24|buttons|$)/;
changed.addEventListener('setting', ({ detail: name }) => { if (LOOKS.includes(name)) dress(); if (name === 'trailerSound') trailerSound = setting('trailerSound'); if (name === 'buttons') relabel(); if (ROWS_CHANGE.test(name)) for (const s of new Set([home, screens[0]])) s.refill(); });
changed.addEventListener('library', () => { for (const s of screens) s.update?.(); });
changed.addEventListener('captures', loadCaptures);

const libraryWatch = SteamClient.Apps.RegisterForAppOverviewChanges(() => relist());
atEnd(() => libraryWatch.unregister());
const song = SteamClient.Music?.RegisterForMusicPlaybackChanges?.((s) => home.song(s?.bPlaying === false || s?.ePlaybackStatus === 0 ? '' : [s?.strTitle ?? s?.strTrackTitle, s?.strArtist].filter(Boolean).join('  ·  ')));
atEnd(() => song?.unregister?.());

on(window, 'blur', settle);
on(window, 'focus', () => { lastTouch = Date.now(); settle(); });
on(document, 'visibilitychange', settle);

const history = bpm()?.History?.listen?.(() => setTimeout(follow));
const modals = bpm()?.ModalManager?.ModalCountChangedCallbacks?.Register?.(() => setTimeout(follow));
const looking = setInterval(follow, 1000);
// The movie may appear a moment after this starts, or go away without a word.
const begun = performance.now(), filmWatch = setInterval(() => {
  if (!film && performance.now() - begun > FILM_WATCH_MS) filmOver = true;
  follow();
  if (filmOver) clearInterval(filmWatch);
}, FILM_POLL_MS);
atEnd(() => { history?.(); modals?.Unregister?.(); clearInterval(looking); clearInterval(filmWatch); });

await Promise.race([askAccount().catch(quietly('account')), wait(1500)]);
if (setting('who') && account.others.length > 1) open(whoPage(true), 0);
follow();
loadCaptures();
setTimeout(() => { if (!running()) checkTrophies().catch(quietly('trophies')); }, 20000);

return () => {
  life.abort();
  screens.forEach((s) => { s.sleep?.(); if (s !== home) s.closed?.(); });
  for (const fn of closing.reverse()) try { fn(); } catch (e) { steamthing.log('closing', e.message); }
};
