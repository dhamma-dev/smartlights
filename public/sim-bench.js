// The scan bench: the simulator's scenes as walks for the new scan to be tried on.
//
//   /sim?bench=tree,hooks,stairs        (&seconds=150 &room=1 &walk=round|front|spot &pace=1 &shake=1 &drift=1)
//
// For each scene named, the lights blink the scan's pattern while a camera is carried round them
// as a hand would carry a phone (walk() below), and every picture is put through the scan's own
// finder of lights. What comes of it is a recording like the one a phone hands over after a scan
// (dots picture by picture, the steps of the pattern as they were sent, the phone's turning),
// saved by the server beside the phones' own, with one thing a phone's never has: where every
// light really is (`truth`). tools/bench.mjs goes through such recordings as the phone would have
// and marks the maps against that.
//
// Everything runs on a clock of its own, a picture at a time: a walk of 150 seconds is filmed as
// fast as the pictures can be drawn, the same on any computer, and in a window nobody is looking
// at (where a page is otherwise drawn a few times a second at best).
//
// What it leaves out, next to a real scan: the lights do not change colour as they are placed
// (the walk is filmed before anything is worked out), the walker does not go after the lights
// still missing, and the camera has no flaws of lens or timing beyond those the simulator's
// camera draws (sim-camera.js): blur, glare, grain, a shutter that mixes one moment into the next.

import { createCoreFinder, scanSetup } from './newscan.js';
import { createTurning } from './turning.js';

const W = 720; // the picture, as an iPhone gives it to the scan
const H = 1280;
const RATE = 30; // pictures a second
const DRAWN = 2; // times the scene is drawn for every picture: the shutter gathers them
const NEAR = 5; // pixels: a dot this close to where a light really is counts as that light, for `truth.shown`
const CHECKED = 3; // every so many pictures, which lights are in clear view is looked into
// How bright a bulb's middle is drawn. The simulator's own setting suits lights at their full
// brightness, looked at; at the levels the scan shows them, it leaves the middles coloured, and
// the scan finds bulbs by their white middles. On a phone they are white: on the night walks
// recorded so far the finder had a white patch for nearly every bulb in clear view, of some ten
// pixels typically. This gives the same here.
const LOOK = { core: 60 };

const query = new URLSearchParams(location.search);
const tick = () => new Promise((done) => {
  const channel = new MessageChannel();
  channel.port1.onmessage = done;
  channel.port2.postMessage(0);
});

// A number that wanders smoothly between -1 and 1, its own way for every `n`: an unsteady hand.
const wander = (t, n) => (Math.sin(t * (1.9 + 0.37 * n) + n * 2.1) + 0.6 * Math.sin(t * (4.3 + 0.53 * n) + n * 0.7) + 0.35 * Math.sin(t * (9.1 + 0.71 * n) + n * 4.4)) / 1.95;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ease = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v));
// Up and down between -1 and 1 at a steady pace, once every `period`.
const sweep = (t, period) => {
  const p = (((t / period + 0.25) % 1) + 1) % 1;
  return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
};

// The walk for a set of lights: where the camera is, what it looks at and how it is tilted, at
// any second. The room's x is across, y up, z out from the back wall.
//   round: all the way round, a turn in about 55 seconds. For lights that stand free.
//   front: from side to side in front, as far round each side as can be got to: a quarter turn
//          and a bit for lights with some depth to them, less for lights flat on a wall.
// The first half is walked far enough off to have the lights in the picture (2.4 m at most);
// the second closer in, looking over them part by part. Lights too wide or tall to fit are
// walked along. The camera is held between knee and raised arm, never quite steady. `pace` is how
// fast the walker goes about it (2: twice as fast), `shake` how unsteady the hand is.
function walk(lights, { outdoor, seconds, kind = null, focal, pace: hurry = 1, shake = 1 }) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of lights) for (let k = 0; k < 3; k++) ((lo[k] = Math.min(lo[k], p[k])), (hi[k] = Math.max(hi[k], p[k])));
  const c = lo.map((v, k) => (v + hi[k]) / 2);
  const [ex, ey, ez] = lo.map((v, k) => (hi[k] - v) / 2);
  const tanH = W / 2 / focal;
  const tanV = H / 2 / focal;
  const free = outdoor || lo[2] > 0.9; // there is a way round the back
  const across = Math.max(ex, ez);
  kind ??= free && across <= 1.6 ? 'round' : 'front';
  const deep = ez > 0.25;
  // Lights lying on a table or the floor are looked down on, not at from their own height.
  const lying = ey < 0.25 * across && c[1] + ey < 1.2;
  const reach = ((deep ? 100 : 65) * Math.PI) / 180;
  // (`spot` is no walk: the phone is held in one place in front of the lights and turned over them.)
  const spot = kind === 'spot';
  const wide = kind === 'round' ? across : ex; // half of what has to fit across the picture
  const body = kind === 'round' || deep ? across : 0; // how far the lights themselves reach towards the camera
  const far = Math.max(clamp(Math.max(ey / tanV, wide / tanH) * 1.1, 0.5, 2.4), body + 0.45);
  const close = Math.max(0.6 * far, body + 0.3, 0.45);
  const pace = (7 * Math.PI) / 180; // radians a second from side to side
  const plan = { kind, lying, far: +far.toFixed(2), close: +close.toFixed(2), centre: c.map((v) => +v.toFixed(2)), half: [ex, ey, ez].map((v) => +v.toFixed(2)), pace: hurry, shake };
  const at = (clock) => {
    const d = spot ? far : far + (close - far) * ease((clock - seconds / 2) / 3);
    const t = clock * hurry;
    const th = spot ? 0.3 : kind === 'round' ? 0.3 + (2 * Math.PI * t) / 55 : reach * sweep(t, (4 * reach) / pace);
    // What does not fit in the picture from here is looked over, and walked along, bit by bit.
    // (From one spot the phone is turned over the lights all the same, a little past their edges.)
    const ax = Math.max(spot ? 0.25 * wide : 0, wide - d * tanH * 0.75);
    const ay = Math.max(spot ? 0.2 * ey : 0, ey - d * tanV * 0.75);
    const sx = ax * Math.sin((2 * Math.PI * t) / Math.max(13, (2 * Math.PI * ax) / 0.35) + 0.4);
    const sy = ay * Math.sin((2 * Math.PI * t) / Math.max(19, (2 * Math.PI * ay) / 0.4) + 1);
    const aim = [c[0] + sx * Math.cos(th), c[1] + sy, c[2] - sx * Math.sin(th)];
    // (Standing in one spot, it is the aim that moves and not the feet: the camera stays where
    // it would stand to look at the middle of the lights.)
    const base = spot ? c : aim;
    const pos = [base[0] + d * Math.sin(th), clamp(base[1] + (lying ? 0.8 : 0.1) * d + (spot ? 0 : 0.12 * Math.sin((2 * Math.PI * t) / 23)), 0.35, 2.05), base[2] + d * Math.cos(th)];
    if (!outdoor) pos[2] = Math.max(0.3, pos[2]); // the back wall
    return {
      pos: pos.map((v, k) => v + 0.012 * shake * wander(clock, k)),
      target: aim.map((v, k) => v + 0.02 * shake * d * wander(clock, 3 + k)),
      roll: 0.03 * shake * wander(clock, 6),
    };
  };
  return { plan, at };
}

// The three angles a phone would give for a camera turned so (nine numbers, row by row, taking
// the camera's frame to a world with z up): what turning.js makes the same nine numbers of again.
function angles(R) {
  // The phone's own frame has y up the screen and z out of it towards the holder.
  const m = (r, col) => (col ? -R[3 * r + col] : R[3 * r]);
  const deg = 180 / Math.PI;
  const beta = Math.asin(clamp(m(2, 1), -1, 1));
  if (Math.cos(beta) < 1e-6) return [Math.atan2(m(1, 0), m(0, 0)) * deg, beta * deg, 0];
  return [Math.atan2(-m(0, 1), m(1, 1)) * deg, beta * deg, Math.atan2(-m(2, 0), m(2, 2)) * deg];
}

async function film(sim, key, { seconds, room, kind, drift, pace, shake }) {
  const scene = await sim.enter(key);
  const { count, lights } = scene;
  const setup = scanSetup(count);
  const focal = setup.focal * Math.max(W, H);
  if (!sim.picture(W, H, (2 * Math.atan(H / 2 / focal) * 180) / Math.PI, room, LOOK)) throw new Error('This graphics card cannot draw the phone’s kind of picture.');
  const { plan, at } = walk(lights, { outdoor: scene.outdoor, seconds, kind, focal, pace, shake });
  const find = createCoreFinder(W, H);
  const gl = sim.gl;
  const raw = new Uint8Array(W * H * 4);
  const px = new Uint8ClampedArray(W * H * 4);
  let seed = 11;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

  // The steps of the pattern: asked for every `hold` milliseconds, give or take; the lights
  // change a little before the answer comes back.
  const began = 1000;
  const sent = [];
  const shownAt = [];
  for (let n = 0; n * setup.hold < seconds * 1000 + 400; n++) {
    const asked = began + 100 + n * setup.hold + 6 * (random() - 0.5);
    sent.push([Math.floor(n / setup.steps.length), n % setup.steps.length, Math.round(asked * 10) / 10, Math.round((asked + 10 + 8 * random()) * 10) / 10]);
    shownAt.push(asked + 8);
  }
  const dark = new Uint8Array(count * 3);
  let step = -1;

  const turned = [];
  const frames = [];
  const cameras = [];
  // Of the pictures looked into (one in every CHECKED): in how many each light was in clear view
  // (inside the picture, nothing solid in the way), and in how many of those a dot lay on it.
  // And for how long on end a dot lay on it, at the longest: in a picture full of dots, one lies
  // where a hidden light is now and then by chance, but not for a second together.
  const clear = new Array(count).fill(0);
  const shown = new Array(count).fill(0);
  const held = new Array(count).fill(0);
  const run = new Array(count).fill(0);
  const check = createTurning({ keep: Infinity });
  let worst = 0; // how far the angles written down are from the turning they stand for
  let dots = 0;
  const cell = 16;
  const cols = Math.ceil(W / cell);
  const grid = new Map();
  const started = performance.now();
  for (let k = 0; k < seconds * RATE; k++) {
    let time = 0;
    for (let s = 1; s <= DRAWN; s++) {
      time = began + ((k + s / DRAWN) * 1000) / RATE;
      while (step + 1 < shownAt.length && shownAt[step + 1] <= time) step++;
      const pose = at((time - began) / 1000);
      sim.shot(pose.pos, pose.target, pose.roll, step < 0 ? dark : setup.steps[step % setup.steps.length], 1 / (RATE * DRAWN));
      // The phone's account of its turning: right but for a heading that creeps, as a phone's does.
      const [alpha, beta, gamma] = angles(sim.turning());
      const reading = [Math.round(time * 10) / 10, alpha + (drift * (time - began)) / 60000, beta, gamma].map((v, i) => (i ? Math.round(v * 100) / 100 : v));
      turned.push(reading);
      if (!drift && s === DRAWN && k % 30 === 0) {
        check.add(...reading);
        const back = check.at(reading[0]);
        const R = sim.turning();
        for (let i = 0; i < 9; i++) worst = Math.max(worst, Math.abs(back[i] - R[i]));
      }
      if (s === DRAWN) cameras.push(pose.pos.map((v) => Math.round(v * 1000) / 1000));
    }
    // The picture, as the scan would be handed it: top row first.
    const t0 = performance.now();
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    for (let y = 0; y < H; y++) px.set(raw.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
    const found = find(px);
    const flat = new Array(found.length * 5);
    grid.clear();
    for (let i = 0, n = 0; i < found.length; i++) {
      const l = found[i];
      flat[n++] = Math.round(l[0] * 10);
      flat[n++] = Math.round(l[1] * 10);
      flat[n++] = l[2];
      flat[n++] = Math.round(l[3]);
      flat[n++] = Math.round(l[4] * 100);
      const at = Math.floor(l[1] / cell) * cols + Math.floor(l[0] / cell);
      if (!grid.has(at)) grid.set(at, []);
      grid.get(at).push(l);
    }
    dots += found.length;
    for (let i = 0; i < count && k % CHECKED === 0; i++) {
      const p = sim.seen(lights[i]);
      if (!p || p[0] < 0 || p[0] >= W || p[1] < 0 || p[1] >= H || sim.hidden(lights[i])) {
        run[i] = 0;
        continue;
      }
      clear[i]++;
      const [cx, cy] = [Math.floor(p[0] / cell), Math.floor(p[1] / cell)];
      let hit = false;
      for (let gy = cy - 1; gy <= cy + 1 && !hit; gy++) {
        for (let gx = cx - 1; gx <= cx + 1 && !hit; gx++) {
          for (const l of grid.get(gy * cols + gx) || []) if (Math.hypot(l[0] - p[0], l[1] - p[1]) <= NEAR) hit = true;
        }
      }
      run[i] = hit ? run[i] + 1 : 0;
      if (hit) shown[i]++;
      if (run[i] > held[i]) held[i] = run[i];
    }
    // (The scan takes a picture to have been taken `lag` milliseconds before it is handed over.)
    const r = (v) => Math.round(v * 10) / 10;
    frames.push([r(time + setup.lag + 5), r(time + setup.lag), null, null, k, r(performance.now() - t0), flat]);
    if (k % 6 === 5) {
      sim.say(`${scene.count} lights, “${sim.scenes[key].label}”: filming, ${Math.round((k + 1) / RATE)} of ${seconds} seconds`);
      await tick();
    }
  }
  if (worst > 2e-3) throw new Error(`The turning written down is not the camera's (off by ${worst.toFixed(4)}).`);
  const took = (performance.now() - started) / 1000;
  const name = `${Date.now()}.json`;
  const recording = {
    kind: 'new scan', agent: 'simulator bench', count, code: setup.code, steps: setup.steps.length, bits: setup.bits, hold: setup.hold,
    picture: [W, H], screen: { angle: 0 }, seconds, painted: [], sent, turned, frames,
    truth: {
      scene: key, label: sim.scenes[key].label, strings: scene.strings, outdoor: scene.outdoor, room, drift, walk: plan,
      lights: lights.map((p) => p.map((v) => Math.round(v * 1e4) / 1e4)), // metres: x across, y up, z out from the wall
      clear, shown, held, checked: RATE / CHECKED, cameras, fell: scene.fell, resting: scene.resting,
    },
  };
  const res = await fetch(`/api/recording/${name}`, { method: 'POST', body: JSON.stringify(recording) });
  if (!res.ok) throw new Error(`The recording could not be saved (the server answered ${res.status}).`);
  return {
    scene: key, name, count, strings: scene.strings.length, walk: plan, pictures: frames.length, dots: Math.round(dots / frames.length),
    shown: held.filter((n) => n >= (2 * RATE) / CHECKED).length, clear: clear.filter((n) => n >= RATE / CHECKED).length, took: Math.round(took), resting: scene.resting,
  };
}

export async function runBench(sim) {
  const keys = (query.get('bench') || '').split(',').filter((k) => sim.scenes[k] && !sim.scenes[k].photo);
  const options = {
    seconds: clamp(Number(query.get('seconds')) || 150, 10, 240),
    room: Number(query.get('room')) || 1,
    kind: ['round', 'front', 'spot'].includes(query.get('walk')) ? query.get('walk') : null,
    drift: query.has('drift') ? Number(query.get('drift')) : 1, // degrees a minute the phone's heading creeps
    pace: clamp(Number(query.get('pace')) || 1, 0.25, 4),
    shake: query.has('shake') ? clamp(Number(query.get('shake')), 0, 5) : 1,
  };
  const done = [];
  window.benchSim = sim; // for trying things from the console
  window.benchDone = done;
  window.benchState = 'filming';
  try {
    if (!keys.length) throw new Error(`Name the scenes to film: ?bench=${Object.keys(sim.scenes).filter((k) => !sim.scenes[k].photo).join(',')}`);
    for (const key of keys) {
      const made = await film(sim, key, options);
      done.push(made);
      console.log('bench', JSON.stringify(made));
    }
    window.benchState = 'done';
    sim.say(`Filmed ${done.length} ${done.length === 1 ? 'walk' : 'walks'}: ${done.map((d) => `${d.scene} (${d.name})`).join(', ')}`);
  } catch (err) {
    window.benchState = `failed: ${err.message}`;
    sim.say(err.message);
    console.error('bench', err);
  }
}
