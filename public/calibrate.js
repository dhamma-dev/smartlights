// Calibration: find where every light sits in the camera image.
//
// 1. A fast coded pass over all the lights (coded.js).
// 2. A second coded pass with only the lights the first one missed, so their found neighbours are
//    dark and cannot drown them out.
// 2b. If some are still missing, two more passes with every other missing light, so that bulbs
//    squished together in the picture blink apart. Whatever is still missing is treated as hidden.
// (A pass in which the camera could not keep up is done again, with longer steps.)
// 3. If the coded passes found hardly anything, the slow one-at-a-time method (sequential.js).
//
// `report` is filled in as the run goes, so the caller has the numbers even if the run fails.

import { makeCamera, codedPass } from './coded.js';
import { oneAtATime, estimateHidden } from './sequential.js';

export async function calibrate(options) {
  const { video, count, strings, sendFrame, onStatus, onProgress, signal, report = {} } = options;
  const cam = options.cam || makeCamera(video); // (cam: a made-up camera, for tools/check-still.mjs)
  Object.assign(report, { video: [cam.W, cam.H], count, passes: [] });

  const check = () => {
    if (signal?.aborted) throw new Error('Calibration cancelled');
  };
  let points = Array.from({ length: count }, () => ({ x: 0, y: 0, seen: false }));
  const seen = () => points.filter((p) => p.seen).length;

  let anchor = null; // the first pass's picture, which later passes are lined up to
  let pace = 0; // how long a step must be shown for the camera to keep up, once it has been seen not to
  const pass = async (lit, from, to) => {
    const numbers = {};
    report.passes.push(numbers);
    const found = await codedPass({
      cam, count, lit, sendFrame, check, anchor, pace,
      report: numbers,
      onStep: (fraction) => onProgress(from + (to - from) * fraction, points),
    });
    // The pattern went by faster than the camera could follow, and little was read: the same again,
    // slower. (`marks`: not even its opening was seen.)
    const lost = numbers.missedSteps || numbers.marks || found.size < lit.length / 2;
    if (lost && numbers.pace > numbers.hold * 1.15 && pace < numbers.pace) {
      pace = numbers.pace;
      return pass(lit, from, to);
    }
    if (found.size) anchor ||= found.anchor;
    for (const [i, p] of found) points[i] = { x: p.x, y: p.y, seen: true };
    onProgress(to, points);
  };

  const everyone = points.map((_, i) => i);
  onStatus('Reading the blink codes');
  await pass(everyone, 0, 0.5);

  const missing = everyone.filter((i) => !points[i].seen);
  if (missing.length && missing.length <= count * 0.8) {
    onStatus(`Looking again for ${missing.length} lights`);
    try {
      await pass(missing, 0.5, 1);
    } catch (err) {
      // If none of the missing lights can be seen at all, they are simply hidden.
      check();
    }
  }

  // Bulbs squished together in the picture drown each other out even when they are the only ones
  // lit. So whatever is still missing is split in two, every other one along the string, and each
  // half is shown alone: neighbours then never blink at the same time. Only done when the second
  // pass showed that missing lights can be found (lights that are simply hidden stay hidden).
  const left = everyone.filter((i) => !points[i].seen);
  const gained = missing.length - left.length;
  if ((globalThis.TUNE?.SPLIT ?? true) && left.length >= 2 && left.length <= count * 0.5 && gained > 0) {
    onStatus(`Looking closer for ${left.length} lights`);
    for (const half of [0, 1]) {
      const some = left.filter((_, k) => k % 2 === half);
      const before = seen();
      try {
        await pass(some, 0, 1);
      } catch (err) {
        check();
      }
      if (seen() === before) break; // nothing in the first half: the rest are hidden, not squished
    }
  }

  if (seen() < count * 0.2) {
    onStatus('The fast method found too few lights. Trying one at a time.');
    report.slow = {};
    const slow = await oneAtATime({
      ...options,
      report: report.slow,
      onProgress: (done, found) => onProgress(done / count, found),
    });
    points = slow.points;
  }

  report.seen = seen();
  if (!report.seen) throw new Error('No lights were found. Is the camera pointed at them?');
  estimateHidden(points, strings);
  return { count, aspect: cam.W / cam.H, points, seen: report.seen };
}
