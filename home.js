// What the user has made and decided, kept for every phone in the house: favourites, colours,
// drawings, words, timers, and where the lights are watched from. This file holds it and says when
// the timers are due; server.js does what it says with the lights.

import crypto from 'node:crypto';
import path from 'node:path';
import { createBook } from './store.js';
import { isZone, moment, placeOf, sunset, wall } from './sun.js';
import { EFFECTS } from './public/fx-library.js';
import { BLANK, LIVES } from './public/fx-ink.js';
import { GENES } from './public/fx-morph.js';
import { PATTERNS, byId, lookOf } from './public/new/catalogue.js';

const id = () => crypto.randomBytes(6).toString('hex');
const text = (v, most) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, most);
const number = (v, low, high, otherwise) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : otherwise);
const COLOUR = /^#[0-9a-f]{6}$/i;
const PALETTE = /^(#[0-9a-f]{6}(-#[0-9a-f]{6}){0,7}|[a-z]{2,20})$/i;
const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const MOST = { favourites: 200, colours: 60, drawings: 60, words: 12 };
const STARTERS = ['m-lighthouse', 'm-quarters', 'm-slice', 'm-fire', 'm-fairy', 'm-barber', 'm-scanner', 'm-vortex'];

// A look: everything needed to play a pattern the way it was. Made safe to keep and to play, or
// null if it is no such thing.
export function tidy(look) {
  if (!look || typeof look !== 'object') return null;
  const effect = [...EFFECTS, BLANK].find((e) => e.id === look.effect);
  if (!effect) return null;
  const genes = effect.morph && Array.isArray(look.genes) ? GENES.map((g) => number(look.genes[g.at], g.min, g.max, g.usual)) : null;
  if (effect.morph && !genes) return null;
  const mix = effect.morph && Array.isArray(look.mix) ? look.mix.slice(0, 4).filter((m) => PALETTE.test(m?.[0])).map((m) => [String(m[0]), number(m[1], 0, 1, 1)]) : null;
  const out = {
    pattern: byId.has(look.pattern) ? look.pattern : null,
    name: text(look.name, 60) || effect.name,
    effect: effect.id, genes, mix: mix?.length ? mix : effect.morph ? [['rainbow', 1]] : null,
    palette: PALETTE.test(look.palette) ? look.palette : 'own',
    speed: number(look.speed, 0.05, 20, 1), size: number(look.size, 0.1, 10, 1),
  };
  if (effect.group === 'words') out.text = text(look.text, 80) || 'HELLO';
  if (typeof look.fav === 'string') out.fav = look.fav.slice(0, 20);
  if (typeof look.drawing === 'string') out.drawing = look.drawing.slice(0, 20);
  if (LIVES.some((l) => l.id === look.life)) out.life = look.life;
  if (typeof look.ink === 'string' && look.ink.length < 20000) out.ink = look.ink;
  if (typeof look.brush === 'string' && COLOUR.test(look.brush)) out.brush = look.brush;
  return out;
}

export function createHome(folder) {
  const book = createBook(path.join(folder, 'home.json'), {
    fits: (saved) => Array.isArray(saved?.favourites),
    fresh: () => ({
      rev: 1,
      favourites: STARTERS.map((p) => ({ ...lookOf(byId.get(p)), id: id(), at: Date.now() })),
      colours: [], drawings: [], words: [],
      timers: { on: { set: false, at: 'dusk', shift: 0, play: 'last' }, off: { set: false, at: '23:00' }, done: {} },
      place: null, // { zone, lat, lon, exact }
      front: {}, // scan id -> how far it is turned, so that the front is where the lights are watched from
      above: {}, // scan id -> whether it is looked down on, where that is not as it seems (public/layout.js)
      round: { of: 'favourites', every: 5 },
      key: crypto.randomBytes(5).toString('hex'), // in the simple addresses, so that no web page can guess them
    }),
  });
  const home = book.load();
  const changed = () => {
    home.rev++;
    book.save();
  };
  try {
    book.save(); // (so that the simple addresses are the same after a restart)
  } catch {}

  // ---- when the timers are due ----

  const zone = () => home.place?.zone || (isZone(process.env.TZ) ? process.env.TZ : 'UTC');
  const where = () => (home.place?.lat !== undefined ? [home.place.lat, home.place.lon] : placeOf(zone()));
  const dusk = (day) => {
    const at = where();
    return (at && sunset(day, ...at)) ?? moment(day, 17, 0, zone());
  };
  const dueOn = (kind, day) => {
    const t = home.timers[kind];
    if (t.at === 'dusk') return dusk(day) + (t.shift || 0) * 6e4;
    const [, h, min] = CLOCK.exec(t.at);
    return moment(day, Number(h), Number(min), zone());
  };
  const dayOf = (at) => wall(at, zone());
  const named = ({ y, m, d }) => `${y}-${m}-${d}`;
  const LATE = 3 * 36e5; // a timer missed by less than this (the server was off) is still acted on
  // The next time a timer is due, or null if it is not set.
  const next = (kind, now) => {
    if (!home.timers[kind].set) return null;
    for (let k = 0; k < 3; k++) {
      const at = dueOn(kind, dayOf(now + k * 864e5));
      if (at > now) return at;
    }
    return null;
  };

  return {
    home,
    changed,
    tidy,

    // The timers due now, the earlier first: ['on'], ['off'], or both. Each is given out once a day.
    due(now = Date.now()) {
      const day = dayOf(now);
      const list = [];
      for (const kind of ['on', 'off']) {
        if (!home.timers[kind].set || home.timers.done[kind] === named(day)) continue;
        const at = dueOn(kind, day);
        if (at <= now && now - at < LATE) list.push({ kind, at });
      }
      return list.sort((a, b) => a.at - b.at).map((t) => t.kind);
    },
    did(kind, now = Date.now()) {
      home.timers.done[kind] = named(dayOf(now));
      changed();
    },
    moments: (now = Date.now()) => ({ on: next('on', now), off: next('off', now), dusk: dusk(dayOf(now)), zone: zone(), placed: !!home.place }),

    setTimers({ on, off }, now = Date.now()) {
      const clock = (v, otherwise) => (CLOCK.test(v) ? v : otherwise);
      const t = home.timers;
      if (on) t.on = {
        set: !!(on.set ?? t.on.set), at: on.at === 'dusk' ? 'dusk' : clock(on.at, t.on.at), shift: Math.round(number(on.shift, -180, 180, t.on.shift || 0)),
        play: on.play === undefined ? t.on.play : on.play === 'round' || home.favourites.some((f) => f.id === on.play) ? on.play : 'last',
      };
      if (off) t.off = { set: !!(off.set ?? t.off.set), at: clock(off.at, t.off.at) };
      // (Set after its time has gone by today, it begins tomorrow.)
      const day = dayOf(now);
      for (const [kind, given] of Object.entries({ on, off })) {
        if (!given) continue;
        if (dueOn(kind, day) <= now) t.done[kind] = named(day);
        else delete t.done[kind];
      }
      changed();
    },
    setPlace({ zone: z, lat, lon, exact }) {
      if (z !== undefined && !isZone(z)) throw new Error('no such time zone');
      const at = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : placeOf(z || zone());
      // (To a tenth of a degree, some ten kilometres: enough for dusk, and no more is kept.)
      home.place = { zone: z || zone(), ...(at ? { lat: Math.round(at[0] * 10) / 10, lon: Math.round(at[1] * 10) / 10 } : {}), exact: !!exact && !!at };
      changed();
    },

    // ---- favourites, colours, drawings, words ----

    // Adds one, or changes the one with that id. Returns its id.
    keep(list, thing) {
      const all = home[list];
      const was = all.findIndex((q) => q.id === thing.id);
      const kept = { ...(was >= 0 ? all[was] : { at: Date.now() }), ...thing, id: was >= 0 || /^[0-9a-f]{6,20}$/.test(thing.id || '') ? thing.id : id() };
      if (was >= 0) all[was] = kept;
      else if (all.length >= MOST[list]) throw new Error(`there is room for ${MOST[list]} of these, and they are all taken: remove one first`);
      else if (Number.isInteger(thing.place) && thing.place >= 0) all.splice(thing.place, 0, kept);
      else all.push(kept);
      delete kept.place;
      changed();
      return kept.id;
    },
    drop(list, which) {
      const place = home[list].findIndex((q) => q.id === which);
      if (place < 0) return null;
      const [gone] = home[list].splice(place, 1);
      if (list === 'favourites' && home.timers.on.play === which) home.timers.on.play = 'last';
      changed();
      return { ...gone, place };
    },
    order(list, ids) {
      const at = new Map(ids.map((q, k) => [q, k]));
      home[list] = home[list].map((q, k) => [at.get(q.id) ?? 1e6 + k, q]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
      changed();
    },
    palette(c) {
      const stops = (Array.isArray(c.stops) ? c.stops : []).filter((s) => COLOUR.test(s)).slice(0, 6);
      if (!stops.length) throw new Error('no colours were given');
      return { ...(c.id ? { id: String(c.id) } : {}), name: text(c.name, 40) || 'My colours', stops, ...(Number.isInteger(c.place) ? { place: c.place } : {}) };
    },
    said(words) {
      const w = text(words, 80);
      if (!w || w === home.words[0]) return;
      home.words = [w, ...home.words.filter((q) => q !== w)].slice(0, MOST.words);
      changed();
    },
    // What to play next of `of` ('favourites', 'all', or a group of patterns), never the same twice
    // running, and each once before any comes round again. Those that flash are left out, unless the
    // user made them favourites.
    pick(of, bag, last) {
      const list = of === 'favourites' ? home.favourites.filter((f) => tidy(f)) : PATTERNS.filter((p) => !p.flashes && (of === 'all' || p.group === of)).map((p) => lookOf(p));
      if (!list.length) return null;
      const name = (l) => l.id || l.pattern;
      let left = list.filter((l) => !bag.includes(name(l)));
      if (!left.length) {
        bag.length = 0;
        left = list.filter((l) => list.length < 2 || name(l) !== last);
      }
      const got = left[Math.floor(Math.random() * left.length)];
      bag.push(name(got));
      return { name: name(got), look: of === 'favourites' ? { ...got, fav: got.id } : got };
    },
  };
}
