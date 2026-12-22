// Looks: playing them, telling whether two are the same, and the small moving pictures of them.

import { createEngine, makeLights } from '../fx-core.js';
import { EFFECTS } from '../fx-library.js';
import { BLANK, createInk } from '../fx-ink.js';
import { glyphsFor } from '../fx-text.js';
import { byId } from './catalogue.js';
import { link } from './link.js';
import { draw, modelOf } from './tree.js';
import { h, still, toast } from './ui.js';

// ---- brightness as the eye sees it ----
// The slider goes evenly for the eye, and its bottom is a night light, never quite off.
const LEAST = 0.012;
export const brightOf = (v) => LEAST + (1 - LEAST) * (Math.max(0, Math.min(100, v)) / 100) ** 2.2;
export const sliderOf = (b) => 100 * (Math.max(0, (b - LEAST) / (1 - LEAST)) ** (1 / 2.2));

// The engine's settings for a look.
export const settingsOf = (look) => ({ brush: '#ffffff', ...look, palette: look.palette || 'own', speed: look.speed ?? 1, size: look.size ?? 1 });

const close = (a, b) => Math.abs((a ?? 1) - (b ?? 1)) < 0.004;
const genesSame = (a, b) => (!a && !b) || (a?.length === b?.length && a.every((v, k) => Math.abs(v - b[k]) < 0.004));
export const sameLook = (a, b) => !!a && !!b && a.effect === b.effect && (a.palette || 'own') === (b.palette || 'own') && close(a.speed, b.speed) && close(a.size, b.size)
  && (a.text || '') === (b.text || '') && (a.drawing || '') === (b.drawing || '') && (a.life || 'still') === (b.life || 'still') && genesSame(a.genes, b.genes)
  && (a.palette && a.palette !== 'own' ? true : JSON.stringify(a.mix) === JSON.stringify(b.mix));

// The favourite that is playing as it was kept, and the one that is playing but has been changed since.
export const favourite = (look) => link.home?.favourites.find((f) => (look?.fav === f.id || look?.pattern === f.pattern) && sameLook(f, look)) || null;
export const cameFrom = (look) => link.home?.favourites.find((f) => f.id === look?.fav) || null;

export const aboutOf = (look) => byId.get(look?.pattern)?.about || (look?.effect === 'blank' ? 'Your drawing.' : EFFECTS.find((e) => e.id === look?.effect && !e.morph)?.about) || '';

const wordy = (look) => (look?.text ? { glyphs: glyphsFor(look.text) } : {});
export const play = (look, more) => link.do('play', { look, ...wordy(look), ...more }).catch(() => {});
export const retext = (text) => link.soon('tweak', { text, glyphs: glyphsFor(text) });

export async function keepFavourite(look, name) {
  const from = cameFrom(look);
  const { fav, ...rest } = look;
  const taken = (n) => link.home.favourites.some((f) => f.name === n);
  let called = name || look.name;
  for (let k = 2; !name && taken(called); k++) called = `${look.name} ${k}`;
  const made = await link.do('favourite', { look: { ...rest, name: called, now: true }, name: called, ...wordy(look) }).catch(() => null);
  if (!made) return;
  if (from) {
    toast(`Kept beside “${from.name}”, as “${called}”.`, `Update “${from.name}” instead`, async () => {
      await link.do('favourite-remove', { id: made.id });
      updateFavourite(from, look);
    }, 9);
  } else toast(`“${called}” is a favourite now.`);
}
export const updateFavourite = async (from, look) => {
  const { fav, ...rest } = look;
  const was = { ...from };
  await link.do('favourite', { id: from.id, look: { ...rest, name: from.name, now: true }, name: from.name, ...wordy(look) }).catch(() => {});
  toast(`“${from.name}” is now as you have it.`, 'Undo', () => link.do('favourite', { id: was.id, look: was, name: was.name }));
};
export async function dropFavourite(f) {
  const { gone } = await link.do('favourite-remove', { id: f.id }).catch(() => ({}));
  if (gone) toast(`“${gone.name}” is no longer a favourite.`, 'Undo', () => link.do('favourite', { id: gone.id, look: gone, name: gone.name, place: gone.place }));
}

// ---- small moving pictures ----
//
// Each runs the pattern itself on the user's own lights, for as long as it can be seen. A few are
// drawn afresh in each go, the one that has waited longest first, so that a phone keeps up however many
// there are on the page.

const AGO = 45; // frames gone through unseen when one starts, so that trails and falling things are there
const EVERY = 66; // ms between two pictures of one tile
const MUSICAL = new Set(EFFECTS.filter((e) => e.music).map((e) => e.id));
const tiles = new Set();
let model = null; // the lights, drawn small
let L = null;
link.on('layout', (l) => {
  model = modelOf(l, 260);
  L = makeLights({ ...l });
  for (const t of tiles) t.engine = null;
});
export const smallModel = () => model;

const seen = new IntersectionObserver((list) => {
  for (const e of list) {
    e.target.tile.live = e.isIntersecting;
    if (!e.isIntersecting) e.target.tile.away = performance.now();
  }
}, { rootMargin: '60px' });

// look: what to show. onplay(look): when tapped. More can be put on it by the caller.
export function tile(look, onplay, { label = look.name, flashes = false, playing } = {}) {
  const canvas = h('canvas');
  const b = h('button', { class: 'tile', 'aria-pressed': 'false', onclick: () => onplay(t.look) }, canvas, h('span', {}, label), flashes ? h('span', { class: 'flash', title: 'Flashes quickly' }, 'Flashes') : null);
  const t = { look, canvas, b, live: false, at: -1e9, engine: null, drawn: 0, playing };
  canvas.tile = b.tile = t;
  tiles.add(t);
  seen.observe(canvas);
  return b;
}
export function clearTiles(root) {
  for (const t of [...tiles]) {
    if (!root.contains(t.b)) continue;
    seen.unobserve(t.canvas);
    tiles.delete(t);
  }
  root.replaceChildren();
}
export function markTiles(look) {
  const on = link.now?.on;
  for (const t of tiles) t.b.setAttribute('aria-pressed', String(!!on && !!look && (t.playing ? t.playing(look) : sameTile(t.look, look))));
}
const sameTile = (a, b) => (a.fav ? a.fav === b.fav : a.drawing ? a.drawing === b.drawing : a.pattern ? a.pattern === b.pattern && !b.fav : a.effect === b.effect);

const inkFor = (look) => {
  const ink = look.ink ?? link.home?.drawings.find((d) => d.id === look.drawing)?.ink;
  if (!ink || !L) return null;
  const made = createInk();
  made.set(link.bytes(ink), L);
  return made;
};
export function painter(look) {
  const engine = createEngine([...EFFECTS, BLANK]);
  engine.setLights(link.layout);
  engine.setEffect(look.effect, { cut: true });
  return { engine, ink: inkFor(look), rgb: new Uint8Array(link.layout.n * 3) };
}
export function paintLook(p, look, now, heard) {
  const rgb = p.engine.render(now, settingsOf(look), heard);
  const over = p.ink?.at(now / 1000, look.life);
  if (!over) return rgb;
  for (let i = 0; i < rgb.length; i++) {
    const o = ((i / 3) | 0) * 4;
    p.rgb[i] = Math.min(255, rgb[i] * (1 - over[o + 3] / 255) + over[o + (i % 3)]);
  }
  return p.rgb;
}
export function drawTiles(now, music) {
  if (!model) return;
  const due = [...tiles].filter((t) => t.live && now - t.at > EVERY && !(still.matches && t.drawn > 2 && t.engine)).sort((a, b) => a.at - b.at);
  const until = performance.now() + 9;
  for (const t of due) {
    const heard = MUSICAL.has(t.look.effect) ? music?.(now) : undefined;
    if (!t.engine) {
      t.engine = painter(t.look);
      for (let k = AGO; k > 0; k--) paintLook(t.engine, t.look, now - k * EVERY, heard);
    }
    draw(t.canvas, model, paintLook(t.engine, t.look, now, heard), { yaw: 0.3 });
    t.at = now;
    t.drawn++;
    if (performance.now() > until) break; // (the rest have their turn next)
  }
  for (const t of tiles) if (!t.live && t.engine && now - t.away > 8000) t.engine = null;
}
// Something about a tile has changed.
export function refreshTile(b, look) {
  b.tile.look = look;
  b.tile.engine = null;
  b.tile.drawn = 0;
}
