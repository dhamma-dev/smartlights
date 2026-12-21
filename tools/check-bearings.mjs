// Checks that the camera is followed by the placed lights (bearings.js), and that a dot is read
// on a hint of what it is likely to be (follow.js), on made-up lights: a cone of them, most
// placed in a map that is a little out here and there, a camera moving round it.
//   - dots followed from picture to picture, none of their codes read after the first second;
//   - the phone swung fast: every dot is a new one in every picture, and the camera moving a
//     hand's breadth a second all the while;
//   - the same with as many dots again that are no light (glints), and with the lights blinking,
//     so that a dot's colours rule lights out;
//   - nothing at all in the picture for most of a second, the camera a good step further on
//     when the dots come back;
//   - the camera carried off where it could not have got to: it must be lost, not put somewhere wrong;
//   - the map worked out afresh in the middle of it, of another size and somewhere else (as each
//     working-out is): the camera is followed on from the one into the other;
//   - what each dot is likely to be: a dot near where a light not yet placed should be, that
//     light; a placed light's dot gets no hint, but for one given before its light was placed,
//     which stays;
//   - a dot followed for nine steps of the pattern: read on a right hint, not on a wrong one, and
//     not at all without; one followed for six is not read even on a right hint, and neither is
//     one that shows another light's colours which happen, for those six steps, to be the same as
//     the hinted light's (the image of some other light, lying where this one is looked for).
//
//   node tools/check-bearings.mjs

import { createBearings } from '../public/bearings.js';
import { createFollower } from '../public/follow.js';
import { between } from '../public/weave.js';
import { makePattern } from '../public/pattern.js';

let seed = 11;
const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const noise = (s) => (random() + random() + random() - 1.5) * 2 * s;

const COUNT = 60;
const W = 720;
const H = 1280;
const FOCAL = 0.674 * H;
const RATE = 30;
const HOLD = 130;
const { steps: STEPS, shows } = makePattern(COUNT, 'even');

// The lights: a spiral up a cone 1.5 m tall, neighbours about 10 cm apart. z is up. The map has
// them a few millimetres out, and one in seven not placed at all: put on the wire between its
// neighbours, as the scan's map has such lights.
const lights = [];
for (let i = 0, turn = 0; i < COUNT; i++) {
  const h = 0.05 + (1.4 * i) / (COUNT - 1);
  const r = 0.32 * (1 - h / 1.6) + 0.03;
  lights.push([r * Math.cos(turn), r * Math.sin(turn), h]);
  turn += 0.095 / r;
}
const MISSING = [5, 12, 19, 26, 33, 40, 47, 54];
const map = lights.map((p, i) => (MISSING.includes(i) ? { at: [0, 1, 2].map((c) => (lights[i - 1][c] + lights[i + 1][c]) / 2), seen: 0, how: 'guessed' } : { at: p.map((v) => v + noise(0.004)), seen: 9, how: 'seen' }));
const placed = new Set(map.flatMap((l, i) => (l.how === 'seen' ? [i] : [])));

// The camera at time t (seconds): round the tree at arm's length and a bit, `fast` metres a second
// sideways, looking at it. Returns { C, R, fwd }.
function cameraAt(t, fast = 0.25, from = -1) {
  const a = from + (fast * t) / 1.1;
  const C = [1.1 * Math.sin(a), 1.1 * Math.cos(a), 0.8 + 0.08 * Math.sin(t * 0.9)];
  const aim = [0.05 * Math.sin(t), 0, 0.72 + 0.05 * Math.cos(t * 1.3)];
  const f = aim.map((v, c) => v - C[c]);
  const fl = Math.hypot(...f);
  const fwd = f.map((v) => v / fl);
  const right = [fwd[1], -fwd[0], 0].map((v) => v / Math.hypot(fwd[1], fwd[0]));
  const down = [fwd[1] * right[2] - fwd[2] * right[1], fwd[2] * right[0] - fwd[0] * right[2], fwd[0] * right[1] - fwd[1] * right[0]];
  return { C, fwd, R: [right[0], down[0], fwd[0], right[1], down[1], fwd[1], right[2], down[2], fwd[2]] };
}
// Where a point is in the picture, or null. (A light on the far side of the tree is hidden.)
function seen(p, { C, R }, hide = true) {
  const v = p.map((x, c) => x - C[c]);
  const z = R[2] * v[0] + R[5] * v[1] + R[8] * v[2];
  if (z < 0.1) return null;
  if (hide && p[0] * C[0] + p[1] * C[1] < -0.02) return null;
  const x = (FOCAL * (R[0] * v[0] + R[3] * v[1] + R[6] * v[2])) / z + W / 2;
  const y = (FOCAL * (R[1] * v[0] + R[4] * v[1] + R[7] * v[2])) / z + H / 2;
  return x > 4 && x < W - 4 && y > 4 && y < H - 4 ? [x, y] : null;
}

let failed = 0;
const say = (ok, what, more) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${more}`);
};

// A walk of `seconds`, as bearings sees it. kept: dots keep their numbers from picture to picture
// (else every dot is a new one each time). codedFor: seconds for which the dots' codes are read.
// glints: dots that are no light, to each picture. blink: the lights blink, and a dot's colours
// say which lights it could be. darkFrom, darkTo: nothing in the picture meanwhile. jumpAt: from
// then on the camera is two metres from where it was. anewAt: from then on the map is another,
// a third larger and elsewhere.
function follow(name, { seconds = 12, kept = true, codedFor = 1, glints = 0, blink = false, darkFrom = -1, darkTo = -1, jumpAt = Infinity, anewAt = Infinity, fast = 0.25 }, allow) {
  seed = 11;
  const bearings = createBearings({ width: W, height: H, focal: FOCAL });
  let next = 1000;
  const colours = new Map(); // dot -> [[step, colour]] of late
  const could = blink ? (id, light) => (colours.get(id) || []).every(([k, colour]) => shows[light][k % STEPS] === colour) : undefined;
  let found = 0, wrong = 0, lostAfterJump = true, pictures = 0, worst = 0, sought = 0, after = null;
  const misses = [];
  const SIZE = 1.3;
  const SHIFT = [0.4, -0.2, 0.1];
  const other = map.map((l) => ({ ...l, at: l.at.map((v, c) => SIZE * v + SHIFT[c]) }));
  let now = map;
  for (let n = 0; n < seconds * RATE; n++) {
    const t = n / RATE;
    if (t >= anewAt && now === map) {
      bearings.remapped(between(map, other));
      now = other;
    }
    const cam = t >= jumpAt ? cameraAt(t, fast, 1.2) : cameraAt(t, fast);
    const k = Math.floor((t * 1000) / HOLD);
    const live = [];
    if (!(t >= darkFrom && t < darkTo)) {
      lights.forEach((p, i) => {
        const at = seen(p, cam);
        if (!at) return;
        const id = kept ? i : next++;
        if (blink) colours.set(id, [...(kept ? colours.get(id) || [] : []).slice(-12), [k, shows[i][k % STEPS]]]);
        live.push({ id, x: at[0] + noise(0.6), y: at[1] + noise(0.6), light: t < codedFor ? i : null, hinted: false });
      });
      for (let g = 0; g < glints; g++) {
        const id = next++;
        if (blink) colours.set(id, [[k, random() < 0.5 ? 1 : -1]]);
        live.push({ id, x: 40 + random() * (W - 80), y: 200 + random() * (H - 400), light: null, hinted: false });
      }
    }
    const spot = bearings.picture(t * 1000, cam.R, live, now, placed, could);
    if (t < codedFor) continue;
    pictures++;
    if (!spot?.fresh) {
      continue;
    }
    const miss = Math.hypot(...spot.at.map((v, c) => (now === map ? v : (v - SHIFT[c]) / SIZE) - cam.C[c])) * 100;
    if (t >= jumpAt) lostAfterJump = false;
    found++;
    if (spot.sought) sought++;
    misses.push(miss);
    worst = Math.max(worst, miss);
    if (miss > 5) wrong++;
    if (t >= darkTo && darkTo > 0 && after === null) after = t - darkTo;
  }
  const typical = misses.sort((a, b) => a - b)[misses.length >> 1] ?? NaN;
  const share = found / pictures;
  const ok = wrong === 0 && (allow.lost ? lostAfterJump && share <= allow.share : share >= allow.share) && (allow.after === undefined || (after !== null && after <= allow.after));
  say(ok, name, `the camera's spot found in ${Math.round(100 * share)}% of pictures (${sought} by looking for it), typically ${typical.toFixed(1)} cm off, at worst ${worst.toFixed(1)}; ${wrong} more than 5 cm off${after !== null ? `; found again ${after.toFixed(2)} s after the dots came back` : ''}`);
}

follow('dots followed, no codes read after the first second', {}, { share: 0.99 });
follow('every dot a new one in every picture', { kept: false }, { share: 0.97 });
follow('every dot a new one, and as many glints as lights', { kept: false, glints: 25 }, { share: 0.9 });
follow('the same, the lights blinking', { kept: false, glints: 25, blink: true }, { share: 0.95 });
follow('nothing in the picture for 0.7 s, the camera 18 cm on', { kept: false, darkFrom: 5, darkTo: 5.7 }, { share: 0.9, after: 0.2 });
follow('the camera carried two metres off in an instant', { kept: false, seconds: 8, jumpAt: 4 }, { lost: true, share: 0.5 });
follow('the map worked out afresh half-way, larger and elsewhere', { kept: false, seconds: 8, anewAt: 4 }, { share: 0.97 });

// What each dot is likely to be.
{
  seed = 11;
  const bearings = createBearings({ width: W, height: H, focal: FOCAL });
  let cam = null;
  let live = [];
  const look = (n, lightsNow, placedNow) => {
    cam = cameraAt(n / RATE, 0.25, -0.4);
    live = lights.flatMap((p, i) => {
      const at = seen(p, cam);
      return at ? [{ id: i, x: at[0] + noise(0.6), y: at[1] + noise(0.6), light: n < 30 ? i : null, hinted: false }] : [];
    });
    const spot = bearings.picture((n * 1000) / RATE, cam.R, live, lightsNow, placedNow);
    return new Map((spot?.hints ?? []).map(([id, light, others]) => [id, { light, others }]));
  };
  let hints = null;
  for (let n = 0; n < 45; n++) hints = look(n, map, placed);
  const before = hints;
  const said = (h, i) => h.get(i)?.light ?? null;
  const shown = live.map((d) => d.id);
  const sought = shown.filter((i) => MISSING.includes(i));
  const right = sought.filter((i) => said(before, i) === i);
  // (A placed light's dot that lies by a light not placed may be said to be that one: it is
  // only likely, and the dot's colours will say no. None may be said to be a placed light.)
  const asPlaced = shown.filter((i) => said(before, i) !== null && !MISSING.includes(said(before, i)));
  const others = shown.filter((i) => !MISSING.includes(i) && said(before, i) !== null);
  const beside = right.every((i) => [i - 1, i + 1].every((o) => !seen(map[o].at, cam, false) || before.get(i).others.includes(o)));
  // Then the map is worked out again, and has every light placed.
  const full = map.map((l, i) => (MISSING.includes(i) ? { at: lights[i].map((v) => v + noise(0.004)), seen: 9, how: 'seen' } : l));
  const all = new Set(full.map((_, i) => i));
  for (let n = 45; n < 50; n++) hints = look(n, full, all);
  const still = live.map((d) => d.id);
  const kept = right.filter((i) => still.includes(i) && said(hints, i) === i);
  const dropped = right.filter((i) => still.includes(i) && said(hints, i) !== i);
  const fresh = still.filter((i) => said(hints, i) !== null && said(hints, i) !== said(before, i));
  say(sought.length >= 3 && right.length >= 0.75 * sought.length && !asPlaced.length && others.length <= 2 && beside && kept.length >= 3 && !dropped.length && !fresh.length, 'what each dot is likely to be', `of ${shown.length} dots, ${sought.length} are of lights not placed: ${right.length} of them said to be their own light; ${asPlaced.length} dots said to be a placed light, ${others.length} of the placed lights' dots to be a light not placed; neighbours on the wire ${beside ? 'are' : 'ARE NOT'} among the lights to rule out; every light then placed, ${kept.length} of the right hints stay, ${dropped.length} are withdrawn, ${fresh.length} new ones are given`);
}

// A dot read on a hint. Twenty lights blink where they stand for ten seconds; then a dot comes up
// and is followed for a few steps of the pattern, showing the colours of the light `as`.
{
  const LATE = 40; // the light whose dot comes up late
  const reading = (said, { lasting = 9.4, as = LATE } = {}) => {
    seed = 11;
    const follower = createFollower({ width: W, height: H, focal: FOCAL, count: COUNT, hold: HOLD, code: 'even' });
    const sentAt = [];
    for (let k = 0; k * HOLD < 12000; k++) {
      sentAt.push(k * HOLD);
      follower.step(k, sentAt[k]);
    }
    const colour = (i, time) => {
      const k = Math.floor((time - 80) / HOLD);
      return k < 0 ? 0 : shows[i][k % STEPS] > 0 ? 120 : -120;
    };
    const R = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    let id = null;
    let readAt = null;
    for (let n = 0; n < 12 * RATE; n++) {
      const time = 200 + (n * 1000) / RATE;
      const dots = [];
      for (let i = 0; i < 20; i++) dots.push([60 + 30 * i, 300 + 37 * (i % 7), 22, colour(i, time), 0.9]);
      const from = 10000;
      const until = from + lasting * HOLD;
      if (time >= from && time < until) dots.push([400, 900, 22, colour(as, time), 0.9]);
      const live = follower.picture(time, R, dots);
      const late = live.find((d) => Math.abs(d.x - 400) < 3 && Math.abs(d.y - 900) < 3);
      if (late && id === null) id = late.id;
      if (id !== null && said) follower.hint(id, said.light, said.others);
      if (n % 8 === 7) {
        follower.read(false);
        if (id !== null && readAt === null && follower.tracks[id].light !== null) readAt = (time - from) / HOLD;
      }
    }
    follower.read();
    return { light: follower.tracks[id]?.light ?? null, hinted: !!follower.tracks[id]?.parts?.hinted, readAt, LATE };
  };
  const none = reading(null);
  const right = reading({ light: LATE, others: [39, 41, 12] });
  const wrong = reading({ light: 41, others: [39, 40] });
  say(none.light === null && right.light === LATE && right.hinted && wrong.light === null, 'a dot followed for nine steps of the pattern', `with no hint read as ${none.light === null ? 'nothing' : `light ${none.light}`}; hinted rightly, as light ${right.light} after ${right.readAt?.toFixed(1)} steps; hinted as its neighbour, as ${wrong.light === null ? 'nothing' : `light ${wrong.light}`}`);
  // Six steps are too few to go by, whatever the hint: a hundred lights hold several that show
  // the same six. One such light's image, lying where the hinted light is looked for, must not
  // be taken for it. (The steps the dot is seen through: those from 10 seconds in. Two lights
  // that show the same through all of them are found, and the one is hinted as the other.)
  const first = Math.floor((10000 - 80) / HOLD);
  const alike = (i, j) => [0, 1, 2, 3, 4, 5, 6].every((k) => shows[i][(first + k) % STEPS] === shows[j][(first + k) % STEPS]);
  let twins = null;
  for (let i = 20; i < COUNT && !twins; i++) for (let j = 20; j < COUNT && !twins; j++) if (i !== j && Math.abs(i - j) > 1 && alike(i, j)) twins = [i, j];
  const brief = reading({ light: LATE, others: [39, 41, 12] }, { lasting: 6.4 });
  const image = twins && reading({ light: twins[0], others: [twins[0] - 1, twins[0] + 1] }, { lasting: 6.4, as: twins[1] });
  say(brief.light === null && image && image.light === null, 'a dot followed for six steps of the pattern', `hinted rightly, read as ${brief.light === null ? 'nothing' : `light ${brief.light}`}; ` +
    (image ? `showing the colours of light ${twins[1]}, which are those of light ${twins[0]} for these six steps, and hinted as light ${twins[0]}: read as ${image.light === null ? 'nothing' : `light ${image.light}`}` : 'no two lights show the same in these six steps, so an image could not be tried'));
}

console.log(failed ? `${failed} FAILED` : 'all ok');
process.exit(failed ? 1 : 0);
