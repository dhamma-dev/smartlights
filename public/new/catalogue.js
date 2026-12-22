// Every pattern once, by what you see: the list the new app shows, and the server picks from when
// it plays through patterns by itself. The patterns themselves are in fx-library.js (each a
// program of its own) and fx-morph.js (one program with many dials, set differently for each).
// Where a pattern is in both, the one with dials is listed, so that it can be adjusted and blended.
//
//   PATTERNS   [{ id, name, group, about, effect, genes, mix, flashes, calm }]
//   lookOf(pattern)    -> a "look": all that is needed to play it (see tidy() in home.js)
//   ownOf(look)        -> the one control that belongs to it: { gene, name, low, high, from, to }
//   dialsOf(look)      -> the dials it uses
//   nameFor(effect, genes)  -> the pattern an older page is playing

import { EFFECTS } from '../fx-library.js';
import { GENES, PRESETS, genome } from '../fx-morph.js';

export const GROUPS = [
  { id: 'tree', name: 'Whole tree' },
  { id: 'calm', name: 'Calm' },
  { id: 'plain', name: 'Plain light' },
  { id: 'beams', name: 'Beams and waves' },
  { id: 'weather', name: 'Fire and weather' },
  { id: 'swirls', name: 'Swirls' },
  { id: 'move', name: 'Things that move' },
  { id: 'sparkle', name: 'Sparkle' },
  { id: 'wire', name: 'Along the wire' },
];
const LISTED = {
  tree: 'Quarters, Barber pole, Colour wheel, Rising layers, Four colours, Winding band, Sinking layers, Candy cane, Candy wrap, Rainbow, Rainbow tide, Spin, Rise, Blocks',
  calm: 'Breathe, Northern lights, Lava in a glass, Aurora, Sky, Nebula, Underwater, Tide, Lanterns, Fireflies, Glow-worms, Lava lamp, Heart, Sun',
  plain: 'Warm white, Candlelight, One colour, Two colours',
  beams: 'Lighthouse, Slice, Scanner, Searchlights, Prism, Helix beam, Smoking beacon, Pulse, Wipe, Rings, Tunnel, Ripples, Skin ripples',
  weather: 'Fire, Snow globe, Comet rain, Embers, Firestorm, Snow, Snowfall, Storm, Meteors, Rain on the tree, Digital rain, Sparkler, Fireworks',
  swirls: 'Vortex, Galaxy, Whirlpool, Warp drive, Maelstrom, Smoke, Ink, Plasma, Kaleidoscope, Interference, Hyperspace, Orbits',
  move: 'Marble run, Roller coaster, Pinball, Marbles in smoke, Dripping gold, Fountain, Bouncing balls, Bounce, Swarm, Grow, Fill up, Ribbon',
  sparkle: 'Fairy lights, Twinkle, Confetti, Glitter, Starfield, Fairy dust, Beads, Frost',
  wire: 'Chase, Snake, Stripes, Marquee, Strings, Juggle, Stack, Trace',
};
// What the patterns that are only settings of the dials look like (the others say so themselves).
const ABOUT = {
  Quarters: 'The tree in four quarters, two colours in turn, slowly going round.',
  'Four colours': 'Four quarters, each a colour of its own, the colours slowly changing.',
  'Colour wheel': 'The whole rainbow once round the tree, turning.',
  'Rising layers': 'Broad layers of colour climbing from the ground to the top.',
  'Sinking layers': 'Soft layers of warm colour sinking slowly down.',
  'Barber pole': 'Two colours wound round the tree, always climbing.',
  'Winding band': 'One broad band of light winding its way up and round.',
  'Candy wrap': 'Red and white stripes following the shape of the tree.',
  'Rainbow tide': 'A rainbow that fills the tree, sloshes, and drains again.',
  Rings: 'Thin rings of light climbing, one after another.',
  'Helix beam': 'A beam that winds up the tree like a spiral stair.',
  Firestorm: 'Fire caught in a wind, twisting as it climbs.',
  'Comet rain': 'Comets falling, each with a long tail.',
  Tide: 'Deep blue water washing slowly in and out.',
  'Northern lights': 'Curtains of green and violet drifting across.',
  Prism: 'Sheets of pure colour crossing from every side.',
  'Glow-worms': 'Soft lights creeping along the branches.',
  'Snow globe': 'White flakes whirling in cold blue air.',
  'Smoking beacon': 'A turning beam that leaves smoke behind it.',
  Maelstrom: 'Arms of colour dragged round and down.',
  'Fairy dust': 'Coloured bulbs with bright motes drifting between them.',
  'Lava in a glass': 'Warm liquid, half filling the tree, slowly rocking.',
  'Marble run': 'Bright marbles rolling down and round the branches.',
  'Roller coaster': 'Trains of light climbing, then rushing down.',
  Pinball: 'Balls of colour shot from side to side.',
  'Rain on the tree': 'Drops running down over the dark branches.',
  'Dripping gold': 'Thick gold running slowly down.',
  'Marbles in smoke': 'Marbles rolling through drifting coloured smoke.',
  Sparkler: 'A sparkler held inside the tree, throwing off gold.',
  'Lava lamp': 'Slow warm blobs, rising and merging.',
};
// Steady light is a pattern too: the dials with everything that moves turned off, in one's own colours.
const still = (id, name, about, some, mix) => ({ id, name, about, effect: 'morph', genes: genome({ speed: 0, tint: 0, ...some }), mix });
const PLAIN = [
  still('plain-warm', 'Warm white', 'A plain, steady, warm light.', {}, [['#ffa552', 1]]),
  still('plain-candle', 'Candlelight', 'Warm light with a gentle flicker, no two alike.', { scatter: 1, speed: 0.35, depth: 0.42, width: 0.8 }, [['#ff8a2e', 1]]),
  still('plain-one', 'One colour', 'Every light the same. Pick the colour under Adjust.', {}, [['#ff2d1a', 1]]),
  still('plain-two', 'Two colours', 'Two colours, light by light along the wire.', { pick: 1, steps: 1 }, [['#ff1a1a-#12b83a', 1]]),
];
// More than about three flashes a second over much of the tree, as measured by tools/check-catalogue.mjs.
// These are marked, and never come up by themselves.
export const FLASHES = ['m-theater', 'storm'];
const CALM = ['tree', 'calm', 'plain'];

const entry = (name) => {
  const plain = PLAIN.find((p) => p.name === name);
  if (plain) return plain;
  const p = PRESETS.find((q) => q.name === name);
  const e = EFFECTS.find((q) => (p ? q.id === p.from : q.name === name && !['words', 'music'].includes(q.group)));
  const about = ABOUT[name] || e?.about || '';
  return p ? { id: `m-${p.id}`, name, about, effect: 'morph', genes: p.genes, mix: p.mix } : { id: e.id, name, about, effect: e.id, genes: null, mix: null };
};
export const PATTERNS = Object.entries(LISTED).flatMap(([group, names]) => names.split(', ').map((name) => {
  const p = entry(name);
  return { ...p, genes: p.genes && Array.from(p.genes, (v) => Math.round(v * 1000) / 1000), group, flashes: FLASHES.includes(p.id), calm: CALM.includes(group) };
}));
export const byId = new Map(PATTERNS.map((p) => [p.id, p]));

// Ways to move words, and to show music: listed apart, under Create.
export const WORDS = EFFECTS.filter((e) => e.group === 'words').map((e) => ({ id: e.id, name: e.name === 'Marquee' ? 'Scrolling words' : e.name, about: e.about, effect: e.id, group: 'words' }));
export const MUSIC = EFFECTS.filter((e) => e.group === 'music').map((e) => ({ id: e.id, name: e.name, about: e.about, effect: e.id, group: 'music' }));
for (const p of [...WORDS, ...MUSIC]) byId.set(p.id, p);

export const lookOf = (p, more = {}) => ({
  pattern: p.id, name: p.name, effect: p.effect, genes: p.genes ? [...p.genes] : null, mix: p.mix ? p.mix.map((m) => [...m]) : null,
  palette: 'own', speed: 1, size: 1, ...more,
});

// ---- finding one ----

const ALSO = {
  tree: 'whole full stripes bands', calm: 'slow quiet gentle relaxing evening', plain: 'steady solid still white light normal ordinary', beams: 'line sweep wave light',
  weather: 'fire flame snow rain storm winter cold', swirls: 'spiral swirl twist turn spin', move: 'balls marbles run roll', sparkle: 'twinkle glitter stars christmas', wire: 'string along chase run',
};
export function search(text, extra = []) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = (p) => `${p.name} ${p.about || ''} ${GROUPS.find((g) => g.id === p.group)?.name || ''} ${ALSO[p.group] || ''}`.toLowerCase();
  const hits = [...extra, ...PATTERNS].filter((p) => words.every((w) => hay(p).includes(w)));
  const by = (p) => (p.name.toLowerCase().startsWith(words[0]) ? 0 : p.name.toLowerCase().includes(words[0]) ? 1 : 2);
  return hits.sort((a, b) => by(a) - by(b));
}

// ---- its own control ----

const AT = Object.fromEntries(GENES.map((g) => [g.id, g]));
const OWN = {
  'm-quarters': ['edge', 'Edges', 'Soft', 'Crisp', 0, 1], 'm-fourcolours': ['edge', 'Edges', 'Soft', 'Crisp', 0, 1],
  'm-barber': ['twist', 'Twist', 'Upright', 'Tightly wound', 0, 2.5], 'm-winding': ['width', 'Band', 'Thin', 'Broad', 0.1, 0.9],
  'm-wheel': ['arms', 'Rainbows', 'One', 'Three', 1, 3, 1], 'm-layers': ['y', 'Layers', 'Few and broad', 'Many and thin', 0.6, 2.4], 'm-sinking': ['y', 'Layers', 'Few and broad', 'Many and thin', 0.6, 2.4],
  'm-candy': ['twist', 'Twist', 'Upright', 'Tightly wound', 0, 2.5], 'm-candywrap': ['y', 'Stripes', 'Steep', 'Level', 0, 2.4], 'm-rainbow': ['x', 'Bands', 'Broad', 'Narrow', 0.1, 1.2],
  'm-rise': ['y', 'Bands', 'Broad', 'Narrow', 0.15, 1.6], 'm-spin': ['twist', 'Twist', 'Upright', 'Tightly wound', 0, 1.6], 'm-rainbowtide': ['slosh', 'Slosh', 'Still', 'Wild', 0, 1],
  'm-breathe': ['depth', 'Breath', 'Shallow', 'Deep', 0.2, 1], 'm-northern': ['width', 'Curtains', 'Thin', 'Full', 0.2, 1], 'm-lavaglass': ['brim', 'Filled', 'A little', 'To the top', 0.2, 0.95],
  'm-sky': ['y', 'Colours', 'One at a time', 'All at once', 0.05, 0.8], 'm-nebula': ['depth', 'Dark between', 'None', 'Deep', 0.2, 1], 'm-caustics': ['width', 'Light', 'Fine threads', 'Broad', 0.1, 0.6],
  'm-tide': ['swing', 'Water', 'Flowing', 'To and fro', 0, 1], 'm-lanterns': ['motes', 'Lanterns', 'A few', 'Many', 0.04, 0.4], 'm-fireflies': ['motes', 'Fireflies', 'A few', 'Many', 0.05, 0.9],
  'm-glowworms': ['trail', 'Glow', 'Short', 'Lingering', 0, 0.9], 'm-lavalamp': ['moteSize', 'Blobs', 'Small', 'Large', 0.15, 0.6], 'm-heart': ['depth', 'Beat', 'Faint', 'Strong', 0.2, 1],
  'plain-warm': ['sparkle', 'Glints', 'None', 'Many', 0, 0.5], 'plain-candle': ['depth', 'Flicker', 'Hardly any', 'Lively', 0.05, 0.9], 'plain-one': ['sparkle', 'Glints', 'None', 'Many', 0, 0.5], 'plain-two': ['swap', 'Trade places', 'Never', 'Often', 0, 0.5],
  'm-lighthouse': ['width', 'Beam', 'Thin', 'Wide', 0.04, 0.6], 'm-slice': ['width', 'Slice', 'Thin', 'Thick', 0.04, 0.6], 'm-scanner': ['width', 'Beams', 'Thin', 'Wide', 0.03, 0.4],
  'm-prism': ['edge', 'Edges', 'Soft', 'Crisp', 0, 1], 'm-helix': ['width', 'Beam', 'Thin', 'Wide', 0.05, 0.6], 'm-beacon': ['trail', 'Smoke', 'Thin', 'Thick', 0.2, 0.95], 'm-pulse': ['depth', 'Dark between', 'None', 'Deep', 0.2, 1],
  'm-rings': ['width', 'Rings', 'Thin', 'Thick', 0.08, 0.7], 'm-tunnel': ['arms', 'Spokes', 'None', 'Six', 0, 6, 1],
  'm-fire': ['y', 'Flames', 'Low', 'High', -0.5, 0.05], 'm-snowglobe': ['sparkle', 'Flakes', 'A few', 'A flurry', 0, 0.9], 'm-cometrain': ['width', 'Comets', 'Short', 'Long', 0.08, 0.8], 'm-embers': ['depth', 'Flicker', 'Hardly any', 'Lively', 0.2, 1],
  'm-firestorm': ['arms', 'Twisters', 'One', 'Four', 1, 4, 1], 'm-snow': ['motes', 'Snow', 'A few flakes', 'Thick', 0.1, 1], 'm-meteors': ['motes', 'Meteors', 'Now and then', 'A shower', 0.03, 0.5], 'm-rain': ['drips', 'Rain', 'Drizzle', 'Downpour', 0.15, 1],
  'm-sparkler': ['fling', 'Throw', 'Close in', 'Far out', 0.3, 1.8], 'm-fireworks': ['fling', 'Bursts', 'Small', 'Huge', 0.2, 1.2],
  'm-vortex': ['funnel', 'Funnel', 'Open', 'Tight', 0, 1], 'm-galaxy': ['swirl', 'Swirl', 'Gentle', 'Strong', 0.2, 2], 'm-whirlpool': ['swirl', 'Swirl', 'Gentle', 'Strong', 0.2, 2], 'm-warpdrive': ['zoom', 'Rush', 'Drifting', 'Flat out', 0.2, 1],
  'm-maelstrom': ['swirl', 'Swirl', 'Gentle', 'Strong', 0.2, 2], 'm-smoke': ['curl', 'Curls', 'Straight up', 'Curling', 0, 1], 'm-ink': ['curl', 'Currents', 'Still water', 'Stirred', 0.1, 1], 'm-plasma': ['warp', 'Blobs', 'Broad', 'Tangled', 0.3, 1.8],
  'm-hyperspace': ['motes', 'Stars', 'A few', 'Thick', 0.15, 1], 'm-orbits': ['motes', 'Comets', 'A few', 'Many', 0.04, 0.4],
  'm-marblerun': ['marbles', 'Marbles', 'A few', 'Many', 0.1, 1], 'm-coaster': ['push', 'Push', 'Gentle', 'Hard', 0.3, 2], 'm-pinball': ['marbles', 'Balls', 'A few', 'Many', 0.1, 1], 'm-smokerun': ['curl', 'Smoke', 'Straight up', 'Curling', 0, 1],
  'm-honey': ['drips', 'Drops', 'A few', 'Many', 0.1, 1], 'm-fountain': ['weight', 'Fall', 'Floating', 'Heavy', 0.2, 2], 'm-bounce': ['trail', 'Tail', 'Short', 'Long', 0, 0.8], 'm-grow': ['width', 'Reach', 'Tips only', 'All of it', 0.2, 1],
  'm-fill': ['slosh', 'Slosh', 'Still', 'Wild', 0, 1], 'm-ribbon': ['arms', 'Ribbons', 'One', 'Five', 1, 5, 1],
  'm-fairy': ['swap', 'Colours change', 'Never', 'Often', 0, 0.5], 'm-twinkle': ['width', 'Lights lit', 'A few', 'Most', 0.08, 0.8], 'm-confetti': ['width', 'Linger', 'Quick', 'Slow', 0.2, 1], 'm-glitter': ['sparkle', 'Glitter', 'A little', 'A lot', 0.1, 1],
  'm-stars': ['width', 'Stars', 'A few', 'Many', 0.04, 0.5], 'm-fairydust': ['motes', 'Motes', 'A few', 'Many', 0.05, 0.9], 'm-beads': ['depth', 'Breath', 'Shallow', 'Deep', 0.2, 1],
  'm-chase': ['width', 'Comets', 'Short', 'Long', 0.1, 1], 'm-snake': ['along', 'Colours', 'Stretched', 'Packed', 0.08, 1.2], 'm-stripes': ['along', 'Stripes', 'Long', 'Short', 0.2, 2], 'm-theater': ['width', 'Lit at once', 'One in five', 'Half', 0.2, 0.5], 'm-solid': ['hueAlong', 'Shades', 'One a string', 'Many', 0, 0.6],
};
export function ownOf(look) {
  const o = look?.genes && OWN[look.pattern];
  return o ? { gene: AT[o[0]].at, id: o[0], name: o[1], low: o[2], high: o[3], from: o[4], to: o[5], whole: !!o[6] } : null;
}

const USUAL = genome({});
export function dialsOf(look) {
  if (!look?.genes) return [];
  const was = byId.get(look.pattern)?.genes;
  return GENES.filter((g) => [look.genes, was].some((s) => s && Math.abs(s[g.at] - USUAL[g.at]) > 5e-4));
}

// ---- what an older page is playing ----

export function nameFor(effect, genes) {
  if (effect === 'morph') {
    const near = genes?.length && PATTERNS.find((p) => p.genes && p.genes.every((v, k) => Math.abs(v - (genes[k] ?? USUAL[k])) < 0.006));
    return near ? { pattern: near.id, name: near.name } : { pattern: null, name: 'A mix of patterns' };
  }
  const p = byId.get(effect) || PATTERNS.find((q) => q.id === `m-${PRESETS.find((r) => r.from === effect)?.id}`);
  return { pattern: byId.has(effect) ? effect : null, name: p?.name || EFFECTS.find((e) => e.id === effect)?.name || 'A pattern' };
}
