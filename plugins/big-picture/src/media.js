// Pictures, trailers and sounds.

// --- pictures: tries each address until one loads, and remembers the ones that do not
const broken = new Set();
const art = (urls, cls = '', none) => {
  const list = urls.filter((u) => !broken.has(u)), img = h(`img.art${cls}`, { decoding: 'async', draggable: false, alt: '' });
  let i = 0;
  const next = () => { if (i < list.length) img.src = list[i++]; else { img.removeAttribute('src'); none?.(img); } };
  img.onerror = () => { broken.add(list[i - 1]); next(); };
  img.onload = () => img.classList.add('in');
  next();
  return img;
};
/// A picture that is square art when there is some, else the cover.
const squareArt = (o, cls = '') => {
  const box = h(`.square${cls}`), show = () => box.replaceChildren(art(squares(o), '', () => box.append(text('noart', nameOf(o)))));
  show();
  if (!knownSquare(o)) wantSquare(o, box, (found) => { if (found.length && box.isConnected) show(); });
  return box;
};
const logoArt = (o, cls = '') => {
  const box = h(`.logo${cls}`);
  box.append(art(logos(o), '', () => box.replaceChildren(text('logoname', nameOf(o)))));
  return box;
};
/// Crossfading picture behind a page. Shows nothing new until it is decoded, so it never flashes.
const STALE_MS = 900;
const backdrop = (cls = '') => {
  const el = h(`.backdrop${cls}`);
  let turn = 0;
  return {
    el,
    async show(urls, ms = 450) {
      const mine = ++turn;
      // On a slow connection the last game's picture must not stay behind the next game's words.
      if (urls.length) wait(STALE_MS).then(() => { if (mine === turn && !el.dataset.fresh) for (const o of el.children) fadeOut(o, ms); });
      delete el.dataset.fresh;
      for (const url of [...urls, null]) {
        if (broken.has(url)) continue;
        const img = url && h('img', { fetchPriority: 'high', src: url, alt: '', draggable: false });
        if (img) try { await img.decode(); } catch { broken.add(url); continue; }
        if (mine !== turn) return;
        el.dataset.fresh = '1';
        const old = [...el.children];
        if (img && old.at(-1)?.src === img.src) return;
        if (img) { el.append(img); fadeIn(img, ms); }
        for (const o of old) (img ? wait(ms) : fadeOut(o, ms)).then(() => o.remove());
        return;
      }
    },
  };
};

// --- trailers. They come as numbered pieces of a few seconds, in several sizes; this feeds a <video> just ahead of the
// picture, each piece in the largest size the connection has room for.
const AHEAD_S = 12, BEHIND_S = 20, HEADROOM = 1.4;
const seconds = (iso) => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?/.exec(iso ?? ''); return m ? (m[1] ?? 0) * 3600 + (m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0; };
const settled = (target, events, signal) => new Promise((resolve, reject) => {
  const off = new AbortController(), end = (f, v) => () => { off.abort(); f(v); };
  for (const e of [].concat(events)) target.addEventListener(e, end(resolve), { signal: off.signal });
  signal.addEventListener('abort', end(reject, new Error('stopped')), { signal: off.signal });
  if (signal.aborted) end(reject, new Error('stopped'))();
});
function readTracks(doc, base, height) {
  return ['video', 'audio'].flatMap((type) => {
    const set = doc.querySelector(`AdaptationSet[contentType=${type}]`);
    if (!set) return [];
    const sizes = [...set.querySelectorAll('Representation')].map((rep) => {
      const t = rep.querySelector('SegmentTemplate'), of = (e, name) => e.getAttribute(name);
      const file = (name, n) => new URL(of(t, name).replaceAll('$RepresentationID$', of(rep, 'id')).replace(/\$Number(?:%0(\d+)d)?\$/, (_, w) => String(n).padStart(w ?? 0, '0')), base).href;
      return { mime: `${of(rep, 'mimeType')}; codecs="${of(rep, 'codecs')}"`, height: Number(of(rep, 'height')), bits: Number(of(rep, 'bandwidth')), step: of(t, 'duration') / of(t, 'timescale'), first: Number(of(t, 'startNumber') ?? 1), init: file('initialization'), piece: (n) => file('media', n) };
    }).sort((x, y) => y.bits - x.bits);
    const fitting = sizes.filter((x) => x.height <= height);
    return [fitting.length ? fitting : sizes.slice(-1)];
  });
}
async function feed(video, source, sizes, total, signal) {
  const [{ mime, step, first }] = sizes, buffer = source.addSourceBuffer(mime), last = Math.ceil(total / step) - 1, absent = new Set();
  const append = async (data) => { const done = (buffer.appendBuffer(data), settled(buffer, 'updateend', signal)); await done; };
  const load = async (url) => {
    const start = performance.now(), r = await fetch(url, { signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`trailer piece: ${r.status}`);
    return { data: await r.arrayBuffer(), ms: performance.now() - start };
  };
  let size = null;
  const add = async (n) => {
    const best = sizes.find((x) => x.bits * HEADROOM <= db().speed) ?? sizes.at(-1);
    if (best !== size) { const head = await load(best.init); if (!head) throw new Error('trailer header is missing'); await append(head.data); size = best; }
    const got = await load(size.piece(first + n));
    if (!got && n === last) { absent.add(n); return; } // sound can be one piece shorter than the picture
    if (!got) throw new Error(`trailer piece ${n} is missing`);
    if (sizes.length > 1) { const measured = (got.data.byteLength * 8000) / got.ms; db().speed = Math.min(measured, (db().speed + measured) / 2); }
    await append(got.data);
  };
  const ranges = () => Array.from({ length: buffer.buffered.length }, (_, i) => [buffer.buffered.start(i), buffer.buffered.end(i)]);
  const has = (t) => ranges().some(([from, to]) => from <= t + 0.2 && to > t + 0.2);
  while (!signal.aborted) {
    const now = video.currentTime, until = Math.min(last, Math.floor((now + AHEAD_S) / step));
    let next = Math.floor(now / step);
    while (next <= until && (absent.has(next) || has(Math.min((next + 0.5) * step, total - 0.5)))) next++;
    if (next <= until) { await add(next); continue; }
    if (source.readyState === 'open' && until === last && [...source.sourceBuffers].every((b) => !b.updating && b.buffered.length && b.buffered.end(b.buffered.length - 1) > total - step)) source.endOfStream();
    if (source.readyState === 'open' && ranges()[0]?.[0] < now - BEHIND_S * 2) { const done = (buffer.remove(0, now - BEHIND_S), settled(buffer, 'updateend', signal)); await done; }
    await settled(video, ['timeupdate', 'seeking'], signal);
  }
}
async function stream(video, url, height, signal) {
  if (!url.includes('.mpd')) { video.src = url; return; }
  const doc = new DOMParser().parseFromString(await (await fetch(url, { signal })).text(), 'text/xml');
  const total = seconds(doc.documentElement.getAttribute('mediaPresentationDuration')), source = new MediaSource(), link = URL.createObjectURL(source);
  video.src = link;
  await settled(source, 'sourceopen', signal);
  URL.revokeObjectURL(link);
  source.duration = total;
  await Promise.all(readTracks(doc, url, height).map((t) => feed(video, source, t, total, signal)));
}
/// Plays a trailer in `box` and returns a function that stops it. `size` is the picture's height on screen.
let trailerSound = setting('trailerSound');
const startTrailer = (box, movie, size, shown, ended) => {
  const now = new AbortController(), video = h('video', { muted: !trailerSound, autoplay: true, disablePictureInPicture: true });
  video.volume = 0.6;
  box.append(video);
  video.addEventListener('playing', () => { video.classList.add('in'); shown?.(); }, { once: true });
  video.addEventListener('ended', () => ended?.());
  stream(video, movie.src, Math.max(240, size * view.scale * devicePixelRatio), now.signal).catch((e) => { if (!now.signal.aborted) { quietly('trailer')(e); ended?.(); } });
  return { video, stop: () => { now.abort(); video.pause(); video.removeAttribute('src'); video.load(); video.remove(); } };
};
const trailerOf = async (o) => (isSteamGame(o) ? (await storePage(o.appid))?.movies[0] : null) ?? null;

// --- sounds, kept decoded so they answer at once
let speaker;
const clips = new Map();
const clip = (name) => {
  if (!clips.has(name)) clips.set(name, fetch(steamthing.url(`sounds/${name}.wav`)).then((r) => r.arrayBuffer()).then((b) => speaker.decodeAudioData(b)).catch((e) => { quietly(`sound ${name}`)(e); return null; }));
  return clips.get(name);
};
// A key never sounds the same twice in a row, like a real keyboard.
const KEY_SOUNDS = ['Key1', 'Key2', 'Key3', 'Key4', 'Key5'];
let lastKey = '';
const anyKey = () => { const rest = KEY_SOUNDS.filter((k) => k !== lastKey); lastKey = rest[Math.floor(Math.random() * rest.length)]; return lastKey; };
/// An open sound output costs work even in silence, so it rests when nothing has sounded for a while.
const SILENCE_MS = 30000, hush = debounce(() => speaker?.suspend().catch(quietly('sound')), SILENCE_MS);
const LOUDNESS = { navigation: 0.7, Key: 0.8, Confirm: 0.7, Back: 0.7, Open: 0.7, Success: 0.85, Start: 0.8, Alert: 0.8 };
const sound = async (name) => {
  if (!setting('sounds') || resting) return;
  speaker ??= new AudioContext({ latencyHint: 'interactive' });
  if (speaker.state === 'suspended') speaker.resume().catch(quietly('sound'));
  hush();
  const isKey = name.startsWith('Key'), buffer = await clip(name === 'Key' ? anyKey() : name);
  if (!buffer) return;
  const source = speaker.createBufferSource(), gain = speaker.createGain();
  gain.gain.value = (LOUDNESS[name] ?? 0.8) * (setting('volume') / 100) * (isKey ? 0.85 + Math.random() * 0.15 : 1);
  if (isKey) source.playbackRate.value = 0.98 + Math.random() * 0.04;
  source.buffer = buffer;
  source.connect(gain).connect(speaker.destination);
  source.start();
};
/// Loads the keys before the first letter, so that one is not late.
const warmKeys = () => { if (setting('sounds') && speaker) [...KEY_SOUNDS, 'KeySpace'].forEach(clip); };
atEnd(() => { hush.stop(); speaker?.close(); });

// --- fonts live on the document; the shadow root uses them from there
const icons = new FontFace('Material Icons Steam', `url(${steamthing.url('fonts/MaterialIcons-Regular.ttf')})`);
document.fonts.add(icons);
icons.load().catch(quietly('icons'));
atEnd(() => document.fonts.delete(icons));
