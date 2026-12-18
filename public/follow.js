// Follows each white-centred dot from picture to picture through a walk, and reads the code it
// blinks, so that every dot is known for the light it claims to be.
//
// The camera's turning (turning.js) says where a dot should be in the next picture if only the
// camera turned; what is left over, from the camera moving, changes slowly and is carried along
// as the dot's own drift. A dot is thus kept through the blinking, when it changes colour, and
// picked up again after a few pictures in which it was not found.
//
// The codes are read against the clock of the pattern itself: when each step was sent is known,
// and how long the lights and the camera take to show it is found from the pictures (the share
// of red dots in each picture rises and falls with the pattern).
//
// Nothing here touches the page, so it runs the same in a worker or in Node.

import { codeword } from './coded.js';

const GATE = 9; // pixels: how far from where it should be a dot may turn up
const LOST = 14; // pictures a dot may go unseen before it is given up
const START = 5; // pixels of white a dot needs to be taken up
const LEAST = 3; // and to be followed
const READ_AFTER = 1500; // milliseconds a dot must have been followed before its code is read

export function createFollower({ width, height, focal, count, hold = 130 }) {
  let used = 0;
  for (let i = 0; i < count; i++) used |= codeword(i);
  const bits = 32 - Math.clz32(used);
  const steps = 2 + 2 * bits;
  const codes = Array.from({ length: count }, (_, i) => codeword(i) & (bits === 32 ? -1 : (1 << bits) - 1));
  // The share of the lights that is red at each step of a round.
  const redShare = new Float64Array(steps);
  redShare[0] = 1;
  for (let b = 0; b < bits; b++) {
    const ones = codes.reduce((n, c) => n + ((c >> b) & 1), 0) / count;
    redShare[2 + 2 * b] = ones;
    redShare[3 + 2 * b] = 1 - ones;
  }
  const cx = width / 2;
  const cy = height / 2;

  const times = []; // when each picture was taken
  const turns = []; // the camera's turning then (nine numbers), or null
  const shares = []; // the share of its coloured dots that were red, or NaN
  const sent = []; // [step counted from the start, when it was sent]
  const tracks = []; // { id, obs: [picture, x, y, colour (+1 red, -1 blue, 0 neither), size], p, v, last, light }
  let live = [];
  let clock = null; // { lag, fit, step: Int32Array, through: Float32Array, upTo }

  // Where a point of picture a falls in picture b if the camera only turned.
  function carried(p, a, b) {
    const A = turns[a];
    const B = turns[b];
    if (!A || !B) return p;
    const d = [(p[0] - cx) / focal, (p[1] - cy) / focal, 1];
    const w = [A[0] * d[0] + A[1] * d[1] + A[2] * d[2], A[3] * d[0] + A[4] * d[1] + A[5] * d[2], A[6] * d[0] + A[7] * d[1] + A[8] * d[2]];
    const c = [B[0] * w[0] + B[3] * w[1] + B[6] * w[2], B[1] * w[0] + B[4] * w[1] + B[7] * w[2], B[2] * w[0] + B[5] * w[1] + B[8] * w[2]];
    return c[2] > 0.05 ? [(focal * c[0]) / c[2] + cx, (focal * c[1]) / c[2] + cy] : [-1e6, -1e6];
  }

  // A step of the pattern went out: which (counted from the start of the walk), and when.
  function step(k, time) {
    sent.push([k, time]);
  }

  // A picture: when, the camera's turning then (or null), and the dots found in it, each
  // [x, y, size, colour, strength] as the finder gives them. Returns the dots now being
  // followed in it: [{ id, x, y, light }] (light is null until its code has been read).
  function picture(time, turning, dots) {
    const j = times.length;
    times.push(time);
    turns.push(turning);
    let red = 0;
    let coloured = 0;
    const d = [];
    for (const [x, y, size, colour, strength] of dots) {
      const sign = colour > 14 ? 1 : colour < -14 ? -1 : 0;
      if (sign && strength > 0.3) (coloured++, (red += sign > 0));
      if (size >= LEAST) d.push([x, y, size, sign]);
    }
    shares.push(coloured > 5 ? red / coloured : NaN);
    if (j > 0) {
      for (const tr of live) {
        const p = carried(tr.p, j - 1, j);
        tr.p = [p[0] + tr.v[0], p[1] + tr.v[1]];
      }
    }
    // Each followed dot takes the nearest dot found, the longest-followed choosing first among
    // equals.
    const cand = [];
    live.forEach((tr, a) => {
      for (let i = 0; i < d.length; i++) {
        const dist = Math.hypot(d[i][0] - tr.p[0], d[i][1] - tr.p[1]);
        if (dist < GATE) cand.push([dist - 0.02 * Math.min(tr.obs.length, 100), a, i]);
      }
    });
    cand.sort((p, q) => p[0] - q[0]);
    const taken = new Uint8Array(d.length);
    const fed = new Uint8Array(live.length);
    for (const [, a, i] of cand) {
      if (taken[i] || fed[a]) continue;
      taken[i] = fed[a] = 1;
      const tr = live[a];
      const gap = j - tr.last;
      tr.v = [0, 1].map((c) => Math.min(10, Math.max(-10, tr.v[c] + (0.35 * (d[i][c] - tr.p[c])) / gap)));
      tr.p = [d[i][0], d[i][1]];
      tr.last = j;
      tr.obs.push([j, d[i][0], d[i][1], d[i][3], d[i][2]]);
    }
    for (let i = 0; i < d.length; i++) {
      if (taken[i] || d[i][2] < START) continue;
      const tr = { id: tracks.length, obs: [[j, d[i][0], d[i][1], d[i][3], d[i][2]]], p: [d[i][0], d[i][1]], v: [0, 0], last: j, light: null, settled: false };
      tracks.push(tr);
      live.push(tr);
    }
    live = live.filter((tr) => j - tr.last <= (tr.obs.length >= 6 ? LOST : 3));
    return live.filter((tr) => tr.last === j).map((tr) => ({ id: tr.id, x: tr.p[0], y: tr.p[1], light: tr.light }));
  }

  // Sets the pattern's clock by the pictures: how long after a step is sent do they show it?
  function setClock() {
    const n = times.length;
    if (sent.length < steps || n < 60) return null;
    const stepOf = new Int32Array(n);
    const through = new Float32Array(n);
    const lay = (lag) => {
      let s = 0;
      for (let j = 0; j < n; j++) {
        while (s + 1 < sent.length && sent[s + 1][1] + lag <= times[j]) s++;
        const from = sent[s][1] + lag;
        const to = s + 1 < sent.length ? sent[s + 1][1] + lag : from + hold;
        stepOf[j] = times[j] >= from ? sent[s][0] : -1;
        through[j] = (times[j] - from) / (to - from);
      }
    };
    const fit = (lag) => {
      lay(lag);
      let [k, sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0, 0];
      for (let j = 0; j < n; j++) {
        if (stepOf[j] < 0 || through[j] > 1 || Number.isNaN(shares[j])) continue;
        const a = shares[j];
        const b = redShare[stepOf[j] % steps];
        (k++, (sa += a), (sb += b), (saa += a * a), (sbb += b * b), (sab += a * b));
      }
      const va = saa - (sa * sa) / k;
      const vb = sbb - (sb * sb) / k;
      return k > 30 && va > 0 && vb > 0 ? (sab - (sa * sb) / k) / Math.sqrt(va * vb) : -1;
    };
    let best = [-2, 0];
    for (let lag = -50; lag <= 400; lag += 10) {
      const c = fit(lag);
      if (c > best[0]) best = [c, lag];
    }
    for (let lag = best[1] - 8; lag <= best[1] + 8; lag += 2) {
      const c = fit(lag);
      if (c > best[0]) best = [c, lag];
    }
    lay(best[1]);
    clock = { lag: best[1], fit: best[0], step: stepOf, through };
    return clock;
  }

  // What colour a light shows at a step: +1 red, -1 blue.
  const shown = (light, k) => {
    const s = k % steps;
    if (s < 2) return s === 0 ? 1 : -1;
    return ((codes[light] >> ((s - 2) >> 1)) & 1) === (s % 2 === 0 ? 1 : 0) ? 1 : -1;
  };
  // What a followed dot showed at each step it was seen in: Map step -> 'R', 'B' or '?'.
  function statesOf(tr) {
    const { step: stepOf, through } = clock;
    const red = new Map();
    const blue = new Map();
    for (const [j, , , sign] of tr.obs) {
      if (stepOf[j] < 0 || !(through[j] > 0.12 && through[j] < 0.95)) continue; // not while the lights are changing
      if (sign > 0) red.set(stepOf[j], (red.get(stepOf[j]) || 0) + 1);
      else if (sign < 0) blue.set(stepOf[j], (blue.get(stepOf[j]) || 0) + 1);
    }
    const states = new Map();
    for (const k of new Set([...red.keys(), ...blue.keys()])) {
      const b = blue.get(k) || 0;
      const r = red.get(k) || 0;
      states.set(k, b >= 2 && b > 2 * r ? 'B' : r >= 2 && r > 2 * b ? 'R' : '?');
    }
    return states;
  }

  // Reads the code of one followed dot against the clock: the light it is, or null.
  function readOne(tr) {
    const { step: stepOf } = clock;
    const states = statesOf(tr);
    const state = (k) => states.get(k) || '?';
    const begun = tr.obs.find((o) => stepOf[o[0]] >= 0);
    if (!begun) return null;
    const from = stepOf[begun[0]];
    const to = stepOf[tr.obs[tr.obs.length - 1][0]];
    // Each bit is shown as a colour and then its opposite: red then blue for a one.
    const one = new Float64Array(bits);
    const zero = new Float64Array(bits);
    let good = 0;
    let bad = 0;
    for (let base = Math.floor(from / steps) * steps; base <= to; base += steps) {
      for (let b = 0; b < bits; b++) {
        const k = base + 2 + 2 * b;
        if (k + 1 < from || k > to) continue;
        const pair = state(k) + state(k + 1);
        const whole = from <= k && k + 1 <= to;
        if (pair === 'RB') (one[b] += 2), good++;
        else if (pair === 'BR') (zero[b] += 2), good++;
        else if ((pair === '?B' || pair === 'R?') && whole) one[b] += 1;
        else if ((pair === 'B?' || pair === '?R') && whole) zero[b] += 1;
        else if (pair === 'BB' || pair === 'RR') bad++;
      }
    }
    if (good + bad < 4 || bad > 0.25 * (good + bad)) return null; // not something that blinks a code
    let known = 0;
    let value = 0;
    let mask = 0;
    for (let b = 0; b < bits; b++) {
      if (one[b] + zero[b] > 0) (known++, (mask |= 1 << b));
      if (one[b] > zero[b]) value |= 1 << b;
    }
    // The nearest code among the bits known, and how far the next nearest is.
    let first = -1;
    let d1 = 99;
    let d2 = 99;
    for (let i = 0; i < count; i++) {
      let x = (codes[i] ^ value) & mask;
      let d = 0;
      for (; x; x &= x - 1) d++;
      if (d < d1) (d2 = d1), (d1 = d), (first = i);
      else if (d < d2) d2 = d;
    }
    if (known === bits && d1 <= 1 && d2 >= 3) return first;
    if (known >= 9 && d1 === 0 && d2 >= 2) return first;
    return null;
  }

  // Reads the codes of everything followed long enough. Returns how many dots have a light, how
  // many lights have a dot, and the clock's fit (1 is perfect; under about 0.4 the pattern is
  // not showing in the pictures). With `all` false, dots that were read after they were last
  // seen are left as they were read: quicker, for the many readings made during a walk.
  let known = { dots: 0, lights: 0 };
  function read(all = true) {
    if (!setClock()) return { dots: 0, lights: 0, fit: 0, lag: 0 };
    const now = times.length - 1;
    const lights = new Set();
    let dots = 0;
    for (const tr of tracks) {
      if (all || !tr.settled) {
        const lasted = times[tr.obs[tr.obs.length - 1][0]] - times[tr.obs[0][0]];
        const over = now - tr.last > LOST;
        if (lasted >= READ_AFTER) tr.light = readOne(tr);
        else if (!over) continue;
        tr.settled = over;
      }
      if (tr.light !== null) (dots++, lights.add(tr.light));
    }
    known = { dots, lights: lights.size };
    return { ...known, fit: clock.fit, lag: clock.lag };
  }

  // Dots are sometimes swapped where two cross in the picture, and what is followed from then on
  // is another light. So a sighting counts only if, in the couple of seconds round it, the dot
  // was blinking its light's code. Returns true or false for each of the dot's sightings.
  const AROUND = 8; // steps either side
  function blinking(tr) {
    const { step: stepOf } = clock;
    const verdict = new Map();
    for (const [k, state] of statesOf(tr)) if (state !== '?') verdict.set(k, (state === 'R' ? 1 : -1) === shown(tr.light, k) ? 1 : -1);
    return tr.obs.map(([j]) => {
      const k = stepOf[j];
      if (k < 0) return false;
      let good = 0;
      let bad = 0;
      for (let q = k - AROUND; q <= k + AROUND; q++) {
        const v = verdict.get(q);
        if (v > 0) good++;
        else if (v < 0) bad++;
      }
      return good >= 3 && bad <= 0.2 * (good + bad);
    });
  }

  // What the solver needs (place.js, weave.js), from one picture in every `every`: sightings as
  // [picture, dot, x, y, z], the turning of those pictures, which light each dot is, and how big
  // each dot's white centre usually was (a bulb's is bigger than a glint's). The pictures are
  // renumbered 0, 1, 2…; `pictures` says which each was.
  function sightings(every = 4) {
    const index = new Map();
    const pictures = [];
    const turning = [];
    for (let j = 0; j < times.length; j += every) {
      if (!turns[j]) continue;
      index.set(j, pictures.length);
      pictures.push(j);
      turning.push(turns[j]);
    }
    const list = [];
    const lightOf = new Map();
    const sizeOf = new Map();
    for (const tr of tracks) {
      if (tr.light === null || !clock) continue;
      const ok = blinking(tr);
      let any = false;
      tr.obs.forEach(([j, x, y], n) => {
        const k = index.get(j);
        if (k === undefined || !ok[n]) return;
        const v = [(x - cx) / focal, (y - cy) / focal, 1];
        const len = Math.hypot(...v);
        list.push([k, tr.id, v[0] / len, v[1] / len, v[2] / len]);
        any = true;
      });
      if (!any) continue;
      lightOf.set(tr.id, tr.light);
      const sizes = tr.obs.filter((o, n) => ok[n]).map((o) => o[4]).sort((a, b) => a - b);
      sizeOf.set(tr.id, sizes[sizes.length >> 1]);
    }
    return { sightings: list, turning, lightOf, sizeOf, pictures };
  }

  return {
    step, picture, read, sightings,
    get pictures() {
      return times.length;
    },
    get followed() {
      return tracks.length;
    },
  };
}
