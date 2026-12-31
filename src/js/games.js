(() => {
  // Runs in Steam's own window: the games this account owns, most recently played first. Hidden games stay hidden, and
  // ArchiSteamFarm cannot idle what a family member lent.
  const w = [self, self.opener].find((x) => { try { return x?.appStore?.allApps; } catch { return false; } });
  if (!w) return null;
  const GAME = 1, { appStore: store, collectionStore: lists } = w;
  const covers = (a) => ['GetCustomVerticalCapsuleURLs', 'GetCachedVerticalCapsuleURL', 'GetVerticalCapsuleURLForApp'].flatMap((f) => { try { return store[f]?.(a) ?? []; } catch { return []; } }).filter(Boolean);
  return store.allApps.filter((a) => a.app_type === GAME && !a.BIsBorrowed?.() && !a.BIsModOrShortcut?.() && !lists?.BIsHidden?.(a.appid))
    .sort((a, b) => (b.rt_last_time_played ?? 0) - (a.rt_last_time_played ?? 0) || a.display_name.localeCompare(b.display_name))
    .map((a) => ({ app: a.appid, name: a.display_name, minutes: a.minutes_playtime_forever ?? 0, covers: covers(a) }));
})()
