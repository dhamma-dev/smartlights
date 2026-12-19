// Checks the new scan's finder of lights (createCoreFinder in newscan.js) on a made-up picture
// taken by day: sixty bulbs all over it, each a white centre in a red or blue glow, among two
// thousand white patches that are no bulb (sky between the needles, things in the sun), most of
// them in the upper part of the picture. Every bulb must be found, with its colour, however many
// other patches there are; a finder that stops at the first few hundred patches from the top
// never reaches the bulbs lower down.
//
//   node tools/check-finder.mjs

import { createCoreFinder } from '../public/newscan.js';

let seed = 11;
const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const W = 720;
const H = 1280;
const px = new Uint8ClampedArray(W * H * 4);
const set = (x, y, r, g, b) => {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 4;
  px[i] = r;
  px[i + 1] = g;
  px[i + 2] = b;
  px[i + 3] = 255;
};
const disc = (cx, cy, radius, r, g, b) => {
  for (let y = Math.floor(cy - radius); y <= cy + radius; y++) for (let x = Math.floor(cx - radius); x <= cx + radius; x++) if (Math.hypot(x - cx, y - cy) <= radius) set(x, y, r, g, b);
};
// A room by day: mid grey, a little uneven.
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = 90 + Math.floor(random() * 30); set(x, y, v, v, v + 6); }
// The patches that are no bulb, on a grid so that none touches another: specks of a pixel or two
// and patches of up to thirty, white with nothing coloured round them, or with the pale blue of sky.
const cells = [];
for (let gy = 0; gy < 60; gy++) for (let gx = 0; gx < 44; gx++) cells.push([8 + gx * 16, 8 + gy * 13 + (gy > 40 ? (gy - 40) * 18 : 0)]);
let junk = 0;
for (const [x, y] of cells) {
  if (y > H - 10 || random() < 0.2) continue;
  const big = random() < 0.45;
  const sky = random() < 0.4;
  if (sky) disc(x, y, big ? 4.5 : 2.5, 150, 170, 200); // pale blue round it: red minus blue of -50
  disc(x, y, big ? 1 + random() * 2 : 0.6, 250, 250, 250);
  junk++;
}
// The bulbs, well clear of each other, over the whole height of the picture.
const bulbs = [];
for (let n = 0; n < 60; n++) {
  const x = 60 + (n % 6) * 110 + Math.floor(random() * 20);
  const y = 70 + Math.floor(n / 6) * 120 + Math.floor(random() * 20);
  const red = n % 2 === 0;
  disc(x, y, 9, red ? 230 : 40, 50, red ? 40 : 230);
  disc(x, y, 2 + (n % 3), 255, 255, 255);
  bulbs.push([x, y, red]);
}

const find = createCoreFinder(W, H);
let dots = find(px);
const began = performance.now();
for (let again = 0; again < 20; again++) dots = find(px);
const ms = (performance.now() - began) / 20;
let got = 0;
let coloured = 0;
for (const [x, y, red] of bulbs) {
  const d = dots.find((dot) => Math.hypot(dot[0] - x, dot[1] - y) < 2.5);
  if (!d) continue;
  got++;
  if (d[2] >= 5 && (red ? d[3] > 14 : d[3] < -14) && d[4] > 0.3) coloured++;
}
const ok = got === bulbs.length && coloured === bulbs.length && dots.length <= 600 && dots.length >= bulbs.length;
console.log(`${ok ? 'ok  ' : 'FAIL'} a picture by day: ${got} of ${bulbs.length} bulbs found, ${coloured} with their colour, among ${junk} other white patches; ${dots.length} dots handed on; ${ms.toFixed(1)} ms a picture`);
process.exit(ok ? 0 : 1);
