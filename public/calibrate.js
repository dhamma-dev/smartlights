// Calibration: find where every light sits in the camera image.
//
// 1. A fast coded pass over all the lights (coded.js).
// 2. A second coded pass with only the lights the first one missed, so their found neighbours are
//    dark and cannot drown them out. Whatever is still missing is treated as hidden from the camera.
// 3. If the coded passes found hardly anything, the slow one-at-a-time method (sequential.js).
//
// `report` is filled in as the run goes, so the caller has the numbers even if the run fails.

import { makeCamera, codedPass } from './coded.js';
import { oneAtATime, estimateHidden } from './sequential.js';

export async function calibrate(options) {
  const { video, count, strings, sendFrame, onStatus, onProgress, signal, report = {} } = options;
  const cam = makeCamera(video);
  Object.assign(report, { video: [video.videoWidth, video.videoHeight], count, passes: [] });

  const check = () => {
    if (signal?.aborted) throw new Error('Calibration cancelled');
  };
  let points = Array.from({ length: count }, () => ({ x: 0, y: 0, seen: false }));
  const seen = () => points.filter((p) => p.seen).length;

  let anchor = null; // the first pass's picture, which later passes are lined up to
  const pass = async (lit, from, to) => {
    const numbers = {};
    report.passes.push(numbers);
    const found = await codedPass({
      cam, count, lit, sendFrame, check, anchor,
      report: numbers,
      onStep: (fraction) => onProgress(from + (to - from) * fraction, points),
    });
    anchor ||= found.anchor;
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
