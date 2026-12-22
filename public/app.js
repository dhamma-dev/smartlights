// Phone app: calibrate with the camera, then paint on the lights.
// With ?cam=sim the "camera" is the simulator running in a frame beside the app.

import { askMotion, newScan, scanMark } from './newscan.js';
import { reconstruct } from './space.js';
import { compare } from './compare.js';
import { createEngine, PALETTES, buildPalette, brushStops, mixPalettes } from './fx-core.js';
import { EFFECTS, GROUPS } from './fx-library.js';
import { glyphsFor } from './fx-text.js';
import { createMorph } from './morph-ui.js';
import { createAudio } from './audio.js';
import { turn, flatten, pickAngle } from './angle.js';
import { capture } from './capture.js';

const $ = (s) => document.querySelector(s);
const LAB = new URLSearchParams(location.search).get('cam') === 'sim';
// ?replay=<name of a recording on the server>: the new scan goes through that recorded walk again
// in place of the camera, which is how it is tried out without a phone. &speed= sets how fast.
const REPLAY = new URLSearchParams(location.search).get('replay');
const PW = 480; // paint canvas width in pixels

const stage = $('#stage');
const video = $('#video');

// "Faster", for the new scan: the camera at 60 pictures a second and the lights blinking half as
// fast again. A choice, since quick flashing troubles some people; remembered on this phone.
// Said until the next scan begins, if the page was closed or restarted under the scan before.
let cutShort = '';
let quick = localStorage.getItem('quick') === '1';
// Whether the camera in use can take 60 pictures a second (the simulator's always can).
const canQuick = () => LAB || video.srcObject?.getVideoTracks?.()[0]?.getCapabilities?.().frameRate?.max >= 50;

const paint = $('#paint'); // what is shown and sampled: effect + ink
const overlay = $('#overlay'); // light position markers
const pctx = paint.getContext('2d', { willReadFrequently: true });
const octx = overlay.getContext('2d');
const ink = document.createElement('canvas'); // the user's strokes
const ictx = ink.getContext('2d');
const engine = createEngine(EFFECTS);
const audio = createAudio();

const state = {
  count: 0,
  strings: [], // how many lights on each separate string
  space: null, // the lights' positions in 3D, once two or more viewpoints allow it
  brightness: 1,
  views: [], // saved viewpoints for this number of lights: { id, name, count, aspect, points, pose }
  viewId: null, // the viewpoint in use
  mapId: null, // the map in use: a whole scan's id, or STILLS for the separate viewpoints together
  mapKept: null, // the choice of map the server has on record
  points: null, // its light positions, 0..1 of the camera image
  preview: null, // positions found so far while calibrating
  tab: 'calibrate',
  busy: false,
  effect: 'none',
  color: '#ff2d55',
  size: 34,
  erase: false,
  dirty: true,
};
// How the effects are played. Kept between visits.
const fx = {
  palette: 'own', // a palette id, 'own' for each effect's own colours, or 'brush' for the brush colour
  speed: 1,
  size: 1,
  text: 'HELLO', // what the Words effects write
  space: '3d', // '3d', or 'view' to lay effects flat over the lights as seen from the viewpoint
  group: 'flow',
  shuffle: false,
  ...JSON.parse(localStorage.getItem('fx') || '{}'),
};
const saveFx = () => localStorage.setItem('fx', JSON.stringify(fx));
let stale = true; // the engine needs to be told where the lights are
let abort = null;
const drawings = new Map(); // viewpoint id -> { ink, effect }: each viewpoint keeps its own picture

// ---- server ----

async function getJSON(url) {
  return (await fetch(url)).json();
}

// The server knows what the lights are doing, and every phone with this page open goes by it: see
// "one truth", further down. A device asks to take over only when its user changes something.
let me = localStorage.getItem('device');
if (!me) localStorage.setItem('device', (me = Math.random().toString(36).slice(2)));
const session = Math.random().toString(36).slice(2); // this opening of the page
let take = false; // whether the next thing sent takes the lights from another device
for (const type of ['pointerdown', 'keydown', 'change']) document.addEventListener(type, () => (take = true), true);

// A flash for the camera: buf alone, as it is to be shown. A picture for people (a drawing, black
// for "Off", music) comes with `made`, when it was made (performance.now()), and its `kind`: the
// server shows those a fixed moment after they were made, so they come out evenly however
// unevenly they arrive, and dims them, so they are sent at full brightness.
let sentN = 0; // everything sent to drive the lights is numbered, so the server can tell what came first
async function sendFrame(buf, made, kind) {
  const headers = { 'X-Client': me, 'X-Key': `${me}:${session}`, 'X-N': String(++sentN) };
  if (made !== undefined) Object.assign(headers, { 'X-T': made.toFixed(1), 'X-Kind': kind, 'X-Brightness': String(state.brightness) });
  if (take || state.busy) headers['X-Take'] = '1';
  const res = await fetch('/api/frame', { method: 'POST', body: buf, headers });
  if (res.ok) take = false;
  if (res.status === 423) throw Object.assign(new Error('Another phone has the lights.'), { stoodDown: true });
  if (res.status === 400) throw new Error('The number of lights changed. Map them again on the Calibrate tab.');
}

// ---- layout ----

// The shape of the drawing surface: that of the viewpoint in use.
function setAspect(aspect) {
  const h = Math.round(PW / aspect);
  if (paint.height !== h || paint.width !== PW) {
    for (const c of [paint, ink]) {
      c.width = PW;
      c.height = h;
    }
    state.dirty = true;
    stale = true;
  }
  fitStage();
}

// The shape of the box on screen. While the camera is what is being looked at, it is the camera
// picture's own shape, whatever that is right now, so the picture is never stretched; otherwise
// the viewpoint's. Phones report the picture's shape late, and change it when turned, so this is
// asked again whenever anything changes and on a slow tick.
function fitStage() {
  const live = video.srcObject && video.videoWidth && (state.busy || state.tab === 'calibrate' || !state.points);
  const aspect = String(live ? video.videoWidth / video.videoHeight : paint.width / paint.height);
  if (stage.style.getPropertyValue('--ar') === aspect) return;
  stage.style.setProperty('--ar', aspect);
  drawOverlay();
}

function drawOverlay() {
  const dpr = window.devicePixelRatio || 1;
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  overlay.width = w * dpr;
  overlay.height = h * dpr;
  octx.scale(dpr, dpr);
  const points = state.busy ? state.preview : state.points;
  if (!points) return;
  // With a great many lights the rings would run together, so they shrink.
  const many = points.length > 600;
  octx.lineWidth = many ? 1 : 1.5;
  for (const p of points) {
    if (state.busy && !state.scanning && !p.seen) continue;
    octx.beginPath();
    // During a scan the marks differ in shape as well as colour, to be told apart at arm's
    // length: a solid green spot is mapped, a bold amber ring is recognised but wants another
    // angle, a small faint ring is not yet recognised. A light not placed yet is marked where
    // it should be: a wide blue ring (dashed if it lies on the far side of the lights, out of
    // sight from here), or, when that is out of the picture, a blue arrow at the edge.
    if (p.state === 'missing') {
      const [x, y] = [p.x * w, p.y * h];
      octx.strokeStyle = octx.fillStyle = 'rgba(90,170,255,0.95)';
      if (p.off !== undefined) {
        const [c, s] = [Math.cos(p.off), Math.sin(p.off)];
        octx.moveTo(x + 9 * c, y + 9 * s);
        octx.lineTo(x - 6 * c - 7 * s, y - 6 * s + 7 * c);
        octx.lineTo(x - 6 * c + 7 * s, y - 6 * s - 7 * c);
        octx.fill();
      } else {
        octx.lineWidth = 2;
        octx.setLineDash(p.far ? [5, 5] : []);
        octx.arc(x, y, Math.min(40, Math.max(10, p.r * w)), 0, Math.PI * 2);
        octx.stroke();
        octx.setLineDash([]);
      }
      continue;
    }
    if (p.state === 'done' && !many) {
      octx.arc(p.x * w, p.y * h, 5, 0, Math.PI * 2);
      octx.fillStyle = 'rgba(70,235,110,0.95)';
      octx.fill();
      continue;
    }
    octx.lineWidth = many ? 1 : p.state === 'more' ? 3 : 1.5;
    octx.arc(p.x * w, p.y * h, many ? 1.2 : p.state === 'more' ? 8 : p.state === 'new' ? 3 : 4, 0, Math.PI * 2);
    octx.strokeStyle = p.state === 'done' ? 'rgba(90,230,120,0.95)' : p.state === 'more' ? 'rgba(255,170,60,0.95)' : p.state === 'new' ? 'rgba(255,255,255,0.45)' : p.seen ? 'rgba(255,255,255,0.85)' : 'rgba(255,170,60,0.9)';
    octx.stroke();
  }
}

function setTab(tab) {
  if (tab === 'morph') {
    // The Morph screen plays the one morphing pattern, steered from its map.
    setShuffle(false);
    if (state.effect !== 'morph') setEffect('morph');
  }
  state.tab = tab;
  document.body.dataset.tab = tab;
  for (const b of document.querySelectorAll('nav button')) b.classList.toggle('on', b.dataset.tab === tab);
  state.dirty = true;
  fitStage();
}

function refresh() {
  document.body.classList.toggle('busy', state.busy);
  $('#btn-capture').hidden = state.scanning;
  $('#btn-capture').disabled = !video.srcObject || state.busy;
  $('#btn-paint').disabled = (!video.srcObject && !REPLAY) || state.busy;
  $('#btn-paint').hidden = state.busy;
  $('#btn-quick').hidden = state.busy || REPLAY || !video.srcObject || !canQuick();
  $('#btn-quick').classList.toggle('on', quick);
  $('#btn-finish').hidden = !state.scanning;
  $('#btn-camera').hidden = !!video.srcObject || state.busy;
  $('#btn-cancel').hidden = !state.busy;
  $('nav [data-tab=draw]').disabled = !state.points || state.busy;
  $('nav [data-tab=morph]').disabled = !state.points || state.busy;
  $('#stage-msg').hidden = !!video.srcObject || !!state.points;
  if (state.points) {
    const hidden = state.points.filter((p) => !p.seen).length;
    $('#draw-status').textContent = (cutShort ? `${cutShort} ` : '') +
      `${state.points.length} lights mapped` + (hidden ? `, ${hidden} hidden from the camera and estimated` : '');
  }
  drawOverlay();
}

const say = (text) => ($('#status').textContent = text);

// ---- camera and calibration ----

async function startCamera() {
  let stream;
  if (LAB) {
    const sim = $('#simframe').contentDocument?.getElementById('scene');
    if (!sim) throw new Error('The simulator is still loading. Try again in a moment.');
    stream = sim.captureStream(quick ? 60 : 30);
  } else {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This page cannot use the camera. Open the https:// address the server printed.');
    }
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
    });
  }
  video.srcObject = stream;
  await video.play();
  const began = performance.now();
  while (!video.videoWidth) {
    if (performance.now() - began > 5000) throw new Error('The camera did not start. Try again.');
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!state.points) setAspect(video.videoWidth / video.videoHeight);
  fitStage();
}

function stopCamera() {
  for (const track of video.srcObject?.getTracks?.() || []) track.stop();
  video.srcObject = null;
}

// True if the camera is delivering new pictures right now.
function cameraAlive(wait = 800) {
  const track = video.srcObject?.getVideoTracks?.()[0];
  if (!track || track.readyState !== 'live' || track.muted || video.paused) return Promise.resolve(false);
  return new Promise((done) => {
    const before = video.currentTime;
    const timer = setTimeout(() => done(video.currentTime !== before), wait);
    video.requestVideoFrameCallback?.(() => {
      clearTimeout(timer);
      done(true);
    });
  });
}

let cameraOwed = false; // the camera was on when the page was left, and wants starting again
// A fresh camera, as reloading the page would give. On phones the picture is prone to freezing
// once a scan or calibration has used it (and after the page has been in the background), and
// only a new stream reliably brings it back. Does nothing in the lab, where the "camera" is the
// simulator's canvas.
async function restartCamera() {
  if (LAB || !video.srcObject) return;
  stopCamera();
  if (document.hidden) {
    // The phone is asleep or showing something else: no camera to be had until it is back.
    cameraOwed = true;
    refresh();
    return;
  }
  try {
    await startCamera();
  } catch (err) {
    say(err.message); // the Start camera button is back, for another try
  }
  refresh();
}

// Before a run: make sure pictures are really arriving, rather than reading a frozen one.
async function ensureCamera() {
  if (LAB || await cameraAlive()) return;
  await video.play().catch(() => {});
  if (await cameraAlive()) return;
  await restartCamera();
  if (!video.srcObject) throw new Error('The camera stopped. Tap Start camera.');
}

// Phones report the picture's shape late and change it when turned: follow it.
for (const type of ['resize', 'loadedmetadata', 'playing']) {
  video.addEventListener(type, () => {
    fitStage();
    if (video.videoWidth && state.points && !state.busy && Math.abs(video.videoWidth / video.videoHeight - paint.width / paint.height) > 0.01) {
      $('#draw-status').textContent = 'The camera view changed shape since calibrating. Calibrate again from here.';
    }
  });
}
setInterval(fitStage, 500);
// Coming back to the page: phones stop the camera while it is in the background.
// And a scan or calibration cannot survive it: the lights kept changing with nobody watching, and
// the picture comes back a different size. Stop the run cleanly rather than carry on with nonsense.
document.addEventListener('visibilitychange', async () => {
  if (LAB) return;
  if (document.hidden) {
    if (state.busy) {
      leftMidRun = true;
      abort?.abort();
    }
    return;
  }
  if (cameraOwed) {
    cameraOwed = false;
    try {
      await startCamera();
    } catch (err) {
      say(err.message);
    }
    refresh();
  } else if (!state.busy && video.srcObject && !(await cameraAlive())) restartCamera();
});
let leftMidRun = false;

let finishWalk = null;

// Photograph the room from all round, with the camera's position known for each photograph
// from the mapped lights (capture.js). The photographs go to the server's captures folder.
async function runCapture() {
  abort = new AbortController();
  state.busy = true;
  state.scanning = true;
  simCamera()?.only?.(true);
  state.preview = [];
  refresh();
  const report = { agent: navigator.userAgent };
  const awake = await navigator.wakeLock?.request('screen').catch(() => null);
  leftMidRun = false;
  const id = Date.now();
  try {
    await ensureCamera();
    const result = await capture({
      video, count: state.count, space: state.space, sendFrame, report,
      signal: abort.signal,
      until: new Promise((done) => (finishWalk = done)),
      truth: LAB ? () => simCamera()?.get() : null,
      onStatus: say,
      async save(name, body) {
        const res = await fetch(`/api/capture/${id}/${name}`, { method: 'POST', body });
        if (!res.ok) throw new Error('The photographs could not be saved on the computer.');
      },
      onProgress(now) {
        state.preview = now.points;
        $('#progress').value = Math.min(1, now.photos / 150);
        drawOverlay();
      },
    });
    say(`Kept ${result.photos} photographs of the room, each with its camera position. They are in the folder captures/${id} on the computer.`);
  } catch (err) {
    report.error = err.message;
    say(leftMidRun ? 'The phone went to sleep or the page was left, so the capture was stopped. Start it again.' : err.message);
  } finally {
    sendFrame(new Uint8Array(state.count * 3)).catch(() => {});
    fetch('/api/log', { method: 'POST', body: JSON.stringify(report) }).catch(() => {});
    state.busy = false;
    simCamera()?.only?.(false);
    simCamera()?.walk?.(false);
    state.scanning = false;
    $('#progress').value = 0;
    awake?.release().catch(() => {});
    speakUp(); // (the lights were lit for the photographs: say again what they should show)
    refresh();
    await restartCamera();
  }
}

// The new scan (newscan.js): a walk round the lights while they blink their codes, with the phone's
// motion readings alongside. The lights change colour as they are placed, on the tree itself and
// on screen, and at the end the tree shows which were placed. It is saved as a map of its own, and
// never takes the place of another.
// With REPLAY the walk is not made but gone through again from what a phone recorded.
async function runPaint(motion) {
  cutShort = '';
  abort = new AbortController();
  state.busy = true;
  state.scanning = true;
  simCamera()?.only?.(true);
  state.preview = [];
  refresh();
  const awake = await navigator.wakeLock?.request('screen').catch(() => null);
  leftMidRun = false;
  try {
    const replay = REPLAY ? await getJSON(`/api/recording/${REPLAY}.json`) : null;
    if (replay) replay.speed = Number(new URLSearchParams(location.search).get('speed')) || 4;
    else await ensureCamera();
    const config = await getJSON('/api/config');
    state.strings = config.strings;
    if (config.count !== state.count) {
      state.count = config.count;
      state.viewId = null;
      await loadViews();
    }
    // In the lab the simulator's camera walks round by itself, and says how it is turned.
    const lab = LAB && !REPLAY ? { turning: () => simCamera().turning(), focal: simCamera().focal() } : null;
    const faster = quick && !REPLAY && canQuick();
    // (The simulator's pictures are taken at the rate asked for when its "camera" is started.)
    if (lab && faster !== (video.srcObject.getVideoTracks()[0].getSettings?.().frameRate > 45)) await startCamera();
    if (lab) simCamera().walk(true);
    const made = await newScan({
      video, count: state.count, sendFrame, signal: abort.signal, onStatus: say, motion, replay, lab, quick: faster,
      until: new Promise((done) => (finishWalk = done)),
      onProgress(now) {
        state.preview = now.points;
        $('#progress').value = now.placed / state.count;
        // What to do next, said afresh whenever it changes.
        // (Once most lights are placed, the rest are marked on screen where they should be, and
        // the walker is told what stopping now would give: a light not placed is put midway
        // between its neighbours on the wire, which on the walks recorded so far was typically
        // half the distance between two lights from where it really was.)
        const late = now.marks;
        const advice = now.still ? 'still' : late ? (now.quiet > 12 ? 'quiet' : 'rest') : 'walk';
        const read = advice === 'still' ? now.read : 0; // (said only then)
        if (now.placed !== shownPlaced[0] || advice !== shownPlaced[1] || now.slow !== shownPlaced[2] || read !== shownPlaced[3]) {
          shownPlaced = [now.placed, advice, now.slow, read];
          const todo = now.onTree ? 'still blinking blue on the tree' : 'not green on screen';
          const left = state.count - now.placed;
          const rest = `Blue rings on screen show where the other ${left === 1 ? 'one' : left} should be (dashed: round the back). Go after ${left === 1 ? 'it' : 'them'}, or tap Finish: ${left === 1 ? 'it is' : 'they are'} then put midway between ${left === 1 ? 'its' : 'their'} neighbours on the wire, about half a light's spacing off.`;
          say(`${now.placed} of ${state.count} lights placed. ` + {
            // (From one spot nothing tells how far off a light is. A scan finished there is kept
            // all the same, as the lights seen from that spot: see `weaveStill` in weave.js.)
            still: (now.placed
              ? `${now.read - now.placed} more have been read, but cannot be placed from this spot: take a step or two to the side, keeping them in the picture, and they turn green.`
              : `${now.read} have been read, but from one spot none can be placed: take a step or two to the side, keeping them in the picture, and they turn green. Or tap Finish to keep them flat, as seen from here.`),
            quiet: `No new one for a while. ${rest}`,
            rest,
            walk: `Go after the ones ${todo}: each takes ${now.quick ? 'a second or so' : 'a couple of seconds'} in clear view. When all in view are done, move on round; then tap Finish.`,
          }[advice] + (now.slow ? ` (Faster is not in use: ${now.slow}.)` : ''));
        }
        drawOverlay();
      },
    });
    let number = wholeMaps().length + 1;
    while (state.views.some((v) => v.name === `Scan ${number}`)) number++;
    const view = { name: `Scan ${number}`, count: made.count, aspect: made.aspect, points: made.points, solved: made.solved };
    scanMark.stage('saving the map');
    const res = await fetch('/api/views', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(view) });
    view.id = res.ok ? (await res.json()).id : null;
    if (!view.id) throw new Error(`The scan placed ${made.seen} of ${made.count} lights, but the map could not be saved (the server answered ${res.status}). Scan again.`);
    drawings.delete(view.id);
    await loadViews();
    const others = mapsNow().length > 1;
    const rest = made.count - made.seen;
    // (From one spot: the lights as seen from there, which is no map of them in 3D.)
    const flat = !!made.solved.flat;
    // A scan becomes the map in use, but not a flat one in place of a map in 3D: that would be
    // a step down, taken by standing still. It is saved beside it, to be chosen under Map.
    const kept = flat && mapInUse()?.views.some((v) => v.solved && !v.solved.flat) ? mapInUse() : null;
    if (!kept) {
      await useMap(view.id);
      useView(view.id);
    }
    say((flat ? `Read ${made.seen} of ${made.count} lights from one spot` : `Placed ${made.seen} of ${made.count} lights from a walk of ${Math.round(made.seconds)} seconds`) +
      (rest === 1 ? '; the other one is put on the wire between its neighbours' : rest ? `; the other ${rest} are put on the wire between their neighbours` : '') +
      (flat
        ? `. Saved as "${view.name}", flat, as seen from here: the phone stayed in one place, and that does not tell how far off each light is. ` +
          (kept ? `The lights still go by "${kept.name}", the map in 3D; "${view.name}" can be chosen under Map.` : 'For a map in 3D, scan again and take a step or two to the side with the lights in the picture.')
        : `. Saved as "${view.name}", a map of its own.`) + (others && !kept ? ' The map in use can be changed under Map.' : '') +
      (REPLAY ? '' : rest ? ` On the tree for a moment: green lights were ${flat ? 'read' : 'placed'}, red ones were never seen.` : ' On the tree for a moment: every light green.') +
      // Faster, asked for and not had: said, since the walk will have felt no quicker.
      (!made.quick || (made.quick.ok && made.quick.hold < 110) ? ''
        : made.quick.ok ? ` (Faster was on, but only ${made.quick.rate ?? 'half the'} pictures a second came, so the lights blinked at nearly their ordinary pace.)`
          : ` (Faster was on, but the camera would not be set to 60 pictures a second: ${made.quick.why}.)`));
    if (!REPLAY) {
      // The outcome on the tree itself, held for a few seconds before the lights go back to playing.
      const outcome = new Uint8Array(made.count * 3);
      made.solved.sure.forEach((placed, i) => (outcome[i * 3 + (placed ? 1 : 0)] = placed ? 90 : 160));
      state.preview = [];
      drawOverlay();
      await sendFrame(outcome).catch(() => {});
      // The map is saved and in use: now what the phone saw can be handed over, big as it is.
      scanMark.clear();
      made.later?.();
      // (Finish or Cancel, tapped again, ends the wait.)
      await new Promise((done) => {
        setTimeout(done, 6000);
        abort.signal.addEventListener('abort', done, { once: true });
        $('#btn-finish').addEventListener('click', done, { once: true });
      });
    }
    if (state.effect === 'none') setEffect('rainbow');
    // (A flat scan that did not take over stays on this tab, where it says so.)
    if (!kept) setTab('draw');
  } catch (err) {
    say(leftMidRun ? 'The phone went to sleep or the page was left, so the scan was stopped. Start it again.' : err.message);
    sendFrame(new Uint8Array(state.count * 3)).catch(() => {});
  } finally {
    scanMark.clear();
    shownPlaced = [-1, '', null];
    state.busy = false;
    speakUp(); // (the lights were blinking: say again what they should show)
    simCamera()?.only?.(false);
    simCamera()?.walk?.(false);
    state.scanning = false;
    $('#progress').value = 0;
    awake?.release().catch(() => {});
    refresh();
    if (!REPLAY) await restartCamera();
  }
}
let shownPlaced = [-1, '', null]; // the count, the advice and the word on Faster last said during a new scan

// ---- viewpoints ----

const simCamera = () => (LAB ? $('#simframe').contentWindow?.simCamera : null);

// ---- maps ----
// A scan made by walking round the lights is a whole map of them by itself: the new scan keeps
// the lights' places as it worked them out (solved), the older one the spots it saw them from.
// Still calibrations, one spot each, make a map together. The lights use one map at a time, and
// nothing from another is ever mixed into it: a scan that went badly cannot spoil a good one,
// and going back to the good one is a choice in a list.
const STILLS = 'stills';
const isWhole = (v) => !v.pose?.angle && (v.frames?.length > 0 || !!v.solved);
function mapsNow() {
  const real = state.views.filter((v) => !v.pose?.angle);
  const maps = real.filter(isWhole).map((v) => ({ id: v.id, name: v.name, views: [v] }));
  const stills = real.filter((v) => !isWhole(v));
  if (stills.length) maps.push({ id: STILLS, name: stills.length > 1 ? `Separate viewpoints (${stills.length})` : stills[0].name, views: stills });
  return maps;
}
const wholeMaps = () => mapsNow().filter((m) => m.id !== STILLS);
// The latest scan that is a map in 3D (one made from a single spot is flat: `weaveStill` in weave.js).
const mapIn3D = () => wholeMaps().filter((m) => !m.views.some((v) => v.solved?.flat)).pop() || null;
const mapInUse = () => mapsNow().find((m) => m.id === state.mapId) || null;
// The viewpoints on offer: those of the map in use, and the angles chosen by turning its model.
const viewsInUse = () => {
  const mine = mapInUse()?.views || [];
  return state.views.filter((v) => (v.pose?.angle ? !v.pose.map || v.pose.map === state.mapId : mine.includes(v)));
};

async function useMap(id) {
  if (!mapsNow().some((m) => m.id === id)) return;
  if (id !== state.mapKept) {
    state.mapKept = id;
    await fetch('/api/use', { method: 'POST', body: JSON.stringify({ count: state.count, map: id }) }).catch(() => {});
  }
  if (id === state.mapId) return;
  state.mapId = id;
  showViews();
  updateSpace();
  if (!viewsInUse().some((v) => v.id === state.viewId)) useView(viewsInUse()[0]?.id);
}

// Fetch the saved viewpoints and keep the ones made for the current number of lights.
async function loadViews() {
  const [views, use] = await Promise.all([getJSON('/api/views'), getJSON('/api/use').catch(() => ({}))]);
  state.views = views.filter((v) => v.count === state.count);
  // The map in use is the one chosen; failing that, the newest whole scan, or the stills.
  const maps = mapsNow();
  state.mapKept = use[state.count]; // what the server has down as the choice, if anything
  state.mapId = (maps.find((m) => m.id === state.mapKept) || wholeMaps().pop() || maps[0])?.id || null;
  showViews();
  updateSpace();
}

function showViews() {
  const maps = mapsNow();
  $('#map-select').replaceChildren(...maps.map((m) => new Option(m.name, m.id)));
  $('#map-select').value = state.mapId || '';
  $('#maps').hidden = maps.length < 2;
  $('#view-select').replaceChildren(...viewsInUse().map((v) => new Option(v.name, v.id)));
  $('#views').hidden = !state.views.length;
  $('#view-select').value = state.viewId || '';
}

// With two or more viewpoints, work out where the lights are in 3D (space.js). It takes a moment,
// so it runs after the page has had a chance to redraw.
// A viewpoint chosen by turning the model holds only its angle to rely on: where each light falls
// in it is worked out again from whatever the map is now.
function refreshAngles(space) {
  if (space.points.length !== state.count) return;
  for (const v of state.views) {
    if (!v.pose?.angle) continue;
    const flat = flatten(space.points, space.sure, v.pose.angle);
    v.points = flat.points;
    v.aspect = flat.aspect;
    if (v.id === state.viewId) {
      state.points = v.points;
      setAspect(v.aspect);
      refresh();
    }
  }
}

let spaceJob = 0;
function updateSpace() {
  const job = ++spaceJob;
  const tell = (text) => ($('#space-status').textContent = text);
  const set = (space) => {
    state.space = space;
    stale = true;
    $('#space-mode').hidden = !space || space.flat;
    $('#view-angle').hidden = !space || space.flat;
    refresh();
    if (space && !space.flat) refreshAngles(space);
  };
  // Only the map in use. (Viewpoints chosen by turning the model, angle.js, are made from the
  // map and are not evidence for it.)
  const real = mapInUse()?.views || [];
  // The new scan's map is kept ready-made.
  const solved = real.length === 1 && real[0].solved;
  if (solved && solved.points?.length === state.count) {
    const located = solved.sure.filter(Boolean).length;
    // (A scan made from one spot is the lights as seen from there: flat, and used so.)
    set({ points: solved.points, sure: solved.sure, located, views: solved.pictures, flat: !!solved.flat });
    const rest = state.count - located;
    const better = solved.flat && mapIn3D();
    tell((solved.flat
      ? `"${real[0].name}" is flat: ${located} of ${state.count} lights as seen from the one spot it was scanned from, so effects are laid over them as seen from there. ` +
        (better ? `Choose "${better.name}" under Map` : 'Scan again with a step or two to the side') + ', and they run in true 3D, right from any angle.'
      : `3D map "${real[0].name}": ${located} of ${state.count} lights placed, from a walk of ${solved.seconds} seconds.`) +
      (rest ? ` The other ${rest} are put on the wire between their neighbours.` : ''));
    return;
  }
  // A walk-around scan brings several spots with it; a still calibration is one spot.
  // Several scans together bring hundreds of in-between pictures, more than is worth the wait:
  // an even share of each scan's is kept, up to a total.
  const MOST_EXTRA = 200;
  const extras = real.reduce((sum, v) => sum + (v.more?.length || 0), 0);
  const keepEvery = Math.max(1, extras / MOST_EXTRA);
  const spots = real.flatMap((v) => [
    v,
    ...(v.frames || []).map((points) => ({ aspect: v.aspect, points })),
    ...(v.more || [])
      .filter((_, k) => Math.floor((k + 1) / keepEvery) > Math.floor(k / keepEvery))
      .map((points) => ({ aspect: v.aspect, points, extra: true })),
  ]);
  if (spots.length < 2) {
    set(null);
    // (With a scan saved, true 3D is one choice away; without one, it is a New scan away.)
    const scan = mapIn3D();
    tell('Effects are laid flat over the lights as seen from this viewpoint. ' +
      (scan ? `Choose "${scan.name}" under Map` : 'Tap New scan on the Calibrate tab and walk round the lights') + ', and they run in true 3D, right from any angle.');
    return;
  }
  tell('Working out where the lights are in 3D…');
  buildSpace(spots, state.strings).then((space) => {
    if (job !== spaceJob) return;
    if (!space || !space.located) {
      set(null);
      tell('Could not build a 3D map from these viewpoints. Try one from a more different angle.');
    } else if (space.flat) {
      set(space);
      tell('The lights look flat from these viewpoints (or the spots are too close together), so effects stay flat. A viewpoint from further round the side adds depth.');
    } else {
      set(space);
      const rest = state.count - space.located;
      const name = wholeMaps().length && mapInUse()?.id !== STILLS ? ` "${mapInUse().name}"` : '';
      tell(`3D map${name}: ${space.located} of ${state.count} lights located from ${space.views} pictures.` +
        (rest ? ` The other ${rest} are placed by guesswork along the string; a scan from another side fills them in.` : '') +
        checkAgainstSimulator(space));
      // The simulator's lights may still be settling when the page has just loaded: mark it again.
      if (LAB) {
        const text = $('#space-status').textContent;
        setTimeout(() => {
          if (job !== spaceJob || $('#space-status').textContent !== text) return;
          const cut = text.indexOf(' Checked against the simulator');
          tell((cut < 0 ? text : text.slice(0, cut)) + checkAgainstSimulator(space));
        }, 6000);
      }
    }
  });
}

// The map is worked out by a background worker, so the page stays usable meanwhile (several
// scans together can take many seconds); without workers, on the page itself.
let spaceWorker;
function buildSpace(spots, strings) {
  try {
    spaceWorker ??= new Worker(new URL('./map-worker.js', import.meta.url), { type: 'module' });
  } catch {
    spaceWorker = null;
  }
  if (!spaceWorker) {
    return new Promise((done) => setTimeout(() => {
      try {
        done(reconstruct(spots, strings));
      } catch (err) {
        console.error(err);
        done(null);
      }
    }, 60));
  }
  const id = ++spaceAsked;
  return new Promise((done) => {
    const hear = ({ data }) => {
      if (data.id !== id) return;
      spaceWorker.removeEventListener('message', hear);
      done(data.space);
    };
    spaceWorker.addEventListener('message', hear);
    spaceWorker.postMessage({ id, views: spots, strings, whole: true });
  });
}
let spaceAsked = 0;

// In the lab the simulator knows where every light really is, so the 3D map can be marked:
// line it up with the truth and say how far out the lights are. Returns a sentence for the
// status line (empty outside the lab), and leaves the details in window.lastCheck.
function checkAgainstSimulator(space) {
  const truth = LAB && $('#simframe').contentWindow?.simLights?.();
  if (!truth || truth.length !== space.points.length) return '';
  const pc = (v) => (v * 100).toFixed(1) + '%';
  const all = truth.map(() => true);
  const located = compare(space, { points: truth, sure: all }, true);
  window.lastCheck = { located };
  if (located.mirrored) return ' Checked against the simulator: the map is a mirror image of the real layout.';
  if (located.median === undefined) return '';
  const out = located.each.filter((e) => e.apart > 0.05).sort((a, b) => b.apart - a.apart);
  let text = ` Checked against the simulator's true positions: the located lights are typically ${pc(located.median)} of the layout's width out, ` +
    `the worst ${pc(located.worst)}; ${located.both - out.length} of ${located.both} are within 5%` +
    (out.length ? ` (out: light ${out.slice(0, 6).map((e) => `${e.i + 1} by ${pc(e.apart)}`).join(', ')}${out.length > 6 ? ', …' : ''}).` : '.');
  // The guessed lights, measured in the frame that fits the located ones.
  const guessed = space.points.map((_, i) => i).filter((i) => !space.sure[i]);
  if (guessed.length && located.fit) {
    const far = guessed.map((i) => Math.hypot(...located.fit(space.points[i]).map((v, k) => v - truth[i][k])) / located.size).sort((a, b) => a - b);
    window.lastCheck.guessed = far;
    text += ` The ${guessed.length} guessed lights are typically ${pc(far[far.length >> 1])} out, the worst ${pc(far[far.length - 1])}.`;
  }
  return text;
}

// Switch to a viewpoint: its light positions, its camera shape and its own picture.
function useView(id) {
  if (state.viewId && state.points) {
    const keep = document.createElement('canvas');
    keep.width = ink.width;
    keep.height = ink.height;
    keep.getContext('2d').drawImage(ink, 0, 0);
    drawings.set(state.viewId, { ink: keep, effect: state.effect });
  }
  const view = state.views.find((v) => v.id === id) || null;
  state.viewId = view?.id || null;
  state.points = view?.points || null;
  stale = true;
  if (view) {
    setAspect(view.aspect);
    ictx.globalCompositeOperation = 'source-over';
    ictx.clearRect(0, 0, ink.width, ink.height);
    const mine = drawings.get(view.id);
    if (mine) {
      ictx.drawImage(mine.ink, 0, 0, ink.width, ink.height);
      setEffect(mine.effect);
    }
    localStorage.setItem('viewpoint', view.id);
    if (view.pose?.pos) simCamera()?.set(view.pose);
  }
  $('#view-select').value = state.viewId || '';
  $('#roll').value = view?.pose?.roll || 0;
  state.dirty = true;
  refresh();
}

// ---- drawing ----

function setEffect(name, options) {
  const def = EFFECTS.find((e) => e.id === name);
  state.effect = def ? name : 'none';
  engine.setEffect(state.effect, options);
  for (const b of document.querySelectorAll('[data-effect]')) b.classList.toggle('on', b.dataset.effect === state.effect);
  $('#fx-about').textContent = def ? `${def.name}: ${def.about}` : 'Pick an effect, or just draw.';
  if (def && !def.morph && def.group !== fx.group && !fx.shuffle) showGroup(def.group);
  if (def?.music && !audio.state.on) setMusic(true);
  fx.effect = state.effect;
  saveFx();
  showPalette();
  state.dirty = true;
}

// The list of effects in one group.
function showGroup(id) {
  fx.group = id;
  saveFx();
  for (const b of document.querySelectorAll('[data-group]')) b.classList.toggle('open', b.dataset.group === id);
  $('#words-row').hidden = id !== 'words';
  $('#fx-list').replaceChildren(...EFFECTS.filter((e) => e.group === id).map((e) => {
    const b = document.createElement('button');
    b.textContent = e.name;
    b.dataset.effect = e.id;
    b.title = e.about;
    b.classList.toggle('on', e.id === state.effect);
    b.onclick = () => {
      setShuffle(false);
      picks++;
      setEffect(e.id);
    };
    return b;
  }));
}

// Shuffle: move on to another effect every so often, blending from one to the next.
const SHUFFLE_MS = 18000;
let nextShuffle = 0;
function setShuffle(on) {
  fx.shuffle = on;
  saveFx();
  $('#shuffle').classList.toggle('on', on);
  nextShuffle = 0;
}
function shuffleOn(t) {
  if (!fx.shuffle || t < nextShuffle) return;
  nextShuffle = t + SHUFFLE_MS;
  // (Writing only joins in while the Words group is the one open.)
  const pool = EFFECTS.filter((e) => e.id !== state.effect && !e.morph && (audio.state.on || !e.music) && (fx.group === 'words' || !e.words));
  setEffect(pool[(Math.random() * pool.length) | 0].id);
}

async function setMusic(on) {
  const note = $('#music-status');
  if (on) {
    const mode = await audio.start();
    note.textContent = mode === 'mic'
      ? 'Listening. Effects move with the music; the Music group is built for it.'
      : 'The microphone could not be used, so a built-in drum beat is standing in.';
  } else audio.stop();
  note.hidden = !on;
  $('#music').classList.toggle('on', on);
  $('#music-bars').hidden = !on;
}

function drawMusic(a) {
  const c = $('#music-bars');
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  const w = c.width / a.bands.length;
  a.bands.forEach((v, b) => {
    g.fillStyle = a.hit ? '#fff' : `hsl(${200 - b * 9} 90% 60%)`;
    g.fillRect(b * w, c.height * (1 - v), w - 1, c.height * v + 1);
  });
}

function showPalette() {
  const def = EFFECTS.find((e) => e.id === state.effect);
  const id = fx.palette === 'own' ? def?.palette || 'rainbow' : fx.palette;
  const p = PALETTES.find((q) => q.id === id);
  const stops = (q) => buildPalette(q.stops, q.loop);
  const lut = (def?.morph && fx.palette === 'own'
    ? mixPalettes(morphNow.mix.map(([name, share]) => [stops(PALETTES.find((q) => q.id === name) || PALETTES[0]), share]))
    : p ? stops(p) : buildPalette(brushStops(state.color), false)).loop;
  const c = $('#palette-bar');
  const g = c.getContext('2d');
  for (let x = 0; x < c.width; x++) {
    const j = Math.floor((x / c.width) * 256) * 3;
    g.fillStyle = `rgb(${lut[j] * 255},${lut[j + 1] * 255},${lut[j + 2] * 255})`;
    g.fillRect(x, 0, 1, c.height);
  }
}

// ---- the Morph screen ----

// What the morphing pattern is set to: its dials and the palettes it mixes (fx-morph.js). The
// screen itself is morph-ui.js; what it wants kept between visits rides along in `fx`.
let morphNow = { genes: [], mix: [['rainbow', 1]] };
const morph = createMorph({
  root: $('#morph'),
  saved: fx.morph,
  change(mixed) {
    const colours = JSON.stringify(mixed.mix) !== JSON.stringify(morphNow.mix);
    morphNow = mixed;
    if (colours && state.effect === 'morph') showPalette();
  },
  save(kept) {
    fx.morph = kept;
    saveFx();
  },
});
morphNow = morph.mixed;
// What the engine is told, for whichever effect is playing.
const settingsNow = () => ({
  palette: fx.palette, speed: fx.speed, size: fx.size, brush: state.color, text: fx.text,
  ...(state.effect === 'morph' ? { genes: morphNow.genes, mix: morphNow.mix } : null),
});

// Tell the engine where the lights are: in 3D when the map exists, otherwise laid flat as this
// viewpoint sees them. Either way they are fitted into a box from -1 to 1.
function placeLights() {
  stale = false;
  const n = state.points.length;
  const pos = new Float32Array(n * 3);
  const ok = new Uint8Array(n);
  // (A map made for a different number of lights is one that is about to be replaced.)
  const solid = state.space && !state.space.flat && fx.space === '3d' && state.space.points.length === n;
  if (solid) {
    // From a viewpoint chosen by turning the model, "left to right" and "front to back" are as
    // seen from that angle.
    const angle = state.views.find((v) => v.id === state.viewId)?.pose?.angle;
    state.space.points.forEach((p, i) => {
      if (!p) return;
      pos.set(angle ? turn(p, angle[0], angle[1]) : p, i * 3);
      ok[i] = 1;
    });
  } else {
    const aspect = paint.width / paint.height;
    const seen = state.points.filter((p) => p.x >= 0 || p.y >= 0); // strings never seen are parked off-screen
    const xs = seen.map((p) => p.x * aspect);
    const ys = seen.map((p) => -p.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const half = Math.max(Math.max(...xs) - cx, Math.max(...ys) - cy, 1e-6);
    state.points.forEach((p, i) => {
      if (p.x < 0 && p.y < 0) return;
      pos[i * 3] = (p.x * aspect - cx) / half;
      pos[i * 3 + 1] = (-p.y - cy) / half;
      ok[i] = 1;
    });
  }
  // Which way is up, as set with the Turn slider: the whole layout turned about the line of sight.
  const roll = ((state.views.find((v) => v.id === state.viewId)?.pose?.roll || 0) * Math.PI) / 180;
  if (roll) {
    const c = Math.cos(roll);
    const s = Math.sin(roll);
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3];
      const y = pos[i * 3 + 1];
      pos[i * 3] = x * c - y * s;
      pos[i * 3 + 1] = x * s + y * c;
    }
  }
  placed = { pos, ok, strings: state.strings, flat: !solid, sure: solid ? state.space.sure : null };
  placedN++;
  engine.setLights(placed);
}

// Colour for each light: the average of the picture around the light's position.
function sample() {
  const w = paint.width;
  const h = paint.height;
  const px = pctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(state.points.length * 3);
  const cover = new Float32Array(state.points.length); // how much of the picture there is at each light
  state.points.forEach((p, n) => {
    const cx = Math.round(p.x * w);
    const cy = Math.round(p.y * h);
    let r = 0;
    let g = 0;
    let b = 0;
    let seen = 0;
    let solid = 0;
    for (let y = cy - 2; y <= cy + 2; y++) {
      for (let x = cx - 2; x <= cx + 2; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4;
        const a = px[i + 3] / 255;
        r += px[i] * a;
        g += px[i + 1] * a;
        b += px[i + 2] * a;
        solid += a;
        seen++;
      }
    }
    if (seen) {
      out.set([r / seen, g / seen, b / seen], n * 3);
      cover[n] = solid / seen;
    }
  });
  return { out, cover };
}

// The server refused a frame: the set of lights has changed (another scene in the simulator, or a
// restart with different strings). Switch to the viewpoints saved for the new set, if there are any.
async function resync() {
  const config = await getJSON('/api/config').catch(() => null);
  if (!config || config.count === state.count) return;
  speakUp();
  state.count = config.count;
  state.strings = config.strings;
  state.viewId = null;
  state.points = null;
  await loadViews();
  useView(viewsInUse()[0]?.id);
  if (state.points && state.effect === 'none') {
    const before = EFFECTS.find((e) => e.id === fx.effect && !e.music);
    if (before) setEffect(before.id, { cut: true });
  }
  if (state.points) $('#draw-status').textContent = 'The lights changed; switched to a viewpoint saved for this set.';
  else {
    say('The lights have changed. Calibrate from here to map the new set.');
    setTab('calibrate');
  }
}

// A few frames may be on their way at once, so one slow trip does not hold up the frames behind
// it. Past that the network is not keeping up, and only the newest frame waits.
const ABREAST = 4;
let sending = 0;
let waiting = null;
let mending = false;
async function push(buf, kind, made = performance.now()) {
  if (sending >= ABREAST || mending) {
    waiting = { buf, kind, made };
    return;
  }
  sending++;
  try {
    await sendFrame(buf, made, kind);
  } catch (err) {
    if (err.stoodDown) standDown();
    else {
      $('#draw-status').textContent = err.message;
      // (Not got there: once more in a moment.)
      setTimeout(() => {
        shown = null;
        state.dirty = true;
      }, 1000);
      if (!mending) {
        mending = true;
        await resync();
        mending = false;
      }
    }
  }
  sending--;
  if (waiting && !mending) {
    const next = waiting;
    waiting = null;
    push(next.buf, next.kind, next.made);
  }
}

// ---- effects played by the server ----
//
// An effect's frames are made by the server, next to the lights, where they keep an even beat
// (player.js). This device says what to play and goes on drawing the same effect for itself, as
// the dots on screen. Two things stay with this device, which then sends the frames itself:
// effects driven by the microphone, and a drawing with no effect under it.
const b64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(s);
};
let placed = null; // the layout last given to the engine
let placedN = 0;
let asked = null; // what the server was last asked to play, and has agreed to
let asking = false;
let askedAt = 0;
let sent = { lights: null, glyphs: null, points: null }; // which layout, letters and map of patterns the server already has
let inkWas = new Uint8Array(0);
let inkText = null;

function serve(out, cover) {
  const now = performance.now();
  // The drawing over the effect: its colour at each light and how solidly it covers it.
  const drawing = new Uint8Array(cover.length * 4);
  let any = false;
  for (let i = 0; i < cover.length; i++) {
    drawing.set([out[i * 3], out[i * 3 + 1], out[i * 3 + 2], Math.round(cover[i] * 255)], i * 4);
    if (cover[i] > 0) any = true;
  }
  if (drawing.length !== inkWas.length || drawing.some((v, i) => v !== inkWas[i])) {
    inkWas = drawing;
    inkText = any ? b64(drawing) : null;
  }
  const want = wantNow();
  const wanted = JSON.stringify(want);
  const is = standing();
  if (asking) return;
  // (Picking what is showing already is said too: another phone may have changed it a moment ago.)
  if (wanted === asked && is.picks === basis.picks) {
    basis = is;
    return;
  }
  if (now - askedAt < 100) return; // a slider being dragged: ten changes a second is plenty
  askedAt = now;
  asking = true;
  waiting = null;
  ask(want, wanted, is).catch((err) => {
    asked = null;
    if (err.stoodDown) standDown();
    else $('#draw-status').textContent = err.message;
  }).finally(() => (asking = false));
}

// What the server should be playing, by this page.
function wantNow() {
  // A drifting pattern is not sent dial by dial: the server is told of the walk, and takes it too.
  const drift = state.effect === 'morph' ? morph.drift : null;
  return {
    effect: state.effect,
    settings: drift ? { ...settingsNow(), genes: null, mix: null, drift } : settingsNow(),
    brightness: state.brightness,
    lightsKey: `${me}:${session}:${placedN}`,
    glyphsKey: `${me}:${fx.text}`,
    pointsKey: drift ? `${me}:${session}:${morph.pointsN}` : undefined,
    ink: inkText,
  };
}

async function ask(want, wanted, is) {
  const full = () => ({
    ...want, key: `${me}:${session}`,
    lights: want.lightsKey === sent.lights ? undefined : {
      pos: b64(new Uint8Array(placed.pos.buffer)), ok: b64(placed.ok), strings: placed.strings, flat: placed.flat, sure: placed.sure,
    },
    glyphs: want.glyphsKey === sent.glyphs ? undefined : glyphsFor(fx.text),
    points: !want.pointsKey || want.pointsKey === sent.points ? undefined : morph.table(),
    now: Date.now(), // this device's clock, which a drift's starting time is told by
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers = { 'Content-Type': 'application/json', 'X-Client': me, 'X-N': String(++sentN) };
    if (take) headers['X-Take'] = '1';
    const res = await fetch('/api/play', { method: 'POST', headers, body: JSON.stringify(full()) });
    if (res.status === 423) throw Object.assign(new Error('Another phone has the lights.'), { stoodDown: true });
    if (!res.ok) {
      await resync();
      return;
    }
    take = false;
    const { need, rev: at } = await res.json();
    if (!need.length) {
      rev = at;
      sent = { lights: want.lightsKey, glyphs: want.glyphsKey, points: want.pointsKey || sent.points };
      asked = wanted;
      basis = is;
      return;
    }
    sent = { lights: null, glyphs: null, points: null }; // the server has forgotten them (it was restarted): send all
  }
}

// ---- one truth ----
//
// What the lights are doing is the server's to know (/api/state). When this page is opened, and
// whenever another phone changes something, it follows: it shows what the lights are doing, and
// sends nothing. When its user changes something it speaks up, and the other phones follow it.
const LOOK_MS = 2000;
const PLAIN = ['brightness', 'palette', 'speed', 'size', 'brush']; // can be changed whoever chose the pattern
let following = false;
let basis = null; // how this page stood when it last agreed with the server
let rev = 0; // the server's count of changes, as this page last saw it
let shown = null; // with no effect playing: how this page stood when it last sent its picture
let looking = false;
let lookedAt = 0;
let picks = 0; // counts the patterns the user has picked, so picking the one already shown counts too
let inkN = 0; // counts the changes the user makes to the drawing
let inkMine = false; // whether there is anything of the user's own in the drawing
let inkKept = null; // the user's drawing, set aside when another phone's took its place

// Everything the user can change that the lights go by.
const standing = () => ({
  brightness: state.brightness, palette: fx.palette, speed: fx.speed, size: fx.size, brush: fx.palette === 'brush' ? state.color : '',
  effect: state.effect, picks, text: fx.text, ink: inkN, music: audio.state.on,
  morph: state.effect !== 'morph' ? '' : morph.drift ? `drift ${morph.drift.seed} ${JSON.stringify(morph.drift.tweak)}` : JSON.stringify([morphNow.genes, morphNow.mix]),
  map: `${state.mapId} ${state.viewId} ${fx.space} ${state.views.find((v) => v.id === state.viewId)?.pose?.roll || 0}`,
});

// Say afresh what the lights should show.
function speakUp() {
  following = false;
  asked = shown = null;
  state.dirty = true;
  $('#shared').hidden = true;
}

// Another phone has the lights: see what it is doing with them.
function standDown() {
  following = true;
  take = false;
  waiting = null;
  basis = standing();
  rev = lookedAt = 0;
}

const changedFrom = (was, is = standing()) => Object.keys(is).filter((k) => is[k] !== was[k]);

// Whether there is nothing more to send: this page is following, and nothing here has been changed
// since, or no more than the server has now been told.
function silent() {
  if (!following && asked === null) return false;
  const is = standing();
  const changed = changedFrom(basis, is);
  if (!changed.length) return following;
  if (!changed.every((k) => PLAIN.includes(k))) {
    if (!following) return false;
    speakUp();
    take = true;
    return false;
  }
  // Only the brightness, say. That is all the server is told: the pattern goes on as it is, and
  // whatever another phone has set a moment ago stays set.
  if (asking || performance.now() - askedAt < 100) state.dirty = true; // in a moment
  else adjust(is, changed);
  return true;
}

async function adjust(is, changed) {
  asking = true;
  askedAt = performance.now();
  sentN++;
  const wanted = following ? null : JSON.stringify(wantNow());
  try {
    const res = await fetch('/api/adjust', { method: 'POST', headers: { 'X-Client': me }, body: JSON.stringify(Object.fromEntries(changed.map((k) => [k, is[k]]))) });
    basis = is;
    if (wanted) asked = wanted;
    // (Anything else that has changed meanwhile is seen at the next look.)
    const { rev: at } = await res.json();
    if (at === rev + 1) rev = at;
    else lookedAt = 0;
  } catch (err) {
    $('#draw-status').textContent = err.message;
  }
  asking = false;
}

// Whether the user has changed something that the server has yet to be told.
const untold = () => (following ? changedFrom(basis).length > 0
  : state.effect === 'none' || audio.state.on ? state.dirty : JSON.stringify(wantNow()) !== asked || picks !== basis.picks);

async function look() {
  if (looking || asking || sending || mending || document.hidden || untold()) return;
  looking = true;
  const before = JSON.stringify([standing(), sentN]);
  try {
    const there = await getJSON('/api/state');
    // (If the user has been quicker, their change goes first.)
    if (!asking && !sending && !state.busy && !state.picking && JSON.stringify([standing(), sentN]) === before) heed(there);
  } catch {
    // (The server is away: the next look may find it.)
  }
  looking = false;
}

function heed(there) {
  take = false;
  if (there.count !== state.count) {
    mending = true;
    resync().finally(() => (mending = false));
    return;
  }
  if (there.fresh) {
    // It has been told nothing (it is new, or the lights have changed): this page may say.
    if (following || there.rev !== rev) speakUp();
    rev = there.rev;
    return;
  }
  if (!following && there.key === `${me}:${session}`) {
    // What this page asked for; but another phone may have dimmed it, say.
    if (there.rev !== rev) {
      takePlain(there);
      asked = there.effect ? JSON.stringify(wantNow()) : null;
      shown = JSON.stringify(standing());
    }
    rev = there.rev;
    return;
  }
  if (!following || there.rev !== rev || there.drift !== null) follow(there);
}

// Show what the lights are doing. at once: with no blending in from what was showing.
function follow(there, atOnce = false) {
  const other = there.by !== me;
  following = true;
  asked = shown = waiting = null;
  rev = there.busy ? 0 : there.rev;
  $('#shared').hidden = !other;
  $('#shared').textContent = there.busy === 'scan' ? 'Another phone is mapping the lights. They can be changed again when it has finished.'
    : there.busy === 'music' ? 'Another phone is playing the lights to music. Pick something here to take over.'
      : 'Chosen on another phone. What you change here changes the lights for both.';
  if (other && audio.state.on) setMusic(false);
  if (other && fx.shuffle) setShuffle(false);
  if (!there.busy) {
    takePlain(there);
    if (there.effect) {
      fx.text = there.settings.text || fx.text;
      $('#words').value = fx.text;
      // (A drift this phone began itself, it is still taking.)
      if (there.effect === 'morph' && there.settings.genes && (there.drift === null || morph.drift?.seed !== there.drift)) {
        morph.show(there.settings, there.drift !== null);
      }
    }
    if (state.effect !== (there.effect || 'none') || atOnce) setEffect(there.effect || 'none', { cut: atOnce });
    takeInk(there.ink || there.picture, there.ink ? 4 : 3);
    if (state.tab === 'morph' && state.effect !== 'morph') setTab('draw');
  }
  basis = standing();
}

function takePlain(there) {
  state.brightness = there.brightness;
  if (there.settings) {
    const { palette, speed, size, brush } = there.settings;
    Object.assign(fx, { palette, speed, size });
    if (palette === 'brush') pickColor(brush);
  }
  saveFx();
  showControls();
  showPalette();
  state.dirty = true;
}

// The drawing on the lights, put on the canvas as a dot at each light. (The strokes themselves
// are only on the phone that drew them.) per: 4 bytes a light, colour and how solid; or 3.
function takeInk(text, per) {
  if (per === 4 && text === inkText) return; // the one that is here already
  if (inkMine) {
    inkKept = document.createElement('canvas');
    inkKept.width = ink.width;
    inkKept.height = ink.height;
    inkKept.getContext('2d').drawImage(ink, 0, 0);
    $('#ink-back').hidden = false;
  }
  inkMine = false;
  ictx.globalCompositeOperation = 'source-over';
  ictx.clearRect(0, 0, ink.width, ink.height);
  state.dirty = true;
  if (!text) return;
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  state.points?.forEach((p, i) => {
    const at = i * per;
    const solid = per === 4 ? bytes[at + 3] / 255 : bytes[at] + bytes[at + 1] + bytes[at + 2] > 0 ? 1 : 0;
    if (!solid) return;
    ictx.fillStyle = `rgba(${[0, 1, 2].map((k) => Math.min(255, Math.round(bytes[at + k] / solid)))},${solid})`;
    ictx.beginPath();
    ictx.arc(p.x * ink.width, p.y * ink.height, 4, 0, Math.PI * 2);
    ictx.fill();
  });
}
const drew = () => {
  inkN++;
  inkMine = true;
  state.dirty = true;
};
document.addEventListener('visibilitychange', () => (lookedAt = 0)); // (woken: look at once)

let lastSent = 0;
function loop(t) {
  requestAnimationFrame(loop);
  if ((state.tab !== 'draw' && state.tab !== 'morph') || state.busy || state.picking || !state.points) return;
  if (t - lookedAt > LOOK_MS || !lookedAt) {
    lookedAt = t;
    look();
  }
  if (state.tab === 'morph') morph.tick(t);
  if (t - lastSent < 33 || (state.effect === 'none' && !state.dirty)) return;
  if (state.points.length !== state.count) return;
  lastSent = t;
  state.dirty = false;
  if (stale) placeLights();
  shuffleOn(t);
  const heard = audio.read(t);
  if (heard.on) drawMusic(heard);
  const hush = silent();
  const settings = settingsNow();
  const direct = state.effect === 'none' ? null : engine.render(t, settings, heard);
  pctx.clearRect(0, 0, paint.width, paint.height);
  pctx.drawImage(ink, 0, 0);
  const { out, cover } = sample();
  const inkOnly = direct && !heard.on ? { out: out.slice(), cover } : null;
  if (direct) {
    // The drawing sits on top of the effect wherever there is ink.
    for (let i = 0; i < out.length; i++) out[i] = Math.min(255, direct[i] * (1 - cover[(i / 3) | 0]) + out[i]);
    // Show the effect on the phone as a dot for each light.
    state.points.forEach((p, n) => {
      pctx.fillStyle = `rgb(${direct[n * 3]},${direct[n * 3 + 1]},${direct[n * 3 + 2]})`;
      pctx.beginPath();
      pctx.arc(p.x * paint.width, p.y * paint.height, state.points.length > 600 ? 1.5 : 4, 0, Math.PI * 2);
      pctx.fill();
    });
  }
  if (hush) return;
  if (direct && !heard.on) {
    serve(inkOnly.out, inkOnly.cover);
    return;
  }
  asked = null; // these frames take the lights back from the server
  if (!heard.on) {
    // A still picture: sent when there is something new in it, not whenever it is drawn again.
    const is = JSON.stringify(standing());
    if (is === shown) return;
    shown = is;
  }
  push(out, heard.on ? 'music' : 'picture');
}

function strokeTo(e, from) {
  const box = paint.getBoundingClientRect();
  const to = {
    x: ((e.clientX - box.left) / box.width) * ink.width,
    y: ((e.clientY - box.top) / box.height) * ink.height,
  };
  ictx.globalCompositeOperation = state.erase ? 'destination-out' : 'source-over';
  ictx.strokeStyle = state.color;
  ictx.lineWidth = state.size;
  ictx.lineCap = 'round';
  ictx.beginPath();
  ictx.moveTo((from || to).x, (from || to).y);
  ictx.lineTo(to.x, to.y + 0.01);
  ictx.stroke();
  drew();
  return to;
}

let pen = null;
paint.addEventListener('pointerdown', (e) => {
  if (state.tab !== 'draw') return;
  paint.setPointerCapture(e.pointerId);
  pen = strokeTo(e, null);
});
paint.addEventListener('pointermove', (e) => {
  if (pen) pen = strokeTo(e, pen);
});
for (const type of ['pointerup', 'pointercancel']) paint.addEventListener(type, () => (pen = null));

// ---- controls ----

for (const b of document.querySelectorAll('nav button')) b.onclick = () => setTab(b.dataset.tab);

$('#btn-camera').onclick = async () => {
  try {
    await startCamera();
    say('Tap New scan, then move steadily round the lights while they blink.');
  } catch (err) {
    say(err.message);
  }
  refresh();
};
$('#btn-capture').onclick = () => {
  // It needs the lights mapped in 3D to know where the camera is, and the map to say how far the
  // camera's lens sees. Only maps from the older walk-round scan (now gone from this tab) say
  // that: a map from New scan does not, yet.
  if (!state.space || state.space.flat || !state.space.focal) return say('Capturing the room does not yet work with a map from New scan: it needs one from the older "Scan in 3D", chosen under Map.');
  runCapture();
};
// (The phone hands out motion readings only if asked right in the tap.)
$('#btn-paint').onclick = () => runPaint(REPLAY ? null : askMotion());
$('#btn-quick').onclick = () => {
  quick = !quick;
  localStorage.setItem('quick', quick ? '1' : '0');
  refresh();
  say(quick
    ? 'Faster is on for the new scan: the camera takes 60 pictures a second and the lights blink half as fast again, so each is read in a second or so. Leave it off if flashing lights trouble anyone who can see them.'
    : 'Faster is off: the new scan blinks at its ordinary pace.');
};
$('#btn-finish').onclick = () => finishWalk?.();
$('#btn-cancel').onclick = () => abort?.abort();

const pickColor = (color) => {
  state.color = color;
  state.erase = false;
  $('#eraser').classList.remove('on');
  for (const s of document.querySelectorAll('.swatch')) s.classList.toggle('on', s.dataset.color === color);
  if (fx.palette === 'brush') showPalette();
};
for (const s of document.querySelectorAll('.swatch')) {
  s.style.background = s.dataset.color;
  s.onclick = () => pickColor(s.dataset.color);
}
$('#custom').oninput = (e) => pickColor(e.target.value);
$('#size').oninput = (e) => (state.size = Number(e.target.value));
$('#eraser').onclick = () => $('#eraser').classList.toggle('on', (state.erase = !state.erase));
$('#clear').onclick = () => {
  ictx.clearRect(0, 0, ink.width, ink.height);
  drew();
  inkMine = false;
};
$('#ink-back').onclick = () => {
  ictx.globalCompositeOperation = 'source-over';
  ictx.clearRect(0, 0, ink.width, ink.height);
  ictx.drawImage(inkKept, 0, 0, ink.width, ink.height);
  $('#ink-back').hidden = true;
  drew();
};
$('#fill').onclick = () => {
  ictx.globalCompositeOperation = 'source-over';
  ictx.fillStyle = state.color;
  ictx.fillRect(0, 0, ink.width, ink.height);
  drew();
};
$('[data-effect=none]').onclick = () => {
  picks++;
  setShuffle(false);
  setEffect('none');
};
for (const g of GROUPS) {
  const b = document.createElement('button');
  b.textContent = g.name;
  b.dataset.group = g.id;
  b.onclick = () => showGroup(g.id);
  $('#fx-groups').append(b);
}
$('#palette').append(
  new Option("Each effect's own colours", 'own'),
  new Option('The brush colour', 'brush'),
  ...PALETTES.map((p) => new Option(p.name, p.id)),
);
$('#palette').onchange = (e) => {
  fx.palette = e.target.value;
  saveFx();
  showPalette();
};
// The sliders sit in the middle at "normal" and multiply or divide from there.
const sliders = [];
const slider = (id, key, range) => {
  sliders.push(() => ($(id).value = 50 + (50 * Math.log(fx[key])) / Math.log(range)));
  $(id).oninput = (e) => {
    fx[key] = range ** ((Number(e.target.value) - 50) / 50);
    saveFx();
  };
};
slider('#speed', 'speed', 4);
slider('#scale', 'size', 2.5);
// The controls, put where things stand.
const showControls = () => {
  $('#palette').value = fx.palette;
  $('#brightness').value = Math.round(state.brightness * 100);
  for (const put of sliders) put();
};
showControls();
$('#words').value = fx.text;
$('#words').oninput = (e) => {
  fx.text = e.target.value;
  saveFx();
};
$('#shuffle').onclick = () => setShuffle(!fx.shuffle);
$('#music').onclick = () => setMusic(!audio.state.on);
$('#space-mode').value = fx.space;
$('#space-mode').onchange = (e) => {
  fx.space = e.target.value;
  saveFx();
  stale = true;
};

$('#brightness').oninput = (e) => {
  state.brightness = Number(e.target.value) / 100;
  state.dirty = true;
};

$('#view-select').onchange = (e) => useView(e.target.value);
$('#map-select').onchange = (e) => useMap(e.target.value);
// Turn: which way is up for the effects, from this viewpoint. Followed live while it is dragged,
// and kept with the viewpoint when it is let go. Double-tap to set it straight again.
const turnTo = (degrees, keep) => {
  const view = state.views.find((v) => v.id === state.viewId);
  if (!view) return;
  view.pose = { ...view.pose, roll: degrees };
  stale = true;
  state.dirty = true;
  if (keep) {
    fetch('/api/views', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(view) }).catch(() => {});
  }
};
$('#roll').oninput = (e) => turnTo(Number(e.target.value), false);
$('#roll').onchange = (e) => turnTo(Number(e.target.value), true);
$('#roll').ondblclick = (e) => {
  e.target.value = 0;
  turnTo(0, true);
};
// Choose the angle the lights are looked at from by turning a model of them (angle.js). The real
// lights show left, right and top while it is turned.
$('#view-angle').onclick = async () => {
  const space = state.space;
  if (!space || space.flat || state.busy || state.picking || space.points.length !== state.count) return;
  const current = state.views.find((v) => v.id === state.viewId);
  state.picking = true;
  let angle = null;
  try {
    angle = await pickAngle({
      points: space.points,
      start: current?.pose?.angle || [0, 0],
      onTurn: (rgb) => sendFrame(rgb.map((v) => v * state.brightness)).catch(() => {}),
    });
  } finally {
    state.picking = false;
    speakUp();
  }
  if (!angle) return;
  const flat = flatten(space.points, space.sure, angle);
  // Turning an angle viewpoint again moves it; from any other viewpoint it makes a new one.
  const replace = current?.pose?.angle ? current : null;
  let number = 1;
  while (state.views.some((v) => v.name === `Angle ${number}`)) number++;
  const view = {
    id: replace?.id, name: replace?.name || `Angle ${number}`,
    count: state.count, aspect: flat.aspect, points: flat.points, pose: { angle, map: state.mapId },
  };
  const res = await fetch('/api/views', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(view),
  });
  view.id = (await res.json()).id;
  drawings.delete(view.id);
  if (state.viewId === view.id) state.viewId = null; // its old drawing no longer fits
  await loadViews();
  useView(view.id);
  setTab('draw');
};
$('#view-rename').onclick = async () => {
  const view = state.views.find((v) => v.id === state.viewId);
  const name = view && prompt('Name for this viewpoint', view.name)?.trim();
  if (!name) return;
  await fetch('/api/views/rename', { method: 'POST', body: JSON.stringify({ id: view.id, name }) });
  await loadViews();
};
$('#view-delete').onclick = async () => {
  const view = state.views.find((v) => v.id === state.viewId);
  if (!view || !confirm(isWhole(view) ? `Delete the map "${view.name}"? The whole scan goes with it.` : `Delete the viewpoint "${view.name}"?`)) return;
  await fetch('/api/views/delete', { method: 'POST', body: JSON.stringify({ id: view.id }) });
  drawings.delete(view.id);
  state.viewId = null;
  await loadViews();
  useView(viewsInUse()[0]?.id);
  if (!state.points) setTab('calibrate');
};
$('#image').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const img = await createImageBitmap(file);
  const k = Math.max(ink.width / img.width, ink.height / img.height);
  ictx.globalCompositeOperation = 'source-over';
  ictx.drawImage(img, (ink.width - img.width * k) / 2, (ink.height - img.height * k) / 2, img.width * k, img.height * k);
  drew();
  e.target.value = '';
};

// ---- start ----

if (LAB) {
  window.addEventListener('message', (e) => {
    if (e.origin === location.origin && e.data === 'lights-changed') resync();
  });
  document.body.classList.add('lab');
  $('#simframe').src = '/sim';
  $('#btn-camera').textContent = 'Use simulator as camera';
}
new ResizeObserver(drawOverlay).observe(stage);
setAspect(LAB ? 16 / 10 : 3 / 4);
pickColor(state.color);
setTab('calibrate');

const [there, health] = await Promise.all([getJSON('/api/state'), getJSON('/api/health').catch(() => null)]);
state.count = there.count;
state.strings = there.strings;
state.brightness = there.brightness;
showControls();
if (health) {
  $('#about').textContent = (health.build === 'source' ? 'Run from its source. ' : `Version ${health.build.slice(0, 7)}. `) +
    { on: 'The lights are answering.', off: 'The lights are not answering: they may be switched off.', simulated: 'The lights are simulated.' }[health.lights] +
    (health.saves ? '' : ` NOTHING CAN BE SAVED: ${health.whyNot}.`);
  if (health.notice && localStorage.getItem('notice') !== String(health.noticeAt)) {
    const on = new Date(health.noticeAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
    $('#notice p').textContent = `${on}: ${health.notice}`;
    $('#notice').hidden = false;
    $('#notice button').onclick = () => {
      localStorage.setItem('notice', String(health.noticeAt));
      $('#notice').hidden = true;
    };
  }
}
showGroup(GROUPS.some((g) => g.id === fx.group) ? fx.group : 'flow');
setShuffle(fx.shuffle);
// If the server has been told nothing yet, the effect that was last playing here is picked up (not
// a music one: the microphone needs a tap first).
const lastEffect = EFFECTS.find((e) => e.id === fx.effect && !e.music)?.id;
setEffect('none');
if (LAB) Object.assign(window, { labState: state, labFx: fx, labAudio: audio, labEffects: EFFECTS, labSetEffect: setEffect, labMorph: morph, labSetTab: setTab }); // for poking at from the console
await loadViews();
if (state.views.length) {
  const last = localStorage.getItem('viewpoint');
  useView(viewsInUse().some((v) => v.id === last) ? last : (viewsInUse()[0] || state.views[0]).id);
  const scan = wholeMaps().find((m) => m.id === state.mapId);
  say((scan ? `Using "${scan.name}", ${scan.views.some((v) => v.solved?.flat) ? 'the lights as scanned from one spot' : 'the map from a scan'}.` : 'Using a saved viewpoint.') + ' If the lights have moved, start the camera and tap New scan: it is saved as a map of its own, beside this one.');
  rev = there.rev;
  if (!there.fresh) follow(there, true);
  else if (lastEffect && state.effect === 'none') setEffect(lastEffect, { cut: true });
  setTab(state.effect === 'morph' ? 'morph' : 'draw');
}
// A scan that was under way when the page was last closed or restarted (a phone may restart a
// page that asks too much of it) left no map, and the page comes back looking much as it does
// after one: say so, and hand the server a note of it.
const left = REPLAY ? null : scanMark.read();
if (left) {
  const when = {
    walking: `${Math.round(left.seconds)} seconds into the walk, with ${left.placed} lights placed`,
    'working out the map': `after a walk of ${Math.round(left.seconds)} seconds, while the map was being worked out`,
  }[left.stage] ?? `after a walk of ${Math.round(left.seconds)} seconds, as the map was being saved`;
  cutShort = `The last scan was cut short: the page was closed or restarted ${when}. ` +
    (/^(walking|working out the map)$/.test(left.stage) ? 'No map came of it.' : 'Look under Map for whether its map was saved.') +
    (left.quick ? ' Faster was on: if this happens again, scan without it.' : '');
  say(cutShort);
  fetch(`/api/recording/${Date.now()}.json`, { method: 'POST', body: JSON.stringify({ kind: 'new scan cut short', ...left, found: Date.now(), agent: navigator.userAgent }) }).catch(() => {});
}
refresh();
requestAnimationFrame(loop);
