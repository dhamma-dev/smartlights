// What the lights blink during the new scan, so that the camera can tell which is which: every
// light shows red or blue at each step of a round, in an order of its own.
//
// 'paired' (the first walks were filmed with this, and their recordings are gone through with it):
//   all red, all blue, then every bit of the light's 12-bit code as red-or-blue followed by its
//   opposite. 26 steps a round for a hundred lights, and a light could be told from the others
//   only after most of a round: about three seconds of following one dot.
//
// 'even': all red, all blue, then one step for each place of the light's word. Every word is red
//   in exactly half its places, so that a dot of one steady colour (a gap of sky between the
//   needles, another lamp) can never pass for a light, which is what the opposites were for; any
//   two words differ in at least four places, as before. 16 steps a round for a hundred lights,
//   and every step tells something new: a light is told from the others in little more than half
//   the time.
//
// Nothing here touches the page.

import { codeword } from './coded.js';

const ones = (x) => {
  let n = 0;
  for (; x; x &= x - 1) n++;
  return n;
};

// The longest stretch of one colour in a round as shown: red, blue, then the word's places.
function longestRun(word, places) {
  const shown = [1, 0];
  for (let b = 0; b < places; b++) shown.push((word >> b) & 1);
  let longest = 1;
  for (let from = 0; from < shown.length; from++) {
    let n = 1;
    while (n < shown.length && shown[(from + n) % shown.length] === shown[from]) n++;
    if (n > longest) longest = n;
  }
  return longest;
}

// `count` words of the fewest places that will do, each red in half its places, any two differing
// in four places or more; the liveliest blinkers (no long stretch of one colour) are taken first.
// Lights next to each other on the wire are next to each other in the picture, where one bulb's
// glow can spoil the other's colour: so they are given words that differ in many places.
function evenWords(count) {
  for (let places = 8; places <= 24; places += 2) {
    const all = [];
    for (let w = 0; w < 1 << places; w++) if (ones(w) === places / 2) all.push(w);
    const run = new Map(all.map((w) => [w, longestRun(w, places)]));
    all.sort((a, b) => run.get(a) - run.get(b) || a - b);
    const taken = [];
    for (const w of all) {
      if (taken.every((t) => ones(w ^ t) >= 4)) taken.push(w);
      if (taken.length >= count) break;
    }
    if (taken.length < count) continue;
    const words = [taken[0]];
    const left = new Set(taken.slice(1));
    while (left.size) {
      let best = null;
      let bestApart = -1;
      for (const w of left) {
        let apart = Infinity;
        for (let back = 1; back <= 3 && back <= words.length; back++) apart = Math.min(apart, ones(w ^ words[words.length - back]));
        if (apart > bestApart) ((bestApart = apart), (best = w));
      }
      words.push(best);
      left.delete(best);
    }
    return { places, words };
  }
  throw new Error(`No blink pattern for ${count} lights`);
}

const made = new Map();

// Returns { kind, steps, places, shows }: shows[light][step of the round] is +1 for red, -1 for blue.
export function makePattern(count, kind = 'even') {
  const key = `${kind}:${count}`;
  if (made.has(key)) return made.get(key);
  let pattern;
  if (kind === 'paired') {
    const codes = Array.from({ length: count }, (_, i) => codeword(i));
    const bits = 32 - Math.clz32(codes.reduce((all, w) => all | w, 0));
    const steps = 2 + 2 * bits;
    const shows = codes.map((code) => {
      const p = new Int8Array(steps);
      p[0] = 1;
      p[1] = -1;
      for (let b = 0; b < bits; b++) {
        p[2 + 2 * b] = (code >> b) & 1 ? 1 : -1;
        p[3 + 2 * b] = -p[2 + 2 * b];
      }
      return p;
    });
    pattern = { kind, steps, places: bits, shows };
  } else if (kind === 'even') {
    const { places, words } = evenWords(count);
    const steps = 2 + places;
    const shows = words.map((word) => {
      const p = new Int8Array(steps);
      p[0] = 1;
      p[1] = -1;
      for (let b = 0; b < places; b++) p[2 + b] = (word >> b) & 1 ? 1 : -1;
      return p;
    });
    pattern = { kind, steps, places, shows };
  } else {
    throw new Error(`Unknown blink pattern "${kind}"`);
  }
  made.set(key, pattern);
  return pattern;
}
