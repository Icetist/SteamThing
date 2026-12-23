const app = /^\/app\/(\d+)/.exec(location.pathname)?.[1];
const anchor = document.querySelector('#game_area_purchase, .game_area_purchase');
if (!app || !anchor) return;
const API = 'https://www.cheapshark.com/api/1.0/';
const DAY = 86400000, SHOPS_TTL = 30 * DAY;
const get = async (path) => {
  const r = await steamthing.fetch(API + path);
  if (!r.ok) throw new Error(`CheapShark answered with error ${r.status}`);
  return r.json();
};

const askShops = async () => ({ at: Date.now(), names: Object.fromEntries((await get('stores')).map((s) => [s.storeID, s.storeName])) });

// One day of caching keeps this polite and makes repeat visits instant. The names of the shops hardly ever change.
async function prices() {
  let { shops, ...cache } = (await steamthing.storage.get()) ?? {};
  if (cache[app]?.at > Date.now() - DAY) return cache[app];
  const [match] = await get(`games?steamAppID=${app}`);
  let found = { at: Date.now() };
  if (match) {
    const isKnown = shops?.at > Date.now() - SHOPS_TTL;
    const [game, now] = await Promise.all([get(`games?id=${match.gameID}`), isKnown ? shops : askShops()]);
    shops = now;
    const best = game.deals[0];
    found = { ...found, low: game.cheapestPriceEver, best: best && { price: best.price, id: best.dealID, store: shops.names[best.storeID] ?? 'another shop' } };
  }
  const fresh = Object.entries(cache).filter(([, v]) => v.at > Date.now() - DAY);
  await steamthing.storage.set({ ...Object.fromEntries(fresh), shops, [app]: found });
  return found;
}

const box = document.createElement('div');
box.id = 'steamthing-prices';
box.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;background:#2b2b2b;border-radius:8px;padding:12px 16px;margin-bottom:16px;font-size:14px;color:#f3f3f3';
const text = (s) => Object.assign(document.createElement('span'), { textContent: s });
const link = (s, href) => { const a = Object.assign(document.createElement('a'), { textContent: s, href }); a.style.color = '#8ab8e6'; return a; };
const links = document.createElement('span');
links.style.cssText = 'margin-left:auto;display:flex;gap:14px';
links.append(link('SteamDB', `https://steamdb.info/app/${app}/`), link('PCGamingWiki', `https://www.pcgamingwiki.com/api/appid.php?appid=${app}`));
box.append(links);
anchor.prepend(box);
prices().then(({ low, best }) => {
  if (low) box.insertBefore(text(`Lowest ever: $${low.price} (${new Date(low.date * 1000).toLocaleDateString([], { month: 'short', year: 'numeric' })})`), links);
  if (best) box.insertBefore(link(`Best now: $${best.price} at ${best.store}`, `https://www.cheapshark.com/redirect?dealID=${best.id}`), links);
  if (!low && !best) box.insertBefore(text('No price history for this game'), links);
}).catch((e) => { steamthing.log(e); box.insertBefore(text('Price history is not available right now'), links); });
return () => box.remove();
