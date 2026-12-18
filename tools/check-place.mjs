// A check of the new scan's solver (public/place.js) on made-up lights: a cone of lights, a walk
// most of the way round it at one distance (the case that defeats the old builder), every
// sighting a little off, some of them plain wrong, and the camera's turning a little off too.
//
//   node tools/check-place.mjs
import { place } from '../public/place.js';

let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const bell = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((v) => v / Math.hypot(...a));

// 80 lights spiralled round a cone 1.5 m tall.
const lights = Array.from({ length: 80 }, (_, i) => {
  const up = i / 79;
  const r = 0.3 * (1 - up) + 0.03;
  return [r * Math.cos(i * 0.9), 1.5 * up, r * Math.sin(i * 0.9)];
});
// 90 pictures along 200 degrees of a circle 1.1 m out, at chest height, looking at the tree.
const cameras = Array.from({ length: 90 }, (_, k) => {
  const a = (-100 + (200 * k) / 89) * (Math.PI / 180);
  return [1.1 * Math.sin(a), 0.8 + 0.1 * Math.sin(k / 9), 1.1 * Math.cos(a)];
});

function run({ pixels, wrong, turnOff }) {
  const sightings = [];
  const turning = cameras.map((c) => {
    // Camera frame: x right, y down, z forward (towards the tree), plus a small error in the turning.
    const z = unit(sub([0.05 * bell(), 0.75, 0.05 * bell()], c));
    const x = unit(cross(z, [0, 1, 0]));
    const y = cross(z, x);
    const e = [bell(), bell(), bell()].map((v) => (v * turnOff * Math.PI) / 180 / Math.sqrt(3));
    const R = [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]]; // columns are the camera's axes
    // R (I + [e]x), near enough for a small error
    const E = [1, -e[2], e[1], e[2], 1, -e[0], -e[1], e[0], 1];
    const told = [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => R[3 * i] * E[j] + R[3 * i + 1] * E[3 + j] + R[3 * i + 2] * E[6 + j]));
    return { R, told };
  });
  cameras.forEach((c, k) => {
    const { R } = turning[k];
    lights.forEach((X, i) => {
      // Lights on the far side of the trunk are hidden.
      if (X[0] * c[0] + X[2] * c[2] < -0.02) return;
      const v = sub(X, c);
      let cam = [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];
      // In a picture 1300 pixels to the unit, each sighting is off by a pixel or so...
      cam = [cam[0] / cam[2] + (bell() * pixels) / 1300, cam[1] / cam[2] + (bell() * pixels) / 1300, 1];
      // ...and some are of something else altogether.
      if (rnd() < wrong) cam = [cam[0] + 0.2 * bell(), cam[1] + 0.2 * bell(), 1];
      sightings.push([k, i, ...unit(cam)]);
    });
  });
  const began = performance.now();
  const made = place(sightings, turning.map((t) => t.told));
  const ms = performance.now() - began;
  if (!made) return { failed: true };
  // The answer has its own origin and size (its directions are the world's): lay its middle on
  // the truth's and size it to match before comparing.
  const ids = [...made.points.keys()];
  const mine = ids.map((i) => made.points.get(i).at);
  const truth = ids.map((i) => lights[i]);
  const middle = (P) => [0, 1, 2].map((c) => P.reduce((s, p) => s + p[c], 0) / P.length);
  const spread = (P, m) => Math.sqrt(P.reduce((s, p) => s + Math.hypot(...sub(p, m)) ** 2, 0) / P.length);
  const [mm, mt] = [middle(mine), middle(truth)];
  const size = spread(truth, mt) / spread(mine, mm);
  const off = mine.map((p, n) => 100 * Math.hypot(...sub(sub(p, mm).map((v) => v * size), sub(truth[n], mt)))).sort((a, b) => a - b);
  return { placed: ids.length, typical: off[off.length >> 1], worst: off[off.length - 1], ms, sightings: sightings.length };
}

const cases = [
  ['every sighting exact', { pixels: 0, wrong: 0, turnOff: 0 }, 0.01],
  ['a pixel or two off', { pixels: 1.5, wrong: 0, turnOff: 0 }, 0.3],
  ['and one in seven plain wrong', { pixels: 1.5, wrong: 0.15, turnOff: 0 }, 0.5],
  ['and the turning a degree off', { pixels: 1.5, wrong: 0.15, turnOff: 1 }, 0.8],
];
let bad = 0;
for (const [name, setup, allowed] of cases) {
  const r = run(setup);
  const ok = !r.failed && r.placed >= 78 && r.typical <= allowed;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ` + (r.failed ? 'no answer' : `${r.placed} of 80 lights placed, typically ${r.typical.toFixed(2)} cm off (allowed ${allowed}), worst ${r.worst.toFixed(1)} cm, ${r.sightings} sightings, ${r.ms.toFixed(0)} ms`));
}
process.exit(bad ? 1 : 0);
