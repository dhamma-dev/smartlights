// Fast calibration: every light blinks its own code at the same time, red for 1 and blue for 0.
//
// - Each bit is shown twice, as a pattern and then its inverse, and decoded from the difference.
//   Where two glows overlap, the brighter light wins every bit, so the pixel still reads as a real light.
// - All lights stay lit at full value throughout, so the camera's exposure does not move, and the
//   signal is a colour change (red minus blue), which brightness flicker cannot fake.
// - Codes are 16 bits with error checking, so mixed or reflected pixels rarely form a valid code.
// - Every picture is recorded while the pattern plays, and all the deciding happens afterwards:
//   the camera's delay is read from the recording, and each step uses its steadiest picture.

const BITS = 16;
const TOLERANCE = 12; // smallest red-minus-blue change that counts, in half-levels (so 24 of 255)

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

// A 640-wide view of the camera (or `W` wide). frame() waits for the next new picture and returns it with its time.
export function makeCamera(video, W = 640) {
  if (!video.videoWidth) throw new Error('The camera is not giving a picture yet. Try again in a moment.');
  const H = Math.round((W * video.videoHeight) / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const frame = () =>
    new Promise((resolve) => {
      let done = false;
      const take = (t) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        ctx.drawImage(video, 0, 0, W, H);
        resolve({ t, px: ctx.getImageData(0, 0, W, H).data });
      };
      const timer = setTimeout(() => take(performance.now()), 250);
      video.requestVideoFrameCallback?.((now, meta) => {
        const shown = meta?.presentationTime;
        take(Math.abs(shown - performance.now()) < 500 ? shown : performance.now());
      });
    });

  return { W, H, frame };
}

// Extended Hamming(16,11) code: any two lights' codes differ in at least 4 of the 16 bits.
export function codeword(index) {
  let word = 0;
  for (let pos = 1, d = 0; pos < 16; pos++) {
    if ((pos & (pos - 1)) === 0) continue; // positions 1, 2, 4, 8 hold check bits
    if ((index >> d++) & 1) word |= 1 << pos;
  }
  for (let check = 1; check < 16; check <<= 1) {
    let parity = 0;
    for (let pos = 1; pos < 16; pos++) if (pos & check) parity ^= (word >> pos) & 1;
    if (parity) word |= 1 << check;
  }
  let parity = 0;
  for (let pos = 1; pos < 16; pos++) parity ^= (word >> pos) & 1;
  return word | parity;
}

// Redness of every pixel: (red - blue) / 2, which fits in a signed byte.
function redness(px, out) {
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = (px[j] - px[j + 2]) >> 1;
  return out;
}

// Follows the picture as the hand holding the camera drifts. Every light is lit in every picture
// (red or blue), so the pattern of bright spots is always the same, only shifted. Given a
// reference picture's brightness and the pixels that belong to lights, the returned function
// says how far a later picture has slid: what was at (x, y) is now at (x + shift.x, y + shift.y).
// It walks downhill from the last answer, so it costs little and follows slow drift any distance.
function follow(ref, W, H, pixels, reach = 8) {
  const every = Math.max(1, Math.floor(pixels.length / 1500));
  const xs = [];
  const ys = [];
  const want = [];
  for (let c = 0; c < pixels.length; c += every) {
    const p = pixels[c];
    xs.push(p % W);
    ys.push((p / W) | 0);
    want.push(ref[p]);
  }
  const k = xs.length;
  let px = null;
  const score = (dx, dy) => {
    let sum = 0;
    for (let c = 0; c < k; c++) {
      const x = Math.min(W - 1, Math.max(0, xs[c] + dx));
      const y = Math.min(H - 1, Math.max(0, ys[c] + dy));
      const j = (y * W + x) * 4;
      sum += Math.abs((px[j] > px[j + 2] ? px[j] : px[j + 2]) - want[c]);
    }
    return sum;
  };
  // Where the lowest point lies between three evenly spaced scores, as a fraction of a step.
  const dip = (a, b, c) => (a + c - 2 * b > 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * (a + c - 2 * b)))) : 0);
  let cx = 0;
  let cy = 0;
  // With `far`, the picture may have slid a long way since the reference (it was taken in an
  // earlier pass), and walking downhill among many similar lights would stop at the wrong ones:
  // first try every shift up to `far` pixels, coarsely, and start from the best.
  return (picture, far = 0) => {
    px = picture;
    if (far) {
      let least = Infinity;
      for (let dy = -far; dy <= far; dy += 2) {
        for (let dx = -far; dx <= far; dx += 2) {
          const s = score(dx, dy);
          if (s < least) {
            least = s;
            cx = dx;
            cy = dy;
          }
        }
      }
    }
    let best = score(cx, cy);
    for (let hop = 0; hop < reach; hop++) {
      let bx = cx;
      let by = cy;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (!dx && !dy) continue;
          const s = score(cx + dx, cy + dy);
          if (s < best) {
            best = s;
            bx = cx + dx;
            by = cy + dy;
          }
        }
      }
      const edge = Math.abs(bx - cx) === 2 || Math.abs(by - cy) === 2;
      cx = bx;
      cy = by;
      if (!edge) break;
    }
    return {
      x: cx + dip(score(cx - 1, cy), best, score(cx + 1, cy)),
      y: cy + dip(score(cx, cy - 1), best, score(cx, cy + 1)),
    };
  };
}

// Brightness whichever colour a light is showing: the larger of red and blue.
function brightness(px, n) {
  const out = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) out[i] = px[j] > px[j + 2] ? px[j] : px[j + 2];
  return out;
}

// Runs one coded pass over the lights listed in `lit` (the others stay off).
// Returns a Map from light index to its position { x, y } in 0..1 of the camera image, as the
// camera stood at the start of the pass. `found.anchor` describes that picture; hand it to a later
// pass as `anchor` and that pass's positions are given as this pass's camera saw them, however
// the camera has drifted in between (it needs this pass to have lit every light).
// `pace`: the least milliseconds a step is shown for. A phone kept busy may give fewer pictures while
// the pattern plays than it did just before it: `report.pace` says what they really called for.
export async function codedPass({ cam, count, lit, sendFrame, check, onStep, report, anchor = null, pace = 0 }) {
  const { W, H } = cam;
  const n = W * H;
  const scratch = new Int8Array(n);
  const grab = async (out = new Int8Array(n)) => {
    const f = await cam.frame();
    return { t: f.t, s: redness(f.px, out), px: f.px };
  };
  const paint = (isRed) => {
    const buf = new Uint8Array(count * 3);
    for (const i of lit) buf[i * 3 + (isRed(i) ? 0 : 2)] = 255;
    return buf;
  };
  const allBlue = paint(() => false);
  const allRed = paint(() => true);
  // How many pixels are clearly redder in `s` than in `ref`.
  const redder = (s, ref) => {
    let c = 0;
    for (let i = 0; i < n; i += 2) if (s[i] - ref[i] > TOLERANCE) c++;
    return c;
  };

  // 1. All blue: the reference picture, the camera's frame rate, and how noisy it is.
  await sendFrame(allBlue);
  await sleep(600);
  const times = [];
  let blue = null;
  let earlier = null;
  for (let k = 0; k < 6; k++) {
    const f = await grab();
    times.push(f.t);
    earlier = blue;
    blue = f.s;
  }
  const interval = Math.min(250, Math.max(10, median(times.slice(1).map((t, i) => t - times[i]))));
  const floor = redder(blue, earlier) * 3 + 6;
  check();

  // 2. All red, then all blue again: a reference picture of each, and proof the camera sees the change.
  await sendFrame(allRed);
  const redAt = performance.now();
  const watched = [];
  let red = null;
  let lights = null; // how bright each pixel is in that all-red picture: what later pictures are lined up to
  let previous = -1;
  while (performance.now() - redAt < 1500 && !red) {
    const f = await grab();
    const c = redder(f.s, blue);
    watched.push({ t: f.t, c });
    if (c >= floor && Math.abs(c - previous) <= c * 0.1) {
      red = f.s;
      lights = brightness(f.px, n);
    }
    previous = c;
  }
  const most = Math.max(...watched.map((w) => w.c));
  Object.assign(report, { lit: lit.length, interval: Math.round(interval), changed: [most, floor] });
  if (!red) {
    throw new Error(
      `The camera cannot see the lights change (${most} pixels changed, needs ${floor}). ` +
        'Point it at the lights and prop it up so it stays still.',
    );
  }
  // Back to all blue, and wait until the camera shows it.
  await sendFrame(allBlue);
  const blueAt = performance.now();
  while (performance.now() - blueAt < 1500) {
    const f = await grab(scratch);
    if (redder(f.s, blue) <= most * 0.2) break;
  }
  check();

  // Only pixels that changed between all-blue and all-red can belong to a light. From here on,
  // just those pixels are kept from every picture.
  const cand = [];
  for (let p = 0; p < n; p++) if (red[p] - blue[p] > TOLERANCE) cand.push(p);
  const m = cand.length;
  const levelOf = (full) => {
    let sum = 0;
    for (let c = 0; c < m; c++) sum += full[cand[c]];
    return sum / m;
  };
  const mid = (levelOf(blue) + levelOf(red)) / 2; // average redness halfway between all blue and all red

  // 3. Play the code and record every picture. Nothing is decided while it plays.
  //
  // The camera's delay is not steady (a phone's can wander by a quarter of a second), so it is
  // read from the recording itself, afresh for every bit. A blue-to-red mark opens the code, and a
  // red-to-blue mark closes it so the recording knows when it has seen everything.
  const hold = Math.max(120, interval * 4, pace);
  const codes = new Map(lit.map((i) => [i, codeword(i)]));
  const steps = [];
  for (let bit = 0; bit < BITS; bit++) {
    steps.push(paint((i) => (codes.get(i) >> bit) & 1));
    steps.push(paint((i) => !((codes.get(i) >> bit) & 1)));
  }
  const play = [allRed, ...steps, allRed, allBlue];

  // The camera is held by hand, so each picture is first lined up with the reference one, and a
  // candidate pixel's redness is read from where that spot has moved to.
  const steady = globalThis.TUNE?.STEADY ?? true;
  const shiftOf = follow(lights, W, H, cand);
  const candX = Int16Array.from(cand, (p) => p % W);
  const candY = Int16Array.from(cand, (p) => (p / W) | 0);
  let shift = { x: 0, y: 0 };
  let furthest = 0;
  const frames = []; // { t, s: redness of the candidate pixels, level: their average }
  let recording = true;
  const recorder = (async () => {
    while (recording && frames.length < 800) {
      const f = await cam.frame();
      const px = f.px;
      const s = new Int8Array(m);
      let sum = 0;
      if (steady) shift = shiftOf(px);
      furthest = Math.max(furthest, Math.hypot(shift.x, shift.y));
      const ix = Math.floor(shift.x);
      const iy = Math.floor(shift.y);
      const fx = shift.x - ix;
      const fy = shift.y - iy;
      if (Math.abs(shift.x) < 0.05 && Math.abs(shift.y) < 0.05) {
        for (let c = 0; c < m; c++) {
          const j = cand[c] * 4;
          sum += s[c] = (px[j] - px[j + 2]) >> 1;
        }
      } else {
        // Between pixels: blend the four around the spot.
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        for (let c = 0; c < m; c++) {
          const x = Math.min(W - 2, Math.max(0, candX[c] + ix));
          const y = Math.min(H - 2, Math.max(0, candY[c] + iy));
          const j = (y * W + x) * 4;
          const k = j + W * 4;
          const v = (px[j] - px[j + 2]) * w00 + (px[j + 4] - px[j + 6]) * w10 + (px[k] - px[k + 2]) * w01 + (px[k + 4] - px[k + 6]) * w11;
          sum += s[c] = v / 2;
        }
      }
      frames.push({ t: f.t, s, level: sum / m });
    }
  })();

  await sleep(interval * 3); // a few steady all-blue pictures before the first mark
  const sent = [];
  try {
    for (let k = 0; k < play.length; k++) {
      if (k % 2 === 0) check();
      await sendFrame(play[k]);
      sent.push(performance.now());
      onStep((k + 1) / play.length);
      await sleep(hold);
    }
  } catch (err) {
    recording = false; // (stopped, or the lights could not be reached: the camera is let go too)
    throw err;
  }
  // Keep recording until the final all-blue has clearly arrived.
  const ended = sent[sent.length - 1];
  while (performance.now() - ended < 1500) {
    const tail = frames.slice(-2);
    if (tail.length === 2 && tail.every((f) => f.t > ended && f.level < mid)) break;
    await sleep(interval);
  }
  recording = false;
  await recorder;

  // Where this pass's reference picture sits in an earlier pass's: light everything as that pass
  // had it, and line the two up. Added to every position at the end.
  let slip = { x: 0, y: 0 };
  if (anchor && steady) {
    const all = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) all[i * 3 + 2] = 255;
    await sendFrame(all);
    // Watch the other lights come on. The last picture before they do says where this pass's own
    // spots are (once every light is lit they cannot be followed: a missed light's brighter
    // neighbours would be taken for it); the first steady picture after says where the earlier
    // pass's are. The two are a few hundredths of a second apart, so the hand has hardly moved.
    // How much of the picture is as bright as a light: the room itself does not count.
    const usual = median(Array.from({ length: Math.min(500, anchor.cand.length) }, (_, k) => anchor.lights[anchor.cand[Math.floor((k * anchor.cand.length) / 500)]]));
    const glow = (px) => {
      let sum = 1;
      for (let j = 0; j < n * 4; j += 28) if ((px[j] > px[j + 2] ? px[j] : px[j + 2]) > usual * 0.6) sum++;
      return sum;
    };
    const began = performance.now();
    let dark = null; // how bright the picture is with only this pass's lights
    let last = shift;
    let before = 0;
    let f = null;
    for (;;) {
      f = await cam.frame();
      const level = glow(f.px);
      dark ??= level;
      const on = level > dark * (1 + 0.4 * (count / lit.length - 1));
      const waited = performance.now() - began;
      // (In a bright room the lights coming on may not show in the total. Then nothing after the
      // first tenth of a second is trusted to be "before", and half a second is taken as "after".)
      if (!on && waited < 100) {
        // (A sudden jump is the other lights arriving before the total shows it.)
        const now = shiftOf(f.px);
        if (Math.hypot(now.x - last.x, now.y - last.y) < 4) last = now;
      }
      else if (on && Math.abs(level - before) < level * 0.04) break;
      before = level;
      if (waited > 500) break;
    }
    const here = follow(anchor.lights, W, H, anchor.cand)(f.px, Math.round(W / 8)); // the earlier picture's spots, in this one
    shift = last;
    slip = { x: shift.x - here.x, y: shift.y - here.y };
    report.slip = [Math.round(slip.x * 10) / 10, Math.round(slip.y * 10) / 10];
  }

  const found = new Map();
  found.anchor = { lights, cand };
  const played = frames.filter((f) => f.t > sent[0] && f.t < ended);
  const gaps = played.slice(1).map((f, k) => f.t - played[k].t).sort((a, b) => a - b);
  report.pace = Math.round(Math.min(600, (gaps[Math.floor(gaps.length * 0.8)] || interval) * 4));
  Object.assign(report, { hold: Math.round(hold), frames: frames.length, moved: Math.round(furthest * 10) / 10 });

  // How much each picture differs from the one before it. A picture caught while the lights were
  // changing differs from both its neighbours; a clean one matches at least one of them.
  const change = frames.map((f, j) => {
    if (!j) return Infinity;
    const before = frames[j - 1].s;
    let sum = 0;
    for (let c = 0; c < m; c++) sum += Math.abs(f.s[c] - before[c]);
    return sum / m;
  });
  change.push(Infinity);
  const unsteady = (j) => Math.min(change[j], change[j + 1]);
  const between = (j) => (frames[j - 1].t + frames[j].t) / 2; // when the change into picture j happened
  const steadiest = (list) => list.reduce((best, j) => (best < 0 || unsteady(j) < unsteady(best) ? j : best), -1);

  // The starting mark: the first picture that is mostly red.
  const first = frames.findIndex((f) => f.level > mid);
  if (first < 1) {
    report.marks = 'not seen';
    return found;
  }
  let delay = between(first) - sent[0];
  const delays = [delay];

  // Each bit carries its own mark: going from a pattern to its inverse flips every light at once,
  // the biggest change anywhere near it. Find that flip close to where the last known delay says
  // it should be, take the delay afresh from it, and use the steadiest picture on either side.
  const shots = [];
  let missed = 0;
  let worst = 0;
  for (let bit = 0; bit < BITS; bit++) {
    const shown = sent[1 + bit * 2]; // when the pattern was sent
    const flipped = sent[2 + bit * 2]; // when its inverse was sent
    const after = sent[3 + bit * 2]; // when the next thing was sent
    let flip = -1;
    for (let j = 1; j < frames.length; j++) {
      if (Math.abs(between(j) - (flipped + delay)) > hold * 0.6) continue;
      if (flip < 0 || change[j] > change[flip]) flip = j;
    }
    if (flip < 1 || flip >= frames.length - 1) {
      missed++;
      shots.push(null, null);
      continue;
    }
    const at = between(flip);
    delay = at - flipped;
    delays.push(delay);
    const before = [];
    const later = [];
    for (let j = 0; j < frames.length; j++) {
      const t = frames[j].t;
      if (j < flip && t >= at - (flipped - shown) + interval * 1.2) before.push(j);
      if (j > flip && t <= at + (after - flipped) - interval * 0.5) later.push(j);
    }
    const a = before.length ? steadiest(before) : flip - 1;
    const b = later.length ? steadiest(later) : flip + 1;
    worst = Math.max(worst, unsteady(a), unsteady(b));
    shots.push(frames[a].s, frames[b].s);
  }
  Object.assign(report, {
    delay: [Math.round(Math.min(...delays)), Math.round(Math.max(...delays))],
    missedSteps: missed,
    unsteady: Math.round(worst * 10) / 10,
  });
  if (missed) return found;

  // 4. Decode every candidate pixel. `skip` leaves one bit out: any two codes differ in at least
  // four bits, so fifteen of the sixteen still name a light without doubt.
  const lookups = new Map(); // skip -> (code without that bit -> light index)
  const lookupFor = (skip) => {
    if (!lookups.has(skip)) {
      const mask = skip < 0 ? 0xffff : 0xffff & ~(1 << skip);
      lookups.set(skip, { mask, table: new Map([...codes].map(([i, word]) => [word & mask, i])) });
    }
    return lookups.get(skip);
  };
  const decode = (skip) => {
    const { mask, table } = lookupFor(skip);
    const hits = new Map(); // light index -> [pixel, strength, pixel, strength, ...]
    let valid = 0;
    for (let c = 0; c < m; c++) {
      const p = cand[c];
      const swing = red[p] - blue[p];
      let word = 0;
      let weakest = Infinity;
      let total = 0;
      for (let bit = 0; bit < BITS; bit++) {
        if (bit === skip) continue;
        const d = shots[bit * 2][c] - shots[bit * 2 + 1][c];
        const size = Math.abs(d);
        if (size < weakest) weakest = size;
        total += size;
        if (d > 0) word |= 1 << bit;
      }
      // A pixel shared evenly between two lights swings weakly on the bits where they differ.
      if (weakest < Math.max(TOLERANCE / 2, swing * 0.35)) continue;
      const index = table.get(word & mask);
      if (index === undefined) continue;
      valid++;
      if (!hits.has(index)) hits.set(index, []);
      hits.get(index).push(p, total);
    }
    return { hits, valid };
  };

  // If one step's pictures were spoiled, every light's code comes out wrong at that bit. So also
  // try leaving each bit out in turn, and keep that reading only if it is clearly better.
  let best = decode(-1);
  let dropped = -1;
  for (let bit = 0; bit < BITS; bit++) {
    const attempt = decode(bit);
    if (attempt.valid > best.valid * 1.5 + 30 && attempt.hits.size > best.hits.size) {
      best = attempt;
      dropped = bit;
    }
  }
  const { hits, valid } = best;
  if (dropped >= 0) report.droppedBit = dropped;

  // A light is the strongest pixel carrying its code plus its close neighbours. Ignoring far-away
  // pixels with the same code keeps reflections from dragging the position off.
  for (const [index, list] of hits) {
    let best = 0;
    for (let k = 0; k < list.length; k += 2) if (list[k + 1] > list[best + 1]) best = k;
    const bx = list[best] % W;
    const by = (list[best] - bx) / W;
    let sum = 0;
    let sx = 0;
    let sy = 0;
    let pixels = 0;
    for (let k = 0; k < list.length; k += 2) {
      const x = list[k] % W;
      const y = (list[k] - x) / W;
      const w = list[k + 1];
      if (Math.abs(x - bx) > 8 || Math.abs(y - by) > 8 || w < list[best + 1] * 0.3) continue;
      sum += w;
      sx += w * x;
      sy += w * y;
      pixels++;
    }
    if (pixels >= 3) found.set(index, { x: (sx / sum + 0.5 + slip.x) / W, y: (sy / sum + 0.5 + slip.y) / H });
  }
  Object.assign(report, { candidates: m, valid, found: found.size });
  return found;
}
