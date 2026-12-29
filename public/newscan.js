// The new scan. A walk round the lights while they blink their codes, with the phone's own account
// of how it is turned read alongside. Knowing the camera's turning from the phone, rather than
// working it out from the lights, is what makes the map a single sum (place.js) with nothing to
// guess: every followed dot is placed, the dots are woven into lights (weave.js), and each light
// changes colour as it is placed, on the tree itself and on screen, so the walk is a matter of
// painting them all in: whatever still blinks plain red and blue is yet to be done.
//
// What the phone saw (the dots in every picture, the motion readings, when each step of the
// pattern was sent; no pictures) is also handed to the server, so that a scan that went badly can
// be looked into afterwards.

import { sleep } from './coded.js';
import { makePattern } from './pattern.js';
import { createTurning } from './turning.js';
import { createFollower } from './follow.js';
import { createBearings } from './bearings.js';
import { weavePlain, weaveStill, asLayout, keepPlaced, between } from './weave.js';
import { flatten } from './angle.js';

const HOLD = 130; // milliseconds each step of the pattern is shown
// A phone may restart a page that asks too much of it, and the page then comes back looking much
// as it does after a scan: lights playing, a map on screen. So what a scan under way has got to
// is noted every few seconds, in the page's own storage (for the page to say, when it next
// starts, that the scan before was cut short) and on the server (to be looked into).
const MARK = 'scanning';
const TRACE_EVERY = 5; // seconds
export const scanMark = {
  // The scan that was under way when the page was last closed or restarted, if one was:
  // { name, stage, at, seconds, placed, quick, rate }. The note of it is cleared.
  read() {
    try {
      const left = JSON.parse(localStorage.getItem(MARK));
      localStorage.removeItem(MARK);
      return left && typeof left === 'object' ? left : null;
    } catch {
      return null;
    }
  },
  set(note) {
    try {
      localStorage.setItem(MARK, JSON.stringify(note));
    } catch {
      // (storage full or shut off: the scan goes on without the note)
    }
  },
  // A stage of the page's own, after the scan has handed its map back.
  stage(stage) {
    try {
      const left = JSON.parse(localStorage.getItem(MARK));
      if (left) scanMark.set({ ...left, stage, at: Date.now() });
    } catch {
      // (as above)
    }
  },
  clear() {
    try {
      localStorage.removeItem(MARK);
    } catch {
      // (as above)
    }
  },
};
// With the camera at 60 pictures a second (`quick`), a step can be shorter and still be in enough
// pictures, and a light is read in less time. A light takes some 25 ms to change colour on film
// whatever the pace, and a step's colour is taken from two pictures at least that agree: five
// pictures to a step leaves three or four clear of the change (four would leave two or three,
// and little to spare). So a step is shown for as long as five pictures take to come, as they are
// really coming (a phone that cannot keep up with every one gets longer steps again), never for
// less than HOLD_QUICK, and never for longer than at the ordinary pace. ?per=4 in the page's
// address tries another number of pictures to a step.
const PER_STEP = Math.min(8, Math.max(2, Number(new URLSearchParams(globalThis.location?.search).get('per')) || 5));
const HOLD_QUICK = Math.round(PER_STEP * 16);
// The dots found in every picture are kept for the recording as whole numbers, up to this many of
// them in all (a long walk by day at 60 pictures a second would otherwise fill the phone's memory).
const KEPT_MOST = 24e6;
const LONGEST = 240000; // the walk is stopped after this long
// How bright the lights are driven. Red is driven harder because cameras see it more weakly than
// blue. (On the first real walk, 18 Dec, this level showed a third more lights than a dimmer one.)
const LEVEL = { red: 0.5, blue: 0.25 };
// The camera's focal length as a share of the picture's longer side: the main camera of an iPhone
// filming at 16:9, measured on that walk. Being a tenth out moves the lights by a millimetre.
const FOCAL = 0.674;
const CAMERA_LAG = 30; // milliseconds the pictures run behind the motion readings (measured likewise)
// How soon a light changes colour on the tree once the camera has it is what sets the pace of the
// walk, so the codes are read and the map worked out as often as the phone can spare: a working-out
// begins this long after the last one ended (each takes a tenth of a second early in a walk, more
// later), and the codes of the dots being followed are read this often.
const SOLVE_EVERY = 700;
const READ_EVERY = 250;
// Once this share of the lights is placed, the rest are marked on screen where they should be
// (before that, most of them are simply lights the walk has not come to yet).
const MARK_FROM = 0.6;
const STUCK = 150; // pictures (five seconds, at thirty a second) a light may be followed, read and still not placed before the walker is told
// Which pattern the lights blink (pattern.js). ?paired in the page's address brings back the one
// the first walks were made with, should the new one ever need comparing with it.
const CODE = new URLSearchParams(globalThis.location?.search).has('paired') ? 'paired' : 'even';
// Once a light is placed, its blue is shown as green on the tree itself (a little blue is kept in
// it, which is what the camera reads): placed lights blink red and green, and whatever still
// blinks blue is yet to be done. The red is left alone: on the real bulbs, green mixed into the red
// cost the camera a good part of its red reading (the gold glow films nearly white), while the
// blue lost next to nothing. Should it ever get in the way, ?plain in the page's address leaves
// the lights as they were.
const PAINT = new URLSearchParams(globalThis.location?.search).has('plain') ? null : { blue: 0.14, green: 0.42 };
// Where that costs the camera too much, the placed lights turn turquoise instead, with all of their
// blue left in, and only if that costs too much as well does the paint come off. (On a strip with a
// light every 5 mm, 29 Dec, green lights read as blue 27 and 42 times in a hundred, plain ones 71
// and 75: the red of the lights beside them drowns the little blue that is left. Turquoise has not
// been tried on real lights yet.)
const PAINT_BLUER = { blue: LEVEL.blue, green: 0.3 };
// The paint comes off if the painted lights show their own colour this much less of the time than
// the plain ones do. (Unpainted, on the walks recorded so far, they show it more of the time: they
// are the lights seen best.)
const PAINT_COSTS = 0.15;

// Phones hand out motion readings only if asked during a tap, so this is called first thing in
// the button's handler. Resolves to what was answered for turning and for movement.
export function askMotion() {
  const ask = (E) => {
    if (!E) return Promise.resolve('none');
    if (typeof E.requestPermission !== 'function') return Promise.resolve('granted');
    return E.requestPermission().catch((err) => `refused: ${err.message}`);
  };
  return Promise.all([ask(globalThis.DeviceOrientationEvent), ask(globalThis.DeviceMotionEvent)]);
}

// Every reading the phone gives while this is on, timed on the page's own clock.
function watchMotion(heard) {
  const turned = []; // [time, alpha, beta, gamma, compass heading or null]
  const moved = []; // [time, turning rate x3 (deg/s), pull with gravity x3, pull without x3 (m/s2), interval]
  const r = (v, k) => (v === null || v === undefined ? null : Math.round(v * k) / k);
  const onTurn = (e) => {
    turned.push([r(e.timeStamp, 10), r(e.alpha, 100), r(e.beta, 100), r(e.gamma, 100), r(e.webkitCompassHeading, 10)]);
    heard(e.timeStamp, e.alpha, e.beta, e.gamma);
  };
  const onMove = (e) => {
    const t = e.rotationRate || {};
    const g = e.accelerationIncludingGravity || {};
    const a = e.acceleration || {};
    moved.push([r(e.timeStamp, 10), r(t.alpha, 100), r(t.beta, 100), r(t.gamma, 100), r(g.x, 1000), r(g.y, 1000), r(g.z, 1000), r(a.x, 1000), r(a.y, 1000), r(a.z, 1000), r(e.interval, 1000)]);
  };
  addEventListener('deviceorientation', onTurn);
  addEventListener('devicemotion', onMove);
  return {
    stop() {
      removeEventListener('deviceorientation', onTurn);
      removeEventListener('devicemotion', onMove);
      return { turned, moved };
    },
  };
}

// Finds the lights in a picture. A bulb's centre comes out white whatever colour it is showing, and
// only the glow round it is coloured: so find the small white patches, and read each one's colour
// from the ring of pixels round it. (Following the coloured glow instead lands on needles and wire
// lit by the bulb as readily as on the bulb.)
// Returns [x, y, size, colour, strength] for each: x and y in pixels, colour the ring's average
// red minus blue, strength the share of the ring that is coloured at all.
//
// By day a picture holds a thousand or two white patches that are no bulb (sky between the
// needles, things lit by the sun): the whole picture is gone through all the same, and if there
// are more than `most`, the likeliest bulbs are kept: first the patches of a few pixels with a
// strongly coloured ring, then the other patches of that size (a bulb changing colour has none
// for a moment), the bigger first, then coloured specks. Colourless specks are no use to anyone
// and are dropped. (The first daylight walk, 19 Dec, stopped at the first 600 patches from the
// top instead, and so never looked at the lower half of most pictures.)
export function createCoreFinder(W, H, { white = 185, biggest = 500, across = 70, most = 600, look = 8000 } = {}) {
  const mark = new Uint8Array(W * H); // 1: white, 2: white and already counted
  const stack = new Int32Array(W * H);
  const seen = new Float32Array(look * 5);
  const order = [[], [], []];
  return (px) => {
    const n = W * H;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      mark[i] = px[p] > white && px[p + 1] > white && px[p + 2] > white ? 1 : 0;
    }
    let found = 0;
    for (let start = 0; start < n && found < look; start++) {
      if (mark[start] !== 1) continue;
      // Gather the patch this pixel belongs to.
      let top = 0;
      stack[top++] = start;
      mark[start] = 2;
      let size = 0;
      let sx = 0;
      let sy = 0;
      let x0 = W;
      let x1 = 0;
      let y0 = H;
      let y1 = 0;
      while (top) {
        const i = stack[--top];
        const x = i % W;
        const y = (i - x) / W;
        size++;
        sx += x;
        sy += y;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (x > 0 && mark[i - 1] === 1) (mark[i - 1] = 2), (stack[top++] = i - 1);
        if (x < W - 1 && mark[i + 1] === 1) (mark[i + 1] = 2), (stack[top++] = i + 1);
        if (y > 0 && mark[i - W] === 1) (mark[i - W] = 2), (stack[top++] = i - W);
        if (y < H - 1 && mark[i + W] === 1) (mark[i + W] = 2), (stack[top++] = i + W);
      }
      // A lamp, a window, a white wall in the sun: too big to be a bulb.
      if (size > biggest || x1 - x0 > across || y1 - y0 > across) continue;
      // The ring: a few pixels out from the patch on every side.
      const out = 3 + Math.round(Math.sqrt(size) / 2);
      let sum = 0;
      let coloured = 0;
      let ring = 0;
      for (let y = Math.max(0, y0 - out); y <= Math.min(H - 1, y1 + out); y++) {
        for (let x = Math.max(0, x0 - out); x <= Math.min(W - 1, x1 + out); x++) {
          const i = y * W + x;
          if (mark[i]) continue;
          const d = px[i * 4] - px[i * 4 + 2];
          sum += d;
          if (d > 40 || d < -40) coloured++;
          ring++;
        }
      }
      if (ring < 4) continue;
      const colour = sum / ring;
      const strength = coloured / ring;
      // (3 pixels of white is the least the follower takes up; 14 the least colour it reads.)
      if (size < 3 && !(strength > 0.3)) continue;
      const at = found++ * 5;
      seen[at] = sx / size;
      seen[at + 1] = sy / size;
      seen[at + 2] = size;
      seen[at + 3] = colour;
      seen[at + 4] = strength;
    }
    const dot = (k) => [seen[k * 5], seen[k * 5 + 1], seen[k * 5 + 2], seen[k * 5 + 3], seen[k * 5 + 4]];
    const all = [];
    if (found <= most) {
      for (let k = 0; k < found; k++) all.push(dot(k));
      return all;
    }
    for (const list of order) list.length = 0;
    for (let k = 0; k < found; k++) order[seen[k * 5 + 2] < 3 ? 2 : seen[k * 5 + 4] > 0.3 ? 0 : 1].push(k);
    for (const list of order) {
      if (all.length + list.length > most) list.sort((p, q) => seen[q * 5 + 2] - seen[p * 5 + 2] || p - q);
      for (const k of list) {
        if (all.length >= most) break;
        all.push(dot(k));
      }
    }
    return all;
  };
}

// The pattern as it is sent: for each step of a round, every light's red or blue.
function patternFor(count, code) {
  const { steps, places, shows } = makePattern(count, code);
  const frames = [];
  for (let s = 0; s < steps; s++) {
    const buf = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) {
      if (shows[i][s] > 0) buf[i * 3] = Math.round(255 * LEVEL.red);
      else buf[i * 3 + 2] = Math.round(255 * LEVEL.blue);
    }
    frames.push(buf);
  }
  return { bits: places, steps: frames };
}
// The pattern as the scan shows it and what the scan takes the camera to be, for whatever films
// the lights without a phone (the simulator's bench, sim-bench.js).
export const scanSetup = (count) => ({ code: CODE, hold: HOLD, focal: FOCAL, lag: CAMERA_LAG, ...patternFor(count, CODE) });

// What is known of the camera in use: its name, what it is set to, and what could be set.
async function cameraNotes(video) {
  const notes = {};
  try {
    const track = video.srcObject.getVideoTracks()[0];
    notes.label = track.label;
    notes.settings = track.getSettings?.();
    notes.could = track.getCapabilities?.();
    notes.cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').map((d) => d.label);
  } catch (err) {
    notes.error = err.message;
  }
  return notes;
}

// Sets the camera to 60 pictures a second, with the picture as it is. Left to choose, a phone may
// change the picture along with the rate (an iPhone 16 Pro went from 720x1280 to 960x1280: its
// own 16:9 picture comes at 30 a second only), so the picture's size is asked for with it: longer
// side first, as cameras give their sizes whichever way the phone is held, and failing that as
// the picture stands. Should the picture come in another shape all the same, the middle of it
// that has the old shape is used (`crop`: the same view, if the camera has only added to the
// picture's sides).
// Resolves to what came of it, for the notes: { ok, was, now, tries, crop } or { ok: false, why }.
// (Exported for tools/check-quicken.mjs, which tries it on stand-ins for cameras.)
export async function quicken(video) {
  const out = { ok: false, tries: [] };
  let track = null;
  let asked = {};
  try {
    track = video.srcObject.getVideoTracks()[0];
    out.was = track.getSettings?.();
    const most = track.getCapabilities?.().frameRate?.max;
    if (!(most >= 50)) throw new Error(`this camera gives ${most ?? 'an unknown number of'} pictures a second at most`);
    asked = track.getConstraints?.() || {};
    const shape = [video.videoWidth, video.videoHeight];
    const [long, short] = [Math.max(...shape), Math.min(...shape)];
    const rate = { frameRate: { ideal: 60 } };
    const ways = [
      ['longer side first', { ...asked, width: { ideal: long }, height: { ideal: short }, ...rate }],
      ['as it stands', { ...asked, width: { ideal: shape[0] }, height: { ideal: shape[1] }, ...rate }],
      ['the rate alone', { ...asked, ...rate }],
    ].filter(([, ask], i, all) => all.findIndex(([, other]) => JSON.stringify(other) === JSON.stringify(ask)) === i);
    let other = null; // a way that gives 60 a second, with a picture of another shape
    let now = null; // the way in force
    for (const [name, ask] of ways) {
      try {
        await track.applyConstraints(ask);
      } catch (err) {
        out.tries.push([name, null, String(err?.name ?? err)]);
        continue;
      }
      now = name;
      await sleep(400); // the first pictures after the change
      const got = [video.videoWidth, video.videoHeight];
      const comes = track.getSettings?.().frameRate;
      out.tries.push([name, got, comes ?? null]);
      if (comes < 50) continue;
      if (got[0] === shape[0] && got[1] === shape[1]) {
        out.ok = true;
        break;
      }
      other ??= [name, ask];
    }
    if (!out.ok && other) {
      if (now !== other[0]) {
        await track.applyConstraints(other[1]);
        await sleep(400);
      }
      // The middle of the new picture that has the old one's shape.
      const [w, h] = [video.videoWidth, video.videoHeight];
      const sw = Math.min(w, Math.round((h * shape[0]) / shape[1]));
      const sh = Math.min(h, Math.round((sw * shape[1]) / shape[0]));
      out.crop = { sx: Math.round((w - sw) / 2), sy: Math.round((h - sh) / 2), sw, sh, of: [w, h] };
      out.ok = sw > 0 && sh > 0;
    }
    if (!out.ok) throw new Error('the camera stayed at its ordinary rate');
    out.now = track.getSettings?.();
  } catch (err) {
    out.ok = false;
    out.why = err.message;
    // Back as it was, if anything was changed.
    if (out.tries.length) await track?.applyConstraints(asked).then(() => sleep(400), () => {});
  }
  return out;
}

// The map is worked out off the page's own thread where the browser allows, so the pictures keep
// being followed meanwhile; otherwise on the page, between pictures.
function createSolver() {
  let worker = null;
  try {
    worker = new Worker(new URL('./weave-worker.js', import.meta.url), { type: 'module' });
  } catch {
    worker = null;
  }
  const waiting = new Map(); // id -> { job, done }
  let asked = 0;
  const here = (job) => new Promise((done) => setTimeout(() => done(weavePlain(job)), 0));
  if (worker) {
    worker.onmessage = ({ data }) => {
      waiting.get(data.id)?.done(data.made);
      waiting.delete(data.id);
    };
    // A worker that cannot start (an old browser): do what was asked of it here instead.
    worker.onerror = () => {
      worker = null;
      for (const { job, done } of waiting.values()) here(job).then(done);
      waiting.clear();
    };
  }
  return {
    solve(job) {
      if (!worker) return here(job);
      const id = ++asked;
      return new Promise((done) => {
        waiting.set(id, { job, done });
        worker.postMessage({ id, job });
      });
    },
    close() {
      worker?.terminate();
    },
  };
}

// motion: the promise askMotion() gave. until: resolves when the walk is finished by hand.
// replay: a recording of an earlier walk (as this hands to the server), to be gone through again
//   in place of the camera, the lights and the motion readings; replay.speed sets how fast.
// lab: for the simulator, which has no motion readings to give: { turning(): the camera's
//   turning now (nine numbers, as turning.js gives), focal: as a share of the picture's height }.
// quick: the camera at 60 pictures a second and the steps of the pattern shorter, where the camera
//   can (in the lab, the simulator's pictures are taken as they come).
// Returns { count, aspect, points, solved, seen, seconds, pictures, quick, later }: a viewpoint from where
// the walk began (aspect, points) and the map itself (solved: { points, sure, pictures, seconds });
// from a phone that never left its spot, the lights as seen from there, with solved.flat true;
// `later()`, to be called once the map is saved, hands what the phone saw to the server;
// quick is null unless asked for, else { ok, why, rate, hold }: whether the camera took the
// setting (and why not), the pictures a second that came, and how long a step was shown at the end.
export async function newScan({ video, count, sendFrame, signal, until, onStatus, onProgress, motion, replay = null, lab = null, quick = false }) {
  const asked = replay ? ['replayed', 'replayed'] : await motion;
  // (Where setting the camera to 60 a second changes the picture, the scan looks at the part of
  // it that has the shape the picture had before: `crop`.)
  const before = replay ? replay.picture : [video.videoWidth, video.videoHeight];
  const fast = replay || !quick ? null : lab ? { ok: true, lab: true } : await quicken(video);
  const crop = fast?.ok ? fast.crop ?? null : null;
  const shape = replay || crop ? before : [video.videoWidth, video.videoHeight];
  const W = replay ? shape[0] : Math.min(720, shape[0]);
  const H = replay ? shape[1] : Math.round((W * shape[1]) / shape[0]);
  const screenAngle = replay ? replay.screen?.angle || 0 : screen.orientation?.angle || 0;
  const turning = createTurning({ screenAngle, keep: replay ? Infinity : 4000 });
  const focal = lab ? lab.focal * H : FOCAL * Math.max(W, H);
  const code = replay ? replay.code || 'paired' : CODE;
  const follower = createFollower({ width: W, height: H, focal, count, hold: replay?.hold || HOLD, code });
  const { bits, steps } = patternFor(count, code);
  const solver = createSolver();
  let map = null; // the last working-out of the map
  let placed = new Set(); // the lights placed in it
  let middle = null; // the middle of the placed lights in it, and how far from it they typically are
  const bearings = createBearings({ width: W, height: H, focal }); // where the camera is in that map, picture by picture
  const spots = [0, 0, 0, 0]; // pictures since there was a map: all, those with the camera's spot found, of them by looking for it, and those with the last spot carried over; for the notes
  let readAt = 0;
  let solving = false;
  let solvedAt = performance.now();
  const waited = new Map(); // light -> in how many pictures it has been followed, read, and not placed
  let most = 0; // the most lights placed so far, and when that was reached
  let mostAt = performance.now();
  const solves = []; // [seconds into the walk, lights placed, milliseconds it took, of them the page's own, how many of the lights were kept from an earlier working-out], for the notes
  const troubles = []; // [seconds into the walk, what went wrong in a working-out], for the notes
  const began = performance.now();
  const painted = new Map(); // light -> when it was first shown on the tree as placed (seconds in); once shown, it stays so
  let paint = PAINT; // the colour they are shown in
  let bluer = null; // when, and on what evidence, it was changed to PAINT_BLUER
  let painting = !!PAINT; // false if the green is found to spoil the camera's reading of the lights
  let paintStopped = null;
  // Sightings of painted lights and of plain ones, each as [the light's own colour, the other, none].
  let inPaint = [0, 0, 0];
  let plain = [0, 0, 0];
  const readings = []; // [seconds in, ...painted, ...plain] at each look, for the notes
  let checkedAt = 0;
  let fedAt = null; // when the last picture was taken
  let hold = HOLD; // how long a step is shown just now
  let rate = null; // pictures a second, of late (measured only with `quick`)

  // Reads the codes and works the map out from one picture in every `every`. During the walk
  // (`all` false) each working-out carries on from how the last had gathered the dots into
  // lights, which keeps it short however long the walk; the one at the end begins from nothing.
  let carried = null;
  const work = async (every, all = true, readied = null) => {
    const began = performance.now();
    const read = follower.read(all);
    const job = follower.sightings(every);
    readied?.(performance.now() - began);
    const answer = job.sightings.length ? await solver.solve({ sightings: job.sightings, turning: job.turning, lightOf: [...job.lightOf], sizeOf: [...job.sizeOf], count, begin: all ? null : carried }) : null;
    if (!all) carried = answer?.stands && !answer.trouble ? answer.stands : null;
    if (answer?.trouble && troubles.length < 40) troubles.push([Math.round((performance.now() - began) / 100) / 10, answer.trouble]);
    return { made: answer?.lights ? answer : null, read };
  };
  // One picture's dots in; what to draw over it out. Once some lights are placed, the camera's own
  // spot can be told from the placed ones in view (and is kept track of while the phone is swung
  // about: see bearings.js), and then every placed light is drawn where it
  // is, in green, followed just now or not: the lights are painted in as the walk goes on. Dots
  // followed that are no placed light are amber (code read, not placed yet) or faint (not read).
  // The lights not placed yet are marked too, where they should be: the map has each of them on
  // the wire between its placed neighbours already, which is right to within half the gap between
  // two lights or so, and near enough to show where to look. One that is in the picture is a blue
  // ring about as wide as that doubt (`r`, as a share of the picture's width; `far` if it lies on
  // the other side of the lights from the camera, where it cannot be seen from here); one that is
  // not is an arrow at the picture's edge, pointing to it (`off`: the angle, clockwise from the
  // right), one arrow for each direction.
  const feed = (time, dots) => {
    const R = lab ? lab.turning() : turning.at(time - CAMERA_LAG);
    const live = follower.picture(time, R, dots);
    const now = performance.now();
    // This picture's share of a thirtieth of a second: a half with the camera at 60 a second.
    const share = fedAt !== null && time - fedAt < 25 ? 0.5 : 1;
    fedAt = time;
    if (now - readAt > READ_EVERY && follower.pictures > 60) {
      follower.read(false);
      readAt = performance.now();
    }
    if (!solving && now - solvedAt > SOLVE_EVERY && follower.pictures > 60) {
      solving = true;
      let readied = 0; // milliseconds of the page's own time the working-out took (the rest is the worker's)
      work(Math.max(4, Math.ceil(follower.pictures / 1000)), false, (ms) => (readied = ms))
        .then(({ made }) => {
          if (!made) return;
          // A light placed at an earlier working-out and not at this one keeps its place: it has
          // been shown as placed, on the lights and on the screen (see keepPlaced).
          made.lights = keepPlaced(map?.lights, made.lights, { wire: made.wire });
          bearings.remapped(between(map?.lights, made.lights)); // (each working-out has its own frame)
          map = made;
          placed = new Set(made.lights.flatMap((l, i) => (l.how === 'seen' || l.how === 'kept' ? [i] : [])));
          const halfway = (list) => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;
          const at = [0, 1, 2].map((c) => halfway([...placed].map((i) => made.lights[i].at[c])));
          middle = { at, reach: halfway([...placed].map((i) => Math.hypot(...made.lights[i].at.map((v, c) => v - at[c])))) };
          for (const i of placed) waited.delete(i);
          if (placed.size > most) ((most = placed.size), (mostAt = performance.now()));
          const seconds = Math.round((now - began) / 100) / 10;
          solves.push([seconds, placed.size, Math.round(performance.now() - now), Math.round(readied), placed.size - made.seen]);
          // How the camera has read the painted lights and the plain ones since the last look:
          // should the painted ones be read clearly worse, over the walk so far, the paint comes off.
          const kept = painting ? follower.keeping((i) => painted.has(i), checkedAt) : null;
          if (kept) {
            checkedAt = kept.upTo;
            kept.picked.forEach((n, k) => (inPaint[k] += n));
            kept.rest.forEach((n, k) => (plain[k] += n));
            readings.push([seconds, ...kept.picked, ...kept.rest]);
            const all = (t) => t[0] + t[1] + t[2];
            const bad = (t) => (t[1] + t[2]) / Math.max(1, all(t));
            // (Not on the word of a few lights: one that is half hidden reads badly, painted or not.)
            if (painted.size >= Math.min(20, count / 3) && all(inPaint) >= 600 && all(plain) >= 600 && bad(inPaint) > bad(plain) + PAINT_COSTS) {
              const why = { seconds, painted: inPaint, plain };
              if (paint === PAINT) {
                // The bluer one is judged by itself, from here on.
                paint = PAINT_BLUER;
                bluer = why;
                inPaint = [0, 0, 0];
                plain = [0, 0, 0];
              } else {
                painting = false;
                paintStopped = why;
              }
            }
          }
          if (painting) for (const i of placed) if (!painted.has(i)) painted.set(i, seconds);
        })
        .catch((err) => {
          if (troubles.length < 40) troubles.push([Math.round((now - began) / 100) / 10, String(err?.stack ?? err).slice(0, 400)]);
        })
        .finally(() => {
          solving = false;
          solvedAt = performance.now();
        });
    }
    const is = (d) => d.light !== null && placed.has(d.light);
    const points = [];
    // Where the camera is in the map: told from the placed lights in view, their codes read or
    // not (bearings.js). What that says each dot is likely to be goes to the follower, which
    // reads a dot the sooner for it.
    const camera = map && R ? bearings.picture(time, R, live, map.lights, placed, follower.could) : null;
    for (const [id, light, others] of camera?.hints ?? []) follower.hint(id, light, others);
    if (map && R) (spots[0]++, camera?.fresh && spots[1]++, camera?.sought && spots[2]++, camera && !camera.fresh && spots[3]++);
    if (camera) {
      for (const i of placed) {
        const v = map.lights[i].at.map((x, c) => x - camera.at[c]);
        const p = [0, 1, 2].map((c) => R[c] * v[0] + R[c + 3] * v[1] + R[c + 6] * v[2]); // back into the camera's frame
        if (!(p[2] > 0.05)) continue;
        const x = ((focal * p[0]) / p[2] + W / 2) / W;
        const y = ((focal * p[1]) / p[2] + H / 2) / H;
        if (x > 0 && x < 1 && y > 0 && y < 1) points.push({ x, y, seen: true, state: 'done' });
      }
      const towards = middle ? camera.at.map((v, c) => v - middle.at[c]) : null;
      const range = towards ? Math.hypot(...towards) || 1 : 1;
      const arrows = new Set();
      for (let i = 0; i < count && middle && placed.size > MARK_FROM * count; i++) {
        const l = map.lights[i];
        if (placed.has(i) || !l?.at) continue;
        const v = l.at.map((x, c) => x - camera.at[c]);
        const p = [0, 1, 2].map((c) => R[c] * v[0] + R[c + 3] * v[1] + R[c + 6] * v[2]);
        const x = p[2] > 0.05 ? ((focal * p[0]) / p[2] + W / 2) / W : -1;
        const y = p[2] > 0.05 ? ((focal * p[1]) / p[2] + H / 2) / H : -1;
        if (x > 0 && x < 1 && y > 0 && y < 1) {
          // Half the way to a neighbour on the wire, as it looks from here.
          const beside = map.lights[i + 1]?.at ?? map.lights[i - 1]?.at;
          const gap = (beside && Math.hypot(...beside.map((n, c) => n - l.at[c]))) || 0.1;
          const depth = l.at.reduce((sum, n, c) => sum + (n - middle.at[c]) * towards[c], 0) / range;
          points.push({ x, y, r: (focal * 0.5 * gap) / p[2] / W, seen: false, state: 'missing', far: depth < -0.25 * middle.reach });
        } else {
          // (Behind the camera, the way to turn is the way it lies sideways.)
          const [dx, dy] = p[2] > 0.05 ? [(x - 0.5) * W, (y - 0.5) * H] : [p[0], p[1]];
          const angle = Math.atan2(dy, dx);
          const sector = Math.round(angle / (Math.PI / 6));
          if (arrows.has(sector)) continue;
          arrows.add(sector);
          const reach = Math.min(0.46 * W / Math.abs(Math.cos(angle) || 1e-9), 0.46 * H / Math.abs(Math.sin(angle) || 1e-9));
          points.push({ x: 0.5 + (reach * Math.cos(angle)) / W, y: 0.5 + (reach * Math.sin(angle)) / H, off: angle, seen: false, state: 'missing' });
        }
      }
    }
    // A light is placed only once it has been seen from two spots some way apart. Someone who
    // stands in one place and turns the phone gets lights that are read and stay amber: once a
    // couple have been so for five seconds, the walker is told to step aside.
    let stuck = 0;
    for (const d of live) {
      if (d.light !== null && !is(d)) {
        const n = (waited.get(d.light) || 0) + share;
        waited.set(d.light, n);
        if (n > STUCK) stuck++;
      }
      if (camera && (is(d) || bearings.takenFor(d.id) !== undefined)) continue; // drawn already, where the map has it
      points.push({ x: d.x / W, y: d.y / H, seen: true, state: d.light === null ? 'new' : is(d) ? 'done' : 'more' });
    }
    still = stuck >= 2;
    return points;
  };
  let still = false;
  // Why "Faster", asked for, is not in use (or null): the camera would not have it, or the
  // pictures are not coming fast enough for shorter steps.
  const slow = (seconds) => (!fast ? null : !fast.ok ? 'the camera would not be set to 60 pictures a second' : seconds > 4 && hold >= 110 ? `only ${rate ? Math.round(rate) : 'half the'} pictures a second are coming` : null);
  // (Where only the middle of the camera's picture is looked at, the marks are put where they
  // belong in the whole of it, which is what the screen shows.)
  const onScreen = (points) => (crop ? points.map((p) => ({ ...p, x: (crop.sx + p.x * crop.sw) / crop.of[0], y: (crop.sy + p.y * crop.sh) / crop.of[1], ...(p.r ? { r: (p.r * crop.sw) / crop.of[0] } : {}) })) : points);
  // (read: lights whose codes have been read so far, placed or not.)
  const show = (points, seconds) => onProgress({ points: onScreen(points), placed: placed.size, read: new Set([...placed, ...waited.keys()]).size, seconds, longest: LONGEST / 1000, still, quiet: (performance.now() - mostAt) / 1000, marks: placed.size > MARK_FROM * count && placed.size < count, onTree: painting && !replay, quick: hold < 110, slow: slow(seconds) });
  const SAY = 'Move steadily round the lights, as far round as you can get, keeping them in the picture. On the tree, a light blinks red and green once it is placed, a couple of seconds after the camera has a clear view of it, and red and blue until then. When everything in view is green, move on; keep stepping sideways rather than turning on the spot.';
  // A step of the pattern as it is sent: the placed lights with their blue shown as green.
  const dressed = (step) => {
    if (!painting || !painted.size) return step;
    const frame = step.slice();
    const [paintGreen, paintBlue] = [Math.round(255 * paint.green), Math.round(255 * paint.blue)];
    for (const i of painted.keys()) {
      if (!frame[i * 3 + 2]) continue; // showing red
      frame[i * 3 + 1] = paintGreen;
      frame[i * 3 + 2] = paintBlue;
    }
    return frame;
  };

  const notes = {
    kind: 'new scan', agent: navigator.userAgent, count, code, steps: steps.length, bits, hold: HOLD, level: LEVEL, paint: PAINT, focal: FOCAL, quick: fast && { ...fast, per: PER_STEP },
    picture: [W, H], screen: { angle: screenAngle, type: screen.orientation?.type ?? null, ratio: devicePixelRatio },
    motionAsked: asked, clock: { origin: performance.timeOrigin, wall: Date.now(), now: performance.now() },
  };
  let seconds = 0;
  let stopped = null;
  // How far the scan has got, noted as it goes (see MARK above). The notes handed to the server
  // go one after another under the name the whole recording will have, which replaces them.
  let name = null;
  let handed = Promise.resolve();
  let trace = () => {};

  if (replay) {
    for (const r of replay.turned) turning.add(r[0], r[1], r[2], r[3]);
    for (const [round, step, , answered] of replay.sent) follower.step(round * steps.length + step, answered);
    onStatus('Going through a recorded walk again…');
    const speed = replay.speed || 4;
    const began = performance.now();
    const first = replay.frames[0]?.[0] ?? 0;
    for (const f of replay.frames) {
      if (signal?.aborted) throw new Error('Scan cancelled');
      const wait = (f[0] - first) / speed - (performance.now() - began);
      if (wait > 0) await sleep(wait);
      const dots = [];
      for (let i = 0; i < f[6].length; i += 5) dots.push([f[6][i] / 10, f[6][i + 1] / 10, f[6][i + 2], f[6][i + 3], f[6][i + 4] / 100]);
      seconds = (f[0] - first) / 1000;
      show(feed(f[1] ?? f[0], dots), seconds);
    }
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const find = createCoreFinder(W, H);
    Object.assign(notes, { video: [video.videoWidth, video.videoHeight], camera: await cameraNotes(video) });
    const sensors = watchMotion((time, alpha, beta, gamma) => turning.add(time, alpha, beta, gamma));
    const sent = []; // [round, step, when asked, when answered]
    const frames = []; // per picture: when, the browser's notes on it, time spent, the lights found
    let kept = 0; // numbers kept in `frames` so far
    let going = true;
    let failure = null;
    const holds = []; // [seconds in, the length of a step from then on], for the notes
    const came = []; // when the last pictures came
    name = `${Date.now()}.json`;
    trace = (stage) => {
      const at = Date.now();
      const tenth = (v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : null);
      const now = {
        kind: 'new scan', partial: true, stage, at, agent: notes.agent, count, quick: notes.quick, picture: notes.picture, video: notes.video, camera: notes.camera,
        seconds: tenth(seconds), pictures: follower.pictures, rate: tenth(rate), hold, holds: holds.slice(-20), placed: placed.size, solves: solves.slice(-12), troubles: troubles.slice(-5), kept,
      };
      scanMark.set({ name, stage, at, seconds: now.seconds, placed: now.placed, quick: !!fast?.ok, rate: now.rate });
      const body = JSON.stringify(now);
      handed = handed.then(() => fetch(`/api/recording/${name}`, { method: 'POST', body, keepalive: true })).then(() => {}, () => {});
    };
    trace('walking');
    let tracedAt = 0;
    const player = (async () => {
      try {
        let due = performance.now();
        for (let round = 0; going; round++) {
          for (let s = 0; s < steps.length && going; s++) {
            const wait = due - performance.now();
            if (wait > 0) await sleep(wait);
            const before = performance.now();
            await sendFrame(dressed(steps[s]));
            const after = performance.now();
            sent.push([round, s, Math.round(before * 10) / 10, Math.round(after * 10) / 10]);
            follower.step(round * steps.length + s, after);
            // (A step sent late is not made up for at the cost of the next: that one is still
            // shown for half its time at least, three quarters where the steps are short.)
            due = Math.max(due + hold, performance.now() + hold * (hold < 110 ? 0.75 : 0.5));
          }
        }
      } catch (err) {
        failure = err;
      }
    })();

    // One picture: found lights and all.
    const picture = () =>
      new Promise((resolve) => {
        let done = false;
        const take = (now, meta) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          const began = performance.now();
          if (crop) ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, W, H);
          else ctx.drawImage(video, 0, 0, W, H);
          const lights = find(ctx.getImageData(0, 0, W, H).data);
          if (kept + lights.length * 5 <= KEPT_MOST) {
            const flat = new Int16Array(lights.length * 5);
            for (let i = 0, k = 0; i < lights.length; i++) {
              const l = lights[i];
              flat[k++] = Math.round(l[0] * 10);
              flat[k++] = Math.round(l[1] * 10);
              flat[k++] = l[2];
              flat[k++] = Math.round(l[3]);
              flat[k++] = Math.round(l[4] * 100);
            }
            kept += flat.length;
            const r = (v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : null);
            frames.push([r(now), r(meta?.presentationTime), r(meta?.mediaTime * 1000), r(meta?.captureTime), meta?.presentedFrames ?? null, r(performance.now() - began), flat]);
          } else notes.cut ??= frames.length; // the recording ends at this picture; the scan goes on
          resolve({ time: meta?.presentationTime ?? now, lights });
        };
        const timer = setTimeout(() => take(performance.now(), null), 250);
        video.requestVideoFrameCallback?.(take);
      });

    let walking = true;
    let allAt = null; // when the last light was placed, if every one is
    let shownAt = 0;
    until.then(() => (walking = false));
    const started = performance.now();
    onStatus(fast?.ok ? SAY.replace('a couple of seconds', 'a second or so') : SAY);
    try {
      while (walking && performance.now() - started < LONGEST) {
        if (signal?.aborted) throw new Error('Scan cancelled');
        if (failure) throw failure;
        // Every light placed: there is nothing left to walk for. (A second more, so that the
        // last of them is seen to change on the tree.)
        if (placed.size >= count && (allAt ??= performance.now()) && performance.now() - allAt > 1000) break;
        const { time, lights } = await picture();
        seconds = (performance.now() - started) / 1000;
        if (seconds > 1.5 && !turning.readings && !lab) {
          throw new Error(`The phone is giving no motion readings, which this scan needs (it answered "${asked.join(', ')}"). Close this tab, open the page afresh, and tap Allow when it asks about motion.`);
        }
        if (seconds - tracedAt >= TRACE_EVERY) (trace('walking'), (tracedAt = seconds));
        const points = feed(time, lights);
        // The screen is drawn thirty times a second at most: the time is the pictures'.
        if (time - shownAt > 30 || time < shownAt) (show(points, seconds), (shownAt = time));
        if (fast?.ok) {
          // How fast the pictures are really coming, stalls left out, sets how long a step is shown.
          came.push(time);
          if (came.length > 46) came.shift();
          let [sum, n] = [0, 0];
          for (let i = 1; i < came.length; i++) {
            const gap = came[i] - came[i - 1];
            if (gap > 0 && gap < 100) ((sum += gap), n++);
          }
          if (n >= 30) {
            rate = (1000 * n) / sum;
            const now = Math.round(Math.min(HOLD, Math.max(HOLD_QUICK, (PER_STEP * sum) / n)));
            if (Math.abs(now - (holds.length ? holds[holds.length - 1][1] : HOLD)) >= 4 && holds.length < 400) holds.push([Math.round(seconds * 10) / 10, now]);
            hold = now;
          }
        }
      }
    } catch (err) {
      stopped = err;
    }
    going = false;
    await player;
    Object.assign(notes, { seconds: Math.round(seconds * 10) / 10, sent, frames, holds, rate: rate && Math.round(rate * 10) / 10, ...sensors.stop() });
  }
  Object.assign(notes, { solves, troubles, painted: [...painted], readings, bluer, paintStopped, spots, hinted: [follower.tracks.filter((tr) => tr.parts?.hinted).length, follower.tracks.filter((tr) => tr.parts).length] });
  if (stopped) {
    solver.close();
    // Cancelled or broken off: no map is kept. What the phone saw is still handed over if the walk
    // had got anywhere, since a scan given up on is the one most worth looking into.
    if (!replay && seconds > 10) send({ ...notes, stopped: stopped.message }, name, handed).catch(() => {});
    else trace(`stopped: ${stopped.message}`.slice(0, 200));
    throw stopped;
  }

  onStatus('Working out the map…');
  trace('working out the map');
  for (let waited = 0; solving && waited < 100; waited++) await sleep(50);
  let { made, read } = await work(Math.max(2, Math.ceil(follower.pictures / 1500))).catch((err) => {
    troubles.push([Math.round(seconds * 10) / 10, String(err?.stack ?? err).slice(0, 400)]);
    return { made: null, read: null };
  });
  solver.close();
  // Should this last working-out fail, the walk is not thrown away: the map as it stood at the
  // last working-out during the walk is kept.
  const fellBack = !made && !!map;
  if (fellBack) made = map;
  const few = Math.min(10, count / 2); // lights placed, under which there is no map to speak of
  // Likewise should it place fewer lights than the map did as it stood when the walk ended (a
  // part of the walk that the last working-out could not lay beside the rest, say): the lights
  // were shown on the tree as placed, and placed they stay.
  const liveSeen = map ? map.lights.filter((l) => l.how === 'seen').length : 0;
  const keptLive = made && map && made !== map && made.seen < liveSeen - 1 ? [made.seen, liveSeen] : null;
  if (keptLive) made = map;
  // And a light that the walk's map had placed and this last one has not keeps the place it had
  // there. (`seen` counts those too from here on: they are placed lights like the rest.)
  if (made && map && made !== map) made = { ...made, lights: keepPlaced(map.lights, made.lights, { wire: made.wire }) };
  const keptLights = made ? made.lights.flatMap((l, i) => (l.how === 'kept' ? [i] : [])) : []; // for the notes
  if (made) made = { ...made, seen: made.lights.filter((l) => l.how === 'seen' || l.how === 'kept').length };
  // From one spot: next to nothing placed, since the phone was held in one place (or stood on
  // something) and a light is placed only once it has been seen from two spots some way apart.
  // Which way each light lies from there was read all the same, and that is kept: the lights as
  // seen from that spot, flat, like a picture of them (see `weaveStill`). It is what there is to
  // be had from one spot, and a map to use until the lights are scanned with a step to the side.
  let oneSpot = null;
  if (!(made?.seen >= few)) {
    try {
      const job = follower.sightings(Math.max(2, Math.ceil(follower.pictures / 1500)));
      const flat = job.sightings.length ? weaveStill(job.sightings, job.turning, job.lightOf, { count, sizeOf: job.sizeOf }) : null;
      if (flat && flat.seen >= few && flat.seen > (made?.seen ?? 0)) ((made = flat), (oneSpot = flat.still));
    } catch (err) {
      troubles.push([Math.round(seconds * 10) / 10, `from one spot: ${String(err?.stack ?? err).slice(0, 400)}`]);
    }
  }
  if (!read) {
    try {
      read = follower.read();
    } catch {
      read = null;
    }
  }
  Object.assign(notes, { read, fellBack, keptLive, keptLights, made: made && { seen: made.seen, parts: made.parts, joined: made.joined, wire: made.wire, angle: made.angle, ...(oneSpot ? { still: oneSpot } : {}) } });
  // What the phone saw, for looking into afterwards. It is by far the biggest thing the scan
  // makes (tens of megabytes), so where there is a map, the map is saved first: the page is given
  // `later` to call once that is done. (Until 19 Dec it was put together the moment the map was
  // made, before the map was saved; a page restarted by the phone just then lost both.)
  const hand = () => send(notes, name, handed).catch(() => {});
  if (replay) console.debug('new scan', JSON.stringify({ read, solves, troubles, fellBack, keptLive, keptLights, inPaint, plain, paintStopped, spots, hinted: notes.hinted }));
  // (How well the pictures keep time with the pattern is only a sign: where lights were read by
  // their blinking and placed, the pattern was plainly seen, whatever the sign says.)
  const failed = !read || (!(read.fit > 0.3) && !(made?.seen >= few))
    ? 'The lights could not be seen blinking their pattern. Check they are on and in the picture, and that the room is not too bright, then scan again.'
    : !made || made.seen < few
      ? `Only ${made?.seen ?? 0} of ${count} lights could be placed. Each light has to be seen from more than one side: walk further round, slowly, keeping the lights in the picture, and scan again.`
      : null;
  if (failed) {
    if (!replay) hand();
    throw new Error(failed);
  }
  trace('made the map');
  const layout = asLayout(made);
  const flat = flatten(layout.points, layout.sure, [0, 0]);
  const short = (v) => Math.round(v * 1e4) / 1e4;
  return {
    count, aspect: flat.aspect, points: flat.points,
    // (flat: the lights as seen from one spot, which is no map of them in 3D.)
    solved: { points: layout.points.map((p) => p.map(short)), sure: layout.sure, pictures: follower.pictures, seconds: Math.round(seconds), ...(oneSpot ? { flat: true } : {}) },
    seen: made.seen, seconds, pictures: follower.pictures,
    quick: fast && { ok: fast.ok, why: fast.why ?? null, rate: rate && Math.round(rate), hold },
    later: replay ? null : hand,
  };
}

// Hands what the phone saw to the server, under `name`, once whatever was being handed over
// before (`after`) is through. The pictures' dots are by far the most of it. They are written out
// a picture at a time and put by in pieces of a megabyte or so, with a pause after each, so that
// the page never holds the whole as text (80 MB and more from a long walk at 60 pictures a second).
async function send(notes, name = `${Date.now()}.json`, after = null) {
  await after;
  const { frames = [], ...rest } = notes;
  const parts = [JSON.stringify(rest).slice(0, -1), ',"frames":['];
  let piece = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    piece.push(`${i ? ',' : ''}${JSON.stringify(f.slice(0, 6)).slice(0, -1)},[${Array.prototype.join.call(f[6], ',')}]]`);
    if (piece.length === 150) {
      parts.push(new Blob(piece));
      piece = [];
      await sleep(0);
    }
  }
  parts.push(new Blob(piece), ']}');
  await fetch(`/api/recording/${name}`, { method: 'POST', body: new Blob(parts, { type: 'text/plain' }) });
}
