// Making something of one's own: painting on the lights themselves, words, and music.

import { LIVES } from '../fx-ink.js';
import { MUSIC, WORDS, lookOf } from './catalogue.js';
import { link } from './link.js';
import { hush, listen, music } from './music.js';
import { clearTiles, markTiles, play, refreshTile, retext, tile } from './play.js';
import { draw, modelOf, place } from './tree.js';
import { $, grabbable, h, icon, sheet, toast } from './ui.js';

const root = $('#create');
let built = false;
let kind = 'paint';
const panes = {};
const segs = {};

export function openCreate() {
  if (!built) build();
  pick(kind);
}
function build() {
  built = true;
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'What to make' }, ...[['paint', 'Paint'], ['words', 'Words'], ['music', 'Music']].map(([id, name]) => (segs[id] = h('button', { onclick: () => pick(id) }, name))));
  panes.paint = paintPane();
  panes.words = wordsPane();
  panes.music = musicPane();
  root.append(seg, ...Object.values(panes));
}
function pick(id) {
  kind = id;
  for (const [k, pane] of Object.entries(panes)) {
    pane.hidden = k !== id;
    segs[k].setAttribute('aria-pressed', String(k === id));
  }
  markTiles(link.now?.on ? link.now.look : null);
}
export const leaveCreate = () => {};

// ---- painting ----

const INKS = [['#ff1408', 'Red'], ['#ff6000', 'Orange'], ['#ffa010', 'Gold'], ['#ffe000', 'Yellow'], ['#18c828', 'Green'], ['#00c8a0', 'Sea green'], ['#00a0ff', 'Sky'], ['#1030ff', 'Blue'], ['#7818ff', 'Violet'], ['#ff20a0', 'Pink'], ['#ffc890', 'Warm white'], ['#ffffff', 'White']];
const NIBS = [16, 30, 58];
const rgbOf = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));

const p = {
  ink: null, past: [], next: [], id: null, name: null, life: 'still', under: null,
  colour: INKS[0][0], rub: false, nib: 1, round: false,
  easel: null, model: null, turn: null, brushing: false, rgb: null, saving: null,
};
link.on('layout', (l) => {
  p.model = modelOf(l, 1100);
  if (p.ink?.length !== l.n * 4) Object.assign(p, { ink: new Uint8Array(l.n * 4), past: [], next: [], id: null, name: null });
});
const asText = (b) => btoa(String.fromCharCode(...b));
const blank = () => !p.ink?.some((v) => v);
const showing = () => link.now?.on && link.now.look?.drawn && (p.id ? link.now.look.drawing === p.id : link.now.look.name === 'New drawing');

function lookNow() {
  return { ...(p.under || { effect: 'blank', pattern: null, palette: 'own', speed: 1, size: 1 }), name: p.name || 'New drawing', ink: asText(p.ink), life: p.life, ...(p.id ? { drawing: p.id } : {}) };
}
// Put the drawing on the lights as it is: a new look the first time, and after that only what has changed.
async function send() {
  if (showing()) link.soon('tweak', { ink: asText(p.ink), life: p.life });
  else if (!p.starting) {
    p.starting = true;
    await play(lookNow());
    p.starting = false;
    link.soon('tweak', { ink: asText(p.ink), life: p.life });
  }
}
// It keeps itself, a moment after the last stroke.
function keep() {
  clearTimeout(p.saving);
  p.saving = setTimeout(async () => {
    if (blank()) return;
    const made = await link.do('drawing', { id: p.id || undefined, ink: asText(p.ink), life: p.life, under: p.under }).catch(() => null);
    if (made) p.id = made.id;
    p.name = link.home?.drawings.find((d) => d.id === p.id)?.name || p.name;
  }, 700);
}
const mark = () => {
  p.past.push(p.ink.slice());
  if (p.past.length > 60) p.past.shift();
  p.next = [];
};
function step(from, to) {
  if (!from.length) return;
  to.push(p.ink);
  p.ink = from.pop();
  tools();
  send();
  keep();
}

function dab(x, y) {
  const W = p.easel.clientWidth;
  const H = p.easel.clientHeight;
  const c = p.rub ? [0, 0, 0, 0] : [...rgbOf(p.colour), 255];
  const reach = NIBS[p.nib];
  let any = false;
  // "All round": the same dab made from every side, as if the tree were turned under the brush.
  for (let k = 0; k < (p.round ? 16 : 1); k++) {
    for (const q of place(p.model, W, H, p.turn.yaw + (k * Math.PI) / 8)) {
      const d = Math.hypot(q.x - x, q.y - y);
      if (d > reach || q.near < 0.4) continue;
      if (c.some((v, m) => p.ink[q.i * 4 + m] !== v)) ((any = true), p.ink.set(c, q.i * 4));
    }
  }
  // (A small nib that falls between lights takes the nearest, if it is close by.)
  if (!any && !p.round) {
    const near = place(p.model, W, H, p.turn.yaw).filter((q) => q.near > 0.4).map((q) => [Math.hypot(q.x - x, q.y - y), q.i]).sort((a, b) => a[0] - b[0])[0];
    if (near && near[0] < 26) p.ink.set(c, near[1] * 4);
  }
  tools();
  send();
}

let tools = () => {};
function paintPane() {
  p.easel = h('canvas', { id: 'easel', 'aria-label': 'Your lights. Touch them to colour them; two fingers turn them.' });
  p.turn = { yaw: 0.3 };
  const fingers = new Map();
  let lastX = null;
  p.easel.addEventListener('pointerdown', (e) => {
    if (!p.model) return;
    p.easel.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, e.clientX);
    if (fingers.size === 1) {
      mark();
      p.brushing = true;
      const box = p.easel.getBoundingClientRect();
      dab(e.clientX - box.left, e.clientY - box.top);
    } else if (p.brushing) {
      // A second finger: this is a turn, not a stroke.
      p.brushing = false;
      p.ink = p.past.pop();
      send();
      tools();
      lastX = null;
    }
  });
  p.easel.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, e.clientX);
    if (fingers.size > 1) {
      const x = [...fingers.values()].reduce((a, b) => a + b, 0) / fingers.size;
      if (lastX !== null) swing(p.turn.yaw + ((x - lastX) / p.easel.clientWidth) * 3.6);
      lastX = x;
    } else if (p.brushing) {
      const box = p.easel.getBoundingClientRect();
      dab(e.clientX - box.left, e.clientY - box.top);
    }
  });
  for (const type of ['pointerup', 'pointercancel']) p.easel.addEventListener(type, (e) => {
    fingers.delete(e.pointerId);
    if (p.brushing) keep();
    p.brushing = false;
    lastX = null;
  });
  p.easel.addEventListener('wheel', (e) => (e.preventDefault(), swing(p.turn.yaw + (e.deltaX || e.deltaY) * 0.004)), { passive: false });

  const wheel = h('input', { type: 'range', min: '-180', max: '180', step: '1', 'aria-label': 'Turn the lights', oninput: () => (p.turn.yaw = (wheel.value * Math.PI) / 180) });
  const turner = h('div', { class: 'turn' }, wheel);
  grabbable(wheel);
  const swing = (yaw) => {
    p.turn.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    wheel.value = (p.turn.yaw * 180) / Math.PI;
  };
  swing(0.3);

  const custom = h('input', { type: 'color', 'aria-label': 'Another colour', oninput: () => ((p.colour = custom.value), (p.rub = false), tools()) });
  custom.value = '#ff8040';
  const customDot = h('label', { class: 'dot', title: 'Another colour', style: { background: 'conic-gradient(#ff2020,#ffd000,#20d040,#00b0ff,#5030ff,#ff20c0,#ff2020)' } }, custom);
  const dots = INKS.map(([c, name]) => h('button', { class: 'dot', 'aria-label': name, title: name, 'data-ink': c, style: { background: c }, onclick: () => ((p.colour = c), (p.rub = false), tools()) }));
  const rub = h('button', { class: 'dot rub', 'aria-label': 'Rub out', title: 'Rub out', onclick: () => ((p.rub = !p.rub), tools()) });
  const nib = h('button', { class: 'round', onclick: () => ((p.nib = (p.nib + 1) % 3), tools()) });
  const round = h('button', { class: 'pill', title: 'Paint every side at once', onclick: () => ((p.round = !p.round), tools()) }, 'All round');
  const undo = h('button', { class: 'round', 'aria-label': 'Undo', onclick: () => step(p.past, p.next) }, icon('back'));
  const redo = h('button', { class: 'round', 'aria-label': 'Redo', onclick: () => step(p.next, p.past) }, icon('redo'));
  const lives = h('div', { class: 'chips', style: { 'padding-bottom': '8px' } }, ...LIVES.map((l) => h('button', { 'data-life': l.id, onclick: () => ((p.life = l.id), tools(), blank() || (send(), keep())) }, l.name)));
  const how = h('p', { class: 'quiet how' }, matchMedia('(pointer: fine)').matches ? 'Paint the lights with the mouse. The wheel turns the tree.' : 'Touch the lights to paint them. Two fingers turn the tree.');
  tools = () => {
    how.hidden = !blank();
    for (const d of dots) d.setAttribute('aria-pressed', String(!p.rub && d.dataset.ink === p.colour));
    customDot.setAttribute('aria-pressed', String(!p.rub && !dots.some((d) => d.dataset.ink === p.colour)));
    rub.setAttribute('aria-pressed', String(p.rub));
    nib.replaceChildren(h('i', { class: 'nib', style: { width: `${[8, 15, 25][p.nib]}px`, height: `${[8, 15, 25][p.nib]}px` } }));
    nib.setAttribute('aria-label', `Brush: ${['small', 'medium', 'large'][p.nib]}. Change it.`);
    round.setAttribute('aria-pressed', String(p.round));
    undo.disabled = !p.past.length;
    redo.disabled = !p.next.length;
    for (const b of lives.children) b.setAttribute('aria-pressed', String(b.dataset.life === p.life));
  };
  tools();
  return h('div', { class: 'pane' }, p.easel, how, turner, h('div', { class: 'strip dots' }, ...dots, customDot, rub),
    h('div', { class: 'tools' }, nib, round, h('span', { class: 'fill' }), undo, redo, h('button', { class: 'pill', onclick: () => openDrawings() }, 'More')), lives);
}

function load(d) {
  Object.assign(p, { ink: link.bytes(d.ink), id: d.id, name: d.name, life: d.life || 'still', under: d.under || null, past: [], next: [] });
  tools();
  play({ ...(d.under || { effect: 'blank', pattern: null, palette: 'own', speed: 1, size: 1 }), name: d.name, drawing: d.id, ink: d.ink, life: d.life });
}
function openDrawings() {
  const last = link.now?.look && link.now.look.effect !== 'blank' && !link.now.look.drawn ? link.now.look : link.home?.favourites[0];
  const under = p.under || last;
  let made;
  const all = (c) => {
    mark();
    for (let i = 0; i < p.ink.length; i += 4) p.ink.set(c, i);
    send();
    keep();
    made.close();
  };
  const grid = h('div', { class: 'grid' });
  const fill = () => {
    clearTiles(grid);
    for (const d of (link.home?.drawings || []).filter((q) => q.count === link.layout?.n)) {
      const t = tile({ effect: 'blank', name: d.name, drawing: d.id, ink: d.ink, life: d.life }, () => (load(d), made.close()));
      grid.append(h('div', {}, t, h('div', { class: 'row', style: { 'justify-content': 'center', 'margin-top': '4px' } },
        h('button', { class: 'round', 'aria-label': `Remove ${d.name}`, onclick: async () => {
          const { gone } = await link.do('drawing-remove', { id: d.id }).catch(() => ({}));
          if (!gone) return;
          if (p.id === d.id) p.id = null;
          setTimeout(fill, 300);
          toast(`“${gone.name}” removed.`, 'Undo', () => link.do('drawing', gone).then(() => setTimeout(fill, 300)));
        } }, icon('bin')))));
    }
    if (!grid.children.length) grid.append(h('p', { class: 'quiet', style: { 'grid-column': '1/-1' } }, 'Drawings keep themselves here as you paint.'));
  };
  const behind = h('div', { class: 'chips wrap' });
  const showBehind = () => behind.replaceChildren(
    h('button', { 'aria-pressed': String(!p.under), onclick: () => setUnder(null) }, 'Nothing'),
    ...(under ? [h('button', { 'aria-pressed': String(!!p.under), onclick: () => setUnder(under) }, under.name)] : []));
  const setUnder = (look) => {
    const { ink, life, drawing, ...rest } = look || {};
    p.under = look ? rest : null;
    showBehind();
    if (!blank()) (play(lookNow()), keep());
  };
  showBehind();
  const name = h('input', { class: 'box', maxlength: '60', 'aria-label': 'Name of this drawing', onchange: async () => {
    if (!name.value.trim()) return;
    p.name = name.value.trim();
    await link.do('drawing', { id: p.id, name: p.name }).catch(() => {});
    setTimeout(fill, 300);
  } });
  name.value = p.name || link.home?.drawings.find((d) => d.id === p.id)?.name || '';
  made = sheet({ title: 'Drawing', tall: true, onclose: () => clearTiles(grid), body: [
    ...(p.id ? [name, h('div', { style: { height: '12px' } })] : []),
    h('div', { class: 'row' }, h('button', { class: 'big', style: { flex: 1 }, onclick: () => (Object.assign(p, { ink: new Uint8Array(p.ink.length), id: null, name: null, past: [], next: [] }), tools(), made.close()) }, 'New'),
      h('button', { class: 'big', style: { flex: 1 }, onclick: () => all([...rgbOf(p.colour), 255]) }, 'Fill all'), h('button', { class: 'big', style: { flex: 1 }, onclick: () => all([0, 0, 0, 0]) }, 'Clear')),
    h('h3', {}, 'Behind the drawing'), behind, h('h3', {}, 'Kept drawings'), grid] });
  fill();
}

// ---- words ----

let text = localStorage.getItem('words') || 'HELLO';
let wordTiles = [];
let recent = null;
function wordsPane() {
  let later = 0;
  const field = h('input', { class: 'box', type: 'text', maxlength: '80', autocomplete: 'off', autocapitalize: 'characters', enterkeyhint: 'done', 'aria-label': 'Your words', placeholder: 'Your words', oninput: () => say(field.value), onkeydown: (e) => e.key === 'Enter' && field.blur() });
  field.value = text;
  const say = (v, now) => {
    text = v.trim() || 'HELLO';
    localStorage.setItem('words', text);
    clearTimeout(later);
    later = setTimeout(() => {
      for (const t of wordTiles) refreshTile(t, { ...t.tile.look, text });
      if (link.now?.on && link.now.look?.text) retext(text);
    }, now ? 0 : 350);
  };
  recent = h('div', { class: 'chips', style: { padding: '12px 0 0' } });
  recent.fill = () => recent.replaceChildren(...(link.home?.words || []).map((w) => h('button', { onclick: () => ((field.value = w), say(w, true)) }, w)));
  recent.fill();
  wordTiles = WORDS.map((w) => tile(lookOf(w, { text }), (look) => play(look)));
  wordTiles.forEach((t, k) => (t.title = WORDS[k].about));
  return h('div', { class: 'pane scroller' }, field, recent, h('h3', {}, 'How they move'), h('div', { class: 'grid' }, ...wordTiles),
    h('p', { class: 'quiet gap' }, 'Short words read best, and large letters one at a time best of all. They face where you watch from, which is set under Lights.'));
}

// ---- music ----

let meter = null;
let hearing = null;
let listenButton = null;
function musicPane() {
  meter = h('div', { id: 'meter', 'aria-hidden': 'true' }, ...Array.from({ length: 16 }, () => h('i')));
  hearing = h('p', { class: 'quiet', role: 'status' });
  listenButton = h('button', { class: 'big', onclick: async () => {
    if (music.on) hush();
    else await listen(null);
    tuneMusic();
  } });
  const grid = h('div', { class: 'grid' }, ...MUSIC.map((m) => tile(lookOf(m), async (look) => {
    await listen(look);
    tuneMusic();
  })));
  tuneMusic();
  return h('div', { class: 'pane scroller' }, listenButton, meter, hearing, h('h3', {}, 'Made for music'), grid,
    h('p', { class: 'quiet gap' }, 'Any other pattern can move to the beat too: choose it while the phone is listening.'));
}
function tuneMusic() {
  if (!listenButton) return;
  const on = music.on;
  listenButton.textContent = on ? 'Stop listening' : 'Listen';
  listenButton.classList.toggle('solid', on);
  meter.hidden = !on;
  hearing.classList.toggle('warn', !!music.trouble || (on && music.quiet));
  hearing.textContent = music.trouble || (on ? (music.quiet ? 'Nothing to hear yet. Hold the phone nearer, or turn the music up.' : 'Hearing it. Keep the phone awake and near the music.')
    : 'The phone listens, and the pattern that is playing moves to the beat. No sound leaves the phone.');
}

// ---- the clockwork ----

export function drawCreate(t, dt) {
  if (!built || root.hidden) return;
  if (!panes.paint.hidden && p.model) {
    p.rgb ||= new Float32Array(p.model.n * 3);
    if (p.rgb.length !== p.model.n * 3) p.rgb = new Float32Array(p.model.n * 3);
    for (let i = 0; i < p.model.n; i++) for (let c = 0; c < 3; c++) p.rgb[i * 3 + c] = p.ink[i * 4 + c];
    draw(p.easel, p.model, p.rgb, { yaw: p.turn.yaw });
  }
  if (!panes.music.hidden) {
    [...meter.children].forEach((bar, k) => (bar.style.height = `${4 + (music.on ? music.bands[k] : 0) * 96}%`));
    if (t - (tuneMusic.at || 0) > 700) ((tuneMusic.at = t), tuneMusic());
  }
}
export function tuneCreate(homeToo) {
  if (!built) return;
  if (homeToo) recent.fill();
  if (p.id && link.home && !link.home.drawings.some((d) => d.id === p.id) && homeToo) p.id = null;
  tuneMusic();
}
