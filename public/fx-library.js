// The effects. Each one is a small function that paints the lights; see fx-core.js for what it is
// given. They are grouped by how they think about the lights:
//
//   flow      patterns that fill space and move through it
//   shape     patterns that follow the object the lights are on: its height, girth, surface and core
//   particles things that fly about, and light up whatever they pass
//   warp      colour that flows and smears, each frame built from the last (MilkDrop's trick)
//   strings   patterns that run along each string, ignoring where it hangs
//   sparkle   each light on its own
//   words     writing, as read from the viewpoint
//   music     driven by the microphone

import { TAU, clamp01, fract, smooth, noise, fbm, hash, makeGrid } from './fx-core.js';
import { NEAR } from './shape.js';
import { line, letters } from './fx-text.js';
import { makeMorph } from './fx-morph.js';

export const GROUPS = [
  { id: 'flow', name: 'Flow' },
  { id: 'shape', name: 'Shape' },
  { id: 'particles', name: 'Particles' },
  { id: 'warp', name: 'Warp' },
  { id: 'strings', name: 'Strings' },
  { id: 'sparkle', name: 'Sparkle' },
  { id: 'words', name: 'Words' },
  { id: 'music', name: 'Music' },
];

export const EFFECTS = [];
const add = (group, id, name, about, make, options = {}) => EFFECTS.push({ group, id, name, about, make, ...options });

// A pattern with no memory: `paint(f, i, x, y, z, L)` is called for every light, every frame.
const field = (paint) => (L) => (f) => {
  const { lit, x, y, z } = L;
  for (let m = 0; m < lit.length; m++) {
    const i = lit[m];
    paint(f, i, x[i], y[i], z[i], L);
  }
};

const rand = Math.random;
const spread = (size) => (rand() * 2 - 1) * size;
const pulse = (v) => v * v;
// A whole number that averages out to v: 2.3 is 2 most of the time and 3 now and then.
const whole = (v) => Math.floor(v) + (rand() < v - Math.floor(v) ? 1 : 0);

// A random direction: on a sphere in 3D, on a circle when the lights are laid flat.
function direction(L) {
  if (L.flat) {
    const a = rand() * TAU;
    return [Math.cos(a), Math.sin(a), 0];
  }
  const y = rand() * 2 - 1;
  const a = rand() * TAU;
  const r = Math.sqrt(1 - y * y);
  return [r * Math.cos(a), y, r * Math.sin(a)];
}

// The one pattern that can turn into another: see fx-morph.js. It has a screen of its own in the
// app rather than a place in the lists.
add('morph', 'morph', 'Morph', 'One pattern with many dials, turning smoothly from one effect into another.', makeMorph, { morph: true });

// ======================================================================= flow

add('flow', 'rainbow', 'Rainbow', 'Colour bands sweeping across, slowly changing direction.', (L) => (f) => {
  const a = f.t * 0.11;
  const dx = Math.cos(a);
  const dy = 0.45 + 0.3 * Math.sin(a * 0.7);
  const dz = Math.sin(a) * L.depth;
  for (const i of L.lit) f.pal(i, (L.x[i] * dx + L.y[i] * dy + L.z[i] * dz) * 0.4 * f.freq - f.t * 0.12);
});

add('flow', 'rise', 'Rise', 'Bands of colour climbing from the ground up.',
  field((f, i, x, y) => f.pal(i, y * 0.42 * f.freq - f.t * 0.25)));

add('flow', 'spin', 'Spin', 'Colours turning round the middle like a barber pole.',
  field((f, i, x, y, z, L) => f.pal(i, L.ang[i] / TAU + L.ax[i] * 0.33 * f.freq + f.t * 0.3)));

add('flow', 'pulse', 'Pulse', 'Shells of light expanding from the centre.', field((f, i, x, y, z, L) => {
  const r = L.r3[i];
  f.pal(i, r * 0.45 * f.freq - f.t * 0.14, 0.1 + 0.9 * pulse(0.5 + 0.5 * Math.sin(r * 7 * f.freq - f.t * 4.3)));
}));

add('flow', 'slice', 'Slice', 'A thin sheet of light sweeping back and forth, turning as it goes.', (L) => (f) => {
  const a = f.t / 7;
  const ca = Math.cos(a);
  const sa = Math.sin(a) * L.depth;
  const at = 1.15 * Math.sin(f.t / 1.1);
  const thick = 0.14 * f.size;
  const [r, g, b] = f.col(f.t * 0.05);
  for (const i of L.lit) {
    const d = L.x[i] * ca + L.y[i] * 0.35 + L.z[i] * sa - at;
    const v = Math.exp(-((d / thick) ** 2));
    const core = 0.8 * v * v;
    f.add(i, r * v + core, g * v + core, b * v + core);
  }
});

add('flow', 'plasma', 'Plasma', 'Slow rolling blobs of colour, the classic demo effect.', field((f, i, x, y, z, L) => {
  const s = f.freq;
  const t = f.t;
  const v = Math.sin(x * 3 * s + t) + Math.sin(y * 4 * s - t * 1.3) + Math.sin((x + y + z) * 2.5 * s + t * 0.7)
    + Math.sin(L.rad[i] * 4 * s - t);
  f.pal(i, v * 0.22 + t * 0.03);
}));

add('flow', 'lava', 'Lava lamp', 'Glowing blobs drifting up and down and merging.', (L) => (f) => {
  const balls = [];
  for (let k = 0; k < 5; k++) {
    balls.push(0.6 * Math.sin(f.t * 0.31 + k * 2.1), 0.8 * Math.sin(f.t * 0.23 + k * 1.3), 0.6 * Math.cos(f.t * 0.27 + k * 4.2) * L.depth);
  }
  const r2 = (0.36 * f.size) ** 2;
  for (const i of L.lit) {
    let sum = 0;
    for (let k = 0; k < 15; k += 3) {
      const dx = L.x[i] - balls[k];
      const dy = L.y[i] - balls[k + 1];
      const dz = L.z[i] - balls[k + 2];
      sum += r2 / (dx * dx + dy * dy + dz * dz + 0.01);
    }
    f.pal(i, sum * 0.1 + f.t * 0.02, 0.05 + 0.95 * smooth(0.8, 1.5, sum));
  }
}, { palette: 'lava' });

add('flow', 'aurora', 'Aurora', 'Shimmering curtains of northern lights.', field((f, i, x, y, z) => {
  const s = f.freq;
  const drift = noise(x * 1.3 * s + f.t * 0.12, z * 1.3 * s, f.t * 0.08);
  const curtain = noise(x * 3.5 * s + drift * 2, z * 3.5 * s + 4, f.t * 0.25);
  const rays = 0.75 + 0.25 * noise(x * 14 * s, f.t * 0.9, z * 14 * s);
  const height = smooth(-1.1, 0.3, y + drift * 0.5);
  f.pal(i, drift * 0.35 + y * 0.12 + f.t * 0.015, smooth(-0.25, 0.45, curtain) * height * rays);
}), { palette: 'aurora' });

add('flow', 'nebula', 'Nebula', 'Clouds of colour drifting slowly through the lights.', field((f, i, x, y, z) => {
  const s = 1.2 * f.freq;
  const v = fbm(x * s + f.t * 0.09, y * s - f.t * 0.04, z * s + f.t * 0.06);
  f.pal(i, v * 0.7 + f.t * 0.02, 0.08 + 0.92 * smooth(-0.35, 0.4, v));
}), { palette: 'violet' });

add('flow', 'caustics', 'Underwater', 'The rippling light on the bottom of a swimming pool.', field((f, i, x, y, z) => {
  const s = 1.8 * f.freq;
  const a = noise(x * s, y * s + f.t * 0.25, z * s);
  const b = noise(x * s + 5 + a * 1.6, y * s - f.t * 0.18, z * s + a * 1.6 + f.t * 0.1);
  const v = clamp01(1 - Math.abs(b) * 2.6) ** 3;
  f.ramp(i, 0.3 + 0.7 * v, 0.3 + 0.7 * v);
}), { palette: 'ocean' });

add('flow', 'fire', 'Fire', 'Flames licking upwards from the lowest lights.', field((f, i, x, y, z) => {
  const s = f.freq;
  const lick = fbm(x * 2.2 * s, y * 1.5 * s - f.t * 1.7, z * 2.2 * s + f.t * 0.2);
  const heat = clamp01(1.15 - (y + 1) * 0.62 + lick * 1.1);
  f.ramp(i, heat, Math.min(1, heat * 1.5));
}), { palette: 'fire' });

add('flow', 'candy', 'Candy cane', 'Hard-edged stripes twisting round the middle.',
  field((f, i, x, y, z, L) => f.hard(i, (L.ang[i] / TAU) * 2 + L.ax[i] * 1.1 * f.freq - f.t * 0.3)),
  { palette: 'christmas' });

add('flow', 'tunnel', 'Tunnel', 'Rings rushing outwards past you, with turning spokes.', field((f, i, x, y, z, L) => {
  const r = L.r3[i];
  const spokes = 0.3 + 0.7 * smooth(0, 0.5, Math.abs(Math.sin(L.ang[i] * 3 + Math.sin(f.t * 0.4) * 2)));
  f.pal(i, Math.log(r + 0.12) * 0.7 * f.freq - f.t * 0.45, spokes * (0.35 + 0.65 * smooth(0, 0.5, r)));
}), { palette: 'cyber' });

add('flow', 'ripples', 'Ripples', 'Raindrops on a pond: rings spreading from random lights.', (L) => {
  const drops = [];
  let next = 0;
  return (f) => {
    next -= f.dt;
    if ((next <= 0 || (f.a.on && f.a.hit)) && L.lit.length && drops.length < 8) {
      next = 0.35 + rand() * 0.6;
      const at = L.lit[(rand() * L.lit.length) | 0];
      drops.push({ x: L.x[at], y: L.y[at], z: L.z[at], age: 0, c: f.col(rand()) });
    }
    for (const d of drops) d.age += f.dt;
    while (drops.length && drops[0].age > 2.4) drops.shift();
    const thick = 0.085 * f.size;
    for (const i of L.lit) {
      for (const d of drops) {
        const dist = Math.hypot(L.x[i] - d.x, L.y[i] - d.y, L.z[i] - d.z);
        const w = Math.exp(-(((dist - d.age * 0.85) / thick) ** 2)) * (1 - d.age / 2.4);
        if (w > 0.01) f.add(i, d.c[0] * w, d.c[1] * w, d.c[2] * w);
      }
    }
  };
}, { palette: 'aurora' });

add('flow', 'lighthouse', 'Lighthouse', 'A beam sweeping round and round in the dark.', field((f, i, x, y, z, L) => {
  let d = L.ang[i] - f.t * 1.4;
  d -= Math.round(d / TAU) * TAU;
  const v = Math.exp(-((d / (0.3 * f.size)) ** 2)) * smooth(0.02, 0.2, L.rad[i]);
  f.ramp(i, 0.45 + 0.55 * v, 0.04 + 0.96 * v);
}), { palette: 'gold' });

add('flow', 'searchlights', 'Searchlights', 'Three coloured beams sweeping the sky from below.', (L) => (f) => {
  for (let k = 0; k < 3; k++) {
    const ox = (k - 1) * 0.7;
    const oy = -1.3;
    const oz = (k === 1 ? 0.5 : -0.3) * L.depth;
    let dx = 0.75 * Math.sin(f.t * (0.5 + k * 0.13) + k * 2);
    let dz = 0.75 * Math.cos(f.t * (0.37 + k * 0.11) + k) * L.depth;
    const len = Math.hypot(dx, 1, dz);
    dx /= len;
    dz /= len;
    const dy = 1 / len;
    const [r, g, b] = f.col(k / 3 + f.t * 0.02);
    const width = (0.2 * f.size) ** 2;
    for (const i of L.lit) {
      const vx = L.x[i] - ox;
      const vy = L.y[i] - oy;
      const vz = L.z[i] - oz;
      const along = vx * dx + vy * dy + vz * dz;
      if (along <= 0) continue;
      const w = Math.exp(-(vx * vx + vy * vy + vz * vz - along * along) / width);
      f.add(i, r * w, g * w, b * w);
    }
  }
}, { palette: 'neon' });

add('flow', 'blocks', 'Blocks', 'Space cut into cubes, each glowing and fading in its own colour.', field((f, i, x, y, z) => {
  const s = 2.2 * f.freq;
  const h = hash(Math.floor(x * s + 50), Math.floor(y * s + 50), Math.floor(z * s + 50));
  f.pal(i, h + f.t * 0.04, 0.06 + 0.94 * pulse(0.5 + 0.5 * Math.sin(f.t * (0.8 + h * 1.4) + h * 40)));
}), { palette: 'neon' });

add('flow', 'kaleido', 'Kaleidoscope', 'A six-fold mirrored pattern, always shifting.', field((f, i, x, y, z, L) => {
  const fold = Math.abs(fract((L.ang[i] / TAU) * 6) - 0.5) * 2;
  const v = noise(fold * 1.8 * f.freq + f.t * 0.2, L.rad[i] * 3 * f.freq - f.t * 0.3, (L.flat ? 0 : y) * 2 + f.t * 0.1);
  f.pal(i, v * 0.9 + f.t * 0.04, 0.15 + 0.85 * smooth(-0.45, 0.35, v));
}), { palette: 'sunset' });

add('flow', 'vortex', 'Vortex', 'Arms of colour spiralling into the middle.', field((f, i, x, y, z, L) => {
  const r = L.rad[i];
  f.pal(i, (L.ang[i] / TAU) * 2 - Math.log(r + 0.06) * 0.8 * f.freq + f.t * 0.45 + (L.flat ? 0 : y * 0.2), 0.25 + 0.75 * smooth(0, 0.6, r));
}));

add('flow', 'interference', 'Interference', 'Waves from three wandering points crossing each other.', (L) => (f) => {
  const p = [];
  for (let k = 0; k < 3; k++) {
    p.push(0.8 * Math.sin(f.t * 0.23 + k * 2.1), 0.8 * Math.cos(f.t * 0.19 + k * 1.7), 0.8 * Math.sin(f.t * 0.17 + k * 3.3) * L.depth);
  }
  for (const i of L.lit) {
    let v = 0;
    for (let k = 0; k < 9; k += 3) v += Math.sin(Math.hypot(L.x[i] - p[k], L.y[i] - p[k + 1], L.z[i] - p[k + 2]) * 12 * f.freq - f.t * 3.5);
    v /= 3;
    f.pal(i, v * 0.3 + f.t * 0.03, 0.08 + 0.92 * pulse(0.5 + 0.5 * v));
  }
}, { palette: 'cyber' });

add('flow', 'matrix', 'Digital rain', 'Green streaks falling in columns, each at its own pace.', field((f, i, x, y, z) => {
  const s = 6 * f.freq;
  const h = hash(Math.floor(x * s + 40), Math.floor(z * s + 40), 9);
  const head = 1.4 - fract(f.t * (0.18 + h * 0.3) + h * 7) * 3.6;
  const above = y - head;
  if (above < 0) return;
  const v = Math.exp(-above * 2.6);
  f.ramp(i, above < 0.09 ? 1 : 0.25 + v * 0.5, v);
}), { palette: 'matrix' });

add('flow', 'wireframe', 'Wireframe', 'Thin lines of light tracing the shape: rings climbing, spokes turning.', field((f, i, x, y, z, L) => {
  const line = (v) => Math.max(0, Math.cos(v * TAU)) ** 14;
  const v = Math.max(line(L.ax[i] * 2.2 * f.freq - f.t * 0.35), line((L.ang[i] / TAU) * 6 + f.t * 0.08) * 0.8);
  f.pal(i, L.ax[i] * 0.2 + f.t * 0.03, 0.03 + 0.97 * v);
}), { palette: 'cyber' });

add('flow', 'gradient', 'Sky', 'A soft gradient from bottom to top, drifting through the palette.', field((f, i, x, y, z) => {
  f.pal(i, y * 0.22 * f.freq + f.t * 0.025 + noise(x * 1.5, z * 1.5, f.t * 0.1) * 0.05);
}), { palette: 'sunset' });

add('flow', 'breathe', 'Breathe', 'Everything glows and dims together, slowly changing colour.', field((f, i, x, y, z, L) => {
  f.pal(i, f.t * 0.025 + L.r3[i] * 0.06 * f.freq, 0.12 + 0.88 * pulse(0.5 + 0.5 * Math.sin(f.t * 1.1 - L.r3[i] * 0.8)));
}), { palette: 'sunset' });

add('flow', 'scanner', 'Scanner', 'Bars of colour passing through from side to side, top to bottom, front to back.', (L) => (f) => {
  // One sheet per axis, each a different colour, like a 3D scanner taking the shape's measure.
  const thick = 0.11 * f.size;
  const at = [Math.sin(f.t * 0.9), Math.sin(f.t * 0.7 + 2), Math.sin(f.t * 0.55 + 4)];
  const cols = [f.col(0), f.col(1 / 3), f.col(2 / 3)];
  for (const i of L.lit) {
    const p = [L.x[i], L.y[i], L.z[i]];
    for (let k = 0; k < (L.flat ? 2 : 3); k++) {
      const w = Math.exp(-(((p[k] - at[k] * 1.1) / thick) ** 2));
      f.add(i, cols[k][0] * w, cols[k][1] * w, cols[k][2] * w);
    }
  }
}, { palette: 'neon' });

// ====================================================================== shape
//
// These read L.shape (see shape.js): where each light is on the object itself, rather than in
// the room. They need the 3D map to look their best, but run on a flat layout too.

add('shape', 'grow', 'Grow', 'Light climbs from the base, out along the branches to the tips, then sinks back.', (L) => {
  const S = L.shape;
  return (f) => {
    // The front runs out to the tips and a little beyond, rests, then draws back.
    const beat = fract(f.t * 0.11);
    const front = beat < 0.55 ? smooth(0, 0.55, beat) * 1.25 : beat < 0.7 ? 1.25 : (1 - smooth(0.7, 1, beat)) * 1.25;
    for (const i of L.lit) {
      const p = S.path[i];
      if (p > front) continue;
      const edge = Math.exp(-(front - p) * 9 * f.freq); // brightest just behind the front
      f.pal(i, p * 0.8 - f.t * 0.05, 0.25 + 0.75 * edge);
      if (edge > 0.6) f.white(i, (edge - 0.6) * 0.8);
    }
  };
});

add('shape', 'core', 'Heart', 'A glowing core that beats, each beat spreading out to the surface.', (L) => {
  const S = L.shape;
  return (f) => {
    for (const i of L.lit) {
      const inward = 1 - S.skin[i];
      const beat = pulse(0.5 + 0.5 * Math.sin(S.skin[i] * 5 * f.freq - f.t * 3.2));
      f.ramp(i, 0.25 + 0.75 * inward, 0.12 + 0.5 * inward * inward + 0.55 * beat * (0.35 + 0.65 * inward));
    }
  };
});

add('shape', 'sun', 'Sun', 'A light circling the shape: a lit side, a dark side and a bright rim.', (L) => {
  const S = L.shape;
  return (f) => {
    const a = f.t * 0.5;
    const up = 0.35 + 0.3 * Math.sin(f.t * 0.17);
    const len = Math.hypot(1, up);
    const sx = Math.cos(a) / len;
    const sy = up / len;
    const sz = (Math.sin(a) * L.depth) / len;
    for (const i of L.lit) {
      const facing = S.nx[i] * sx + S.ny[i] * sy + S.nz[i] * sz;
      const lit = clamp01(facing * 0.75 + 0.25) * (0.35 + 0.65 * S.skin[i]);
      const rim = pulse(clamp01(1 - Math.abs(facing) * 2.2)) * S.skin[i];
      f.ramp(i, 0.2 + 0.8 * lit, 0.04 + 0.96 * lit * lit);
      f.white(i, rim * 0.35);
    }
  };
});

add('shape', 'skin', 'Skin ripples', 'Rings spreading over the surface from where drops land, following its curves.', (L) => {
  const S = L.shape;
  const drops = [];
  let due = 0;
  const outer = L.lit.filter((i) => S.skin[i] > 0.55);
  return (f) => {
    due -= f.dt;
    if (due <= 0 && outer.length) {
      const at = outer[Math.floor(rand() * outer.length)];
      drops.push({ far: S.from([at]), age: 0, hue: rand() });
      if (drops.length > 4) drops.shift();
      due = 0.9 + rand() * 0.9;
    }
    for (const i of L.lit) f.ramp(i, 0.15, 0.05);
    for (const d of drops) {
      d.age += f.dt;
      const radius = d.age * 0.55;
      const fade = Math.exp(-d.age * 0.55);
      const c = f.col(d.hue);
      for (const i of L.lit) {
        const off = (d.far[i] - radius) * 5 * f.freq;
        if (off > 1.5 || off < -4) continue;
        // A bright ring with a fading wake behind it.
        const v = (off > 0 ? Math.exp(-off * off * 2.5) : Math.exp(off * 0.9)) * fade * (0.4 + 0.6 * S.skin[i]);
        f.max(i, c[0] * v, c[1] * v, c[2] * v);
      }
    }
  };
});

add('shape', 'wrap', 'Ribbon', 'Hard-edged ribbons wound round the shape from bottom to top, turning.', (L) => {
  const S = L.shape;
  return (f) => {
    for (const i of L.lit) {
      const p = S.ang[i] / TAU + S.h[i] * 1.6 * f.freq - f.t * 0.12;
      const across = fract(p * 3);
      // Each ribbon is bright along its middle and dark at its edges; the core glows faintly.
      const band = pulse(Math.sin(across * Math.PI));
      f.hard(i, p, (0.15 + 0.85 * band) * (0.3 + 0.7 * S.out[i]));
    }
  };
});

add('shape', 'fill', 'Fill up', 'The shape fills with light like a glass, a bright line at the surface, then drains.', (L) => {
  const S = L.shape;
  return (f) => {
    const beat = fract(f.t * 0.09);
    const level = beat < 0.6 ? smooth(0, 0.6, beat) * 1.08 : beat < 0.72 ? 1.08 : (1 - smooth(0.72, 1, beat)) * 1.08;
    for (const i of L.lit) {
      // A slow slop on the surface, more at the edge than in the middle.
      const wave = 0.02 * Math.sin(S.ang[i] * 2 + f.t * 2.1) * S.out[i];
      const under = level + wave - S.fill[i];
      if (under < 0) continue;
      const line = Math.exp(-under * 26);
      f.pal(i, S.fill[i] * 0.5 + f.t * 0.03, 0.3 + 0.2 * S.skin[i]);
      f.white(i, line * 0.7);
    }
  };
});

add('shape', 'creep', 'Frost', 'Frost creeping from light to neighbouring light until it covers everything, then melting.', (L) => {
  const S = L.shape;
  const cold = new Float32Array(L.n); // 0 clear .. 1 frozen
  let melting = false;
  let wait = 0;
  const seed = () => {
    for (let k = 0; k < 3; k++) cold[L.lit[Math.floor(rand() * L.lit.length)]] = 1;
  };
  if (L.lit.length) seed();
  return (f) => {
    const step = Math.min(0.1, f.dt);
    let total = 0;
    for (const i of L.lit) {
      if (melting) cold[i] = Math.max(0, cold[i] - step * (0.25 + 0.5 * L.rnd[i]));
      else if (cold[i] < 1) {
        // Each frozen neighbour passes it on, nearer ones faster.
        let push = 0;
        for (let k = 0; k < NEAR; k++) {
          const j = S.near[i * NEAR + k];
          if (j < 0) break;
          if (cold[j] > 0.6) push += 1 / (1 + k);
        }
        cold[i] = Math.min(1, cold[i] + step * push * (1.2 + L.rnd[i]) / f.size);
      }
      total += cold[i];
      const v = cold[i];
      f.ramp(i, 0.35 + 0.65 * v, 0.03 + 0.6 * v);
      // Fresh frost glints.
      if (v > 0.15 && v < 0.95) f.white(i, 0.5 * Math.sin(v * Math.PI));
      else if (v >= 0.95 && hash(i, Math.floor(f.t * 6)) > 0.985) f.white(i, 0.6);
    }
    const share = total / (L.lit.length || 1);
    if (!melting && share > 0.97) {
      wait += f.dt;
      if (wait > 2.5) melting = true;
    } else if (melting && share < 0.02) {
      melting = false;
      wait = 0;
      seed();
    }
  };
});

add('shape', 'snowfall', 'Snowfall', 'Snow settling on the tops of things and building up, while the inside glows.', (L) => {
  const S = L.shape;
  const snow = new Float32Array(L.n);
  return (f) => {
    const step = Math.min(0.1, f.dt);
    for (const i of L.lit) {
      // Snow lands where the surface faces up, more the more exposed the light is.
      const catches = clamp01(S.ny[i] * 0.8 + 0.35) * S.skin[i];
      if (rand() < step * 0.9 * catches) snow[i] = Math.min(1, snow[i] + 0.25 + rand() * 0.3);
      snow[i] = Math.max(0, snow[i] - step * 0.035);
      // Now and then a load slides off to the light below.
      if (snow[i] > 0.9 && rand() < step * 0.15) snow[i] = 0.2;
      const inside = 1 - S.skin[i];
      f.ramp(i, 0.25 + 0.5 * inside, 0.1 + 0.35 * inside);
      const s = snow[i];
      f.max(i, s * 0.85, s * 0.92, s);
      if (s > 0.5 && hash(i, Math.floor(f.t * 5)) > 0.97) f.white(i, 0.4);
    }
  };
});

// ================================================================== particles

add('particles', 'fireworks', 'Fireworks', 'Rockets climb, burst into spheres of sparks, and the sparks drift down.', (L) => {
  const rockets = [];
  const sparks = [];
  let next = 0.2;
  return (f) => {
    next -= f.dt;
    if ((next <= 0 || (f.a.on && f.a.hit)) && rockets.length < 4) {
      next = 0.45 + rand() * 1.1;
      rockets.push({ x: spread(0.65), y: -1.2, z: spread(0.65) * L.depth, vy: 1.8 + rand() * 0.5, top: -0.1 + rand() * 0.8, p: rand() });
    }
    for (let k = rockets.length - 1; k >= 0; k--) {
      const r = rockets[k];
      r.y += r.vy * f.dt;
      f.glow(r.x, r.y, r.z, 0.09, 0.9, 0.7, 0.4);
      if (r.y < r.top) continue;
      rockets.splice(k, 1);
      // The burst: one colour, or two; sometimes a crackling one.
      const two = rand() < 0.4;
      const crackle = rand() < 0.3;
      const power = 0.65 + rand() * 0.45;
      for (let m = 0; m < 64; m++) {
        const d = direction(L);
        const v = power * (0.82 + rand() * 0.18);
        const life = 1.2 + rand() * 0.9;
        sparks.push({
          x: r.x, y: r.y, z: r.z, vx: d[0] * v, vy: d[1] * v, vz: d[2] * v, life, max: life, crackle,
          c: f.col(r.p + (two && m % 2 ? 0.33 : 0) + spread(0.03)), radius: 0.15,
        });
      }
      sparks.push({ x: r.x, y: r.y, z: r.z, vx: 0, vy: 0, vz: 0, life: 0.14, max: 0.14, c: [1, 1, 1], radius: 0.5 });
    }
    const drag = Math.exp(-1.7 * f.dt);
    for (let k = sparks.length - 1; k >= 0; k--) {
      const s = sparks[k];
      s.life -= f.dt;
      if (s.life <= 0) {
        sparks[k] = sparks[sparks.length - 1];
        sparks.pop();
        continue;
      }
      s.vx *= drag;
      s.vy = s.vy * drag - 0.42 * f.dt;
      s.vz *= drag;
      s.x += s.vx * f.dt;
      s.y += s.vy * f.dt;
      s.z += s.vz * f.dt;
      let w = (s.life / s.max) ** 1.3;
      if (s.crackle && s.life < s.max * 0.6) w *= rand() < 0.5 ? 1.4 : 0.15;
      f.glow(s.x, s.y, s.z, s.radius * f.size, s.c[0] * w, s.c[1] * w, s.c[2] * w);
    }
  };
}, { trail: 5 });

add('particles', 'fountain', 'Fountain', 'A jet of sparks thrown up from the bottom, arcing over and falling.', (L) => {
  const drops = [];
  return (f) => {
    const rate = 70 * (f.a.on ? 0.4 + 1.6 * f.a.level : 1);
    for (let k = 0; k < rate * f.dt + rand(); k++) {
      if (drops.length > 140) break;
      drops.push({ x: 0, y: -1.05, z: 0, vx: spread(0.42), vy: 1.75 + rand() * 0.45, vz: spread(0.42) * L.depth, age: 0 });
    }
    for (let k = drops.length - 1; k >= 0; k--) {
      const d = drops[k];
      d.age += f.dt;
      d.vy -= 1.6 * f.dt;
      d.x += d.vx * f.dt;
      d.y += d.vy * f.dt;
      d.z += d.vz * f.dt;
      if (d.y < -1.3) {
        drops[k] = drops[drops.length - 1];
        drops.pop();
        continue;
      }
      const c = f.col(d.age * 0.28 + f.t * 0.03);
      f.glow(d.x, d.y, d.z, 0.12 * f.size, c[0], c[1], c[2]);
    }
  };
}, { trail: 9, palette: 'aurora' });

add('particles', 'meteors', 'Meteors', 'Shooting stars streaking across, leaving fading tails.', (L) => {
  const stars = [];
  let next = 0;
  return (f) => {
    next -= f.dt;
    if (next <= 0 || (f.a.on && f.a.hit)) {
      next = 0.15 + rand() * 0.45;
      const d = direction(L);
      const vy = -0.5 - rand() * 0.7;
      const len = Math.hypot(d[0], vy, d[2]);
      const speed = 1.6 + rand();
      stars.push({
        x: spread(1) - (d[0] / len) * 1.2, y: 1.3, z: (spread(1) - (d[2] / len) * 1.2) * L.depth,
        vx: (d[0] / len) * speed, vy: (vy / len) * speed, vz: (d[2] / len) * speed, c: f.col(rand()),
      });
    }
    for (let k = stars.length - 1; k >= 0; k--) {
      const s = stars[k];
      // Step in small pieces so a fast star draws an unbroken tail.
      for (let step = 0; step < 3; step++) {
        s.x += (s.vx * f.dt) / 3;
        s.y += (s.vy * f.dt) / 3;
        s.z += (s.vz * f.dt) / 3;
        f.glow(s.x, s.y, s.z, 0.16 * f.size, s.c[0] * 0.7 + 0.5, s.c[1] * 0.7 + 0.5, s.c[2] * 0.7 + 0.5);
      }
      if (s.y < -1.4 || Math.abs(s.x) > 1.8 || Math.abs(s.z) > 1.8) stars.splice(k, 1);
    }
  };
}, { trail: 1.8, palette: 'ice' });

add('particles', 'fireflies', 'Fireflies', 'A handful of glowing dots wandering about and blinking.', (L) => {
  const flies = Array.from({ length: 14 }, (_, k) => ({ x: spread(0.9), y: spread(0.9), z: spread(0.9) * L.depth, k }));
  return (f) => {
    for (const fly of flies) {
      const t = f.t * 0.25 + fly.k * 31;
      fly.x = clamp01((fly.x + noise(t, fly.k) * 0.5 * f.dt + 1) / 2) * 2 - 1;
      fly.y = clamp01((fly.y + noise(t, fly.k + 40) * 0.5 * f.dt + 1) / 2) * 2 - 1;
      fly.z = (clamp01((fly.z + noise(t, fly.k + 80) * 0.5 * f.dt + 1) / 2) * 2 - 1) * L.depth;
      const v = Math.max(0, Math.sin(f.t * (0.9 + (fly.k % 5) * 0.17) + fly.k * 1.9)) ** 3;
      const c = f.col(fly.k / 14);
      f.glow(fly.x, fly.y, fly.z, 0.2 * f.size, c[0] * v, c[1] * v, c[2] * v);
    }
    for (const i of L.lit) f.max(i, 0, 0.012, 0.03);
  };
}, { trail: 4, palette: 'glow' });

add('particles', 'snow', 'Snow', 'Soft flakes drifting down through a cold blue dusk.', (L) => {
  const flakes = Array.from({ length: 46 }, (_, k) => ({ x: spread(1.1), y: spread(1.2), z: spread(1.1) * L.depth, v: 0.22 + rand() * 0.3, k }));
  return (f) => {
    const dusk = f.rcol(0.22);
    for (const i of L.lit) f.max(i, dusk[0] * 0.35, dusk[1] * 0.35, dusk[2] * 0.35);
    const white = f.rcol(0.95);
    for (const s of flakes) {
      s.y -= s.v * f.dt;
      if (s.y < -1.25) {
        s.y = 1.25;
        s.x = spread(1.1);
        s.z = spread(1.1) * L.depth;
      }
      const sway = Math.sin(f.t * 0.8 + s.k) * 0.08;
      f.glow(s.x + sway, s.y, s.z, 0.12 * f.size, white[0], white[1], white[2]);
    }
  };
}, { palette: 'ice' });

add('particles', 'storm', 'Storm', 'Rain streaking down, and now and then lightning.', (L) => {
  const drops = Array.from({ length: 30 }, () => ({ x: spread(1.1), y: spread(1.3), z: spread(1.1) * L.depth }));
  let flash = 0;
  let wait = 2;
  let fx = 0;
  let fz = 0;
  return (f) => {
    const rain = f.rcol(0.7);
    const reach = (0.1 * f.size) ** 2;
    for (const d of drops) {
      d.y -= 2.6 * f.dt;
      if (d.y < -1.6) {
        d.y = 1.3 + rand() * 0.5;
        d.x = spread(1.1);
        d.z = spread(1.1) * L.depth;
      }
    }
    wait -= f.dt;
    if (wait <= 0 || (f.a.on && f.a.hit && rand() < 0.3)) {
      wait = 1.5 + rand() * 4;
      flash = 1;
      fx = spread(0.8);
      fz = spread(0.8) * L.depth;
    }
    flash *= Math.exp(-5 * f.dt);
    if (flash > 0.15 && rand() < 0.12) flash = Math.min(1, flash * 2.2); // the flicker of a second strike
    for (const i of L.lit) {
      let v = 0;
      for (const d of drops) {
        const up = L.y[i] - d.y;
        if (up < 0 || up > 0.5) continue;
        const side = (L.x[i] - d.x) ** 2 + (L.z[i] - d.z) ** 2;
        if (side < reach) v = Math.max(v, (1 - up / 0.5) * (1 - side / reach));
      }
      const bolt = flash * (0.3 + 0.7 * Math.exp(-((L.x[i] - fx) ** 2 + (L.z[i] - fz) ** 2) / 0.35));
      f.ramp(i, 0.12, 0.25);
      f.add(i, rain[0] * v + bolt, rain[1] * v + bolt, rain[2] * v + bolt * 1.1);
    }
  };
}, { palette: 'ice' });

add('particles', 'balls', 'Bouncing balls', 'Coloured balls bouncing around inside the lights.', (L) => {
  const balls = Array.from({ length: 6 }, (_, k) => ({
    x: spread(0.7), y: rand() * 0.8, z: spread(0.7) * L.depth, vx: spread(0.9), vy: 0, vz: spread(0.9) * L.depth, k,
  }));
  return (f) => {
    for (const b of balls) {
      b.vy -= 2.4 * f.dt;
      b.x += b.vx * f.dt;
      b.y += b.vy * f.dt;
      b.z += b.vz * f.dt;
      if (b.y < -1) {
        b.y = -1;
        b.vy = 1.9 + rand() * 0.5; // a little kick each bounce, so they never settle
      }
      if (Math.abs(b.x) > 1) {
        b.x = Math.sign(b.x);
        b.vx = -b.vx;
      }
      if (Math.abs(b.z) > 1) {
        b.z = Math.sign(b.z);
        b.vz = -b.vz;
      }
      const c = f.col(b.k / 6 + f.t * 0.01);
      f.glow(b.x, b.y, b.z, 0.2 * f.size, c[0] * 1.6, c[1] * 1.6, c[2] * 1.6);
    }
  };
}, { trail: 14 });

add('particles', 'orbits', 'Orbits', 'Comets circling the centre on tilted rings, trailing light.', (L) => {
  const comets = Array.from({ length: 5 }, (_, k) => ({ r: 0.45 + k * 0.13, tilt: spread(1.1), lean: rand() * TAU, speed: 1.6 - k * 0.2, k }));
  return (f) => {
    for (const c of comets) {
      const a = f.t * c.speed + c.k * 1.3;
      // A circle in the flat plane, tipped over (in 3D) by `tilt` round an axis pointing along `lean`.
      const px = Math.cos(a) * c.r;
      const pz = Math.sin(a) * c.r;
      let x = px;
      let y = pz;
      let z = 0;
      if (!L.flat) {
        const ct = Math.cos(c.tilt);
        const st = Math.sin(c.tilt);
        const cl = Math.cos(c.lean);
        const sl = Math.sin(c.lean);
        const yy = pz * st;
        const zz = pz * ct;
        x = px * cl - zz * sl;
        y = yy;
        z = px * sl + zz * cl;
      }
      const col = f.col(c.k / 5 + f.t * 0.02);
      f.glow(x, y, z, 0.18 * f.size, col[0] + 0.3, col[1] + 0.3, col[2] + 0.3);
    }
  };
}, { trail: 2.2, palette: 'neon' });

add('particles', 'swarm', 'Swarm', 'A school of sparks chasing a point that darts about.', (L) => {
  const fish = Array.from({ length: 26 }, (_, k) => ({ x: spread(0.5), y: spread(0.5), z: spread(0.5) * L.depth, vx: 0, vy: 0, vz: 0, k }));
  return (f) => {
    const tx = 0.75 * Math.sin(f.t * 0.7);
    const ty = 0.75 * Math.sin(f.t * 0.53 + 1);
    const tz = 0.75 * Math.cos(f.t * 0.61) * L.depth;
    const dt = Math.min(f.dt, 0.05);
    for (const s of fish) {
      const jit = f.t * 0.8 + s.k * 13;
      s.vx += ((tx - s.x) * 3 + noise(jit, 1) * 4) * dt;
      s.vy += ((ty - s.y) * 3 + noise(jit, 2) * 4) * dt;
      s.vz += ((tz - s.z) * 3 + noise(jit, 3) * 4) * dt * L.depth;
      const drag = Math.exp(-1.4 * dt);
      s.vx *= drag;
      s.vy *= drag;
      s.vz *= drag;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      const c = f.col(s.k / 26 * 0.4 + f.t * 0.03);
      f.glow(s.x, s.y, s.z, 0.15 * f.size, c[0], c[1], c[2]);
    }
  };
}, { trail: 3, palette: 'cyber' });

add('particles', 'hyperspace', 'Hyperspace', 'Stars streaming out from the centre, faster and faster.', (L) => {
  const stars = [];
  return (f) => {
    while (stars.length < 46) {
      const d = direction(L);
      stars.push({ d, r: 0.03 + rand() * 0.25, v: 0.25 + rand() * 0.5, c: f.col(rand()) });
    }
    for (let k = stars.length - 1; k >= 0; k--) {
      const s = stars[k];
      s.v *= Math.exp(1.5 * f.dt);
      s.r += s.v * f.dt;
      if (s.r > 1.9) {
        stars.splice(k, 1);
        continue;
      }
      const w = smooth(0, 0.5, s.r);
      f.glow(s.d[0] * s.r, s.d[1] * s.r, s.d[2] * s.r, 0.1 * f.size, (s.c[0] * 0.5 + 0.5) * w, (s.c[1] * 0.5 + 0.5) * w, (s.c[2] * 0.5 + 0.5) * w);
    }
  };
}, { trail: 4.5, palette: 'ice' });

add('particles', 'lanterns', 'Lanterns', 'Big soft lanterns floating slowly upwards.', (L) => {
  const lamps = Array.from({ length: 9 }, (_, k) => ({ x: spread(0.9), y: spread(1.3), z: spread(0.9) * L.depth, v: 0.1 + rand() * 0.12, k }));
  return (f) => {
    for (const s of lamps) {
      s.y += s.v * f.dt;
      if (s.y > 1.5) {
        s.y = -1.5;
        s.x = spread(0.9);
        s.z = spread(0.9) * L.depth;
      }
      const flicker = 0.8 + 0.2 * noise(f.t * 3, s.k * 9);
      const c = f.rcol(0.55 + (s.k % 3) * 0.12);
      f.glow(s.x + Math.sin(f.t * 0.3 + s.k) * 0.1, s.y, s.z, 0.3 * f.size, c[0] * flicker, c[1] * flicker, c[2] * flicker);
    }
  };
}, { palette: 'gold' });

// ======================================================================= warp

// Rotate (x, y, z) by `angle` in the plane the effects spin in: flat on the page when the lights are
// laid flat, round the vertical axis in 3D.
const turn = (L, x, y, z, angle, src) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (L.flat) {
    src[0] = x * c - y * s;
    src[1] = x * s + y * c;
    src[2] = 0;
  } else {
    src[0] = x * c - z * s;
    src[1] = y;
    src[2] = x * s + z * c;
  }
};

const punch = (f) => (f.a.on ? 0.5 + 2.5 * f.a.beat : 1);

add('warp', 'warpdrive', 'Warp drive', 'Colour pours out of the centre and streams past, slowly twisting.', (L) => {
  const grid = makeGrid(L);
  return (f) => {
    const zoom = Math.exp(-0.9 * f.dt);
    const twist = 0.35 * f.dt * Math.sin(f.t * 0.2);
    grid.step((x, y, z, src) => turn(L, x * zoom, y * zoom, z * zoom, twist, src), Math.exp(-1.2 * f.dt));
    for (let k = 0; k < 3; k++) {
      const a = f.t * 1.3 + (k * TAU) / 3;
      const c = f.col(f.t * 0.07 + k / 3);
      const w = 6.5 * f.dt * punch(f);
      grid.splat(0.2 * Math.cos(a), 0.2 * Math.sin(a * 0.8), 0.2 * Math.sin(a) * L.depth, 0.26 * f.size, c[0] * w, c[1] * w, c[2] * w);
    }
    grid.show(f);
  };
});

add('warp', 'whirlpool', 'Whirlpool', 'Colour dropped at the rim is drawn round and down into the middle.', (L) => {
  const grid = makeGrid(L);
  return (f) => {
    const pull = Math.exp(0.45 * f.dt);
    grid.step((x, y, z, src) => {
      const r = L.flat ? Math.hypot(x, y) : Math.hypot(x, z);
      turn(L, x * pull, L.flat ? y * pull : y, z * pull, (1.1 * f.dt) / (r + 0.35), src);
    }, Math.exp(-0.35 * f.dt));
    for (let k = 0; k < 4; k++) {
      const a = f.t * 0.25 + (k * TAU) / 4;
      const c = f.col(f.t * 0.05 + k / 4);
      const w = 18 * f.dt * punch(f);
      const h = L.flat ? 0 : 0.7 * Math.sin(f.t * 0.4 + k * 2);
      const pos = [0, 0, 0];
      turn(L, 0.95, L.flat ? 0 : h, 0, a, pos);
      grid.splat(pos[0], pos[1], pos[2], 0.28 * f.size, c[0] * w, c[1] * w, c[2] * w);
    }
    grid.show(f);
  };
}, { palette: 'aurora' });

add('warp', 'smoke', 'Smoke', 'Coloured smoke rising from the bottom, curling as it goes.', (L) => {
  const grid = makeGrid(L);
  return (f) => {
    grid.step((x, y, z, src) => {
      src[0] = x - noise(x * 1.6, y * 1.6 - f.t * 0.3, z * 1.6) * 0.45 * f.dt;
      src[1] = y - 0.55 * f.dt;
      src[2] = z - noise(x * 1.6 + 9, y * 1.6 - f.t * 0.3, z * 1.6 + 4) * 0.45 * f.dt * L.depth;
    }, Math.exp(-0.45 * f.dt));
    for (let k = 0; k < 3; k++) {
      const c = f.col(f.t * 0.04 + k * 0.21);
      const w = 9 * f.dt * punch(f);
      grid.splat(0.75 * Math.sin(f.t * 0.3 + k * 2.1), -1.05, 0.75 * Math.cos(f.t * 0.23 + k * 1.4) * L.depth, 0.3 * f.size, c[0] * w, c[1] * w, c[2] * w);
    }
    grid.show(f);
  };
}, { palette: 'sunset' });

add('warp', 'ink', 'Ink', 'Drops of ink in water, pulled into threads by slow currents.', (L) => {
  const grid = makeGrid(L);
  return (f) => {
    grid.step((x, y, z, src) => {
      const t = f.t * 0.12;
      src[0] = x + noise(y * 1.3 + 3, z * 1.3 + t, t) * 0.9 * f.dt;
      src[1] = y + noise(z * 1.3 + 8, x * 1.3 - t, t + 5) * 0.9 * f.dt;
      src[2] = z + noise(x * 1.3 + 1, y * 1.3 + t, t + 9) * 0.9 * f.dt * L.depth;
    }, Math.exp(-0.22 * f.dt));
    for (let k = 0; k < 2; k++) {
      const c = f.col(f.t * 0.035 + k * 0.5);
      const w = 14 * f.dt * punch(f);
      grid.splat(0.8 * noise(f.t * 0.17, k * 5), 0.8 * noise(f.t * 0.17, k * 5 + 20), 0.8 * noise(f.t * 0.17, k * 5 + 40) * L.depth, 0.24 * f.size, c[0] * w, c[1] * w, c[2] * w);
    }
    grid.show(f);
  };
}, { palette: 'neon' });

add('warp', 'galaxy', 'Galaxy', 'Spiral arms winding round a bright core.', (L) => {
  const grid = makeGrid(L);
  return (f) => {
    grid.step((x, y, z, src) => {
      const r = L.flat ? Math.hypot(x, y) : Math.hypot(x, z);
      turn(L, x * Math.exp(0.12 * f.dt), y, z * Math.exp(0.12 * f.dt), (1.6 * f.dt) / (r * 1.5 + 0.3), src);
      if (!L.flat) src[1] = y * Math.exp(0.25 * f.dt); // settle towards the disc
    }, Math.exp(-0.5 * f.dt));
    const w = 30 * f.dt * punch(f);
    for (let k = 0; k < 2; k++) {
      // Fed in bursts, so the arms are strings of knots rather than a smooth smear.
      const burst = 0.15 + 1.7 * Math.max(0, Math.sin(f.t * 2.1 + k * 2)) ** 2;
      const c = f.col(f.t * 0.11 + k * 0.5).map((v) => v * burst);
      const pos = [0, 0, 0];
      turn(L, 0.85, 0, 0, k * Math.PI + f.t * 0.05, pos);
      grid.splat(pos[0], pos[1], pos[2], 0.26 * f.size, c[0] * w, c[1] * w, c[2] * w);
    }
    grid.splat(0, 0, 0, 0.3 * f.size, w * 0.5, w * 0.45, w * 0.35);
    grid.show(f);
  };
}, { palette: 'violet' });

// ==================================================================== strings

add('strings', 'chase', 'Chase', 'A comet running along each string.', field((f, i, x, y, z, L) => {
  const behind = (((f.t * 12 - L.k[i]) % 16) + 16) % 16;
  f.pal(i, L.str[i] * 0.382 + f.t * 0.01, 0.05 + 0.95 * Math.max(0, 1 - behind / (7 * f.size)) ** 2);
}));

add('strings', 'solid', 'Strings', 'Each string its own colour, all slowly changing.',
  field((f, i, x, y, z, L) => f.pal(i, L.str[i] * 0.382 + L.k[i] * 0.004 + f.t * 0.03)));

add('strings', 'snake', 'Snake', 'The palette sliding along every string.',
  field((f, i, x, y, z, L) => f.pal(i, L.k[i] * 0.022 * f.freq - f.t * 0.3 + L.str[i] * 0.1)));

add('strings', 'theater', 'Marquee', 'Every third light lit and marching, like an old cinema sign.', field((f, i, x, y, z, L) => {
  const step = fract((L.k[i] - f.t * 5) / 3);
  f.pal(i, L.k[i] * 0.01 + f.t * 0.03, step < 0.34 ? 1 : 0.03);
}), { palette: 'gold' });

add('strings', 'stripes', 'Stripes', 'Blocks of the palette\'s colours sliding along each string.',
  field((f, i, x, y, z, L) => f.hard(i, (L.k[i] / (5 * f.size) - f.t * 0.7) / f.colors.length)),
  { palette: 'christmas' });

add('strings', 'wipe', 'Wipe', 'Each string fills with a colour from one end, then the next colour follows.', field((f, i, x, y, z, L) => {
  const turnNo = f.t * 0.45 + L.str[i] * 0.07;
  const front = fract(turnNo);
  const n = Math.floor(turnNo);
  f.pal(i, (L.u[i] < front ? n : n - 1) * 0.19 + L.str[i] * 0.05);
  const edge = Math.abs(L.u[i] - front);
  if (edge < 0.03) f.white(i, 0.6 * (1 - edge / 0.03));
}));

add('strings', 'bounce', 'Bounce', 'A bright eye sweeping to and fro along each string.', (L) => (f) => {
  for (const i of L.lit) {
    const size = L.sizes[L.str[i]];
    const pos = (0.5 - 0.5 * Math.cos(f.t * 2.2 + L.str[i] * 0.6)) * (size - 1);
    const d = Math.abs(L.k[i] - pos);
    const [r, g, b] = f.col(L.str[i] * 0.382 + f.t * 0.02);
    const w = Math.max(0, 1 - d / (2.5 * f.size));
    f.max(i, r * w + w * w * 0.5, g * w + w * w * 0.5, b * w + w * w * 0.5);
  }
}, { trail: 3.5, palette: 'lava' });

add('strings', 'juggle', 'Juggle', 'Several dots weaving back and forth along each string, crossing.', (L) => (f) => {
  for (const i of L.lit) {
    const size = L.sizes[L.str[i]];
    for (let d = 0; d < 4; d++) {
      const pos = (0.5 + 0.5 * Math.sin(f.t * (1 + d * 0.45) + d * 1.7 + L.str[i])) * (size - 1);
      const w = Math.max(0, 1 - Math.abs(L.k[i] - pos) / (1.6 * f.size));
      if (!w) continue;
      const c = f.col(d / 4 + f.t * 0.03);
      f.max(i, c[0] * w, c[1] * w, c[2] * w);
    }
  }
}, { trail: 3 });

add('strings', 'stack', 'Stack', 'Lights run down each string and pile up at the far end until it is full.', (L) => {
  const state = L.sizes.map(() => ({ piled: 0, at: 0, n: 0, full: 0 }));
  return (f) => {
    L.sizes.forEach((size, s) => {
      const st = state[s];
      const block = Math.max(1, Math.round(size / 16));
      if (st.full > 0) {
        st.full -= f.dt;
        if (st.full <= 0) Object.assign(st, { piled: 0, at: 0, n: st.n + 1 });
      } else {
        st.at += size * 1.6 * f.dt;
        if (st.at >= size - st.piled - block) {
          st.piled += block;
          st.at = 0;
          st.n++;
          if (st.piled >= size) st.full = 0.8;
        }
      }
      for (let k = 0; k < size; k++) {
        const i = L.starts[s] + k;
        if (st.full > 0) f.pal(i, k * 0.01 + f.t * 0.5, 0.4 + 0.6 * (st.full / 0.8));
        else if (k >= size - st.piled) f.pal(i, Math.floor((size - 1 - k) / block) * 0.13 + s * 0.2);
        else if (k >= st.at && k < st.at + block) f.pal(i, (st.piled / block) * 0.13 + s * 0.2);
      }
    });
  };
});

add('strings', 'trace', 'Trace', 'One light after another, in wiring order, across every string in turn.', (L) => (f) => {
  const tail = Math.max(14, L.n / 8) * f.size;
  const head = (f.t * Math.max(20, L.n / 6)) % (L.n + tail);
  for (let i = 0; i < L.n; i++) {
    const behind = head - i;
    if (behind < 0 || behind > tail) continue;
    f.pal(i, i * 0.004 + L.str[i] * 0.382, (1 - behind / tail) ** 2);
    if (behind < 1.5) f.white(i, 0.7);
  }
});

add('strings', 'beads', 'Beads', 'Each string breathes on its own, like beads of light on a thread.', field((f, i, x, y, z, L) => {
  const v = pulse(0.5 + 0.5 * Math.sin(f.t * 1.3 + L.str[i] * 2.4 - L.u[i] * 3));
  f.pal(i, L.str[i] * 0.382 + f.t * 0.02, 0.06 + 0.94 * v);
}), { palette: 'pastel' });

// ==================================================================== sparkle

add('sparkle', 'twinkle', 'Twinkle', 'Warm lights gently coming and going, each at its own pace.', field((f, i, x, y, z, L) => {
  const r = L.rnd[i];
  const v = Math.max(0, Math.sin(f.t * (1.2 + r * 1.3) + r * 1000)) ** 6;
  f.ramp(i, 0.45 + 0.5 * v, 0.14 + 0.86 * v);
}), { palette: 'white' });

add('sparkle', 'fairy', 'Fairy lights', 'Every bulb its own colour, slowly swapping, like a classic Christmas string.', (L) => (f) => {
  for (let i = 0; i < L.n; i++) {
    const r = L.rnd[i];
    const turnNo = f.t * (0.12 + r * 0.1) + r * 50;
    const swap = fract(turnNo);
    const glow = swap < 0.08 ? Math.abs(swap / 0.04 - 1) : 1; // dip to dark while changing colour
    f.hard(i, hash(i, Math.floor(turnNo + (swap < 0.04 ? -1 : 0))), 0.1 + 0.9 * glow);
  }
}, { palette: 'rainbow' });

add('sparkle', 'confetti', 'Confetti', 'Random lights pop into colour and fade away.', (L) => (f) => {
  for (let k = whole(L.n * 0.9 * f.dt * (f.a.on ? 0.3 + 2.5 * f.a.level : 1)); k > 0; k--) {
    const c = f.col(f.t * 0.05 + rand() * 0.25);
    f.max((rand() * L.n) | 0, c[0], c[1], c[2]);
  }
}, { trail: 2.2 });

add('sparkle', 'glitter', 'Glitter', 'A slow wash of colour with white sparks flashing through it.', (L) => (f) => {
  for (let i = 0; i < L.n; i++) {
    const c = f.col(f.t * 0.03 + L.rnd[i] * 0.12 + (L.ok[i] ? L.y[i] * 0.1 : 0));
    f.max(i, c[0] * 0.45, c[1] * 0.45, c[2] * 0.45);
  }
  for (let k = whole(L.n * 0.5 * f.dt * (f.a.on ? 0.2 + 3 * f.a.treble : 1)); k > 0; k--) f.max((rand() * L.n) | 0, 1, 1, 1);
}, { trail: 7, palette: 'violet' });

add('sparkle', 'embers', 'Embers', 'A bed of coals, glowing and flickering.', (L) => (f) => {
  for (let i = 0; i < L.n; i++) {
    const r = L.rnd[i];
    const v = 0.5 + 0.5 * noise(f.t * (0.5 + r), r * 90);
    const crack = noise(f.t * 4, r * 300) > 0.55 ? 0.35 : 0;
    f.ramp(i, 0.25 + 0.5 * v + crack, 0.3 + 0.7 * v);
  }
}, { palette: 'ember' });

add('sparkle', 'stars', 'Starfield', 'A dark sky with stars that glint now and then.', (L) => (f) => {
  for (let i = 0; i < L.n; i++) {
    const r = L.rnd[i];
    const glint = Math.max(0, Math.sin(f.t * (0.3 + r * 0.9) + r * 700)) ** 40;
    const base = r > 0.6 ? (r - 0.6) * 0.5 : 0.01;
    f.ramp(i, 0.6 + 0.4 * glint, Math.min(1, base + glint));
  }
}, { palette: 'ice' });

// ====================================================================== words
//
// Writing reads from the viewpoint: it stands in the x-y plane and runs straight through the
// lights front to back. The words come from the box in the app (f.text). Lights are few, so the
// letters are kept big: mostly one word, or one letter, at a time.

const said = (f) => (f.text || '').trim().replace(/\s+/g, ' ') || 'HELLO';

// The part of the box the lights actually fill.
const box = (L) => {
  let l = Infinity;
  let r = -Infinity;
  let b = Infinity;
  let t = -Infinity;
  for (const i of L.lit) {
    l = Math.min(l, L.x[i]);
    r = Math.max(r, L.x[i]);
    b = Math.min(b, L.y[i]);
    t = Math.max(t, L.y[i]);
  }
  if (!(r > l)) [l, r, b, t] = [-1, 1, -1, 1];
  return { l, r, b, t, w: Math.max(0.2, r - l), h: Math.max(0.2, t - b), cx: (l + r) / 2, cy: (b + t) / 2 };
};

const got = [0, 0, 0, 0];
// Light i with the writing at (u, v) of strip s, in palette colour p. Emoji keep their own colours.
function ink(f, s, i, u, v, p, gain = 1) {
  const a = s.at(u, v, got) * gain;
  if (a < 0.004) return 0;
  const c = f.col(p);
  const own = got[3];
  f.max(i, (c[0] + (got[0] - c[0]) * own) * a, (c[1] + (got[1] - c[1]) * own) * a, (c[2] + (got[2] - c[2]) * own) * a);
  return a;
}

// Strip s standing in the middle of the lights, `high` tall. tint(i) picks each light's colour.
function stand(f, L, B, s, high, tint, gain = 1) {
  const wide = high * s.aspect;
  const left = B.cx - wide / 2;
  const top = B.cy + high / 2;
  for (const i of L.lit) ink(f, s, i, (L.x[i] - left) / wide, (top - L.y[i]) / high, tint(i), gain);
}

// As tall as fits both ways.
const fit = (B, s, f, most = 0.95) => Math.min(B.h, B.w / s.aspect) * Math.min(1, most * f.size);
const inOut = (p, a = 0.15, b = 0.8) => smooth(0, a, p) * (1 - smooth(b, 1, p));

const marquee = (L) => {
  const B = box(L);
  return (f) => {
    const s = line(said(f));
    const high = B.h * Math.min(1, 0.75 * f.size);
    const lap = s.aspect + 1.5; // the words, then a gap, then the words again
    const gone = f.t * 0.8;
    const top = B.cy + high / 2;
    for (const i of L.lit) {
      let u = (L.x[i] - B.r) / high + gone;
      if (u < 0) continue; // the first time round, nothing until the words arrive
      u %= lap;
      ink(f, s, i, u / s.aspect, (top - L.y[i]) / high, L.x[i] * 0.15 + f.t * 0.05);
    }
  };
};
add('words', 'marquee', 'Marquee', 'Your words passing across, right to left.', marquee, { words: true });

add('words', 'carousel', 'Carousel', 'Your words wrapped round the lights and turning, to read from any side. Needs the 3D map.', (L) => {
  if (L.flat) return marquee(L);
  const B = box(L);
  const rads = Array.from(L.lit, (i) => L.rad[i]).sort((a, b) => a - b);
  const far = rads[Math.floor(rads.length * 0.7)] || 0.5; // how far out most of the lights are
  return (f) => {
    const s = line(said(f));
    const high = B.h * Math.min(1, 0.5 * f.size);
    const lap = s.aspect + 1.2;
    const round = (TAU * far) / high; // once round, in letter heights
    // Short words repeat a whole number of times; long ones overlap out of sight at the back.
    const each = round >= lap ? round / Math.max(1, Math.round(round / lap)) : lap;
    const gone = f.t * 0.7;
    const top = B.cy + high / 2;
    for (const i of L.lit) {
      let a = L.ang[i] - Math.PI / 2; // 0 at the front
      if (a < -Math.PI) a += TAU;
      let u = (0.5 - a / TAU) * round + gone;
      u = (u % each) * (lap / each);
      ink(f, s, i, u / s.aspect, (top - L.y[i]) / high, L.ang[i] / TAU + f.t * 0.04);
    }
  };
}, { words: true });

add('words', 'spell', 'Spell', 'One big letter at a time: the easiest to read on a few lights.', (L) => {
  const B = box(L);
  return (f) => {
    const text = said(f);
    const all = letters(text);
    const at = f.t / 0.8;
    const k = Math.floor(at) % (all.length + 1); // and a pause before starting again
    if (k >= all.length || all[k] === ' ') return;
    const s = line(all[k], text);
    stand(f, L, B, s, fit(B, s, f), (i) => k * 0.13 + L.y[i] * 0.08, inOut(fract(at)));
  };
}, { words: true });

add('words', 'words', 'Word by word', 'One word at a time, as big as it fits.', (L) => {
  const B = box(L);
  return (f) => {
    const text = said(f);
    const all = text.split(' ');
    const at = f.t / 1.5;
    const k = Math.floor(at) % all.length;
    const p = fract(at);
    const s = line(all[k], text);
    stand(f, L, B, s, fit(B, s, f) * (0.85 + 0.15 * smooth(0, 0.25, p)), (i) => k * 0.17 + L.x[i] * 0.1, inOut(p, 0.12, 0.85));
  };
}, { words: true });

add('words', 'type', 'Typewriter', 'Each word typed out a letter at a time, the newest letter white hot.', (L) => {
  const B = box(L);
  const KEY = 0.28; // seconds a letter
  let k = 0;
  let since = 0;
  return (f) => {
    const text = said(f);
    const all = text.split(' ');
    k %= all.length;
    const count = letters(all[k]).length;
    since += f.dt;
    if (since > count * KEY + 1) {
      since = 0;
      k = (k + 1) % all.length;
      return;
    }
    const s = line(all[k], text);
    const shown = Math.min(count, Math.floor(since / KEY) + 1);
    const high = fit(B, s, f);
    const wide = high * s.aspect;
    const left = B.cx - wide / 2;
    const top = B.cy + high / 2;
    const fresh = since < count * KEY ? 1 - fract(since / KEY) : 0;
    const out = since > count * KEY + 0.8 ? 1 - (since - count * KEY - 0.8) / 0.2 : 1;
    for (const i of L.lit) {
      const u = (L.x[i] - left) / wide;
      if (u > s.stops[shown]) continue;
      const a = ink(f, s, i, u, (top - L.y[i]) / high, k * 0.17 + u * 0.2, out);
      if (a && fresh && u >= s.stops[shown - 1]) f.white(i, a * fresh * 0.8);
    }
  };
}, { words: true });

add('words', 'zoom', 'Zoom', 'Letters flying out at you one after another.', (L) => {
  const B = box(L);
  return (f) => {
    const text = said(f);
    const all = letters(text);
    const at = f.t / 0.9;
    const k = Math.floor(at) % (all.length + 1);
    if (k >= all.length || all[k] === ' ') return;
    const p = fract(at);
    const s = line(all[k], text);
    const high = Math.min(B.h, B.w / s.aspect) * f.size * (0.2 + 1.5 * p * p);
    stand(f, L, B, s, high, (i) => k * 0.13 + L.r3[i] * 0.2 - f.t * 0.3, inOut(p, 0.2, 0.65));
  };
}, { words: true });

add('words', 'clock', 'Clock', 'The time of day. (This one ignores your words.)', (L) => {
  const B = box(L);
  return (f) => {
    const now = new Date();
    const text = `${now.getHours() % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')}`;
    const s = line(text, '0123456789:');
    stand(f, L, B, s, fit(B, s, f), (i) => L.x[i] * 0.12 + L.y[i] * 0.08 + f.t * 0.03);
  };
}, { words: true });

const MORSE = {
  a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..',
  m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-',
  y: '-.--', z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...',
  8: '---..', 9: '----.',
};
add('words', 'morse', 'Morse', 'Your words flashed in Morse code on every light at once. Works without a map.', (L) => {
  let from = null;
  let beats = [];
  let level = 0;
  return (f) => {
    const text = said(f).toLowerCase();
    if (text !== from) {
      // One entry per beat: 1 for on. A dot is one beat, a dash three, with the usual gaps.
      from = text;
      beats = [];
      for (const ch of text) {
        if (ch === ' ') beats.push(0, 0, 0, 0);
        for (const mark of MORSE[ch] || '') beats.push(...(mark === '.' ? [1] : [1, 1, 1]), 0);
        if (MORSE[ch]) beats.push(0, 0);
      }
      beats.push(0, 0, 0, 0, 0, 0, 0, 0);
    }
    const on = beats[Math.floor(f.t / 0.13) % beats.length];
    level += (on - level) * Math.min(1, f.dt * 40);
    for (let i = 0; i < L.n; i++) f.pal(i, L.u[i] * 0.3 + f.t * 0.02, 0.03 + 0.97 * level);
  };
}, { words: true });

// ====================================================================== music

add('music', 'spectrum', 'Spectrum', 'A graphic equaliser: low notes at one side, high at the other, bars as tall as they are loud.', (L) => {
  const peaks = new Float32Array(16);
  return (f) => {
    for (let b = 0; b < 16; b++) peaks[b] = Math.max(f.a.bands[b], peaks[b] - 0.6 * f.dt);
    for (const i of L.lit) {
      // Flat: left to right. In 3D: round the middle, mirrored so both sides match.
      const across = L.flat ? (L.x[i] + 1) / 2 : Math.abs(L.ang[i]) / Math.PI;
      const b = Math.min(15, Math.max(0, Math.floor(across * 16)));
      const h = (L.y[i] + 1) / 2;
      const level = f.a.bands[b] * 1.05;
      if (h < level) f.pal(i, b / 20 + f.t * 0.02, 0.35 + 0.65 * (h / Math.max(level, 0.01)));
      else f.pal(i, b / 20 + f.t * 0.02, 0.03);
      if (Math.abs(h - peaks[b]) < 0.05) f.white(i, 0.6);
    }
  };
}, { music: true });

add('music', 'beatrings', 'Beat rings', 'Every beat throws a shell of colour out from the centre.', (L) => {
  const rings = [];
  let n = 0;
  return (f) => {
    if (f.a.hit) rings.push({ age: 0, c: f.col(n++ * 0.13) });
    for (const r of rings) r.age += f.dt;
    while (rings.length && rings[0].age > 1.6) rings.shift();
    const thick = 0.12 * f.size;
    const core = f.col(f.t * 0.05);
    for (const i of L.lit) {
      const d = L.r3[i];
      const glow = f.a.bass * Math.exp(-((d / 0.45) ** 2)) * 0.9;
      f.add(i, core[0] * glow, core[1] * glow, core[2] * glow);
      for (const r of rings) {
        const w = Math.exp(-(((d - r.age * 1.3) / thick) ** 2)) * (1 - r.age / 1.6);
        if (w > 0.01) f.add(i, r.c[0] * w, r.c[1] * w, r.c[2] * w);
      }
    }
  };
}, { music: true, palette: 'neon' });

add('music', 'vu', 'Level meters', 'Each string is a meter for its own slice of the sound, low strings to high.', (L) => (f) => {
  const count = L.sizes.length;
  for (let i = 0; i < L.n; i++) {
    const s = L.str[i];
    const band = count > 1 ? Math.round((s / (count - 1)) * 13) : 1;
    const level = count > 1 ? f.a.bands[band] : f.a.level;
    if (L.u[i] <= level) f.ramp(i, 0.35 + L.u[i] * 0.65, 1);
    else f.ramp(i, 0.3, 0.04);
  }
}, { music: true, palette: 'fire' });

add('music', 'bloom', 'Bass bloom', 'A ball of colour that swells with the bass, sparkling with the high notes.', (L) => (f) => {
  const size = 0.25 + 1.1 * f.a.bass;
  for (const i of L.lit) {
    const d = L.r3[i] / size;
    const v = Math.exp(-d * d * 1.6);
    f.pal(i, f.t * 0.04 + L.r3[i] * 0.35 + f.a.mid * 0.3, 0.04 + 0.96 * v);
    if (rand() < f.a.treble * 0.12) f.white(i, 0.9);
  }
}, { music: true, palette: 'sunset' });

add('music', 'equalizer', 'Sound wash', 'Bass colours the bottom, treble the top; everything flashes on the beat.', (L) => (f) => {
  for (const i of L.lit) {
    const h = (L.y[i] + 1) / 2;
    const band = Math.min(15, Math.max(0, Math.floor(h * 16)));
    const v = f.a.bands[band];
    f.pal(i, h * 0.6 + f.t * 0.03, 0.05 + 0.75 * v * v + 0.3 * f.a.beat);
  }
}, { music: true, palette: 'aurora' });
