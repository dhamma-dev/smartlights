// Runs the lights from this computer, for taking them somewhere the usual server is not.
//
//   node tools/away.mjs pack http://<the usual server>:8080    at home, before leaving
//   node tools/away.mjs                                        there, with the lights plugged in
//
// Packing brings a copy of everything (scans, favourites, colours, drawings, timers) into the
// folder `away`, and notes the controller's name. Nothing is changed on the usual server. Packing
// again brings a fresh copy, and puts the one before it aside.
//
// There, the controller is looked for by that name on the network this computer is on, and at the
// address it has on the network it makes itself (WLED makes one when it cannot find its usual
// Wi-Fi: join it with this computer and the phone). No internet is needed.
//
//   node tools/away.mjs --wled 192.168.0.20    if it is somewhere else

import { execFile, spawn } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FOLDER = process.env.AWAY_DIR || path.join(ROOT, 'away');
const NOTE = path.join(FOLDER, 'away.json');
const ITS_OWN = '4.3.2.1'; // where a WLED controller is on the network it makes itself
const WEB = Number(process.env.WLED_HTTP_PORT) || 80; // the controller's own web page
const PORT = Number(process.env.PORT) || 8080;
const TLS_PORT = Number(process.env.TLS_PORT) || 8443;
const args = process.argv.slice(2);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const get = async (url, ms = 4000) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
};
const note = () => {
  try {
    return JSON.parse(fs.readFileSync(NOTE, 'utf8'));
  } catch {
    return null;
  }
};
// The names of the WLED controllers on this network, as they announce themselves (on a Mac).
const announced = () => new Promise((done) => {
  if (process.platform !== 'darwin') return done([]);
  const child = execFile('dns-sd', ['-B', '_wled._tcp', 'local.'], () => {});
  let said = '';
  child.stdout.on('data', (d) => (said += d));
  child.on('error', () => done([]));
  setTimeout(() => {
    child.kill();
    done([...new Set([...said.matchAll(/ Add .*_wled\._tcp\.\s+(\S+)/g)].map((m) => `${m[1]}.local`))]);
  }, 2500);
});
// The Wi-Fi networks in reach that a WLED controller makes itself, by name (on a Mac). It makes one
// only while it is on no other, so seeing it says the lights have power and have not joined the house's.
const itsOwnInReach = () => new Promise((done) => {
  if (process.platform !== 'darwin') return done([]);
  execFile('system_profiler', ['SPAirPortDataType'], { timeout: 15000, maxBuffer: 1e7 }, (err, out) => done([...new Set([...String(out || '').matchAll(/^\s+(WLED\S*):$/gm)].map((m) => m[1]))]));
});
// The controller, if it answers at any of these: { host, name, lights }.
async function controllerAt(places) {
  const tried = await Promise.all([...new Set(places.filter(Boolean))].map(async (place) => {
    try {
      const host = (await dns.lookup(place, { family: 4 })).address;
      const info = await get(`http://${host}:${WEB}/json/info`, 2500);
      return info?.leds?.count ? { host, place, lights: info.leds.count } : null;
    } catch {
      return null;
    }
  }));
  return tried.find(Boolean) || null;
}

// Whether the controller is slow to answer, or does not always. One that has just gone from its own
// network to the house's can be left with a radio that keeps leaving the channel: half of what it is
// sent is then lost, the lights stutter, and no scan can work. Starting it again cures it.
async function sluggish(host) {
  let bad = 0;
  for (let k = 0; k < 10; k++) {
    const began = Date.now();
    await get(`http://${host}:${WEB}/json/info`, 1000).catch(() => (bad += 1));
    if (Date.now() - began > 350 && Date.now() - began < 1000) bad++;
    await wait(100);
  }
  return bad >= 3;
}

async function pack(from) {
  const base = String(from || note()?.home || '').replace(/\/+$/, '');
  if (!base) throw new Error('Say where the usual server is: node tools/away.mjs pack http://192.168.1.20:8080');
  const copy = await get(`${base}/api/copy`, 60000);
  if (copy?.what !== 'smart-lights copy') throw new Error(`${base} did not hand over a copy.`);
  const names = await announced();
  const found = await controllerAt(names);
  fs.mkdirSync(FOLDER, { recursive: true });
  const put = (name, what) => {
    const file = path.join(FOLDER, name);
    if (fs.existsSync(file)) fs.renameSync(file, `${file}.packed-before`);
    fs.writeFileSync(file, JSON.stringify(what));
  };
  const { key, ...home } = copy.home; // (its simple addresses are the usual server's own)
  put('calibration.json', copy.scans);
  put('home.json', home);
  if (copy.letters) put('letters.json', copy.letters);
  fs.writeFileSync(NOTE, JSON.stringify({ home: base, controller: found?.place ?? note()?.controller ?? null, packed: Date.now() }, null, 2));
  console.log(`Packed ${copy.scans.views.length} scans and viewpoints, ${home.favourites.length} favourites and ${home.drawings?.length || 0} drawings.`);
  console.log(found ? `The controller goes by the name ${found.place}, and has ${found.lights} lights.` : 'The controller was not found on this network just now. It will be looked for again when you are there.');
}

async function go() {
  const packed = note();
  if (!packed) throw new Error('Nothing is packed yet. At home: node tools/away.mjs pack http://<the usual server>:8080');
  // Two servers sending to the same lights would fight over them.
  const home = await get(`${packed.home}/api/health`, 1500).catch(() => null);
  if (home?.lights === 'on') throw new Error(`The usual server (${packed.home}) is here and is playing these lights already. Use that one.`);
  const at = args.indexOf('--wled');
  let found = null;
  let told = false;
  for (let tries = 0; !found; tries++) {
    found = await controllerAt(at >= 0 ? [args[at + 1]] : [packed.controller, ITS_OWN, ...(tries % 3 ? [] : await announced())]);
    if (found) break;
    if (!tries) {
      console.log('Looking for the lights. Plug them in, and either\n'
        + '  - join this computer and the phone to the Wi-Fi network the controller makes ("WLED-…", a minute after it is plugged in), or\n'
        + '  - once on that network, open http://4.3.2.1 and give it the Wi-Fi of the house; then join that with all three.\n'
        + 'Still looking (Ctrl-C to stop)…');
    }
    // (While anything is joined to its own network, WLED looks for the house's only every five minutes.)
    const own = told || tries % 5 !== 1 ? [] : await itsOwnInReach();
    if (own.length) {
      told = true;
      console.log(`\nThe lights have power, but they have not joined the Wi-Fi of the house: they are making their own network, ${own.join(', ')}.\n`
        + '  1. Take the phone and this computer off that network: while anything is on it, the lights hardly look for the house\'s.\n'
        + '  2. Unplug the lights for ten seconds, plug them in again, and wait a minute.\n'
        + `  3. If ${own[0]} is still there after that, the name or the password they were given is not right: join it with the phone, open http://4.3.2.1, and set the Wi-Fi again.\n`
        + `Or do without the house's Wi-Fi: join this computer and the phone to ${own[0]}, and leave this running.\nStill looking (Ctrl-C to stop)…`);
    }
    await wait(3000);
  }
  console.log(`Found ${found.lights} lights at ${found.host}.`);
  if (await sluggish(found.host)) {
    console.log('\nThey are slow to answer, so they will stutter, and a scan will not work. Unplug them for ten seconds and plug them in again:\n'
      + 'this carries on by itself. If that does not help, bring them nearer the Wi-Fi, and close System Settings on this computer.\n');
  }
  const command = [process.execPath, path.join(ROOT, 'server.js')];
  if (process.platform === 'darwin') command.unshift('caffeinate', '-is'); // (so that this computer does not go to sleep on the lights)
  const child = spawn(command[0], command.slice(1), { cwd: ROOT, stdio: ['inherit', 'pipe', 'inherit'], env: { ...process.env, WLED: found.host, DATA_DIR: FOLDER, PORT, TLS_PORT } });
  child.stdout.on('data', (d) => process.stdout.write(d));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code) => process.exit(code ?? 0));
  await wait(2500);
  const here = Object.values(os.networkInterfaces()).flat().filter((a) => a?.family === 'IPv4' && !a.internal).map((a) => a.address);
  // (On the same network as the controller first: a computer can be on several.)
  const near = (ip) => (ip.split('.').slice(0, 3).join('.') === found.host.split('.').slice(0, 3).join('.') ? 0 : 1);
  console.log(`\nOn the phone, open  ${here.sort((a, b) => near(a) - near(b)).map((ip) => `https://${ip}:${TLS_PORT}/new`)[0] ?? `https://localhost:${TLS_PORT}/new`}\n(accept the certificate, once). Leave this window open while the lights are to play.\n`);
}

try {
  await (args[0] === 'pack' ? pack(args[1]) : go());
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
