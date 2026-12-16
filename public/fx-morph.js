// One pattern that can turn into any other.
//
// The effects in fx-library.js are each a small program of their own, so the only way from one to
// another is to fade between them. Here instead is a single program with a row of dials ("genes"):
// where its bands of light lie, how they move, how wide and sharp they are, how they are coloured.
// Set the dials one way and it is the Lighthouse; another way, Fire; and every setting in between
// is a pattern too, so one can be turned smoothly into another by turning the dials.
//
//   GENES      the dials
//   PRESETS    the settings that make the effects we already had, and some that are new
//   makeMorph  the pattern itself, as an effect for the engine (fx-core.js)
//   layout, blendAt, stir, nudge   the map of presets and how to mix them, for the app (morph-ui.js)
//
// Everything here is worked out from the genes and the clock alone, with no dice thrown, so the
// phone's preview and the server's player (player.js) show the same thing.

import { TAU, clamp01, fract, smooth, fbm, hash } from './fx-core.js';

export const GENE_GROUPS = [
  { id: 'space', name: 'Where the bands lie' },
  { id: 'motion', name: 'How it moves' },
  { id: 'light', name: 'The band of light' },
  { id: 'colour', name: 'Colour' },
];

// A pattern is bands of light: every light has a place in the cycle of bands (its "phase"), and
// the genes say how that place is worked out and what a band looks like.
//   id, name, least, most, usual, group, what it does
export const GENES = [
  ['x', 'Across', -1.5, 1.5, 0, 'space', 'Bands side by side, from left to right.'],
  ['y', 'Up', -2.5, 2.5, 0, 'space', 'Bands stacked from the ground up.'],
  ['z', 'Depth', -1.5, 1.5, 0, 'space', 'Bands from front to back.'],
  ['arms', 'Spokes', 0, 6, 0, 'space', 'Arms round the middle: one is a lighthouse, two a barber pole.'],
  ['out', 'Rings', -2, 2, 0, 'space', 'Shells spreading out from the centre.'],
  ['along', 'Along string', -4, 4, 0, 'space', 'Bands along each string, counted in lights.'],
  ['span', 'End to end', -2, 2, 0, 'space', 'Bands along each string, from one end to the other.'],
  ['scatter', 'Scatter', 0, 1, 0, 'space', 'Each light keeps its own time, like twinkling.'],
  ['warp', 'Warp', 0, 2, 0, 'space', 'Bends the bands like smoke or flames.'],
  ['grain', 'Grain', 0.3, 5, 1.5, 'space', 'How fine the smoke is.'],
  ['copies', 'Copies', 1, 3, 1, 'space', 'The same pattern again at right angles, in another colour.'],
  ['shift', 'Shift', -0.5, 0.5, 0, 'space', 'Slides the bands over.'],

  ['speed', 'Travel', -2, 2, 0.2, 'motion', 'How fast the bands travel, and which way.'],
  ['swing', 'To and fro', 0, 1, 0, 'motion', 'Sweeps back and forth instead of travelling on.'],
  ['sweep', 'Reach', 0, 1, 0.3, 'motion', 'How far it sweeps.'],
  ['turn', 'Turning', -0.3, 0.3, 0, 'motion', 'The direction of the bands slowly turns.'],
  ['churn', 'Churn', 0, 2, 0.2, 'motion', 'How fast the smoke changes.'],
  ['lift', 'Rising', -2, 2, 0, 'motion', 'The smoke rises, like flames.'],

  ['width', 'Width', 0.02, 1, 1, 'light', 'Thin beams, or broad washes.'],
  ['edge', 'Hard edge', 0, 1, 0, 'light', 'Soft glow, or crisp blocks.'],
  ['tail', 'Tail', -1, 1, 0, 'light', 'A sharp front with a fading tail behind it, like a comet.'],
  ['depth', 'Contrast', 0, 1, 0, 'light', 'How dark it gets between the bands.'],
  ['level', 'Level', 0, 1, 1, 'light', 'Dims the whole pattern, leaving sparkle and cores bright.'],
  ['core', 'White core', 0, 1, 0, 'light', 'A white-hot middle to each band.'],
  ['trail', 'Afterglow', 0, 1, 0, 'light', 'Light lingers after the band has passed.'],
  ['sparkle', 'Sparkle', 0, 1, 0, 'light', 'White glints flashing at random.'],

  ['tint', 'Colour bands', -1, 2, 1, 'colour', 'The colours follow the bands.'],
  ['cycle', 'Colour drift', -0.5, 0.5, 0, 'colour', 'Everything slowly changes colour together.'],
  ['hueY', 'Colour by height', -1, 1, 0, 'colour', 'A gradient from bottom to top.'],
  ['hueOut', 'Colour by distance', -1.5, 1.5, 0, 'colour', 'A gradient from the centre out.'],
  ['hueAlong', 'Colour along string', -1, 1, 0, 'colour', 'A gradient along each string.'],
  ['strand', 'Colour per string', 0, 1, 0, 'colour', 'Each string its own colour.'],
  ['pick', 'Own colour each', 0, 1, 0, 'colour', 'Each bulb its own colour, like fairy lights.'],
  ['swap', 'Colour swaps', 0, 0.5, 0, 'colour', 'Bulbs change to a new colour now and then.'],
  ['steps', 'Hard colours', 0, 1, 0, 'colour', 'Colours in blocks, with no blending between them.'],
  ['heat', 'Heat colours', 0, 1, 0, 'colour', 'Coloured by brightness: dim is deep, bright is pale, like a flame.'],
].map(([id, name, min, max, usual, group, about], at) => ({ id, name, min, max, usual, group, about, at }));

const G = Object.fromEntries(GENES.map((g) => [g.id, g.at]));
const USUAL = Float32Array.from(GENES, (g) => g.usual);

// A full set of gene values from the ones worth mentioning.
export const genome = (some) => {
  const out = Float32Array.from(USUAL);
  for (const [id, v] of Object.entries(some)) if (id in G) out[G[id]] = v;
  return out;
};

// ---- presets ----
//
// `from` names the effect in fx-library.js that a preset reproduces. The numbers come straight
// from that effect's own arithmetic (a beam turning at 1.4 radians a second is 0.223 turns, and so
// on), so most are the same pattern to within the shape of a band's shoulder. The ones marked
// `rough` have something this pattern cannot do (two different kinds of band at once, say) and
// are the nearest thing. Those with no `from` are new.
const P = (id, name, palette, genes, more = {}) => ({ id, name, mix: [[palette, 1]], genes: genome(genes), kind: more.from ? 'classic' : 'new', ...more });

export const PRESETS = [
  P('rainbow', 'Rainbow', 'rainbow', { x: 0.4, y: 0.18, speed: 0.12, turn: 0.0175 }, { from: 'rainbow' }),
  P('rise', 'Rise', 'rainbow', { y: 0.42, speed: 0.25 }, { from: 'rise' }),
  P('spin', 'Spin', 'rainbow', { arms: 1, y: 0.33, speed: -0.3 }, { from: 'spin' }),
  P('pulse', 'Pulse', 'rainbow', { out: 1.114, shift: -0.25, speed: 0.684, width: 0.73, depth: 0.9, tint: 0.404, cycle: 0.136 }, { from: 'pulse' }),
  P('slice', 'Slice', 'rainbow', { x: 0.3, y: 0.105, swing: 1, sweep: 0.345, speed: 0.145, turn: 0.0227, width: 0.14, depth: 1, core: 0.8, tint: 0, cycle: 0.05 }, { from: 'slice' }),
  P('lighthouse', 'Lighthouse', 'gold', { arms: 1, speed: 0.223, width: 0.16, depth: 0.96, heat: 1, tint: 0 }, { from: 'lighthouse' }),
  P('scanner', 'Scanner', 'neon', { x: 0.3, copies: 3, swing: 1, sweep: 0.33, speed: 0.143, width: 0.11, depth: 1, tint: 0 }, { from: 'scanner' }),
  P('candy', 'Candy cane', 'christmas', { arms: 2, y: 1.1, speed: 0.3, steps: 1 }, { from: 'candy' }),
  P('vortex', 'Vortex', 'rainbow', { arms: 2, out: -1.2, y: 0.2, speed: -0.45 }, { from: 'vortex', rough: true }),
  P('tunnel', 'Tunnel', 'cyber', { arms: 6, swing: 1, sweep: 0.3, speed: 0.064, width: 0.8, depth: 0.7, tint: 0, hueOut: 1, cycle: -0.45 }, { from: 'tunnel', rough: true }),
  P('rings', 'Rings', 'cyber', { y: 2.2, speed: 0.35, width: 0.2, depth: 0.97, tint: 0, hueY: 0.2, cycle: 0.03 }, { from: 'wireframe', rough: true }),
  P('sky', 'Sky', 'sunset', { y: 0.22, speed: -0.025, warp: 0.05 }, { from: 'gradient' }),
  P('breathe', 'Breathe', 'sunset', { out: 0.127, shift: 0.25, speed: 0.175, width: 0.73, depth: 0.88, tint: 0, hueOut: 0.06, cycle: 0.025 }, { from: 'breathe' }),
  P('plasma', 'Plasma', 'rainbow', { warp: 0.9, grain: 1, churn: 0.35, speed: 0, cycle: 0.03 }, { from: 'plasma', rough: true }),
  P('nebula', 'Nebula', 'violet', { warp: 0.7, grain: 1.2, churn: 0.1, shift: -0.16, speed: 0, depth: 0.92, cycle: 0.02 }, { from: 'nebula' }),
  P('caustics', 'Underwater', 'ocean', { warp: 1, grain: 1.8, churn: 0.25, speed: 0, width: 0.26, depth: 0.75, heat: 1, tint: 0 }, { from: 'caustics', rough: true }),
  P('fire', 'Fire', 'fire', { y: 0.22, shift: 0.44, warp: 0.4, grain: 2, lift: 1.7, churn: 0.2, speed: 0, width: 0.7, tail: -1, edge: 0.74, depth: 1, heat: 1, tint: 0 }, { from: 'fire' }),

  P('chase', 'Chase', 'rainbow', { along: 0.625, speed: 0.75, width: 0.44, tail: 1, depth: 0.95, tint: 0, strand: 1, cycle: 0.01 }, { from: 'chase' }),
  P('snake', 'Snake', 'rainbow', { along: 0.22, speed: 0.3, strand: 0.26 }, { from: 'snake' }),
  P('theater', 'Marquee', 'gold', { along: 3.333, shift: -0.17, speed: 1.667, width: 0.34, edge: 1, depth: 0.97, tint: 0, hueAlong: 0.1, cycle: 0.03 }, { from: 'theater' }),
  P('stripes', 'Stripes', 'christmas', { along: 0.667, speed: 0.233, steps: 1 }, { from: 'stripes' }),
  P('beads', 'Beads', 'pastel', { span: -0.477, shift: -0.25, speed: -0.207, width: 0.73, depth: 0.94, tint: 0, strand: 1, cycle: 0.02 }, { from: 'beads', rough: true }),
  P('solid', 'Strings', 'rainbow', { speed: 0, tint: 0, strand: 1, hueAlong: 0.04, cycle: 0.03 }, { from: 'solid' }),
  P('bounce', 'Bounce', 'lava', { span: 0.7, shift: -0.35, swing: 1, sweep: 0.35, speed: 0.35, width: 0.035, depth: 1, core: 0.3, trail: 0.27, tint: 0, strand: 1, cycle: 0.02 }, { from: 'bounce', rough: true }),

  P('twinkle', 'Twinkle', 'white', { scatter: 1, speed: 0.29, width: 0.3, depth: 0.86, heat: 1, tint: 0 }, { from: 'twinkle' }),
  P('fairy', 'Fairy lights', 'rainbow', { speed: 0, pick: 1, steps: 1, swap: 0.17, tint: 0 }, { from: 'fairy' }),
  P('confetti', 'Confetti', 'rainbow', { scatter: 1, speed: 0.6, width: 0.7, tail: 1, depth: 1, tint: 0, pick: 0.25, cycle: 0.05 }, { from: 'confetti', rough: true }),
  P('glitter', 'Glitter', 'violet', { speed: 0, level: 0.45, sparkle: 0.5, tint: 0, cycle: 0.03, pick: 0.12, hueY: 0.1 }, { from: 'glitter', rough: true }),
  P('embers', 'Embers', 'ember', { scatter: 1, speed: 0.12, depth: 0.8, level: 0.7, heat: 1, tint: 0 }, { from: 'embers', rough: true }),
  P('stars', 'Starfield', 'ice', { scatter: 1, speed: 0.12, width: 0.12, depth: 0.97, heat: 1, tint: 0 }, { from: 'stars', rough: true }),

  // New: patterns found between the old ones.
  P('helix', 'Helix beam', 'cyber', { arms: 1, y: 0.55, speed: 0.25, width: 0.15, depth: 0.97, core: 0.5, trail: 0.3, tint: 0, hueY: 0.25, cycle: 0.03 }),
  P('firestorm', 'Firestorm', 'fire', { arms: 2, y: 0.35, warp: 0.5, grain: 2, lift: 1.5, churn: 0.3, speed: 0.2, width: 0.6, depth: 1, heat: 1, tint: 0 }),
  P('cometrain', 'Comet rain', 'ice', { y: 0.55, speed: -0.5, scatter: 0.35, width: 0.3, tail: -1, depth: 1, core: 0.35, tint: 0, hueY: 0.15, cycle: 0.02 }),
  P('tide', 'Tide', 'ocean', { x: 0.25, y: 0.1, swing: 0.6, sweep: 0.3, speed: 0.1, warp: 0.3, churn: 0.3, width: 0.55, depth: 0.85, heat: 0.7, tint: 0.2 }),
  P('northern', 'Northern lights', 'aurora', { x: 0.35, warp: 0.8, grain: 1.3, churn: 0.25, lift: 0.15, speed: 0.03, width: 0.5, depth: 0.9, tint: 0.3, hueY: 0.15 }),
  P('prism', 'Prism', 'neon', { x: 0.5, copies: 3, speed: 0.15, turn: 0.03, width: 0.22, edge: 0.5, depth: 1, tint: 0, cycle: 0.02 }),
  P('glowworms', 'Glow-worms', 'glow', { along: 0.3, speed: 0.22, scatter: 0.15, width: 0.25, tail: 1, depth: 1, trail: 0.45, tint: 0, strand: 0.3, sparkle: 0.08 }),
  P('snowglobe', 'Snow globe', 'ice', { arms: 1, y: -0.3, speed: 0.08, scatter: 0.5, width: 0.4, depth: 0.8, level: 0.7, sparkle: 0.35, heat: 0.8, tint: 0 }),
];

// ---- the pattern ----

const COPY_SPEED = [1, 0.78, 0.61]; // each copy keeps its own pace, so they never fall into step
const COPY_START = [0, 2, 4];
const EASE = 0.22; // seconds for the dials to settle on new values, so a change never jumps

export function makeMorph(L) {
  const n = L.n;
  const half = Math.SQRT1_2;
  // The lights as each copy sees them: the second and third have the axes handed round (when the
  // lights are laid flat: turned a quarter and an eighth of a turn).
  const views = [0, 1, 2].map((c) => {
    const X = new Float32Array(n);
    const Y = new Float32Array(n);
    const Z = new Float32Array(n);
    const A = new Float32Array(n); // angle round the middle, in turns
    const H = new Float32Array(n); // 0 at the very middle, where an angle means nothing, to 1
    for (const i of L.lit) {
      const x = L.x[i];
      const y = L.y[i];
      const z = L.z[i];
      const [a, b, d] = L.flat
        ? (c === 0 ? [x, y, 0] : c === 1 ? [y, -x, 0] : [(x + y) * half, (y - x) * half, 0])
        : (c === 0 ? [x, y, z] : c === 1 ? [y, z, x] : [z, x, y]);
      X[i] = a;
      Y[i] = b;
      Z[i] = d;
      A[i] = (L.flat ? Math.atan2(b, a) : Math.atan2(d, a)) / TAU;
      H[i] = smooth(0.02, 0.2, L.flat ? Math.hypot(a, b) : Math.hypot(a, d));
    }
    return { X, Y, Z, A, H };
  });
  const rnd2 = Float32Array.from({ length: n }, (_, i) => hash(i, 5, 9));
  const g = Float32Array.from(USUAL);
  const glow = new Float32Array(n * 3);
  let started = false;
  // Everything that moves is added up frame by frame, so that changing a dial changes how fast
  // it goes from here on, not where it has got to.
  const acc = { travel: 0, tintTravel: 0, lag: 0, tintLag: 0, swing: 0, heading: 0, churn: 0, lift: 0, cycle: 0, swap: 0, spark: 0 };

  return (f) => {
    const ease = started ? 1 - Math.exp(-f.real / EASE) : 1;
    started = true;
    for (let k = 0; k < g.length; k++) {
      const want = f.genes && Number.isFinite(f.genes[k]) ? f.genes[k] : USUAL[k];
      g[k] += (want - g[k]) * ease;
    }
    const dt = f.dt;
    const freq = f.freq;
    const arms = g[G.arms];
    const out = g[G.out] * freq;
    const along = (g[G.along] * freq) / 10;
    const span = g[G.span];
    const scatter = g[G.scatter];
    const warp = g[G.warp];
    const grain = g[G.grain] * freq;
    const copies = g[G.copies];
    const shift = g[G.shift];
    const swing = g[G.swing];
    const reach = swing * g[G.sweep];
    const width = g[G.width];
    const tail = g[G.tail];
    const depth = g[G.depth];
    const level = g[G.level];
    const core = g[G.core] * level;
    const sparkle = g[G.sparkle];
    const tint = g[G.tint];
    const hueY = g[G.hueY] * freq;
    const hueOut = g[G.hueOut] * freq;
    const hueAlong = g[G.hueAlong] / 10;
    const strand = g[G.strand] * 0.382;
    const pick = g[G.pick];
    const swap = g[G.swap];
    const steps = g[G.steps];
    const heat = g[G.heat];

    const moved = g[G.speed] * (1 - swing) * dt;
    acc.travel += moved;
    acc.tintTravel += tint * moved;
    acc.lag += moved * scatter;
    acc.tintLag += tint * moved * scatter;
    acc.swing += TAU * g[G.speed] * dt;
    acc.heading += TAU * g[G.turn] * dt;
    acc.churn += g[G.churn] * dt;
    acc.lift += g[G.lift] * dt;
    acc.cycle += g[G.cycle] * dt;
    acc.swap += swap * dt;
    acc.spark += dt;

    // The direction the straight bands are stacked in, turned by however far it has turned.
    const ch = Math.cos(acc.heading);
    const sh = Math.sin(acc.heading);
    const dx = (L.flat ? g[G.x] * ch - g[G.y] * sh : g[G.x] * ch - g[G.z] * sh) * freq;
    const dy = (L.flat ? g[G.x] * sh + g[G.y] * ch : g[G.y]) * freq;
    const dz = L.flat ? 0 : (g[G.x] * sh + g[G.z] * ch) * freq;

    // A band: `behind` and `ahead` are how much of the cycle it takes up either side of its peak.
    const behind = (width * (1 + tail)) / 2;
    const ahead = (width * (1 - tail)) / 2;
    const comet = Math.abs(tail);
    const crisp = 1 / (1 - 0.97 * g[G.edge]);
    // A whole number of arms joins up round the back; anything between is a mix of the two either side.
    const arms0 = Math.floor(arms);
    const armsMix = arms - arms0;
    const count = Math.min(3, Math.ceil(copies - 1e-4));
    // Lights whose place is not known can only join in with what needs no place.
    const placeless = 1 - Math.min(1, 3 * (Math.abs(g[G.x]) + Math.abs(g[G.y]) + Math.abs(g[G.z]) + Math.abs(g[G.out]) + arms + warp));
    const keep = g[G.trail] > 0.01 ? Math.exp(-f.real / (g[G.trail] ** 2 * 3)) : 0;
    const dipping = Math.min(1, swap * 40);
    const loopLut = f.loopLut;
    const rampLut = f.rampLut;
    const shades = f.steps;
    const buf = f.out;

    for (let i = 0; i < n; i++) {
      const known = L.ok[i] === 1;
      let r = 0;
      let gr = 0;
      let b = 0;
      if (known || placeless > 0.01) {
        const r1 = L.rnd[i];
        const k = L.k[i];
        const own = scatter * r1 + shift + k * along + L.u[i] * span;
        const lag = acc.lag * (rnd2[i] - 0.5) * 0.9;
        const tintLag = acc.tintLag * (rnd2[i] - 0.5) * 0.9;
        let hue0 = acc.cycle + strand * L.str[i] + k * hueAlong;
        let dip = 1;
        if (pick > 0.001) {
          // Each bulb's own colour, changed now and then with a dip to dark as it changes.
          const turnNo = acc.swap * (0.6 + 0.8 * r1) + r1 * 50;
          const part = turnNo - Math.floor(turnNo);
          hue0 += pick * hash(i, Math.floor(turnNo) - (part < 0.04 * dipping ? 1 : 0), 3);
          if (part < 0.08) dip = 1 - 0.9 * dipping * pick * (1 - Math.abs(part / 0.04 - 1));
        }
        for (let c = 0; c < count; c++) {
          const share = Math.min(1, copies - c);
          const V = views[c];
          const pace = COPY_SPEED[c];
          let base = own;
          let hue = hue0 + c / 3;
          if (known) {
            const X = V.X[i];
            const Y = V.Y[i];
            const Z = V.Z[i];
            base += X * dx + Y * dy + Z * dz + L.r3[i] * out;
            if (warp > 0.001) {
              base += warp * (L.flat
                ? fbm(X * grain + 3.1, Y * grain - acc.lift, acc.churn)
                : fbm(X * grain + 3.1 + acc.churn * 0.6, Y * grain - acc.lift - acc.churn * 0.3, Z * grain + 1.7 + acc.churn * 0.74));
            }
            hue += Y * hueY + L.r3[i] * hueOut;
          }
          const swung = reach * Math.sin(acc.swing * pace + COPY_START[c]);
          const move = (acc.travel + lag) * pace + swung;
          const tintMove = (acc.tintTravel + tintLag) * pace + tint * swung;
          for (let v = 0; v < 2; v++) {
            const part = share * (v ? armsMix : 1 - armsMix);
            if (part < 0.002) continue;
            const spokes = arms0 + v;
            const arm = known ? spokes * V.A[i] : 0;
            const phase = base + arm - move;
            // How far this light is behind the band's peak, or ahead of it, as a share of the band.
            const back = fract(-phase);
            let off = 2;
            if (back <= behind) off = behind > 1e-5 ? back / behind : 0;
            else if (1 - back <= ahead) off = (1 - back) / ahead;
            let band = 0;
            if (off < 1) {
              const q = 1 - off;
              const soft = q * q * (3 - 2 * q);
              band = Math.min(1, (soft + (q * q - soft) * comet) * crisp);
            }
            if (spokes > 0 && known) band *= V.H[i];
            const lit = 1 - depth + depth * band;
            let p = tint * (base + arm - shift) - tintMove + hue; // (Shift slides the bands, not their colours.)
            p -= Math.floor(p);
            if (steps > 0.001) p += steps * (Math.floor(p * shades) / shades - p);
            const j = (Math.min(255, p * 256) | 0) * 3;
            let cr = loopLut[j];
            let cg = loopLut[j + 1];
            let cb = loopLut[j + 2];
            if (heat > 0.001) {
              const h = ((clamp01(0.15 + 0.85 * lit) * 255) | 0) * 3;
              cr += (rampLut[h] - cr) * heat;
              cg += (rampLut[h + 1] - cg) * heat;
              cb += (rampLut[h + 2] - cb) * heat;
            }
            const lum = level * lit * dip * part;
            const white = core * band * band * part;
            r += cr * lum + white;
            gr += cg * lum + white;
            b += cb * lum + white;
          }
        }
        if (!known) {
          r *= placeless;
          gr *= placeless;
          b *= placeless;
        }
      }
      if (sparkle > 0.001) {
        const at = acc.spark * (2.5 + 2 * L.rnd[i]) + L.rnd[i] * 91;
        const turnNo = Math.floor(at);
        if (hash(i, turnNo, 5) < sparkle * 0.35) {
          const w = (1 - (at - turnNo)) ** 2;
          r += w;
          gr += w;
          b += w;
        }
      }
      const o = i * 3;
      buf[o] = glow[o] = Math.max(r, glow[o] * keep);
      buf[o + 1] = glow[o + 1] = Math.max(gr, glow[o + 1] * keep);
      buf[o + 2] = glow[o + 2] = Math.max(b, glow[o + 2] * keep);
    }
  };
}

// ---- the map ----
//
// Each preset is a point in a space with one direction per gene. The map is that space squashed
// flat so that presets with similar genes lie near each other, as far as two directions allow.

// Genes that change what kind of pattern it is count for more than ones that only tune it.
const WEIGH = { arms: 2, scatter: 2, along: 1.6, span: 1.3, warp: 1.6, copies: 1.5, swing: 1.6, width: 1.5, depth: 1.5, pick: 2, heat: 1.5, tail: 1.3, steps: 1.3 };

// Where each of `list` (things with `.genes`) goes on the map: [[x, y], ...], each 0..1.
export function layout(list) {
  const n = list.length;
  const rows = list.map((p) => GENES.map((gene) => ((p.genes[gene.at] - gene.min) / (gene.max - gene.min)) * (WEIGH[gene.id] || 1)));
  const far = rows.map((a) => rows.map((b) => Math.hypot(...a.map((v, k) => v - b[k]))));
  // A first guess from the two directions the presets vary most in...
  const mean = GENES.map((_, k) => rows.reduce((s, row) => s + row[k], 0) / n);
  const mid = rows.map((row) => row.map((v, k) => v - mean[k]));
  const axes = [];
  for (let a = 0; a < 2; a++) {
    let dir = GENES.map((_, k) => Math.sin(k * 1.7 + a * 2.3) + 0.3);
    for (let it = 0; it < 80; it++) {
      const next = dir.map(() => 0);
      for (const row of mid) {
        const dot = row.reduce((s, v, k) => s + v * dir[k], 0);
        for (let k = 0; k < next.length; k++) next[k] += row[k] * dot;
      }
      for (const done of axes) {
        const dot = next.reduce((s, v, k) => s + v * done[k], 0);
        for (let k = 0; k < next.length; k++) next[k] -= done[k] * dot;
      }
      const len = Math.hypot(...next) || 1;
      dir = next.map((v) => v / len);
    }
    axes.push(dir);
  }
  let at = mid.map((row) => axes.map((dir) => row.reduce((s, v, k) => s + v * dir[k], 0)));
  // ...then shuffled about until the distances on the map match the true ones as well as they can.
  for (let it = 0; it < 300; it++) {
    at = at.map((p, i) => {
      let x = 0;
      let y = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const pull = far[i][j] / (Math.hypot(p[0] - at[j][0], p[1] - at[j][1]) || 1e-6);
        x += pull * (p[0] - at[j][0]);
        y += pull * (p[1] - at[j][1]);
      }
      return [x / n, y / n];
    });
  }
  // Stretched to fill the square, and nudged apart where names would sit on top of each other.
  for (const k of [0, 1]) {
    const lo = Math.min(...at.map((p) => p[k]));
    const hi = Math.max(...at.map((p) => p[k]));
    for (const p of at) p[k] = 0.1 + (0.8 * (p[k] - lo)) / (hi - lo || 1);
  }
  const ROOM = [0.19, 0.1];
  for (let it = 0; it < 400; it++) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const ex = (at[j][0] - at[i][0]) / ROOM[0];
        const ey = (at[j][1] - at[i][1]) / ROOM[1];
        const e = Math.hypot(ex, ey);
        if (e >= 1) continue;
        // Mostly up and down: names are wide and short.
        const push = (1 - e) * 0.25;
        const ux = e > 1e-6 ? ex / e : Math.cos(i * 2.4 + j);
        const uy = e > 1e-6 ? ey / e : Math.sin(i * 2.4 + j);
        at[i][0] -= ux * push * ROOM[0] * 0.5;
        at[j][0] += ux * push * ROOM[0] * 0.5;
        at[i][1] -= uy * push * ROOM[1];
        at[j][1] += uy * push * ROOM[1];
      }
    }
    for (const p of at) {
      p[0] = Math.min(0.92, Math.max(0.08, p[0]));
      p[1] = Math.min(0.92, Math.max(0.05, p[1]));
    }
  }
  return at;
}

// What the spot (x, y) on the map is made of: [{ at, share }], the nearest three points at most,
// each counting for more the nearer it is, and for nothing by the time a fourth is as near.
export function blendAt(points, x, y) {
  const near = points.map((p, at) => ({ at, d: Math.hypot(p[0] - x, p[1] - y) })).sort((a, b) => a.d - b.d);
  if (near.length < 2 || near[0].d < 0.012) return [{ at: near[0].at, share: 1 }];
  const reach = near[3] ? near[3].d : near[near.length - 1].d * 1.6;
  const parts = near.slice(0, 3).map((p) => ({ at: p.at, share: ((reach - p.d) / (reach * p.d)) ** 2 })).filter((p) => p.share > 0);
  let total = parts.reduce((s, p) => s + p.share, 0);
  const kept = parts.filter((p) => p.share / total > 0.02);
  total = kept.reduce((s, p) => s + p.share, 0);
  return kept.map((p) => ({ at: p.at, share: p.share / total }));
}

// A pattern is { genes: [...], mix: [[palette id, share], ...] }.

// Several patterns stirred together: [[pattern, share], ...], the shares adding up to 1.
export function stir(parts) {
  const genes = GENES.map((gene) => parts.reduce((s, [p, share]) => s + (p.genes[gene.at] ?? gene.usual) * share, 0));
  const shares = new Map();
  for (const [p, share] of parts) for (const [id, w] of p.mix) shares.set(id, (shares.get(id) || 0) + w * share);
  const top = [...shares].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const total = top.reduce((s, m) => s + m[1], 0);
  return { genes, mix: top.map(([id, w]) => [id, w / total]) };
}

// The pattern with some dials nudged ({ gene id: how much to add }), tidied for sending.
export function nudge(pattern, tweak = {}) {
  return {
    genes: GENES.map((gene) => Math.round(Math.min(gene.max, Math.max(gene.min, pattern.genes[gene.at] + (tweak[gene.id] || 0))) * 1000) / 1000),
    mix: pattern.mix.map(([id, w]) => [id, Math.round(w * 100) / 100]).filter((m) => m[1] > 0),
  };
}
