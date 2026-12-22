// Small building blocks for the screens.

export const $ = (s, root = document) => root.querySelector(s);
export const still = matchMedia('(prefers-reduced-motion: reduce)');

// An element: h('button', { class: 'pill', onclick, 'aria-label': '...' }, 'text', otherElement)
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') for (const [p, q] of Object.entries(v)) e.style.setProperty(p, q);
    else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k === 'className' ? 'class' : k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  if (tag === 'button' && !props.type) e.type = 'button';
  return e;
}

// ---- icons: plain strokes, one weight ----
// The outline of a cog with n teeth.
function cog(n, far, near) {
  const at = (r, a) => `${(12 + r * Math.cos(a)).toFixed(2)} ${(12 + r * Math.sin(a)).toFixed(2)}`;
  const step = (Math.PI * 2) / n;
  return `M${Array.from({ length: n }, (_, k) => [[near, -0.32], [far, -0.19], [far, 0.19], [near, 0.32]].map(([r, w]) => at(r, (k + w) * step - Math.PI / 2)).join('L')).join('L')}Z`;
}
const PATHS = {
gear: `<circle cx="12" cy="12" r="3"/><path d="${cog(8, 9.2, 6.9)}"/>`,
  heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z"/>',
  back: '<path d="M9 7 4.5 11.5 9 16"/><path d="M5 11.5h9a5 5 0 0 1 0 10h-2"/>',
  redo: '<path d="m15 7 4.5 4.5L15 16"/><path d="M19 11.5h-9a5 5 0 0 0 0 10h2"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15.2 15.2 4.8 4.8"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  left: '<path d="M14.5 5 7.5 12l7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  bin: '<path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7"/>',
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
  more: '<circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  photo: '<rect x="3.5" y="6" width="17" height="13" rx="2.5"/><circle cx="12" cy="12.5" r="3.4"/><path d="M8.5 6 10 3.8h4L15.5 6"/>',
  grip: '<path d="M5 9h14M5 15h14"/>',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', `icon ${name}`);
  s.innerHTML = PATHS[name];
  return s;
}

// ---- a wide slider: the whole bar is the handle ----
// (An iPhone lets a slider be moved only by its small handle. So the finger is followed here, over
// the whole of `box`, and the browser's own slider is left for the keyboard and for screen readers.)
// A drag moves it by as much as the finger moves, wherever on the bar it began; a tap goes there.
export function grabbable(input, box = input.parentElement) {
  input.style.pointerEvents = 'none';
  box.style.touchAction = 'pan-y';
  let from = null;
  const put = (v, type = 'input') => {
    input.value = v;
    input.dispatchEvent(new Event(type, { bubbles: true }));
  };
  const span = () => input.max - input.min;
  const there = (x) => {
    const r = input.getBoundingClientRect();
    return Number(input.min) + Math.max(0, Math.min(1, (x - r.left) / r.width)) * span();
  };
  box.addEventListener('pointerdown', (e) => {
    const r = input.getBoundingClientRect();
    if (input.disabled || from || e.button > 0 || e.clientY < r.top - 6 || e.clientY > r.bottom + 6) return;
    from = { id: e.pointerId, x: e.clientX, v: Number(input.value), moved: false };
    if (e.pointerType === 'mouse') ((from.moved = true), put((from.v = there(e.clientX))));
    box.setPointerCapture(e.pointerId);
  });
  box.addEventListener('pointermove', (e) => {
    if (from?.id !== e.pointerId || (!from.moved && Math.abs(e.clientX - from.x) < 5)) return;
    from.moved = true;
    put(from.v + ((e.clientX - from.x) / input.clientWidth) * span());
  });
  const end = (e) => {
    if (from?.id !== e.pointerId) return;
    if (!from.moved && e.type === 'pointerup') put(there(e.clientX));
    from = null;
    put(input.value, 'change');
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end); // (the page is being scrolled instead)
}

// b.set(v) moves it without telling anyone, and is ignored while a finger is on it and just after.
export function bar({ label, min = 0, max = 100, step = 1, value = min, low, high, onmove, ondone, say }) {
  const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label });
  const name = h('span', {}, label);
  const reads = h('output', {}, '');
  const box = h('label', { class: 'slide' }, h('span', { class: 'slide-top' }, name, reads), input, low || high ? h('span', { class: 'ends' }, h('small', {}, low || ''), h('small', {}, high || '')) : null);
  grabbable(input, box);
  let heldUntil = 0;
  const fill = () => {
    input.style.setProperty('--v', `${((input.value - min) / (max - min)) * 100}%`);
    const said = say?.(Number(input.value));
    reads.textContent = said ?? '';
    if (said) input.setAttribute('aria-valuetext', said);
  };
  input.addEventListener('input', () => {
    heldUntil = Date.now() + 900;
    fill();
    onmove?.(Number(input.value));
  });
  input.addEventListener('change', () => ondone?.(Number(input.value)));
  box.input = input;
  box.set = (v, force) => {
    if (!force && Date.now() < heldUntil) return;
    input.value = v;
    fill();
  };
  box.relabel = (text) => {
    name.textContent = text;
    input.setAttribute('aria-label', text);
  };
  box.set(value, true);
  return box;
}

// ---- a word at the foot of the page, with a way back ----
let toastTimer = null;
export function toast(text, action, run, seconds = 6) {
  const box = $('#toast');
  clearTimeout(toastTimer);
  const close = () => {
    box.hidden = true;
  };
  box.replaceChildren(h('span', {}, text), ...(action ? [h('button', { class: 'pill', onclick: () => (close(), run()) }, action)] : []));
  box.hidden = false;
  toastTimer = setTimeout(close, seconds * 1000);
}

// ---- a sheet over the lower part of the page ----
// Only one at a time. onclose is told however it is closed.
let sheetNow = null;
export function sheet({ title, body, tall = false, actions = [], onclose }) {
  sheetNow?.close();
  const before = document.activeElement;
  const box = h('section', { class: `sheet${tall ? ' tall' : ''}`, role: 'dialog', 'aria-label': title, tabIndex: -1 },
    h('header', {}, h('h2', {}, title), ...actions, h('button', { class: 'pill solid', onclick: () => made.close() }, 'Done')),
    h('div', { class: 'scroller' }, ...[body].flat()));
  const shade = h('div', { class: 'shade', onclick: () => made.close() });
  const made = {
    box,
    close() {
      if (sheetNow !== made) return;
      sheetNow = null;
      box.remove();
      shade.remove();
      document.body.classList.remove('sheeted');
      onclose?.();
      before?.focus?.({ preventScroll: true });
    },
  };
  sheetNow = made;
  $('#toast').hidden = true; // (what it offered was about what came before)
  $('#app').append(shade, box);
  document.body.classList.add('sheeted');
  box.focus({ preventScroll: true });
  return made;
}
export const closeSheet = () => sheetNow?.close();
export const sheetOpen = () => !!sheetNow;
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeSheet();
});

// ---- small things ----
export const clockTime = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const minutesTo = (t) => {
  const m = Math.max(0, (t - Date.now()) / 6e4);
  return m < 1 ? 'in under a minute' : m < 60 ? `in ${Math.round(m)} min` : `in ${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
};
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const listOf = (s) => (s?.length ? s : []);
