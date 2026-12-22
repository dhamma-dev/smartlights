// Works out a map in 3D from a scan of the old kind (one that kept what the camera saw, and not where
// the lights are), on a thread of its own, since it can take a while and the lights must not wait.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { reconstruct } from './public/space.js';

export const workOut = (spots, strings) => new Promise((done) => {
  const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { spots, strings } });
  worker.once('message', (space) => done(space));
  worker.once('error', () => done(null));
  worker.once('exit', () => done(null));
});

if (!isMainThread && workerData?.spots) {
  let space = null;
  try {
    const made = reconstruct(workerData.spots, workerData.strings);
    space = made?.located ? { points: made.points, sure: made.sure, flat: !!made.flat, located: made.located } : null;
  } catch {}
  parentPort.postMessage(space);
}
