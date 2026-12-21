// One pattern that can turn into any other.
//
// The effects in fx-library.js are each a small program of their own, so the only way from one to
// another is to fade between them. Here instead is a single program with a row of dials ("genes"):
// where its bands of light lie, how they move, how wide and sharp they are, how they are coloured.
// Set the dials one way and it is the Lighthouse; another way, Fire; and every setting in between
// is a pattern too, so one can be turned smoothly into another by turning the dials.
//
// It has three parts, each with its own dials, laid one over the next:
//   bands    light in bands through space, along the strings or over the shape
//   liquid   the bands held in the shape like liquid in a glass, with a surface that slops about
//   rollers  marbles that roll along the strings and drops that run down the shape, under gravity
//   sparks   points of light that fly about and light up whatever they pass
//   flow     the afterglow carried along by currents, so the picture streams and swirls
//
//   GENES      the dials
//   PRESETS    the settings that make the effects we already had, and some that are new
//   makeMorph  the pattern itself, as an effect for the engine (fx-core.js)
//   layout, blendAt, stir, nudge   the map of presets and how to mix them, for the app (morph-ui.js)
//
// Everything here is worked out from the genes and the clock alone, with no dice thrown, so the
// phone's preview and the server's player (player.js) show the same thing.

import { TAU, clamp01, fract, smooth, noise, fbm, hash, makeGrid } from './fx-core.js';
import { NEAR } from './shape.js';

export const GENE_GROUPS = [
  { id: 'space', name: 'Where the bands lie' },
  { id: 'motion', name: 'How it moves' },
  { id: 'light', name: 'The band of light' },
  { id: 'colour', name: 'Colour' },
  { id: 'liquid', name: 'Held like liquid' },
  { id: 'rollers', name: 'Marbles and drops' },
  { id: 'sparks', name: 'Sparks that fly about' },
  { id: 'flow', name: 'The picture flows' },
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

  // (New dials go on the end: saved patterns are lists of numbers in this order.)
  ['climb', 'Climb', -3, 3, 0, 'space', 'Bands along the branches, from the base out to the tips.'],
  ['skin', 'Core to skin', -2, 2, 0, 'space', 'Bands from the heart of the shape out to its surface.'],
  ['hue', 'First colour', 0, 1, 0, 'colour', 'Where in the palette the colours start.'],

  ['motes', 'Sparks', 0, 1, 0, 'sparks', 'How many: none, a handful, a swarm.'],
  ['moteSize', 'Size', 0.05, 0.6, 0.15, 'sparks', 'Pinpoints, or big soft lanterns.'],
  ['spread', 'Scattered', 0, 1, 1, 'sparks', 'They start anywhere, or all from one source.'],
  ['sourceY', 'Source height', -1.2, 1.2, 0, 'sparks', 'Where the source is, from the ground to the top.'],
  ['sync', 'Bursts', 0, 1, 0, 'sparks', 'They all set off together, like a firework.'],
  ['life', 'Lifetime', 0.5, 8, 3, 'sparks', 'Seconds before a thrown spark starts again.'],
  ['fall', 'Rise or fall', -2, 2, 0, 'sparks', 'Drifting down like snow, or up like lanterns.'],
  ['fling', 'Fling', 0, 2, 0, 'sparks', 'Thrown outwards from where they start.'],
  ['aim', 'Upwards', 0, 1, 0, 'sparks', 'Thrown every way, or straight up like a fountain.'],
  ['weight', 'Weight', 0, 2, 0, 'sparks', 'Pulled down into arcs.'],
  ['orbit', 'Orbit', -0.5, 0.5, 0, 'sparks', 'Circling the middle.'],
  ['wander', 'Wander', 0, 1, 0, 'sparks', 'Roaming about at random.'],
  ['blink', 'Blink', 0, 1, 0, 'sparks', 'Each glows and fades on its own.'],
  ['moteHue', 'Colours', 0, 1, 0.5, 'sparks', 'All one colour, or each its own.'],

  ['smear', 'Flow', 0, 1, 0, 'flow', 'The afterglow is carried along instead of staying put. Afterglow sets how long it lasts.'],
  ['zoom', 'Stream out', -1, 1, 0, 'flow', 'It streams outwards, or is drawn in.'],
  ['swirl', 'Swirl', -2, 2, 0, 'flow', 'It winds round the middle.'],
  ['updraft', 'Updraft', -1, 1, 0, 'flow', 'It rises like smoke, or sinks.'],
  ['curl', 'Currents', 0, 1, 0, 'flow', 'Slow currents pull it into threads.'],

  ['sizing', 'What Size changes', -1, 1, 1, 'space', 'What the Size slider does to the bands: left, only how thick they are; middle, nothing (only the swirl); right, how far apart they are.'],
  ['stretch', 'Tall or flat swirl', -1, 1, 0, 'space', 'The swirl drawn out into tall tongues, or into flat layers.'],
  ['full', 'Fullness', -1, 1, 0, 'light', 'Thin bright cores, or broad bands that fade off evenly.'],

  ['flood', 'Flat top', 0, 1, 0, 'light', 'The brightest part of each band is drawn out into a plateau, until the band is a tide coming in: an edge, and everything behind it lit.'],

  ['cool', 'Coolest colour', 0, 1, 0.15, 'colour', 'With flame colours: how far up the scale the dimmest light already is. Low, and bands rise out of black through red; high, and they are pale from the start.'],
  ['twist', 'Twist', -3, 3, 0, 'space', 'Spokes wind round the middle as they go up it, like a barber pole. (On lights laid flat: as they go outwards, like a pinwheel.)'],

  ['funnel', 'Funnel', 0, 1, 0, 'space', 'Rings and spirals bunch up towards the middle line, like water going down a drain.'],
  ['middle', 'Dim middle', 0, 1, 0, 'light', 'Fades towards the line everything turns about, where spokes crowd together.'],

  ['own', 'Follow the shape', 0, 1, 0, 'space', 'Bands, spokes and rings measured on the shape itself: up its own trunk, round its own middle, out to its own surface.'],

  ['liquid', 'Liquid', 0, 1, 0, 'liquid', 'The bands are held in the shape like liquid in a glass: nothing shows above the surface.'],
  ['brim', 'How full', 0, 1, 0.6, 'liquid', 'Where the surface is, from empty to brim-full.'],
  ['tide', 'Fills and drains', 0, 1, 0, 'liquid', 'The level rises to where it is set and drains away again, over and over.'],
  ['slosh', 'Slosh', 0, 1, 0.3, 'liquid', 'The surface rocks and slops, as if the glass were being carried.'],
  ['foam', 'Bright surface', 0, 1, 0.6, 'liquid', 'A line of light along the surface.'],

  ['marbles', 'Marbles', 0, 1, 0, 'rollers', 'Balls of light that roll along the strings: none, a few, a dozen.'],
  ['marbleSize', 'Marble size', 0.6, 8, 2.5, 'rollers', 'How many lights across each one is.'],
  ['pull', 'Gravity', 0, 2, 1, 'rollers', 'They roll downhill along the string, pick up speed, and swing in the dips. One that comes to rest is lifted back to the top.'],
  ['push', 'Push', -2, 2, 0, 'rollers', 'Driven along the string one way or the other, uphill and down.'],
  ['drag', 'Drag', 0, 1, 0.3, 'rollers', 'Free-running and lively, or slowed as if through treacle.'],
  ['drips', 'Drops', 0, 1, 0, 'rollers', 'Drops that land near the top and run down the shape from light to light, the steepest way.'],
  ['dripRate', 'Drop speed', 0.2, 3, 1, 'rollers', 'Trickling, or pouring.'],
  ['rollHue', 'Colours', 0, 1, 0.5, 'rollers', 'Marbles and drops all one colour, or each its own.'],

  ['blocks', 'Colour blocks', 0, 6, 0, 'colour', 'Each band is cut into this many blocks of one colour apiece, which travel with the band while their colours change. Hard edge sets how crisp the seams between them are.'],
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
const P = (id, name, palette, genes, more = {}) => ({
  id, name, mix: [[palette, 1]], genes: genome(genes), kind: more.from ? 'classic' : 'new',
  kin: !more.from ? 'new' : genes.smear ? 'flow' : genes.motes ? 'sparks' : 'bands', ...more,
});
const ON_SHAPE = { kin: 'shape' };
const WHOLE = { kin: 'whole' };
export const KIN = [
  { id: 'bands', name: 'Bands of light' },
  { id: 'sparks', name: 'Sparks' },
  { id: 'flow', name: 'Flowing' },
  { id: 'shape', name: 'On the shape' },
  { id: 'whole', name: 'Whole tree' },
  { id: 'new', name: 'New' },
  { id: 'kept', name: 'Yours' },
];

export const PRESETS = [
  P('rainbow', 'Rainbow', 'rainbow', { x: 0.4, y: 0.18, speed: 0.12, turn: 0.0175 }, { from: 'rainbow' }),
  P('rise', 'Rise', 'rainbow', { y: 0.42, speed: 0.25 }, { from: 'rise' }),
  P('spin', 'Spin', 'rainbow', { arms: 1, twist: 0.33, speed: -0.3 }, { from: 'spin' }),
  P('pulse', 'Pulse', 'rainbow', { out: 1.114, shift: -0.25, speed: 0.684, width: 0.73, depth: 0.9, tint: 0.404, cycle: 0.136 }, { from: 'pulse' }),
  P('slice', 'Slice', 'rainbow', { x: 0.3, y: 0.105, swing: 1, sweep: 0.345, speed: 0.144686, turn: 0.0227364, width: 0.14, depth: 1, core: 0.8, tint: 0, cycle: 0.05, sizing: -1 }, { from: 'slice' }),
  P('lighthouse', 'Lighthouse', 'gold', { arms: 1, speed: 0.222817, width: 0.16, depth: 0.96, heat: 1, tint: 0, sizing: -1 , cool: 0.45 }, { from: 'lighthouse' }),
  P('scanner', 'Scanner', 'neon', { x: 0.3, copies: 3, swing: 1, sweep: 0.33, speed: 0.143239, width: 0.11, depth: 1, tint: 0, sizing: -1 }, { from: 'scanner' }),
  P('candy', 'Candy cane', 'christmas', { arms: 2, twist: 1.1, speed: 0.3, steps: 1 }, { from: 'candy' }),
  P('vortex', 'Vortex', 'rainbow', { arms: 2, out: -0.8, funnel: 1, y: 0.2, speed: -0.45, middle: 1 }, { from: 'vortex' }),
  P('tunnel', 'Tunnel', 'cyber', { arms: 6, swing: 1, sweep: 0.3, speed: 0.064, width: 0.8, depth: 0.7, tint: 0, hueOut: 1, cycle: -0.45 }, { from: 'tunnel', rough: true }),
  P('rings', 'Rings', 'cyber', { y: 2.2, speed: 0.35, width: 0.2, depth: 0.97, tint: 0, hueY: 0.2, cycle: 0.03 }, { from: 'wireframe', rough: true }),
  P('sky', 'Sky', 'sunset', { y: 0.22, speed: -0.025, warp: 0.05 }, { from: 'gradient' }),
  P('breathe', 'Breathe', 'sunset', { out: 0.127, shift: 0.25, speed: 0.175, width: 0.73, depth: 0.88, tint: 0, hueOut: 0.06, cycle: 0.025, sizing: 0 }, { from: 'breathe' }),
  P('plasma', 'Plasma', 'rainbow', { warp: 0.9, grain: 1, churn: 0.35, speed: 0, cycle: 0.03 }, { from: 'plasma', rough: true }),
  P('nebula', 'Nebula', 'violet', { warp: 0.7, grain: 1.2, churn: 0.1, shift: -0.16, speed: 0, depth: 0.92, cycle: 0.02 }, { from: 'nebula' }),
  P('caustics', 'Underwater', 'ocean', { warp: 1, grain: 1.8, churn: 0.25, speed: 0, width: 0.26, depth: 0.75, heat: 1, tint: 0 , cool: 0.3 }, { from: 'caustics', rough: true }),
  // Fire is the original's sums exactly: heat = 0.53 - 0.62 y + 1.1 lick, held to 0..1, is how far
  // up a band's ramp (0.28 of a cycle) a light is, and anything hotter is on its flat top.
  P('fire', 'Fire', 'fire', { y: -0.1736, shift: -0.3548, warp: 0.308, grain: 2.2, stretch: 0.55, lift: 1.7, churn: 0.2, speed: 0, width: 0.28, tail: 1, full: 1, flood: 0.62, edge: 0.3436, depth: 1, heat: 1, tint: 0, sizing: 0 , cool: 0 }, { from: 'fire' }),

  P('chase', 'Chase', 'rainbow', { along: 0.625, speed: 0.75, width: 0.44, tail: 1, depth: 0.95, tint: 0, strand: 1, cycle: 0.01, sizing: -1 }, { from: 'chase' }),
  P('snake', 'Snake', 'rainbow', { along: 0.22, speed: 0.3, strand: 0.26 }, { from: 'snake' }),
  P('theater', 'Marquee', 'gold', { along: 3.333, shift: -0.17, speed: 1.667, width: 0.34, edge: 1, depth: 0.97, tint: 0, hueAlong: 0.1, cycle: 0.03, sizing: 0 }, { from: 'theater' }),
  P('stripes', 'Stripes', 'christmas', { along: 0.667, speed: 0.233, steps: 1 }, { from: 'stripes' }),
  P('beads', 'Beads', 'pastel', { span: -0.477, shift: -0.25, speed: -0.207, width: 0.73, depth: 0.94, tint: 0, strand: 1, cycle: 0.02 }, { from: 'beads', rough: true }),
  P('solid', 'Strings', 'rainbow', { speed: 0, tint: 0, strand: 1, hueAlong: 0.04, cycle: 0.03 }, { from: 'solid' }),
  P('bounce', 'Bounce', 'lava', { span: 0.7, shift: -0.35, swing: 1, sweep: 0.35, speed: 0.35, width: 0.035, depth: 1, core: 0.3, trail: 0.27, tint: 0, strand: 1, cycle: 0.02, sizing: -1 }, { from: 'bounce', rough: true }),

  P('twinkle', 'Twinkle', 'white', { scatter: 1, speed: 0.29, width: 0.3, depth: 0.86, heat: 1, tint: 0 , cool: 0.45 }, { from: 'twinkle' }),
  P('fairy', 'Fairy lights', 'rainbow', { speed: 0, pick: 1, steps: 1, swap: 0.17, tint: 0 }, { from: 'fairy' }),
  P('confetti', 'Confetti', 'rainbow', { scatter: 1, speed: 0.6, width: 0.7, tail: 1, depth: 1, tint: 0, pick: 0.25, cycle: 0.05 }, { from: 'confetti', rough: true }),
  P('glitter', 'Glitter', 'violet', { speed: 0, level: 0.45, sparkle: 0.5, tint: 0, cycle: 0.03, pick: 0.12, hueY: 0.1 }, { from: 'glitter', rough: true }),
  P('embers', 'Embers', 'ember', { scatter: 1, speed: 0.12, depth: 0.8, level: 0.7, heat: 1, tint: 0 , cool: 0.25 }, { from: 'embers', rough: true }),
  P('stars', 'Starfield', 'ice', { scatter: 1, speed: 0.12, width: 0.12, depth: 0.97, heat: 1, tint: 0 , cool: 0.18 }, { from: 'stars', rough: true }),

  // Following the shape the lights are on (shape.js).
  P('grow', 'Grow', 'rainbow', { climb: 0.35, shift: -0.2, swing: 1, sweep: 0.22, speed: 0.11, width: 0.5, tail: 1, depth: 1, level: 0.7, core: 0.5, tint: 0.5, cycle: -0.05, sizing: -1 }, { from: 'grow', rough: true, ...ON_SHAPE }),
  P('heart', 'Heart', 'ember', { skin: 0.8, speed: 0.51, width: 0.6, depth: 0.8, level: 0.8, heat: 1, tint: 0 , cool: 0.25 }, { from: 'core', rough: true, ...ON_SHAPE }),

  P('ribbon', 'Ribbon', 'rainbow', { own: 1, arms: 3, y: 2.4, shift: 0.5, speed: 0.36, depth: 0.85, middle: 1, tint: 0.3333, steps: 1 }, { from: 'wrap', rough: true, ...ON_SHAPE }),
  P('fill', 'Fill up', 'rainbow', { own: 1, y: 0.25, speed: 0, cycle: 0.03, level: 0.42, liquid: 1, brim: 1, tide: 1, slosh: 0.15, foam: 0.7 }, { from: 'fill', rough: true, ...ON_SHAPE }),

  // Sparks.
  P('snow', 'Snow', 'ice', { speed: 0, level: 0.35, tint: 0, hue: 0.125, motes: 0.7, moteSize: 0.09, fall: -0.37, core: 0.8, moteHue: 0 }, { from: 'snow', rough: true }),
  P('lanterns', 'Lanterns', 'gold', { speed: 0, level: 0, hue: 0.25, motes: 0.12, moteSize: 0.2, fall: 0.16, blink: 0.15, moteHue: 0.08 }, { from: 'lanterns', rough: true }),
  P('fireflies', 'Fireflies', 'glow', { speed: 0, level: 0, motes: 0.29, moteSize: 0.16, wander: 0.8, blink: 1, moteHue: 1, trail: 0.29 }, { from: 'fireflies', rough: true }),
  P('orbits', 'Orbits', 'neon', { speed: 0, level: 0, motes: 0.1, moteSize: 0.13, orbit: 0.22, moteHue: 1, core: 0.3, trail: 0.39, cycle: 0.02 }, { from: 'orbits', rough: true }),
  P('hyperspace', 'Hyperspace', 'ice', { speed: 0, level: 0, motes: 0.95, moteSize: 0.1, spread: 0.08, fling: 1.6, life: 1.5, moteHue: 1, core: 0.5, trail: 0.27 }, { from: 'hyperspace', rough: true }),
  P('fountain', 'Fountain', 'aurora', { speed: 0, level: 0, motes: 1, moteSize: 0.16, spread: 0, sourceY: -1.05, aim: 0.85, fling: 2, weight: 1.2, life: 2.2, moteHue: 0.5, cycle: 0.03, trail: 0.19 }, { from: 'fountain', rough: true }),
  P('fireworks', 'Fireworks', 'rainbow', { speed: 0, level: 0, motes: 1, moteSize: 0.13, spread: 0, sync: 1, sourceY: 0.3, fling: 0.45, weight: 0.4, life: 2.2, moteHue: 0.06, trail: 0.26 }, { from: 'fireworks', rough: true }),
  P('meteors', 'Meteors', 'ice', { speed: 0, level: 0, motes: 0.08, moteSize: 0.12, fall: -1.6, fling: 0.6, life: 1.7, core: 0.5, trail: 0.43 }, { from: 'meteors', rough: true }),
  P('lavalamp', 'Lava lamp', 'lava', { speed: 0, level: 0, motes: 0.1, moteSize: 0.36, spread: 0.6, wander: 1, moteHue: 0.3, cycle: 0.02 }, { from: 'lava', rough: true }),

  // Flow.
  P('warpdrive', 'Warp drive', 'rainbow', { speed: 0, level: 0, motes: 0.0625, moteSize: 0.13, spread: 0.15, orbit: 0.2, moteHue: 1, cycle: 0.07, trail: 0.53, smear: 1, zoom: 0.9, swirl: 0.1 }, { from: 'warpdrive', rough: true }),
  P('whirlpool', 'Whirlpool', 'aurora', { speed: 0, level: 0, motes: 0.083, moteSize: 0.2, orbit: 0.04, moteHue: 1, cycle: 0.05, trail: 0.98, smear: 1, zoom: -0.45, swirl: 1.1 }, { from: 'whirlpool', rough: true }),
  P('smoke', 'Smoke', 'sunset', { speed: 0, level: 0, motes: 0.0625, moteSize: 0.22, spread: 0, sourceY: -1.05, wander: 1, moteHue: 0.6, cycle: 0.04, trail: 0.86, smear: 1, updraft: 0.55, curl: 0.45 }, { from: 'smoke', rough: true }),
  P('ink', 'Ink', 'neon', { speed: 0, level: 0, motes: 0.0625, moteSize: 0.3, spread: 0.5, wander: 1, moteHue: 0.8, cycle: 0.035, trail: 1, smear: 1, curl: 0.9 }, { from: 'ink', rough: true }),
  P('galaxy', 'Galaxy', 'violet', { speed: 0, level: 0, motes: 0.083, moteSize: 0.3, orbit: 0.01, blink: 0.3, moteHue: 0.8, cycle: 0.11, trail: 0.82, smear: 1, zoom: -0.12, swirl: 1.3 }, { from: 'galaxy', rough: true }),

  // New: patterns found between the old ones.
  P('helix', 'Helix beam', 'cyber', { arms: 1, y: 0.55, speed: 0.25, width: 0.15, depth: 0.97, core: 0.5, trail: 0.3, tint: 0, hueY: 0.25, cycle: 0.03 }),
  P('firestorm', 'Firestorm', 'fire', { arms: 2, y: 0.35, warp: 0.5, grain: 2, lift: 1.5, churn: 0.3, speed: 0.2, width: 0.6, depth: 1, heat: 1, tint: 0 }),
  P('cometrain', 'Comet rain', 'ice', { y: 0.55, speed: -0.5, scatter: 0.35, width: 0.3, tail: -1, depth: 1, core: 0.35, tint: 0, hueY: 0.15, cycle: 0.02 }),
  P('tide', 'Tide', 'ocean', { x: 0.25, y: 0.1, swing: 0.6, sweep: 0.3, speed: 0.1, warp: 0.3, churn: 0.3, width: 0.55, depth: 0.85, heat: 0.7, tint: 0.2 , cool: 0.28 }),
  P('northern', 'Northern lights', 'aurora', { x: 0.35, warp: 0.8, grain: 1.3, churn: 0.25, lift: 0.15, speed: 0.03, width: 0.5, depth: 0.9, tint: 0.3, hueY: 0.15 }),
  P('prism', 'Prism', 'neon', { x: 0.5, copies: 3, speed: 0.15, turn: 0.03, width: 0.22, edge: 0.5, depth: 1, tint: 0, cycle: 0.02 }),
  P('glowworms', 'Glow-worms', 'glow', { along: 0.3, speed: 0.22, scatter: 0.15, width: 0.25, tail: 1, depth: 1, trail: 0.45, tint: 0, strand: 0.3, sparkle: 0.08 }),
  P('snowglobe', 'Snow globe', 'ice', { arms: 1, y: -0.3, speed: 0.08, scatter: 0.5, width: 0.4, depth: 0.8, level: 0.7, sparkle: 0.35, heat: 0.8, tint: 0 , cool: 0.32 }),
  P('beacon', 'Smoking beacon', 'gold', { arms: 1, speed: 0.2, width: 0.14, depth: 1, heat: 1, tint: 0, trail: 0.8, smear: 0.8, updraft: 0.3, curl: 0.5 }),
  P('maelstrom', 'Maelstrom', 'rainbow', { arms: 3, speed: 0.15, width: 0.3, depth: 1, trail: 0.9, smear: 0.9, swirl: 1.5, zoom: -0.3 }),
  P('fairydust', 'Fairy dust', 'rainbow', { speed: 0, pick: 1, steps: 1, swap: 0.17, tint: 0, level: 0.5, motes: 0.25, moteSize: 0.14, wander: 0.7, blink: 0.6, core: 0.9, moteHue: 0, trail: 0.3 }),
  // New, on the shape: wound round it, held in it, rolling along it and running down it.
  P('candywrap', 'Candy wrap', 'christmas', { own: 1, arms: 2, y: 1.1, speed: 0.3, steps: 1 }, ON_SHAPE),
  P('lavaglass', 'Lava in a glass', 'lava', { warp: 0.9, grain: 1.2, churn: 0.3, speed: 0, cycle: 0.02, liquid: 1, brim: 0.55, slosh: 1, foam: 0.5 }, ON_SHAPE),
  P('rainbowtide', 'Rainbow tide', 'rainbow', { own: 1, y: 0.42, speed: 0.25, liquid: 1, brim: 0.85, tide: 0.8, slosh: 0.5, foam: 0.8 }, ON_SHAPE),
  P('marblerun', 'Marble run', 'neon', { speed: 0, level: 0, marbles: 0.5, marbleSize: 2.5, pull: 1, drag: 0.15, rollHue: 1, core: 0.6, trail: 0.4 }, ON_SHAPE),
  P('coaster', 'Roller coaster', 'cyber', { speed: 0, level: 0, marbles: 0.25, marbleSize: 4, pull: 0.7, push: 1.2, drag: 0.25, rollHue: 0.3, core: 0.4, trail: 0.55 }, ON_SHAPE),
  P('pinball', 'Pinball', 'rainbow', { speed: 0, level: 0, marbles: 0.42, marbleSize: 2, pull: 0, drag: 0.04, rollHue: 1, core: 0.5, trail: 0.3 }, ON_SHAPE),
  P('rain', 'Rain on the tree', 'ice', { speed: 0, level: 0.1, tint: 0, hue: 0.6, drips: 0.8, dripRate: 1, rollHue: 0.05, core: 0.5, trail: 0.45 }, ON_SHAPE),
  P('honey', 'Dripping gold', 'gold', { speed: 0, level: 0, drips: 0.4, dripRate: 0.45, rollHue: 0.04, hue: 0.24, cycle: 0, trail: 0.7 }, ON_SHAPE),
  P('smokerun', 'Marbles in smoke', 'sunset', { speed: 0, level: 0, marbles: 0.34, marbleSize: 3, pull: 1, drag: 0.15, rollHue: 0.6, core: 0.5, trail: 0.85, smear: 0.7, updraft: 0.3, curl: 0.4 }, ON_SHAPE),
  P('sparkler', 'Sparkler', 'gold', { speed: 0, level: 0, hue: 0.25, motes: 0.8, moteSize: 0.09, spread: 0, fling: 0.9, weight: 0.9, life: 1.1, core: 0.8, moteHue: 0.1, trail: 0.2 }),

  // The whole tree in broad fields of colour, every light lit: turning like the lighthouse,
  // rising and sinking through it, wound round it. They turn about the upright through the
  // middle of the lights, as the lighthouse does (and laid flat, about the line of sight, as a
  // pinwheel). Colour bands times Spokes is a whole number in each, so the colours join up
  // round the back.
  P('quarters', 'Quarters', 'cane', { arms: 2, blocks: 2, edge: 0.6, speed: 0.2 }, WHOLE),
  P('fourcolours', 'Four colours', 'rainbow', { arms: 2, blocks: 2, edge: 0.6, tint: 0.5, speed: 0.2, cycle: 0.02 }, WHOLE),
  P('wheel', 'Colour wheel', 'rainbow', { arms: 1, speed: 0.1 }, WHOLE),
  P('layers', 'Rising layers', 'rainbow', { y: 1.6, blocks: 1, edge: 0.5, tint: 0.2, speed: 0.15 }, WHOLE),
  P('sinking', 'Sinking layers', 'lava', { y: 1.6, blocks: 1, tint: 0.2, speed: -0.12, warp: 0.25, grain: 1, churn: 0.15 }, WHOLE),
  P('barber', 'Barber pole', 'cane', { arms: 1, twist: 0.7, blocks: 2, edge: 0.6, speed: 0.12 }, WHOLE),
  // (One band, the rest dark, and the band changing colour as it goes.)
  P('winding', 'Winding band', 'aurora', { arms: 1, twist: 0.7, depth: 1, width: 0.5, edge: 0.4, tint: 0, speed: 0.12, cycle: 0.03 }, WHOLE),
];

// ---- the pattern ----

const COPY_SPEED = [1, 0.7778, 0.6111]; // each copy keeps its own pace, so they never fall into step
const COPY_START = [0, 2, 4];
const EASE = 0.22; // seconds for the dials to settle on new values, so a change never jumps
const SETTLE = 0.5; // seconds for what a dial has moved to come back, once the dial is at rest
const STILL = 0.004; // a dial that moves things slower than this (cycles a second) is at rest
const MOTES = 48; // the most sparks there can be
const POUR = 6.5; // how fast a spark pours its colour into the flow
const MARBLES = 12; // the most marbles there can be
const DROPS = 14; // and drops
const GRAVITY = 2.4; // how hard things are pulled down, in the box's units a second, each second

export function makeMorph(L) {
  const n = L.n;
  const half = Math.SQRT1_2;
  // The lights as each copy sees them: the second and third have the axes handed round (when the
  // lights are laid flat: turned a quarter and an eighth of a turn).
  // `place(i)` says where light i is: in the room, or (below) on the shape itself.
  const viewsOf = (place, onShape) => [0, 1, 2].map((c) => {
    const X = new Float32Array(n);
    const Y = new Float32Array(n);
    const Z = new Float32Array(n);
    const A = new Float32Array(n); // angle round the middle, in turns
    const H = new Float32Array(n); // 0 at the very middle, where an angle means nothing, to 1
    const R = new Float32Array(n); // how far from the middle
    const F = new Float32Array(n); // how far from the line the spokes turn about, on a scale that stretches out the middle
    const M = new Float32Array(n); // and 0 on that line to 1 well away from it
    const T = new Float32Array(n); // how far along the line the spokes turn about (laid flat they turn about the line of sight, so: how far out)
    for (const i of L.lit) {
      const [x, y, z] = place(i);
      const [a, b, d] = L.flat
        ? (c === 0 ? [x, y, 0] : c === 1 ? [y, -x, 0] : [(x + y) * half, (y - x) * half, 0])
        : (c === 0 ? [x, y, z] : c === 1 ? [y, z, x] : [z, x, y]);
      X[i] = a;
      Y[i] = b;
      Z[i] = d;
      A[i] = (L.flat ? Math.atan2(b, a) : Math.atan2(d, a)) / TAU;
      H[i] = smooth(0.02, 0.2, L.flat ? Math.hypot(a, b) : Math.hypot(a, d));
      R[i] = L.r3[i];
      T[i] = L.flat ? Math.hypot(a, b) : b;
      let away = L.flat ? Math.hypot(a, b) : Math.hypot(a, d);
      if (onShape) {
        away = onShape.out[i];
        T[i] = b;
        A[i] = onShape.ang[i] / TAU;
        H[i] = smooth(0.02, 0.2, onShape.out[i]);
        R[i] = onShape.out[i];
      }
      F[i] = Math.log(away + 0.06);
      M[i] = smooth(0, 0.6, away);
    }
    return { X, Y, Z, A, H, R, T, F, M };
  });
  const views = viewsOf((i) => [L.x[i], L.y[i], L.z[i]], null);
  // The same, measured on the shape (shape.js): up its own axis, round its own centre-line, and
  // out to its own surface, so a cone counts as a cylinder and a leaning tree as an upright one.
  let ownViews = null;
  const startOwn = (S) => viewsOf((i) => [S.out[i] * Math.cos(S.ang[i]), S.h[i] * 2 - 1, L.flat ? 0 : S.out[i] * Math.sin(S.ang[i])], S);
  const rnd2 = Float32Array.from({ length: n }, (_, i) => hash(i, 5, 9));
  const g = Float32Array.from(USUAL);
  const pic = new Float32Array(n * 3); // this frame's picture, before any afterglow
  const flowed = { out: new Float32Array(n * 3) }; // what the flowing memory shows at each light
  const glow = new Float32Array(n * 3);
  let started = false;
  // Everything that moves is added up frame by frame, so that changing a dial changes how fast
  // it goes from here on, not where it has got to.
  //
  // But what a dial has moved must not outlast the dial. A pattern that stands still is drawn
  // where its dials put it, a pattern with no Scatter has its lights in step, one with no Colour
  // drift shows the colours it names: if the last pattern's travels were left standing, a flame
  // would sit wherever the lighthouse's beam had got to, and every pattern after a twinkling one
  // would twinkle, light by light, for good. So each of these is kept as a place in its own cycle
  // (a whole cycle on looks the same), and when the dial that moves it is at rest it comes back,
  // over half a second, to where a pattern started afresh would have it.
  const acc = {
    swing: 0, heading: 0, churn: 0, lift: 0, cycle: 0, swap: 0, spark: 0,
    life: 0, wander: 0, blink: 0, flow: 0, tide: 0, ripple: 0,
  };
  // How far round their cycle the bands have got: each copy by itself (they keep their own pace),
  // and each light on top of that (Scatter lets every light go at its own pace). With each, the
  // whole cycles gone by, which the colours count (one band's colour differs from the next), and
  // what the colours are out by since Colour bands was last changed.
  const travel = new Float64Array(3);
  const turns = new Float64Array(3);
  const slip = new Float64Array(3);
  const spreadOf = Float64Array.from({ length: n }, (_, i) => (rnd2[i] - 0.5) * 0.9);
  const lagAt = [0, 1, 2].map(() => new Float64Array(n));
  const lagTurns = [0, 1, 2].map(() => new Float64Array(n));
  const lagSlip = [0, 1, 2].map(() => new Float64Array(n));
  let strayed = false; // some light is out of step with its copy
  let tintWas = null;
  // And each spark: how far out of step with the rest its life is, how far it has drifted up or
  // down, and how far round the middle it has gone.
  const lifeAt = new Float64Array(MOTES);
  const fallAt = new Float64Array(MOTES);
  const orbitAt = new Float64Array(MOTES);
  // Each spark's own fixed random numbers, and the way it is thrown.
  const lot = Array.from({ length: MOTES }, (_, k) => Array.from({ length: 13 }, (_, j) => hash(k, j, 41)));
  // A place of its own for each: at one of the lights, give or take, so that however the lights
  // are strung, sparks that start "anywhere" start where there is something to light up.
  const homes = lot.map((h) => {
    if (!L.lit.length) return [0, 0, 0];
    const i = L.lit[Math.floor(h[2] * L.lit.length)];
    return [L.x[i] + (h[9] - 0.5) * 0.3, L.y[i] + (h[10] - 0.5) * 0.3, L.z[i] + (h[11] - 0.5) * 0.3 * L.depth];
  });
  // The middle of the lights at each height ([x, z]), for a source to sit on: a tree that leans
  // has its source under it all the same.
  const middle = (() => {
    const bins = Array.from({ length: 8 }, () => [0, 0, 0]);
    for (const i of L.lit) {
      const bin = bins[Math.min(7, Math.max(0, Math.floor(((L.y[i] + 1) / 2) * 8)))];
      bin[0] += L.x[i];
      bin[1] += L.z[i];
      bin[2]++;
    }
    const some = bins.map((bin, k) => (bin[2] ? { y: ((k + 0.5) / 8) * 2 - 1, x: bin[0] / bin[2], z: bin[1] / bin[2] } : null)).filter(Boolean);
    return some.length ? some : [{ y: 0, x: 0, z: 0 }];
  })();
  const at = [0, 0];
  const middleAt = (y) => {
    let k = 0;
    while (k < middle.length - 2 && middle[k + 1].y < y) k++;
    const a = middle[k];
    const b = middle[Math.min(middle.length - 1, k + 1)];
    const part = b === a ? 0 : Math.min(1, Math.max(0, (y - a.y) / (b.y - a.y)));
    at[0] = a.x + (b.x - a.x) * part;
    at[1] = a.z + (b.z - a.z) * part;
    return at;
  };
  const thrownAt = lot.map((h) => {
    const a = h[8] * TAU;
    if (L.flat) return [Math.cos(a), Math.sin(a), 0];
    const y = h[7] * 2 - 1;
    const r = Math.sqrt(1 - y * y);
    return [r * Math.cos(a), y, r * Math.sin(a)];
  });
  let shape = null; // the shape the lights make, fetched when a dial first needs it
  let flow = null; // the block of space that remembers, made when the picture first flows
  const pond = { x: 0, vx: 0, z: 0, vz: 0, due: 0, n: 0 }; // the liquid's surface: its tilt each way, and how fast that is changing
  let tracks = null; // the strings as tracks for marbles to roll on
  let marbles = null;
  let drops = null;
  let tops = null; // the lights drops can land on

  // Each string as a track: how high each light is and how far it is to the next. Lights whose
  // place is not known are taken to lie evenly between the known ones either side.
  const startTracks = () => L.sizes.map((size, s) => {
    const first = L.starts[s];
    const y = new Float32Array(size);
    const known = [];
    for (let k = 0; k < size; k++) if (L.ok[first + k]) known.push(k);
    for (let k = 0; k < size; k++) {
      if (!known.length) break;
      let b = known.findIndex((q) => q >= k);
      if (b < 0) b = known.length - 1;
      const a = Math.max(0, known[b] > k ? b - 1 : b);
      const ka = known[a];
      const kb = known[b];
      const part = kb > ka ? Math.min(1, Math.max(0, (k - ka) / (kb - ka))) : 0;
      y[k] = L.y[first + ka] + (L.y[first + kb] - L.y[first + ka]) * part;
    }
    for (let pass = 0; pass < 2; pass++) {
      let before = y[0];
      for (let k = 1; k < size - 1; k++) {
        const here = y[k];
        y[k] = (before + here * 2 + y[k + 1]) / 4;
        before = here;
      }
    }
    // How far apart the lights are along the string, taken as even: the string's length shared out.
    let length = 0;
    for (let b = 1; b < known.length; b++) {
      const i = first + known[b - 1];
      const j = first + known[b];
      length += Math.hypot(L.x[j] - L.x[i], L.y[j] - L.y[i], L.z[j] - L.z[i]);
    }
    const gap = Math.max(0.01, known.length > 1 ? length / (known[known.length - 1] - known[0]) : 0.05);
    // Where a marble is lifted back to: somewhere in the highest part.
    const order = Array.from({ length: size }, (_, k) => k).sort((a, b) => y[b] - y[a]);
    return { first, size, y, gap, high: order.slice(0, Math.max(1, Math.ceil(size / 8))) };
  }).filter((t) => t.size > 1);

  // The flowing memory: fx-core's grid, fed with the picture at each light. Lights in a crowd
  // each give less, and the whole is scaled so that a picture standing still comes back as bright
  // as it went in, however the lights are bunched.
  const startFlow = () => {
    const radius = L.flat ? 0.16 : 0.21;
    const give = new Float32Array(n);
    for (const i of L.lit) {
      let crowd = 0;
      for (const j of L.lit) {
        const d = ((L.x[i] - L.x[j]) ** 2 + (L.y[i] - L.y[j]) ** 2 + (L.z[i] - L.z[j]) ** 2) / (radius * radius);
        if (d < 1) crowd += (1 - d) ** 2;
      }
      give[i] = 1 / crowd;
    }
    const trial = makeGrid(L);
    for (const i of L.lit) trial.splat(L.x[i], L.y[i], L.z[i], radius, give[i], give[i], give[i]);
    const back = { out: new Float32Array(n * 3) };
    trial.show(back);
    const got = L.lit.map((i) => back.out[i * 3]).sort((a, b) => a - b);
    return { grid: makeGrid(L), radius, give, gain: 1 / (got[got.length >> 1] || 1), lit: 1 };
  };

  return (f) => {
    const ease = started ? 1 - Math.exp(-f.real / EASE) : 1;
    started = true;
    for (let k = 0; k < g.length; k++) {
      const want = f.genes && Number.isFinite(f.genes[k]) ? f.genes[k] : USUAL[k];
      g[k] += (want - g[k]) * ease;
    }
    const dt = f.dt;
    const freq = f.freq;
    // What the Size setting does to the bands is the pattern's own business: a field of colour
    // spreads out, a single sheet of light only gets thicker, a flame only gets bigger tongues.
    const sizing = g[G.sizing];
    const apart = sizing > 0 ? freq ** sizing : 1; // on how many bands there are to a length
    const thicker = sizing < 0 ? f.size ** -sizing : 1; // on how much of its cycle a band takes up
    const arms = g[G.arms];
    const out = g[G.out] * apart;
    const along = (g[G.along] * apart) / 10;
    const span = g[G.span];
    const scatter = g[G.scatter];
    const warp = g[G.warp];
    const grain = g[G.grain] * freq;
    const grainY = grain * 2 ** -g[G.stretch];
    const copies = g[G.copies];
    const shift = g[G.shift];
    const swing = g[G.swing];
    const reach = swing * g[G.sweep];
    const width = Math.min(1, g[G.width] * thicker);
    const tail = g[G.tail];
    const full = 2 ** -g[G.full]; // the band's shape raised to this
    const depth = g[G.depth];
    const level = g[G.level];
    const core = g[G.core] * level * depth; // (a band's white core, so none where there are no bands to see)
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
    const climb = g[G.climb] * apart;
    const skin = g[G.skin] * apart;
    const own = g[G.own];
    const twist = g[G.twist] * apart;
    const cool = g[G.cool];
    const funnel = g[G.funnel];
    const middle = g[G.middle];
    const liquid = g[G.liquid];
    // Colour blocks come in whole numbers. Between two of them the blocks melt into the smooth
    // colours and form again as the next number, so a pattern on its way from four blocks to
    // two never shows blocks that do not fit their bands.
    const blockN = Math.round(g[G.blocks]);
    const blocky = blockN < 1 ? 0 : clamp01(2 - 8 * Math.abs(g[G.blocks] - blockN));
    const seam = 0.2 * (1 - g[G.edge]); // how much of a block, either side of a seam, the change of colour takes
    const rolling = g[G.marbles] * MARBLES;
    const dripping = g[G.drips] * DROPS;
    if ((climb || skin || own > 0.001 || liquid > 0.01 || dripping > 0.01) && !shape) shape = L.shape;
    if (own > 0.001) ownViews ||= startOwn(shape);
    const onShape = own > 0.001 ? ownViews : null;
    const many = g[G.motes] * MOTES;
    const sync = g[G.sync];
    const life = Math.max(0.3, g[G.life]);
    const smear = g[G.smear];

    // How much of the way back something goes this frame, when the dial moving it is at `rate`.
    const settle = 1 - Math.exp(-f.real / SETTLE);
    const back = (rate, least = STILL) => settle * clamp01(1 - Math.abs(rate) / least);
    const drive = g[G.speed] * (1 - swing);
    const moved = drive * dt;
    const still = back(drive);
    const inStep = back(drive * scatter, STILL / 4);
    // Changing Colour bands must not spin the colours, so what the change would have turned them
    // by is taken off again (`slip`), and let go of once the dial has stopped.
    const tintBy = tintWas === null ? 0 : tint - tintWas;
    tintWas = tint;
    const trued = settle * clamp01(1 - Math.abs(tintBy) / (0.05 * f.real + 1e-9));
    let stray = 0;
    for (let c = 0; c < 3; c++) {
      const step = moved * COPY_SPEED[c];
      slip[c] += tintBy * (travel[c] - turns[c]);
      travel[c] += step;
      const whole = Math.round(travel[c]);
      if (whole) {
        travel[c] -= whole;
        turns[c] -= whole;
      }
      if (still > 0) {
        // Standing still: back to where it is drawn, and the cycles gone by are forgotten.
        slip[c] += tint * turns[c];
        turns[c] = 0;
        travel[c] -= travel[c] * still;
      }
      slip[c] -= Math.round(slip[c]);
      slip[c] -= slip[c] * trued;
      const far = step * scatter;
      if (far !== 0) strayed = true;
      if (!strayed) continue;
      const at = lagAt[c];
      const gone = lagTurns[c];
      const offs = lagSlip[c];
      for (let i = 0; i < n; i++) {
        let m = at[i];
        let k = gone[i];
        let e = offs[i] + tintBy * (m - k);
        m += far * spreadOf[i];
        const whole = Math.round(m);
        if (whole) {
          m -= whole;
          k -= whole;
        }
        if (inStep > 0) {
          // Nothing is scattering the lights: back into step.
          e += tint * k;
          k = 0;
          m -= m * inStep;
        }
        e -= Math.round(e);
        e -= e * trued;
        at[i] = m;
        gone[i] = k;
        offs[i] = e;
        stray = Math.max(stray, Math.abs(m) + Math.abs(e) + Math.abs(k));
      }
    }
    if (strayed && stray < 1e-7) {
      strayed = false;
      for (let c = 0; c < 3; c++) {
        lagAt[c].fill(0);
        lagTurns[c].fill(0);
        lagSlip[c].fill(0);
      }
    }
    acc.swing += TAU * g[G.speed] * dt;
    acc.heading += TAU * g[G.turn] * dt;
    const facing = back(g[G.turn], STILL / 2);
    if (facing > 0) {
      acc.heading -= TAU * Math.round(acc.heading / TAU);
      acc.heading -= acc.heading * facing;
    }
    acc.churn += g[G.churn] * dt;
    acc.lift += g[G.lift] * dt;
    acc.cycle += g[G.cycle] * dt;
    const named = back(g[G.cycle], STILL / 2);
    if (named > 0) {
      acc.cycle -= Math.round(acc.cycle);
      acc.cycle -= acc.cycle * named;
    }
    acc.swap += swap * dt;
    acc.spark += dt;
    acc.life += dt / life;
    {
      const aged = (dt / life) * (1 - sync) * 0.6;
      const fell = g[G.fall] * dt;
      const went = g[G.orbit] * dt;
      const together = back(1 - sync, 0.02);
      const levelled = back(g[G.fall]);
      const centred = back(g[G.orbit]);
      for (let k = 0; k < MOTES; k++) {
        const h = lot[k];
        lifeAt[k] += aged * (h[0] - 0.5);
        if (together > 0) {
          // Sparks that go off together: whole lives out of step are dropped, the rest made up.
          lifeAt[k] -= Math.round(lifeAt[k]);
          lifeAt[k] -= lifeAt[k] * together;
        }
        fallAt[k] += fell * (0.6 + 0.8 * h[5]);
        fallAt[k] -= 2.7 * Math.round(fallAt[k] / 2.7); // (it comes round again at the far side)
        if (levelled > 0) fallAt[k] -= fallAt[k] * levelled;
        orbitAt[k] += went * (0.6 + 0.8 * h[7]);
        orbitAt[k] -= Math.round(orbitAt[k]);
        if (centred > 0) orbitAt[k] -= orbitAt[k] * centred;
      }
    }
    acc.wander += dt * 0.25;
    acc.blink += dt;
    acc.flow += dt;
    acc.tide += dt * 0.09;
    acc.ripple += dt * 2.1;

    // The direction the straight bands are stacked in, turned by however far it has turned.
    const ch = Math.cos(acc.heading);
    const sh = Math.sin(acc.heading);
    // (Laid flat, the lights are a tree seen from one side: the bands still turn about the upright,
    // which from the side is a sheet swinging round to face you and away again.)
    const dx = (g[G.x] * ch - g[G.z] * sh) * apart;
    const dy = g[G.y] * apart;
    const dz = L.flat ? 0 : (g[G.x] * sh + g[G.z] * ch) * apart;

    // A band: `behind` and `ahead` are how much of the cycle it takes up either side of its peak.
    const behind = (width * (1 + tail)) / 2;
    const ahead = (width * (1 - tail)) / 2;
    const top = (g[G.flood] * (1 - width)) / 2; // and how much its flat top takes up, either side of where the peak would be
    const comet = Math.abs(tail);
    const crisp = 1 / (1 - 0.97 * g[G.edge]);
    // A whole number of arms joins up round the back; anything between is a mix of the two either side.
    const arms0 = Math.floor(arms);
    const armsMix = arms - arms0;
    // (Laid flat there is no front-to-back for a third copy to cross, so there are two at most,
    // as the originals have it.)
    const count = Math.min(L.flat ? 2 : 3, Math.ceil(copies - 1e-4));
    // Lights whose place is not known can only join in with what needs no place.
    const placeless = 1 - Math.min(1, 3 * (Math.abs(g[G.x]) + Math.abs(g[G.y]) + Math.abs(g[G.z]) + Math.abs(g[G.out]) + arms + warp + Math.abs(climb) + Math.abs(skin) + Math.abs(twist)));
    const dark = level < 0.003 && core < 0.003; // no bands at all: only sparks and sparkle
    const keep = g[G.trail] > 0.01 ? Math.exp(-f.real / (g[G.trail] ** 2 * 3)) : 0;
    const dipping = Math.min(1, swap * 40);
    const loopLut = f.loopLut;
    const rampLut = f.rampLut;
    const shades = f.steps;
    const buf = f.out;
    const hueBase = acc.cycle + g[G.hue];

    // ---- bands ----
    for (let i = 0; i < n; i++) {
      const known = L.ok[i] === 1;
      let r = 0;
      let gr = 0;
      let b = 0;
      if (!dark && (known || placeless > 0.01)) {
        const r1 = L.rnd[i];
        const k = L.k[i];
        const mine = scatter * r1 + shift + k * along + L.u[i] * span;
        let hue0 = hueBase + strand * L.str[i] + k * hueAlong;
        let dip = 1;
        if (pick > 0.001) {
          // Each bulb's own colour, changed now and then with a dip to dark as it changes.
          const turnNo = acc.swap * (0.706 + 0.588 * r1) + r1 * 50;
          const part = turnNo - Math.floor(turnNo);
          hue0 += pick * hash(i, Math.floor(turnNo) - (part < 0.04 * dipping ? 1 : 0), 3);
          if (part < 0.08) dip = 1 - 0.9 * dipping * pick * (1 - Math.abs(part / 0.04 - 1));
        }
        for (let c = 0; c < count; c++) {
          const share = Math.min(1, copies - c);
          const V = views[c];
          const pace = COPY_SPEED[c];
          let base = mine;
          let hue = hue0 + c / 3;
          let round = 0; // the angle round the middle, in turns
          let hollow = 1; // and how much that angle means here
          let inner = 1; // 0 on the line the spokes turn about, to 1 well away from it
          if (known) {
            let X = V.X[i];
            let Y = V.Y[i];
            let Z = V.Z[i];
            let R = V.R[i];
            let T = V.T[i];
            let F = V.F[i];
            inner = V.M[i];
            round = V.A[i];
            hollow = V.H[i];
            if (warp > 0.001) {
              // (The swirl stays in the room, whatever the bands follow.)
              base += warp * (L.flat
                ? fbm(X * grain + 3.1, Y * grainY - acc.lift, acc.churn)
                : fbm(X * grain + 3.1 + acc.churn * 0.6, Y * grainY - acc.lift - acc.churn * 0.3, Z * grain + 1.7 + acc.churn * 0.74));
            }
            if (onShape) {
              const O = onShape[c];
              X += (O.X[i] - X) * own;
              Y += (O.Y[i] - Y) * own;
              Z += (O.Z[i] - Z) * own;
              R += (O.R[i] - R) * own;
              T += (O.T[i] - T) * own;
              F += (O.F[i] - F) * own;
              inner += (O.M[i] - inner) * own;
              hollow += (O.H[i] - hollow) * own;
              let turn = O.A[i] - round;
              turn -= Math.round(turn); // the short way round
              round += turn * own;
            }
            base += X * dx + Y * dy + Z * dz + (R + (F - R) * funnel) * out + T * twist;
            if (shape) base += shape.path[i] * climb + shape.skin[i] * skin;
            hue += Y * hueY + R * hueOut;
          }
          const swung = reach * Math.sin(acc.swing * pace + COPY_START[c]);
          const move = travel[c] + (strayed ? lagAt[c][i] : 0) + swung;
          const counted = turns[c] + (strayed ? lagTurns[c][i] : 0); // whole cycles gone by, which `move` leaves out
          const slid = slip[c] + (strayed ? lagSlip[c][i] : 0);
          for (let v = 0; v < 2; v++) {
            const part = share * (v ? armsMix : 1 - armsMix);
            if (part < 0.002) continue;
            const spokes = arms0 + v;
            const arm = spokes * round;
            const phase = base + arm - move;
            // How far this light is behind the band's peak, or ahead of it, as a share of the band.
            const back = fract(-phase);
            let off = 2;
            if (back <= top || 1 - back <= top) off = 0;
            else if (back - top <= behind) off = (back - top) / behind;
            else if (1 - back - top <= ahead) off = (1 - back - top) / ahead;
            // `glow` is the band's own shape; `band` is how bright that comes out, which a crisp
            // edge pushes up against full brightness. A flame is coloured by the first, so it is
            // already bright where it is still orange, and goes pale only at its hottest.
            let glow = 0;
            let band = 0;
            if (off < 1) {
              const q = 1 - off;
              const soft = q * q * (3 - 2 * q);
              glow = soft + (q * q - soft) * comet;
              if (full !== 1) glow **= full;
              band = Math.min(1, glow * crisp);
            }
            if (spokes > 0 && known) {
              glow *= hollow;
              band *= hollow;
            }
            const lit = 1 - depth + depth * band;
            let p = tint * (base + arm - shift - move + counted) + slid + hue; // (Shift slides the bands, not their colours.)
            if (blocky > 0.001) {
              // In blocks: which block of its band this light is in, counted from the first band
              // on, is its colour. A block is centred on the band's peak, so with one block to a
              // band each band is one colour to its edges. Across a seam the count is eased from
              // the one block to the next.
              const u = phase * blockN + 0.5;
              let block = Math.floor(u);
              const into = u - block;
              if (seam > 1e-4) {
                if (into > 1 - seam) {
                  const k = (into - 1 + seam) / (2 * seam);
                  block += k * k * (3 - 2 * k);
                } else if (into < seam) {
                  const k = (into + seam) / (2 * seam);
                  block += k * k * (3 - 2 * k) - 1;
                }
              }
              let turn = tint * (block / blockN + counted) + slid + hue - p;
              turn -= Math.round(turn); // the short way round the colours
              p += turn * blocky;
            }
            p -= Math.floor(p);
            if (steps > 0.001) p += steps * (Math.floor(p * shades) / shades - p);
            const j = (Math.min(255, p * 256) | 0) * 3;
            let cr = loopLut[j];
            let cg = loopLut[j + 1];
            let cb = loopLut[j + 2];
            if (heat > 0.001) {
              const h = ((clamp01(cool + (1 - cool) * glow) * 255) | 0) * 3;
              cr += (rampLut[h] - cr) * heat;
              cg += (rampLut[h + 1] - cg) * heat;
              cb += (rampLut[h + 2] - cb) * heat;
            }
            const lum = level * lit * dip * part * (1 - middle * 0.75 * (1 - inner));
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
      pic[o] = r;
      pic[o + 1] = gr;
      pic[o + 2] = b;
    }

    // ---- liquid ----
    //
    // The bands are held in the shape like liquid in a glass. Its surface is a pendulum each way
    // across, set rocking now and then; a light is under it or not by how much of the shape lies
    // below that light (shape.js's `fill`), so half full is half the lights whatever the shape.
    if (liquid > 0.01 && !dark) {
      const S = shape;
      const step = Math.min(0.05, dt);
      const slosh = g[G.slosh];
      pond.due -= step;
      if (pond.due <= 0) {
        pond.vx += (hash(pond.n, 1, 33) * 2 - 1) * 1.1 * slosh;
        pond.vz += (hash(pond.n, 2, 33) * 2 - 1) * 1.1 * slosh;
        pond.due = 1.2 + 2.8 * hash(pond.n, 3, 33);
        pond.n++;
      }
      pond.vx += (-14 * pond.x - 0.9 * pond.vx) * step;
      pond.vz += (-11 * pond.z - 0.9 * pond.vz) * step;
      pond.x += pond.vx * step;
      pond.z += pond.vz * step;
      const beat = fract(acc.tide);
      const swell = beat < 0.6 ? smooth(0, 0.6, beat) : beat < 0.72 ? 1 : 1 - smooth(0.72, 1, beat);
      const tide = g[G.tide];
      const top = g[G.brim] * (1 - tide + tide * swell) * 1.08 - 0.03;
      const foam = g[G.foam] * liquid;
      const chop = 0.01 + 0.03 * slosh;
      for (const i of L.lit) {
        const across = S.out[i] * Math.cos(S.ang[i]);
        const through = L.flat ? 0 : S.out[i] * Math.sin(S.ang[i]);
        const under = top + pond.x * across + pond.z * through + chop * Math.sin(S.ang[i] * 2 + acc.ripple) * S.out[i] - S.fill[i];
        const o = i * 3;
        const wet = 1 - liquid * (1 - smooth(-0.015, 0.015, under));
        const line = under > -0.015 ? foam * Math.exp(-Math.max(0, under) * 26) * smooth(-0.015, 0, under) : 0;
        pic[o] = pic[o] * wet + line;
        pic[o + 1] = pic[o + 1] * wet + line;
        pic[o + 2] = pic[o + 2] * wet + line;
      }
    }

    // ---- rollers ----
    //
    // Marbles: each rolls along a string as a bead on a wire would, pulled down the slope, slowed
    // by drag, knocking into the others, bouncing off the ends. One that comes to rest fades and
    // is lifted back to the top (or, with no gravity to roll it, is flicked on its way again).
    const lit3 = (i, w, j, white) => {
      let p = hueBase + j * g[G.rollHue] * 0.618;
      p -= Math.floor(p);
      const q = (Math.min(255, p * 256) | 0) * 3;
      let cr = loopLut[q];
      let cg = loopLut[q + 1];
      let cb = loopLut[q + 2];
      if (heat > 0.001) {
        const hot = ((clamp01(0.3 + 0.7 * w) * 255) | 0) * 3;
        cr += (rampLut[hot] - cr) * heat;
        cg += (rampLut[hot + 1] - cg) * heat;
        cb += (rampLut[hot + 2] - cb) * heat;
      }
      const o = i * 3;
      const add = white * w * w;
      if (cr * w + add > pic[o]) pic[o] = cr * w + add;
      if (cg * w + add > pic[o + 1]) pic[o + 1] = cg * w + add;
      if (cb * w + add > pic[o + 2]) pic[o + 2] = cb * w + add;
    };
    if (rolling > 0.01) {
      tracks ||= startTracks();
      if (tracks.length) {
        marbles ||= Array.from({ length: MARBLES }, (_, j) => {
          const t = tracks[j % tracks.length];
          // (`rough`: each runs a little more or less freely than the next, so the same hump stops one and not another.)
          const at = hash(j, 1, 51) * (t.size - 1) * t.gap;
          return { t, at, v: 0, still: 0, stuck: false, lo: at, hi: at, shine: 1, go: 0, rough: 0.6 + 0.8 * hash(j, 2, 51) };
        });
        const count = Math.min(MARBLES, Math.ceil(rolling));
        const pull = g[G.pull] * GRAVITY;
        const push = g[G.push] * 0.8;
        const slow = g[G.drag] * 2.4;
        const size = g[G.marbleSize];
        const white = g[G.core];
        const steps = 3;
        const h = Math.min(0.06, dt) / steps;
        for (let sub = 0; sub < steps; sub++) {
          for (let j = 0; j < count; j++) {
            const m = marbles[j];
            const t = m.t;
            const end = (t.size - 1) * t.gap;
            const k = Math.min(t.size - 2, Math.max(0, Math.floor(m.at / t.gap)));
            const slope = Math.max(-1, Math.min(1, (t.y[k + 1] - t.y[k]) / t.gap));
            m.v += (-pull * slope + push) * h;
            m.v *= Math.exp(-slow * m.rough * h);
            m.at += m.v * h;
            // Off the end: one being pushed that way comes round again at the other end; any
            // other bounces back.
            if (m.at < 0) {
              if (push < -0.05) m.at += end;
              else {
                m.at = -m.at;
                m.v = -m.v * 0.8;
              }
            } else if (m.at > end) {
              if (push > 0.05) m.at -= end;
              else {
                m.at = 2 * end - m.at;
                m.v = -m.v * 0.8;
              }
            }
            m.at = Math.min(end, Math.max(0, m.at));
          }
          // Two on the same string that meet swap speeds, as equal balls do.
          for (let a = 0; a < count; a++) {
            for (let b = a + 1; b < count; b++) {
              const A = marbles[a];
              const B = marbles[b];
              if (A.t !== B.t) continue;
              const apart = B.at - A.at;
              if (Math.abs(apart) < size * A.t.gap * 0.6 && (B.v - A.v) * apart < 0) [A.v, B.v] = [B.v, A.v];
            }
          }
        }
        const real = Math.min(0.1, dt);
        for (let j = 0; j < count; j++) {
          const m = marbles[j];
          const t = m.t;
          // Got nowhere for a while (rocking in a dip, or run out of puff): fade, and start again.
          m.still += real;
          m.lo = Math.min(m.lo, m.at);
          m.hi = Math.max(m.hi, m.at);
          if (m.still > 2.2 && !m.stuck) {
            m.stuck = m.hi - m.lo < 6 * t.gap;
            m.still = 0;
            m.lo = m.hi = m.at;
          }
          if (m.stuck) {
            m.shine -= real * 2.5;
            if (m.shine <= 0) {
              m.go++;
              if (pull > 0.15) {
                m.at = t.high[Math.floor(hash(j, m.go, 53) * t.high.length)] * t.gap;
                m.v = (hash(j, m.go, 54) - 0.5) * 0.3;
              } else m.v = (hash(j, m.go, 54) < 0.5 ? -1 : 1) * (0.5 + hash(j, m.go, 55));
              m.still = 0;
              m.stuck = false;
              m.lo = m.hi = m.at;
            }
          } else m.shine = Math.min(1, m.shine + real * 3);
          const shine = Math.max(0, m.shine) * Math.min(1, rolling - j);
          if (shine < 0.01) continue;
          const mid = m.at / t.gap;
          for (let k = Math.max(0, Math.ceil(mid - size)); k <= Math.min(t.size - 1, Math.floor(mid + size)); k++) {
            const w = (1 - Math.abs(k - mid) / size) ** 2 * shine;
            if (w > 0.004) lit3(t.first + k, w, j, white);
          }
        }
      }
    }
    // Drops: each lands on a light near the top and runs down the shape from light to light,
    // whichever neighbour is the steepest way down, gathering speed; at the bottom it pools,
    // glows a moment, and another lands.
    if (dripping > 0.01 && L.lit.length > 8) {
      const S = shape;
      if (!tops) {
        const byHeight = [...L.lit].sort((a, b) => L.y[b] - L.y[a]);
        tops = byHeight.slice(0, Math.max(1, Math.ceil(byHeight.length * 0.3)));
      }
      drops ||= Array.from({ length: DROPS }, (_, j) => ({ at: -1, to: -1, part: 0, v: 0, gap: 1, pool: 0, air: false, wait: hash(j, 0, 61) * 2.5, go: 0 }));
      const rate = g[G.dripRate];
      const white = g[G.core];
      const real = Math.min(0.1, dt);
      // From the low point of a swag a drop falls off, onto the nearest light below it if there is one.
      const below = (i, j, go) => {
        let best = -1;
        let nearest = 0.9;
        for (const to of L.lit) {
          const fall = L.y[i] - L.y[to];
          if (fall < 0.04) continue;
          const d = (Math.hypot(L.x[to] - L.x[i], L.z[to] - L.z[i]) * 1.6 + fall) * (0.6 + 0.8 * hash(to, j, go)); // (not always the same way down)
          if (d < nearest) {
            nearest = d;
            best = to;
          }
        }
        return best;
      };
      const lower = (i, j, go) => {
        let best = -1;
        let steepest = 0.12;
        for (let k = 0; k < NEAR; k++) {
          const to = S.near[i * NEAR + k];
          if (to < 0) break;
          const fall = L.y[i] - L.y[to];
          if (fall < 0.012) continue;
          const steep = (fall / (S.gap[i * NEAR + k] || 0.05)) * (0.75 + 0.5 * hash(to, j, go));
          if (steep > steepest) {
            steepest = steep;
            best = k;
          }
        }
        return best;
      };
      for (let j = 0; j < Math.min(DROPS, Math.ceil(dripping)); j++) {
        const d = drops[j];
        const shine = Math.min(1, dripping - j);
        if (d.at < 0) {
          d.wait -= real * rate;
          if (d.wait > 0) continue;
          d.go++;
          d.at = tops[Math.floor(hash(j, d.go, 62) * tops.length)];
          d.to = -1;
          d.part = 0;
          d.v = 0.25;
          d.pool = 0;
        }
        if (d.pool > 0) {
          // Pooled at the bottom: a glow that dies away.
          d.pool -= real * 1.3;
          if (d.pool <= 0) {
            d.at = -1;
            d.wait = 0.2 + 1.6 * hash(j, d.go, 63);
            continue;
          }
          lit3(d.at, d.pool * shine, j, white);
          continue;
        }
        if (d.to < 0) {
          const k = lower(d.at, j, d.go);
          d.air = k < 0;
          if (k < 0) {
            const to = below(d.at, j, d.go);
            if (to < 0) {
              d.pool = 1;
              continue;
            }
            d.to = to;
            d.gap = Math.max(0.02, Math.hypot(L.x[to] - L.x[d.at], L.y[to] - L.y[d.at], L.z[to] - L.z[d.at]));
            d.v = Math.max(d.v, 1);
          } else {
            d.to = S.near[d.at * NEAR + k];
            d.gap = Math.max(0.02, S.gap[d.at * NEAR + k] || 0.05);
          }
          d.part = 0;
        }
        d.v = Math.min(2.2, d.v + (d.air ? 3 : 1.4) * real);
        d.part += (d.v * rate * real) / d.gap;
        // Running along, it is shared between the light it is leaving and the one it is coming
        // to; falling through the air it leaves the one, is nowhere, and lands on the other.
        const part = Math.min(1, d.part);
        lit3(d.at, (d.air ? Math.max(0, 1 - part * 4) : 1 - part) * shine, j, white);
        lit3(d.to, (d.air ? Math.max(0, part * 4 - 3) : part) * shine, j, white);
        if (d.part >= 1) {
          d.at = d.to;
          d.to = -1;
          if (d.air) d.v *= 0.5; // (a landing slows it)
        }
      }
    }

    // ---- flow ----
    //
    // A block of space that remembers. Each frame it takes its colour from a little way off (so
    // everything in it streams, swirls or rises) and fades. The bands are poured into it where
    // the lights are; the sparks, below, where they themselves are, lights there or not.
    const flowing = smear > 0.01;
    if (flowing) {
      flow ||= startFlow();
      const lasts = Math.max(0.15, g[G.trail] ** 2 * 3);
      const step = Math.min(0.1, dt);
      const zoom = Math.exp(-g[G.zoom] * step);
      const swirl = g[G.swirl] * step;
      const updraft = g[G.updraft] * step;
      const curl = g[G.curl] * step;
      const ft = acc.flow * 0.12;
      flow.grid.step((x, y, z, src) => {
        let px = x * zoom;
        let py = y * zoom;
        let pz = z * zoom;
        if (swirl) {
          const a = swirl / ((L.flat ? Math.hypot(px, py) : Math.hypot(px, pz)) + 0.35);
          const c = Math.cos(a);
          const s = Math.sin(a);
          if (L.flat) [px, py] = [px * c - py * s, px * s + py * c];
          else [px, pz] = [px * c - pz * s, px * s + pz * c];
        }
        py -= updraft;
        if (curl > 1e-5) {
          px += noise(y * 1.3 + 3, z * 1.3 + ft, ft) * curl;
          py += noise(z * 1.3 + 8, x * 1.3 - ft, ft + 5) * curl;
          pz += noise(x * 1.3 + 1, y * 1.3 + ft, ft + 9) * curl * L.depth;
        }
        src[0] = px;
        src[1] = py;
        src[2] = pz;
      }, Math.exp(-f.real / lasts));
      if (!dark || rolling > 0.01 || dripping > 0.01) {
        // A thin beam pours in as much light as a whole picture would, so that what flows is
        // about as bright whichever it is fed by.
        let lit = 0;
        for (const i of L.lit) lit += Math.max(pic[i * 3], pic[i * 3 + 1], pic[i * 3 + 2]);
        flow.lit += (lit / (L.lit.length || 1) - flow.lit) * Math.min(1, f.real * 2);
        const feed = ((f.real / lasts) * flow.gain) / (flow.lit + 0.03);
        for (const i of L.lit) {
          const o = i * 3;
          if (pic[o] + pic[o + 1] + pic[o + 2] < 0.02) continue;
          const w = feed * flow.give[i];
          flow.grid.splat(L.x[i], L.y[i], L.z[i], flow.radius, pic[o] * w, pic[o + 1] * w, pic[o + 2] * w);
        }
      }
    }

    // ---- sparks ----
    //
    // Where each spark is comes from the clock and its own fixed numbers alone: it starts somewhere
    // (at a place of its own among the lights, or at the source), may be thrown and fall back in
    // an arc, drifts up or down, circles the middle and roams. A thrown spark lives for a while,
    // fades, and starts again.
    if (many > 0.01) {
      const ball = g[G.moteSize] * f.size;
      const reachOf = (ball * 2) ** 2;
      const pour = flowing ? POUR * f.real : 0;
      const spread = g[G.spread];
      const sourceY = g[G.sourceY];
      const fling = g[G.fling];
      const aim = g[G.aim];
      const weight = g[G.weight];
      const wander = g[G.wander] * 0.6;
      const blink = g[G.blink];
      const moteHue = g[G.moteHue] * 0.618;
      const whiten = g[G.core];
      const fades = Math.min(1, (fling + weight * life) * 1.5); // sparks that go nowhere need not die
      const lit = L.lit;
      const source = middleAt(sourceY);
      for (let k = 0; k < Math.min(MOTES, Math.ceil(many)); k++) {
        const h = lot[k];
        const turnNo = acc.life + lifeAt[k] + h[1] * (1 - sync);
        const go = Math.floor(turnNo);
        const u = turnNo - go;
        const age = u * life;
        // Where it starts: the source; or, for a burst, wherever this burst is; or its own place.
        let x = source[0];
        let y = sourceY;
        let z = source[1];
        if (sync > 0.001 && lit.length) {
          const at = lit[Math.floor(hash(go, 1, 7) * lit.length)];
          x += (L.x[at] - x) * sync;
          y += (L.y[at] - y) * sync;
          z += (L.z[at] - z) * sync;
        }
        const home = homes[k];
        x += (home[0] - x) * spread;
        y += (home[1] - y) * spread;
        z += (home[2] - z) * spread;
        // Drifting up or down, coming round again at the far side.
        y += fallAt[k];
        y = ((((y + 1.35) % 2.7) + 2.7) % 2.7) - 1.35;
        // Thrown, slowing as it goes, and pulled down.
        if (fling > 0.001 || weight > 0.001) {
          const t = thrownAt[k];
          const tx = t[0] * (1 - aim);
          const ty = t[1] * (1 - aim) + aim;
          const tz = t[2] * (1 - aim);
          const len = Math.hypot(tx, ty, tz) || 1;
          const far = ((fling * (1 - Math.exp(-0.6 * age))) / 0.6) * (0.6 + 0.8 * h[6]) / len;
          x += tx * far;
          y += ty * far - (weight * age * age) / 2;
          z += tz * far;
        }
        if (wander > 0.001) {
          const t = acc.wander + k * 31;
          x += noise(t, k) * wander;
          y += noise(t, k + 40) * wander;
          z += noise(t, k + 80) * wander * L.depth;
        }
        const round = orbitAt[k] * TAU;
        if (round) {
          const c = Math.cos(round);
          const s = Math.sin(round);
          if (L.flat) [x, y] = [x * c - y * s, x * s + y * c];
          else [x, z] = [x * c - z * s, x * s + z * c];
        }
        let shine = Math.min(1, many - k);
        shine *= 1 - fades * (1 - smooth(0, 0.1, u) * (1 - smooth(0.65, 1, u)));
        if (blink > 0.001) shine *= 1 - blink * (1 - Math.max(0, Math.sin(acc.blink * (0.9 + (k % 5) * 0.17) + k * 1.9)) ** 3);
        if (shine < 0.01) continue;
        let p = hueBase + k * moteHue + sync * hash(go, 9, 7);
        p -= Math.floor(p);
        const j = (Math.min(255, p * 256) | 0) * 3;
        let cr = loopLut[j];
        let cg = loopLut[j + 1];
        let cb = loopLut[j + 2];
        if (heat > 0.001) {
          const hot = ((clamp01(0.3 + 0.7 * shine) * 255) | 0) * 3;
          cr += (rampLut[hot] - cr) * heat;
          cg += (rampLut[hot + 1] - cg) * heat;
          cb += (rampLut[hot + 2] - cb) * heat;
        }
        for (let m = 0; m < lit.length; m++) {
          const i = lit[m];
          const d = (L.x[i] - x) ** 2 + (L.y[i] - y) ** 2 + (L.z[i] - z) ** 2;
          if (d >= reachOf) continue;
          const w = (1 - d / reachOf) ** 2 * shine;
          const white = whiten * w * w;
          const o = i * 3;
          if (cr * w + white > pic[o]) pic[o] = cr * w + white;
          if (cg * w + white > pic[o + 1]) pic[o + 1] = cg * w + white;
          if (cb * w + white > pic[o + 2]) pic[o + 2] = cb * w + white;
        }
        // Into the flow it goes as colour dropped in the water, whether a light is near or not.
        if (pour) flow.grid.splat(x, y, z, ball, cr * shine * pour, cg * shine * pour, cb * shine * pour);
      }
    }
    if (flowing) flow.grid.show(flowed); // (lights whose place is not known get nothing from it)

    // What stays put: the picture and its afterglow. What flows is laid over it.
    for (let o = 0; o < pic.length; o++) {
      const still = (glow[o] = Math.max(pic[o], glow[o] * keep));
      buf[o] = flowing ? still * (1 - smear) + flowed.out[o] * smear : still;
    }
  };
}

// ---- the map ----
//
// Each preset is a point in a space with one direction per gene. The map is that space squashed
// flat so that presets with similar genes lie near each other, as far as two directions allow.

// Genes that change what kind of pattern it is count for more than ones that only tune it.
const WEIGH = {
  sizing: 0.001, // (nothing to see in it, so it has no say in what is like what)
  arms: 2, scatter: 2, along: 1.6, span: 1.3, warp: 1.6, copies: 1.5, swing: 1.6, width: 1.5, depth: 1.5, pick: 2, heat: 1.5, tail: 1.3, steps: 1.3,
  climb: 1.5, skin: 1.5, motes: 2.5, smear: 2.5, level: 1.5, sync: 1.5, own: 1.5, liquid: 2.5, marbles: 2.5, drips: 2.5, blocks: 1.5,
};

// Where each of `list` (things with `.genes`) goes on the map: [[x, y], ...], each 0..1.
export const MAP_TALL = 1.4; // the map is taller than it is wide: across it runs 0..1, down it 0..MAP_TALL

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
    for (const p of at) p[k] = (0.1 + (0.8 * (p[k] - lo)) / (hi - lo || 1)) * (k ? MAP_TALL : 1);
  }
  const ROOM = [0.15, 0.078];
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
      p[0] = Math.min(0.91, Math.max(0.09, p[0]));
      p[1] = Math.min(MAP_TALL - 0.07, Math.max(0.04, p[1]));
    }
  }
  return at;
}

// What the spot (x, y) on the map is made of: [{ at, share }], the nearest three points at most,
// each counting for more the nearer it is, and for nothing by the time a fourth is as near.
export function blendAt(points, x, y) {
  const near = points.map((p, at) => ({ at, d: Math.hypot(p[0] - x, p[1] - y) })).sort((a, b) => a.d - b.d);
  if (near.length < 2 || near[0].d < 0.03) return [{ at: near[0].at, share: 1 }];
  const reach = near[3] ? near[3].d : near[near.length - 1].d * 1.6;
  const parts = near.slice(0, 3).map((p) => ({ at: p.at, share: ((reach - p.d) / (reach * p.d)) ** 2 })).filter((p) => p.share > 0);
  let total = parts.reduce((s, p) => s + p.share, 0);
  const kept = parts.filter((p) => p.share / total > 0.02);
  total = kept.reduce((s, p) => s + p.share, 0);
  return kept.map((p) => ({ at: p.at, share: p.share / total }));
}

// A pattern is { genes: [...], mix: [[palette id, share], ...] }.

// Which part each dial belongs to, if it is no use without that part.
export const ONLY = {};
const SWITCHES = ['level', 'core', 'trail', 'sparkle', 'cycle', 'hue', 'heat', 'motes', 'smear', 'liquid', 'marbles', 'drips', 'rollHue'];
const ROLLERS = { marbleSize: 'marbles', pull: 'marbles', push: 'marbles', drag: 'marbles', dripRate: 'drips' };
for (const gene of GENES) {
  if (SWITCHES.includes(gene.id)) continue;
  ONLY[gene.id] = ROLLERS[gene.id] || (['sparks', 'flow', 'liquid'].includes(gene.group) ? gene.group : 'bands');
}
const val = (p, id) => p.genes[G[id]] ?? USUAL[G[id]];
// How much of each part a pattern has: none of it, and its dials for that part mean nothing.
export const has = (p) => {
  const marbles = Math.min(1, val(p, 'marbles') * 30);
  const drips = Math.min(1, val(p, 'drips') * 30);
  return {
    bands: Math.min(1, val(p, 'level') * 5), sparks: Math.min(1, val(p, 'motes') * 30), flow: Math.min(1, val(p, 'smear') * 5),
    liquid: Math.min(1, val(p, 'liquid') * 5) * Math.min(1, val(p, 'level') * 5), marbles, drips, rollers: Math.max(marbles, drips),
  };
};

// Several patterns stirred together: [[pattern, share], ...], the shares adding up to 1.
//
// A part that one pattern has switched off (no bands, no sparks, no flow) has no say in how that
// part is set: turning a lighthouse into fireflies, the beam fades as it is rather than changing
// shape on its way out.
export function stir(parts) {
  const say = parts.map(([p]) => has(p));
  const genes = GENES.map((gene) => {
    const part = ONLY[gene.id];
    let sum = 0;
    let total = 0;
    parts.forEach(([p, share], k) => {
      const w = share * (part ? say[k][part] + 1e-4 : 1);
      sum += (p.genes[gene.at] ?? gene.usual) * w;
      total += w;
    });
    return total > 0 ? sum / total : gene.usual;
  });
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

// ---- drifting ----
//
// A walk over the map that goes on by itself: every so often, on to a pattern nearby that has not
// just been visited. Which one is settled by `seed` and the time alone, so the phone and the
// computer playing the lights (player.js) take the very same walk without having to keep in touch,
// and the walk goes on with the phone asleep.

export const DRIFT_S = 9; // seconds to turn into the next pattern, and as long again resting there

// points: [{ at: [x, y], genes, mix }]. from: { x, y, genes, mix }, where the walk sets out from.
// Returns a function of the seconds since it set out, giving the pattern then, and:
//   x, y       where that is on the map
//   to, share  the point being turned into, and how far that has got (0..1)
//   from, fromAt, into   what this leg set out from, where, and how many seconds ago
export function makeWalk(points, from, seed) {
  const legs = [];
  const been = [];
  const extend = () => {
    const s = legs.length;
    const here = s ? points[legs[s - 1].to] : null;
    const at = here ? here.at : [from.x, from.y];
    const near = points.map((p, k) => ({ k, d: Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) }))
      .filter((p) => p.d > 0.02 && !been.includes(p.k)).sort((a, b) => a.d - b.d).slice(0, 6);
    const to = near.length ? near[Math.floor(hash(seed, s, 77) * near.length)].k : s ? legs[s - 1].to : 0;
    been.push(to);
    if (been.length > Math.min(12, points.length - 7)) been.shift();
    legs.push({ to, from: here || from, at });
  };
  return (seconds) => {
    const n = Math.max(0, Math.floor(seconds / (DRIFT_S * 2)));
    while (legs.length <= n) extend();
    const leg = legs[n];
    const into = Math.max(0, seconds - n * DRIFT_S * 2);
    const k = Math.min(1, into / DRIFT_S);
    const share = k * k * (3 - 2 * k);
    const to = points[leg.to];
    return {
      ...stir([[leg.from, 1 - share], [to, share]]),
      x: leg.at[0] + (to.at[0] - leg.at[0]) * share, y: leg.at[1] + (to.at[1] - leg.at[1]) * share,
      to: leg.to, share, from: leg.from, fromAt: leg.at, into,
    };
  };
}
