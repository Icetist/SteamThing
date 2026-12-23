// When nothing is pressed for a while, your games drift by with the time. Any button brings the page back.
const SLIDE_MS = 14000;
const idle = (() => {
  let layer = null, timer = 0, next = 0;
  const show = () => {
    const back = backdrop('.idleart'), words = h('.idlewords'), time = text('idletime'), day = text('idledate'), pool = games().filter((o) => played(o) || o.installed).sort(() => Math.random() - 0.5), list = pool.length ? pool : [...games()];
    layer = h('.idle', null, back.el, h('.idleshade'), words, h('.idleclock', null, time, day));
    let i = 0;
    const slide = () => {
      time.textContent = clock(); day.textContent = new Date().toLocaleDateString(EN, { weekday: 'long', month: 'long', day: 'numeric' });
      const o = list[i++ % list.length];
      if (!o) return;
      back.show(heroes(o), 1800);
      const c = trophyCounts(o), one = h('.idleone', null, logoArt(o), h('.stats', null, stat('PLAYTIME', hours(played(o))), stat('LAST PLAYED', ago(lastPlayed(o))), c && stat('ACHIEVEMENTS', `${c.got} / ${c.total}`)));
      for (const old of words.children) fadeOut(old, 600);
      words.append(one);
      move(one, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 1000, { delay: 500 });
    };
    top()?.sleep?.();
    stage.append(layer);
    fadeIn(layer, 1600);
    slide();
    next = setInterval(() => { if (!resting) slide(); }, SLIDE_MS);
  };
  const stop = () => { if (!layer) return; clearInterval(next); fadeOut(layer, 400); layer = null; lastTouch = Date.now(); if (!resting) top()?.wake?.(); };
  timer = setInterval(() => {
    const minutes = setting('idleMinutes');
    if (minutes && !layer && ours() && !running() && !launching && document.hasFocus() && Date.now() - lastTouch > minutes * 60000) show();
    else if (layer && (!ours() || running())) stop();
  }, 5000);
  atEnd(() => { clearInterval(timer); clearInterval(next); });
  return { showing: () => !!layer, stop, show };
})();
