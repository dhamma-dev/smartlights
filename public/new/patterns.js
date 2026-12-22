// The wall of patterns: every one of them, moving, on the user's own lights. A tap plays it, and the
// wall stays where it is for the next.

import { GROUPS, PATTERNS, lookOf, search } from './catalogue.js';
import { link } from './link.js';
import { clearTiles, markTiles, play, tile } from './play.js';
import { $, h, icon, still } from './ui.js';

const root = $('#patterns');
let wall = null;
let mine = null; // the favourites' part of it
let field = null;
let chips = null;
let kept = ''; // the favourites it shows

const patternTile = (p) => tile(lookOf(p), (look) => play(look), { flashes: p.flashes });
const mineTiles = () => (link.home?.favourites || []).map((f) => tile({ ...f, fav: f.id }, (look) => play(look)));

export function openPatterns() {
  if (wall) return;
  field = h('input', { type: 'search', placeholder: `Search ${PATTERNS.length} patterns`, 'aria-label': 'Search the patterns', autocomplete: 'off', enterkeyhint: 'search', oninput: look });
  const clear = h('button', { class: 'round', 'aria-label': 'Clear the search', hidden: true, onclick: () => ((field.value = ''), look(), field.focus()) }, icon('close'));
  field.clear = clear;
  chips = h('div', { class: 'chips' });
  wall = h('div', { class: 'scroller', id: 'wall' });
  root.append(h('div', { class: 'finder' }, icon('search'), field, clear), chips, wall);
  fill();
}

function fill() {
  clearTiles(wall);
  chips.replaceChildren();
  mine = h('div', { class: 'grid' }, ...mineTiles());
  kept = JSON.stringify(link.home?.favourites?.map((f) => [f.id, f.name]));
  const parts = [{ id: 'mine', name: 'Favourites', grid: mine }, ...GROUPS.map((g) => ({ ...g, grid: h('div', { class: 'grid' }, ...PATTERNS.filter((p) => p.group === g.id).map(patternTile)) }))];
  for (const p of parts) {
    const head = h('h3', {}, p.name);
    wall.append(head, p.grid);
    chips.append(h('button', { onclick: () => wall.scrollTo({ top: head.offsetTop - wall.offsetTop - 8, behavior: still.matches ? 'auto' : 'smooth' }) }, p.name));
  }
  markTiles(link.now?.on ? link.now.look : null);
}

function look() {
  const text = field.value.trim();
  field.clear.hidden = !field.value;
  chips.hidden = !!text;
  if (!text) return fill();
  clearTiles(wall);
  const own = (link.home?.favourites || []).map((f) => ({ ...f, fav: f.id, kept: true }));
  const hits = search(text, own).slice(0, 60);
  wall.scrollTop = 0;
  if (hits.length) wall.append(h('div', { class: 'grid' }, ...hits.map((p) => (p.kept ? tile(p, (l) => play(l), { label: `♥︎ ${p.name}` }) : patternTile(p)))));
  else wall.append(h('p', { class: 'none' }, `Nothing called “${text}”. Try fire, snow, calm or spin.`));
  markTiles(link.now?.on ? link.now.look : null);
}

export function tunePatterns(homeToo) {
  if (!homeToo || !wall || field.value.trim()) return;
  const fresh = JSON.stringify(link.home?.favourites?.map((f) => [f.id, f.name]));
  if (fresh === kept) return;
  kept = fresh;
  clearTiles(mine);
  mine.append(...mineTiles());
  markTiles(link.now?.on ? link.now.look : null);
}
