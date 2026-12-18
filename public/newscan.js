// The new scan, first cut. A walk round the lights is filmed while they blink their codes, and the
// phone's motion sensors are read alongside: which way it is turned, and how fast it is turning.
// Knowing how the camera is turned from the phone itself, rather than working it out from the
// lights, is what the new scan is built on.
//
// For now it only gathers: the lights found in every picture, the motion readings, when each step
// of the pattern was sent, and a film of the walk. All of it goes to the server, and the map is
// worked out from it afterwards. The parts here that find the lights are the ones the finished
// scan will use live.

import { codeword, sleep } from './coded.js';
import { bitsFor } from './scan.js';

const HOLD = 130; // milliseconds each step of the pattern is shown
const LONGEST = 150000; // the walk is stopped after this long
// How bright the lights are driven, turn about by round: nobody yet knows which this camera
// reads best. Red is driven harder because cameras see it more weakly than blue.
const LEVELS = [{ red: 0.5, blue: 0.25 }, { red: 0.28, blue: 0.18 }];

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
function watchMotion() {
  const turned = []; // [time, alpha, beta, gamma, compass heading or null]
  const moved = []; // [time, turning rate x3 (deg/s), pull with gravity x3, pull without x3 (m/s2), interval]
  const r = (v, k) => (v === null || v === undefined ? null : Math.round(v * k) / k);
  const onTurn = (e) => turned.push([r(e.timeStamp, 10), r(e.alpha, 100), r(e.beta, 100), r(e.gamma, 100), r(e.webkitCompassHeading, 10)]);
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
export function createCoreFinder(W, H, { white = 185, biggest = 500, across = 70, most = 600 } = {}) {
  const mark = new Uint8Array(W * H); // 1: white, 2: white and already counted
  const stack = new Int32Array(W * H);
  return (px) => {
    const n = W * H;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      mark[i] = px[p] > white && px[p + 1] > white && px[p + 2] > white ? 1 : 0;
    }
    const found = [];
    for (let start = 0; start < n; start++) {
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
      found.push([sx / size, sy / size, size, sum / ring, coloured / ring]);
      if (found.length >= most) break;
    }
    return found;
  };
}

// The pattern: all red, all blue, then every bit of each light's code as red-or-blue followed by
// its opposite. The same as the walk-around scan's plain round, so it reads the same way.
function patternFor(count) {
  const bits = bitsFor(count);
  const words = Array.from({ length: count }, (_, i) => codeword(i));
  const paint = (isRed) => (level) => {
    const buf = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) {
      if (isRed(i)) buf[i * 3] = Math.round(255 * level.red);
      else buf[i * 3 + 2] = Math.round(255 * level.blue);
    }
    return buf;
  };
  const steps = [paint(() => true), paint(() => false)];
  for (let bit = 0; bit < bits; bit++) {
    steps.push(paint((i) => (words[i] >> bit) & 1), paint((i) => !((words[i] >> bit) & 1)));
  }
  return { bits, steps };
}

// Films the walk, where the browser can.
function film(video) {
  try {
    const type = ['video/mp4', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    if (!type) return null;
    const recorder = new MediaRecorder(video.srcObject, { mimeType: type, videoBitsPerSecond: 5e6 });
    const parts = [];
    let began = 0;
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
    recorder.onstart = () => (began = performance.now());
    const stopped = new Promise((done) => (recorder.onstop = done));
    recorder.start();
    return {
      type,
      async stop() {
        if (recorder.state !== 'inactive') recorder.stop();
        await stopped;
        return { blob: new Blob(parts, { type }), began };
      },
    };
  } catch {
    return null;
  }
}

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

// motion: the promise askMotion() gave. until: resolves when the walk is finished by hand.
export async function record({ video, count, sendFrame, signal, until, onStatus, onProgress, motion }) {
  const asked = await motion;
  const W = Math.min(720, video.videoWidth);
  const H = Math.round((W * video.videoHeight) / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const find = createCoreFinder(W, H);
  const { bits, steps } = patternFor(count);
  const notes = {
    kind: 'new scan, first cut',
    agent: navigator.userAgent,
    count, bits, hold: HOLD, levels: LEVELS,
    video: [video.videoWidth, video.videoHeight],
    picture: [W, H],
    screen: { angle: screen.orientation?.angle ?? null, type: screen.orientation?.type ?? null, ratio: devicePixelRatio },
    camera: await cameraNotes(video),
    motionAsked: asked,
    clock: { origin: performance.timeOrigin, wall: Date.now(), now: performance.now() },
  };
  const sensors = watchMotion();
  const recorder = film(video);
  const sent = []; // [round, step, when asked, when answered]
  const frames = []; // per picture: when, the browser's notes on it, time spent, the lights found
  let going = true;
  let failure = null;

  const player = (async () => {
    try {
      let due = performance.now();
      for (let round = 0; going; round++) {
        const level = LEVELS[round % LEVELS.length];
        for (let s = 0; s < steps.length && going; s++) {
          const wait = due - performance.now();
          if (wait > 0) await sleep(wait);
          const before = performance.now();
          await sendFrame(steps[s](level));
          sent.push([round, s, Math.round(before * 10) / 10, Math.round(performance.now() * 10) / 10]);
          due = Math.max(due + HOLD, performance.now() + HOLD * 0.5);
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
        ctx.drawImage(video, 0, 0, W, H);
        const lights = find(ctx.getImageData(0, 0, W, H).data);
        const flat = [];
        for (const l of lights) flat.push(Math.round(l[0] * 10), Math.round(l[1] * 10), l[2], Math.round(l[3]), Math.round(l[4] * 100));
        const r = (v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : null);
        frames.push([r(now), r(meta?.presentationTime), r(meta?.mediaTime * 1000), r(meta?.captureTime), meta?.presentedFrames ?? null, r(performance.now() - began), flat]);
        resolve(lights);
      };
      const timer = setTimeout(() => take(performance.now(), null), 250);
      video.requestVideoFrameCallback?.(take);
    });

  let walking = true;
  until.then(() => (walking = false));
  const started = performance.now();
  onStatus('Walk slowly round the lights, as far round as you can get, then tap Finish. Reach round the back if you cannot walk there.');
  let stopped = null;
  try {
    while (walking && performance.now() - started < LONGEST) {
      if (signal?.aborted) throw new Error('Scan cancelled');
      if (failure) throw failure;
      const lights = await picture();
      onProgress({
        seconds: (performance.now() - started) / 1000,
        longest: LONGEST / 1000,
        // Ringed bright: a white centre with colour round it. Faint: white, but no colour to speak of.
        points: lights.map((l) => ({ x: l[0] / W, y: l[1] / H, seen: true, state: l[4] < 0.2 ? 'new' : 'done' })),
      });
    }
  } catch (err) {
    stopped = err;
  }
  going = false;
  await player;
  const readings = sensors.stop();
  const made = await recorder?.stop();
  if (stopped) throw stopped; // cancelled or broken off: nothing is kept
  Object.assign(notes, { seconds: Math.round((performance.now() - started) / 100) / 10, sent, frames, ...readings });
  notes.film = made ? { type: recorder.type, began: Math.round(made.began * 10) / 10, bytes: made.blob.size } : null;
  await send(notes, made, onStatus);
  const spent = frames.map((f) => f[5]).sort((x, y) => x - y);
  return {
    seconds: notes.seconds,
    pictures: frames.length,
    // (A computer with no such sensors sends one empty reading of each kind.)
    turned: readings.turned.filter((r) => r[2] !== null).length,
    moved: readings.moved.filter((r) => r[1] !== null || r[4] !== null).length,
    asked,
    filmed: made ? made.blob.size : 0,
    typical: spent[spent.length >> 1] ?? 0,
    lights: Math.max(0, ...frames.map((f) => f[6].length / 5)),
  };
}

// Hands it all to the server: the notes, then the film.
async function send(notes, made, onStatus) {
  const name = Date.now();
  const post = async (ext, body, what) => {
    const res = await fetch(`/api/recording/${name}.${ext}`, { method: 'POST', body }).catch((err) => ({ ok: false, status: err.message }));
    if (!res.ok) throw new Error(`The ${what} could not be sent to the server (${res.status}). Nothing was kept; try again.`);
  };
  onStatus('Sending the readings…');
  await post('json', JSON.stringify(notes), 'readings');
  if (made) {
    onStatus(`Sending the film (${Math.round(made.blob.size / 1e6)} MB)…`);
    await post(made.blob.type.includes('mp4') ? 'mp4' : 'webm', made.blob, 'film');
  }
}
