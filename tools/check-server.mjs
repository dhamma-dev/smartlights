// Checks the server (server.js, store.js, player.js): that nothing is lost, that the lights come
// back as they were, and that phones and web pages cannot upset them. It runs copies of the server
// with folders and ports of their own, and a stand-in for the lights' controller that notes every
// frame it is sent. Nothing real is touched.
//
//   node tools/check-server.mjs

import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPlayer } from '../player.js';
import { PRESETS } from '../public/fx-morph.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const N = 100;
let bad = 0;
const check = (ok, what) => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'BAD '} ${what}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(25)) if (await test()) return true;
  return false;
};
const freePort = () => new Promise((done) => {
  const s = net.createServer().listen(0, () => {
    const { port } = s.address();
    s.close(() => done(port));
  });
});
const b64 = (a) => Buffer.from(a.buffer ?? a).toString('base64');

// A stand-in for the controller: answers on its web port, and keeps the frames it is sent.
async function controller() {
  const web = http.createServer((req, res) => res.end(JSON.stringify({ hw: { led: { ins: [{ start: 0, len: N }] } } }))).listen(0);
  const udp = dgram.createSocket('udp4');
  const frames = [];
  udp.on('message', (m) => frames.push(m.subarray(10)));
  await new Promise((done) => udp.bind(0, '127.0.0.1', done));
  await until(() => web.listening);
  return { frames, env: { WLED: '127.0.0.1', WLED_PORT: udp.address().port, WLED_HTTP_PORT: web.address().port }, close: () => (web.close(), udp.close()) };
}

const servers = [];
async function server({ data = fs.mkdtempSync(path.join(os.tmpdir(), 'check-server-')), env = {} } = {}) {
  const [port, tls] = [await freePort(), await freePort()];
  const base = `http://localhost:${port}`;
  const s = { data, base, port, log: '', code: undefined, env };
  s.start = async () => {
    s.code = undefined;
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(WLED|LEDS|STRINGS|CAL_FILE|PLAY_FILE|KEEP_|CERT_)/.test(k)));
    s.child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...clean, DATA_DIR: data, PORT: port, TLS_PORT: tls, ...env } });
    for (const out of [s.child.stdout, s.child.stderr]) out.on('data', (d) => (s.log += d));
    s.child.on('exit', (code, signal) => (s.code = code ?? signal));
    if (!(await until(() => fetch(`${base}/api/config`).then(() => true, () => s.code !== undefined), 15000)) || s.code !== undefined) throw new Error(`the server did not start:\n${s.log}`);
  };
  s.stop = async (signal = 'SIGTERM') => {
    s.child.kill(signal);
    await until(() => s.code !== undefined);
  };
  s.get = async (url) => (await fetch(base + url)).json().catch(() => ({}));
  s.send = async (url, body, headers = {}, method = 'POST') => {
    const res = await fetch(base + url, { method, headers, body: body instanceof Uint8Array || typeof body === 'string' || body === undefined ? body : JSON.stringify(body) });
    return { status: res.status, said: await res.json().catch(() => null) };
  };
  // What the lights show now.
  s.frame = async () => {
    const stop = new AbortController();
    const reader = (await fetch(`${base}/api/events`, { signal: stop.signal })).body.getReader();
    let text = '';
    let m;
    while (!(m = /event: frame\ndata: "([^"]*)"/.exec(text))) text += Buffer.from((await reader.read()).value).toString();
    stop.abort();
    return Buffer.from(m[1], 'base64');
  };
  servers.push(s);
  await s.start();
  return s;
}

const pos = Float32Array.from({ length: N * 3 }, (_, i) => Math.sin(i * 1.3));
const lights = { pos: b64(pos), ok: b64(new Uint8Array(N).fill(1)), strings: [N], flat: false, sure: null };
const preset = (name) => PRESETS.find((p) => p.name === name);
const play = (effect, more = {}, settings = {}) => ({
  key: 'one:a', effect, settings: { palette: 'own', speed: 1, size: 1, ...settings }, brightness: 1,
  lightsKey: 'l', glyphsKey: 'g', glyphs: {}, lights, now: Date.now(), ...more,
});
const quarters = () => play('morph', {}, { genes: Array.from(preset('Quarters').genes), mix: preset('Quarters').mix });
const who = (name, more = {}) => ({ 'X-Client': name, 'X-Key': `${name}:a`, 'X-Take': '1', ...more });
// A picture (a drawing, or black for "Off") as the phone sends it.
let sent = 0;
const picture = (name, level = 1) => who(name, { 'X-T': String(1000 + ++sent * 40), 'X-N': String(1e6 + sent), 'X-Brightness': String(level) });
const black = () => new Uint8Array(N * 3);
const scan = (i, count = N) => ({ id: `s${i}`, name: `Scan ${i}`, count, aspect: 1, points: Array.from({ length: count }, () => ({ x: 0.5, y: 0.5, seen: true })) });
const most = (buf) => Math.max(...buf);

// ---- scans are not lost ----
async function scans() {
  const s = await server();
  for (let i = 1; i <= 5; i++) await s.send('/api/views', scan(i));
  const file = path.join(s.data, 'calibration.json');
  const whole = fs.readFileSync(file, 'utf8');
  const cut = whole.slice(0, whole.length - 40);
  fs.writeFileSync(file, cut);
  check((await s.get('/api/views')).length === 5, 'the scans file is cut short: all five scans are still there');
  await s.send('/api/views', scan(6));
  check((await s.get('/api/views')).map((v) => v.id).join() === 's1,s2,s3,s4,s5,s6', '...and still there after another is saved');
  const copies = path.join(s.data, 'scan-copies');
  const kept = fs.existsSync(copies) ? fs.readdirSync(copies) : [];
  check(kept.some((n) => n.startsWith('unreadable-') && fs.readFileSync(path.join(copies, n), 'utf8') === cut), '...the unreadable file is kept, not written over');
  check(/could not be read/.test((await s.get('/api/health')).notice || ''), '...and the server says that it happened');

  await s.send('/api/views/delete', { id: 's2' });
  const before = path.join(copies, 'before-last-change.json');
  check(fs.existsSync(before) && JSON.parse(fs.readFileSync(before, 'utf8')).views.length === 6, 'a deleted scan is still in the copy from before the last change');

  // Copies from many days: the newest seven stay.
  if (fs.existsSync(copies)) for (let d = 1; d <= 9; d++) fs.writeFileSync(path.join(copies, `day-2026-01-0${d}.json`), whole);
  for (const n of kept.filter((k) => k.startsWith('day-'))) fs.rmSync(path.join(copies, n));
  await s.send('/api/views', scan(7));
  const days = fs.existsSync(copies) ? fs.readdirSync(copies).filter((n) => n.startsWith('day-')).sort() : [];
  check(days.length === 7 && days[0] === 'day-2026-01-04.json', 'one copy a day, of the last seven days with changes');

  // Everything unreadable: say so, start with none, and still keep what was there.
  for (const n of fs.existsSync(copies) ? fs.readdirSync(copies) : []) if (!n.startsWith('unreadable-')) fs.writeFileSync(path.join(copies, n), '{"views":[');
  fs.writeFileSync(file, '');
  check((await s.get('/api/views')).length === 0 && s.code === undefined && (await s.get('/api/health')).notice, 'with every copy unreadable too, the server carries on and says so');

  // A folder that cannot be written to: the phone is told, and what is there stays as it is.
  fs.writeFileSync(file, whole);
  if (process.getuid?.() !== 0) {
    fs.chmodSync(s.data, 0o500);
    fs.chmodSync(copies, 0o500);
    const { status } = await s.send('/api/views', scan(8));
    fs.chmodSync(s.data, 0o700);
    fs.chmodSync(copies, 0o700);
    check(status >= 400 && fs.readFileSync(file, 'utf8') === whole, 'a scan that cannot be saved is reported, and the file is left alone');
  }
  // Broken while the server was away (a power cut): put right as it starts, before a phone asks.
  await s.stop();
  for (const n of fs.readdirSync(copies)) fs.rmSync(path.join(copies, n));
  fs.writeFileSync(path.join(copies, 'latest.json'), whole);
  fs.writeFileSync(file, cut);
  await s.start();
  check(/last good copy/.test((await s.get('/api/health')).notice || ''), 'a file broken while the server was away is put right as it starts');
  // A file from the very first version: one calibration on its own.
  fs.writeFileSync(file, JSON.stringify({ count: N, aspect: 1, points: [{ x: 0.1, y: 0.1 }] }));
  check((await s.get('/api/views'))[0]?.name === 'Viewpoint 1', 'a file from the first version still opens');
}

// ---- the lights come back as they were ----
async function restarts() {
  const c = await controller();
  const s = await server({ env: c.env });
  const again = async (signal) => {
    await wait(signal === 'SIGKILL' ? 1300 : 100); // (cut off without warning, it can only know what was so a second ago)
    await s.stop(signal);
    c.frames.length = 0;
    await s.start();
    await until(() => c.frames.length > 0, 3000);
    await wait(150);
  };

  await s.send('/api/frame', black(), picture('one'));
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    await again(signal);
    check(c.frames.length > 0 && c.frames.every((f) => most(f) === 0), `off, then restarted (${signal}): not one frame with light in it reaches the lights`);
  }

  const drawn = black();
  drawn.set([200, 100, 0], 30);
  await s.send('/api/frame', drawn, picture('one', 0.5));
  await again('SIGKILL');
  const f = c.frames.at(-1);
  check(f && f[30] === 100 && f[31] === 50 && most(f.subarray(0, 30)) === 0, 'a drawing at half brightness is back after a restart, at half brightness');

  await s.send('/api/play', { ...quarters(), brightness: 0.2 }, who('one'));
  await again('SIGKILL');
  check((await s.get('/api/state')).effect === 'morph' && c.frames.every((g) => most(g) > 0 && most(g) <= 52), 'a pattern dimmed to a fifth carries on after a restart, never brighter');
  check((await s.get('/api/state')).brightness === 0.2, '...and the server still knows the brightness');

  // With the controller off as the server starts, how many lights there are cannot be asked.
  await s.send('/api/frame', black(), picture('one'));
  await wait(1300);
  await s.stop();
  c.close();
  const kept = JSON.parse(fs.readFileSync(path.join(s.data, fs.readdirSync(s.data).find((n) => n.startsWith('.last-play'))), 'utf8'));
  check(kept.count === N, 'the number of lights is written down with it');
}

// The file an earlier version of the server wrote.
async function older() {
  const s = await server();
  await s.stop();
  fs.writeFileSync(path.join(s.data, `.last-play-${s.port}.json`), JSON.stringify({ body: { ...quarters(), brightness: 0.4 }, driver: 'one', at: Date.now() }));
  await s.start();
  const now = await s.get('/api/state');
  check(now.effect === 'morph' && now.brightness === 0.4 && now.by === 'one', 'what an earlier version was playing is carried on with');
}

// ---- several phones ----
async function phones() {
  const s = await server();
  check((await s.get('/api/state')).fresh === true, 'a new server says that nothing has been asked of it yet');
  await s.send('/api/play', quarters(), who('one'));
  const now = await s.get('/api/state');
  check(now.effect === 'morph' && now.by === 'one' && now.key === 'one:a' && now.settings.genes.length === preset('Quarters').genes.length && now.fresh === false, 'a second phone can see what is playing, and who chose it');

  const { status } = await s.send('/api/adjust', { brightness: 0.25 }, { 'X-Client': 'two' });
  await wait(100);
  const dim = await s.get('/api/state');
  check(status === 200 && dim.brightness === 0.25 && dim.effect === 'morph' && dim.by === 'one' && dim.rev > now.rev && most(await s.frame()) <= 64, 'it can dim the lights, and the pattern stays the first phone\'s');
  await s.send('/api/adjust', { palette: 'holly', speed: 2, size: 0.5, brightness: 'x', genes: [1], effect: 'fire' }, { 'X-Client': 'two' });
  const set = await s.get('/api/state');
  check(set.settings.palette === 'holly' && set.settings.speed === 2 && set.settings.size === 0.5 && set.brightness === 0.25 && set.effect === 'morph', 'and change colours, speed and size; nonsense is passed over');

  check((await s.send('/api/frame', black(), { ...picture('two'), 'X-Take': '' })).status === 423, 'a phone nobody has touched cannot blank the lights');
  await s.send('/api/play', { ...play('rainbow'), key: 'two:a' }, who('two'));
  const swapped = await s.get('/api/state');
  check(swapped.effect === 'rainbow' && swapped.by === 'two', 'a phone whose user picks a pattern has it');

  // Each page numbers what it sends, so that a frame overtaken by a pattern can be told. One page's
  // numbers say nothing about another's.
  await s.send('/api/play', { ...play('rainbow'), key: 'two:a' }, who('two', { 'X-N': '50' }));
  await s.send('/api/frame', black(), { ...picture('two'), 'X-N': '49' });
  const late = (await s.get('/api/state')).effect;
  await s.send('/api/frame', black(), { ...picture('one'), 'X-N': '3' });
  const off = await s.get('/api/state');
  check(late === 'rainbow' && off.effect === null && off.by === 'one', '"off" from another phone is heeded, however little it has sent; a frame overtaken by a pattern is not');

  // A drift: told apart by its number, so the phone that began it knows it again.
  const from = { x: 0.5, y: 0.5, genes: Array.from(preset('Quarters').genes), mix: preset('Quarters').mix };
  const points = ['Quarters', 'Fire', 'Vortex'].map((n, i) => ({ at: [0.3 * i, 0.4], genes: Array.from(preset(n).genes), mix: preset(n).mix }));
  await s.send('/api/play', play('morph', { pointsKey: 'p', points }, { drift: { seed: 5, t0: Date.now(), from, tweak: {} } }), who('one'));
  await s.send('/api/adjust', { brightness: 0.5 }, { 'X-Client': 'two' });
  const drifting = await s.get('/api/state');
  check(drifting.drift === 5 && drifting.brightness === 0.5, 'dimming a drifting pattern leaves it drifting');

  // A picture, dimmed from another phone.
  const drawn = black().fill(200);
  await s.send('/api/frame', drawn, picture('one'));
  await wait(300);
  await s.send('/api/adjust', { brightness: 0.5 }, { 'X-Client': 'two' });
  const pic = await s.get('/api/state');
  check(pic.effect === null && Buffer.from(pic.picture, 'base64')[0] === 200 && (await s.frame())[0] === 100, 'a drawing can be dimmed from another phone, and is kept at full strength');

  // A scan is not to be broken into, not even by a tap.
  const blink = () => s.send('/api/frame', drawn, who('one'));
  await blink();
  const busy = await s.get('/api/state');
  const pushed = await s.send('/api/play', { ...play('rainbow'), key: 'two:a' }, who('two'));
  const dimmed = await s.send('/api/adjust', { brightness: 1 }, { 'X-Client': 'two' });
  check(busy.busy === 'scan' && pushed.status === 423 && pushed.said.busy === 'scan' && dimmed.status === 423, 'another phone cannot break into a scan');
  check((await blink()).status === 204, '...which goes on');
  await wait(3200);
  const after = await s.get('/api/state');
  check(after.busy === null && after.fresh === false && after.by === 'one', '...after it, no other phone steps in unasked');
  await wait(700);
  await s.stop('SIGKILL');
  await s.start();
  const back = await s.get('/api/state');
  check(back.picture && back.brightness === 0.5, '...and a restart brings back what was showing before it');
  check((await s.send('/api/play', { ...play('rainbow'), key: 'two:a' }, who('two'))).status === 200, '...and once it has gone quiet the lights can be used again');
}

// ---- other web sites ----
async function strangers() {
  const s = await server();
  await s.send('/api/views', scan(1));
  const foreign = { Origin: 'https://elsewhere.example', 'Content-Type': 'text/plain' };
  const tries = [
    await s.send('/api/views/delete', { id: 's1' }, foreign),
    await s.send('/api/frame', black(), { ...foreign, 'X-Take': '1' }),
    await s.send('/api/views/delete', { id: 's1' }, { Origin: 'null' }),
    await s.send('/api/views/delete', { id: 's1' }, { Origin: `http://localhost:${s.port + 1}` }),
    await s.send('/api/recording/1.json', undefined, foreign, 'DELETE'),
  ];
  check(tries.every((t) => t.status === 403) && (await s.get('/api/views')).length === 1, `a page from another site is refused (${tries.map((t) => t.status).join(', ')})`);
  check((await s.send('/api/views/rename', { id: 's1', name: 'Mine' }, { Origin: s.base })).status === 200, 'the app\'s own page is not');
  check((await s.send('/api/views/rename', { id: 's1', name: 'Mine' }, { Origin: 'https://lights.home', 'X-Forwarded-Host': 'lights.home' })).status === 200, 'nor is it behind a proxy, which says what address it was asked for');
  check((await s.send('/api/views/rename', { id: 's1', name: 'Mine' })).status === 200, 'nor are the tools, which are no page');
}

// ---- the https certificate ----
async function certificates() {
  const made = (dir, days) => {
    fs.mkdirSync(path.join(dir, '.cert'), { recursive: true });
    const [key, cert] = ['key.pem', 'cert.pem'].map((n) => path.join(dir, '.cert', n));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', String(days), '-keyout', key, '-out', cert, '-subj', '/CN=smartlights'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(dir, '.cert', 'names.txt'), '');
    return fs.readFileSync(cert, 'utf8');
  };
  for (const [days, renewed] of [[10, true], [200, false]]) {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'check-server-'));
    const was = made(data, days);
    const s = await server({ data });
    await until(async () => (await s.get('/api/health')).https);
    const is = fs.readFileSync(path.join(data, '.cert', 'cert.pem'), 'utf8');
    const left = (new crypto.X509Certificate(is).validToDate - Date.now()) / 864e5;
    check((is !== was) === renewed && left > 100, `a certificate with ${days} days left is ${renewed ? 'renewed' : 'left alone, so phones need not accept a new one'}`);
  }
}

// ---- nonsense, and patterns that fail ----
async function nonsense() {
  const s = await server();
  const odd = {
    'no dials': play('morph'), 'dials that are not numbers': play('morph', {}, { genes: ['a', null, {}], mix: [['rainbow', 1]] }),
    'unknown colours': play('rainbow', {}, { palette: 'nope' }), 'a mix of unknown colours': play('morph', {}, { genes: [], mix: [['nope', 1], null] }),
    'no strings': play('chase', { lightsKey: 'b', lights: { ...lights, strings: undefined } }), 'strings that do not add up': play('chase', { lightsKey: 'c', lights: { ...lights, strings: [400] } }),
    'places cut short': play('rainbow', { lightsKey: 'd', lights: { ...lights, pos: lights.pos.slice(0, 100) } }), 'letters of the wrong kind': play('marquee', { glyphsKey: 'z', glyphs: 5 }, { text: 'HI' }),
    'letters missing': play('spell', { glyphsKey: 'y', glyphs: {} }, { text: 'HI' }), 'an unknown pattern': play('nope'), 'nothing at all': {}, 'not even an object': '7', 'broken text': '{"effect":',
  };
  const fell = [];
  for (const [what, body] of Object.entries(odd)) {
    await s.send('/api/play', body, who('one')).catch(() => {});
    await wait(120);
    if (s.code !== undefined) {
      fell.push(what);
      await s.start();
    }
  }
  check(!fell.length, `${Object.keys(odd).length} nonsense requests: the server stays up${fell.length ? ` (it stopped at: ${fell.join(', ')})` : ''}`);

  // A pattern that fails now and then is passed over; one that fails every time is given up.
  const silent = { log: console.log };
  let calls = 0;
  let trouble = null;
  let fails = (n) => n % 3 === 0;
  let escaped = null;
  const caught = (err) => (escaped = err);
  process.on('uncaughtException', caught);
  const player = createPlayer(() => {
    if (fails(++calls)) throw new Error('made to fail');
  }, { trouble: (err) => (trouble = err) });
  console.log = () => {};
  player.set(play('rainbow'), N);
  await wait(600);
  const onward = player.playing && !trouble && calls > 8;
  fails = () => true;
  await until(() => trouble || escaped, 4000);
  console.log = silent.log;
  process.off('uncaughtException', caught);
  check(!escaped && onward, 'a pattern that fails now and then plays on');
  check(!escaped && !!trouble && !player.playing, 'a pattern that fails every time is stopped, and the server is told');
  player.stop();
}

// ---- recordings ----
async function recordings() {
  const s = await server();
  for (let i = 1; i <= 13; i++) await s.send(`/api/recording/${1700000000000 + i}.json`, '{}');
  await s.send('/api/recording/1700000000013.mp4', new Uint8Array(10));
  const names = (await s.get('/api/recordings')).map((r) => r.name);
  check(names.length === 11 && names[0] === '1700000000004.json', 'the last ten scans\' recordings are kept');
  const all = await server({ env: { KEEP_RECORDINGS: '0' } });
  for (let i = 1; i <= 13; i++) await all.send(`/api/recording/${1700000000000 + i}.json`, '{}');
  check((await all.get('/api/recordings')).length === 13, 'or all of them, when asked');
}

const parts = { scans, restarts, older, phones, strangers, certificates, nonsense, recordings };
const only = process.argv.slice(2);
for (const result of await Promise.allSettled(Object.entries(parts).filter(([name]) => !only.length || only.includes(name)).map(([, run]) => run()))) {
  if (result.status === 'rejected') check(false, result.reason.stack);
}
for (const s of servers) {
  if (s.code === undefined) await s.stop('SIGKILL');
  fs.rmSync(s.data, { recursive: true, force: true });
}
console.log(bad ? `${bad} BAD` : 'all ok');
process.exit(bad ? 1 : 0);
