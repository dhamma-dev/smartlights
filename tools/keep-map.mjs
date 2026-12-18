// Keep a good map of the lights in a file, and put it back later:
//
//   node tools/keep-map.mjs keep http://192.168.1.20:8080 good-tree.json
//   node tools/keep-map.mjs back good-tree.json http://192.168.1.20:8080
//
// "keep" writes the server's scans for the number of lights it has now into the file (a number
// after the file name picks another count). It will not write over a file that is already there.
//
// "back" makes the server's scans for that many lights exactly the kept ones again: the kept ones
// are put back, and any others made since for the same number of lights are taken off the server,
// after first being saved in a file beside the kept one, so nothing is lost. Scans for other
// numbers of lights are left alone. Add "--dry" to see what it would do without doing it.
//
// For trying out new ways of scanning: scan, look, and go back to the map that was good.

import fs from 'node:fs';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const [what, a, b, c] = args.filter((x) => x !== '--dry');
const usage = () => {
  console.error('Usage: node tools/keep-map.mjs keep <server> <file> [lights]\n       node tools/keep-map.mjs back <file> <server> [--dry]\n       a server is like http://192.168.1.20:8080');
  process.exit(1);
};
if (!a || !b || !['keep', 'back'].includes(what)) usage();

const trim = (address) => address.replace(/\/+$/, '');
const getJSON = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
};
const post = async (url, body) => {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}: ${await res.text()}`);
};
// The same whatever order the fields come in.
const plain = (value) =>
  JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
const same = (x, y) => plain(x) === plain(y);
const named = (views) => views.map((v) => `"${v.name}"`).join(', ') || 'none';

if (what === 'keep') {
  const server = trim(a);
  const file = b;
  if (fs.existsSync(file)) {
    console.error(`${file} is already there. Choose another name, so a kept map is never written over by mistake.`);
    process.exit(1);
  }
  const count = c ? Number(c) : (await getJSON(`${server}/api/config`)).count;
  const views = (await getJSON(`${server}/api/views`)).filter((v) => v.count === count);
  if (!views.length) {
    console.error(`${server} has no scans for ${count} lights.`);
    process.exit(1);
  }
  fs.writeFileSync(file, JSON.stringify({ kept: new Date().toISOString(), from: server, count, views }));
  console.log(`Kept ${views.length} scan${views.length > 1 ? 's' : ''} for ${count} lights in ${file}: ${named(views)}`);
} else {
  const file = a;
  const server = trim(b);
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(kept.views) || !kept.views.length) {
    console.error(`${file} holds no scans.`);
    process.exit(1);
  }
  const count = kept.count ?? kept.views[0].count;
  const mine = kept.views.filter((v) => v.count === count);
  const there = (await getJSON(`${server}/api/views`)).filter((v) => v.count === count);
  const extra = there.filter((v) => !mine.some((k) => k.id === v.id)); // made since
  const changed = there.filter((v) => mine.some((k) => k.id === v.id && !same(k, v))); // a kept one, since altered
  const missing = mine.filter((k) => !there.some((v) => v.id === k.id));
  const toSend = mine.filter((k) => !there.some((v) => v.id === k.id && same(k, v)));
  if (!extra.length && !toSend.length) {
    console.log(`Nothing to do: ${server} already has exactly the kept map for ${count} lights (${named(mine)}).`);
    process.exit(0);
  }
  console.log(`For ${count} lights, ${server} has: ${named(there)}`);
  console.log(`  to put back: ${named(missing)}${changed.length ? `; to set right again: ${named(changed)}` : ''}`);
  console.log(`  to take off (saved first): ${named(extra)}`);
  if (dry) {
    console.log('Nothing was changed (--dry).');
    process.exit(0);
  }
  // Whatever is about to go, or be written over, is saved first.
  const going = [...extra, ...changed];
  if (going.length) {
    const aside = file.replace(/\.json$/, '') + `-set-aside-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    fs.writeFileSync(aside, JSON.stringify({ views: going }));
    console.log(`Saved ${going.length} scan${going.length > 1 ? 's' : ''} from the server in ${aside}`);
  }
  for (const view of toSend) await post(`${server}/api/views`, view);
  for (const view of extra) await post(`${server}/api/views/delete`, { id: view.id });
  // And check: the server must now hold exactly the kept ones.
  const now = (await getJSON(`${server}/api/views`)).filter((v) => v.count === count);
  const right = now.length === mine.length && mine.every((k) => now.some((v) => v.id === k.id && same(k, v)));
  if (!right) {
    console.error(`Something is not right: ${server} now has ${named(now)} for ${count} lights.`);
    process.exit(1);
  }
  console.log(`Back to the kept map: ${named(now)}. Reload the page on the phone.`);
}
