// The effects engine: turns "which effect, which colours, how fast" into a colour for every light.
//
// An effect never sees the camera or the phone. It is handed the lights as points in a box running
// from -1 to 1 (x right, y up, z towards the viewer) and paints them. Those points are either the
// real 3D positions (when the 3D map exists) or the lights as seen from one viewpoint, laid flat
// with z = 0. So every effect works both ways.
//
// The effects themselves live in fx-library.js.

import { shapeOf } from './shape.js';

export const TAU = Math.PI * 2;
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const fract = (v) => v - Math.floor(v);
export const smooth = (a, b, v) => {
  v = clamp01((v - a) / (b - a));
  return v * v * (3 - 2 * v);
};

// ---- noise ----

const perm = new Uint8Array(512);
{
  let s = 12345;
  const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = (r() * (i + 1)) | 0;
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const grad = (h, x, y, z) => {
  h &= 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return (h & 1 ? -u : u) + (h & 2 ? -v : v);
};
const lerp = (a, b, t) => a + (b - a) * t;

// Smooth random values, roughly -1..1, that change gradually from place to place.
export function noise(x, y = 0, z = 0) {
  const xf = Math.floor(x);
  const yf = Math.floor(y);
  const zf = Math.floor(z);
  const X = xf & 255;
  const Y = yf & 255;
  const Z = zf & 255;
  x -= xf;
  y -= yf;
  z -= zf;
  const u = fade(x);
  const v = fade(y);
  const w = fade(z);
  const A = perm[X] + Y;
  const AA = perm[A] + Z;
  const AB = perm[A + 1] + Z;
  const B = perm[X + 1] + Y;
  const BA = perm[B] + Z;
  const BB = perm[B + 1] + Z;
  return lerp(
    lerp(
      lerp(grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z), u),
      lerp(grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z), u),
      v,
    ),
    lerp(
      lerp(grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1), u),
      lerp(grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1), u),
      v,
    ),
    w,
  );
}

// Noise with finer detail layered on top.
export const fbm = (x, y, z) =>
  (noise(x, y, z) + 0.5 * noise(x * 2 + 7, y * 2 + 3, z * 2 + 5) + 0.25 * noise(x * 4 + 1, y * 4 + 9, z * 4 + 2)) / 1.75;

// A fixed random number 0..1 for a grid cell.
export const hash = (a, b = 0, c = 0) => {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 1440662683)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// ---- palettes ----

// `loop: true` palettes run round in a circle. The others are ramps from dark to bright; when an
// effect cycles through one, it runs up and back down again so there is no hard jump.
export const PALETTES = [
  { id: 'rainbow', name: 'Rainbow', loop: true, stops: ['#ff0000', '#ffaa00', '#aaff00', '#00ff2a', '#00ffd5', '#0080ff', '#5500ff', '#ff00d4'] },
  { id: 'sunset', name: 'Sunset', loop: true, stops: ['#ff3d2e', '#ff8a1f', '#ffd23f', '#f0447a', '#7a2fb5', '#2b1a6b'] },
  { id: 'aurora', name: 'Aurora', loop: true, stops: ['#00ff9d', '#00d0ff', '#3d5afe', '#a03cff', '#ff3df0', '#19ffc6'] },
  { id: 'neon', name: 'Neon', loop: true, stops: ['#ff00e6', '#00f0ff', '#b4ff00', '#ff5a00'] },
  { id: 'cyber', name: 'Cyber', loop: true, stops: ['#00ffa3', '#03e1ff', '#7a3cff', '#dc1fff'] },
  { id: 'candy', name: 'Candy', loop: true, stops: ['#ff5fa2', '#ffd1e8', '#7ad7ff', '#ffffff', '#c89bff'] },
  { id: 'pastel', name: 'Pastel', loop: true, stops: ['#ffb3ba', '#ffdfba', '#ffffba', '#baffc9', '#bae1ff', '#e0baff'] },
  { id: 'christmas', name: 'Christmas', loop: true, stops: ['#ff1a1a', '#ffffff', '#12b83a'] },
  { id: 'halloween', name: 'Halloween', loop: true, stops: ['#ff7a00', '#6a00b8', '#39ff14', '#ff7a00', '#1a0030'] },
  { id: 'lava', name: 'Lava', loop: true, stops: ['#ff1500', '#ff7b00', '#ffd000', '#ff2d6f', '#8a0030'] },
  { id: 'glow', name: 'Glow-worm', loop: true, stops: ['#d8ff3a', '#9dff00', '#ffe95a'] },
  // Two colours each, for stripes, quarters and layers.
  { id: 'cane', name: 'Red and white', loop: true, stops: ['#ff1a1a', '#ffffff'] },
  { id: 'holly', name: 'Red and green', loop: true, stops: ['#ff1a1a', '#12b83a'] },
  { id: 'frost', name: 'Blue and white', loop: true, stops: ['#1463ff', '#ffffff'] },
  { id: 'regal', name: 'Purple and gold', loop: true, stops: ['#7a1fff', '#ffb300'] },
  { id: 'fire', name: 'Fire', stops: ['#000000', '#5a0a00', '#d43a00', '#ffa400', '#fff3b0'] },
  { id: 'ember', name: 'Ember', stops: ['#000000', '#3a0500', '#a81c00', '#ff5a00', '#ffb347'] },
  { id: 'gold', name: 'Gold', stops: ['#1a0d00', '#8a5200', '#ffb300', '#ffe9a0', '#ffffff'] },
  { id: 'ocean', name: 'Ocean', stops: ['#001029', '#003e7e', '#0092c8', '#3fe0d0', '#eaffff'] },
  { id: 'ice', name: 'Ice', stops: ['#000a1a', '#0a3d91', '#4aa8ff', '#bfe9ff', '#ffffff'] },
  { id: 'forest', name: 'Forest', stops: ['#021a05', '#0b5d1e', '#3fae2a', '#c6e94a', '#fff7b0'] },
  { id: 'matrix', name: 'Matrix', stops: ['#000000', '#003b00', '#00c832', '#00ff41', '#d0ffd8'] },
  { id: 'violet', name: 'Ultraviolet', stops: ['#05000f', '#2a0a6b', '#7a1fff', '#e05cff', '#ffe6ff'] },
  { id: 'white', name: 'Warm white', stops: ['#120800', '#7a4a1a', '#ffb46b', '#ffe2c0'] },
];

const rgb = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255);

function table(colors, cyclic) {
  const out = new Float32Array(256 * 3);
  const len = colors.length;
  for (let i = 0; i < 256; i++) {
    const p = cyclic ? (i / 256) * len : (i / 255) * (len - 1);
    const a = Math.min(len - 1, Math.floor(p));
    const b = cyclic ? (a + 1) % len : Math.min(a + 1, len - 1);
    const t = p - a;
    for (let k = 0; k < 3; k++) out[i * 3 + k] = colors[a][k] + (colors[b][k] - colors[a][k]) * t;
  }
  return out;
}

// The lookup tables an effect draws with: `loop` goes round and round, `ramp` runs once, 0 to 1.
export function buildPalette(stops, loop) {
  const colors = stops.map(rgb);
  const round = loop ? colors : [...colors, ...colors.slice(1, -1).reverse()];
  return { loop: table(round, true), ramp: table(colors, false), colors, steps: round.length };
}

// A palette by its id. One of the user's own is written out in the id itself, "#ff0000-#00ff00-#0000ff",
// so it goes wherever the name of a palette goes and nobody has to be told of it beforehand.
export function paletteNamed(id) {
  if (String(id)[0] === '#') {
    const stops = String(id).split('-').filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 8);
    if (stops.length) return { id, name: 'My own', loop: true, stops };
  }
  return PALETTES.find((q) => q.id === id) || PALETTES[0];
}

// Several palettes stirred together, for a pattern on its way from one to another.
// parts: [[palette, share], ...], the shares adding up to 1.
export function mixPalettes(parts) {
  if (parts.length === 1) return parts[0][0];
  const most = parts.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const loop = new Float32Array(256 * 3);
  const ramp = new Float32Array(256 * 3);
  for (const [p, share] of parts) {
    for (let i = 0; i < loop.length; i++) {
      loop[i] += p.loop[i] * share;
      ramp[i] += p.ramp[i] * share;
    }
  }
  return { loop, ramp, colors: most.colors, steps: most.steps };
}

// A palette made from one colour: black, the colour, then a pale version of it.
export const brushStops = (hex) => {
  const pale = '#' + rgb(hex).map((c) => Math.round((c * 0.35 + 0.65) * 255).toString(16).padStart(2, '0')).join('');
  return ['#000000', hex, pale];
};

// ---- the lights, as an effect sees them ----

// pos: x,y,z per light. ok: 1 where the position is known. strings: lights on each string.
// flat: true when the lights are laid flat as seen from one viewpoint (every z is 0).
export function makeLights({ pos, ok, strings, flat, sure = null }) {
  const n = ok.length;
  const L = {
    n, flat, ok,
    depth: flat ? 0 : 1, // multiply anything that moves in z by this, so flat layouts stay flat
    x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n),
    ang: new Float32Array(n), // angle round the middle (round the vertical axis in 3D)
    rad: new Float32Array(n), // distance from that axis
    ax: new Float32Array(n), // distance along the axis: height in 3D; when flat, the same as rad
    r3: new Float32Array(n), // distance from the centre
    rnd: new Float32Array(n), // a fixed random number per light
    str: new Uint16Array(n), // which string
    k: new Uint16Array(n), // how far along its string, in lights
    u: new Float32Array(n), // the same, 0..1
    sizes: [], starts: [],
    lit: [], // indices of the lights whose position is known
  };
  const sizes = strings?.length && strings.reduce((a, b) => a + b, 0) === n ? strings : [n];
  let i = 0;
  sizes.forEach((size, s) => {
    L.sizes.push(size);
    L.starts.push(i);
    for (let k = 0; k < size; k++, i++) {
      L.str[i] = s;
      L.k[i] = k;
      L.u[i] = size > 1 ? k / (size - 1) : 0;
    }
  });
  for (i = 0; i < n; i++) {
    L.rnd[i] = hash(i, 77, 3);
    if (!ok[i]) continue;
    L.lit.push(i);
    const x = (L.x[i] = pos[i * 3]);
    const y = (L.y[i] = pos[i * 3 + 1]);
    const z = (L.z[i] = flat ? 0 : pos[i * 3 + 2]);
    L.r3[i] = Math.hypot(x, y, z);
    if (flat) {
      L.ang[i] = Math.atan2(y, x);
      L.rad[i] = L.ax[i] = Math.hypot(x, y);
    } else {
      L.ang[i] = Math.atan2(z, x);
      L.rad[i] = Math.hypot(x, z);
      L.ax[i] = y;
    }
  }
  // The shape the lights make, for effects that follow the object itself: see shape.js. Worked
  // out the first time an effect asks.
  let shape = null;
  Object.defineProperty(L, 'shape', { get: () => (shape ||= shapeOf(L, sure)) });
  return L;
}

// ---- what an effect draws with ----

class Frame {
  // t: seconds since the effect started, already scaled by the speed setting. dt: since last frame.
  // size: the size setting (1 = normal); freq = 1 / size, for patterns that repeat.
  // a: the music, see audio.js. L: the lights. text: the words typed in, for the word effects.
  use(buf, palette) {
    this.out = buf;
    this.loopLut = palette.loop;
    this.rampLut = palette.ramp;
    this.colors = palette.colors;
    this.steps = palette.steps; // how many colours go by in one turn of the cycling palette
  }

  // Colour p from the cycling palette (any number; it wraps), at brightness v.
  pal(i, p, v = 1) {
    const j = (((p - Math.floor(p)) * 256) | 0) * 3;
    const o = i * 3;
    const lut = this.loopLut;
    this.out[o] = lut[j] * v;
    this.out[o + 1] = lut[j + 1] * v;
    this.out[o + 2] = lut[j + 2] * v;
  }

  // Colour p (0..1, dark to bright end) from the palette as a ramp.
  ramp(i, p, v = 1) {
    const j = ((clamp01(p) * 255) | 0) * 3;
    const o = i * 3;
    const lut = this.rampLut;
    this.out[o] = lut[j] * v;
    this.out[o + 1] = lut[j + 1] * v;
    this.out[o + 2] = lut[j + 2] * v;
  }

  // One of the palette's own colours, with hard edges between them.
  hard(i, p, v = 1) {
    const c = this.colors[Math.floor((p - Math.floor(p)) * this.colors.length) % this.colors.length];
    const o = i * 3;
    this.out[o] = c[0] * v;
    this.out[o + 1] = c[1] * v;
    this.out[o + 2] = c[2] * v;
  }

  add(i, r, g, b) {
    const o = i * 3;
    this.out[o] += r;
    this.out[o + 1] += g;
    this.out[o + 2] += b;
  }

  // Keep whichever is brighter: what is there already, or this.
  max(i, r, g, b) {
    const o = i * 3;
    const out = this.out;
    if (r > out[o]) out[o] = r;
    if (g > out[o + 1]) out[o + 1] = g;
    if (b > out[o + 2]) out[o + 2] = b;
  }

  white(i, v) {
    this.add(i, v, v, v);
  }

  // A colour to keep hold of (for a particle, say): [r, g, b].
  col(p) {
    const j = (((p - Math.floor(p)) * 256) | 0) * 3;
    return [this.loopLut[j], this.loopLut[j + 1], this.loopLut[j + 2]];
  }

  rcol(p) {
    const j = ((clamp01(p) * 255) | 0) * 3;
    return [this.rampLut[j], this.rampLut[j + 1], this.rampLut[j + 2]];
  }

  // A soft ball of light at a point in space: lights it up to twice `radius` away.
  glow(x, y, z, radius, r, g, b) {
    const L = this.L;
    const reach = radius * radius * 4;
    const lit = L.lit;
    for (let m = 0; m < lit.length; m++) {
      const i = lit[m];
      const dx = L.x[i] - x;
      const dy = L.y[i] - y;
      const dz = L.z[i] - z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d >= reach) continue;
      const w = (1 - d / reach) ** 2;
      this.max(i, r * w, g * w, b * w);
    }
  }
}

// ---- a block of space that remembers: the basis of the "warp" effects ----
//
// A coarse grid of colour filling the box. Each frame every cell takes the colour from a slightly
// different place in the previous frame (so the whole picture flows, swirls or zooms) and fades a
// little; then new colour is dropped in. The lights show the grid's colour where they sit.
export function makeGrid(L) {
  const R = 1.3; // the grid covers -R..R
  const nx = L.flat ? 44 : 20;
  const ny = nx;
  const nz = L.flat ? 1 : 20;
  let a = new Float32Array(nx * ny * nz * 3);
  let b = new Float32Array(a.length);
  const got = [0, 0, 0];
  const src = [0, 0, 0];

  const sample = (x, y, z) => {
    const gx = ((x / R + 1) / 2) * nx - 0.5;
    const gy = ((y / R + 1) / 2) * ny - 0.5;
    const gz = nz === 1 ? 0 : ((z / R + 1) / 2) * nz - 0.5;
    got[0] = got[1] = got[2] = 0;
    if (gx < -1 || gy < -1 || gz < -1 || gx > nx || gy > ny || gz > nz) return got;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const z0 = Math.floor(gz);
    const tx = gx - x0;
    const ty = gy - y0;
    const tz = gz - z0;
    for (let dz = 0; dz < (nz === 1 ? 1 : 2); dz++) {
      const iz = z0 + dz;
      if (iz < 0 || iz >= nz) continue;
      const wz = nz === 1 ? 1 : dz ? tz : 1 - tz;
      for (let dy = 0; dy < 2; dy++) {
        const iy = y0 + dy;
        if (iy < 0 || iy >= ny) continue;
        const wy = wz * (dy ? ty : 1 - ty);
        for (let dx = 0; dx < 2; dx++) {
          const ix = x0 + dx;
          if (ix < 0 || ix >= nx) continue;
          const w = wy * (dx ? tx : 1 - tx);
          const o = ((iz * ny + iy) * nx + ix) * 3;
          got[0] += a[o] * w;
          got[1] += a[o + 1] * w;
          got[2] += a[o + 2] * w;
        }
      }
    }
    return got;
  };

  return {
    // from(x, y, z, src): write into src where this cell's colour should be taken from.
    step(from, keep) {
      let o = 0;
      for (let iz = 0; iz < nz; iz++) {
        const z = nz === 1 ? 0 : (((iz + 0.5) / nz) * 2 - 1) * R;
        for (let iy = 0; iy < ny; iy++) {
          const y = (((iy + 0.5) / ny) * 2 - 1) * R;
          for (let ix = 0; ix < nx; ix++, o += 3) {
            const x = (((ix + 0.5) / nx) * 2 - 1) * R;
            from(x, y, z, src);
            const c = sample(src[0], src[1], src[2]);
            b[o] = c[0] * keep;
            b[o + 1] = c[1] * keep;
            b[o + 2] = c[2] * keep;
          }
        }
      }
      [a, b] = [b, a];
    },
    // Drop a soft ball of colour into the grid.
    splat(x, y, z, radius, r, g, bl) {
      if (nz === 1) {
        // A flat grid has no depth for the colour to spread into, so it needs less.
        r *= 0.5;
        g *= 0.5;
        bl *= 0.5;
      }
      const cell = (2 * R) / nx;
      const span = Math.ceil(radius / cell);
      const cx = Math.round(((x / R + 1) / 2) * nx - 0.5);
      const cy = Math.round(((y / R + 1) / 2) * ny - 0.5);
      const cz = nz === 1 ? 0 : Math.round(((z / R + 1) / 2) * nz - 0.5);
      for (let iz = cz - span; iz <= cz + span; iz++) {
        if (iz < 0 || iz >= nz) continue;
        for (let iy = cy - span; iy <= cy + span; iy++) {
          if (iy < 0 || iy >= ny) continue;
          for (let ix = cx - span; ix <= cx + span; ix++) {
            if (ix < 0 || ix >= nx) continue;
            const dx = (((ix + 0.5) / nx) * 2 - 1) * R - x;
            const dy = (((iy + 0.5) / ny) * 2 - 1) * R - y;
            const dz = nz === 1 ? 0 : (((iz + 0.5) / nz) * 2 - 1) * R - z;
            const w = 1 - (dx * dx + dy * dy + dz * dz) / (radius * radius);
            if (w <= 0) continue;
            const o = ((iz * ny + iy) * nx + ix) * 3;
            a[o] += r * w * w;
            a[o + 1] += g * w * w;
            a[o + 2] += bl * w * w;
          }
        }
      }
    },
    // Show the grid on the lights.
    show(f) {
      for (const i of L.lit) {
        const c = sample(L.x[i], L.y[i], L.z[i]);
        f.out[i * 3] = c[0];
        f.out[i * 3 + 1] = c[1];
        f.out[i * 3 + 2] = c[2];
      }
    },
  };
}

// ---- the engine ----

const SILENCE = { on: false, level: 0, bass: 0, mid: 0, treble: 0, beat: 0, hit: false, bands: new Float32Array(16) };
const FADE = 1.2; // seconds to blend from one effect into the next

export function createEngine(effects) {
  const byId = new Map(effects.map((e) => [e.id, e]));
  const palettes = new Map();
  const frame = new Frame();
  let L = null;
  let current = null; // { def, draw, buf, t }
  let previous = null;
  let fading = 0;
  let last = null;
  let out = null;
  let wanted = null; // the effect asked for, which may be before there are any lights

  const start = (id) => {
    const def = byId.get(id);
    if (!def || !L) return null;
    return { def, draw: def.make(L), buf: new Float32Array(L.n * 3), t: 0 };
  };

  const named = (id, brush) => {
    const key = id === 'brush' ? `brush${brush}` : id;
    if (!palettes.has(key)) {
      const p = paletteNamed(id);
      if (palettes.size > 200) palettes.clear(); // (own colours being tried out come in any number)
      palettes.set(key, id === 'brush' ? buildPalette(brushStops(brush), false) : buildPalette(p.stops, p.loop));
    }
    return palettes.get(key);
  };
  const mixes = new Map();
  const mixed = (mix) => {
    const key = mix.map(([id, share]) => `${id}${Math.round(share * 64)}`).join();
    if (!mixes.has(key)) {
      if (mixes.size > 60) mixes.clear();
      mixes.set(key, mixPalettes(mix.map(([id, share]) => [named(id), share])));
    }
    return mixes.get(key);
  };
  const paletteFor = (def, settings) => {
    // Colours on their way from one palette to another, for whichever effect (player.js).
    if (settings.colours?.length) return mixed(settings.colours);
    const own = settings.palette === 'own' || !settings.palette;
    // The morphing pattern (fx-morph.js) brings its own colours as a mix of palettes.
    if (own && def.morph && settings.mix?.length) return mixed(settings.mix);
    return named(own ? def.palette || 'rainbow' : settings.palette, settings.brush);
  };

  const run = (inst, dt, real, settings, audio) => {
    const { def, buf } = inst;
    // Effects with a `trail` leave what they drew behind, fading; the rest start from black.
    if (def.trail) {
      const keep = Math.exp(-def.trail * dt);
      for (let i = 0; i < buf.length; i++) buf[i] *= keep;
    } else buf.fill(0);
    inst.t += dt;
    frame.use(buf, paletteFor(def, settings));
    frame.L = L;
    frame.t = inst.t;
    frame.dt = dt;
    frame.real = real; // seconds on the clock since the last frame, whatever the speed setting
    frame.genes = settings.genes || null; // for the morphing pattern
    frame.size = settings.size;
    frame.freq = 1 / settings.size;
    frame.a = audio;
    frame.text = settings.text || '';
    inst.draw(frame);
  };

  return {
    setLights(geometry) {
      L = makeLights(geometry);
      out = new Uint8Array(L.n * 3);
      current = start(wanted);
      previous = null;
    },
    setEffect(id, { cut = false } = {}) {
      if (wanted === id) return;
      wanted = id;
      previous = cut ? null : current;
      fading = previous ? FADE : 0;
      current = start(id);
    },
    get effect() {
      return current?.def.id || null;
    },
    // now: milliseconds. settings: { palette, speed, size, brush, text }. Returns 3 bytes per light.
    render(now, settings, audio = SILENCE) {
      if (!L) return null;
      const real = last === null ? 0 : Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      // With music on, the bass pushes time along and the beat lifts the brightness.
      const musical = audio.on && current?.def.group !== 'music';
      const dt = real * settings.speed * (musical ? 0.6 + 1.6 * audio.bass : 1);
      const gain = musical ? 0.5 + 0.5 * Math.max(audio.beat, audio.level) : 1;
      if (current) run(current, dt, real, settings, audio);
      if (previous) {
        fading -= real;
        if (fading <= 0) previous = null;
        else run(previous, dt, real, settings, audio);
      }
      const mix = previous ? fading / FADE : 0;
      for (let i = 0; i < out.length; i++) {
        let v = current ? current.buf[i] : 0;
        if (previous) v = v * (1 - mix) + previous.buf[i] * mix;
        v *= gain;
        out[i] = v <= 0 ? 0 : v >= 1 ? 255 : v * 255;
      }
      return out;
    },
  };
}
