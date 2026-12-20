// Marks the new scan on walks filmed in the simulator (public/sim-bench.js), where the place of
// every light is known.
//
//   node tools/bench.mjs <recording.json> ... [--json out.json]
//
// Each recording is gone through as the phone goes through a walk: the dots followed from picture
// to picture and their codes read (follow.js), the map worked out again and again as the walk
// goes on (weave.js), the camera followed by the lights already placed and dots read early where
// a light still to be found should be (bearings.js), and at the end the map worked out once more
// from nothing, with whatever the walk's own map had placed kept. The working-outs fall at a
// fixed pace (0.85 s), so that two runs of one recording give the same answer.
//
// Marked against the truth, once the map has been turned, sized and shifted to fit it best:
//   seen      lights the camera had a dot on for two seconds or more on end, while they were in
//             clear view: nothing can place a light the walk never showed
//   placed    lights given a place, at 30, 60 and 90 seconds and when the walk ended
//   off       how far from where they really are the placed lights ended up, in centimetres:
//             the typical one, nine in ten within, the worst, and how many are more than 10 cm out
//   followed  the share of pictures (once there is a map) in which the camera's own place was
//             known, which is what keeps the marks for the missing lights on the screen
//   early     dots read early, on a hint from where they lay
//
// A "walk" filmed from one spot (&walk=spot) places nothing, and ends as it does on the phone:
// with the lights as seen from there, flat. That is marked in degrees: how far the angle between
// two lights, seen from the camera, is from what it really is (a degree is 1.7 cm a metre off).

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTurning } from '../public/turning.js';
import { createFollower } from '../public/follow.js';
import { weavePlain, weaveStill, keepPlaced, between } from '../public/weave.js';
import { createBearings } from '../public/bearings.js';
import { compare } from '../public/compare.js';
import { scanSetup } from '../public/newscan.js';

const SOLVE_EVERY = 700; // as newscan.js: a working-out begins this long after the last ended,
const SOLVE_TAKES = 150; // and is taken to last this long
const READ_EVERY = 250;

const isPlaced = (l) => l.how === 'seen' || l.how === 'kept';

// How far out a map's placed lights are: { n, typical, ninety, worst, over (more than 10 cm), mirrored }, in centimetres.
function mark(lights, truth) {
  const points = lights.map((l) => (l && isPlaced(l) ? l.at : [0, 0, 0]));
  const sure = lights.map((l) => !!l && isPlaced(l));
  const n = sure.filter(Boolean).length;
  const c = compare({ points, sure }, { points: truth, sure: truth.map(() => true) }, true);
  if (c.mirrored) return { n, mirrored: true };
  if (c.median === undefined) return { n };
  const cm = c.each.map((e) => e.apart * c.size * 100).sort((a, b) => a - b);
  return { n, typical: cm[cm.length >> 1], ninety: cm[Math.min(cm.length - 1, Math.floor(cm.length * 0.9))], worst: cm[cm.length - 1], over: cm.filter((v) => v > 10).length, each: c.each.map((e) => [e.i, e.apart * c.size * 100]) };
}

// The lights as seen from one spot (weaveStill), against the truth: for each light laid out, how
// far the angle between it and another, seen from the camera, is from what it really is (the
// middle one of all the others), in degrees. Also whether the sheet is the right way round and
// the right way up, seen from where the camera stood: 1 is exactly, -1 a mirror image.
function fromSpot(still, truth, cameras) {
  const unit = (v) => v.map((x) => x / (Math.hypot(...v) || 1));
  const angle = (a, b) => (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;
  const spot = [0, 1, 2].map((c) => cameras.reduce((sum, p) => sum + p[c], 0) / cameras.length);
  const moved = Math.max(...cameras.map((p) => Math.hypot(p[0] - spot[0], p[1] - spot[1], p[2] - spot[2])));
  const truly = truth.map((p) => unit(p.map((x, c) => x - spot[c])));
  const seen = still.lights.flatMap((l, i) => (l.how === 'seen' ? [i] : []));
  const mine = seen.map((i) => unit(still.lights[i].at));
  const out = seen.map((i, n) => {
    const each = seen.flatMap((j, k) => (k === n ? [] : [Math.abs(angle(mine[n], mine[k]) - angle(truly[i], truly[j]))])).sort((a, b) => a - b);
    return each[each.length >> 1] ?? 0;
  }).sort((a, b) => a - b);
  // Right and up as a level camera at the spot, aimed at the middle of the lights, has them. (The simulator's y is up.)
  const m = unit([0, 1, 2].map((c) => seen.reduce((sum, i) => sum + truly[i][c], 0)));
  const right = unit([-m[2], 0, m[0]]);
  const up = [right[1] * m[2] - right[2] * m[1], right[2] * m[0] - right[0] * m[2], right[0] * m[1] - right[1] * m[0]];
  const facing = still.still.facing;
  const fits = (truthAxis, sheet) => {
    const a = seen.map((i) => (truly[i][0] * truthAxis[0] + truly[i][1] * truthAxis[1] + truly[i][2] * truthAxis[2]) / (truly[i][0] * m[0] + truly[i][1] * m[1] + truly[i][2] * m[2]));
    const b = seen.map((i) => sheet(still.lights[i].at));
    const [ma, mb] = [a, b].map((v) => v.reduce((x, y) => x + y, 0) / v.length);
    let [ab, aa, bb] = [0, 0, 0];
    a.forEach((v, n) => ((ab += (v - ma) * (b[n] - mb)), (aa += (v - ma) ** 2), (bb += (b[n] - mb) ** 2)));
    return ab / Math.sqrt(aa * bb || 1);
  };
  return {
    n: seen.length, typical: out[out.length >> 1], ninety: out[Math.min(out.length - 1, Math.floor(out.length * 0.9))], worst: out[out.length - 1],
    sway: still.still.sway, moved: moved * 100,
    across: fits(right, (p) => p[0] * facing[1] - p[1] * facing[0]), // (the sheet's own right: weaveStill)
    up: fits(up, (p) => p[2]),
  };
}

// `onMap(seconds, lights, final)`, if given, is handed every map as it is worked out.
export function run(file, { onMap = null } = {}) {
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!rec.truth) throw new Error(`${file} was not filmed in the simulator: it does not say where the lights really are`);
  const [W, H] = rec.picture;
  const count = rec.count;
  const setup = scanSetup(count);
  const focal = setup.focal * Math.max(W, H);
  const truth = rec.truth.lights;
  const turning = createTurning({ screenAngle: rec.screen?.angle || 0, keep: 1e9 });
  for (const r of rec.turned) turning.add(r[0], r[1], r[2], r[3]);
  const follower = createFollower({ width: W, height: H, focal, count, hold: rec.hold, code: rec.code });
  const bearings = createBearings({ width: W, height: H, focal });
  const sent = rec.sent.map(([round, step, , answered]) => [round * rec.steps + step, answered]);
  let si = 0;
  let carried = null;
  let readAt = -1e9;
  let solvedAt = null;
  let map = null;
  let placed = new Set();
  const spots = [0, 0, 0]; // pictures since there was a map: all, with the camera's place found, with it carried over from just before
  const live = []; // [seconds in, placed, of them more than 10 cm out]
  const took = []; // milliseconds a working-out took here
  const t0 = rec.frames[0][1] ?? rec.frames[0][0];
  let dots = 0;
  for (const f of rec.frames) {
    const time = f[1] ?? f[0];
    while (si < sent.length && sent[si][1] <= time) follower.step(...sent[si++]);
    const list = [];
    for (let i = 0; i < f[6].length; i += 5) list.push([f[6][i] / 10, f[6][i + 1] / 10, f[6][i + 2], f[6][i + 3], f[6][i + 4] / 100]);
    dots += list.length;
    const R = turning.at(time - setup.lag);
    const now = follower.picture(time, R, list);
    if (map && R) {
      const camera = bearings.picture(time, R, now, map.lights, placed, follower.could);
      for (const [id, light, others] of camera?.hints ?? []) follower.hint(id, light, others);
      spots[0]++;
      if (camera?.fresh) spots[1]++;
      else if (camera) spots[2]++;
    }
    solvedAt ??= time;
    if (time - readAt > READ_EVERY && follower.pictures > 60) (follower.read(false), (readAt = time));
    if (time - solvedAt > SOLVE_EVERY && follower.pictures > 60) {
      const began = performance.now();
      follower.read(false);
      const s = follower.sightings(Math.max(4, Math.ceil(follower.pictures / 1000)));
      const made = s.sightings.length ? weavePlain({ sightings: s.sightings, turning: s.turning, lightOf: [...s.lightOf], sizeOf: [...s.sizeOf], count, begin: carried }) : null;
      took.push(performance.now() - began);
      carried = made?.stands && !made.trouble ? made.stands : null;
      solvedAt = time + SOLVE_TAKES;
      if (made?.lights) {
        made.lights = keepPlaced(map?.lights, made.lights, { wire: made.wire });
        bearings.remapped(between(map?.lights, made.lights));
        map = made;
        placed = new Set(made.lights.flatMap((l, i) => (isPlaced(l) ? [i] : [])));
        const m = mark(made.lights, truth);
        onMap?.((time - t0) / 1000, made.lights, false);
        live.push([(time - t0) / 1000, placed.size, m.over ?? 0, m.mirrored ? 1 : 0]);
      }
    }
  }
  // The map at Finish, as the phone makes it.
  const read = follower.read();
  const s = follower.sightings(Math.max(2, Math.ceil(follower.pictures / 1500)));
  let made = s.sightings.length ? weavePlain({ sightings: s.sightings, turning: s.turning, lightOf: [...s.lightOf], sizeOf: [...s.sizeOf], count, begin: null }) : null;
  if (!made?.lights) made = null;
  const liveSeen = map ? map.lights.filter((l) => l.how === 'seen').length : 0;
  const keptLive = !!(made && map && made.seen < liveSeen - 1);
  if (keptLive || !made) made = map;
  const lights = made ? (made !== map && map ? keepPlaced(map.lights, made.lights, { wire: made.wire }) : made.lights) : null;
  // From one spot, as on the phone: next to nothing placed, and the lights kept as seen from there.
  const few = Math.min(10, count / 2);
  const still = !(lights?.filter(isPlaced).length >= few) && s.sightings.length ? weaveStill(s.sightings, s.turning, s.lightOf, { count, sizeOf: s.sizeOf }) : null;
  const flat = still && still.seen >= few ? fromSpot(still, truth, rec.truth.cameras) : null;
  const end = flat ? { n: 0 } : lights ? mark(lights, truth) : { n: 0 };
  if (lights && !flat) onMap?.(rec.seconds, lights, true);
  // The lights with no place of their own are put on the wire between their neighbours: how far out are those?
  let guessed = null;
  if (lights && end.each && !flat) {
    const c = compare({ points: lights.map((l) => l.at), sure: lights.map(isPlaced) }, { points: truth, sure: truth.map(() => true) });
    const far = lights.flatMap((l, i) => (isPlaced(l) || !l.at ? [] : [Math.hypot(...c.fit(l.at).map((v, k) => v - truth[i][k])) * 100])).sort((a, b) => a - b);
    if (far.length) guessed = { n: far.length, typical: far[far.length >> 1], worst: far[far.length - 1] };
  }
  const at = (t) => live.filter((l) => l[0] <= t).pop()?.[1] ?? 0;
  const seen = rec.truth.held.filter((n) => n >= 2 * rec.truth.checked).length;
  const first = (share) => live.find((l) => l[1] >= share * seen)?.[0] ?? null;
  const sorted = [...took].sort((a, b) => a - b);
  return {
    file, scene: rec.truth.scene, label: rec.truth.label, count, strings: rec.truth.strings.length, walk: rec.truth.walk, seconds: rec.seconds, pictures: rec.frames.length,
    dots: dots / rec.frames.length, seen, clear: rec.truth.clear.filter((n) => n >= rec.truth.checked).length, read: read?.lights ?? 0, fit: read?.fit ?? null,
    placedAt: [at(30), at(60), at(90), live.length ? live[live.length - 1][1] : 0], halfAt: first(0.5), mostAt: first(0.9),
    liveOver: live.length ? live.reduce((sum, l) => sum + l[2], 0) / live.length : null, liveMirrored: live.filter((l) => l[3]).length,
    end: { placed: end.n, typical: end.typical ?? null, ninety: end.ninety ?? null, worst: end.worst ?? null, over: end.over ?? null, mirrored: !!end.mirrored, keptLive, parts: made?.parts ?? null },
    flat,
    out: (end.each || []).filter((e) => e[1] > 10).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([i, cm]) => [i, Math.round(cm)]),
    guessed, followed: spots[0] ? spots[1] / spots[0] : null, carried: spots[0] ? spots[2] / spots[0] : null,
    early: [follower.tracks.filter((tr) => tr.parts?.hinted).length, follower.tracks.filter((tr) => tr.parts).length],
    solve: sorted.length ? [sorted[sorted.length >> 1], sorted[sorted.length - 1]] : null,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));

function main(args) {
  const jsonAt = args.indexOf('--json');
  const out = jsonAt >= 0 ? args.splice(jsonAt, 2)[1] : null;
  const cm = (v) => (v === null || v === undefined ? '  –  ' : v.toFixed(v < 10 ? 1 : 0).padStart(5));
  const pc = (v) => (v === null ? ' – ' : `${Math.round(v * 100)}%`.padStart(4));
  const results = [];
  console.log('scene       lights strings  seen | placed at 30/60/90 s, end | at Finish: placed, off typically / 9 in 10 / worst (cm), over 10 cm | camera followed | read early');
  for (const file of args) {
    let r;
    try {
      r = run(file);
    } catch (err) {
      console.log(`${file}: ${err.message}`);
      continue;
    }
    results.push(r);
    if (r.flat) {
      console.log(`${r.scene.padEnd(11)} ${String(r.count).padStart(5)} ${String(r.strings).padStart(6)}  ${String(r.seen).padStart(5)} | from one spot (the camera moved ${r.flat.moved.toFixed(1)} cm at most, the dots swayed ${r.flat.sway} degrees): ` +
        `${r.flat.n} lights laid out flat as seen from there, typically ${r.flat.typical.toFixed(2)} degrees out, 9 in 10 within ${r.flat.ninety.toFixed(2)}, worst ${r.flat.worst.toFixed(1)}; ` +
        `the right way round ${r.flat.across.toFixed(3)}, the right way up ${r.flat.up.toFixed(3)}`);
      continue;
    }
    console.log(
      `${r.scene.padEnd(11)} ${String(r.count).padStart(5)} ${String(r.strings).padStart(6)}  ${String(r.seen).padStart(5)} | ${r.placedAt.map((n) => String(n).padStart(4)).join(' ')}       | ` +
      `${String(r.end.placed).padStart(5)}  ${r.end.mirrored ? 'a mirror image of the lights' : `${cm(r.end.typical)} ${cm(r.end.ninety)} ${cm(r.end.worst)}   ${String(r.end.over ?? '–').padStart(3)}`}` +
      `${r.end.keptLive ? ' [the walk’s own map]' : ''} | ${pc(r.followed)} (+${pc(r.carried).trim()} carried) | ${r.early[0]} of ${r.early[1]}`,
    );
  }
  if (out) fs.writeFileSync(out, JSON.stringify(results, null, 1));
}
