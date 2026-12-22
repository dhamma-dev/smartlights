// The guided scan. The work is done by newscan.js, the same as in the older app: a walk round the
// lights while they blink, with the phone's own account of how it is turned. Here it is asked for
// in three short lines, then one number and one hint at a time, and at the end the tree appears.
//
//   ?cam=sim          the simulator is the camera
//   ?replay=<name>    a recorded walk (recordings/<name>.json in the data folder) is gone through again

import { askMotion, newScan, scanMark } from '../newscan.js';
import { get, link } from './link.js';
import { play } from './play.js';
import { openStand } from './stand.js';
import { draw, modelOf } from './tree.js';
import { $, h, icon, plural, still, toast } from './ui.js';

const asked = new URLSearchParams(location.search);
const LAB = asked.get('cam') === 'sim';
const REPLAY = asked.get('replay');
let simframe = null;
if (LAB && !REPLAY) document.body.append((simframe = h('iframe', { id: 'simframe', src: '/sim', title: 'Simulator', tabIndex: -1 })));
const simCamera = () => simframe?.contentWindow?.simCamera;

let s = null; // the scan on screen: { box, video, marks, abort, finish, phase }

export function openScan() {
  if (s) return;
  s = { phase: 'ask' };
  s.video = h('video', { playsinline: '', muted: '' });
  s.video.muted = true;
  s.marks = h('canvas', { class: 'marks', 'aria-hidden': 'true' });
  s.result = h('canvas', { class: 'result', hidden: true, 'aria-label': 'Your lights as the scan found them' });
  s.view = h('div', { class: 'view' }, s.video, s.marks, s.result);
  s.title = h('h2', {}, 'Walk once round the lights');
  s.hint = h('p', { role: 'status', hidden: true });
  s.gauge = h('i');
  s.track = h('div', { class: 'gauge', hidden: true }, s.gauge);
  s.steps = h('ol', {}, ...[['moon', 'Other lights off, if you can.'], ['photo', 'Hold the phone up, with the whole tree in the picture.'], ['redo', 'Walk slowly sideways, all the way round. Lights that turn green are done.']].map(([i, text]) => h('li', {}, icon(i), h('span', {}, text))));
  s.quick = h('input', { type: 'checkbox', class: 'switch', role: 'switch', 'aria-label': 'Faster: the camera at 60 pictures a second', checked: localStorage.getItem('quick') === '1', onchange: (e) => localStorage.setItem('quick', e.target.checked ? '1' : '0') });
  s.faster = h('label', { class: 'row', hidden: true }, h('span', { style: { flex: 1 } }, 'Faster', h('small', { class: 'quiet', style: { display: 'block' } }, 'Camera at 60 pictures a second')), s.quick);
  s.go = h('button', { class: 'big solid', onclick: () => run(REPLAY ? null : askMotion()) }, 'Start');
  s.stop = h('button', { class: 'big', onclick: close }, 'Not now');
  s.box = h('section', { id: 'scan', role: 'dialog', 'aria-label': 'Scan the lights' }, s.view,
    h('div', { class: 'foot' }, s.title, s.track, s.steps, s.hint, s.faster, h('div', { class: 'row' }, s.stop, s.go)));
  $('#app').append(s.box);
  for (const type of ['resize', 'loadedmetadata', 'playing']) s.video.addEventListener(type, fit);
  addEventListener('resize', fit);
  if (REPLAY) return;
  if (LAB) return void startCamera().catch(() => setTimeout(() => s && startCamera().catch((err) => trouble(err)), 4000));
  startCamera().catch(trouble);
}

export function close() {
  if (!s) return;
  const was = s;
  s = null;
  was.abort?.abort();
  for (const track of was.video.srcObject?.getTracks?.() || []) track.stop();
  was.video.srcObject = null;
  removeEventListener('resize', fit);
  was.box.remove();
}

const plainly = (err) => ({
  NotAllowedError: 'The camera was not allowed. Allow it for this page in the browser’s settings (on an iPhone: the button beside the address, then Website Settings), and open the scan again.',
  NotFoundError: 'No camera was found on this device. Open this page on a phone.',
  NotReadableError: 'Something else is using the camera. Close it, and open the scan again.',
}[err.name] || err.message);
function trouble(err) {
  if (!s) return;
  s.steps.hidden = true;
  s.hint.hidden = false;
  s.hint.textContent = plainly(err);
  s.go.hidden = true;
  s.stop.textContent = 'Close';
}

// ---- the camera ----

async function startCamera() {
  const { video } = s;
  let stream;
  if (LAB) {
    const scene = simframe.contentDocument?.getElementById('scene');
    if (!scene) throw new Error('The simulator is still loading. Try again in a moment.');
    stream = scene.captureStream(s.quick.checked ? 60 : 30);
  } else {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('A phone only lends its camera to a page with a secure address, one that begins with https. Open the lights at that address, and scan there.');
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } });
  }
  if (!s) return stream.getTracks().forEach((t) => t.stop());
  for (const track of video.srcObject?.getTracks?.() || []) track.stop();
  video.srcObject = stream;
  await video.play();
  const began = performance.now();
  while (s && !video.videoWidth) {
    if (performance.now() - began > 5000) throw new Error('The camera did not start. Close this and try again.');
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!s) return;
  s.faster.hidden = !(LAB || stream.getVideoTracks()[0]?.getCapabilities?.().frameRate?.max >= 50);
  fit();
}
// Whether new pictures are really arriving: a phone's camera is prone to freezing after a while.
function alive(video, wait = 800) {
  const track = video.srcObject?.getVideoTracks?.()[0];
  if (!track || track.readyState !== 'live' || track.muted || video.paused) return Promise.resolve(false);
  return new Promise((done) => {
    const before = video.currentTime;
    const timer = setTimeout(() => done(video.currentTime !== before), wait);
    video.requestVideoFrameCallback?.(() => (clearTimeout(timer), done(true)));
  });
}
// The picture whole, as large as it goes, with the marks exactly over it.
function fit() {
  if (!s?.video.videoWidth && !s?.shape) return;
  const [vw, vh] = s.shape || [s.video.videoWidth, s.video.videoHeight];
  const k = Math.min(s.view.clientWidth / vw, s.view.clientHeight / vh);
  for (const el of [s.video, s.marks]) {
    el.style.width = `${vw * k}px`;
    el.style.height = `${vh * k}px`;
  }
}

// A scan cannot outlive the page being left: the lights blink with nobody watching.
document.addEventListener('visibilitychange', () => {
  if (LAB || !s) return;
  if (document.hidden && s.phase === 'walk') {
    s.left = true;
    s.abort.abort();
  } else if (!document.hidden && s.phase === 'ask' && !REPLAY) alive(s.video).then((ok) => ok || !s || startCamera().catch(trouble));
});

// ---- what is found, over the picture ----

// The marks differ in shape as well as colour, to be told apart at arm's length: a solid green spot
// is done, a bold amber ring is recognised but wants another angle, a faint ring is not recognised
// yet. One not placed yet is marked where it should be: a blue ring (dashed if it is round the
// back), or a blue arrow at the picture's edge.
function mark(points) {
  const c = s.marks;
  const dpr = Math.min(2.5, devicePixelRatio || 1);
  const w = c.clientWidth;
  const hh = c.clientHeight;
  if (c.width !== Math.round(w * dpr)) c.width = w * dpr;
  if (c.height !== Math.round(hh * dpr)) c.height = hh * dpr;
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hh);
  const many = points.length > 600; // (so many would run together)
  for (const p of points) {
    const [x, y] = [p.x * w, p.y * hh];
    g.beginPath();
    if (p.state === 'missing') {
      g.strokeStyle = g.fillStyle = 'rgba(90,170,255,.95)';
      if (p.off !== undefined) {
        const [a, b] = [Math.cos(p.off), Math.sin(p.off)];
        g.moveTo(x + 11 * a, y + 11 * b);
        g.lineTo(x - 7 * a - 8 * b, y - 7 * b + 8 * a);
        g.lineTo(x - 7 * a + 8 * b, y - 7 * b - 8 * a);
        g.fill();
      } else {
        g.lineWidth = 2;
        g.setLineDash(p.far ? [5, 5] : []);
        g.arc(x, y, Math.min(40, Math.max(10, p.r * w)), 0, 7);
        g.stroke();
        g.setLineDash([]);
      }
    } else if (p.state === 'done') {
      g.arc(x, y, many ? 1.6 : 5, 0, 7);
      g.fillStyle = 'rgba(70,235,110,.95)';
      g.fill();
    } else {
      g.arc(x, y, many ? 1.2 : p.state === 'more' ? 8 : 3, 0, 7);
      g.lineWidth = many ? 1 : p.state === 'more' ? 3 : 1.5;
      g.strokeStyle = p.state === 'more' ? 'rgba(255,170,60,.95)' : 'rgba(255,255,255,.45)';
      g.stroke();
    }
  }
}

// ---- the walk ----

// The one thing to do next.
function hintFor(now, count) {
  const left = count - now.placed;
  const them = left === 1 ? 'it' : 'them';
  if (now.placed === count) return 'All of them. Tap Finish.';
  if (now.still) return now.placed ? 'Take a step or two to the side, keeping the tree in the picture.' : 'Good. Now a step or two to the side, keeping the tree in the picture.';
  if (now.marks) {
    return now.quiet > 12 ? 'Good enough to finish: the rest are guessed from their neighbours on the wire.'
      : `Blue rings show where the rest should be, dashed if round the back. Go after ${them}, or finish.`;
  }
  if (now.placed < 3) return 'Keep the whole tree in the picture, and start walking.';
  if (now.quiet > 8) return `Keep walking. ${now.onTree ? 'What still blinks blue is to come.' : 'The far side is to come.'}`;
  return 'Good. Keep walking, slowly, the same way round.';
}

async function run(motion) {
  const me = s;
  me.phase = 'walk';
  me.left = false;
  me.abort = new AbortController();
  me.steps.hidden = me.faster.hidden = true;
  me.hint.hidden = me.track.hidden = false;
  me.hint.textContent = 'Getting ready…';
  me.title.textContent = 'Starting';
  me.go.hidden = true;
  me.stop.textContent = 'Stop';
  const count = link.now?.count || link.layout.n;
  let finish;
  const until = new Promise((done) => (finish = done));
  const awake = await navigator.wakeLock?.request('screen').catch(() => null);
  const shown = { hint: '', since: 0 };
  try {
    const replay = REPLAY ? await get(`/api/recording/${REPLAY}.json`) : null;
    if (replay) {
      replay.speed = Number(asked.get('speed')) || 4;
      me.shape = replay.picture;
      fit();
    } else if (!LAB && !(await alive(me.video))) await startCamera();
    simCamera()?.only?.(true);
    const lab = LAB && !REPLAY ? { turning: () => simCamera().turning(), focal: simCamera().focal() } : null;
    const quick = !REPLAY && me.quick.checked && (LAB || me.video.srcObject?.getVideoTracks()[0]?.getCapabilities?.().frameRate?.max >= 50);
    if (lab) simCamera().walk(true);
    const made = await newScan({
      video: me.video, count: replay?.count || count, sendFrame: replay ? async () => {} : (rgb) => link.show(rgb), signal: me.abort.signal, motion, replay, lab, quick, until,
      onStatus(text) {
        if (!text.startsWith('Working out')) return;
        me.phase = 'sums';
        me.title.textContent = 'Working it out';
        me.hint.textContent = 'You can put the phone down, but keep this page open.';
        me.go.hidden = me.stop.hidden = true;
        me.marks.style.opacity = me.video.style.opacity = 0.35;
      },
      onProgress(now) {
        if (s !== me || me.phase !== 'walk') return;
        me.title.textContent = `${now.placed} of ${count}`;
        me.gauge.style.width = `${(now.placed / count) * 100}%`;
        // (A hint stays long enough to be read.)
        const hint = hintFor(now, count);
        if (hint !== shown.hint && performance.now() - shown.since > 2200) {
          me.hint.textContent = shown.hint = hint;
          shown.since = performance.now();
        }
        const enough = now.placed > count * 0.6 || (now.still && now.read > count * 0.4 && now.seconds > 25);
        if (me.go.hidden && enough) {
          me.go.hidden = false;
          me.go.onclick = () => finish();
        }
        me.go.textContent = 'Finish';
        me.go.classList.toggle('solid', now.placed === count || now.quiet > 12 || now.placed > count * 0.95);
        mark(now.points);
      },
    });
    await done(me, made, replay);
  } catch (err) {
    if (s === me) {
      me.phase = 'over';
      me.title.textContent = me.left ? 'The scan stopped' : 'That did not work';
      me.hint.textContent = me.left ? 'The phone went to sleep, or the page was left. Nothing is lost: start it again.' : plainly(err);
      me.track.hidden = true;
      me.stop.hidden = me.go.hidden = false;
      me.stop.textContent = 'Close';
      me.go.textContent = 'Start again';
      me.go.onclick = () => (close(), openScan());
      mark([]);
    }
    link.do('carry-on', {}, { quiet: true }).catch(() => {});
  } finally {
    scanMark.clear();
    simCamera()?.only?.(false);
    simCamera()?.walk?.(false);
    awake?.release().catch(() => {});
  }
}

// ---- the tree appears ----

async function done(me, made, replay) {
  scanMark.stage('saving the map');
  const maps = await get('/api/maps');
  const number = 1 + Math.max(0, ...maps.map((m) => Number(/^Scan (\d+)$/.exec(m.name)?.[1]) || 0));
  const flat = !!made.solved.flat;
  const res = await fetch('/api/views', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: `Scan ${number}`, count: made.count, aspect: made.aspect, points: made.points, solved: made.solved }) });
  const id = res.ok ? (await res.json()).id : null;
  if (!id) throw new Error(`${made.seen} of ${plural(made.count, 'light')} were found, but the scan could not be saved. Is there room on the disk?`);
  // A scan from one spot is no map in depth: it does not take the place of one that is.
  const inUse = maps.find((m) => m.inUse);
  const beside = flat && inUse && !inUse.flat;
  if (!beside) await link.do('scan-use', { id });
  scanMark.clear();
  me.phase = 'over';
  for (const track of me.video.srcObject?.getTracks?.() || []) track.stop();
  me.video.hidden = me.marks.hidden = me.track.hidden = true;
  me.result.hidden = false;

  const rest = made.count - made.seen;
  me.title.textContent = rest === 0 ? `All ${made.count} found` : `${made.seen} of ${made.count} found`;
  me.hint.textContent = beside ? 'The phone stayed in one place, which does not tell how far off each light is. This scan is kept, and the lights still go by the better one you had. For depth, take a few steps to the side next time.'
    : flat ? 'Seen from one place, so the lights are laid out flat. For depth, scan again and walk a few steps to the side.'
      : rest ? `The other ${rest === 1 ? 'one is' : `${rest} are`} set between ${rest === 1 ? 'its' : 'their'} neighbours on the wire. On the tree: green was found, red was not.` : 'Every pattern now fits your tree, light for light.';
  // The outcome, on the tree and on the screen, for a few seconds; then the lights play again.
  const outcome = new Uint8Array(made.count * 3);
  made.solved.sure.forEach((ok, i) => (outcome[i * 3 + (ok ? 1 : 0)] = ok ? 110 : 190));
  if (!replay) await link.show(outcome).catch(() => {});
  if (!replay) made.later?.(); // (what the phone saw goes to the server now that the map is safe)
  let live = false;
  const model = modelOf({ n: made.count, pos: Float32Array.from(made.solved.points.flatMap((p) => p || [0, 0, 0])), ok: made.solved.points.map((p) => (p ? 1 : 0)) }, 1700);
  const carryOn = async () => {
    if (live) return;
    live = true;
    if (link.now?.look) await link.do('carry-on', {}, { quiet: true }).catch(() => {});
    else if (link.home?.favourites[0]) await play(link.home.favourites[0]);
  };
  setTimeout(carryOn, 6000);
  const began = performance.now();
  const spin = (t) => {
    if (s !== me) return carryOn();
    const up = Math.min(1, (t - began) / 1400);
    draw(me.result, model, live && link.frame?.length === outcome.length ? link.frame : outcome.map((v) => v * up), { yaw: still.matches ? 0.3 : 0.3 + (1 - up) * 1.4 + (t - began) / 9000, gain: live ? 1 / Math.max(0.05, link.now.brightness) ** 0.62 : 1.3 });
    requestAnimationFrame(spin);
  };
  requestAnimationFrame(spin);
  me.go.hidden = me.stop.hidden = false;
  me.stop.textContent = 'Done';
  me.stop.onclick = () => (carryOn(), close());
  if (flat) me.go.hidden = true;
  else {
    me.go.textContent = 'Turn it to face you';
    me.go.onclick = async () => {
      close();
      await carryOn();
      openStand();
    };
  }
  me.go.classList.add('solid');
}

// ---- a scan that was cut short by the page being closed ----

const cut = REPLAY ? null : scanMark.read();
if (cut) {
  toast(/^(walking|working out the map)$/.test(cut.stage) ? 'The last scan was cut short when the page closed, and nothing came of it.' : 'The page closed as the last scan was being saved. Look under Lights for whether it is there.', null, null, 12);
  fetch(`/api/recording/${Date.now()}.json`, { method: 'POST', body: JSON.stringify({ kind: 'new scan cut short', ...cut, found: Date.now(), agent: navigator.userAgent }) }).catch(() => {});
}
if (REPLAY) addEventListener('load', () => setTimeout(openScan, 1500));
