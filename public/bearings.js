// Where the camera is, picture by picture, once some lights are placed.
//
// The scan draws the placed lights, and marks for the ones still to be found, over the camera's
// picture, and for that it must know where the camera is in every picture. Three placed lights in
// view fix it (`standing` in place.js), if the scan knows which lights they are. A dot is known
// for its light once its blinking has been read, and that takes a second or two of following it:
// fine while the camera moves gently, but someone hunting for the last few lights sweeps the
// phone about, hardly a dot is followed that long, and the marks would be gone just when they
// are wanted.
//
// So here the camera is followed by the placed lights themselves. Once its spot is known, where
// each placed light should be in the picture is known too, and a dot found there is taken for
// that light at once, code or no code, for as long as it is followed. The next picture's spot
// comes from the dots so taken, and so on, each picture handing on to the next.
//
// Swung fast, the camera loses every dot from one picture to the next, and there is nothing
// taken to go by. But which way it points is known throughout (the phone's motion sensors), and
// where it is changes slowly however fast it swings. So it is looked for near where it last
// was (`seek`): a dot that is some placed light puts the camera somewhere on one line, the
// line of sight from that light back through the dot, and where the lines of many dots pass
// through one place, there it is.
//
// A dot's colour is a check on all of it. Every light blinks red and blue in an order of its
// own, and what each is showing in a picture is known: a dot that shows the other colour is not
// that light, and a few steps of the pattern rule out nearly every light but its own (the
// follower's `could`). So a dot is taken only for a light it could be, is dropped when its colours
// say otherwise, and a wrong spot, which would have dots stand for lights they are not, does not
// last.
//
// And knowing where the camera is says what a dot is likely to be before its blinking has been
// read: a dot lying where a light not yet placed should be, on the wire between its placed
// neighbours, is likely that light. The follower is told so (`hints`), and reads such a dot from
// a few steps of the pattern: the lights still to be found are the ones seen only for a moment.
//
// Nothing here touches the page, so it runs the same in a worker or in Node.

import { standing } from './place.js';

const DEG = Math.PI / 180;
const SOFT = 1; // degrees: how closely the lines of sight must agree on the camera's spot (see `standing`)
const FEW = 3; // dots that must agree on it, if they are known by their codes
const SOME = 5; // and if any of them is only taken for its light
// A dot is taken for a placed light if it lies this near where the light should be: so many
// pixels, or what this much of the map's unit comes to at the light's distance (the map itself
// is out by a centimetre here and there, which close up is many pixels), and no other placed
// light may be within ALONE times as far.
const NEAR = 6;
const NEAR_MAP = 0.01;
const ALONE = 2;
const HOLD = 400; // milliseconds the last spot will do for, with nothing to go by
// Looking for the camera. (Lengths are in the map's unit, which is about how far the camera is
// from the lights.)
const SEEK = 1000; // milliseconds after the last spot for which it is looked for
const ROUND = 0.03; // how far from the last spot it may be, at once
const FASTER = 0.35; // and how much further for each second since
const CELL = 0.0125; // the size of the places tried
const TIGHT = 0.7; // degrees: how closely a dot must then lie on its light
const TOPS = 10; // how many of the likeliest places are looked at closely
const CLEAR = 1.5; // the best must have this many times the dots of the best elsewhere,
const LEAST = 6; // at least this many,
const ODDS = 0.01; // and more than chance would give so often, over all the places looked at (see `byChance`)
// Looked for further off than WIDE times ROUND (the camera was lost for more than a moment), a
// place must have MORE dots than that.
const WIDE = 2;
const MORE = 1;
const PAIRS = 1500; // at most this many pairings of a dot with a light are tried
// What a dot is likely to be, for the follower to read it the sooner (see `hints` below). A light
// not yet placed is somewhere near where the map has it on the wire between its neighbours:
// within RING times the gap to its neighbour, say. That holds only where the map knows the wire
// either side of it: once MOSTLY this share of the lights are placed, and for a light with a
// placed one before it and after it on the string no more than RUN apart (early in a walk, and
// along a stretch of string not yet seen, the wire's own place is a guess). And whatever a dot
// is said to be, it might instead be any light that lies within BESIDE gaps of it in the picture.
const RING = 0.75;
const MOSTLY = 0.6;
const RUN = 3;
const BESIDE = 1.5;

// The fewest dots that chance gives less often than `odds`, where it gives `usual` of them on
// average (each dot falling on a light, or not, by itself).
function byChance(usual, odds) {
  let term = Math.exp(-usual);
  let under = 0; // how often there are fewer than k
  for (let k = 0; k < 200; k++) {
    if (1 - under < odds) return k;
    under += term;
    term *= usual / (k + 1);
  }
  return 200;
}

// (opts: any of the numbers above, for the tools that try other settings on recorded walks.)
export function createBearings({ width, height, focal, ...opts }) {
  const set = { SOFT, FEW, SOME, NEAR, NEAR_MAP, ALONE, HOLD, SEEK, ROUND, FASTER, CELL, TIGHT, TOPS, CLEAR, LEAST, ODDS, WIDE, MORE, PAIRS, RING, MOSTLY, RUN, BESIDE, ...opts };
  const cx = width / 2;
  const cy = height / 2;
  const taken = new Map(); // dot -> the placed light it is taken for, its code not read (yet)
  const rung = new Map(); // dot -> the light it was last said to be likely (see `hints`)
  let last = null; // { at, time }: the last spot found
  const gate = 1.5 * set.SOFT * DEG;
  const tight = set.TIGHT * DEG;
  // The angle between a line of sight and the line from the same spot to a place.
  const off = (at, from, dir) => {
    const v = [at[0] - from[0], at[1] - from[1], at[2] - from[2]];
    const along = v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2];
    return along > 0 ? Math.atan2(Math.hypot(v[0] - along * dir[0], v[1] - along * dir[1], v[2] - along * dir[2]), along) : Infinity;
  };
  // Where the placed lights are in the picture, from a spot: [light, x, y, how far off].
  const drawn = (R, from, lights, placed, margin) => {
    const list = [];
    for (const i of placed) {
      const at = lights[i]?.at;
      if (!at) continue;
      const v = [at[0] - from[0], at[1] - from[1], at[2] - from[2]];
      const z = R[2] * v[0] + R[5] * v[1] + R[8] * v[2];
      if (!(z > 0.05)) continue;
      const x = (focal * (R[0] * v[0] + R[3] * v[1] + R[6] * v[2])) / z + cx;
      const y = (focal * (R[1] * v[0] + R[4] * v[1] + R[7] * v[2])) / z + cy;
      const far = margin(z);
      if (x > -far && x < width + far && y > -far && y < height + far) list.push([i, x, y, z]);
    }
    return list;
  };

  // A picture: when, the camera's turning (nine numbers, or null), the dots followed in it
  // ([{ id, x, y, light }], as the follower gives them), the map's lights and which are placed,
  // and `could(dot, light)`: false if the dot cannot be that light, going by the colours it has
  // shown (the follower's `could`; leave it out and any dot may be any light).
  // Returns { at, agree, coded, fresh, sought, hints } (how many dots agree on the spot, and how
  // many of them are known by their codes; fresh is false where it is the last spot, carried
  // over, and then there are no hints; sought is true where the camera had to be looked for; for
  // hints see `hints` below) or null.
  function picture(time, R, live, lights, placed, could = () => true) {
    if (!R || !placed.size) return null;
    const dirs = live.map((d) => {
      const v = [(d.x - cx) / focal, (d.y - cy) / focal, 1];
      const n = Math.hypot(...v);
      return [0, 3, 6].map((r) => (R[r] * v[0] + R[r + 1] * v[1] + R[r + 2] * v[2]) / n);
    });
    // (A dot read only on a hint from here is no more sure than the hint: it is held to where
    // its light is like any dot taken for one.)
    const read = (d) => d.light !== null && !d.hinted;
    // Which placed light each dot is: by its code, or as taken.
    const who = live.map((d) => {
      if (read(d)) {
        taken.delete(d.id);
        return placed.has(d.light) ? d.light : -1;
      }
      const light = taken.get(d.id);
      if (light === undefined) return -1;
      if (placed.has(light) && could(d.id, light)) return light;
      taken.delete(d.id);
      return -1;
    });
    // The spot that most of some dots agree on, each dot with the light it is said to be, to
    // within `within` (an angle).
    const settle = (pairs, least, within = gate, soft = set.SOFT) => {
      if (pairs.length < set.FEW) return null;
      const spot = standing(pairs.map(([, light]) => lights[light].at), pairs.map(([n]) => dirs[n]), { soft, need: set.FEW });
      if (!spot) return null;
      const agreed = pairs.filter(([n, light]) => off(lights[light].at, spot.at, dirs[n]) < within);
      const dots = new Set(agreed.map(([n]) => n));
      const coded = new Set(agreed.filter(([n]) => read(live[n])).map(([n]) => n)).size;
      return dots.size >= (coded >= set.FEW ? set.FEW : least) ? { at: spot.at, agree: dots.size, coded, agreed } : null;
    };
    // The dots known by their codes say first: three of them fix the spot, and the dots only
    // taken for a light are then held to it. (Left to a count, seven dots wrongly taken would
    // outvote three that are known.)
    const said = who.flatMap((light, n) => (light >= 0 ? [[n, light]] : []));
    const sure = settle(said.filter(([n]) => read(live[n])), set.FEW);
    let found = sure ? settle(said.filter(([n, light]) => off(lights[light].at, sure.at, dirs[n]) < gate), set.FEW) ?? sure : settle(said, set.SOME);
    let sought = false;
    const since = last ? time - last.time : Infinity;
    if (!(found?.coded >= set.FEW) && !(found?.agree >= 2 * set.SOME) && since < set.SEEK) {
      const better = seek(last.at, set.ROUND + (set.FASTER * since) / 1000, R, live, dirs, who, lights, placed, settle, could, read);
      if (better && !(found?.agree >= better.agree)) ((found = better), (sought = true));
    }
    if (!found) return since < set.HOLD ? { at: last.at, agree: 0, coded: 0, fresh: false, sought: false } : null;
    last = { at: found.at, time };
    // A dot taken for a light that does not lie where the light is, is not that light.
    live.forEach((d, n) => {
      if (who[n] >= 0 && !read(d) && !(off(lights[who[n]].at, found.at, dirs[n]) < gate)) (taken.delete(d.id), (who[n] = -1));
    });
    // The dots not yet known that lie where a placed light should be are taken for it.
    const from = drawn(R, found.at, lights, placed, () => 0);
    const held = new Set(who.filter((light) => light >= 0));
    live.forEach((d, n) => {
      if (who[n] >= 0 || read(d)) return;
      let best = null;
      let nearest = Infinity;
      let next = Infinity;
      for (const one of from) {
        const far = Math.hypot(one[1] - d.x, one[2] - d.y);
        if (far < nearest) ((next = nearest), (nearest = far), (best = one));
        else if (far < next) next = far;
      }
      if (!best || !(nearest < Math.max(set.NEAR, (focal * set.NEAR_MAP) / best[3])) || next < set.ALONE * nearest || held.has(best[0]) || !could(d.id, best[0])) return;
      taken.set(d.id, best[0]);
      held.add(best[0]);
    });
    if (taken.size > 4000) for (const id of [...taken.keys()].slice(0, 2000)) taken.delete(id);
    if (rung.size > 4000) for (const id of [...rung.keys()].slice(0, 2000)) rung.delete(id);
    return { at: found.at, agree: found.agree, coded: found.coded, fresh: true, sought, hints: hints(R, found.at, live, lights, placed, read) };
  }

  // What each dot not yet read is likely to be, from where it lies: [[dot, light, others]], for
  // the follower, which reads a dot on such a hint from far fewer steps of the pattern than it
  // takes to tell one light from all the rest (its `hint`). `light` is the light not yet placed
  // whose place on the wire the dot is nearest, if it is near one at all, or null (and any
  // earlier hint for the dot is withdrawn). `others` are the lights it might be instead, lying
  // near it in the picture: those the follower must see ruled out by the dot's colours.
  //
  // A dot on a placed light gets no hint. Its light is placed already, the camera is followed by
  // it as it is, and read early it would only be one more sighting picked for agreeing with the
  // map (by day, as often a glint beside the bulb as the bulb: tried on the recorded walks, such
  // sightings made the daytime maps a little worse and none better). The one exception is a dot
  // whose hint was given before its light was placed: it keeps it, or the light would lose the
  // very sightings that placed it.
  function hints(R, from, live, lights, placed, read) {
    // The lights not placed whose place on the wire is known well enough to look for them there.
    const ringed = new Set();
    if (placed.size >= set.MOSTLY * lights.length) {
      let before = -Infinity;
      for (let i = 0; i < lights.length; i++) {
        if (placed.has(i)) {
          if (i - before <= set.RUN) for (let k = before + 1; k < i; k++) ringed.add(k);
          before = i;
        }
      }
    }
    const all = []; // every light with a place: [light, x, y, how wide a gap to its neighbour looks, whether to look for it]
    for (let i = 0; i < lights.length; i++) {
      const at = lights[i]?.at;
      if (!at) continue;
      const v = [at[0] - from[0], at[1] - from[1], at[2] - from[2]];
      const z = R[2] * v[0] + R[5] * v[1] + R[8] * v[2];
      if (!(z > 0.05)) continue;
      const beside = lights[i + 1]?.at ?? lights[i - 1]?.at;
      const gap = (beside && Math.hypot(beside[0] - at[0], beside[1] - at[1], beside[2] - at[2])) || 0.1;
      all.push([i, (focal * (R[0] * v[0] + R[3] * v[1] + R[6] * v[2])) / z + cx, (focal * (R[1] * v[0] + R[4] * v[1] + R[7] * v[2])) / z + cy, (focal * gap) / z, ringed.has(i)]);
    }
    const list = [];
    for (const d of live) {
      if (read(d)) continue;
      const was = rung.get(d.id);
      const held = taken.get(d.id);
      const near = [];
      let nearest = Infinity;
      let ring = null;
      for (const [i, x, y, gap, sought] of all) {
        const far = Math.hypot(x - d.x, y - d.y);
        if (far < set.BESIDE * gap) near.push(i);
        if ((sought || i === was) && far < Math.max(2 * set.NEAR, set.RING * gap) && far / gap < nearest) ((nearest = far / gap), (ring = i));
      }
      const light = held === undefined ? ring : held === was ? held : null;
      if (light === null) rung.delete(d.id);
      else rung.set(d.id, light);
      list.push([d.id, light, light === null ? [] : near.filter((i) => i !== light)]);
    }
    return list;
  }

  // The camera, looked for within `round` of `about`. Every dot may be any placed light that it
  // could be from somewhere in there; each such pairing puts the camera on a line, and the lines
  // are counted through the places they pass (cells of a grid). The places most lines pass are
  // then looked at closely: the camera is where the most dots lie on a light, if that is clearly
  // more than anywhere else. A place the lines of sight happen to favour gets a few dots right,
  // the camera's own gets most of the placed bulbs in view.
  function seek(about, round, R, live, dirs, who, lights, placed, settle, could, read) {
    const cell = set.CELL;
    const from = drawn(R, about, lights, placed, (z) => (focal * round) / z);
    let pairs = [];
    live.forEach((d, n) => {
      if (read(d)) return void (who[n] >= 0 && pairs.push([n, who[n]])); // read: that light, or no placed light at all
      for (const [i, x, y, z] of from) {
        const reach = (focal * round) / Math.max(0.05, z - round) + 4;
        if (Math.abs(x - d.x) < reach && Math.abs(y - d.y) < reach && could(d.id, i)) pairs.push([n, i]);
      }
    });
    // How many dots would lie on some light or other by chance, wherever the camera is put: as
    // the placed lights lie in the picture round about each dot.
    const ABOUT = 80; // pixels
    let chance = 0;
    live.forEach((d, n) => {
      if (read(d)) return;
      let around = 0;
      for (const [i, x, y] of from) if (Math.abs(x - d.x) < ABOUT && Math.hypot(x - d.x, y - d.y) < ABOUT && could(d.id, i)) around++;
      chance += Math.min(1, (around * (tight * focal) ** 2) / (ABOUT * ABOUT));
    });
    if (pairs.length > set.PAIRS) {
      const stride = pairs.length / set.PAIRS;
      pairs = Array.from({ length: set.PAIRS }, (_, k) => pairs[Math.floor(k * stride)]);
    }
    // Each pairing's line through the ball: counted in every cell it passes.
    const votes = new Map();
    const span = Math.ceil(round / cell) + 2;
    const key = (p) => ((Math.round((p[0] - about[0]) / cell) + span) * 4096 + Math.round((p[1] - about[1]) / cell) + span) * 4096 + Math.round((p[2] - about[2]) / cell) + span;
    for (const [n, i] of pairs) {
      const at = lights[i].at;
      const dir = dirs[n];
      const to = [at[0] - about[0], at[1] - about[1], at[2] - about[2]];
      const mid = to[0] * dir[0] + to[1] * dir[1] + to[2] * dir[2];
      const aside = Math.hypot(to[0] - mid * dir[0], to[1] - mid * dir[1], to[2] - mid * dir[2]);
      if (!(aside < round)) continue;
      const half = Math.sqrt(round * round - aside * aside);
      let before = -1;
      for (let s = Math.max(0.05, mid - half); s <= mid + half; s += cell / 2) {
        const k = key([at[0] - s * dir[0], at[1] - s * dir[1], at[2] - s * dir[2]]);
        if (k === before) continue;
        before = k;
        const cellVotes = votes.get(k);
        if (cellVotes) cellVotes.add(n);
        else votes.set(k, new Set([n]));
      }
    }
    const tops = [...votes].filter(([, dots]) => dots.size >= set.FEW).sort((a, b) => b[1].size - a[1].size).slice(0, 4 * set.TOPS);
    // Looked at closely: the spot the pairings near a cell agree on, loosely and then tightly.
    const tried = [];
    for (const [k] of tops) {
      if (tried.length >= set.TOPS) break;
      const centre = [Math.floor(k / 4096 / 4096) - span, (Math.floor(k / 4096) % 4096) - span, (k % 4096) - span].map((v, c) => about[c] + v * cell);
      if (tried.some((t) => Math.hypot(t.centre[0] - centre[0], t.centre[1] - centre[1], t.centre[2] - centre[2]) < 1.5 * cell)) continue;
      const nearby = pairs.filter(([n, i]) => {
        const at = lights[i].at;
        const dir = dirs[n];
        const to = [at[0] - centre[0], at[1] - centre[1], at[2] - centre[2]];
        const mid = to[0] * dir[0] + to[1] * dir[1] + to[2] * dir[2];
        return mid > 0 && Math.hypot(to[0] - mid * dir[0], to[1] - mid * dir[1], to[2] - mid * dir[2]) < 1.5 * cell;
      });
      const loose = settle(nearby, set.FEW, 2 * tight, 2 * set.TIGHT / 1.5);
      const close = loose && settle(pairs.filter(([n, i]) => off(lights[i].at, loose.at, dirs[n]) < 2 * tight), set.FEW, tight, set.TIGHT / 1.5);
      tried.push({ centre, found: close });
    }
    const made = tried.filter((t) => t.found).sort((a, b) => b.found.agree - a.found.agree);
    if (!made.length) return null;
    const best = made[0].found;
    // (Elsewhere: where the dots are other lights. The same dots as the same lights, a little
    // nearer or further off, is the same place found twice.)
    const mine = new Set(best.agreed.map(([n, i]) => n * 4096 + i));
    const other = (t) => t.found.agreed.filter(([n, i]) => mine.has(n * 4096 + i)).length < 0.5 * t.found.agreed.length;
    const next = made.find((t) => t !== made[0] && other(t))?.found.agree ?? 0;
    if (best.coded >= set.FEW) return best;
    // The places looked at: as many as can be told apart, at the usual distance of the lights.
    const away = from.map((one) => one[3]).sort((a, b) => a - b)[from.length >> 1] || 1;
    const places = Math.max(1, (round / (Math.tan(tight) * away)) ** 3);
    const wide = round > set.WIDE * set.ROUND;
    return best.agree >= set.LEAST && best.agree >= set.CLEAR * next && best.agree >= byChance(chance, set.ODDS / places) + (wide ? set.MORE : 0) ? best : null;
  }

  return {
    picture,
    // The map has been worked out anew, and its frame is another: `into` takes a place of the
    // old map into the new (see `between` in weave.js), or is null if that cannot be told.
    remapped(into) {
      last = last && into ? { at: into(last.at), time: last.time } : null;
    },
    // Which placed light a dot is taken for, its code not read: undefined if none.
    takenFor: (id) => taken.get(id),
  };
}
