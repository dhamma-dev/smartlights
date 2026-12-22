// Checks the new scan from dots to map (follow.js, place.js, weave.js) on made-up lights: a cone
// of lights blinking their codes, filmed on a walk half-way round, with the troubles of a real
// room put in: glints beside some bulbs, the whole tree mirrored in a window behind it, white
// dots that are no light at all, and then, a case each:
//   - a stretch in the middle of the walk where the camera swings away and every dot is lost;
//   - the walker standing in one spot for a while, swaying a little, with some lights in view
//     only then (so that there is next to nothing to tell how far off they are);
//   - bulbs so close in the picture that a red one beside a blue one mostly films blue;
//   - among the lights seen only while standing, one whose dot fits no one place (followed across
//     a swap, say), with a second dot of the same light after it;
//   - two seconds in which the phone's turning is given wrongly, and two more in which only one
//     light is seen in each picture: nothing fixes the camera's spot in those pictures, and it
//     must be left out, not put somewhere absurd;
//   - the walk ending with the phone held close to two lights not seen before, a few placed ones
//     in view beside them;
//   - a sunny afternoon and a walker in a hurry: the tree looked at from six spots for a few
//     seconds each, the camera swung away in between, and round every bulb four glints of the
//     sun that take its colour and slide as the camera moves, so that most coloured dots are no
//     fixed thing at all.
// And one that is no walk: the phone held in one place and turned across the tree and back.
// Nothing can then be placed; the lights are to come out as seen from there (`weaveStill`),
// upright and the right way round, and a real walk is never to be taken for that.
//
// All of it is gone through with each of the two blink patterns (pattern.js): the one the lights
// blink now, and the one the first walks were filmed with, whose recordings are still gone through.
//
//   node tools/check-newscan.mjs        everything, the four paces side by side: about 20 seconds
//   node tools/check-newscan.mjs 3      only the third of them

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makePattern } from '../public/pattern.js';
import { createFollower } from '../public/follow.js';
import { weave, weaveStill, asLayout, keepPlaced } from '../public/weave.js';
import { standing } from '../public/place.js';

let seed = 7;
const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const noise = (s) => (random() + random() + random() - 1.5) * 2 * s;

const COUNT = 60;
const W = 720;
const H = 1280;
const FOCAL = 0.674 * H;
let HOLD = 130; // milliseconds a step is shown
let RATE = 30; // pictures a second
const SHOWN_AFTER = 80; // milliseconds from a step being sent to the camera showing it
const CHANGING = 12; // and for this long before that, a picture shows the light without a colour (it is changing)
let CODE = 'even';
let STEPS = 0;
let shows = [];

// The lights: a spiral up a cone 1.5 m tall, neighbours about 10 cm apart. z is up.
const lights = [];
for (let i = 0, turn = 0; i < COUNT; i++) {
  const h = 0.05 + (1.4 * i) / (COUNT - 1);
  const r = 0.32 * (1 - h / 1.6) + 0.03;
  lights.push([r * Math.cos(turn), r * Math.sin(turn), h]);
  turn += 0.095 / r;
}
const glints = lights.map((p, i) => (i % 4 === 1 ? [p[0] + 0.03, p[1] - 0.02, p[2] + 0.025] : null));
const GLASS = -0.7; // a window: the plane y = GLASS, behind the tree
const mirrored = lights.map((p) => [p[0], 2 * GLASS - p[1], p[2]]);
const strays = Array.from({ length: 8 }, (_, k) => [2.5 * Math.cos(k), -3, 0.4 + 0.2 * k]);
// Glints of the sun on whatever is glossy near a bulb: each a few centimetres from it, and
// sliding its own way, as far as the camera moves sideways. [where from the bulb, which way it slides]
const part = (n) => ((Math.sin(n * 12.9898) * 43758.5453) % 1 + 1) % 1; // (not `random`, which the walks draw on)
const sunGlints = lights.map((_, i) => [0, 1, 2, 3].map((g) => {
  const n = 10 * i + 3 * g;
  const out = [part(n) - 0.5, part(n + 1) - 0.5, part(n + 2) - 0.5];
  const way = [part(n + 5) - 0.5, part(n + 6) - 0.5, part(n + 7) - 0.5];
  const [ol, wl] = [Math.hypot(...out), Math.hypot(...way)];
  return [out.map((v) => (v / ol) * (0.02 + 0.02 * part(n + 4))), way.map((v) => v / wl)];
}));
const SLIDE = 1;

function colourAt(i, time, sentAt) {
  let k = -1;
  for (let s = 0; s < sentAt.length && sentAt[s] + SHOWN_AFTER <= time; s++) k = s;
  if (k < 0) return 0;
  // Caught changing to another colour: neither the one nor the other.
  if (k + 1 < sentAt.length && sentAt[k + 1] + SHOWN_AFTER - time < CHANGING && shows[i][k % STEPS] !== shows[i][(k + 1) % STEPS]) return 0;
  return shows[i][k % STEPS] > 0 ? 120 : -120;
}

function walk({ seconds = 40, blindFrom = -1, blindTo = -1, stillFrom = -1, stillTo = -1, onlyThen = [], narrow = null, drowned = [], shakenFrom = -1, shakenTo = -1, looks = 0, sunny = false, spot = false }) {
  const partner = new Map(drowned.flatMap(([a, b]) => [[a, b], [b, a]]));
  const stood = Math.max(0, stillTo - stillFrom);
  seed = 7;
  const follower = createFollower({ width: W, height: H, focal: FOCAL, count: COUNT, hold: HOLD, code: CODE });
  const sentAt = [];
  for (let k = 0; k * HOLD < seconds * 1000 + 500; k++) {
    sentAt.push(k * HOLD + noise(4));
    follower.step(k, sentAt[k]);
  }
  const cameras = [];
  for (let n = 0; n < seconds * RATE; n++) {
    const time = 200 + (n * 1000) / RATE;
    const t = time / 1000;
    // Round the front of the tree, from one side of the window to the other; for a while, perhaps,
    // standing in one spot and swaying a few centimetres from side to side.
    const standing = t >= stillFrom && t < stillTo;
    const walked = t < stillFrom ? t : standing ? stillFrom : t - stood;
    let a = ((-100 + (200 * walked) / (seconds - stood)) * Math.PI) / 180;
    let sway = standing ? 0.035 * Math.sin((2 * Math.PI * (t - stillFrom)) / 4) : 0;
    let away = false; // the camera swung away, on the way from one spot to the next
    if (looks) {
      // From `looks` spots instead, a few seconds at each, moving a hand's breadth from side to
      // side there; the last second and a half of each is the way to the next.
      const each = seconds / looks;
      const look = Math.min(looks - 1, Math.floor(t / each));
      const into = t - look * each;
      const spot = (j) => ((-100 + (200 * (j + 0.5)) / looks) * Math.PI) / 180;
      away = into >= each - 1.5 && look < looks - 1;
      a = spot(look) + (away ? ((into - (each - 1.5)) / 1.5) * (spot(look + 1) - spot(look)) : 0);
      sway = away ? 0 : 0.06 * Math.sin((2 * Math.PI * into) / 5);
    }
    let C = [1.15 * Math.sin(a) + sway * Math.cos(a), 1.15 * Math.cos(a) - sway * Math.sin(a), 0.8 + 0.1 * Math.sin(walked * 0.7)];
    let aim = [0.05 * Math.sin(t), 0, 0.72 + 0.05 * Math.cos(t * 1.3)];
    if (spot) {
      // In one place instead, in front of the tree: the hand moves the phone a centimetre or so,
      // and turns it across the tree and back, and up and down it, so that lights leave the
      // picture and come back into it.
      C = [0.01 * Math.sin(t * 2.1), 1.15 + 0.01 * Math.sin(t * 1.7 + 1), 0.8 + 0.01 * Math.sin(t * 2.6 + 2)];
      aim = [0.3 * Math.sin((2 * Math.PI * t) / 9), 0, 0.72 + 0.2 * Math.sin((2 * Math.PI * t) / 13)];
    }
    const f = aim.map((v, c) => v - C[c]);
    const fl = Math.hypot(...f);
    const fwd = f.map((v) => v / fl);
    const right = [fwd[1], -fwd[0], 0].map((v) => v / Math.hypot(fwd[1], fwd[0]));
    const down = [fwd[1] * right[2] - fwd[2] * right[1], fwd[2] * right[0] - fwd[0] * right[2], fwd[0] * right[1] - fwd[1] * right[0]];
    const R = [right[0], down[0], fwd[0], right[1], down[1], fwd[1], right[2], down[2], fwd[2]];
    cameras.push(C);
    const dots = [];
    const see = (p, colour, size = 22) => {
      const v = p.map((x, c) => x - C[c]);
      const z = v[0] * fwd[0] + v[1] * fwd[1] + v[2] * fwd[2];
      if (z < 0.1) return;
      const x = (FOCAL * (v[0] * right[0] + v[1] * right[1] + v[2] * right[2])) / z + W / 2 + noise(0.6);
      const y = (FOCAL * (v[0] * down[0] + v[1] * down[1] + v[2] * down[2])) / z + H / 2 + noise(0.6);
      if (x > 4 && x < W - 4 && y > 4 && y < H - 4) dots.push([x, y, size, colour, colour ? 0.9 : 0.05]);
    };
    if (!(t >= blindFrom && t < blindTo) && !away) {
      lights.forEach((p, i) => {
        if (onlyThen.includes(i) && !standing) return;
        if (narrow && standing && !narrow.includes(i) && !onlyThen.includes(i)) return; // (held close: little else is in the picture)
        let colour = colourAt(i, time, sentAt);
        // Blue films stronger than red: a red bulb with a blue one against it comes out blue for
        // most of such steps, or of no colour, and only now and then red.
        if (partner.has(i) && colour > 0 && colourAt(partner.get(i), time, sentAt) < 0) {
          const chance = ((i * 7919 + Math.floor((time - SHOWN_AFTER) / HOLD) * 104729) % 1000) / 1000; // the same all through a step
          colour = chance < 0.6 ? -120 : chance < 0.9 ? 0 : colour;
        }
        if (random() > 0.04) see(p, colour); // now and then a bulb is missed
        if (glints[i]) see(glints[i], colour, 9);
        if (sunny) for (const [out, way] of sunGlints[i]) see(p.map((v, c) => v + out[c] + SLIDE * sway * way[c]), colour, 9);
        see(mirrored[i], colour, 12);
      });
      strays.forEach((p) => see(p, 0, 30));
    }
    // The turning as the phone gives it: for a while, perhaps, some twenty degrees out, and
    // differently in every picture.
    let given = R;
    if (t >= shakenFrom && t < shakenTo) {
      const by = 0.35 * (random() < 0.5 ? -1 : 1) + noise(0.1);
      const [c, sn] = [Math.cos(by), Math.sin(by)]; // about the upright
      given = [c * R[0] - sn * R[3], c * R[1] - sn * R[4], c * R[2] - sn * R[5], sn * R[0] + c * R[3], sn * R[1] + c * R[4], sn * R[2] + c * R[5], R[6], R[7], R[8]];
    }
    follower.picture(time, given, dots);
  }
  return { follower, cameras };
}

// Adds to a job two dots that blinked one light's code while the walker stood still: the first,
// with the more sightings, looking now at one spot and now at another four degrees from it (so
// that no one place fits it), the second looking steadily at the light.
function withMisfit(job, cameras, { light, from, to }) {
  const during = job.pictures.map((n, k) => [k, 0.2 + n / RATE]).filter(([, t]) => t >= from && t < to).map(([k]) => k);
  const ids = [9e6, 9e6 + 1];
  const look = (k, at) => {
    const C = cameras[job.pictures[k]];
    const R = job.turning[k];
    const v = at.map((x, c) => x - C[c]);
    const far = Math.hypot(...v);
    return [0, 1, 2].map((c) => (R[c] * v[0] + R[3 + c] * v[1] + R[6 + c] * v[2]) / far); // into the camera's own frame
  };
  const P = lights[light];
  const [beside, other] = [1, -1].map((side) => [P[0] + side * 0.012, P[1] + side * 0.012, P[2] + side * 0.012]); // two degrees apart
  const sightings = [...job.sightings];
  during.forEach((k, n) => sightings.push([k, ids[0], ...look(k, n % 2 ? beside : other)]));
  during.filter((_, n) => n % 3 === 0).forEach((k) => sightings.push([k, ids[1], ...look(k, P)]));
  return { ...job, sightings, lightOf: new Map([...job.lightOf, [ids[0], light], [ids[1], light]]), sizeOf: new Map([...job.sizeOf, [ids[0], 22], [ids[1], 22]]) };
}

// Pairs of lights whose patterns differ at many steps: those are the ones that spoil each other most.
function unlikePairs() {
  const unlike = [];
  for (let a = 0; a < COUNT && unlike.length < 4; a++) {
    if (unlike.flat().includes(a)) continue;
    for (let b = a + 1; b < COUNT; b++) {
      let differ = 0;
      for (let s = 0; s < STEPS; s++) differ += shows[a][s] !== shows[b][s];
      if (differ >= 0.55 * STEPS && !unlike.flat().includes(b)) {
        unlike.push([a, b]);
        break;
      }
    }
  }
  return unlike;
}

let failed = false;
// Each pattern at the ordinary pace, and the one in use with the camera at 60 pictures a second
// and shorter steps ("Faster": five pictures to a step; and four, which is tighter than it uses).
const PACES = [['even', 30, 130], ['paired', 30, 130], ['even', 60, 83], ['even', 60, 66]];
const only = Number(process.argv[2]) || 0;
if (!only) {
  // Each in a program of its own, all at once; what they say is told in order.
  const said = await Promise.all(PACES.map((_, n) => new Promise((done) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), String(n + 1)]);
    let text = '';
    for (const out of [child.stdout, child.stderr]) out.on('data', (d) => (text += d));
    child.on('close', (exit) => done({ text, exit }));
  })));
  for (const { text } of said) process.stdout.write(text);
  process.exit(said.some(({ exit }) => exit !== 0) ? 1 : 0);
}
for (const [n, [code, rate, hold]] of PACES.entries()) {
if (n + 1 > only) break;
const passing = n + 1 < only; // (the walks before are made too, only to use up the same chances)
CODE = code;
RATE = rate;
HOLD = hold;
({ steps: STEPS, shows } = makePattern(COUNT, CODE));
const unlike = unlikePairs();
if (!passing) console.log(`the "${CODE}" pattern, ${STEPS} steps a round, ${RATE} pictures a second, steps of ${HOLD} ms:`);
for (const [label, options, least, allow = {}] of [
  // (A light or two may come out on its glint, 4 cm from the bulb, where the bulb's own dot was
  // swapped with others too often to be read: hence "worst under 5".)
  ['one walk half-way round', {}, 57],
  ['the same, with three seconds in the middle when every dot is lost', { blindFrom: 19, blindTo: 22 }, 57],
  ['the same, standing still for ten seconds, with six lights in view only then', { seconds: 50, stillFrom: 18, stillTo: 28, onlyThen: [8, 9, 23, 24, 40, 41] }, 59],
  ['the same, with four pairs of bulbs where red beside blue films blue', { drowned: unlike }, 59],
  // (No picture of that last stand shows a point that was followed into it, and the camera moves
  // too little there for the stand to be worked out on its own: the camera's spots in it come
  // from the placed lights it shows. Without that step the six are not placed at all.)
  ['a walk that ends standing still, every dot having been lost just before, with six lights in view only then', { seconds: 38, blindFrom: 26.5, blindTo: 28, stillFrom: 28, stillTo: 38, onlyThen: [8, 9, 23, 24, 40, 41] }, 59],
  // (Held close to a light, the camera shows a handful of others and hardly moves: too few to
  // tie that look to the walk, too little movement to work it out by itself. What it shows for
  // the first time is placed from the camera's spots as the placed lights in view give them.
  // Without that the two are not placed at all. From so little movement they are not placed
  // as well as the rest: hence the allowance. And with seven lights in the picture for ten
  // seconds, how well the pictures keep time with the pattern is a rougher figure.)
  ['a walk that ends held close to two lights seen only then, five placed ones in view with them', { seconds: 38, blindFrom: 26.5, blindTo: 28, stillFrom: 28, stillTo: 38, onlyThen: [23, 24], narrow: [20, 21, 22, 25, 26] }, 59, { worst: 8, fit: 0.7 }],
  ['standing still again, with a dot among those seen only then that fits no one place', { seconds: 50, stillFrom: 18, stillTo: 28, onlyThen: [8, 9, 23, 24, 40, 41], misfit: { light: 23, from: 18, to: 28 } }, 59],
  ['one walk, with two seconds of the phone\'s turning given wrongly, and two with one light to a picture', { shakenFrom: 21, shakenTo: 23, thin: { from: 30, to: 32 } }, 57],
  // (With the glints left in the solve, as they were until they were looked for, the lights
  // come out some 0.17 cm off here: so less is allowed than elsewhere. One picture's camera
  // spot may be further out: most of what that picture shows of each light is its glints.)
  ['six short looks with the camera swung away between them, and four sliding glints of the sun to every bulb', { seconds: 48, looks: 6, sunny: true }, 57, { typical: 0.12, spot: 2 }],
]) {
  const { follower, cameras } = walk(options);
  if (passing) continue;
  const read = follower.read();
  let job = follower.sightings((4 * RATE) / 30);
  if (options.misfit) job = withMisfit(job, cameras, options.misfit);
  if (options.thin) {
    // Of every other picture in that stretch, only the first sighting is kept. (The pictures
    // between keep the walk in one piece, so those thin ones are still in the solve.)
    const had = new Set();
    job = { ...job, sightings: job.sightings.filter(([k]) => {
      const t = 0.2 + job.pictures[k] / RATE;
      if (t < options.thin.from || t >= options.thin.to || k % 2) return true;
      return !had.has(k) && !!had.add(k);
    }) };
  }
  const began = performance.now();
  let made = null;
  try {
    made = weave(job.sightings, job.turning, job.lightOf, { count: COUNT, sizeOf: job.sizeOf });
  } catch (err) {
    console.log(`FAIL ${label}: the weaving broke down: ${String(err?.stack ?? err).split('\n').slice(0, 3).join(' ')}`);
    failed = true;
    continue;
  }
  const ms = Math.round(performance.now() - began);
  if (!made) {
    console.log(`FAIL ${label}: no map`);
    failed = true;
    continue;
  }
  // A walk is not one spot: it must never come out as the flat map of someone who stood still.
  if (weaveStill(job.sightings, job.turning, job.lightOf, { count: COUNT, sizeOf: job.sizeOf })) {
    console.log(`FAIL ${label}: taken for a scan from one spot`);
    failed = true;
    continue;
  }
  // The answer has the world's directions already: only its size and its origin are its own.
  const placed = made.lights.map((l, i) => (l.how === 'seen' ? i : -1)).filter((i) => i >= 0);
  const mean = (list) => [0, 1, 2].map((c) => list.reduce((s, p) => s + p[c], 0) / list.length);
  const fit = (ids) => {
    const ma = mean(ids.map((i) => made.lights[i].at));
    const mb = mean(ids.map((i) => lights[i]));
    let up = 0;
    let down = 0;
    for (const i of ids) for (let c = 0; c < 3; c++) (up += (made.lights[i].at[c] - ma[c]) * (lights[i][c] - mb[c])), (down += (made.lights[i].at[c] - ma[c]) ** 2);
    const size = up / down;
    return (p) => p.map((v, c) => size * (v - ma[c]) + mb[c]);
  };
  let to = fit(placed);
  const off = (i) => 100 * Math.hypot(...to(made.lights[i].at).map((v, c) => v - lights[i][c]));
  to = fit(placed.filter((i) => off(i) < 5)); // without any that sit on a glint or in the window
  const errors = placed.map(off).sort((a, b) => a - b);
  const typical = errors[errors.length >> 1];
  const worst = errors[errors.length - 1];
  const cams = [...made.cameras].map(([k, c]) => 100 * Math.hypot(...to(c).map((v, j) => v - cameras[job.pictures[k]][j]))).sort((a, b) => a - b);
  // The camera's spot from the finished map and one picture's sightings, as the live drawing does it.
  const layout = asLayout(made);
  const perPicture = new Map();
  for (const s of job.sightings) perPicture.set(s[0], (perPicture.get(s[0]) || 0) + 1);
  const k = [...perPicture].sort((a, b) => b[1] - a[1])[0][0]; // the picture with the most in it
  const mine = job.sightings.filter((s) => s[0] === k && made.lights[job.lightOf.get(s[1])].how === 'seen');
  const R = job.turning[k];
  const spot = standing(mine.map((s) => made.lights[job.lightOf.get(s[1])].at), mine.map((s) => [0, 3, 6].map((r) => R[r] * s[2] + R[r + 1] * s[3] + R[r + 2] * s[4])));
  const spotOff = spot ? 100 * Math.hypot(...to(spot.at).map((v, j) => v - cameras[job.pictures[k]][j])) : Infinity;
  // No camera may be put somewhere absurd: lines of sight are afterwards drawn from them.
  const worstCam = cams[cams.length - 1];
  const ok = read.fit > (allow.fit ?? 0.9) && read.lights >= least && placed.length >= least && typical < (allow.typical ?? 0.3) && worst < (allow.worst ?? 5) && cams[cams.length >> 1] < 0.5 && worstCam < 25 && spotOff < (allow.spot ?? 1) && layout.points.length === COUNT && made.joined === made.parts;
  if (!ok) failed = true;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: codes read for ${read.lights} of ${COUNT} lights (clock fit ${read.fit.toFixed(2)}, ${read.lag} ms), ${placed.length} placed in ${made.parts} part(s), ` +
    `typically ${typical.toFixed(2)} cm off, worst ${worst.toFixed(1)}; camera typically ${cams[cams.length >> 1].toFixed(2)} cm off (worst ${worstCam.toFixed(1)}), one picture's spot ${spotOff.toFixed(2)}; ${job.sightings.length} sightings, ${ms} ms`);
}
// From one spot.
{
  const label = 'the phone held in one place and turned across the tree and back, for 30 seconds';
  const { follower, cameras } = walk({ seconds: 30, spot: true });
  if (passing) continue;
  const read = follower.read();
  const job = follower.sightings((4 * RATE) / 30);
  let placed = 0;
  try {
    placed = weave(job.sightings, job.turning, job.lightOf, { count: COUNT, sizeOf: job.sizeOf })?.seen ?? 0;
  } catch {
    placed = 0;
  }
  const began = performance.now();
  const made = weaveStill(job.sightings, job.turning, job.lightOf, { count: COUNT, sizeOf: job.sizeOf });
  const ms = Math.round(performance.now() - began);
  if (!made) {
    console.log(`FAIL ${label}: no map of the lights as seen from there`);
    failed = true;
  } else {
    // Which way each light really lies from the spot, and where a picture taken there, level
    // and aimed at the middle of the lights, would show it: to the right (a) and up (b).
    const C = [0, 1.15, 0.8];
    const unit = (v) => v.map((x) => x / Math.hypot(...v));
    const truly = lights.map((p) => unit(p.map((x, c) => x - C[c])));
    const seen = made.lights.flatMap((l, i) => (l.how === 'seen' ? [i] : []));
    const angle = (a, b) => (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;
    // The sheet is one unit from the camera, so the angle between any two lights on it, seen
    // from the camera, is to be the angle between them in the room.
    const out = [];
    for (const i of seen) {
      const mine = [];
      for (const j of seen) if (j !== i) mine.push(Math.abs(angle(unit(made.lights[i].at), unit(made.lights[j].at)) - angle(truly[i], truly[j])));
      out.push(mine.sort((x, y) => x - y)[mine.length >> 1]);
    }
    out.sort((x, y) => x - y);
    const layout = asLayout(made);
    const m = unit([0, 1, 2].map((c) => seen.reduce((sum, i) => sum + truly[i][c], 0)));
    const right = unit([m[1], -m[0], 0]);
    const up = [right[1] * m[2] - right[2] * m[1], right[2] * m[0] - right[0] * m[2], right[0] * m[1] - right[1] * m[0]];
    const along = (list, axis, c) => {
      // How well the layout's x (or y) goes with the picture's right (or up): 1 is exactly.
      const a = list.map((i) => (truly[i][0] * axis[0] + truly[i][1] * axis[1] + truly[i][2] * axis[2]) / (truly[i][0] * m[0] + truly[i][1] * m[1] + truly[i][2] * m[2]));
      const b = list.map((i) => layout.points[i][c]);
      const [ma, mb] = [a, b].map((v) => v.reduce((x, y) => x + y, 0) / v.length);
      let [ab, aa, bb] = [0, 0, 0];
      a.forEach((v, n) => ((ab += (v - ma) * (b[n] - mb)), (aa += (v - ma) ** 2), (bb += (b[n] - mb) ** 2)));
      return ab / Math.sqrt(aa * bb);
    };
    const [acrossFit, upFit] = [along(seen, right, 0), along(seen, up, 1)];
    const deep = Math.max(...layout.points.map((p) => p[2])) - Math.min(...layout.points.map((p) => p[2])); // flat: all at one depth
    const typical = out[out.length >> 1];
    const worst = out[out.length - 1];
    // (A light or two may come out on its glint, a degree and a half from the bulb.)
    const ok = read.lights >= 57 && placed < 10 && seen.length >= 57 && typical < 0.3 && worst < 2.5 && acrossFit > 0.995 && upFit > 0.995 && deep < 1e-9 && layout.points.length === COUNT;
    if (!ok) failed = true;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: codes read for ${read.lights} of ${COUNT} lights, ${placed} placed (none can be, from one spot); as seen from there ${seen.length} are laid out flat, ` +
      `typically ${typical.toFixed(2)} degrees from where they lie, worst ${worst.toFixed(1)}; the right way round (${acrossFit.toFixed(3)}) and up (${upFit.toFixed(3)}); the dots swayed ${made.still.sway} degrees; ${job.sightings.length} sightings, ${ms} ms`);
  }
}
}
// A light that an earlier map of the walk had placed and a later one has not keeps its place
// (keepPlaced): here the later map is the lights themselves, three of them only guessed, and
// the earlier one the same lights at another size and origin, with one of the three put where
// the wire to its neighbours could not reach, and two of the others moved 20 cm (lights do come
// out wrong in a map made during the walk; they must not spoil how the two maps are laid together).
if (only === PACES.length) {
  const at = (p) => [0.5 * p[0] + 3, 0.5 * p[1] - 1, 0.5 * p[2] + 2];
  const before = lights.map((p, i) => ({ at: i === 31 ? at([p[0] + 0.3, p[1], p[2]]) : i === 5 || i === 44 ? at([p[0], p[1] + 0.2, p[2]]) : at(p), seen: 9, how: i === 50 ? 'guessed' : 'seen' }));
  const after = lights.map((p, i) => ({ at: [10, 11, 31, 50].includes(i) ? [0, 0, 0] : p, seen: 9, how: [10, 11, 31, 50].includes(i) ? 'guessed' : 'seen' }));
  const gaps = lights.slice(1).map((p, i) => Math.hypot(...p.map((v, c) => v - lights[i][c]))).sort((a, b) => a - b);
  const kept = keepPlaced(before, after, { wire: 1.4 * gaps[gaps.length >> 1] });
  const off = (i) => 100 * Math.hypot(...kept[i].at.map((v, c) => v - lights[i][c]));
  const ok = kept[10].how === 'kept' && kept[11].how === 'kept' && off(10) < 0.1 && off(11) < 0.1 && kept[31].how === 'guessed' && kept[50].how === 'guessed' && kept.filter((l) => l.how === 'seen').length === COUNT - 4 && keepPlaced(null, after) === after;
  if (!ok) failed = true;
  console.log(`${ok ? 'ok  ' : 'FAIL'} lights placed in an earlier map of the walk and not in a later one keep their place: two kept, ${off(10).toFixed(2)} and ${off(11).toFixed(2)} cm off; one the wire does not allow is ${kept[31].how}, one never placed is ${kept[50].how}`);
}
process.exit(failed ? 1 : 0);
