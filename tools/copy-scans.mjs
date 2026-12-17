// Copy every saved scan from one smart-lights server to another, over the network:
//
//   node tools/copy-scans.mjs http://192.168.1.80:8080 http://192.168.1.20:8080
//
// or from a server's scans file, if that server is not running:
//
//   node tools/copy-scans.mjs calibration.json http://192.168.1.20:8080
//
// For moving to another machine (a NAS, say) without reaching into its files. Scans already on
// the second server are kept; one with the same id is replaced.

import fs from 'node:fs';

const [from, to] = process.argv.slice(2).map((address) => address.replace(/\/+$/, ''));
if (!from || !to) {
  console.error('Usage: node tools/copy-scans.mjs <from> <to>     each like http://192.168.1.20:8080; <from> may be a calibration.json');
  process.exit(1);
}

let views;
if (/^https?:/.test(from)) views = await (await fetch(`${from}/api/views`)).json();
else {
  const saved = JSON.parse(fs.readFileSync(from, 'utf8'));
  // (A file from before there were several viewpoints holds just one scan.)
  views = Array.isArray(saved.views) ? saved.views : saved.points ? [{ id: 'first', name: 'Viewpoint 1', ...saved }] : [];
}
for (const view of views) {
  const res = await fetch(`${to}/api/views`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(view),
  });
  if (!res.ok) throw new Error(`${to} would not take "${view.name}": ${res.status}`);
  console.log(`Copied "${view.name}" (${view.count} lights)`);
}
console.log(`${views.length} scans copied to ${to}`);
