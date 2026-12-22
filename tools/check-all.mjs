// Runs every check there is (tools/check-*.mjs), and says which passed: about a minute.
//
//   npm test
//
// What a check has to say is shown only if it fails. The same is run on GitHub before an image is
// published (.github/workflows/image.yml).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const names = fs.readdirSync(HERE).filter((name) => /^check-.*\.mjs$/.test(name) && name !== 'check-all.mjs');

const run = (name) => new Promise((done) => {
  const began = Date.now();
  const child = spawn(process.execPath, [path.join(HERE, name)], { cwd: path.join(HERE, '..') });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (d) => (said += d));
  child.on('close', (code) => {
    console.log(`${code === 0 ? 'ok  ' : 'BAD '} ${name} (${Math.round((Date.now() - began) / 1000)} s)`);
    if (code !== 0) console.log(said.replace(/^/gm, '     '));
    done(code === 0);
  });
});

// The checks of the server go by the clock, so they have the machine to themselves; the rest are only sums.
const FIRST = ['check-server.mjs', 'check-home.mjs'];
const passed = [...await Promise.all(FIRST.map(run)), ...await Promise.all(names.filter((name) => !FIRST.includes(name)).map(run))];
const bad = passed.filter((ok) => !ok).length;
console.log(bad ? `${bad} of ${passed.length} checks failed` : `all ${passed.length} checks passed`);
process.exit(bad ? 1 : 0);
