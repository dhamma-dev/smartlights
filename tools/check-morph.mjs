// A check of the morphing pattern's colour blocks (public/fx-morph.js) and of the patterns made
// with them, on made-up lights: a cone of them, a pole, and the cone laid flat.
//
//   - a pattern saved before the Colour blocks dial was there (one number fewer) plays as it did;
//   - Quarters: every light lit, each one red or white, in four fields round the tree with no
//     fifth seam round the back; with soft seams, the lights on a seam are between the two;
//   - Four colours: four fields in four colours, which have all changed ten seconds on;
//   - the colours of blocks do not depend on what the dials were set to earlier;
//   - between two whole numbers of blocks the blocks melt away, and close to one they are whole;
//   - Rising layers rise and Sinking layers sink;
//   - in every whole-tree pattern the colours join up round the back, and all but the one with a
//     dark band light every light;
//   - laid flat, Quarters is a pinwheel of four fields, not the whole tree one colour at a time;
//   - what one pattern has moved is not left to the next: a pattern that stands still, reached
//     from one that travels, scatters its lights, turns and changes colour, is the picture it is
//     when started afresh; Quarters after Twinkle is four clean fields; Fire after the Lighthouse
//     is as much alight as Fire; Fireworks and the Fountain after Snow are as they are alone.
//
//   node tools/check-morph.mjs
import { createEngine } from '../public/fx-core.js';
import { EFFECTS } from '../public/fx-library.js';
import { GENES, PRESETS, genome } from '../public/fx-morph.js';

let failed = 0;
const say = (ok, what, more) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${more}`);
};

// 600 lights spiralled round a cone, in the box the app keeps lights in (a unit or so each way).
const N = 600;
const cone = Array.from({ length: N }, (_, i) => {
  const up = (i + 0.5) / N;
  const r = 0.08 + 0.42 * (1 - up);
  const a = i * 2.39996; // (the golden angle: every direction gets its share)
  return [r * Math.cos(a), up * 2 - 1, r * Math.sin(a)];
});
const pole = Array.from({ length: 400 }, (_, i) => [0.3, (i / 399) * 2 - 1, 0.1]);
const preset = (id) => PRESETS.find((p) => p.id === id);
const at = (p, more = {}) => {
  const genes = Array.from(p.genes);
  for (const [id, v] of Object.entries(more)) genes[GENES.find((g) => g.id === id).at] = v;
  return { genes, mix: p.mix };
};

// Plays a pattern on some lights and gives the frame at each of `moments` (seconds), as arrays
// of [r, g, b]. `during(seconds)` may give other dial settings for a while, or a whole other pattern.
function play(lights, pattern, moments, { flat = false, during = null } = {}) {
  const engine = createEngine(EFFECTS);
  engine.setLights({ pos: Float32Array.from(lights.flat()), ok: new Uint8Array(lights.length).fill(1), strings: [lights.length], flat });
  engine.setEffect('morph', { cut: true });
  const frames = [];
  let now = 0;
  for (const moment of moments) {
    let out = null;
    while (now / 1000 < moment || !out) {
      now += 1000 / 30;
      const other = during?.(now / 1000) ?? pattern;
      out = engine.render(now, { palette: 'own', speed: 1, size: 1, genes: other.genes || other, mix: other.mix || pattern.mix });
    }
    frames.push(Array.from({ length: lights.length }, (_, i) => [out[i * 3], out[i * 3 + 1], out[i * 3 + 2]]));
  }
  return frames;
}
// A pattern watched from `from` to `to` seconds, after `first` (if any) has played for `lead`
// seconds: how much of the lights is lit on average, how bright they are, how much the share lit
// swings from frame to frame (sparks that go off together swing it a great deal), and how high
// up, on average, the light is.
function watched(lights, pattern, from, to, first = null, lead = 0) {
  const frames = play(lights, pattern, Array.from({ length: Math.round((to - from) * 30) }, (_, k) => from + k / 30), { during: (s) => (first && s < lead ? first : null) });
  let lit = 0, bright = 0, high = 0, weight = 0;
  const shares = frames.map((frame) => {
    let here = 0;
    frame.forEach((c, i) => {
      const top = Math.max(...c) / 255;
      here += (top > 0.16) / frame.length;
      bright += top / frame.length / frames.length;
      high += top * lights[i][1];
      weight += top;
    });
    lit += here / frames.length;
    return here;
  });
  const swing = Math.sqrt(shares.reduce((s, v) => s + (v - lit) ** 2, 0) / shares.length);
  return { lit, bright, swing, high: weight ? high / weight : 0 };
}
const told = (w) => `${(w.lit * 100).toFixed(0)}% lit, brightness ${w.bright.toFixed(2)}, swinging ${(w.swing * 100).toFixed(1)}%, height ${w.high.toFixed(2)}`;
const apart = (a, b) => Math.max(...a.map((c, i) => Math.max(...c.map((v, k) => Math.abs(v - b[i][k])))));
const key = (c) => c.join(',');
// The fields met going once round the lights in the order given: how many, and in which colours.
const fields = (frame, order) => {
  let n = 0;
  order.forEach((i, k) => (n += key(frame[i]) !== key(frame[order[(k + 1) % order.length]])));
  return { n, colours: [...new Set(order.map((i) => key(frame[i])))] };
};
const round = cone.map((_, i) => i).sort((a, b) => Math.atan2(cone[a][2], cone[a][0]) - Math.atan2(cone[b][2], cone[b][0]));
const RED = '255,26,26';
const WHITE = '255,255,255';

// A pattern from before the dial.
{
  const last = GENES[GENES.length - 1];
  const full = preset('lighthouse');
  const [a] = play(cone, full, [3]);
  const [b] = play(cone, { genes: Array.from(full.genes).slice(0, last.at), mix: full.mix }, [3]);
  say(last.id === 'blocks' && apart(a, b) === 0, 'a pattern saved before the Colour blocks dial', `the dial is the ${last.id === 'blocks' ? 'last' : 'NOT the last'} of ${GENES.length}; the Lighthouse without a number for it differs from the Lighthouse by ${apart(a, b)} of 255`);
}

// Quarters.
{
  const [crisp] = play(cone, at(preset('quarters'), { edge: 1 }), [4]);
  const f = fields(crisp, round);
  const dark = crisp.filter((c) => Math.max(...c) < 200).length;
  const [soft] = play(cone, at(preset('quarters'), { edge: 0 }), [4]);
  const between = soft.filter((c) => key(c) !== RED && key(c) !== WHITE);
  const pink = between.every((c) => c[0] === 255 && Math.abs(c[1] - c[2]) <= 1 && c[1] > 26);
  say(f.n === 4 && f.colours.length === 2 && f.colours.includes(RED) && f.colours.includes(WHITE) && !dark && between.length > 20 && between.length < N / 2 && pink, 'Quarters',
    `with crisp seams ${f.n} fields round the tree in ${f.colours.length} colours (${f.colours.join(' and ')}), ${dark} lights dim; with soft seams ${between.length} of ${N} lights are on a seam, ${pink ? 'all' : 'NOT all'} between red and white`);
}

// Four colours.
{
  const [now, later] = play(cone, at(preset('fourcolours'), { edge: 1 }), [4, 14]);
  const [a, b] = [fields(now, round), fields(later, round)];
  const kept = a.colours.filter((c) => b.colours.includes(c)).length;
  say(a.n === 4 && a.colours.length === 4 && b.n === 4 && b.colours.length === 4 && !kept, 'Four colours', `${a.n} fields in ${a.colours.length} colours; ten seconds on ${b.n} fields in ${b.colours.length} colours, ${kept} of them the same as before`);
}

// What the dials were earlier.
{
  const p = at(preset('quarters'), { edge: 1 });
  const tint = GENES.find((g) => g.id === 'tint').at;
  const less = Array.from(p.genes);
  less[tint] = 0.3;
  const [straight] = play(cone, p, [20]);
  const [meddled] = play(cone, p, [20], { during: (s) => (s > 5 && s < 10 ? less : p.genes) });
  say(apart(straight, meddled) <= 2, 'the colours of blocks, after a dial was moved and put back', `Quarters after 20 seconds, with Colour bands turned down for five of them and put back, differs from Quarters left alone by ${apart(straight, meddled)} of 255`);
}

// Between whole numbers.
{
  const q = preset('quarters');
  const [none] = play(cone, at(q, { blocks: 0 }), [4]);
  const [half] = play(cone, at(q, { blocks: 1.5 }), [4]);
  const [two] = play(cone, at(q, { blocks: 2 }), [4]);
  const [near] = play(cone, at(q, { blocks: 2.1 }), [4]);
  const [part] = play(cone, at(q, { blocks: 2.2 }), [4]);
  say(apart(none, half) === 0 && apart(two, near) === 0 && apart(two, part) > 0 && apart(none, part) > 0, 'between whole numbers of blocks',
    `a block and a half differs from none by ${apart(none, half)} of 255; 2.1 from two by ${apart(two, near)}; 2.2 is ${apart(two, part) > 0 && apart(none, part) > 0 ? 'part way between' : 'NOT part way between'}`);
}

// Up and down.
{
  const seams = (frame) => pole.flatMap((p, i) => (i && key(frame[i]) !== key(frame[i - 1]) ? [(p[1] + pole[i - 1][1]) / 2] : []));
  const moved = (id) => {
    const [a, b] = play(pole, at(preset(id), { edge: 1, warp: 0 }), [4, 4.5]);
    const [sa, sb] = [seams(a), seams(b)];
    const steps = sa.filter((y) => Math.abs(y) < 0.8).map((y) => sb.reduce((best, v) => (Math.abs(v - y) < Math.abs(best - y) ? v : best), Infinity) - y);
    return { n: sa.length, by: steps.reduce((s, v) => s + v, 0) / steps.length };
  };
  const [up, down] = [moved('layers'), moved('sinking')];
  say(up.n >= 2 && up.by > 0.03 && down.n >= 2 && down.by < -0.02, 'Rising layers and Sinking layers', `${up.n} seams up the pole, which move ${up.by.toFixed(3)} in half a second; ${down.n} seams, which move ${down.by.toFixed(3)}`);
}

// The whole family.
{
  const family = PRESETS.filter((p) => p.kin === 'whole');
  const g = (p, id) => p.genes[GENES.find((x) => x.id === id).at];
  const open = family.filter((p) => g(p, 'arms') > 0 && Math.abs(g(p, 'tint') * g(p, 'arms') - Math.round(g(p, 'tint') * g(p, 'arms'))) > 1e-6).map((p) => p.name);
  const dim = [];
  for (const p of family) {
    if (g(p, 'depth') > 0.5) continue;
    const least = Math.min(...play(cone, p, [2, 5, 9]).flat().map((c) => Math.max(...c)));
    if (least < 60) dim.push(`${p.name} (${least})`);
  }
  const [pole2] = play(cone, at(preset('barber'), { edge: 1, twist: 0 }), [4]);
  say(family.length >= 7 && !open.length && !dim.length && fields(pole2, round).n === 2, 'the whole-tree patterns', `${family.length} of them; colours that do not join up round the back: ${open.join(', ') || 'none'}; lights left dim: ${dim.join(', ') || 'none'}; the Barber pole untwisted has ${fields(pole2, round).n} fields round the tree`);
}

// Laid flat.
{
  const flat = cone.map(([x, y]) => [x, y, 0]);
  const order = flat.map((_, i) => i).filter((i) => Math.hypot(flat[i][0], flat[i][1]) > 0.25).sort((a, b) => Math.atan2(flat[a][1], flat[a][0]) - Math.atan2(flat[b][1], flat[b][0]));
  const [frame] = play(flat, at(preset('quarters'), { edge: 1 }), [4], { flat: true });
  const f = fields(frame, order);
  say(f.n === 4 && f.colours.length === 2, 'Quarters on lights laid flat', `${f.n} fields round the middle of the picture, in ${f.colours.length} colours`);
}

// What one pattern has moved must not be left to the next.
{
  // A pattern that stands still, and one like it that travels, scatters its lights, turns its
  // bands and changes colour.
  const still = at(preset('rise'), { x: 0.5, y: 0.3, speed: 0, depth: 0.9, width: 0.4, tint: 0.5 });
  const busy = at(preset('rise'), { x: 0.5, y: 0.3, speed: 0.4, scatter: 0.6, turn: 0.05, cycle: 0.05, depth: 0.9, width: 0.4, tint: 1 });
  const [alone] = play(cone, still, [20]);
  const [after] = play(cone, still, [20], { during: (s) => (s < 12 ? busy : null) });
  const off = apart(alone, after);
  const wrong = alone.filter((c, i) => Math.max(...c.map((v, k) => Math.abs(v - after[i][k]))) > 8).length;
  say(off <= 3, 'a pattern that stands still, after one that travels, scatters, turns and changes colour', `eight seconds on, ${wrong} of ${N} lights are not as they are in the pattern started afresh; the most any differs is ${off} of 255`);

  const [frame] = play(cone, at(preset('quarters'), { edge: 1 }), [20], { during: (s) => (s < 12 ? preset('twinkle') : null) });
  const f = fields(frame, round);
  say(f.n === 4 && f.colours.length === 2, 'Quarters after Twinkle', `${f.n} fields round the tree in ${f.colours.length} colours`);

  const near = (a, b, by) => Math.abs(a.lit - b.lit) <= by && Math.abs(a.bright - b.bright) <= by && Math.abs(a.swing - b.swing) <= by / 2 && Math.abs(a.high - b.high) <= by * 2;
  for (const [name, id, before, by] of [['Fire after the Lighthouse', 'fire', 'lighthouse', 0.06], ['Fireworks after Snow', 'fireworks', 'snow', 0.06], ['the Fountain after Snow', 'fountain', 'snow', 0.06]]) {
    const fresh = watched(cone, preset(id), 20, 50);
    const worn = watched(cone, preset(id), 20, 50, preset(before), 12);
    say(near(fresh, worn, by), name, `${told(worn)}; started afresh: ${told(fresh)}`);
  }
}

console.log(failed ? `${failed} FAILED` : 'all ok');
process.exit(failed ? 1 : 0);
