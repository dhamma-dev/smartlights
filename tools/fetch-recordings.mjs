// Brings the scan recordings a server holds over to this computer, and then removes them from the
// server so they do not pile up there. Every new scan leaves one: what the phone saw (the dots in
// each picture, the motion readings, when each step of the pattern was sent), for looking into a
// scan that went badly, or going through it again with ?replay= on the page. (Older ones may have
// a film with them.)
//
//   node tools/fetch-recordings.mjs <server> [folder] [--keep]
//
//   <server>  where the lights' server is, e.g. http://192.168.1.123:7080
//   [folder]  where to put them; phonescans/web if left out (kept out of git)
//   --keep    leave them on the server as well
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const keep = args.includes('--keep');
const [server, folder = 'phonescans/web'] = args.filter((a) => !a.startsWith('--'));
if (!server) {
  console.error('usage: node tools/fetch-recordings.mjs <server> [folder] [--keep]');
  process.exit(1);
}
const base = server.replace(/\/+$/, '');
const list = await (await fetch(`${base}/api/recordings`)).json();
if (!list.length) {
  console.log('The server holds no recordings.');
  process.exit(0);
}
fs.mkdirSync(folder, { recursive: true });
for (const { name, bytes } of list) {
  if (!/^\d+\.(mp4|webm|json)$/.test(name)) continue; // only the names the server itself makes
  const file = path.join(folder, name);
  const res = await fetch(`${base}/api/recording/${name}`);
  if (!res.ok) {
    console.log(`${name}: could not be fetched (${res.status}); left on the server.`);
    continue;
  }
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length !== bytes) {
    console.log(`${name}: came through as ${body.length} bytes of ${bytes}; left on the server.`);
    continue;
  }
  fs.writeFileSync(file, body);
  const when = new Date(Number(name.split('.')[0])).toLocaleString();
  if (!keep) await fetch(`${base}/api/recording/${name}`, { method: 'DELETE' });
  console.log(`${file}  ${(bytes / 1e6).toFixed(1)} MB  made ${when}${keep ? '' : '  (removed from the server)'}`);
}
