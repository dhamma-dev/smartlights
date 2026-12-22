// Drawings, and touches: what is laid over a pattern, or shown by itself.
//
// A drawing is a colour for each light (4 bytes a light: red, green and blue as they are to be
// added, and how solidly they cover what is under them). It can be given a life of its own: it
// shimmers, breathes, turns round the tree or climbs it. The server plays it so (player.js) and
// a phone shows small moving pictures of it with the same sums.

import { TAU, noise } from './fx-core.js';

// The pattern under a drawing that stands by itself: nothing.
export const BLANK = { group: 'drawing', id: 'blank', name: 'Drawing', about: 'Your drawing by itself.', make: () => () => {} };

export const LIVES = [
  { id: 'still', name: 'Still' },
  { id: 'shimmer', name: 'Shimmer' },
  { id: 'breathe', name: 'Breathe' },
  { id: 'twinkle', name: 'Twinkle' },
  { id: 'turn', name: 'Turn' },
  { id: 'climb', name: 'Climb' },
];

const ROUND = 48; // the drawing as a wrapped-round picture, for turning and climbing: this many cells round it
const TALL = 40; // and up it

export function createInk() {
  let L = null;
  let ink = null;
  let out = null;
  let sheet = null; // the picture, made when first wanted
  const across = (i) => (L.flat ? (L.x[i] + 1) / 2 : L.ang[i] / TAU + 0.5);

  // Each cell of the picture takes the colour of the light nearest to it.
  function wrap() {
    sheet = new Uint8Array(ROUND * TALL * 4);
    const at = L.lit.map((i) => [across(i), (L.y[i] + 1) / 2, i]);
    for (let v = 0; v < TALL; v++) {
      for (let u = 0; u < ROUND; u++) {
        let best = Infinity;
        let from = -1;
        for (const [a, h, i] of at) {
          let du = Math.abs(a - (u + 0.5) / ROUND);
          if (du > 0.5) du = 1 - du;
          const dv = h - (v + 0.5) / TALL;
          const d = du * du * 2.2 + dv * dv; // (round the tree is about half as far again as up it)
          if (d < best) ((best = d), (from = i));
        }
        if (from >= 0) sheet.set(ink.subarray(from * 4, from * 4 + 4), (v * ROUND + u) * 4);
      }
    }
  }
  const mod = (v, n) => ((v % n) + n) % n;
  // The picture at (u, v), wrapping both ways, blended between cells.
  function read(u, v, o) {
    const x = mod(u, 1) * ROUND - 0.5;
    const y = mod(v, 1) * TALL - 0.5;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = x - x0;
    const ty = y - y0;
    for (let c = 0; c < 4; c++) {
      const cell = (dx, dy) => sheet[(mod(y0 + dy, TALL) * ROUND + mod(x0 + dx, ROUND)) * 4 + c];
      out[o + c] = (cell(0, 0) * (1 - tx) + cell(1, 0) * tx) * (1 - ty) + (cell(0, 1) * (1 - tx) + cell(1, 1) * tx) * ty;
    }
  }

  return {
    get on() {
      return !!ink;
    },
    // lights: from makeLights (fx-core.js). drawing: 4 bytes a light, or null for none.
    set(drawing, lights) {
      ink = drawing && lights && drawing.length === lights.n * 4 ? drawing : null;
      L = lights;
      sheet = null;
      if (ink && out?.length !== ink.length) out = new Uint8Array(ink.length);
    },
    // The drawing as it is t seconds in.
    at(t, life = 'still') {
      if (!ink || life === 'still' || !life) return ink;
      const n = L.n;
      if (life === 'turn' || life === 'climb') {
        if (!sheet) wrap();
        out.fill(0);
        for (const i of L.lit) read(across(i) + (life === 'turn' ? t * 0.06 : 0), (L.y[i] + 1) / 2 - (life === 'climb' ? t * 0.07 : 0), i * 4);
        return out;
      }
      const breath = 0.62 + 0.38 * Math.sin(t * 1.5);
      for (let i = 0; i < n; i++) {
        const o = i * 4;
        let v = breath;
        let white = 0;
        if (life === 'shimmer') v = 0.62 + 0.75 * noise(L.x[i] * 1.6 + t * 0.5, L.y[i] * 1.6 - t * 0.35, L.z[i] * 1.6 + 5);
        else if (life === 'twinkle') {
          v = 0.8;
          white = Math.max(0, Math.sin(t * (0.7 + L.rnd[i]) + L.rnd[i] * 40)) ** 24;
        }
        v = Math.min(1, Math.max(0.08, v));
        const cover = ink[o + 3];
        for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, ink[o + c] * v + white * cover * 0.9);
        out[o + 3] = cover;
      }
      return out;
    },
  };
}

// ---- touches ----
//
// Touch the picture of the lights, and a ring of light spreads from there over the real ones.

export const TOUCH_S = 1.5; // seconds a ring takes to spread and fade
const REACH = 1.9; // how far it gets, in the layout's own measure (the box is 2 across)

// rgb: the frame (3 bytes a light), changed in place. touches: [{ at: [x, y, z], colour: [r, g, b], t0 }].
export function addTouches(rgb, touches, L, now) {
  for (const { at, colour, t0 } of touches) {
    const age = (now - t0) / 1000;
    if (age < 0 || age > TOUCH_S) continue;
    const k = age / TOUCH_S;
    const r = REACH * (1 - (1 - k) ** 2);
    const wide = 0.1 + 0.16 * k;
    const strong = (1 - k) ** 1.2;
    for (const i of L.lit) {
      const d = Math.hypot(L.x[i] - at[0], L.y[i] - at[1], L.z[i] - at[2]);
      const w = strong * Math.exp(-(((d - r) / wide) ** 2)) + (d < 0.22 ? Math.exp(-age * 5) * (1 - d / 0.22) : 0);
      if (w < 0.01) continue;
      const m = Math.min(1, w);
      for (let c = 0; c < 3; c++) rgb[i * 3 + c] = rgb[i * 3 + c] * (1 - m) + colour[c] * m;
    }
  }
}
