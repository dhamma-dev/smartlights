// Walk-around scan: find where the lights are in 3D from one pass with a moving camera.
//
// The still calibration (coded.js) needs the camera propped up, once per viewpoint. Here the
// camera is carried around the lights instead:
//
// - Every light blinks its own code over and over, red for 1 and blue for 0. No light is ever
//   dark, so each one is a coloured dot in every picture.
// - Each picture is reduced to its dots (findBlobs). Dots are followed from picture to picture;
//   the movement all dots share is the camera's own (a shaking hand, a step sideways), so it is
//   taken out first and each dot is then looked for where it should be.
// - A dot followed through one whole round of the code spells out which light it is. From then on
//   that light is known in every picture for as long as it stays followed.
// - A handful of pictures from well-separated spots along the walk are kept. They are exactly what
//   the still calibration produces, so the same 3D reconstruction (space.js) takes it from there.
//
// createScanner and findBlobs touch nothing on the page, so they can be tested on their own.

import { makeCamera, codeword, sleep, median } from './coded.js';
import { estimateHidden } from './sequential.js';
import { parallax, reconstruct, placeCamera, placeCameraCarefully, project } from './space.js';

const COLOUR = 50; // a dot's pixels are at least this much redder than blue, or bluer than red
const BRIGHT = 110; // and at least this bright
const REACH = 48; // furthest the whole picture may move between two pictures, in pixels
const GATE = globalThis.TUNE?.GATE ?? 8; // furthest a dot may be from where it was expected
const LOST = globalThis.TUNE?.LOST ?? 20; // pictures a dot may go unseen before it is given up: longer than one colour is held,
// so a bulb that shows up poorly in one of its two colours is not dropped every time it turns that colour
const MOST_VIEWS = 14;
const ANCHORS = 36;
const FIT = globalThis.TUNE?.FIT ?? 3; // pixels: how well the anchors must fit for the camera to count as located // how many lights are made anchors
const TRUST = 45; // pictures a dot is still taken for its light after that was last confirmed, if followed unbroken
const FOR_BRIEF = 40; // further pictures kept for the sake of lights seen only briefly
const ENOUGH = 14; // sightings a light should have before it stops counting as short of them
const MORE_VIEWS = 60; // extra in-between pictures kept for refining the 3D map
const SWING = globalThis.TUNE?.SWING ?? 12; // how much redder one half of a bit must be than the other to count, of 255

// How many bits of the code are in use. Codes for low light numbers have nothing in their top
// bits, so those need not be shown; the rest still differ from each other in at least 4 bits.
export function bitsFor(count) {
  let used = 0;
  for (let i = 0; i < count; i++) used |= codeword(i);
  return 32 - Math.clz32(used);
}

// Replaces each value with the average of those within `r` of it, across then down.
function soften(v, tmp, W, H, r) {
  const span = 2 * r + 1;
  for (let y = 0; y < H; y++) {
    const row = y * W;
    let sum = 0;
    for (let x = 0; x < Math.min(r, W); x++) sum += v[row + x];
    for (let x = 0; x < W; x++) {
      if (x + r < W) sum += v[row + x + r];
      if (x - r - 1 >= 0) sum -= v[row + x - r - 1];
      tmp[row + x] = sum / span;
    }
  }
  for (let x = 0; x < W; x++) {
    let sum = 0;
    for (let y = 0; y < Math.min(r, H); y++) sum += tmp[y * W + x];
    for (let y = 0; y < H; y++) {
      const p = y * W + x;
      if (y + r < H) sum += tmp[p + r * W];
      if (y - r - 1 >= 0) sum -= tmp[p - (r + 1) * W];
      v[p] = sum / span;
    }
  }
}

let buffers = null;
function prepare(px, W, H, reach) {
  const n = W * H;
  if (buffers?.n !== n) {
    const make = () => new Float32Array(n);
    buffers = { n, glow: make(), around: make(), tint: make(), pale: make(), wide: make(), paleWide: make(), tmp: make() };
  }
  const { glow, around, tint, pale, wide, paleWide, tmp } = buffers;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = px[j];
    const g = px[j + 1];
    const b = px[j + 2];
    // These lights are only ever red or blue, so the surfaces they light up show almost no
    // green, however brightly lit. A bulb's own core is bright enough to wash out pale
    // (orange-white, cyan), and that paleness is green. So green is what marks a bulb; a little
    // of the red and blue is kept for far-off bulbs too dim to wash out.
    glow[i] = around[i] = g + 0.15 * (r > b ? r : b);
    // The colour is read from the pale pixels too, so it is the bulb's and not the surface's:
    // but not from a core washed out all the way to white, which has no colour left to read.
    const w = (g + 1) * (1 - Math.min(r, b) / 256) ** 2;
    pale[i] = w + 0.01;
    tint[i] = (r - b) * w;
  }
  for (let pass = 0; pass < 2; pass++) {
    soften(glow, tmp, W, H, reach);
    soften(tint, tmp, W, H, reach);
    soften(pale, tmp, W, H, reach);
  }
  // A bulb washed out white all over has no colour of its own left; it is still there in the
  // ring of glow around it, so the colour is gathered from further out as well, for those.
  wide.set(tint);
  paleWide.set(pale);
  soften(wide, tmp, W, H, reach + 1);
  soften(paleWide, tmp, W, H, reach + 1);
  for (let i = 0; i < n; i++) {
    tint[i] /= pale[i];
    wide[i] /= paleWide[i];
  }
  soften(around, tmp, W, H, reach * 6);
  return buffers;
}

// Whether the light at (x, y) is green: green clearly the strongest colour around it, going by
// the pixels that have not washed out to white.
function isGreen(px, W, H, x, y, reach) {
  const r = reach * 2 + 1;
  let red = 0;
  let green = 0;
  let blue = 0;
  for (let dy = -r; dy <= r; dy++) {
    const yy = y + dy;
    if (yy < 0 || yy >= H) continue;
    for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx;
      if (xx < 0 || xx >= W) continue;
      const q = (yy * W + xx) * 4;
      if (Math.min(px[q], px[q + 1], px[q + 2]) > 225) continue;
      red += px[q];
      green += px[q + 1];
      blue += px[q + 2];
    }
  }
  return green > 1.3 * Math.max(red, blue) && green > 0;
}

const STANDS_OUT = 22; // how much brighter than its surroundings a bulb must be, of 255

// The lights in one picture: [{ x, y, red, weight }] in pixels. `px` is RGBA.
//
// A light is a small peak of brightness that stands out from what is around it and is red or
// blue. Lights flood whatever they sit on with their colour, so colour alone finds the whole
// lit surface; standing out is what picks the bulbs themselves. A peak also stays put when the
// light or its neighbour changes colour, which a patch of one colour does not.
// `reach` is about half a bulb's width in pixels (see dotReach).
export function findBlobs(px, W, H, reach = 2) {
  const { glow, around, tint, wide } = prepare(px, W, H, reach);
  const blobs = [];
  const e = reach + 1;
  for (let y = e; y < H - e; y++) {
    for (let x = e; x < W - e; x++) {
      const p = y * W + x;
      const v = glow[p];
      if (v < 30 || v - around[p] < STANDS_OUT) continue;
      const shade = Math.abs(tint[p]) >= 15 ? tint[p] : wide[p];
      // Neither red nor blue: it may be green, which is how a scan marks its anchor lights.
      const green = Math.abs(shade) < 40 && isGreen(px, W, H, x, y, reach);
      if (Math.abs(shade) < 15 && !green) continue;
      let peak = true;
      for (let dy = -e; dy <= e && peak; dy++) {
        for (let dx = -e; dx <= e; dx++) {
          const q = p + dy * W + dx;
          // Of equal neighbours, only the first counts as the peak.
          if (q < p ? glow[q] >= v : glow[q] > v) {
            peak = false;
            break;
          }
        }
      }
      if (!peak) continue;
      let sum = 0;
      let sx = 0;
      let sy = 0;
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const q = p + dy * W + dx;
          const w = Math.max(0, glow[q] - around[q]);
          sum += w;
          sx += w * dx;
          sy += w * dy;
        }
      }
      // How washed out the bulb's core is: its weakest colour, at its brightest spot. A core gone
      // fully white has all three near 255.
      let wash = 0;
      let pale = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const q = (p + dy * W + dx) * 4;
          wash = Math.max(wash, Math.min(px[q], px[q + 1], px[q + 2]));
          pale = Math.max(pale, px[q + 1]);
        }
      }
      blobs.push({ x: x + sx / sum + 0.5, y: y + sy / sum + 0.5, red: shade > 0, tint: green ? 0 : shade, green, weight: v - around[p], wash, pale });
    }
  }
  // Bulbs stand out far more than the texture of a lit surface does. Go by the clearest ones
  // and drop whatever stands out much less than they do.
  // Red and blue are judged apart: to a camera a blue bulb washes out far paler than a red one,
  // and red bulbs must not be dropped for standing out less than the blue ones do.
  const kept = [];
  kept.push(...blobs.filter((b) => b.green));
  for (const red of [true, false]) {
    const mine = blobs.filter((b) => b.red === red && !b.green);
    if (mine.length <= 4) {
      kept.push(...mine);
      continue;
    }
    const strong = mine.map((b) => b.weight).sort((a, b) => b - a)[Math.floor(mine.length * 0.1)];
    kept.push(...mine.filter((b) => b.weight >= strong * 0.25));
  }
  return kept.slice(0, 2500);
}

// How big the bulbs look in this picture: the `reach` for findBlobs to use, 1 (tiny, far away)
// to 6 (large, close up). Taken from the typical size of the patches that stand out.
export function dotReach(px, W, H) {
  const { glow, around } = prepare(px, W, H, 1);
  const n = W * H;
  const mark = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (glow[i] > 30 && glow[i] - around[i] > STANDS_OUT * 1.5) mark[i] = 1;
  const stack = new Int32Array(n);
  const areas = [];
  for (let start = 0; start < n; start++) {
    if (!mark[start]) continue;
    let top = 0;
    let area = 0;
    stack[top++] = start;
    mark[start] = 0;
    while (top) {
      const p = stack[--top];
      area++;
      const x = p % W;
      for (const q of [p - W, p + W, x ? p - 1 : -1, x < W - 1 ? p + 1 : -1]) {
        if (q >= 0 && q < n && mark[q]) {
          mark[q] = 0;
          stack[top++] = q;
        }
      }
    }
    if (area >= 3) areas.push(area);
  }
  if (areas.length < 3) return 2;
  const radius = Math.sqrt(median(areas) / Math.PI);
  return Math.max(1, Math.min(6, Math.round(radius * 0.7)));
}

// Sets how hard the lights are driven during a scan, red and blue apart, by what the camera
// shows. At full power the bulbs' cores wash out to white and lose their colour, and they flood
// whatever they lie on; too dim and they are lost. So the power is nudged until the cores are
// pale but not white. The camera sees blue far more strongly than red, which is why each colour
// has its own level. It keeps adjusting as the camera moves in and out and changes its exposure.
const LOWEST = 0.15; // these strings flicker on camera if driven much lower
export function createPower() {
  const level = { red: 0.6, blue: 0.4 };
  const fresh = () => ({ n: 0, white: 0, pale: 0 });
  let tally = { red: fresh(), blue: fresh() };
  let pictures = 0;
  const trace = [[60, 40]];
  return {
    level,
    trace,
    // Every picture's dots, as findBlobs gives them.
    watch(blobs) {
      if (this.paused) return;
      for (const b of blobs) {
        if (b.wash === undefined) continue;
        const t = tally[b.red ? 'red' : 'blue'];
        t.n++;
        t.pale += b.pale;
        if (b.wash > 210) t.white++;
      }
      if (++pictures < 12) return;
      for (const colour of ['red', 'blue']) {
        const t = tally[colour];
        let to = level[colour];
        if (t.n < 30) to *= 1.12; // hardly any seen in this colour: too dim to find
        else if (t.white / t.n > 0.3) to *= 0.85;
        else if (t.white / t.n < 0.1 && t.pale / t.n < 140) to *= 1.12;
        level[colour] = Math.min(1, Math.max(LOWEST, to));
      }
      trace.push([Math.round(level.red * 100), Math.round(level.blue * 100)]);
      tally = { red: fresh(), blue: fresh() };
      pictures = 0;
    },
    // A step of the pattern (full red and full blue) at the present power.
    apply(buf) {
      const out = new Uint8Array(buf.length);
      for (let i = 0; i < buf.length; i += 3) {
        out[i] = Math.round(buf[i] * level.red);
        out[i + 1] = Math.round(buf[i + 1] * Math.min(level.red, level.blue));
        out[i + 2] = Math.round(buf[i + 2] * level.blue);
      }
      return out;
    },
  };
}

// Finds the lights in each picture of a walk. The bulbs look bigger or smaller as the camera
// moves in and out, so their size is measured afresh every half second or so.
export function createFinder(W, H) {
  let reach = 2;
  let k = 0;
  const find = (px) => {
    if (k++ % 15 === 0 && !globalThis.TUNE?.FIXED) reach = dotReach(px, W, H);
    return findBlobs(px, W, H, reach);
  };
  find.reach = () => reach;
  return find;
}

// Follows the dots and reads their codes. Feed it every picture's dots with frame(), and tell it
// when each round of the code was sent with cycle(). finish() gives the kept pictures.
export function createScanner({ count, W, H, hold, more: most_more = MORE_VIEWS, mopUp = true, anchoring = true, guiding = false, solve = null }) {
  const bits = bitsFor(count);
  const all = bits === 32 ? -1 : (1 << bits) - 1;
  const codes = Array.from({ length: count }, (_, i) => codeword(i) & all);
  const whole = new Map(codes.map((word, i) => [word, i]));

  const frames = []; // { t, ids, xs, ys, red, flips, redShare }
  const tracks = []; // a followed dot: { x, y, red, at, born, missed, light, spans }
  let live = [];
  const cycles = [];
  let delay = null; // how long after a colour is sent the camera shows it
  const votes = new Uint16Array(24 * 24);
  let lastShift = [0, 0];
  const found = new Set();
  // Once a first 3D map can be made part-way through the scan, some well-placed lights become
  // anchors: lit steady green, they show where the camera is in every picture (see below).
  const side = Math.max(W, H);
  let map = null; // { f, X: light -> [x, y, z], anchors: [light], isAnchor, weak: lights placed but poorly }
  let freshMap = false; // made since the last round was played
  let pose = null; // the camera in the last picture it was located in: { cam, at, dx, dy }
  let repose = null; // the last located picture under the map before this one
  let lostFor = 0; // pictures since the camera was last located
  let mapTried = 0;
  let building = false; // a map is being made in the background
  // For guiding the walk: the lights the latest map places well, how many maps there have been
  // and how many lights each placed, when a light was last newly recognised, and how fast the
  // picture is moving.
  const placed = new Set();
  const placedEach = [];
  let lastNewAt = 0;
  let speed = 0;
  const mapTimes = []; // how long each making of the map took, ms
  const everFull = new Set(); // lights named at least once by a usual round
  const hard = new Set(); // lights only ever named by mop-up rounds: they get looked for again and again
  let kept = null; // which pictures finish() kept, for debug()

  // What one round shows. The usual round spells every light's own code. A mop-up round is for
  // the last lights not yet found: only a handful of them spell a (much shorter) code, brightly,
  // while every other light just turns red then blue on each bit, dimly, to keep the time and
  // stay followed. A short round needs a light in clear view for far less time, and a few bright
  // lights among dim ones are easy to pick out.
  const everyLight = Array.from({ length: count }, (_, i) => i);
  const full = { key: 'full', mop: null, bits, all, wordOf: (i) => codes[i], names: whole, spare: 2 };
  // Five-bit words with exactly two 1s: any two differ in at least two bits, and each differs
  // from the all-ones word of the other lights in three.
  const SHORT = [];
  for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) SHORT.push((1 << a) | (1 << b));
  const MOP_GROUP = 8;
  function mopPlan(lights) {
    const word = new Map(lights.map((light, k) => [light, SHORT[k]]));
    return {
      key: 'mop:' + lights.join(','),
      mop: lights,
      bits: 5,
      all: 31,
      wordOf: (i) => word.get(i) ?? 31,
      names: new Map(lights.map((light, k) => [SHORT[k], light])),
      spare: 0,
    };
  }

  // An anchor round is a mop-up round with the lights sorted into three: the anchors steady
  // green, a handful being searched for or measured again spelling short codes, and the rest
  // off. With so few lit there is little glare and no close neighbour to be mistaken for, and
  // the anchors say exactly where the camera is.
  function anchorPlan(lights) {
    return { ...mopPlan(lights), key: 'anchor:' + lights.join(','), anchors: map.anchors, untimed: true };
  }

  // One round: all red, all blue, then every bit as a pattern followed by its opposite. Each
  // light changes colour in the middle of every bit, which both marks the time and shows a dot
  // that failed to change is not a light. Returns the steps to send, with the round's plan as
  // `steps.plan`, to be handed back to cycle().
  let roundsPlayed = 0;
  let mopTurn = 0;
  function play(plan) {
    if (!plan) {
      // Once most lights are found and a few are not, two rounds in three go to mopping up.
      roundsPlayed++;
      // The lights still to find, and those only mop-up rounds have ever read, which need to
      // be read again from further round for their positions to be any good.
      const wanted = everyLight.filter((i) => !found.has(i) || hard.has(i));
      const read = cycles.filter((c) => c.done).length;
      // The map is made afresh every few rounds, so that as the walk goes on the anchors are
      // always lights on the side now in view.
      const due = anchoring
        ? read >= 5 && found.size >= count * 0.6 && roundsPlayed - mapTried >= (map ? 8 : 3)
        : guiding && read >= 3 && found.size >= Math.min(16, count * 0.5) && roundsPlayed - mapTried >= 2;
      if (due && !building) {
        mapTried = roundsPlayed;
        const began = Date.now();
        buildMap();
        if (!solve) mapTimes.push(Date.now() - began);
      }
      const mopping = mopUp && roundsPlayed > 3 && wanted.length > 0 && wanted.length <= count / 2 && roundsPlayed % 3 !== 0;
      if (anchoring && map && lostFor < 60 && roundsPlayed % 4 !== 0) {
        // Three rounds in four: turn about, the lights still to find and the lights placed only
        // poorly so far, which are measured again in the clear.
        const again = [...map.weak].filter((i) => !map.isAnchor.has(i));
        const seek = wanted.filter((i) => !map.isAnchor.has(i));
        const turn = mopTurn++;
        const list = seek.length && (turn % 2 === 0 || !again.length) ? seek : again;
        if (list.length) {
          const from = ((turn >> 1) * MOP_GROUP) % list.length;
          plan = anchorPlan(list.slice(from, from + MOP_GROUP));
        }
      }
      if (!plan && mopping) {
        const from = (mopTurn++ * MOP_GROUP) % wanted.length;
        plan = mopPlan(wanted.slice(from, from + MOP_GROUP));
      }
      plan ||= full;
    }
    const bright = plan.mop ? new Set(plan.mop) : null;
    const steady = plan.anchors ? new Set(plan.anchors) : null;
    const paint = (isRed) => {
      const buf = new Uint8Array(count * 3);
      for (let i = 0; i < count; i++) {
        if (steady?.has(i)) buf[i * 3 + 1] = 255;
        else if (!bright || bright.has(i)) buf[i * 3 + (isRed(i) ? 0 : 2)] = 255;
        else if (!steady) buf[i * 3 + (isRed(i) ? 0 : 2)] = 150;
      }
      return buf;
    };
    const list = [paint(() => true), paint(() => false)];
    for (let bit = 0; bit < plan.bits; bit++) {
      list.push(paint((i) => (plan.wordOf(i) >> bit) & 1), paint((i) => !((plan.wordOf(i) >> bit) & 1)));
    }
    list.plan = plan;
    if (freshMap) list.map = mapNotes();
    freshMap = false;
    return list;
  }

  function frame(t, blobs) {
    const index = frames.length;
    // 1. The movement the dots share: every pairing of an old dot with a new one nearby votes for
    // the shift between them, and the true shift collects the most votes.
    let gx = 0;
    let gy = 0;
    if (live.length && blobs.length) {
      votes.fill(0);
      let peak = 0;
      for (const id of live) {
        const tr = tracks[id];
        for (const b of blobs) {
          const dx = b.x - tr.x + REACH;
          const dy = b.y - tr.y + REACH;
          if (dx < 0 || dy < 0 || dx >= REACH * 2 || dy >= REACH * 2) continue;
          const key = ((dx / 4) | 0) * 24 + ((dy / 4) | 0);
          if (++votes[key] > peak) peak = votes[key];
        }
      }
      if (peak >= 3) {
        // Lights in neat rows line up with each other at more than one shift. Of the shifts that
        // do about as well as the best, take the one nearest to how the picture was last moving.
        let cx = 0;
        let cy = 0;
        let nearest = Infinity;
        for (let key = 0; key < votes.length; key++) {
          if (votes[key] < peak * 0.85) continue;
          const x = ((key / 24) | 0) * 4 + 2 - REACH;
          const y = (key % 24) * 4 + 2 - REACH;
          const d = (x - lastShift[0]) ** 2 + (y - lastShift[1]) ** 2;
          if (d < nearest) {
            nearest = d;
            cx = x;
            cy = y;
          }
        }
        const dxs = [];
        const dys = [];
        for (const id of live) {
          const tr = tracks[id];
          let best = null;
          let near = 36;
          for (const b of blobs) {
            const d = (b.x - tr.x - cx) ** 2 + (b.y - tr.y - cy) ** 2;
            if (d < near) {
              near = d;
              best = b;
            }
          }
          if (best) {
            dxs.push(best.x - tr.x);
            dys.push(best.y - tr.y);
          }
        }
        gx = dxs.length >= 3 ? median(dxs) : cx;
        gy = dys.length >= 3 ? median(dys) : cy;
      }
    }
    lastShift = [gx, gy];

    // 2. Pair each followed dot with the nearest new dot to where it should now be, closest first.
    const pairs = [];
    for (const id of live) {
      const tr = tracks[id];
      const ex = tr.x + gx;
      const ey = tr.y + gy;
      for (let k = 0; k < blobs.length; k++) {
        // A dot that has gone unseen is not picked up again by a light of the other kind (an
        // anchor's green, or red and blue): its own light has gone dark and this is a neighbour.
        if (tr.missed >= 2 && !!tr.green !== !!blobs[k].green) continue;
        const d = (blobs[k].x - ex) ** 2 + (blobs[k].y - ey) ** 2;
        if (d < GATE * GATE) pairs.push({ id, k, d });
      }
    }
    pairs.sort((a, b) => a.d - b.d);
    const taken = new Uint8Array(blobs.length);
    const matched = new Set();
    let changed = 0;
    let compared = 0;
    for (const { id, k } of pairs) {
      if (taken[k] || matched.has(id)) continue;
      taken[k] = 1;
      matched.add(id);
      const tr = tracks[id];
      const b = blobs[k];
      // Steady green anchors take no part in timing the colour changes.
      if (tr.at === index - 1 && !tr.green && !b.green) {
        compared++;
        if (tr.red !== b.red) changed++;
      }
      // Picked up again after going unseen for a while: it may no longer be the same light.
      if (tr.missed >= 3) (tr.breaks ||= []).push(index);
      Object.assign(tr, { x: b.x, y: b.y, red: b.red, green: !!b.green, tint: b.tint ?? (b.red ? 100 : -100), weight: b.weight || 0, at: index, missed: 0 });
    }
    // 3. Dots not found are carried along with the picture for a few pictures, then given up.
    const still = [];
    for (const id of live) {
      const tr = tracks[id];
      if (!matched.has(id)) {
        tr.x += gx;
        tr.y += gy;
        if (++tr.missed > LOST) continue;
      }
      still.push(id);
    }
    // 4. New dots start being followed.
    for (let k = 0; k < blobs.length; k++) {
      if (taken[k]) continue;
      const b = blobs[k];
      tracks.push({ x: b.x, y: b.y, red: b.red, green: !!b.green, tint: b.tint ?? (b.red ? 100 : -100), weight: b.weight || 0, at: index, born: index, missed: 0, light: -1, spans: [] });
      still.push(tracks.length - 1);
    }
    live = still;

    const shown = live.filter((id) => tracks[id].at === index);
    const coloured = shown.filter((id) => !tracks[id].green);
    const entry = {
      t,
      ids: Int32Array.from(shown),
      xs: Float32Array.from(shown, (id) => tracks[id].x),
      ys: Float32Array.from(shown, (id) => tracks[id].y),
      red: Int8Array.from(shown, (id) => (tracks[id].red ? 1 : -1)),
      tint: Float32Array.from(shown, (id) => tracks[id].tint),
      flips: compared >= 4 ? changed / compared : 0,
      redShare: coloured.length ? coloured.filter((id) => tracks[id].red).length / coloured.length : 0.5,
    };
    frames.push(entry);
    speed = speed * 0.9 + Math.hypot(gx, gy) * 0.1;
    if (map && anchoring) locateCamera(entry, index, gx, gy);

    for (const c of cycles) if (!c.done && t > c.end + 700) decode(c);
  }

  // `sent` holds when each step of play() went out, and `end` when the round was over.
  // `plan` is the round's plan, from play(); a list of lights stands for a mop-up round of them.
  // From a film's notes it may be { mop: [lights], anchors: true } instead.
  function cycle(sent, end, plan = full) {
    if (Array.isArray(plan)) plan = mopPlan(plan);
    else if (!plan.key) plan = plan.anchors && map ? anchorPlan(plan.mop) : plan.mop ? mopPlan(plan.mop) : full;
    cycles.push({ sent, end, done: false, plan });
  }

  // ---- anchors ----

  // Makes the first 3D map from what has been seen so far, and picks the anchors from it: lights
  // seen often and from a wide range of directions, spread right round. False if it cannot yet.
  function buildMap() {
    const snap = finish(false);
    if (!snap) return false;
    const aspect = W / H;
    const views = [
      snap,
      ...snap.frames.map((points) => ({ aspect, points })),
      ...snap.more.filter((_, k) => k % 3 === 0).map((points) => ({ aspect, points, extra: true })),
    ];
    // `solve`, where given, does the same work as reconstruct() but in the background, and the
    // map is taken up whenever it arrives.
    if (solve) {
      building = true;
      const began = Date.now();
      solve(views, [count])
        .then((space) => useMap(space))
        .catch(() => {})
        .finally(() => {
          building = false;
          mapTimes.push(Date.now() - began);
        });
      return true;
    }
    try {
      return useMap(reconstruct(views, [count]));
    } catch {
      return false;
    }
  }

  function useMap(space) {
    if (!space?.located || space.flat || !space.focal) return false;
    const fine = everyLight.filter((i) => space.sure[i] && space.sightings[i] >= 6 && space.angle[i] >= 20 && space.doubt[i] < 0.01);
    // Once pinned down a light stays so: a later map, made from a thinner sample of a longer
    // walk, may not do as well by it, but the pictures that pinned it down are still there.
    for (const i of fine) placed.add(i);
    placedEach.push(placed.size);
    if (!anchoring || fine.length < 16) return false;
    // Anchors are wanted where the camera is looking now: the lights in the latest pictures
    // come first, then the others.
    const lately = new Set();
    for (let j = Math.max(0, frames.length - 90); j < frames.length; j += 6) for (const light of sightings(j).keys()) lately.add(light);
    const inView = fine.filter((i) => lately.has(i));
    const good = inView.length >= 16 ? inView : fine;
    // Spread: start anywhere, then always take the light furthest from those already taken.
    const at = (i) => space.points[i];
    const apart = (i, j) => Math.hypot(at(i)[0] - at(j)[0], at(i)[1] - at(j)[1], at(i)[2] - at(j)[2]);
    const anchors = [good[0]];
    const nearest = good.map((i) => apart(i, good[0]));
    while (anchors.length < Math.min(ANCHORS, good.length)) {
      let best = 0;
      for (let k = 1; k < good.length; k++) if (nearest[k] > nearest[best]) best = k;
      if (!(nearest[best] > 0)) break;
      anchors.push(good[best]);
      good.forEach((i, k) => (nearest[k] = Math.min(nearest[k], apart(i, good[best]))));
    }
    const isFine = new Set(fine);
    setMap({
      f: space.focal,
      X: fine.map((i) => [i, ...at(i)]),
      anchors,
      weak: everyLight.filter((i) => found.has(i) && !isFine.has(i)),
    });
    freshMap = true;
    return true;
  }

  // The map as plain numbers, to go in a film's notes, and back again.
  const mapNotes = () => map && { f: map.f, X: [...map.X].map(([i, p]) => [i, ...p.map((v) => +v.toFixed(5))]), anchors: map.anchors, weak: [...map.weak] };
  function setMap(notes) {
    map = {
      f: notes.f,
      X: new Map(notes.X.map(([i, x, y, z]) => [i, [x, y, z]])),
      anchors: notes.anchors,
      isAnchor: new Set(notes.anchors),
      weak: new Set(notes.weak),
    };
    // A new map has its own axes: the camera is worked out again in them, from what the last
    // located picture showed (see locateCamera).
    repose = pose;
    pose = null;
    lostFor = 0;
  }

  // Where the camera is in this picture, from the green anchors in it, and so which anchor
  // each green dot is. The dots' own names (from being followed) only get things started, or
  // restarted; after that each picture is worked out from the one before, and a dot that has
  // wandered onto the wrong light is simply named afresh.
  function locateCamera(entry, index, gx, gy) {
    const f = map.f;
    const dots = [];
    entry.ids.forEach((id, k) => tracks[id].green && dots.push({ id, x: entry.xs[k], y: entry.ys[k] }));
    const shown = (cam, light) => {
      const X = map.X.get(light);
      if (cam.R[2][0] * X[0] + cam.R[2][1] * X[1] + cam.R[2][2] * X[2] + cam.t[2] <= 0) return null;
      const p = project(cam, X);
      return [p[0] * f * side + W / 2, p[1] * f * side + H / 2];
    };
    // Each dot with the anchor that shows nearest to it, where that is within `reach` and
    // clearly nearer than any other; an anchor claimed twice goes to the nearer dot.
    const pairUp = (cam, reach, dx, dy) => {
      const at = map.anchors.map((light) => shown(cam, light));
      const claims = new Map();
      for (const d of dots) {
        let best = -1;
        let near = reach;
        let next = Infinity;
        at.forEach((p, k) => {
          if (!p) return;
          const gap = Math.hypot(p[0] + dx - d.x, p[1] + dy - d.y);
          if (gap < near) {
            next = near;
            near = gap;
            best = k;
          } else if (gap < next) next = gap;
        });
        if (best < 0 || next < near * 1.5) continue;
        const light = map.anchors[best];
        if (!claims.has(light) || claims.get(light).near > near) claims.set(light, { ...d, light, near });
      }
      return [...claims.values()];
    };
    const asPair = (p) => ({ X: map.X.get(p.light), x: (p.x - W / 2) / side / f, y: (p.y - H / 2) / side / f });
    // The plain fit first; if one wrong pairing has thrown it, the careful one, which finds the
    // camera most pairings agree with. Either way it must then fit what it keeps to a pixel or so.
    // `least` is how many of the pairings must fit in the end.
    const solve = (pairs, least = Math.max(8, pairs.length / 2)) => {
      if (pairs.length < 8) return null;
      const missOf = (c, list) => list.map((p) => {
        const q = shown(c, p.light);
        return q ? Math.hypot(q[0] - p.x, q[1] - p.y) : Infinity;
      });
      let cam = placeCamera(pairs.map(asPair));
      // The plain fit first; if wrong pairings have thrown it, the careful one, which finds the
      // camera that most pairings agree with.
      if (!cam || median(missOf(cam, pairs)) > FIT) cam = placeCameraCarefully(pairs.map(asPair));
      // Drop what does not fit and fit again, a few times; at least half must stay.
      for (let round = 0; cam && round < 4; round++) {
        const miss = missOf(cam, pairs);
        const keep = pairs.filter((_, k) => miss[k] < FIT * 2);
        if (keep.length < least) return null;
        if (keep.length === pairs.length) break;
        pairs = keep;
        cam = placeCamera(pairs.map(asPair));
      }
      return cam && median(missOf(cam, pairs)) < FIT ? cam : null;
    };
    // Every dot whose name is a light on the map, whatever its colour: what the camera is found
    // from when there is no earlier picture to go by.
    const named = [];
    entry.ids.forEach((id, k) => {
      const light = tracks[id].light;
      if (map.X.has(light) && !!tracks[id].green === (map.isAnchor.has(light) && dots.length >= 6)) named.push({ id, light, x: entry.xs[k], y: entry.ys[k] });
    });
    let cam = null;
    if (pose) {
      pose.dx += gx;
      pose.dy += gy;
    }
    if (repose) {
      const again = solve(repose.pairs.filter((p) => map.X.has(p.light)));
      if (again && !pose) pose = { ...repose, cam: again, dx: repose.dx + gx, dy: repose.dy + gy };
      repose = null;
    }
    if (dots.length < 6) {
      // Not an anchor round: every few pictures the camera is found from the named dots, so
      // that it is already known when the next anchor round begins.
      if (index % 3 === 0 && named.length >= 12) {
        // Names carried by followed dots are often stale: a dozen that agree are enough.
        cam = solve(named, 12);
        if (cam) pose = { cam, at: index, dx: 0, dy: 0, pairs: named };
      }
      return;
    }
    // From the last picture it was located in: the further back that was, the wider the search.
    if (pose && index - pose.at <= 45) cam = solve(pairUp(pose.cam, 8 + (index - pose.at) * 0.3, pose.dx, pose.dy));
    if (!cam && named.length >= 8) {
      const rough = solve(named, 8) || placeCameraCarefully(named.map(asPair));
      if (rough) cam = solve(pairUp(rough, 6, 0, 0));
    }
    if (!cam) {
      // Only pictures that show anchors count against it: in other rounds there are none to see.
      if (dots.length >= 6) lostFor++;
      return;
    }
    lostFor = 0;
    const fitted = pairUp(cam, 2.5, 0, 0);
    pose = { cam, at: index, dx: 0, dy: 0, pairs: fitted };
    entry.named = fitted.map((p) => [p.light, p.x, p.y]);
  }

  function decode(c) {
    c.done = true;
    const { bits, all, wordOf, names, spare, key } = c.plan;
    const S = [...c.sent, c.end];
    let lo = frames.findIndex((f) => f.t >= S[0] - 100);
    if (lo < 0) return;
    lo = Math.max(lo, 1);
    let hi = frames.length - 1;
    while (hi > lo && frames[hi].t > c.end + 700) hi--;
    const between = (j) => (frames[j - 1].t + frames[j].t) / 2;
    const turn = (expect, slack, test) => {
      let best = -1;
      for (let j = lo; j <= hi; j++) {
        if (Math.abs(between(j) - expect) > slack) continue;
        if (test && !test(j)) continue;
        if (best < 0 || frames[j].flips > frames[best].flips) best = j;
      }
      return best >= 0 && frames[best].flips >= 0.4 ? best : -1;
    };
    // The opening mark: every dot red, then every dot blue.
    const opening = (j) => {
      const before = Math.max(frames[j - 1].redShare, frames[j - 2]?.redShare ?? 0);
      const after = Math.min(frames[j].redShare, frames[j + 1]?.redShare ?? 1);
      return before >= 0.8 && after <= 0.2;
    };
    // An anchor round has too few lights changing colour to time it by; it goes by the delay
    // the usual rounds have measured.
    const untimed = !!c.plan.untimed;
    let lag = delay;
    if (untimed) {
      if (delay === null) {
        c.note = 'no timing to go by yet';
        return;
      }
    } else {
      const first = delay === null ? turn(S[1] + 450, 450, opening) : turn(S[1] + delay, hold * 0.8, opening);
      if (first < 0) {
        c.note = 'opening mark not seen';
        return;
      }
      lag = between(first) - S[1];
    }

    // For each bit, find the moment every light changed colour, and take the pictures safely on
    // either side of it.
    const gap = median(frames.slice(lo, hi + 1).map((f, k) => f.t - frames[lo + k - 1].t));
    const margin = gap * 0.7;
    const windows = [];
    let timed = 0;
    for (let bit = 0; bit < bits; bit++) {
      const k = 2 + bit * 2;
      const j = untimed ? -1 : turn(S[k + 1] + lag, hold * 0.6);
      // If the change itself fell in a gap between pictures, go by when it was due.
      const at = j < 0 ? S[k + 1] + lag : between(j);
      if (j >= 0) {
        lag = at - S[k + 1];
        timed++;
      }
      windows.push({ slot: bit * 2, from: at - (S[k + 1] - S[k]) + margin, to: at - margin });
      windows.push({ slot: bit * 2 + 1, from: at + margin, to: at + (S[k + 2] - S[k + 1]) - margin });
    }
    if (!untimed) delay = lag;
    c.note = untimed ? 'anchor round' : `timed ${timed} of ${bits} bits`;

    const sums = new Map(); // dot -> how red it was in each half of each bit
    for (let j = lo; j <= hi; j++) {
      const f = frames[j];
      const w = windows.find((x) => f.t > x.from && f.t < x.to);
      if (!w) continue;
      for (let k = 0; k < f.ids.length; k++) {
        let s = sums.get(f.ids[k]);
        if (!s) sums.set(f.ids[k], (s = new Float32Array(bits * 4)));
        s[w.slot] += f.tint[k];
        s[bits * 2 + w.slot]++;
      }
    }

    // Read each dot's bits: redder in the first half than the second is a 1, the other way a 0.
    // A dot is compared only with itself. Whether it reads as red or blue outright is not to be
    // trusted: among other lights, a red bulb's glow is often swamped by its blue neighbours'.
    const read = (s) => {
      let word = 0;
      let known = 0;
      for (let bit = 0; bit < bits; bit++) {
        const na = s[bits * 2 + bit * 2];
        const nb = s[bits * 2 + bit * 2 + 1];
        if (!na || !nb) continue;
        const differ = s[bit * 2] / na - s[bit * 2 + 1] / nb;
        if (Math.abs(differ) < SWING) continue;
        known |= 1 << bit;
        if (differ > 0) word |= 1 << bit;
      }
      return { word, known };
    };
    const startAt = Math.max(0, frames.findIndex((f) => f.t >= S[0] + lag));
    let named = 0;
    for (const [id, s] of sums) {
      const tr = tracks[id];
      const now = read(s);
      const span = tr.spans[tr.spans.length - 1];
      const open = span && span.to === Infinity ? span : null;
      if (open) {
        // Already known: check it still spells its light. Two bits against means the dot has
        // slipped onto something else, since any two lights differ in at least four.
        if (bitCount((now.word ^ wordOf(open.light)) & now.known) < 2) {
          // It does. If this round spelt the light's very own code (in a mop-up round most
          // lights all spell the same one) and most of it was read, the dot is confirmed as
          // that light up to here.
          if (names.get(wordOf(open.light)) === open.light && bitCount(now.known) >= bits * 0.7) open.sure = hi;
          continue;
        }
        // Sightings since it was last confirmed cannot be trusted either.
        open.to = Math.min(startAt - 1, open.sure);
        tr.light = -1;
        tr.sums = null;
      }
      // Not yet known: add this round to what earlier rounds showed, so bits missed in one
      // round can be filled in by another.
      if (tr.sums && tr.sumsOf === key) for (let k = 0; k < s.length; k++) tr.sums[k] += s[k];
      else tr.sums = s;
      tr.sumsOf = key;
      const { word, known } = read(tr.sums);
      let light = -1;
      if (known === all) light = names.get(word) ?? -1;
      else if (bitCount(all & ~known) <= spare) {
        // A few bits unread: fine, so long as the others can only be one light.
        let fits = 0;
        for (const [spelt, i] of names) {
          if ((spelt & known) !== word) continue;
          light = i;
          fits++;
        }
        if (fits !== 1) light = -1;
      }
      if (light >= 0) {
        if (!found.has(light)) lastNewAt = roundsPlayed;
        found.add(light);
        named++;
        if (c.plan.mop && !everFull.has(light)) hard.add(light);
        if (!c.plan.mop) everFull.add(light);
        // Counted from the start of the round that read it: before that the dot may have been
        // following a different light.
        tr.spans.push({ light, from: startAt, to: Infinity, sure: hi });
        tr.light = light;
        tr.sums = null;
      } else if (known === all) tr.sums = s; // every bit read and it names nothing: start afresh
    }
    c.note += `, named ${named}`;
  }

  // The lights known in picture j, as light number -> [x, y] in pixels.
  function sightings(j) {
    const f = frames[j];
    const out = new Map();
    for (let k = 0; k < f.ids.length; k++) {
      // A dot counts as its light up to when that was last confirmed, and for a second or so
      // after that if it has been followed without a break.
      const tr = tracks[f.ids[k]];
      const span = tr.spans.find((s) => j >= s.from && j <= s.to && (j <= s.sure || (j <= s.sure + TRUST && !tr.breaks?.some((b) => b > s.sure && b <= j))));
      if (!span) continue;
      // Two dots claiming one light (a reflection, say): trust neither.
      out.set(span.light, out.has(span.light) ? null : [f.xs[k], f.ys[k]]);
    }
    for (const [light, p] of out) if (!p) out.delete(light);
    // Where the camera was located from the anchors, they are as it found them, whatever the
    // dots that were being followed had come to be called.
    if (f.named) {
      for (const light of out.keys()) if (map.isAnchor.has(light)) out.delete(light);
      for (const [light, x, y] of f.named) out.set(light, [x, y]);
    }
    return out;
  }

  // Where things stand, for showing while the scan runs.
  function progress() {
    let points = [];
    for (const id of live) {
      const tr = tracks[id];
      if (tr.missed) continue;
      points.push({ x: tr.x / W, y: tr.y / H, seen: tr.light >= 0, weight: tr.weight || 0, state: tr.light < 0 ? 'new' : placed.has(tr.light) ? 'done' : 'more' });
    }
    const dots = points; // every dot in the picture, for judging how the camera is held
    // How the walk is going. `need` are lights recognised but not yet pinned down in 3D (they
    // want seeing from another angle); `unseen` have not been recognised at all.
    let need = 0;
    for (const light of found) if (!placed.has(light)) need++;
    const unseen = count - found.size;
    const maps = placedEach.length;
    // Done: everything recognised is pinned down, and nothing new has turned up for a while.
    // Stuck: the last three maps have pinned down hardly any more lights between them.
    const stuck = maps >= 4 && placedEach[maps - 1] - placedEach[maps - 4] <= count * 0.02;
    // Done: everything recognised is pinned down and nothing new has turned up for a while;
    // or most of it is and going on is getting nowhere.
    const complete = guiding && maps > 0 && found.size >= count * 0.5
      && ((need === 0 && (unseen === 0 || roundsPlayed - lastNewAt >= 8)) || (stuck && placed.size >= found.size * 0.8));
    const nearEdge = dots.filter((p) => p.x < 0.03 || p.x > 0.97 || p.y < 0.03 || p.y > 0.97).length;
    const guide = { maps, placed: placed.size, need, unseen, complete, stuck, fast: speed > 5, few: dots.length < Math.max(4, count * 0.05), cropped: dots.length >= 10 && nearEdge > dots.length * 0.2 };
    // What is worth ringing on the screen. A good share of the dots in any picture are not lights
    // at all (glints, and patterned things lit up by the lights), and those never earn a name.
    // So once lights have names, only named ones are ringed: no ring means not recognised yet.
    // Before that, the clearest dots, and never more of them than there are lights.
    if (found.size) points = points.filter((p) => p.state !== 'new');
    else if (points.length > count) {
      const floor = points.map((p) => p.weight).sort((a, b) => b - a)[count];
      points = points.filter((p) => p.weight > floor);
    }
    return { found: found.size, guide, rounds: cycles.filter((c) => c.done).length, points, mopping: !!cycles[cycles.length - 1]?.plan.mop, anchoring: !!cycles[cycles.length - 1]?.plan.anchors, located: !!map && lostFor < 15, mapTimes, cameraFound: frames.reduce((n, f) => n + (f.named ? 1 : 0), 0) };
  }

  // The kept pictures: [{ x, y, seen }] per light for each, the last being where the walk ended.
  function finish(atEnd = true) {
    if (atEnd) for (const c of cycles) if (!c.done) decode(c);
    const side = Math.max(W, H);
    const seenAt = frames.map((_, j) => sightings(j));
    const fullest = (from, to) => {
      let best = from;
      for (let j = from; j <= Math.min(to, frames.length - 1); j++) if (seenAt[j].size > seenAt[best].size) best = j;
      return best;
    };
    const apart = (i, j) => {
      const a = [];
      const b = [];
      for (const [light, p] of seenAt[i]) {
        const q = seenAt[j].get(light);
        if (q) {
          a.push([p[0] / side, p[1] / side]);
          b.push([q[0] / side, q[1] / side]);
        }
      }
      if (a.length < 6) return { shared: a.length, moved: Infinity };
      // Measured against how much of the picture the lights take up, so a small far-off shape
      // and a close-up one both count the same turn as the same movement.
      const cx = a.reduce((sum, p) => sum + p[0], 0) / a.length;
      const cy = a.reduce((sum, p) => sum + p[1], 0) / a.length;
      const spread = Math.sqrt(a.reduce((sum, p) => sum + (p[0] - cx) ** 2 + (p[1] - cy) ** 2, 0) / a.length);
      return { shared: a.length, moved: parallax(a, b) / (spread || 1) };
    };
    // Keep a picture whenever the camera has clearly moved to a new spot, or a good share of
    // the lights in view have changed, or simply a while has passed (lights on the outside of a
    // solid shape, like a wrapped tree, show little of the first until much of the second).
    let keys = [];
    const useful = seenAt.filter((m) => m.size >= 8).length;
    const longest = Math.max(20, Math.ceil(useful / 8));
    for (let step = 0.08; ; step *= 1.4) {
      keys = [];
      for (let j = 0; j < frames.length; j++) {
        if (seenAt[j].size < 8) continue;
        if (!keys.length) {
          keys.push(fullest(j, j + 6));
          j = keys[0];
          continue;
        }
        const last = keys[keys.length - 1];
        const { shared, moved } = apart(last, j);
        if (moved > step || j - last > longest || shared < Math.min(seenAt[last].size, seenAt[j].size) * 0.7) {
          const pick = fullest(j, j + 6);
          keys.push(pick);
          j = pick;
        }
      }
      if (keys.length <= MOST_VIEWS) break;
      if (step > 5) {
        // Still too many: keep an even spread of them.
        keys = Array.from({ length: MOST_VIEWS }, (_, k) => keys[Math.round((k * (keys.length - 1)) / (MOST_VIEWS - 1))]);
        break;
      }
    }
    kept = { keys: [...keys], between: keys.slice(1).map((j, k) => apart(keys[k], j)) };
    if (!keys.length) return null;
    // End on the picture where the walk stopped: that is where the lights will be watched from.
    const final = fullest(Math.max(keys[keys.length - 1] + 1, frames.length - 20), frames.length - 1);
    if (final < frames.length && seenAt[final]?.size >= 8 && final > keys[keys.length - 1]) {
      if (keys.length > 1 && apart(keys[keys.length - 1], final).moved < 0.05) keys.pop();
      keys.push(final);
    }
    const picture = (j) => {
      const points = Array.from({ length: count }, () => ({ x: 0, y: 0, seen: false }));
      for (const [light, p] of seenAt[j]) points[light] = { x: +(p[0] / W).toFixed(5), y: +(p[1] / H).toFixed(5), seen: true };
      return points;
    };
    const views = keys.map(picture);
    // Many more pictures from in between, evenly spread through the walk. They are not needed to
    // rough out the 3D map, but every extra sighting of a light pins its position down further
    // when the map is refined.
    const spare = [];
    for (let j = 0; j < frames.length; j++) if (seenAt[j].size >= 8 && !keys.includes(j)) spare.push(j);
    const budget = Math.min(most_more, spare.length);
    const chosen = Array.from({ length: budget }, (_, k) => spare[Math.floor(((k + 0.5) * spare.length) / budget)]);
    // A light in view only briefly lands in just a few of those, too few to tell a good
    // sighting from a poor one. So further pictures are added for the sake of such lights:
    // whichever picture shows the most lights still short of sightings, again and again.
    if (most_more) {
      const times = new Array(count).fill(0);
      for (const j of [...keys, ...chosen]) for (const light of seenAt[j].keys()) times[light]++;
      const taken = new Set([...keys, ...chosen]);
      for (let extra = 0; extra < FOR_BRIEF; extra++) {
        let best = -1;
        let most = 2; // worth a picture only if it helps at least three lights
        for (const j of spare) {
          if (taken.has(j)) continue;
          let helps = 0;
          for (const light of seenAt[j].keys()) if (times[light] < ENOUGH) helps++;
          if (helps > most) {
            most = helps;
            best = j;
          }
        }
        if (best < 0) break;
        taken.add(best);
        chosen.push(best);
        for (const light of seenAt[best].keys()) times[light]++;
      }
      chosen.sort((a, b) => a - b);
    }
    const more = chosen.map(picture);
    // The picture showing the most lights becomes the viewpoint itself; the rest go along with it.
    const shows = (v) => v.filter((q) => q.seen).length;
    const most = views.reduce((best, v, k) => (shows(v) > shows(views[best]) ? k : best), 0);
    const points = views.splice(most, 1)[0];
    return {
      count,
      aspect: W / H,
      points,
      frames: views,
      more,
      seen: points.filter((p) => p.seen).length,
      found: found.size,
    };
  }

  // The raw numbers, for working out why a scan went wrong.
  const debug = () => ({
    hold, bits, delay,
    frames: frames.map((f) => [Math.round(f.t), f.ids.length, +f.flips.toFixed(2), +f.redShare.toFixed(2)]),
    cycles: cycles.map((c) => ({ sent: c.sent.map(Math.round), end: Math.round(c.end), done: c.done, note: c.note, mop: c.plan.mop, anchors: !!c.plan.anchors })),
    tracks: tracks.length,
    known: frames.map((_, j) => sightings(j).size),
    kept,
  });

  return { bits, play, frame, cycle, progress, finish, debug, setMap, raw: () => ({ frames, tracks, map, sightings }) };
}

function bitCount(v) {
  let c = 0;
  for (; v; v &= v - 1) c++;
  return c;
}

// Runs a scan with the page's camera. It goes on until `until` settles (the user says they have
// walked far enough). Returns what calibrate() returns, plus `frames`: the other kept pictures.
// What to tell whoever is holding the camera, from scanner.progress().
export function guidance(now, count) {
  const g = now.guide;
  // Something wrong with how the camera is being held comes first.
  if (g.few) return 'Point the camera at the lights.';
  if (g.fast) return 'Slow down: the picture is moving too fast to follow the lights.';
  const tip = g.cropped ? ' Step back a little so the lights fit in the picture.' : '';
  if (!g.maps) return `${now.found} of ${count} lights recognised. Walk slowly round them.` + tip;
  const parts = [`${g.placed} of ${count} lights mapped.`];
  if (g.need) parts.push(`${g.need} more need seeing from another angle (ringed in amber): keep moving round.`);
  if (g.unseen) parts.push(`${g.unseen} not seen yet.`);
  if (g.stuck) parts.push('No more progress from here: try another side, or tap Finish.');
  else if (!g.need) parts.push(g.unseen ? 'Look for the missing ones, or tap Finish.' : 'Finishing.');
  else parts.push('It finishes by itself when they are all mapped.');
  return parts.join(' ') + tip;
}

// Films what the camera sees during a scan (the first 45 seconds) and hands it to the server
// afterwards, with when each step was sent, so a scan that went badly can be played back and
// studied. Does nothing where the browser cannot record.
function record(video) {
  try {
    const type = ['video/mp4', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    if (!type) return null;
    const recorder = new MediaRecorder(video.srcObject, { mimeType: type, videoBitsPerSecond: 3e6 });
    const parts = [];
    let began = 0;
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
    recorder.onstart = () => (began = Math.round(performance.now()));
    const stopped = new Promise((done) => (recorder.onstop = done));
    recorder.start();
    const stop = () => recorder.state !== 'inactive' && recorder.stop();
    const limit = setTimeout(stop, globalThis.TUNE?.FILM ?? 45000);
    return {
      async send(notes) {
        clearTimeout(limit);
        stop();
        await stopped;
        const name = Date.now();
        const kind = type.includes('mp4') ? 'mp4' : 'webm';
        const post = (ext, body) => fetch(`/api/recording/${name}.${ext}`, { method: 'POST', body }).catch(() => {});
        post('json', JSON.stringify({ ...notes, began }));
        post(kind, new Blob(parts, { type }));
      },
    };
  } catch {
    return null;
  }
}

export async function scan({ video, count, strings, sendFrame, onStatus, onProgress, signal, until, report = {} }) {
  // Every picture is searched for lights while the camera moves, so keep them small enough to
  // keep up: 640 along the longer side.
  const cam = makeCamera(video, Math.round(640 * Math.min(1, video.videoWidth / video.videoHeight)));
  const check = () => {
    if (signal?.aborted) throw new Error('Scan cancelled');
  };
  onStatus('Getting ready');
  await sendFrame(new Uint8Array(count * 3).map((_, i) => (i % 3 === 2 ? 255 : 0)));
  await sleep(500);
  const find = createFinder(cam.W, cam.H);
  // How fast pictures arrive when each one is also searched, which is what sets the pace.
  const times = [];
  for (let k = 0; k < 8; k++) {
    const f = await cam.frame();
    find(f.px);
    times.push(f.t);
  }
  const interval = Math.min(250, Math.max(10, median(times.slice(1).map((t, i) => t - times[i]))));
  const hold = Math.max(120, interval * 4);
  // The mid-scan map is made by a background worker where the browser has them.
  let worker = null;
  let solve = null;
  try {
    worker = new Worker(new URL('./map-worker.js', import.meta.url), { type: 'module' });
    const waiting = new Map();
    let asked = 0;
    worker.onmessage = ({ data }) => {
      waiting.get(data.id)?.(data.space);
      waiting.delete(data.id);
    };
    worker.onerror = () => {
      waiting.forEach((done) => done(null));
      waiting.clear();
    };
    solve = (views, strings) => new Promise((done) => (waiting.set(++asked, done), worker.postMessage({ id: asked, views, strings })));
  } catch {
    worker = null;
  }
  const scanner = createScanner({ count, W: cam.W, H: cam.H, hold, solve, guiding: !!solve, anchoring: !!solve && !!globalThis.TUNE?.ANCHOR });
  const film = record(video);
  const allSent = [];
  const rounds = []; // for the film's notes: where each round starts in allSent, and what it was
  const power = createPower();

  let playing = true;
  let failure = null;
  const player = (async () => {
    try {
      while (playing) {
        const sent = [];
        const steps = scanner.play();
        // The power was settled on rounds with every light at full; a mop-up round's dimmed
        // lights would only mislead it.
        power.paused = !!steps.plan.mop;
        rounds.push({ at: allSent.length, steps: steps.length, mop: steps.plan.mop, anchors: !!steps.plan.anchors || undefined, map: steps.map });
        for (const buf of steps) {
          if (!playing) return;
          await sendFrame(power.apply(buf));
          sent.push(performance.now());
          allSent.push(Math.round(performance.now()));
          await sleep(hold);
        }
        scanner.cycle(sent, performance.now(), steps.plan);
      }
    } catch (err) {
      failure = err;
    }
  })();

  let walking = true;
  until.then(() => (walking = false));
  onStatus('Walk slowly around the lights, keeping them in the picture.');
  let stopAt = Infinity;
  try {
    while (performance.now() < stopAt) {
      check();
      if (failure) throw failure;
      const f = await cam.frame();
      const dots = find(f.px);
      power.watch(dots);
      scanner.frame(f.t, dots);
      const now = scanner.progress();
      onProgress(now);
      if (!walking && stopAt === Infinity) {
        // Stop sending, and watch a moment longer so the last round's pictures all arrive.
        playing = false;
        stopAt = performance.now() + 900;
        onStatus('Working it out');
      } else if (walking && now.guide.complete) {
        // Every light that can be seen is pinned down: no need to wait for a tap.
        walking = false;
        report.finishedItself = true;
      } else if (walking && now.rounds) {
        onStatus(guidance(now, count));
      }
    }
  } finally {
    playing = false;
    await player;
    film?.send({ count, hold, reach: find.reach(), picture: [cam.W, cam.H], rounds, sent: allSent, power: power.trace });
  }
  worker?.terminate();
  const result = scanner.finish();
  if (typeof window !== 'undefined') window.lastScan = () => ({ reach: find.reach(), ...scanner.debug() });
  // The numbers that say how the run went, kept small enough to send to the server's log.
  const raw = scanner.debug();
  const every = Math.max(1, Math.ceil(raw.frames.length / 40));
  const gaps = raw.frames.slice(1).map((f, k) => f[0] - raw.frames[k][0]);
  Object.assign(report, {
    video: [video.videoWidth, video.videoHeight],
    picture: [cam.W, cam.H],
    count,
    reach: find.reach(),
    hold: Math.round(hold),
    pictures: raw.frames.length,
    gap: [Math.round(median(gaps)), Math.round(Math.max(0, ...gaps))],
    followed: raw.tracks,
    dots: raw.frames.filter((_, k) => k % every === 0).map((f) => f[1]),
    known: raw.known.filter((_, k) => k % every === 0),
    rounds: raw.cycles.map((c) => (c.anchors ? `anchors + ${c.mop.length}: ` : c.mop ? `mop-up of ${c.mop.length}: ` : '') + (c.note || 'not read')),
    power: power.trace.filter((_, k) => k % Math.max(1, Math.ceil(power.trace.length / 30)) === 0),
    kept: raw.kept?.keys.length ?? 0,
    mapTimes: scanner.progress().mapTimes,
    cameraFound: scanner.progress().cameraFound,
    found: result?.found ?? 0,
  });
  if (!result || result.found < 8) {
    throw new Error('Too few lights were recognised. Dim the room, move more slowly, and keep the lights in the picture.');
  }
  estimateHidden(result.points, strings);
  return result;
}
