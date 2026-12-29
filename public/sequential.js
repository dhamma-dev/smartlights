// Slow but simple calibration, kept as the fallback: light one LED at a time, in blue, and find where it shows up in the camera image.
// Two things keep it from being fooled by a real camera:
// - It looks for a change in blueness, not brightness. Flicker and exposure changes on white or grey
//   things (text, screens, walls) change all colours together, so they cancel out.
// - Each picture is compared with the one taken just before it, so slow drift does not matter.
// The camera should still be propped up, not hand-held.

const W = 640; // working image width; positions are returned as 0..1 so this only sets precision

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

// `report` is filled in as the run goes, so the caller has the numbers even if the run fails.
export async function oneAtATime({ video, count, sendFrame, onStatus, onProgress, signal, report = {} }) {
  const H = Math.round((W * video.videoHeight) / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const diff = new Float32Array(W * H);
  const hist = new Uint32Array(256);
  Object.assign(report, { video: [video.videoWidth, video.videoHeight], count });

  const check = () => {
    if (signal?.aborted) throw new Error('Calibration cancelled');
  };

  const nextVideoFrame = () =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, 250);
      video.requestVideoFrameCallback?.(() => {
        clearTimeout(timer);
        resolve();
      });
    });

  // Blueness of every pixel in a fresh camera frame: blue minus the average of red and green.
  const grab = async () => {
    await nextVideoFrame();
    ctx.drawImage(video, 0, 0, W, H);
    const px = ctx.getImageData(0, 0, W, H).data;
    const lum = new Float32Array(W * H);
    for (let i = 0, j = 0; i < lum.length; i++, j += 4) lum[i] = px[j + 2] - (px[j] + px[j + 1]) / 2;
    return lum;
  };

  // Brightest spot that appeared in `lum` compared with `base`.
  // `need` is how strong a spot must be to count, set from how noisy this pair of pictures is.
  // (No more than a few times what two pictures of the dark differed by: where the lights glare, a
  // good part of the picture changes with them, and that is no noise.)
  let quiet = Infinity;
  const compare = (lum, base) => {
    hist.fill(0);
    for (let i = 0; i < diff.length; i++) {
      const d = Math.max(0, lum[i] - base[i]);
      diff[i] = d;
      if (i % 3 === 0) hist[Math.min(255, d | 0)]++;
    }
    let level = 0;
    for (let seen = 0; level < 255; level++) {
      seen += hist[level];
      if (seen >= (diff.length / 3) * 0.9) break;
    }
    const need = Math.max(12, Math.min(level, quiet * 2 + 4) * 4 + 6);
    last = level;

    let v = 0;
    let bx = -1;
    let by = -1;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        if (diff[i] < need / 2) continue;
        const mean =
          (diff[i - W - 1] + diff[i - W] + diff[i - W + 1] + diff[i - 1] + diff[i] + diff[i + 1] +
            diff[i + W - 1] + diff[i + W] + diff[i + W + 1]) / 9;
        if (mean > v) {
          v = mean;
          bx = x;
          by = y;
        }
      }
    }
    if (v < need) return { seen: false, v, need };

    let sum = 0;
    let sx = 0;
    let sy = 0;
    for (let y = Math.max(0, by - 7); y <= Math.min(H - 1, by + 7); y++) {
      for (let x = Math.max(0, bx - 7); x <= Math.min(W - 1, bx + 7); x++) {
        const w = diff[y * W + x];
        if (w < v * 0.3) continue;
        sum += w;
        sx += w * x;
        sy += w * y;
      }
    }
    return { seen: true, v, need, x: (sx / sum + 0.5) / W, y: (sy / sum + 0.5) / H };
  };

  let last = 0; // how much nine tenths of the picture had changed by at most, in the last comparison

  // A frame with the given lights blue and the rest off.
  const blue = (lit) => {
    const buf = new Uint8Array(count * 3);
    for (const i of lit) buf[i * 3 + 2] = 255;
    return buf;
  };
  const off = blue([]);

  // 1. Everything off, and give the camera time to adjust to the dark.
  onStatus('Lights off');
  await sendFrame(off);
  await sleep(1500);
  const dark = await grab();
  compare(await grab(), dark);
  quiet = last;
  check();

  // 2. Flash a few lights to measure the delay between sending a frame and the camera seeing it.
  onStatus('Measuring delay');
  const fifth = [];
  for (let i = 0; i < count; i += 5) fifth.push(i);
  let started = performance.now();
  await sendFrame(blue(fifth));
  let onDelay = 0;
  let previous = 0;
  let strongest = { v: 0, need: 0 };
  while (performance.now() - started < 3000) {
    const r = compare(await grab(), dark);
    if (r.v > strongest.v) strongest = r;
    if (r.seen && Math.abs(r.v - previous) < r.v * 0.1) {
      onDelay = performance.now() - started;
      break;
    }
    previous = r.v;
  }
  Object.assign(report, { probe: [Math.round(strongest.v), strongest.need], onDelay: Math.round(onDelay) });
  if (!onDelay) {
    await sendFrame(off);
    throw new Error(
      `The camera cannot see the lights change (strongest change ${Math.round(strongest.v)}, ` +
        `needs ${strongest.need}). Point it at the lights and prop it up so it stays still.`,
    );
  }

  started = performance.now();
  await sendFrame(off);
  let offDelay = 1000;
  while (performance.now() - started < 3000) {
    if (!compare(await grab(), dark).seen) {
      offDelay = performance.now() - started;
      break;
    }
  }
  const settle = clamp(Math.max(onDelay, offDelay) + 80, 150, 1000);
  Object.assign(report, { offDelay: Math.round(offDelay), settle: Math.round(settle) });
  await sleep(settle);
  let before = await grab();
  check();

  // 3. One light at a time, each compared with the picture before it.
  const points = [];
  const strengths = [];
  const needs = [];
  for (let i = 0; i < count; i++) {
    check();
    onStatus(`Finding light ${i + 1} of ${count}`);
    await sendFrame(blue([i]));
    await sleep(settle);
    let now = await grab();
    let r = compare(now, before);
    if (!r.seen) {
      // Nothing new yet: either the light is hidden or the camera frame was stale. Look once more.
      await sleep(settle);
      now = await grab();
      r = compare(now, before);
    }
    before = now;
    strengths.push(Math.round(r.v));
    needs.push(r.need);
    points.push(r.seen ? { x: r.x, y: r.y, seen: true } : { x: 0, y: 0, seen: false });
    onProgress(i + 1, points);
  }

  const seen = points.filter((p) => p.seen).length;
  Object.assign(report, {
    seen,
    strength: { median: median(strengths), max: Math.max(...strengths) },
    need: { median: median(needs), max: Math.max(...needs) },
  });
  if (!seen) {
    throw new Error(
      `No lights were found (strongest change ${report.strength.max}, needs about ${report.need.median}). ` +
        'Is the camera pointed at the lights and propped up so it stays still?',
    );
  }
  return { points, seen };
}

// Lights the camera could not see are placed between their nearest visible neighbours on the string.
export function estimateHidden(points, strings = [points.length]) {
  let start = 0;
  for (const size of strings) {
    const end = Math.min(points.length, start + size);
    const seen = [];
    for (let i = start; i < end; i++) if (points[i].seen) seen.push(i);
    for (let i = start; i < end; i++) {
      const p = points[i];
      if (p.seen) continue;
      const before = seen.filter((s) => s < i).pop();
      const after = seen.find((s) => s > i);
      if (before === undefined && after === undefined) {
        // Nothing on this string was seen, so there is nothing to guess from: park it out of the
        // picture, where it stays dark.
        p.x = p.y = -1;
      } else if (before === undefined) Object.assign(p, { x: points[after].x, y: points[after].y });
      else if (after === undefined) Object.assign(p, { x: points[before].x, y: points[before].y });
      else {
        const t = (i - before) / (after - before);
        p.x = points[before].x + (points[after].x - points[before].x) * t;
        p.y = points[before].y + (points[after].y - points[before].y) * t;
      }
    }
    start = end;
  }
}
