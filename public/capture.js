// Capturing the room for a 3D picture of it (a "Gaussian splat"), using the lights as the guide.
//
// A splat is built from many photographs whose camera positions are known. Working those
// positions out is normally the slow and fragile part. Here the lights are already mapped in 3D,
// so each photograph that shows a fair number of them says where the camera was at once
// (track.js). The result is a folder of photographs with their positions, in the same 3D frame
// as the map of the lights, so the lights can later be placed exactly inside the splat.
//
// How a capture goes:
// 1. Hold still for a moment: the lights blink their codes, which says which light is which and
//    so where the camera is to begin with.
// 2. The lights go steady. Walk slowly around; the camera is followed picture by picture, and a
//    photograph is kept whenever it is sharp and from somewhere new.
// 3. If the camera loses the lights for a while, step 1 is done again by itself.
//
// capture({ video, count, space, sendFrame, save, onStatus, onProgress, signal, until, truth, report })
//   space: the 3D map { points, sure, focal }   save(name, body): keeps a file of the capture
//   until: a promise that resolves when the user is done   truth(): in the lab, the real camera
// -> { photos }

import { codedPass, sleep, median } from './coded.js';
import { dotReach } from './scan.js';
import { createTracker, poseTable } from './track.js';

const STEADY = [255, 150, 60]; // the lights' colour while photographs are taken: a warm white…
const LEVEL = 0.4; // …at this share of full brightness, so their cores do not wash out too far
const SHARP = 5; // a photograph is kept only if the picture slid less than this since the last one (pixels of 640)
const APART = 0.12; // …and the camera is at least this far from every kept one (share of its distance to the lights)…
const TURNED = 10; // …or looking at least this many degrees another way
const LOST = 1500; // ms without the lights before they are asked to blink again
const MOST = 400; // photographs

// The camera, at full size for the photographs and small for finding the lights, both taken
// from the same instant.
function makeCamera(video, W = 640) {
  const H = Math.round((W * video.videoHeight) / video.videoWidth);
  const full = document.createElement('canvas');
  full.width = video.videoWidth;
  full.height = video.videoHeight;
  const fctx = full.getContext('2d');
  const small = document.createElement('canvas');
  small.width = W;
  small.height = H;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  let photos = false; // the full-size copy is only made while photographs are being taken
  const frame = () =>
    new Promise((resolve) => {
      let done = false;
      const take = (t) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (photos) fctx.drawImage(video, 0, 0);
        ctx.drawImage(video, 0, 0, W, H);
        resolve({ t, px: ctx.getImageData(0, 0, W, H).data });
      };
      const timer = setTimeout(() => take(performance.now()), 250);
      video.requestVideoFrameCallback?.((now, meta) => {
        const shown = meta?.presentationTime;
        take(Math.abs(shown - performance.now()) < 500 ? shown : performance.now());
      });
    });
  const photo = () => new Promise((done) => full.toBlob(done, 'image/jpeg', 0.92));
  return { W, H, frame, photo, size: [full.width, full.height], photos: (on) => (photos = on) };
}

// Average of the square of side 2r+1 around each pixel, in place.
function soften(v, tmp, W, H, r) {
  for (let y = 0; y < H; y++) {
    let sum = 0;
    const row = y * W;
    for (let x = -r; x < W; x++) {
      if (x + r < W) sum += v[row + x + r];
      if (x - r - 1 >= 0) sum -= v[row + x - r - 1];
      if (x >= 0) tmp[row + x] = sum / (Math.min(W - 1, x + r) - Math.max(0, x - r) + 1);
    }
  }
  for (let x = 0; x < W; x++) {
    let sum = 0;
    for (let y = -r; y < H; y++) {
      if (y + r < H) sum += tmp[(y + r) * W + x];
      if (y - r - 1 >= 0) sum -= tmp[(y - r - 1) * W + x];
      if (y >= 0) v[y * W + x] = sum / (Math.min(H - 1, y + r) - Math.max(0, y - r) + 1);
    }
  }
}

// Small bright spots of any colour: [{ x, y }]. Plenty of these are not lights (lamps, shiny
// things); the tracker only takes the ones that are where a light should be.
let work = null;
export function findSpots(px, W, H, reach = 2) {
  const n = W * H;
  if (work?.n !== n) work = { n, glow: new Float32Array(n), around: new Float32Array(n), tmp: new Float32Array(n) };
  const { glow, around, tmp } = work;
  for (let i = 0, j = 0; i < n; i++, j += 4) glow[i] = around[i] = Math.max(px[j], px[j + 1], px[j + 2]);
  soften(glow, tmp, W, H, 1);
  soften(around, tmp, W, H, reach * 6);
  const spots = [];
  const e = reach + 1;
  for (let y = e; y < H - e; y++) {
    for (let x = e; x < W - e; x++) {
      const p = y * W + x;
      const v = glow[p];
      if (v < 40 || v - around[p] < 25) continue;
      let peak = true;
      for (let dy = -e; dy <= e && peak; dy++) {
        for (let dx = -e; dx <= e; dx++) {
          const q = p + dy * W + dx;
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
      spots.push({ x: x + sx / sum + 0.5, y: y + sy / sum + 0.5, weight: v - around[p] });
    }
  }
  if (spots.length > 1500) spots.sort((a, b) => b.weight - a.weight).splice(1500);
  return spots;
}

export async function capture({ video, count, space, sendFrame, save, onStatus, onProgress, signal, until, truth = null, report = {} }) {
  const cam = makeCamera(video);
  const { W, H } = cam;
  const tracker = createTracker({ points: space.points, sure: space.sure, focal: space.focal, W, H });
  Object.assign(report, { capture: true, video: cam.size, count, located: space.located, focal: space.focal, blinks: 0, lost: 0, errors: [], starts: [], tracked: 0, missed: 0, thin: 0, misses: [] });
  const enough = (space.located || 0) * 0.15;
  const check = () => {
    if (signal?.aborted) throw new Error('Capture cancelled');
  };
  let finished = false;
  until?.then(() => (finished = true));

  const steady = new Uint8Array(count * 3);
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) steady[i * 3 + k] = Math.round(STEADY[k] * LEVEL);
  const everyone = Array.from({ length: count }, (_, i) => i);

  // Which light is which, from their blink codes; so, where the camera is.
  async function findCamera() {
    cam.photos(false);
    onStatus('Hold still for a moment: finding where the camera is.');
    report.blinks++;
    let named = null;
    try {
      named = await codedPass({ cam, count, lit: everyone, sendFrame, check, onStep: () => {}, report: {} });
    } catch (err) {
      check();
    }
    await sendFrame(steady);
    await sleep(250);
    cam.photos(true);
    if (!named) return report.starts.push('no codes read'), false;
    const pixels = new Map([...named].map(([i, p]) => [i, { x: p.x * W, y: p.y * H }]));
    const now = await cam.frame();
    const ok = !!tracker.start(pixels, findSpots(now.px, W, H, Math.min(4, dotReach(now.px, W, H))));
    report.starts.push(`${named.size} read, ${tracker.why()}`);
    return ok;
  }

  const kept = []; // { centre, forward, table, truth }
  const sending = []; // photographs on their way to the server
  let failed = null;
  const isNew = (centre, forward) => {
    const far = Math.hypot(...centre) * APART;
    for (const k of kept) {
      const turned = (Math.acos(Math.min(1, forward[0] * k.forward[0] + forward[1] * k.forward[1] + forward[2] * k.forward[2])) * 180) / Math.PI;
      if (Math.hypot(centre[0] - k.centre[0], centre[1] - k.centre[1], centre[2] - k.centre[2]) < far && turned < TURNED) return false;
    }
    return true;
  };

  let located = await findCamera();
  let reach = 2;
  let lostSince = 0;
  let pictures = 0;
  let tries = 0;
  while (!finished && kept.length < MOST) {
    check();
    if (failed) throw failed;
    if (!located) {
      if (++tries > 4 && !kept.length) throw new Error('Could not tell where the camera is. Point it at the lights from about where they were scanned, and try again.');
      onStatus('Point the camera at the lights.');
      await sleep(1200);
      located = await findCamera();
      lostSince = 0;
      continue;
    }
    const f = await cam.frame();
    if (pictures++ % 60 === 0) reach = Math.min(4, dotReach(f.px, W, H));
    const got = tracker.frame(findSpots(f.px, W, H, reach));
    if (!got) {
      report.missed++;
      if (report.misses.length < 12 && report.missed % 10 === 1) report.misses.push(tracker.why());
      lostSince ||= f.t;
      if (f.t - lostSince > LOST) {
        report.lost++;
        located = false;
      }
      continue;
    }
    lostSince = 0;
    report.tracked++;
    const table = poseTable(got.cam);
    const centre = [table[0][3], table[1][3], table[2][3]];
    const forward = [-table[0][2], -table[1][2], -table[2][2]];
    // A camera placed from a few lights bunched together can be well out while seeming to fit:
    // a photograph is kept only when a fair number are in view and they are spread across it.
    const xs = got.matched.map((m) => m.x);
    const ys = got.matched.map((m) => m.y);
    const spread = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / Math.max(W, H);
    const plenty = got.matched.length >= Math.max(15, Math.min(40, enough)) && spread > 0.2;
    if (!plenty) report.thin++;
    const fresh = plenty && got.moved < SHARP && got.error < 3 && isNew(centre, forward);
    if (fresh) {
      const name = `${String(kept.length + 1).padStart(4, '0')}.jpg`;
      kept.push({ name, centre, forward, table, truth: truth?.() });
      report.errors.push(+got.error.toFixed(2));
      const blob = cam.photo();
      const last = sending[sending.length - 1];
      sending.push((async () => {
        await last;
        await save(name, await blob);
      })().catch((err) => (failed = err)));
    }
    onProgress({
      photos: kept.length,
      fresh,
      points: got.matched.map((m) => ({ x: m.x / W, y: m.y / H, state: 'done' })),
    });
    onStatus(`${kept.length} photographs kept. Walk slowly round, keeping some of the lights in view; go high and low, near and far. Press Finish when you have been all the way round.`);
  }
  cam.photos(false);
  if (kept.length < 3) throw new Error('Too few photographs were taken to be of use.');
  onStatus('Saving the photographs…');
  await Promise.all(sending);
  if (failed) throw failed;

  // The photographs' positions, in the layout that splat and NeRF trainers read (nerfstudio's).
  const [w, h] = cam.size;
  const fl = space.focal * Math.max(w, h);
  await save('transforms.json', JSON.stringify({
    camera_model: 'OPENCV', fl_x: fl, fl_y: fl, cx: w / 2, cy: h / 2, w, h, k1: 0, k2: 0, p1: 0, p2: 0,
    frames: kept.map((k) => ({ file_path: `images/${k.name}`, transform_matrix: k.table, ...(k.truth ? { truth: k.truth } : {}) })),
  }, null, 1));
  // And where each light is, in the same frame, for putting the lights into the finished splat.
  await save('lights.json', JSON.stringify({ count, points: space.points, sure: space.sure }));
  report.photos = kept.length;
  report.fit = median(report.errors);
  delete report.errors;
  return { photos: kept.length };
}
