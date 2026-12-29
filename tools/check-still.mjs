// Checks the scan from one spot (public/calibrate.js) on made-up lights lying in a tangle on a
// floor: a string that crosses itself, filmed from above by a hand that is not quite steady, with
// the lights so bright that their middles film white and their glows run together. And that lights
// lying down are looked at from above (public/layout.js).
//
//   node tools/check-still.mjs

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { calibrate } from '../public/calibrate.js';
import { liesFlat, place } from '../public/layout.js';

const SLOW = process.argv.includes('slow'); // (the same again, with a camera that cannot keep up while the lights blink)
let bad = 0;
const check = (ok, what) => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'BAD '} ${what}`);
};
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const [W, H, N] = [640, 1138, 100];
let seed = 7;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);

// ---- the string: loops over a floor, crossing itself ----
const lights = Array.from({ length: N }, (_, i) => ({
  x: W / 2 + 250 * Math.sin(i * 0.37) * Math.cos(i * 0.031) + (rand() - 0.5) * 26,
  y: H / 2 + 430 * Math.sin(i * 0.23 + 0.6) + (rand() - 0.5) * 26,
  bright: 0.6 + rand() * 0.8,
}));
const nearest = middle(lights.map((p, i) => Math.min(...lights.map((q, k) => (k === i ? Infinity : Math.hypot(p.x - q.x, p.y - q.y))))));

// ---- the camera ----
let shown = new Uint8Array(N * 3);
const coming = [];
const REACH = 30;
const began = performance.now();
const TARDY = 110; // milliseconds between pictures, once the slow camera has slowed down
let next = 0; // when the next picture is due
const cam = {
  W, H,
  async frame() {
    // (Making a picture up takes time too, on a slow machine a lot: it is part of the wait, not added to it.)
    await new Promise((r) => setTimeout(r, Math.max(0, next - performance.now())));
    const t = performance.now();
    next = t + (SLOW && t - began > 2200 ? TARDY : 33);
    while (coming.length && coming[0].at <= t) shown = coming.shift().rgb;
    const sum = new Float32Array(W * H * 3).fill(9);
    const [dx, dy] = [3 * Math.sin((t - began) / 900), 2.4 * Math.sin((t - began) / 700 + 1)];
    lights.forEach((p, i) => {
      const rgb = shown.subarray(i * 3, i * 3 + 3);
      const most = Math.max(...rgb);
      if (!most) return;
      const [X, Y] = [p.x + dx, p.y + dy];
      for (let y = Math.max(0, Math.floor(Y - REACH)); y <= Math.min(H - 1, Y + REACH); y++) {
        for (let x = Math.max(0, Math.floor(X - REACH)); x <= Math.min(W - 1, X + REACH); x++) {
          const d2 = (x - X) ** 2 + (y - Y) ** 2;
          const core = 9 * Math.exp(-d2 / 10) * p.bright;
          const glow = core + 0.9 * Math.exp(-Math.sqrt(d2) / 5) * p.bright;
          const j = (y * W + x) * 3;
          for (let k = 0; k < 3; k++) sum[j + k] += glow * rgb[k] + core * 0.35 * most;
        }
      }
    });
    const px = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const grain = (rand() - 0.5) * 8;
      for (let k = 0; k < 3; k++) px[i * 4 + k] = sum[i * 3 + k] + grain;
    }
    return { t: t - 5, px };
  },
};
const sendFrame = async (rgb) => void coming.push({ at: performance.now() + 60 + rand() * 25, rgb: Uint8Array.from(rgb) });

// The other half of this check runs beside it.
const beside = SLOW ? null : new Promise((done) => {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'slow']);
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (d) => (said += d));
  child.on('close', (code) => done([code, said]));
});

const report = {};
const made = await calibrate({ report, cam, count: N, strings: [N], sendFrame, onStatus() {}, onProgress() {} });
const off = made.points.map((p, i) => [p.x * W - lights[i].x, p.y * H - lights[i].y]);
const [mx, my] = [middle(off.map((o) => o[0])), middle(off.map((o) => o[1]))]; // (the hand has moved since the first picture)
const far = off.filter((_, i) => made.points[i].seen).map(([x, y]) => Math.hypot(x - mx, y - my)).sort((a, b) => a - b);
check(made.seen >= 95, `${made.seen} of ${N} lights in a tangle are found from one spot (half of them within ${Math.round(nearest)} pixels of another)`);
check(middle(far) < 4 && far[Math.floor(far.length * 0.9)] < 14, `where they are: ${middle(far).toFixed(1)} pixels off typically, nine in ten within ${far[Math.floor(far.length * 0.9)].toFixed(1)}`);

if (SLOW) {
  const holds = report.passes.map((p) => p.hold);
  // (On a machine so busy that the camera was as slow as that from the start, there is nothing to
  // slow down for: the steps were long enough already.)
  const already = holds[0] >= TARDY * 4;
  check((already || holds[1] > holds[0] * 1.15) && !report.slow, `a camera that slows down is waited for (steps of ${holds.join(', ')} ms${already ? ': slow from the start, on this machine' : ''})`);
  console.log(bad ? `${bad} BAD` : 'all ok');
  process.exit(bad ? 1 : 0);
}
const [code, said] = await beside;
console.log(said.trim().split('\n').slice(0, -1).map((line) => `${line.slice(0, 5)}(slow camera) ${line.slice(5)}`).join('\n'));
if (code) bad++;

// ---- lying down ----
const map = (points) => ({ views: [{ aspect: 1, points: [] }], solved: { points, sure: points.map(() => true), flat: false } });
const lay = (points, more) => place(map(points), { count: points.length, strings: [points.length], ...more });
const floor = Array.from({ length: 60 }, (_, i) => [Math.sin(i * 0.9), 0.03 * Math.sin(i * 7), Math.cos(i * 0.53)]);
const tree = Array.from({ length: 60 }, (_, i) => [0.4 * (1 - i / 60) * Math.sin(i), i / 30 - 1, 0.4 * (1 - i / 60) * Math.cos(i)]);
const shelf = Array.from({ length: 60 }, (_, i) => [i / 30 - 1, 0.03 * Math.sin(i * 3), 0.04 * Math.cos(i)]);
check(liesFlat(floor) && !liesFlat(tree) && !liesFlat(shelf), 'lights on a floor are known from a tree, and from a string along a shelf');
const seen = lay(floor);
check(seen.above && seen.flat && floor.every((p, i) => Math.abs(seen.pos[i * 3] - p[0]) < 1e-4 && Math.abs(seen.pos[i * 3 + 1] + p[2]) < 1e-4 && seen.pos[i * 3 + 2] === 0), 'they are seen from above, the far side at the top');
const front = lay(floor, { above: false });
check(!front.flat && Math.abs(front.pos[1] - floor[0][1]) < 1e-4 && !lay(tree).above && lay(tree, { above: true }).flat, 'unless told otherwise');

console.log(bad ? `${bad} BAD` : 'all ok');
process.exit(bad ? 1 : 0);
