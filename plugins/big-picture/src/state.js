// Runs in Steam's shared window, so it is there before Big Picture opens. Keeps what the interface remembers in one place
// and writes down when games were played, because Steam itself only knows totals.
const steam = await steamthing.steam();
const SAVE_AFTER_MS = 1200, KEEP_SESSIONS = 4000, SHORTEST_S = 60;
const saved = { settings: {}, order: [], sorts: {}, sessions: [], squares: {}, trophies: {}, movies: {}, facts: {}, status: {}, notes: {}, last: {}, speed: 2e6, ...(await steamthing.storage.get()) };

let timer = 0;
const write = () => { timer = 0; steamthing.storage.set(saved).catch((e) => steamthing.log('could not save', e)); };
const save = () => { clearTimeout(timer); timer = setTimeout(write, SAVE_AFTER_MS); };

const started = new Map(), now = () => Math.floor(Date.now() / 1000);
const watch = steam.SteamClient.GameSessions.RegisterForAppLifetimeNotifications(({ unAppID: id, bRunning }) => {
  if (!id) return;
  if (bRunning) { started.set(id, now()); return; }
  const from = started.get(id);
  started.delete(id);
  if (!from || now() - from < SHORTEST_S) return;
  saved.sessions = [...saved.sessions, [id, from, now()]].slice(-KEEP_SESSIONS);
  save();
});

window.steamthingBigPicture = { saved, save };
return () => {
  watch.unregister();
  if (timer) { clearTimeout(timer); write(); }
  delete window.steamthingBigPicture;
};
