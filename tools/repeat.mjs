// The repeat test: two scans of the same lights, left untouched in between, should give the
// same 3D map. Lines the two maps up and says how far apart each light ended up.
//   node tools/repeat.mjs <id> <id>
import { replay, viewsOf } from './film.mjs';
import { reconstruct } from '../public/space.js';

import { compare } from '../public/compare.js';
export { compare };

import { fileURLToPath } from 'node:url';
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const maps = [];
  const more = process.env.MORE === undefined ? undefined : Number(process.env.MORE);
  for (const id of process.argv.slice(2, 4)) {
    const result = await replay(id, more === undefined ? {} : { more });
    const t0 = performance.now();
    const space = reconstruct(viewsOf(result), [result.count]);
    console.log(`${id}: identified ${result.found}, placed ${space.located} from ${space.views} of ${viewsOf(result).length} pictures, typical miss ${(space.typical * 640).toFixed(2)} px, dropped ${space.dropped}, ${Math.round(performance.now() - t0)} ms`);
    maps.push(space);
  }
  const c = compare(maps[0], maps[1]);
  const pc = (v) => (v * 100).toFixed(1) + '%';
  console.log(c.median === undefined ? c : `lights placed in both: ${c.both}; apart, as a share of the lights' width: median ${pc(c.median)}, 90th ${pc(c.ninety)}, worst ${pc(c.worst)}; within 2%: ${c.within2}, within 5%: ${c.within5}`);
}
