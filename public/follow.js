// Follows each white-centred dot from picture to picture through a walk, and reads the code it
// blinks, so that every dot is known for the light it claims to be.
//
// The camera's turning (turning.js) says where a dot should be in the next picture if only the
// camera turned; what is left over, from the camera moving, changes slowly and is carried along
// as the dot's own drift. A dot is thus kept through the blinking, when it changes colour, and
// picked up again after a few pictures in which it was not found.
//
// The codes are read against the clock of the pattern itself: when each step was sent is known,
// and how long the lights and the camera take to show it is found from the pictures (the share
// of red dots in each picture rises and falls with the pattern). A dot is not decoded bit by bit:
// which lights there are is known, so its colours are held against what each of them was showing,
// step by step, and it is the light that fits, if one fits clearly better than every other. That
// reads a dot from the fewest steps that tell its light from every other (about three seconds
// of it with the 'paired' pattern of the first walks, half that with 'even': see pattern.js), and
// from a dot whose colour is sometimes spoiled (see SPOILED). Where two dots cross in the picture, what is followed may be one light
// before and another after: such a dot is read round by round, and counts as a dot of each.
//
// Nothing here touches the page, so it runs the same in a worker or in Node.

import { makePattern } from './pattern.js';

// (Whatever is counted in pictures here is counted in thirtieths of a second: with the camera at
// 60 pictures a second there are two pictures to each, and the counts are doubled. See `per`.)
const GATE = 9; // pixels: how far from where it should be a dot may turn up
const LOST = 14; // pictures a dot may go unseen before it is given up
const START = 5; // pixels of white a dot needs to be taken up
const LEAST = 3; // and to be followed
const READ_AFTER = 1000; // milliseconds a dot must have been followed before its code is read (less, as the steps are shorter)
// A light takes a moment to change colour in the pictures: what a picture shows counts for a
// step only from this share of the way through it, to this.
// With the camera at 60 pictures a second the steps are made shorter (QUICK: under this many
// milliseconds, of late), and the change, which takes as long as ever, is a bigger share of them. There
// it is counted in milliseconds, as measured on three walks at the ordinary pace, by night and
// by day: the old colour begins to go 12 ms before the clock's own mark for the step, and the
// new one is there 14 to 16 ms after it.
const SETTLED = 0.12;
const UNTIL = 0.95;
const QUICK = 110;
const SETTLED_MS = 15.6;
const UNTIL_MS = 12;
// How much one step of a dot speaks for a light, as the gain in likelihood over a dot that is red
// or blue at random. Blue films stronger than red, so with the camera close, a red bulb beside a
// blue one is often seen blue (its neighbour's glow lies over its own): that is SPOILED, and it
// costs a light little. Red seen while the light was showing blue next to never happens.
const SAME = 0.5;
const SPOILED = -1.2;
const WRONG = -3;
const NEED = 5; // how much must speak for a light: ten steps' worth, a second and a bit
const CLEAR = 4; // and by how much it must beat the next light
const PARTS = 8; // at most this many lights in the life of one dot
// A dot read on a hint (see `hint`) must have shown its light's colours for HINTED steps, and every
// other likely light must be ruled out in BEATEN more steps than that light. Where the dot lies
// says which light it likely is, but not that it is a light of that place at all: the image of
// another light in a window or a bauble falls where it will. Among a hundred lights, three others
// on average show the same five steps as a given light; the same eight, one other does four
// times in ten. (It was five at first. On the walk of 20 Dec, done in 73 seconds, a dot in view
// for 1.4 seconds showed five steps that fit six lights, lay near where light 57 was looked
// for, and was read as 57: the light was marked as placed, 8 cm from its bulb, which the camera
// first saw two seconds later. Gone through again, that walk and five others place every light
// as soon with eight as with five, to within a second; on that walk five of the seven dots
// read on a hint that were not their light's bulb are read so no more.)
const HINTED = 8;
const BEATEN = 2;

// code: which pattern the lights are blinking (pattern.js). The first walks were filmed with
// 'paired', and a recording that does not say is one of those.
export function createFollower({ width, height, focal, count, hold = 130, code = 'paired' }) {
  // What each light shows at each step of a round: +1 red, -1 blue.
  const { steps, shows: patterns } = makePattern(count, code);
  // The share of the lights that is red at each step of a round.
  const redShare = new Float64Array(steps);
  for (let s = 0; s < steps; s++) redShare[s] = patterns.reduce((n, p) => n + (p[s] > 0), 0) / count;
  const cx = width / 2;
  const cy = height / 2;

  const times = []; // when each picture was taken
  const turns = []; // the camera's turning then (nine numbers), or null
  const shares = []; // the share of its coloured dots that were red, or NaN
  const sent = []; // [step counted from the start, when it was sent]
  const tracks = []; // { id, obs: [picture, x, y, colour (+1 red, -1 blue, 0 neither), size], p, v, last, light, parts }
  let live = [];
  let clock = null; // { lag, fit, pace, step: Int32Array, through: Float32Array, clean: Uint8Array }
  let per = 1; // pictures to a thirtieth of a second, as the last second of them came

  // Where a point of picture a falls in picture b if the camera only turned.
  function carried(p, a, b) {
    const A = turns[a];
    const B = turns[b];
    if (!A || !B) return p;
    const d = [(p[0] - cx) / focal, (p[1] - cy) / focal, 1];
    const w = [A[0] * d[0] + A[1] * d[1] + A[2] * d[2], A[3] * d[0] + A[4] * d[1] + A[5] * d[2], A[6] * d[0] + A[7] * d[1] + A[8] * d[2]];
    const c = [B[0] * w[0] + B[3] * w[1] + B[6] * w[2], B[1] * w[0] + B[4] * w[1] + B[7] * w[2], B[2] * w[0] + B[5] * w[1] + B[8] * w[2]];
    return c[2] > 0.05 ? [(focal * c[0]) / c[2] + cx, (focal * c[1]) / c[2] + cy] : [-1e6, -1e6];
  }

  // A step of the pattern went out: which (counted from the start of the walk), and when.
  function step(k, time) {
    sent.push([k, time]);
  }

  // A picture: when, the camera's turning then (or null), and the dots found in it, each
  // [x, y, size, colour, strength] as the finder gives them. Returns the dots now being
  // followed in it: [{ id, x, y, light, hinted }] (light is null until its code has been read;
  // hinted is true if it was read only on a hint: see `hint`).
  function picture(time, turning, dots) {
    const j = times.length;
    times.push(time);
    turns.push(turning);
    if (j % 30 === 29) {
      const gaps = [];
      for (let q = j - 28; q <= j; q++) gaps.push(times[q] - times[q - 1]);
      gaps.sort((a, b) => a - b);
      per = Math.min(4, Math.max(1, Math.round(33.3 / gaps[14])));
    }
    let red = 0;
    let coloured = 0;
    const d = [];
    for (const [x, y, size, colour, strength] of dots) {
      const sign = colour > 14 ? 1 : colour < -14 ? -1 : 0;
      if (sign && strength > 0.3) (coloured++, (red += sign > 0));
      if (size >= LEAST) d.push([x, y, size, sign]);
    }
    shares.push(coloured > 5 ? red / coloured : NaN);
    if (j > 0) {
      for (const tr of live) {
        const p = carried(tr.p, j - 1, j);
        tr.p = [p[0] + tr.v[0], p[1] + tr.v[1]];
      }
    }
    // Each followed dot takes the nearest dot found, the longest-followed choosing first among
    // equals.
    const cand = [];
    // (By day there are some hundreds of each, in every picture: the dots are put in bands
    // across the picture first, so that a followed dot is tried only against those near it.)
    const bands = new Map();
    for (let i = 0; i < d.length; i++) {
      const b = Math.floor(d[i][1] / GATE);
      const band = bands.get(b);
      if (band) band.push(i);
      else bands.set(b, [i]);
    }
    live.forEach((tr, a) => {
      const [px, py] = tr.p;
      const b = Math.floor(py / GATE);
      const found = [];
      for (let near = b - 1; near <= b + 1; near++) {
        const band = bands.get(near);
        if (!band) continue;
        for (const i of band) {
          const dx = d[i][0] - px;
          if (dx >= GATE || dx <= -GATE) continue;
          const dist = Math.hypot(dx, d[i][1] - py);
          if (dist < GATE) found.push(i, dist);
        }
      }
      // In the dots' own order, as if each had been tried in turn.
      if (found.length > 2) {
        const order = [];
        for (let q = 0; q < found.length; q += 2) order.push(q);
        order.sort((x, y) => found[x] - found[y]);
        for (const q of order) cand.push([found[q + 1] - 0.02 * Math.min(tr.obs.length / per, 100), a, found[q]]);
      } else if (found.length) cand.push([found[1] - 0.02 * Math.min(tr.obs.length / per, 100), a, found[0]]);
    });
    cand.sort((p, q) => p[0] - q[0]);
    const taken = new Uint8Array(d.length);
    const fed = new Uint8Array(live.length);
    for (const [, a, i] of cand) {
      if (taken[i] || fed[a]) continue;
      taken[i] = fed[a] = 1;
      const tr = live[a];
      const gap = j - tr.last;
      tr.v = [0, 1].map((c) => Math.min(10, Math.max(-10, tr.v[c] + (0.35 * (d[i][c] - tr.p[c])) / gap)));
      tr.p = [d[i][0], d[i][1]];
      tr.last = j;
      tr.obs.push([j, d[i][0], d[i][1], d[i][3], d[i][2]]);
    }
    for (let i = 0; i < d.length; i++) {
      if (taken[i] || d[i][2] < START) continue;
      const tr = { id: tracks.length, obs: [[j, d[i][0], d[i][1], d[i][3], d[i][2]]], p: [d[i][0], d[i][1]], v: [0, 0], last: j, light: null, parts: null, settled: false, kept: null };
      tracks.push(tr);
      live.push(tr);
    }
    live = live.filter((tr) => j - tr.last <= (tr.obs.length >= 6 * per ? LOST : 3) * per);
    return live.filter((tr) => tr.last === j).map((tr) => ({ id: tr.id, x: tr.p[0], y: tr.p[1], light: tr.light, hinted: tr.light !== null && !!tr.parts?.hinted }));
  }

  // From what share of the way through a step to what share the pictures show it plainly (see
  // SETTLED), for steps `long` milliseconds long at a pace of `pace`.
  const plain = (pace, long) => (pace < QUICK ? [Math.max(SETTLED, SETTLED_MS / long), Math.min(UNTIL, 1 - UNTIL_MS / long)] : [SETTLED, UNTIL]);

  // Sets the pattern's clock by the pictures: how long after a step is sent do they show it?
  function setClock() {
    const n = times.length;
    if (sent.length < steps || n < 60) return null;
    const stepOf = new Int32Array(n);
    const through = new Float32Array(n);
    const clean = new Uint8Array(n); // 1 where the picture shows its step plainly, not the change into it or out of it
    // How long the steps are of late.
    const gaps = [];
    for (let s = Math.max(1, sent.length - 33); s < sent.length; s++) gaps.push(sent[s][1] - sent[s - 1][1]);
    gaps.sort((a, b) => a - b);
    const pace = gaps.length ? gaps[gaps.length >> 1] : hold;
    const lay = (lag) => {
      let s = 0;
      for (let j = 0; j < n; j++) {
        while (s + 1 < sent.length && sent[s + 1][1] + lag <= times[j]) s++;
        const from = sent[s][1] + lag;
        const to = s + 1 < sent.length ? sent[s + 1][1] + lag : from + (pace < QUICK ? pace : hold);
        const long = to - from;
        stepOf[j] = times[j] >= from ? sent[s][0] : -1;
        through[j] = (times[j] - from) / long;
        const [lo, hi] = plain(pace, long);
        clean[j] = stepOf[j] >= 0 && through[j] > lo && through[j] < hi ? 1 : 0;
      }
    };
    const fit = (lag) => {
      lay(lag);
      let [k, sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0, 0];
      for (let j = 0; j < n; j++) {
        if (stepOf[j] < 0 || through[j] > 1 || Number.isNaN(shares[j])) continue;
        const a = shares[j];
        const b = redShare[stepOf[j] % steps];
        (k++, (sa += a), (sb += b), (saa += a * a), (sbb += b * b), (sab += a * b));
      }
      const va = saa - (sa * sa) / k;
      const vb = sbb - (sb * sb) / k;
      return k > 30 && va > 0 && vb > 0 ? (sab - (sa * sb) / k) / Math.sqrt(va * vb) : -1;
    };
    let best = [-2, 0];
    for (let lag = -50; lag <= 400; lag += 10) {
      const c = fit(lag);
      if (c > best[0]) best = [c, lag];
    }
    for (let lag = best[1] - 8; lag <= best[1] + 8; lag += 2) {
      const c = fit(lag);
      if (c > best[0]) best = [c, lag];
    }
    lay(best[1]);
    clock = { lag: best[1], fit: best[0], pace, step: stepOf, through, clean };
    return clock;
  }

  // What colour a light shows at a step: +1 red, -1 blue.
  const shown = (light, k) => patterns[light][k % steps];
  // Which step a picture taken at `time` shows (counted from the start of the walk), by the clock
  // as last set; null while the lights are changing from one step to the next, or if that cannot
  // be said yet. (For whoever must know what a light is showing in the picture just taken, before
  // the clock is next set.)
  function showing(time) {
    if (!clock || !sent.length) return null;
    let s = sent.length - 1;
    while (s > 0 && sent[s][1] + clock.lag > time) s--;
    const from = sent[s][1] + clock.lag;
    if (time < from) return null;
    const long = s + 1 < sent.length ? sent[s + 1][1] - sent[s][1] : clock.pace < QUICK ? clock.pace : hold;
    const through = (time - from) / long;
    const [lo, hi] = plain(clock.pace, long);
    return through > lo && through < hi ? sent[s][0] : null;
  }

  // What a followed dot has shown of late, step by step: [[step, +1 red or -1 blue]], the newest
  // first, from the pictures that show their step plainly (a step in which the dot was as often
  // the one colour as the other is left out). Kept until the dot is seen again.
  const LATELY = 16; // steps
  function lately(tr) {
    if (tr.lately && tr.lately.upTo === tr.obs.length && tr.lately.lag === clock?.lag) return tr.lately.list;
    const list = [];
    let at = null; // the step being counted, and how often the dot was red and blue in it
    let net = 0;
    for (let n = tr.obs.length - 1; n >= 0 && list.length < LATELY; n--) {
      const [j, , , sign] = tr.obs[n];
      const k = clock && j < clock.step.length ? (clock.clean[j] ? clock.step[j] : null) : showing(times[j]);
      if (k === null || k < 0) continue;
      if (k !== at) {
        if (at !== null && net) list.push([at, net > 0 ? 1 : -1]);
        at = k;
        net = 0;
      }
      net += sign;
    }
    if (at !== null && net && list.length < LATELY) list.push([at, net > 0 ? 1 : -1]);
    tr.lately = { upTo: tr.obs.length, lag: clock?.lag, list };
    return list;
  }
  // Whether a followed dot could be a given light, going by its colours of late: false if it
  // has shown the other colour than that light in more steps than a light's own dot ever does
  // (one in six, and never in fewer than six). A dot's own light is next to never ruled out; any
  // other light is ruled out by half the steps there are to go by, one after the other.
  // `fits` gives the count itself: { steps, against }.
  function fits(id, light) {
    const list = clock ? lately(tracks[id]) : [];
    const p = patterns[light];
    let against = 0;
    for (const [k, sign] of list) if (p[k % steps] !== sign) against++;
    return { steps: list.length, against };
  }
  const could = (id, light) => {
    const { steps: told, against } = fits(id, light);
    return against <= Math.floor(told / 6);
  };

  // A hint: this dot is likely `light` (where it lies in the picture says so: see bearings.js),
  // and if not that, then one of `others`. To tell a light from all hundred by its blinking takes
  // ten steps of the pattern and more; to tell it from the handful it could be takes few. So a
  // dot with a hint, which the reading proper has nothing to say about yet, is read as that light
  // once it has shown the light's colours for HINTED steps (with no more against than its own dot
  // would show) and each of the others is ruled out by BEATEN steps more. light: null withdraws
  // the hint.
  function hint(id, light, others = []) {
    const tr = tracks[id];
    if (!tr) return;
    const had = tr.hint;
    if (light === null) tr.hint = null;
    else if (!had || had.light !== light || had.others.length !== others.length || had.others.some((o, n) => o !== others[n])) tr.hint = { light, others };
    if (tr.hint !== had) tr.settled = false; // (to be read again)
  }
  function hinted(tr) {
    const { light, others } = tr.hint;
    const mine = fits(tr.id, light);
    if (mine.steps < HINTED || mine.against > Math.floor(mine.steps / 6)) return null;
    for (const other of others) if (fits(tr.id, other).against < mine.against + BEATEN) return null;
    const parts = [{ light, from: -Infinity, to: Infinity }];
    parts.hinted = true;
    return parts;
  }
  // What a followed dot showed at each step it was seen in: Map step -> 'R', 'B' or '?'.
  function statesOf(tr) {
    const { step: stepOf, clean } = clock;
    const red = new Map();
    const blue = new Map();
    for (const [j, , , sign] of tr.obs) {
      if (!clean[j]) continue; // not while the lights are changing
      if (sign > 0) red.set(stepOf[j], (red.get(stepOf[j]) || 0) + 1);
      else if (sign < 0) blue.set(stepOf[j], (blue.get(stepOf[j]) || 0) + 1);
    }
    const states = new Map();
    for (const k of new Set([...red.keys(), ...blue.keys()])) {
      const b = blue.get(k) || 0;
      const r = red.get(k) || 0;
      states.set(k, b >= 2 && b > 2 * r ? 'B' : r >= 2 && r > 2 * b ? 'R' : '?');
    }
    return states;
  }

  // Which light shows what was seen: red[s] and blue[s] are in how many rounds the dot was red,
  // or blue, at step s of the round. Returns { light, wrong } (wrong: how often it was red while
  // that light was showing blue), or null if no light fits clearly.
  function match(red, blue) {
    let told = 0;
    for (let s = 0; s < steps; s++) told += red[s] + blue[s];
    if (told * SAME < NEED) return null;
    let first = -1;
    let best = -Infinity;
    let next = -Infinity;
    for (let i = 0; i < count; i++) {
      const p = patterns[i];
      let score = 0;
      for (let s = 0; s < steps; s++) score += p[s] > 0 ? SAME * red[s] + SPOILED * blue[s] : SAME * blue[s] + WRONG * red[s];
      if (score > best) ((next = best), (best = score), (first = i));
      else if (score > next) next = score;
    }
    if (!(best >= NEED && best - next >= CLEAR)) return null;
    let wrong = 0;
    for (let s = 0; s < steps; s++) if (patterns[first][s] < 0) wrong += red[s];
    return { light: first, wrong, told };
  }

  // Which light a followed dot is: [{ light, from, to }], the steps through which it was each
  // light (nearly always one light, throughout), or null.
  function readOne(tr) {
    const states = [...statesOf(tr)].filter((e) => e[1] !== '?').sort((a, b) => a[0] - b[0]);
    if (!states.length) return null;
    const tally = (from, to) => {
      const red = new Float64Array(steps);
      const blue = new Float64Array(steps);
      for (const [k, state] of states) if (k >= from && k < to) (state === 'R' ? red : blue)[k % steps]++;
      return match(red, blue);
    };
    const whole = tally(-Infinity, Infinity);
    if (whole && whole.wrong <= Math.max(1, 0.03 * whole.told)) return [{ light: whole.light, from: -Infinity, to: Infinity }];
    // Not one light throughout. Round by round, then, half a round at a time: each half is the
    // light that the rounds beginning and ending with it agree on.
    const first = states[0][0];
    const last = states[states.length - 1][0];
    const half = steps >> 1;
    if (last - first < steps) return null;
    const labels = [];
    for (let a = first; a <= last; a += half) labels.push(tally(a, a + steps)?.light ?? null);
    const parts = [];
    labels.forEach((now, i) => {
      const before = i ? labels[i - 1] : null;
      const light = now === before ? now : now === null ? before : before === null ? now : null;
      if (light === null) return;
      const from = first + i * half;
      const lately = parts[parts.length - 1];
      if (lately && lately.light === light && lately.to === from) lately.to = from + half;
      else parts.push({ light, from, to: from + half });
    });
    return parts.length ? parts.slice(0, PARTS) : null;
  }

  // Reads the codes of everything followed long enough. Returns how many dots have a light, how
  // many lights have a dot, and the clock's fit (1 is perfect; under about 0.4 the pattern is
  // not showing in the pictures). With `all` false, dots that were read after they were last
  // seen are left as they were read: quicker, for the many readings made during a walk.
  let known = { dots: 0, lights: 0 };
  function read(all = true) {
    if (!setClock()) return { dots: 0, lights: 0, fit: 0, lag: 0 };
    const now = times.length - 1;
    const lights = new Set();
    let dots = 0;
    for (const tr of tracks) {
      if (all || !tr.settled) {
        const lasted = times[tr.obs[tr.obs.length - 1][0]] - times[tr.obs[0][0]];
        const over = now - tr.last > LOST * per;
        if (lasted >= (clock.pace < QUICK ? 7.7 * clock.pace : READ_AFTER)) {
          tr.parts = readOne(tr) ?? (tr.hint ? hinted(tr) : null);
          tr.light = tr.parts ? tr.parts[tr.parts.length - 1].light : null; // the light it is now
        } else if (tr.hint) {
          tr.parts = hinted(tr);
          tr.light = tr.parts ? tr.parts[0].light : null;
        } else if (!over) continue;
        tr.settled = over;
      }
      if (tr.parts) (dots++, tr.parts.forEach((part) => lights.add(part.light)));
    }
    known = { dots, lights: lights.size };
    return { ...known, fit: clock.fit, lag: clock.lag };
  }

  // Dots are sometimes swapped where two cross in the picture, and what is followed from then on
  // is another light. So a sighting counts only if, in the couple of seconds round it, the dot
  // was blinking its light's code. Returns true or false for each of the dot's sightings, for
  // one of the lights it was (a part, as readOne gives them).
  const AROUND = 8; // steps either side
  function blinking(tr, { light, from, to }) {
    const { step: stepOf } = clock;
    const speaks = new Map();
    for (const [k, state] of statesOf(tr)) {
      if (state === '?') continue;
      const wanted = shown(light, k);
      speaks.set(k, (state === 'R' ? 1 : -1) === wanted ? SAME : wanted > 0 ? SPOILED : WRONG);
    }
    return tr.obs.map(([j]) => {
      const k = stepOf[j];
      if (k < 0 || k < from || k >= to) return false;
      let score = 0;
      for (let q = k - AROUND; q <= k + AROUND; q++) score += speaks.get(q) || 0;
      return score >= 3 * SAME;
    });
  }

  // What the solver needs (place.js, weave.js), from one picture in every `every`: sightings as
  // [picture, dot, x, y, z], the turning of those pictures, which light each dot is, and how big
  // each dot's white centre usually was (a bulb's is bigger than a glint's). The pictures are
  // renumbered 0, 1, 2…; `pictures` says which each was.
  function sightings(every = 4) {
    const index = new Map();
    const pictures = [];
    const turning = [];
    for (let j = 0; j < times.length; j += every) {
      if (!turns[j]) continue;
      index.set(j, pictures.length);
      pictures.push(j);
      turning.push(turns[j]);
    }
    const list = [];
    const lightOf = new Map();
    const sizeOf = new Map();
    for (const tr of tracks) {
      if (!tr.parts || !clock) continue;
      // Which of a dot's sightings count is worked out once for a dot that is over and done with
      // (nothing about it changes any more, unless the clock is set anew or it is read again):
      // this is asked for at every working-out of the map, many times in a walk.
      let kept = tr.kept;
      if (!kept || kept.lag !== clock.lag || kept.parts !== tr.parts) {
        const oks = tr.parts.map((part) => blinking(tr, part));
        const sizes = oks.map((ok) => {
          const of = tr.obs.filter((o, n) => ok[n]).map((o) => o[4]).sort((a, b) => a - b);
          return of[of.length >> 1];
        });
        kept = { lag: clock.lag, parts: tr.parts, oks, sizes };
        tr.kept = tr.settled ? kept : null;
      }
      tr.parts.forEach((part, nth) => {
        const id = tr.id * PARTS + nth; // a dot that was two lights is two dots
        const ok = kept.oks[nth];
        let any = false;
        for (let n = 0; n < tr.obs.length; n++) {
          if (!ok[n]) continue;
          const [j, x, y] = tr.obs[n];
          const k = index.get(j);
          if (k === undefined) continue;
          const v0 = (x - cx) / focal;
          const v1 = (y - cy) / focal;
          const len = Math.hypot(v0, v1, 1);
          list.push([k, id, v0 / len, v1 / len, 1 / len]);
          any = true;
        }
        if (!any) return;
        lightOf.set(id, part.light);
        sizeOf.set(id, kept.sizes[nth]);
      });
    }
    return { sightings: list, turning, lightOf, sizeOf, pictures };
  }

  // How well the followed dots have kept to their lights' codes in the pictures from `from` on:
  // [the light's colour, the other colour, no colour] for the lights `which` picks out, and for
  // the rest; `upTo` is where the next look should begin (the pictures the pattern's clock has
  // not reached yet are left for then). (The scan changes how some lights look on the tree, and
  // has to know that the camera still reads them.)
  function keeping(which, from) {
    if (!clock) return null;
    const upTo = clock.step.length;
    const tally = { picked: [0, 0, 0], rest: [0, 0, 0], upTo };
    for (const tr of live) {
      if (tr.light === null) continue;
      const t = which(tr.light) ? tally.picked : tally.rest;
      for (let n = tr.obs.length - 1; n >= 0 && tr.obs[n][0] >= from; n--) {
        const [j, , , sign] = tr.obs[n];
        if (j >= upTo) continue;
        if (!clock.clean[j]) continue;
        t[!sign ? 2 : sign === shown(tr.light, clock.step[j]) ? 0 : 1]++;
      }
    }
    return tally;
  }

  return {
    step, picture, read, sightings, keeping, showing, shown, fits, could, hint,
    get pictures() {
      return times.length;
    },
    get followed() {
      return tracks.length;
    },
    // For looking into a walk afterwards (the tools that go through recordings): every dot
    // followed, and the pattern's clock as last set.
    get tracks() {
      return tracks;
    },
    get clock() {
      return clock;
    },
  };
}
