// One map of the lights from everything followed on a walk.
//
// place.js says where each followed dot is. A dot is not yet a light: a light's code is blinked
// by its bulb, by the bulb's image in a window, and by glints off whatever is near it, and each
// of those is followed as a dot of its own, afresh every time it comes back into view. Here they
// are woven into one map:
//   - dots that are no fixed thing at all (a glint of the sun, which slides as the camera moves)
//     are left out;
//   - parts of the walk that share no dot are laid on one another by the lights they share;
//   - dots that claim one light and sit at one spot become a single point, and so do points of
//     one light, seen from different sides, whose lines of sight cross; and it is all solved
//     again, now as one piece;
//   - a picture whose camera got no spot in all that (after the camera looked away and came
//     back every dot is a new one, and a few seconds of them are too little to be solved by
//     themselves) gets one from the placed lights it shows, and so its dots can be told for the
//     lights they are, and a light it shows for the first time can be placed (during the walk
//     only: see `weavePlain`);
//   - a dot that could not be placed by itself, because the camera hardly moved while it was
//     followed (someone standing in one spot and turning the phone), is taken for the point of
//     its light that it was seen to lie on; failing that it is placed from what little the
//     camera did move, and counts for less;
//   - for each light, one of its points is chosen: the wire between neighbours is only so long,
//     which rules out images and glints wherever a neighbour is known;
//   - lights never seen are put on the wire between the ones that were.
//
// A walk on which the camera never left its spot gives no such map: nothing then tells how far
// off any light is. What it does give is the lights as seen from there (`weaveStill`).
//
// Nothing here touches the page, so it runs the same in a worker or in Node.

import { placeParts, standing } from './place.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

// The change of size and the shift that best lay each pair's first point on its second.
function lay(pairs) {
  const n = pairs.length;
  const mf = [0, 0, 0];
  const mt = [0, 0, 0];
  for (const [f, t] of pairs) for (let c = 0; c < 3; c++) (mf[c] += f[c] / n), (mt[c] += t[c] / n);
  let up = 0;
  let down = 0;
  for (const [f, t] of pairs) {
    const a = sub(f, mf);
    up += dot(a, sub(t, mt));
    down += dot(a, a);
  }
  if (!(down > 0) || !(up > 0)) return null;
  const size = up / down;
  return { size, shift: [mt[0] - size * mf[0], mt[1] - size * mf[1], mt[2] - size * mf[2]] };
}
const moved = (fit, p) => [fit.size * p[0] + fit.shift[0], fit.size * p[1] + fit.shift[1], fit.size * p[2] + fit.shift[2]];

// Lays every part it can in the frame of the first, by the lights they share. A part shares the
// world's directions with the rest already, so two shared lights fix it; more are asked for,
// since a shared light may be a bulb in one part and its glint in the other.
// near: how close two points must be to count as one, as a share of how far they are from the
// camera (what the camera can tell apart goes by angle, not by centimetres).
function join(parts, lightOf, sizeOf, { near, need }) {
  const points = []; // { id, light, at, seen, miss, away }, in the common frame
  const cameras = new Map();
  const take = (part, fit) => {
    for (const [id, p] of part.points) points.push({ id, light: lightOf.get(id), at: moved(fit, p.at), seen: p.seen, miss: p.miss, away: p.away * fit.size, weight: p.seen * (sizeOf?.get(id) ?? 1) });
    for (const [k, c] of part.cameras) cameras.set(k, moved(fit, c));
  };
  take(parts[0], { size: 1, shift: [0, 0, 0] });
  let rest = parts.slice(1);
  while (rest.length) {
    const byLight = new Map();
    for (const p of points) (byLight.get(p.light) || byLight.set(p.light, []).get(p.light)).push(p);
    let best = null;
    for (const part of rest) {
      // Every way a point of this part could be a point already in the frame.
      const pairs = [];
      for (const [id, p] of part.points) for (const q of byLight.get(lightOf.get(id)) || []) pairs.push([p.at, q.at, id, near * q.away]);
      if (pairs.length < need) continue;
      const count = (fit) => {
        const hit = new Map(); // each of this part's points counts once, by its closest partner
        for (const pair of pairs) {
          const d = far(moved(fit, pair[0]), pair[1]);
          if (d < pair[3] && !(hit.get(pair[2])?.[0] <= d)) hit.set(pair[2], [d, pair]);
        }
        return hit;
      };
      const stride = Math.max(1, Math.floor((pairs.length * pairs.length) / 2 / 4000));
      let tries = 0;
      for (let i = 0; i < pairs.length; i++) {
        for (let j = i + 1; j < pairs.length; j++) {
          if (tries++ % stride || pairs[i][2] === pairs[j][2]) continue;
          const fit = lay([pairs[i], pairs[j]]);
          if (!fit) continue;
          // Two points fix the size and the shift only if the line between them points the same way in both.
          if (far(moved(fit, pairs[i][0]), pairs[i][1]) > pairs[i][3]) continue;
          const hit = count(fit);
          if (hit.size >= need && (!best || hit.size > best.hit.size)) best = { part, hit };
        }
      }
    }
    if (!best) break;
    // Settle it on everything that agreed, twice over.
    let fit = lay([...best.hit.values()].map((h) => h[1]));
    for (let again = 0; again < 2 && fit; again++) {
      const pairs = [];
      for (const [id, p] of best.part.points) for (const q of byLight.get(lightOf.get(id)) || []) if (far(moved(fit, p.at), q.at) < near * q.away) pairs.push([p.at, q.at]);
      fit = pairs.length >= need ? lay(pairs) : null;
    }
    rest = rest.filter((p) => p !== best.part);
    if (fit) take(best.part, fit);
  }
  return { points, cameras, left: rest };
}

// Dots of one light at one spot (see `near` above) are one thing. Returns which dot stands for each (Map dot -> dot)
// and the groups themselves as points: { light, at, seen, weight, dots }.
//
// So are two points of one light whose lines of sight cross (raysOf: a point's lines of sight,
// [[spot, direction, picture]]; same: how closely, in degrees; 0 for never). A bulb is followed
// afresh each time the camera comes back to it, and a view held for a few seconds, from which
// the camera then swings away, tells well where the bulb is across the line of sight and poorly
// how far along it: the same bulb from two such views comes out as two points centimetres
// apart, neither of them right, and never at one spot. But the lines of sight of both, taken
// together, meet at one place. This is asked only of views that differ in direction (`apart`
// degrees): from one direction, lying on one line shows nothing.
// Lines of sight to two different things cross too, one time in three for a bulb and a glint
// three centimetres from it. So the closest crossings are taken first, and two points that were
// in the same pictures, apart, are never one thing, nor are two groups that hold such a pair:
// once a bulb seen from here is one with the bulb seen from there, the glint beside it cannot
// be. Such a group is put where all its lines of sight meet.
function gather(points, near, raysOf = null, { same = 0, apart = 5 } = {}) {
  const lead = new Map(points.map((p) => [p.id, p.id]));
  const find = (x) => {
    while (lead.get(x) !== x) x = lead.get(x);
    return x;
  };
  const atOne = (a, b) => far(a.at, b.at) < near * Math.min(a.away, b.away);
  const towards = (rays) => {
    const sum = [0, 0, 0];
    for (const ray of rays) for (let c = 0; c < 3; c++) sum[c] += ray[1][c];
    const n = Math.hypot(...sum) || 1;
    return [sum[0] / n, sum[1] / n, sum[2] / n];
  };
  // Where some lines of sight meet, if they do so in front of every one of them.
  const met = (rays) => {
    const at = rays.length >= 2 ? meeting(rays) : null;
    return at && rays.every((ray) => dot(sub(at, ray[0]), ray[1]) > 0) ? at : null;
  };
  // How closely two points' lines of sight cross, in degrees, or null if that cannot be said.
  const crossing = (a, b) => {
    const mine = raysOf(a.id);
    const its = raysOf(b.id);
    if (mine.length < 3 || its.length < 3) return null;
    if (dot(towards(mine), towards(its)) > Math.cos((apart * Math.PI) / 180)) return null;
    const at = met([...mine, ...its]);
    return at ? Math.max(middle(mine.map((ray) => off(ray, at))), middle(its.map((ray) => off(ray, at)))) : null;
  };
  const byLight = new Map();
  for (const p of points) (byLight.get(p.light) || byLight.set(p.light, []).get(p.light)).push(p);
  for (const list of byLight.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (atOne(list[i], list[j])) lead.set(find(list[j].id), find(list[i].id));
      }
    }
    if (!raysOf || !(same > 0) || list.length < 2) continue;
    const crossings = [];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (find(list[i].id) === find(list[j].id)) continue;
        const miss = crossing(list[i], list[j]);
        if (miss !== null && miss < same) crossings.push([miss, list[i].id, list[j].id]);
      }
    }
    if (!crossings.length) continue;
    const pictures = new Map(); // the pictures each group so far was seen in
    for (const p of list) {
      const to = find(p.id);
      const mine = pictures.get(to) || pictures.set(to, new Set()).get(to);
      for (const ray of raysOf(p.id)) mine.add(ray[2]);
    }
    for (const [, a, b] of crossings.sort((x, y) => x[0] - y[0])) {
      const [to, from] = [find(a), find(b)];
      if (to === from) continue;
      const [mine, its] = [pictures.get(to), pictures.get(from)];
      let both = 0;
      for (const k of its) if (mine.has(k) && ++both >= 3) break;
      if (both >= 3) continue;
      lead.set(from, to);
      for (const k of its) mine.add(k);
    }
  }
  const groups = new Map();
  for (const p of points) {
    const to = find(p.id);
    lead.set(p.id, to);
    const g = groups.get(to) || groups.set(to, { id: to, light: p.light, at: [0, 0, 0], seen: 0, weight: 0, dots: new Set(), of: [] }).get(to);
    for (let c = 0; c < 3; c++) g.at[c] += p.at[c] * p.seen;
    g.seen += p.seen;
    g.weight += p.weight;
    g.dots.add(p.id);
    g.of.push(p);
  }
  for (const g of groups.values()) {
    g.at = g.at.map((v) => v / g.seen);
    const best = g.of.reduce((a, b) => (b.weight > a.weight ? b : a));
    if (raysOf && g.of.some((p) => p !== best && !atOne(p, best))) g.at = met([...g.dots].flatMap(raysOf)) ?? best.at;
    delete g.of;
  }
  return { lead, groups: [...groups.values()] };
}

// One point for each light, or none: the best-seen points that the wire allows to be neighbours.
// "Best seen" goes by how often a point was sighted and how big its dots were: a bulb's white
// centre is bigger than a glint's, and seen more steadily.
// Lights next to each other on the string are never further apart than the wire between them, and
// how long that is shows in the map itself: it is a little over the usual gap between neighbours.
function choose(points, count, { reach = 1.4, give = 0.15 }) {
  const cands = Array.from({ length: count }, () => []);
  for (const p of points) if (p.light >= 0 && p.light < count) cands[p.light].push(p);
  for (const list of cands) list.sort((a, b) => b.weight - a.weight);
  const gaps = [];
  for (let i = 0; i + 1 < count; i++) if (cands[i].length && cands[i + 1].length) gaps.push(far(cands[i][0].at, cands[i + 1][0].at));
  if (gaps.length < 5) return { chosen: new Map(cands.flatMap((list, i) => (list.length ? [[i, list[0]]] : []))), wire: null };
  const usual = middle(gaps);
  const wire = reach * usual;
  const soft = give * usual;
  // Along the string: the best run ending at each point.
  const best = cands.map((list) => list.map(() => ({ value: 0, from: null })));
  let end = null;
  for (let i = 0; i < count; i++) {
    cands[i].forEach((me, c) => {
      const own = Math.log(1 + me.weight);
      let value = own;
      let from = null;
      for (let k = 0; k < i; k++) {
        cands[k].forEach((it, c2) => {
          const over = Math.max(0, far(me.at, it.at) - wire * (i - k));
          const v = best[k][c2].value + own - (over / soft) ** 2 / 2;
          if (v > value) (value = v), (from = [k, c2]);
        });
      }
      best[i][c] = { value, from };
      if (!end || value > best[end[0]][end[1]].value) end = [i, c];
    });
  }
  const chosen = new Map();
  for (let at = end; at; at = best[at[0]][at[1]].from) chosen.set(at[0], cands[at[0]][at[1]]);
  return { chosen, wire };
}

// The angle, in degrees, between a line of sight (from, along) and the line from the same spot to a point.
const off = ([from, along], at) => {
  const v = sub(at, from);
  const far = Math.hypot(...v);
  return far > 0 ? (Math.acos(Math.max(-1, Math.min(1, dot(v, along) / far))) * 180) / Math.PI : 0;
};
// The widest angle between any two of some lines of sight, in degrees (checked against the
// first, the last and the middle one, which is enough for a camera that moves steadily).
function widest(rays) {
  let least = 1;
  for (const a of [rays[0], rays[rays.length - 1], rays[rays.length >> 1]]) for (const b of rays) least = Math.min(least, dot(a[1], b[1]));
  return (Math.acos(Math.max(-1, least)) * 180) / Math.PI;
}
// The point nearest to some lines of sight, or null.
function meeting(rays) {
  const A = [0, 0, 0, 0, 0, 0]; // xx, xy, xz, yy, yz, zz
  const b = [0, 0, 0];
  for (const [c, [x, y, z]] of rays) {
    const M = [1 - x * x, -x * y, -x * z, 1 - y * y, -y * z, 1 - z * z];
    for (let k = 0; k < 6; k++) A[k] += M[k];
    b[0] += M[0] * c[0] + M[1] * c[1] + M[2] * c[2];
    b[1] += M[1] * c[0] + M[3] * c[1] + M[4] * c[2];
    b[2] += M[2] * c[0] + M[4] * c[1] + M[5] * c[2];
  }
  const [p, q, r, u, v, w] = A;
  const det = p * (u * w - v * v) - q * (q * w - v * r) + r * (q * v - u * r);
  if (!(Math.abs(det) > 1e-12)) return null;
  const inv = [(u * w - v * v) / det, (r * v - q * w) / det, (q * v - r * u) / det, (p * w - r * r) / det, (q * r - p * v) / det, (p * u - q * q) / det];
  return [inv[0] * b[0] + inv[1] * b[1] + inv[2] * b[2], inv[1] * b[0] + inv[3] * b[1] + inv[4] * b[2], inv[2] * b[0] + inv[4] * b[1] + inv[5] * b[2]];
}

// The lights never seen lie on the wire between the nearest ones that were, either side.
function onTheWire(lights) {
  const known = lights.flatMap((l, i) => (l.at ? [i] : []));
  for (let i = 0; i < lights.length && known.length; i++) {
    if (lights[i].at) continue;
    const before = known.filter((k) => k < i).pop();
    const after = known.find((k) => k > i);
    if (before === undefined) lights[i].at = [...lights[after].at];
    else if (after === undefined) lights[i].at = [...lights[before].at];
    else {
      const t = (i - before) / (after - before);
      lights[i].at = lights[before].at.map((v, c) => v + t * (lights[after].at[c] - v));
    }
  }
  return lights;
}

// sightings, turning: as place() takes them. lightOf: Map from each point to the light whose code
// it blinked. count: how many lights there are. sizeOf (optional): Map from each point to how big
// its dot usually was. strays: false leaves out the dots that got no place of their own in the
// solve (they are otherwise taken for the point of their light they lie on, or placed from what
// little the camera moved). same: two points of one light, seen from different sides, whose
// lines of sight cross this closely (degrees) are one thing (see `gather`); 0 for never.
// stand: a picture whose camera got no spot in the solve is given one where the lines of sight
// to three or more placed lights in it meet this closely (degrees; see `stood`); 0 for never.
// begin (optional): `stands` as an earlier weaving of the same walk
// returned it: dots that one had gathered into a single point stay gathered, and dots it found
// not to be fixed things (they stand for null there) stay left out. A weaving from
// nothing solves, gathers and solves again, four times over, and late in a long walk each solve
// is most of a second; one that carries on can do with a single solve (`passes: 0`), the
// gathering having been done the times before.
// Returns { lights: [{ at, seen, how }] (how: 'seen' or 'guessed'; at is null if nothing at all
//   is known), cameras: Map picture -> [x, y, z], seen, parts, joined, wire, angle, stands } or null.
// The frame is the world's that the turning was given in; the size is set by the lights being,
// on average, about one unit from the camera.
export function weave(sightings, turning, lightOf, { count, sizeOf = null, near = 0.02, joinNear = 0.03, need = 4, passes = 3, on = 0.5, low = 2.5, same = 0.5, stand = 0.5, strays = true, begin = null, ...options } = {}) {
  let stands = new Map(); // dot -> the dot that stands for its group
  const gone = new Set(); // dots that turned out not to be fixed things (see `steady` in place.js): left out from then on
  const solve = (adrift) => {
    const parts = placeParts(sightings.flatMap((s) => (gone.has(s[1]) ? [] : [[s[0], stands.get(s[1]) ?? s[1], s[2], s[3], s[4]]])), turning, { ...options, adrift });
    return parts.length ? { parts, ...join(parts, lightOf, sizeOf, { near: joinNear, need }) } : null;
  };
  // Every dot's lines of sight from the pictures whose camera spot is known: [[spot, direction, picture]].
  const ofDot = new Map();
  sightings.forEach((s, n) => (ofDot.get(s[1]) || ofDot.set(s[1], []).get(s[1])).push(n));
  if (begin) {
    for (const [id, to] of begin) if (to === null && ofDot.has(id)) gone.add(id);
    // Only what still holds: both dots are here, and both still blink the one light's code.
    for (const [id, to] of begin) if (to !== null && id !== to && ofDot.has(id) && ofDot.has(to) && lightOf.get(id) === lightOf.get(to) && !gone.has(id) && !gone.has(to)) stands.set(id, to);
    for (const [id, to] of [...stands]) if (stands.has(to)) stands.delete(id);
  }
  const raysOf = (id, cameras) => ofDot.get(id).flatMap((n) => {
    const [k, , x, y, z] = sightings[n];
    const R = turning[k];
    if (!cameras.has(k)) return [];
    const v = [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];
    const len = Math.hypot(...v);
    return [[cameras.get(k), [v[0] / len, v[1] / len, v[2] / len], k]];
  });
  // The dots that got no place of their own, with their lines of sight.
  const unplaced = (frame, cameras = frame.cameras) => {
    const placed = new Set(frame.points.map((p) => p.id));
    const list = [];
    for (const id of ofDot.keys()) {
      if (stands.has(id) || placed.has(id) || gone.has(id)) continue;
      const rays = raysOf(id, cameras);
      if (rays.length >= 2) list.push({ id, light: lightOf.get(id), rays });
    }
    return list;
  };
  // The point of its light that a dot was seen to lie on (to within `on` degrees), if any.
  const lyingOn = ({ light, rays }, points) => {
    let best = null;
    for (const g of points) {
      if (g.light !== light || !g.at) continue; // (a point that could not be placed has no `at`)
      const miss = middle(rays.map((ray) => off(ray, g.at)));
      if (miss < on && !(best?.miss <= miss)) best = { g, miss };
    }
    return best?.g ?? null;
  };
  // Where the camera stood in the pictures that got no spot in the solve. After the camera
  // looked away and came back, or close to the lights with a handful in view, every dot is a
  // new one, and until the camera has moved a good way none of them can be solved: the look is
  // not tied to the walk before it, and what it shows for the first time waits. But some of
  // what it shows are lights already placed, and three lines of sight to places that are known
  // meet at the camera. (Which of a light's points a dot is, the bulb or its image in the
  // window, is not known beforehand: each is tried, and three different lights must agree.) A
  // spot found so is used for two things. One is to tell which placed point a dot of that
  // picture lies on: from the next solve on the dot stands for that point. Where eight or more
  // dots of a look are told so, the look is solved with all the rest; with fewer it stays a
  // stretch of its own (see `tie` in place.js), which someone holding the phone close to one
  // light, waiting for it to be placed, does not move enough to get solved: on one recorded
  // walk two lights waited 13 and 18 seconds like that, in plain view. So the other use is to
  // place what such a look shows for the first time, from these spots themselves (below, with
  // the dots placed from what little the camera moved: it counts for as little).
  // The pictures from before the first one that was solved are left alone. On one recorded walk
  // (its first eleven seconds, a few lights in view) spots were found for them readily, three
  // or four lights agreeing, and with that opening tied in, two lights seen only then came out
  // some 16 cm from where they are. Why is not known; no later pictures have done the like on
  // any walk recorded so far, and requiring more lights to agree (up to eight), a larger map
  // first, or lights spread wider in the picture did not keep those two from going wrong.
  const stood = (frame, points) => {
    const ofLight = new Map(); // each light's points, the most seen first, three at most
    for (const g of points) if (g.at) (ofLight.get(g.light) || ofLight.set(g.light, []).get(g.light)).push(g);
    for (const list of ofLight.values()) list.sort((a, b) => b.weight - a.weight).splice(3);
    const byPicture = new Map();
    sightings.forEach((s, n) => {
      if (frame.cameras.has(s[0]) || gone.has(s[1]) || !ofLight.has(lightOf.get(s[1]))) return;
      (byPicture.get(s[0]) || byPicture.set(s[0], []).get(s[0])).push(n);
    });
    const found = new Map();
    const gate = Math.tan((1.5 * stand * Math.PI) / 180);
    let first = Infinity; // the earliest picture whose camera has a spot from the solve
    for (const k of frame.cameras.keys()) first = Math.min(first, k);
    for (const [k, list] of byPicture) {
      if (k < first) continue;
      if (new Set(list.map((n) => lightOf.get(sightings[n][1]))).size < 3) continue;
      const R = turning[k];
      const at = [];
      const dirs = [];
      const which = [];
      for (const n of list) {
        const [, id, x, y, z] = sightings[n];
        const v = [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];
        const len = Math.hypot(...v);
        for (const g of ofLight.get(lightOf.get(id))) at.push(g.at), dirs.push([v[0] / len, v[1] / len, v[2] / len]), which.push(g.light);
      }
      const spot = standing(at, dirs, { soft: stand, need: 3 });
      if (!spot) continue;
      const agree = new Set();
      at.forEach((p, i) => {
        const to = sub(p, spot.at);
        const along = dot(to, dirs[i]);
        if (along > 0 && Math.hypot(to[0] - along * dirs[i][0], to[1] - along * dirs[i][1], to[2] - along * dirs[i][2]) < gate * along) agree.add(which[i]);
      });
      if (agree.size >= 3) found.set(k, spot.at);
    }
    return found;
  };
  let frame = null;
  let groups = null;
  let spots = null; // the camera spots of the last solve, with those found from placed lights
  let onward = stands; // `stands` with what the last solve showed gathered in: what a later weaving begins from
  for (let pass = 0; pass <= passes; pass++) {
    // Which dots are not fixed things shows best where they are still by themselves, in the
    // short stretches the walk first falls into: so the first solve of a weaving from nothing
    // finds them, and solves each stretch again without them. A weaving that carries on solves
    // once only: what shows itself adrift there is left out from the next one on.
    const fresh = pass === 0 && !begin;
    frame = solve(fresh ? options.adrift ?? 3 : 0);
    if (!frame) return null;
    if (fresh || begin) {
      const led = new Set(stands.values());
      const out = new Set();
      for (const part of frame.parts) for (const id of [...part.adrift, ...(begin ? part.unsteady : [])]) if (!led.has(id)) out.add(id);
      // (Carrying on, a light is not left with nothing this way: a point that may be adrift
      // still shows roughly where its light is, which is what the walk needs to see.)
      const byLight = new Map();
      for (const p of frame.points) (byLight.get(p.light) || byLight.set(p.light, []).get(p.light)).push(p);
      for (const list of byLight.values()) if (list.every((p) => out.has(p.id))) out.delete(list.reduce((a, b) => (b.miss < a.miss ? b : a)).id);
      for (const id of out) gone.add(id);
      frame.points = frame.points.filter((p) => !gone.has(p.id));
    }
    // Each solved point's lines of sight: those of every dot it stands for.
    const dotsOf = new Map();
    for (const id of ofDot.keys()) {
      if (gone.has(id)) continue;
      const to = stands.get(id) ?? id;
      (dotsOf.get(to) || dotsOf.set(to, []).get(to)).push(id);
    }
    const kept = new Map();
    const cameras = frame.cameras;
    const raysOfPoint = (id) => kept.get(id) || kept.set(id, (dotsOf.get(id) || []).flatMap((one) => raysOf(one, cameras))).get(id);
    const made = gather(frame.points, near, raysOfPoint, { same });
    groups = made.groups;
    let changed = 0;
    const next = new Map(stands);
    for (const [id, to] of stands) if (made.lead.has(to) && made.lead.get(to) !== to) next.set(id, made.lead.get(to)), changed++;
    for (const [id, to] of made.lead) if (id !== to && !next.has(id)) next.set(id, to), changed++;
    const also = strays && stand > 0 ? stood(frame, groups) : null;
    spots = also?.size ? new Map([...frame.cameras, ...also]) : frame.cameras;
    for (const loose of strays ? unplaced(frame, spots) : []) {
      const g = lyingOn(loose, groups);
      if (g) next.set(loose.id, g.id), changed++;
    }
    onward = next;
    if (pass === passes || !changed) break;
    stands = next;
  }
  // What is still without a place: placed from the little the camera moved, if it moved enough
  // to tell how far off the dot is at all. Such a point counts for less than one seen properly.
  // (The lines of sight are those from the cameras' spots in the solve and, during the walk,
  // from the spots found from placed lights: see `stood`.)
  const wide = options.spread ?? 6;
  const extra = [];
  for (const loose of strays ? unplaced(frame, spots).sort((a, b) => b.rays.length - a.rays.length) : []) {
    const mine = lyingOn(loose, extra);
    if (mine) mine.rays.push(...loose.rays), mine.dots.add(loose.id), (mine.size = Math.max(mine.size, sizeOf?.get(loose.id) ?? 1));
    else if (loose.rays.length >= 3 && widest(loose.rays) >= low) extra.push({ id: loose.id, light: loose.light, rays: [...loose.rays], dots: new Set([loose.id]), size: sizeOf?.get(loose.id) ?? 1, at: meeting(loose.rays) });
    else continue;
    const g = mine || extra[extra.length - 1];
    g.at = meeting(g.rays);
    if (!g.at || !(middle(g.rays.map((ray) => off(ray, g.at))) < on)) g.at = null;
  }
  for (const g of extra) {
    if (!g.at || g.rays.some((ray) => dot(sub(g.at, ray[0]), ray[1]) <= 0)) continue;
    const angle = widest(g.rays);
    if (angle < low) continue;
    groups.push({ id: g.id, light: g.light, at: g.at, seen: g.rays.length, weight: g.rays.length * g.size * Math.min(1, angle / wide) ** 2, dots: g.dots });
  }
  const { parts } = frame;
  const { chosen, wire } = choose(groups, count, {});
  const lights = onTheWire(Array.from({ length: count }, (_, i) => (chosen.has(i) ? { at: chosen.get(i).at, seen: chosen.get(i).seen, how: 'seen' } : { at: null, seen: 0, how: 'guessed' })));
  return {
    lights,
    cameras: frame.cameras,
    points: groups.map((g) => ({ light: g.light, at: g.at, seen: g.seen, dots: g.dots.size })),
    seen: chosen.size,
    parts: parts.length,
    joined: parts.length - frame.left.length,
    wire,
    angle: parts[0].angle,
    stands: new Map([...onward, ...[...gone].map((id) => [id, null])]),
  };
}

// The lights as seen from one spot, for a walk on which the camera never left it (held in the
// hand and turned, or stood on something): no light can then be placed, since nothing tells how
// far off it is, but which way each one lies is known as well as on any walk. So they are laid
// out as a picture taken from that spot would show them, on a flat upright sheet one unit from
// the camera, square to the middle of them all. Unlike a picture it is upright however the phone
// was held (the turning knows which way is down), and it takes in whatever the phone was turned
// to, not only what one picture holds.
// sightings, turning, lightOf, count, sizeOf: as `weave` takes them.
// same: dots of one light that lie within this many degrees of each other are one thing (the
//   bulb, followed afresh each time the camera came back to it); what lies further off is its
//   glint or its image in a window, and the wire between neighbours chooses among them as ever.
// sway: the camera counts as having kept to its spot if the dots, each for as long as it was
//   followed, kept to their directions this closely (degrees: nine sightings in ten of the
//   middling dot). A hand holding a phone still moves it a centimetre or two, which is half a
//   degree for a light a metre or two off; a step to the side is ten degrees and more. (On the
//   six walks recorded with the pattern now in use it was 3.6 to 6.5 degrees.)
// most: a light further than this (degrees) from the middle of them all is drawn in to there,
//   since a flat sheet has no place for what lies off to the side of the camera or behind it.
// Returns what `weave` does, with still: { sway (degrees), dots, facing: the level way the sheet
// is looked at from the camera }, or null if no code was read or the camera did not keep to one spot.
export function weaveStill(sightings, turning, lightOf, { count, sizeOf = null, same = 1.5, sway = 2.5, most = 75 } = {}) {
  const unit = (v) => {
    const n = Math.hypot(...v) || 1;
    return [v[0] / n, v[1] / n, v[2] / n];
  };
  const apart = (a, b) => (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI;
  const ofDot = new Map(); // each dot's lines of sight, in the world's directions
  for (const [k, id, x, y, z] of sightings) {
    const R = turning[k];
    if (!R || lightOf.get(id) === undefined) continue;
    (ofDot.get(id) || ofDot.set(id, []).get(id)).push(unit([R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z]));
  }
  const points = [];
  const swayed = [];
  for (const [id, rays] of ofDot) {
    if (rays.length < 3) continue;
    const at = unit([0, 1, 2].map((c) => middle(rays.map((ray) => ray[c]))));
    if (rays.length >= 8) {
      const off = rays.map((ray) => apart(ray, at)).sort((a, b) => a - b);
      swayed.push(off[Math.floor(0.9 * (off.length - 1))]);
    }
    points.push({ id, light: lightOf.get(id), at, seen: rays.length, weight: rays.length * (sizeOf?.get(id) ?? 1) });
  }
  const swung = swayed.length ? middle(swayed) : 0;
  if (!points.length || swung > sway) return null;
  // Dots of one light that point one way are one thing, and it lies where the best seen of them does.
  const groups = [];
  const byLight = new Map();
  for (const p of points) (byLight.get(p.light) || byLight.set(p.light, []).get(p.light)).push(p);
  for (const list of byLight.values()) {
    const mine = [];
    for (const p of list.sort((a, b) => b.weight - a.weight)) {
      const g = mine.find((one) => apart(one.at, p.at) < same);
      if (g) (g.seen += p.seen), (g.weight += p.weight), g.dots.add(p.id);
      else mine.push({ id: p.id, light: p.light, at: p.at, seen: p.seen, weight: p.weight, dots: new Set([p.id]) });
    }
    groups.push(...mine);
  }
  const { chosen, wire } = choose(groups, count, {});
  if (!chosen.size) return null;
  // The sheet: square to the middle of the lights chosen, its own "right" level. (Aimed nearly
  // straight up or down there is no level right to go by: the camera's own, as it was first held, is taken.)
  const m = unit([0, 1, 2].map((c) => [...chosen.values()].reduce((sum, g) => sum + g.at[c], 0)));
  let right = [m[1], -m[0], 0];
  if (Math.hypot(...right) < 0.2) {
    const R = turning[sightings[0][0]];
    const along = R[0] * m[0] + R[3] * m[1] + R[6] * m[2];
    right = [R[0] - along * m[0], R[3] - along * m[1], R[6] - along * m[2]];
  }
  right = unit(right);
  const up = [right[1] * m[2] - right[2] * m[1], right[2] * m[0] - right[0] * m[2], right[0] * m[1] - right[1] * m[0]];
  // And stood upright in the world, one unit from the camera, the way the camera faced (or, for
  // lights overhead or underfoot, the way the top of that picture lay).
  const level = (v) => (Math.hypot(v[0], v[1]) > 0.2 ? unit([v[0], v[1], 0]) : null);
  const facing = level(m) || level(up) || [1, 0, 0];
  const least = Math.cos((most * Math.PI) / 180);
  const onSheet = (d) => {
    const along = Math.max(least, dot(d, m));
    const [a, b] = [dot(d, right) / along, dot(d, up) / along];
    return [facing[0] + a * facing[1], facing[1] - a * facing[0], b];
  };
  const lights = onTheWire(Array.from({ length: count }, (_, i) => (chosen.has(i) ? { at: onSheet(chosen.get(i).at), seen: chosen.get(i).seen, how: 'seen' } : { at: null, seen: 0, how: 'guessed' })));
  return {
    lights,
    cameras: new Map([[sightings[0][0], [0, 0, 0]]]),
    points: groups.map((g) => ({ light: g.light, at: onSheet(g.at), seen: g.seen, dots: g.dots.size })),
    seen: chosen.size,
    parts: 1,
    joined: 1,
    wire,
    angle: 0,
    stands: new Map(),
    still: { sway: Math.round(swung * 100) / 100, dots: points.length, facing },
  };
}

// The same, to and from plain lists, as a worker needs: job is { sightings, turning, lightOf:
// [[dot, light]], sizeOf: [[dot, size]], count, begin: [[dot, dot]] or null }; the cameras come
// back as [[picture, [x, y, z]]], and `stands` as a list likewise.
// This never throws: a walk in progress must not be lost to a fault in here. Should the weaving
// fail, it is done again without the dots that got no place of their own (the newest and least
// tried part), and what went wrong comes back as `trouble`; if that fails too, { trouble } alone.
export function weavePlain(job) {
  const run = (more) => weave(job.sightings, job.turning, new Map(job.lightOf), { count: job.count, sizeOf: job.sizeOf && new Map(job.sizeOf), ...more });
  const said = (err) => String(err?.stack ?? err).slice(0, 400);
  let made = null;
  let trouble = null;
  try {
    // (Carrying on from the last working-out of this walk: one solve, and no second go at it
    // without the few cameras that got no spot. See `begin` above. Points are not taken for one
    // thing by their lines of sight crossing either: what is gathered here stays gathered for
    // the rest of the walk, and half way through a walk the cameras' spots are not yet sure
    // enough to stake that on. The working-out at the end, from nothing, does it.)
    // A working-out from nothing, in turn, does without the camera spots found from placed lights
    // (`stand`). Those are for the walk itself, where they get a light placed seconds sooner. On
    // the eight walks recorded so far they gave the map at the end no light it would not have
    // had, and on one of them (the one made with the earlier pattern) left two lights more than
    // 10 cm out, one of them 23, where otherwise none is. (A light that the walk's own map had
    // placed with their help, and the map at the end has not, keeps the place it had: see
    // keepPlaced. On the ninth walk that was one light, 3 cm from where four other scans put it.)
    made = run(job.begin ? { begin: new Map(job.begin), passes: 0, again: 0, same: 0 } : { stand: 0 });
  } catch (err) {
    trouble = said(err);
    try {
      made = run({ strays: false });
    } catch (again) {
      return { trouble: `${trouble} | and without strays: ${said(again)}` };
    }
  }
  if (!made) return trouble ? { trouble } : null;
  return { lights: made.lights, cameras: [...made.cameras], seen: made.seen, parts: made.parts, joined: made.joined, wire: made.wire, angle: made.angle, stands: [...made.stands], ...(trouble ? { trouble } : {}) };
}

// The change of size and the shift that lay each pair's first point on its second, found from
// all the pairs but the few that fit worst; null if fewer than `need` pairs are left to go by.
function laid(pairs, need) {
  if (pairs.length < need) return null;
  let fit = lay(pairs);
  for (let again = 0; again < 2 && fit; again++) {
    const miss = pairs.map(([from, to]) => far(moved(fit, from), to));
    const line = 3 * middle(miss);
    const good = pairs.filter((pair, n) => miss[n] <= line);
    if (good.length < need || good.length === pairs.length) break;
    pairs = good;
    fit = lay(pairs);
  }
  return fit;
}

// Where a place in one map of a walk is in another map of it. Every map of a walk has its own
// origin and its own size, and all share the world's directions: so it takes a change of size
// and a shift, told from the lights both maps have placed.
// before, after: the lights of the two maps ([{ at, seen, how }], as weave gives them). Returns
// what takes a place [x, y, z] of the first into the second, or null if they share too few lights.
export function between(before, after, { need = 4 } = {}) {
  if (!before || !after) return null;
  const placed = (l) => !!l?.at && (l.how === 'seen' || l.how === 'kept');
  const pairs = [];
  after.forEach((l, i) => l.how === 'seen' && placed(before[i]) && pairs.push([before[i].at, l.at]));
  const fit = laid(pairs, need);
  return fit && ((at) => moved(fit, at));
}

// A light the walk has once placed stays placed. The map is worked out again and again as the
// walk goes on, each time from fewer of its pictures (the walk grows, the time for a working-out
// does not), and once more from nothing at the end: a light that hangs on a few seconds' view of
// it can be in one map and missing from the next. On the lights themselves it was shown as
// placed the first time, and whoever is scanning has moved on: it must not come back as a light
// still to be found, nor be lost at the end.
// before, after: the lights of two maps of one walk ([{ at, seen, how }], as weave gives them),
// the earlier and the later; wire: how far apart neighbours on the string may be, in the later
// map's units (weave's `wire`). Returns the later map's lights, and each light that only the
// earlier one had placed is put where it was there, as how: 'kept'. Where that is in the later
// map is told from the lights both placed: all maps of a walk share the world's directions, so
// it takes a change of size and a shift, found from all of them but the few that moved most.
// A place the wire does not allow (further from a placed neighbour than the wire between them
// is long, and a little) is not kept: the light is left where the later map guessed it.
export function keepPlaced(before, after, { wire = null, need = 4 } = {}) {
  if (!before || !after) return after;
  const placed = (l) => !!l?.at && (l.how === 'seen' || l.how === 'kept');
  const pairs = [];
  const lost = [];
  after.forEach((l, i) => {
    if (l.how === 'seen') placed(before[i]) && pairs.push([before[i].at, l.at]);
    else if (placed(before[i])) lost.push(i);
  });
  if (!lost.length) return after;
  const fit = laid(pairs, need);
  if (!fit) return after;
  const lights = [...after];
  const give = wire ? (0.3 * wire) / 1.4 : 0; // (the wire is 1.4 of the usual gap: see `choose`)
  for (const i of lost) {
    const at = moved(fit, before[i].at);
    let allowed = true;
    for (const step of [-1, 1]) {
      let k = i + step;
      while (k >= 0 && k < after.length && after[k].how !== 'seen') k += step;
      if (wire && k >= 0 && k < after.length && far(at, after[k].at) > wire * Math.abs(i - k) + give) allowed = false;
    }
    if (allowed) lights[i] = { at, seen: 0, how: 'kept' };
  }
  return lights;
}

// The map as the rest of the app keeps one: x to the right, y up and z towards where the walk
// began, centred, and scaled so that most lights lie within 1 of the middle.
// made: what weave or weavePlain gave. Returns { points: [[x, y, z]], sure: [true if seen, or
// kept from an earlier map of the walk (keepPlaced)] }.
export function asLayout(made) {
  const seen = made.lights.filter((l) => l.how === 'seen').map((l) => l.at);
  const centre = [0, 1, 2].map((c) => middle(seen.map((p) => p[c])));
  const cameras = [...made.cameras].sort((a, b) => a[0] - b[0]);
  // (The lights as seen from one spot are a flat sheet, and are looked at square on: `weaveStill`.)
  const from = made.still ? made.still.facing.map((v) => -v) : cameras.length ? sub(cameras[0][1], centre) : [1, 0, 0];
  const level = Math.hypot(from[0], from[1]) || 1;
  const z = level > 1e-9 ? [from[0] / level, from[1] / level] : [1, 0]; // the world's z is up: level is its x and y
  const reach = seen.map((p) => far(p, centre)).sort((a, b) => a - b);
  const size = reach[Math.min(reach.length - 1, Math.floor(reach.length * 0.95))] || 1;
  return {
    points: made.lights.map((l) => {
      const p = sub(l.at, centre);
      return [(-z[1] * p[0] + z[0] * p[1]) / size, p[2] / size, (z[0] * p[0] + z[1] * p[1]) / size];
    }),
    sure: made.lights.map((l) => l.how === 'seen' || l.how === 'kept'),
  };
}
