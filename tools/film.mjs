// Replays a filmed scan (recordings/<id>.mp4 and .json, saved by the phone) through the scan
// code, on this computer.   node tools/film.mjs <id>
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createFinder, createScanner } from '../public/scan.js';
import { reconstruct } from '../public/space.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'recordings');

// The dots in every picture of the film. Slow (the film is decoded and searched), so kept
// beside the film for next time.
async function dotsOf(id, W, H) {
  const cache = path.join(DIR, `${id}.dots.json`);
  if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache));
  const find = createFinder(W, H);
  const size = W * H * 4;
  const all = [];
  const ff = spawn('ffmpeg', ['-v', 'error', '-i', path.join(DIR, `${id}.mp4`), '-vf', `scale=${W}:${H}`, '-r', '30', '-pix_fmt', 'rgba', '-f', 'rawvideo', '-']);
  let held = Buffer.alloc(0);
  for await (const chunk of ff.stdout) {
    held = held.length ? Buffer.concat([held, chunk]) : chunk;
    while (held.length >= size) {
      const px = new Uint8ClampedArray(held.buffer, held.byteOffset, size).slice();
      held = held.subarray(size);
      all.push(find(px).map((b) => [Math.round(b.x * 100) / 100, Math.round(b.y * 100) / 100, b.red ? 1 : 0, Math.round(b.tint), Math.round(b.weight), b.green ? 1 : 0]));
    }
  }
  fs.writeFileSync(cache, JSON.stringify(all));
  return all;
}

// The scan's result for a film: { count, aspect, points, frames, more, found }.
export async function replay(id, options = {}) {
  const notes = JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`)));
  const [W, H] = notes.picture;
  const dots = await dotsOf(id, W, H);
  const { onScanner, ...rest } = options;
  const scanner = createScanner({ count: notes.count, W, H, hold: notes.hold, ...rest });
  // Older films hold only the number of steps in every round; newer ones list the rounds.
  const listed = notes.rounds || Array.from({ length: Math.floor(notes.sent.length / notes.steps) }, (_, k) => ({ at: k * notes.steps, steps: notes.steps }));
  const rounds = [];
  for (const r of listed) {
    if (r.at + r.steps > notes.sent.length) break;
    const sent = notes.sent.slice(r.at, r.at + r.steps);
    rounds.push({ sent, end: notes.sent[r.at + r.steps] ?? sent.at(-1) + notes.hold, plan: r.mop ? { mop: r.mop, anchors: r.anchors } : undefined, map: r.map });
  }
  onScanner?.(scanner, rounds);
  let next = 0;
  dots.forEach((list, k) => {
    const t = notes.began + (k * 1000) / 30;
    // The first map of an anchor scan was made just before this round was sent.
    for (const r of rounds) if (r.map && !r.mapSet && t >= r.sent[0]) scanner.setMap(r.map), (r.mapSet = true);
    scanner.frame(t, list.map(([x, y, red, tint, weight, green]) => ({ x, y, red: !!red, tint, weight, green: !!green })));
    while (next < rounds.length && t > rounds[next].end + 100) {
      const r = rounds[next++];
      scanner.cycle(r.sent, r.end, r.plan);
    }
  });
  return scanner.finish();
}

// Every picture a scan kept, as viewpoints for reconstruct().
export const viewsOf = (result) => [
  result,
  ...result.frames.map((points) => ({ aspect: result.aspect, points })),
  ...(result.more || []).map((points) => ({ aspect: result.aspect, points, extra: true })),
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await replay(process.argv[2]);
  const t0 = performance.now();
  const space = reconstruct(viewsOf(result), [result.count]);
  console.log(`identified ${result.found} of ${result.count}; pictures kept ${viewsOf(result).length};`,
    `placed in 3D ${space.located} from ${space.views} pictures in ${Math.round(performance.now() - t0)} ms`);
}
