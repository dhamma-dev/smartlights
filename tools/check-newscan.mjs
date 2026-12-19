// Checks the new scan from dots to map (follow.js, place.js, weave.js) on made-up lights: a cone
// of lights blinking their codes, filmed on a walk half-way round, with the troubles of a real
// room put in: glints beside some bulbs, the whole tree mirrored in a window behind it, white
// dots that are no light at all, and then, a case each:
//   - a stretch in the middle of the walk where the camera swings away and every dot is lost;
//   - the walker standing in one spot for a while, swaying a little, with some lights in view
//     only then (so that there is next to nothing to tell how far off they are);
//   - bulbs so close in the picture that a red one beside a blue one mostly films blue.
//
//   node tools/check-newscan.mjs

import { codeword } from '../public/coded.js';
import { createFollower } from '../public/follow.js';
import { weave, asLayout } from '../public/weave.js';
import { standing } from '../public/place.js';

let seed = 7;
const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const noise = (s) => (random() + random() + random() - 1.5) * 2 * s;

const COUNT = 60;
const W = 720;
const H = 1280;
const FOCAL = 0.674 * H;
const HOLD = 130;
const SHOWN_AFTER = 80; // milliseconds from a step being sent to the camera showing it
const words = Array.from({ length: COUNT }, (_, i) => codeword(i));
const BITS = 32 - Math.clz32(words.reduce((a, w) => a | w, 0));
const STEPS = 2 + 2 * BITS;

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

function colourAt(i, time, sentAt) {
  let k = -1;
  for (let s = 0; s < sentAt.length && sentAt[s] + SHOWN_AFTER <= time; s++) k = s;
  if (k < 0) return 0;
  const step = k % STEPS;
  const red = step === 0 ? true : step === 1 ? false : ((words[i] >> ((step - 2) >> 1)) & 1) === (step % 2 === 0 ? 1 : 0);
  return red ? 120 : -120;
}

function walk({ seconds = 40, blindFrom = -1, blindTo = -1, stillFrom = -1, stillTo = -1, onlyThen = [], drowned = [] }) {
  const partner = new Map(drowned.flatMap(([a, b]) => [[a, b], [b, a]]));
  const stood = Math.max(0, stillTo - stillFrom);
  seed = 7;
  const follower = createFollower({ width: W, height: H, focal: FOCAL, count: COUNT, hold: HOLD });
  const sentAt = [];
  for (let k = 0; k * HOLD < seconds * 1000 + 500; k++) {
    sentAt.push(k * HOLD + noise(4));
    follower.step(k, sentAt[k]);
  }
  const cameras = [];
  for (let n = 0; n < seconds * 30; n++) {
    const time = 200 + (n * 1000) / 30;
    const t = time / 1000;
    // Round the front of the tree, from one side of the window to the other; for a while, perhaps,
    // standing in one spot and swaying a few centimetres from side to side.
    const standing = t >= stillFrom && t < stillTo;
    const walked = t < stillFrom ? t : standing ? stillFrom : t - stood;
    const a = ((-100 + (200 * walked) / (seconds - stood)) * Math.PI) / 180;
    const sway = standing ? 0.035 * Math.sin((2 * Math.PI * (t - stillFrom)) / 4) : 0;
    const C = [1.15 * Math.sin(a) + sway * Math.cos(a), 1.15 * Math.cos(a) - sway * Math.sin(a), 0.8 + 0.1 * Math.sin(walked * 0.7)];
    const aim = [0.05 * Math.sin(t), 0, 0.72 + 0.05 * Math.cos(t * 1.3)];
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
    if (!(t >= blindFrom && t < blindTo)) {
      lights.forEach((p, i) => {
        if (onlyThen.includes(i) && !standing) return;
        let colour = colourAt(i, time, sentAt);
        // Blue films stronger than red: a red bulb with a blue one against it comes out blue for
        // most of such steps, or of no colour, and only now and then red.
        if (partner.has(i) && colour > 0 && colourAt(partner.get(i), time, sentAt) < 0) {
          const chance = ((i * 7919 + Math.floor((time - SHOWN_AFTER) / HOLD) * 104729) % 1000) / 1000; // the same all through a step
          colour = chance < 0.6 ? -120 : chance < 0.9 ? 0 : colour;
        }
        if (random() > 0.04) see(p, colour); // now and then a bulb is missed
        if (glints[i]) see(glints[i], colour, 9);
        see(mirrored[i], colour, 12);
      });
      strays.forEach((p) => see(p, 0, 30));
    }
    follower.picture(time, R, dots);
  }
  return { follower, cameras };
}

// Pairs of lights whose codes differ in many bits: those are the ones that spoil each other most.
const unlike = [];
for (let a = 0; a < COUNT && unlike.length < 4; a++) {
  if (unlike.flat().includes(a)) continue;
  for (let b = a + 1; b < COUNT; b++) {
    let x = (words[a] ^ words[b]) & ((1 << BITS) - 1);
    let differ = 0;
    for (; x; x &= x - 1) differ++;
    if (differ >= 8 && !unlike.flat().includes(b)) {
      unlike.push([a, b]);
      break;
    }
  }
}

let failed = false;
for (const [label, options, least] of [
  // (A light or two may come out on its glint, 4 cm from the bulb, where the bulb's own dot was
  // swapped with others too often to be read: hence "worst under 5".)
  ['one walk half-way round', {}, 57],
  ['the same, with three seconds in the middle when every dot is lost', { blindFrom: 19, blindTo: 22 }, 57],
  ['the same, standing still for ten seconds, with six lights in view only then', { seconds: 50, stillFrom: 18, stillTo: 28, onlyThen: [8, 9, 23, 24, 40, 41] }, 59],
  ['the same, with four pairs of bulbs where red beside blue films blue', { drowned: unlike }, 59],
]) {
  const { follower, cameras } = walk(options);
  const read = follower.read();
  const job = follower.sightings(4);
  const began = performance.now();
  const made = weave(job.sightings, job.turning, job.lightOf, { count: COUNT, sizeOf: job.sizeOf });
  const ms = Math.round(performance.now() - began);
  if (!made) {
    console.log(`FAIL ${label}: no map`);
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
  const ok = read.fit > 0.9 && read.lights >= least && placed.length >= least && typical < 0.3 && worst < 5 && cams[cams.length >> 1] < 0.5 && spotOff < 1 && layout.points.length === COUNT && made.joined === made.parts;
  if (!ok) failed = true;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: codes read for ${read.lights} of ${COUNT} lights (clock fit ${read.fit.toFixed(2)}, ${read.lag} ms), ${placed.length} placed in ${made.parts} part(s), ` +
    `typically ${typical.toFixed(2)} cm off, worst ${worst.toFixed(1)}; camera typically ${cams[cams.length >> 1].toFixed(2)} cm off, one picture's spot ${spotOff.toFixed(2)}; ${job.sightings.length} sightings, ${ms} ms`);
}
process.exit(failed ? 1 : 0);
