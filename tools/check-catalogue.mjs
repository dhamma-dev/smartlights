// Checks the new app's one list of patterns (public/new/catalogue.js), and the sums under it: where
// the lights are (public/layout.js) and when it is dusk (sun.js). Every pattern is played on a tree
// for half a minute, to see that it shows something and whether it flashes.
//
//   node tools/check-catalogue.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHome, tidy } from '../home.js';
import { moment } from '../sun.js';
import { place, mapsOf, chosen } from '../public/layout.js';
import { createEngine } from '../public/fx-core.js';
import { EFFECTS } from '../public/fx-library.js';
import { FLASHES, PATTERNS, dialsOf, lookOf, ownOf } from '../public/new/catalogue.js';

const N = 100;
// The same rain and the same lightning every time, so that a check passes or fails for a reason.
let seed = 1;
Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
let bad = 0;
const check = (ok, what) => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'BAD '} ${what}`);
};
const mean = (buf) => buf.reduce((a, b) => a + b, 0) / buf.length;

// A tree of N lights, as a scan made by the new scan keeps it.
const points = Array.from({ length: N }, (_, i) => {
  const h = i / (N - 1);
  const r = 0.5 * (1 - h) + 0.02;
  return [r * Math.cos(i * 0.6), h * 2 - 1, r * Math.sin(i * 0.6)];
});
const scan = (id, name, more = {}) => ({ id, name, count: N, aspect: 0.56, points: points.map((p) => ({ x: 0.5 + p[0] / 3, y: 0.5 - p[1] / 3, seen: true })), solved: { points, sure: points.map(() => true), pictures: 1000, seconds: 73 }, ...more });

const ids = new Set(PATTERNS.map((p) => p.id));
check(ids.size === PATTERNS.length && PATTERNS.every((p) => p.about && tidy(lookOf(p))), `${PATTERNS.length} patterns, each once, each with a line about it`);
const off = PATTERNS.filter((p) => p.genes).filter((p) => {
  const own = ownOf(lookOf(p));
  return !own || p.genes[own.gene] < own.from - 1e-6 || p.genes[own.gene] > own.to + 1e-6 || dialsOf(lookOf(p)).length > 32;
});
check(!off.length, `every one that has dials has a control of its own, set within its reach ${off.map((p) => p.name)}`);

// Every pattern on this tree for a while: it shows something, and does not flash unless marked.
const l = place(mapsOf([scan('a', 'a')], N)[0], { count: N, strings: [N] });
const flashing = [];
const dark = [];
for (const p of PATTERNS) {
  const engine = createEngine(EFFECTS);
  engine.setLights(l);
  engine.setEffect(p.effect, { cut: true });
  const settings = lookOf(p);
  let top = 0;
  // A flash: the whole tree going from dim to bright and back, by a tenth of full light at least.
  const seen = [];
  // (Those marked as flashing get longer to do it in: lightning comes when it likes.)
  for (let k = 0; k < (p.flashes ? 5400 : 900); k++) {
    const f = engine.render(k * 33.4, settings);
    const v = mean(f) / 255;
    top = Math.max(top, v);
    seen.push(v);
  }
  let flashes = 0;
  let low = seen[60];
  let high = seen[60];
  let up = true;
  let worst = 0;
  const times = [];
  for (let k = 60; k < seen.length; k++) {
    if (up) {
      high = Math.max(high, seen[k]);
      if (seen[k] < high - 0.1) ((up = false), (low = seen[k]), flashes++, times.push(k));
    } else {
      low = Math.min(low, seen[k]);
      if (seen[k] > low + 0.1) ((up = true), (high = seen[k]));
    }
    while (times.length && times[0] < k - 30) times.shift();
    worst = Math.max(worst, times.length);
  }
  if (worst > 3) flashing.push(p.id);
  if (top < 0.015) dark.push(p.name);
}
check(!dark.length, `every pattern shows something ${dark}`);
check(flashing.sort().join() === [...FLASHES].sort().join(), `those that flash are marked (${flashing.join(', ') || 'none do'})`);

const flat = place({ views: [{ aspect: 0.5, points: Array.from({ length: 4 }, (_, i) => ({ x: i / 4, y: i / 4 })) }], solved: null }, { count: 4, strings: [4] });
const none = place(null, { count: 50, strings: [50] });
check(flat.flat && Math.max(...flat.pos) <= 1.0001 && none.guess && none.pos.every((v) => Math.abs(v) <= 1), 'lights never scanned, or seen from one spot, have places too');
const maps = mapsOf([scan('x', 'One'), { ...scan('y', 'Two'), solved: { ...scan('y').solved, flat: true } }], N);
check(chosen(maps, null).id === 'x' && chosen(maps, 'y').id === 'y', 'of the scans, one in 3D is used unless another is chosen');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'check-home-'));
const h = createHome(folder);
h.setPlace({ zone: 'Europe/London' });
const spring = moment({ y: 2027, m: 3, d: 28 }, 23, 0, 'Europe/London') - moment({ y: 2027, m: 3, d: 27 }, 23, 0, 'Europe/London');
h.setTimers({ off: { set: true, at: '00:30' } }, Date.UTC(2026, 11, 21, 20));
check(spring === 23 * 36e5 && h.moments(Date.UTC(2026, 11, 21, 20)).off === Date.UTC(2026, 11, 22, 0, 30), 'clocks going forward, and half past midnight, are understood');
fs.rmSync(folder, { recursive: true });

console.log(bad ? `${bad} BAD` : 'all ok');
process.exit(bad ? 1 : 0);
