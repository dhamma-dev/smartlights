// Checks what the server does for the new app (public/new): playing by name, off and on with
// fades, going back, favourites, drawings, music, timers, rounds, the simple addresses, copies.
//
//   node tools/check-home.mjs [part ...]

import fs from 'node:fs';
import path from 'node:path';
import { moment, sunset } from '../sun.js';
import { PATTERNS, byId, lookOf } from '../public/new/catalogue.js';
import { LIGHTS as N, check, controller, finish, server, until, wait } from './server-stand.mjs';

const most = (buf) => Math.max(...buf);
const mean = (buf) => buf.reduce((a, b) => a + b, 0) / buf.length;
const phone = (name) => ({ 'X-Client': name, 'X-Key': `${name}:a` });
const look = (id, more) => lookOf(byId.get(id), more);

// A tree of N lights, as a scan made by the new scan keeps it.
const points = Array.from({ length: N }, (_, i) => {
  const h = i / (N - 1);
  const r = 0.5 * (1 - h) + 0.02;
  return [r * Math.cos(i * 0.6), h * 2 - 1, r * Math.sin(i * 0.6)];
});
const scan = (id, name, more = {}) => ({ id, name, count: N, aspect: 0.56, points: points.map((p) => ({ x: 0.5 + p[0] / 3, y: 0.5 - p[1] / 3, seen: true })), solved: { points, sure: points.map(() => true), pictures: 1000, seconds: 73 }, ...more });

async function withScan(env = {}) {
  const c = await controller();
  const s = await server({ env: { ...c.env, ...env } });
  await s.send('/api/views', scan('aaaaaa', 'Scan 1'));
  s.do = async (what, body = {}, who = 'one') => (await s.send(`/api/home/${what}`, body, phone(who))).said;
  s.lights = c.frames;
  s.last = () => c.frames[c.frames.length - 1];
  return s;
}

// ---- playing, and off and on ----
async function playing() {
  const s = await withScan();
  const l = await s.get('/api/layout');
  check(l.map?.name === 'Scan 1' && !l.flat && !l.guess && Buffer.from(l.pos, 'base64').length === N * 12, 'the lights are where the scan says');
  let now = (await s.do('play', { look: look('plain-one', { palette: '#0000ff' }) })).now;
  check(now.look.name === 'One colour' && now.on, 'a pattern is played by what it is');
  await until(() => s.last()?.[2] === 255 && s.last()[0] === 0);
  check(s.last()[2] === 255 && s.last()[0] === 0 && s.last().length === N * 3, 'in colours of one\'s own, on every light');

  const before = s.lights.length;
  now = (await s.do('power', { on: false })).now;
  check(!now.on && now.look.name === 'One colour', 'off keeps what was playing');
  await until(() => most(s.last()) === 0, 3000);
  const levels = s.lights.slice(before).map((f) => f[2]);
  check(most(s.last()) === 0 && new Set(levels).size > 8 && levels.every((v, i) => !i || v <= levels[i - 1]), `it fades out, evenly (${new Set(levels).size} steps)`);
  await wait(500); // (the last few steps of a fade are too dim to tell from black)
  const still = s.lights.length;
  await wait(1200);
  check(s.lights.length - still <= 2, `and then nothing more is worked out or sent (${s.lights.length - still})`);
  now = (await s.do('power', { on: true })).now;
  await until(() => s.last()[2] === 255, 3000);
  check(now.on && s.last()[2] === 255, 'on brings it back');

  // Brightness, and the older app seeing the same.
  await s.do('tweak', { brightness: 0.5 });
  await until(() => s.last()[2] === 127, 2000);
  check(s.last()[2] === 127 && (await s.get('/api/state')).brightness === 0.5, 'brightness is one number for every page');
  await s.do('power', { on: false });
  const old = await s.get('/api/state');
  check(old.effect === null && most(Buffer.from(old.picture, 'base64')) === 0, 'an older page sees "off" as its own Off');
  await s.do('power', { on: true });
  await s.send('/api/play', { key: 'one:a', effect: 'fire', settings: {}, brightness: 1, lightsKey: 'x', lights: { pos: l.pos, ok: l.ok, strings: [N], flat: false }, now: Date.now() }, { ...phone('two'), 'X-Take': '1' });
  now = await s.get('/api/now');
  check(now.look.name === 'Fire' && now.by === 'two', 'what an older page plays has its name here');
  await s.send('/api/frame', new Uint8Array(N * 3), { ...phone('two'), 'X-Take': '1', 'X-T': '5000', 'X-N': '9' });
  check(!(await s.get('/api/now')).on, 'and its Off is off');
  now = (await s.do('power', { on: true })).now;
  check(now.on && now.look.name === 'Fire', 'which On ends, with what was playing');

  // Back and forward.
  await s.do('play', { look: look('m-quarters') });
  await s.do('play', { look: look('m-slice') });
  now = (await s.do('back')).now;
  const one = now.look.name;
  now = (await s.do('back')).now;
  const two = now.look.name;
  now = (await s.do('next')).now;
  check(one === 'Quarters' && two === 'Fire' && now.look.name === 'Quarters', `back and forward again (${one}, ${two}, ${now.look.name})`);
  for (let i = 0; i < 30; i++) await s.do('play', { look: look(PATTERNS[i].id) });
  check((await s.get('/api/now')).back === 20, 'twenty are remembered');

  // A restart, playing and off.
  await s.do('play', { look: look('m-barber', { palette: '#ff0000-#ffffff', speed: 2 }) });
  await wait(800);
  await s.stop();
  await s.start();
  now = await s.get('/api/now');
  check(now.on && now.look.name === 'Barber pole' && now.look.speed === 2 && now.look.palette === '#ff0000-#ffffff' && now.back === 20, 'a restart changes nothing');
  await s.do('power', { on: false });
  await wait(800);
  await s.stop();
  await s.start();
  now = await s.get('/api/now');
  await wait(300);
  check(!now.on && now.look.name === 'Barber pole' && most(await s.frame()) === 0, 'off stays off through one');
  await s.do('power', { on: true });
  await until(() => most(s.last()) > 150, 3000);
  check(most(s.last()) > 150, 'and still comes back on');

  // One pattern turns into the next, and does not jump.
  await s.do('play', { look: look('plain-one', { palette: '#ff0000' }) });
  await until(() => s.last()[0] === 255 && s.last()[2] === 0, 5000);
  const from = s.lights.length;
  await s.do('play', { look: look('plain-one', { palette: '#0000ff' }) });
  await until(() => s.last()[2] === 255, 5000);
  const steps = new Set(s.lights.slice(from).map((f) => f[2])).size;
  check(steps > 15 && s.last()[0] === 0, `one pattern turns into the next (${steps} steps)`);

  const bad = await s.send('/api/home/play', { look: { effect: 'nonsense' } }, phone('one'));
  const odd = await s.send('/api/home/constructor', {}, phone('one'));
  const far = await s.send('/api/home/power', { on: false }, { ...phone('one'), Origin: 'https://example.com' });
  check(bad.status === 400 && odd.status === 404 && far.status === 403, 'nonsense, and other web sites, are refused');
}

// ---- what is kept ----
async function kept() {
  const s = await withScan();
  let home = await s.get('/api/home');
  check(home.favourites.length === 8, 'there are favourites to begin with');
  const { id } = await s.do('favourite', { look: { ...look('m-galaxy', { speed: 1.5 }), now: true }, name: 'Our galaxy' });
  await s.do('favourite', { id, name: 'Galaxy, slow' });
  home = await s.get('/api/home');
  check(home.favourites.at(-1).name === 'Galaxy, slow' && home.favourites.at(-1).speed === 1.5 && home.favourites.at(-1).genes.length > 70, 'a favourite holds all of it, and can be renamed');
  const { gone } = await s.do('favourite-remove', { id: home.favourites[2].id });
  await s.do('favourite', { look: gone, id: gone.id, place: gone.place, name: gone.name });
  check((await s.get('/api/home')).favourites.map((f) => f.id).join() === home.favourites.map((f) => f.id).join(), 'one that was removed goes back where it was');
  await s.do('favourite-order', { ids: [...home.favourites].reverse().map((f) => f.id) });
  check((await s.get('/api/home')).favourites[0].id === id, 'they can be put in another order');
  const c = await s.do('colours', { name: 'Ours', stops: ['#ff0000', '#00ff00', 'red'] });
  check((await s.get('/api/home')).colours[0].stops.join() === '#ff0000,#00ff00' && !!c.id, 'colours of one\'s own are kept');

  // A drawing: by itself, over a pattern, and alive.
  const ink = Buffer.alloc(N * 4);
  for (let i = 0; i < 50; i++) ink.set([0, 200, 0, 255], i * 4);
  const d = await s.do('drawing', { ink: ink.toString('base64'), name: 'Half green' });
  let now = (await s.do('play', { look: { effect: 'blank', name: 'Half green', drawing: d.id } })).now;
  await until(() => s.last()?.[1] === 200 && s.last()[80 * 3 + 1] === 0, 4000);
  check(now.look.drawn && s.last()[1] === 200 && s.last()[80 * 3 + 1] === 0, 'a drawing is shown, by itself');
  const seen = await s.get('/api/state');
  check(seen.effect === null && Buffer.from(seen.picture, 'base64')[1] === 200, 'an older page sees it as a picture');
  await s.do('tweak', { life: 'climb' });
  await until(() => s.last()[80 * 3 + 1] > 100, 9000);
  check(s.last()[80 * 3 + 1] > 100, 'it can climb the tree');
  const over = await s.do('play', { look: { ...look('plain-one', { palette: '#0000ff' }), drawing: d.id } });
  await until(() => s.last()[1] === 200 && s.last()[80 * 3 + 2] === 255, 5000);
  check(over.ok && s.last()[2] === 0 && s.last()[1] === 200 && s.last()[80 * 3 + 2] === 255, 'or lie over a pattern');
  // A touch.
  await s.do('play', { look: look('plain-one', { palette: '#000000' }) });
  await until(() => most(s.last()) === 0, 5000);
  await s.do('touch', { at: points[50], colour: [255, 255, 255] });
  const lit = await until(() => s.last()[150] > 150, 1000);
  await until(() => most(s.last()) === 0, 3000);
  check(lit && most(s.last()) === 0, 'a touch lights the place touched, and passes');

  // Words, whose letters a phone draws.
  const glyphs = Object.fromEntries([...'HIELO0123456789:'].map((ch) => [ch, { adv: 20, up: 30, down: 0, w: 28, plain: true, data: Buffer.alloc(28 * 72, 255).toString('base64') }]));
  now = (await s.do('play', { look: { ...look('marquee'), text: 'HI' }, glyphs })).now;
  const wrote = await until(() => most(s.last()) > 100, 6000);
  await s.do('play', { look: look('m-fire') });
  await s.do('back');
  check(wrote && now.look.text === 'HI' && (await s.get('/api/home')).words[0] === 'HI', 'words are written, and remembered');

  // The scans: another one, removed and put back; where it is watched from.
  await s.send('/api/views', scan('bbbbbb', 'Scan 2'));
  await s.do('scan-use', { id: 'bbbbbb' });
  const l1 = await s.get('/api/layout');
  await s.do('scan-stand', { id: 'bbbbbb', yaw: Math.PI / 2, lean: 10 });
  const l2 = await s.get('/api/layout');
  check(l1.map.id === 'bbbbbb' && l1.key !== l2.key && l2.lean === 10 && Math.abs(l2.yaw - Math.PI / 2) < 1e-9, 'the lights can be turned to face where they are watched from');
  await s.do('scan-remove', { id: 'bbbbbb' });
  const l3 = await s.get('/api/layout');
  await s.do('scan-restore', { id: 'bbbbbb' });
  check(l3.map.id === 'aaaaaa' && (await s.get('/api/layout')).key === l2.key, 'a scan removed by mistake comes back, as it stood');

  // Lights lying down are looked at from above, unless told otherwise.
  const lying = Array.from({ length: N }, (_, i) => [Math.sin(i * 0.9), 0.02, Math.cos(i * 0.53)]);
  await s.send('/api/views', { ...scan('cccccc', 'On the floor'), solved: { points: lying, sure: lying.map(() => true), pictures: 1, seconds: 60 } });
  await s.do('scan-use', { id: 'cccccc' });
  const down = await s.get('/api/layout');
  await s.do('scan-stand', { id: 'cccccc', above: false });
  const upright = await s.get('/api/layout');
  check(down.above && down.flat && !upright.above && !upright.flat && down.key !== upright.key, 'lights lying down are seen from above, or not, as asked');
  await s.do('scan-remove', { id: 'cccccc' });
  await s.do('scan-use', { id: 'aaaaaa' });

  // A copy of everything, put back on another server.
  const copy = await s.get('/api/copy');
  const other = await withScan();
  const put = await other.send('/api/copy', copy);
  const there = await other.get('/api/home');
  check(put.status === 200 && there.favourites[0].name === 'Galaxy, slow' && there.drawings.length === 1 && (await other.get('/api/views')).length === 2 && there.key !== copy.home.key, 'a copy of everything can be put back');
  check((await other.send('/api/copy', { what: 'else' })).status === 400, 'and nothing else can');

  // What is kept survives a restart, and a file that cannot be read.
  await s.stop();
  fs.writeFileSync(path.join(s.data, 'home.json'), '{"favourites": [');
  await s.start();
  check((await s.get('/api/home')).drawings.length === 1, 'a damaged file is mended from the copy before it');
}

// ---- by itself: timers, rounds, going off ----
// The server's clock is set to a time of our choosing by a line run before it starts.
const at = (time) => ({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(`const real = Date.now.bind(Date), shift = ${time - Date.now()}; Date.now = () => real() + shift;`)}` });
async function byItself() {
  const zone = 'America/Toronto';
  const day = { y: 2026, m: 12, d: 21 };
  const sun = sunset(day, 43.7, -79.4);
  // (Everything must be ready before the moment comes, and a busy machine takes longer about it.)
  const began = performance.now();
  await (await withScan()).stop();
  const ready = 4000 + 4 * (performance.now() - began);
  const s = await withScan(at(sun - ready));
  await s.do('play', { look: look('plain-one', { palette: '#00ff00' }) });
  await s.do('power', { on: false });
  await s.do('timers', { zone, on: { set: true, at: 'dusk', play: 'last' }, off: { set: true, at: '23:00' } });
  let now = await s.get('/api/now');
  check(!now.on && Math.abs(now.timers.on - sun) < 1000 && now.timers.off === moment(day, 23, 0, zone), 'the next dusk and the next eleven o\'clock are known');
  const on = await until(async () => (await s.get('/api/now')).on, ready + 5000);
  await wait(1500);
  const low = s.last()[1];
  await wait(3000);
  check(on && s.last()[1] > low && s.last()[1] < 255, `at dusk they come on by themselves, slowly (${low}, then ${s.last()[1]})`);

  const t = await withScan(at(moment(day, 23, 0, zone) - ready));
  await t.do('play', { look: look('plain-one') });
  await t.do('timers', { zone, off: { set: true, at: '23:00' } });
  await t.stop('SIGTERM');
  await t.start();
  const off = await until(async () => !(await t.get('/api/now')).on, ready + 5000);
  check(off, 'at eleven they go off, whatever is about');
  await t.do('power', { on: true });
  await wait(2500);
  check((await t.get('/api/now')).on, 'and coming on again afterwards, they stay on');

  // A round of favourites, and the ways out of it.
  now = (await t.do('round', { of: 'favourites', every: 0.05 })).now;
  const names = new Set([now.look.name]);
  await until(async () => names.add((await t.get('/api/now')).look.name).size > 2, 12000);
  check(names.size > 2 && now.round.of === 'favourites', `favourites take turns (${[...names].join(', ')})`);
  now = (await t.do('play', { look: look('m-fire') })).now;
  check(now.round === null, 'until a pattern is chosen by hand');
  now = (await t.do('sleep', { minutes: 30 })).now;
  check(Math.abs(now.sleepAt - now.clock - 30 * 6e4) < 2000, 'off in half an hour');
  now = (await t.do('sleep', { minutes: 0 })).now;
  check(now.sleepAt === null, 'or not');
  await t.do('sleep', { minutes: 0.05 });
  check(await until(async () => !(await t.get('/api/now')).on, 8000), 'and then it goes off');
}

// ---- music, scans, and simple addresses ----
async function others() {
  const s = await withScan();
  await s.do('play', { look: look('m-quarters') });
  await s.do('listen', { look: look('bloom') });
  const loud = new Uint8Array(22).fill(230);
  const send = (b, who = 'one') => s.send('/api/heard', b, phone(who));
  for (let i = 0; i < 12; i++) (await send(loud), await wait(30));
  const heard = mean(s.last());
  for (let i = 0; i < 25; i++) (await send(new Uint8Array(22)), await wait(30));
  const quiet = mean(s.last());
  let now = await s.get('/api/now');
  check(heard > quiet * 2 && now.listening?.by === 'one' && now.look.name === 'Bass bloom', `the lights follow the music (${Math.round(heard)} loud, ${Math.round(quiet)} quiet)`);
  check((await send(loud, 'two')).status === 409, 'as one phone hears it');
  await until(async () => !(await s.get('/api/now')).listening, 12000);
  now = await s.get('/api/now');
  check(now.look.name === 'Quarters' && !now.listening, 'when the phone is gone, they go back to what was playing');

  // A scan: nothing breaks in, and one that is left does not leave the lights as they were.
  await s.send('/api/frame', new Uint8Array(N * 3).fill(9), { ...phone('one'), 'X-Take': '1' });
  const barred = await s.send('/api/home/play', { look: look('m-fire') }, phone('two'));
  check(barred.status === 423 && (await s.get('/api/now')).busy === 'scan', 'nobody breaks into a scan');
  now = (await s.do('carry-on')).now;
  check(now.look.name === 'Quarters' && !now.busy && (await s.get('/api/play')).key, 'after it, the lights go back to what was playing');

  const { key } = await s.get('/api/home');
  const ask = async (what) => (await fetch(`${s.base}/do/${what}`)).text();
  check((await ask('0000/on')) === 'No such address' && (await ask(`${key}/play/light%20house`)).startsWith('There is no') && (await ask(`${key}/play/lighthouse`)) === 'Playing Lighthouse', 'a simple address plays a pattern by its name');
  check((await ask(`${key}/off`)) === 'Off' && !(await s.get('/api/now')).on && (await ask(`${key}/toggle`)) === 'On: Lighthouse' && (await ask(`${key}/brightness/40`)) === 'Brightness 40%', 'or turns the lights off, on, or down');
}

// ---- the new app's own files ----
// Every one is served, as what it is, and every part it asks for is there.
async function files() {
  const s = await server();
  const seen = new Map();
  const visit = async (url, from) => {
    if (seen.has(url)) return;
    seen.set(url, null);
    const res = await fetch(s.base + url);
    const text = await res.text();
    const want = { js: 'javascript', css: 'css', webmanifest: 'manifest', png: 'image/png' }[url.split('.')[1]] || 'html';
    seen.set(url, res.ok && res.headers.get('content-type').includes(want) ? null : `${url}, wanted by ${from}`);
    const parts = want === 'javascript' ? text.matchAll(/^(?:import|export)[^;]*? from '(\.[^']+)'/gm)
      : want === 'html' ? text.matchAll(/(?:src|href)="(\/new\/[^"]+)"/g) : want === 'manifest' ? text.matchAll(/"src": "([^"]+)"/g) : [];
    for (const [, part] of parts) await visit(new URL(part, `http://x${url}`).pathname, url);
  };
  await visit('/new', 'the address bar');
  const bad = [...seen.values()].filter(Boolean);
  check(!bad.length && seen.size > 25, `the new app has all its parts (${bad.join('; ') || seen.size})`);
}

await finish({ playing, kept, byItself, others, files });
