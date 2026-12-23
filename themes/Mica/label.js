// Full name of a shortened game in the list, as a floating label over its row.
const life = new AbortController();
window.micaLabel?.abort();
window.micaLabel = life;
const LEFT = 2, GROW = 2;
const label = Object.assign(document.createElement('div'), { id: 'mica-label' });
label.setAttribute('aria-hidden', 'true');
let current = null;

// The list has no readable class names here, so a row is told by its shape: a name next to a small icon in the virtual list.
const nameIn = (target) => {
  const row = target.closest?.('.ReactVirtualized__Grid__innerScrollContainer > *');
  return row && [...row.querySelectorAll('span')].find((s) => !s.childElementCount && getComputedStyle(s).textOverflow === 'ellipsis');
};
const hide = () => { current = null; label.classList.remove('on'); };
// The label covers the mark of a friend who is playing, so it shows the same one.
const markOf = (name, x) => {
  const mark = name.parentElement.querySelector('svg');
  if (!mark) return [];
  const box = mark.getBoundingClientRect(), copy = mark.cloneNode(true);
  Object.assign(copy.style, { left: `${box.x - x}px`, width: `${box.width}px`, height: `${box.height}px`, color: getComputedStyle(mark).color });
  return [copy];
};
const show = (name) => {
  current = name;
  const icon = name.parentElement.querySelector('img'), at = (icon ?? name).getBoundingClientRect(), row = name.parentElement.getBoundingClientRect();
  const x = row.x + LEFT;
  label.replaceChildren(...markOf(name, x), ...(icon ? [Object.assign(new Image(), { src: icon.src, alt: '' })] : []), name.textContent);
  Object.assign(label.style, { left: `${x}px`, paddingLeft: `${at.x - x}px`, top: `${row.y - GROW}px`, height: `${row.height + GROW * 2}px` });
  label.classList.add('on');
};
function start() {
  if (life.signal.aborted) return;
  if (!document.body) return setTimeout(start, 100);
  document.body.append(label);
  const on = { passive: true, capture: true, signal: life.signal };
  document.addEventListener('pointerover', (e) => {
    const name = nameIn(e.target);
    if (!name || name.scrollWidth <= name.clientWidth) return hide();
    if (name !== current) show(name);
  }, on);
  for (const type of ['scroll', 'pointerdown']) document.addEventListener(type, hide, on);
  document.documentElement.addEventListener('pointerleave', hide, on);
  life.signal.addEventListener('abort', () => label.remove());
}
start();
