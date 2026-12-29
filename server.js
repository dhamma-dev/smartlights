// Light server: holds the current frame for the light string and fans it out.
// Every frame goes to the browser simulator (over server-sent events) and, when WLED is set,
// to real lights through one or more WLED controllers (wled.js).
//
//   WLED=192.168.1.50 npm start                       one controller
//   WLED=192.168.1.50:300,192.168.1.51:200 npm start  two controllers, 300 lights then 200

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createWledOutput, readLayout, totalLights, answers } from './wled.js';
import { createPlayer } from './player.js';
import { createScans, replaceFile } from './store.js';
import { createHome } from './home.js';
import { workOut } from './mapper.js';
import { chosen, liesFlat, mapsOf, place, spotsOf } from './public/layout.js';
import { compare } from './public/compare.js';
import { EFFECTS } from './public/fx-library.js';
import { BLANK } from './public/fx-ink.js';
import { letters } from './public/fx-text.js';
import { PATTERNS, lookOf, nameFor } from './public/new/catalogue.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const THREE_DIR = path.join(ROOT, 'node_modules', 'three');
// Everything this program saves (the scans, the https certificate, what was last playing, films
// of scans) goes in one folder: this one, or DATA_DIR, which is what a container keeps on a volume.
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : ROOT;
const CAL_FILE = process.env.CAL_FILE || path.join(DATA, 'calibration.json');
const CERT_DIR = path.join(DATA, '.cert');
const PORT = Number(process.env.PORT) || 8080;
const TLS_PORT = Number(process.env.TLS_PORT) || 8443;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};
const PAGES = { '/': 'index.html', '/sim': 'sim.html', '/new': 'new/index.html', '/new/': 'new/index.html' };

// ---- light state ----

const wled = process.env.WLED
  ? createWledOutput(process.env.WLED, { port: Number(process.env.WLED_PORT) || undefined })
  : null;

let count = Number(process.env.LEDS) || (wled && totalLights(wled.targets)) || 100;
// How many lights are on each separate string, in order. STRINGS=50,50,100 sets it for real lights;
// the simulator sets it for its scenes. It always adds up to `count`.
let strings = [count];
let driver = null; // which device is sending frames
let driverSeen = 0;
if (process.env.STRINGS) {
  const list = process.env.STRINGS.split(',').map(Number);
  if (list.every((n) => Number.isInteger(n) && n > 0)) {
    strings = list;
    count = list.reduce((a, b) => a + b, 0);
  }
}
// With one controller and nothing said about the lights, ask the controller how they are set up.
const WLED_WEB = Number(process.env.WLED_HTTP_PORT) || 80; // the controllers' own web port
const askable = wled && wled.targets.length === 1 && wled.targets[0].count === Infinity && !process.env.LEDS && !process.env.STRINGS;
let asked = null;
if (askable) {
  asked = await readLayout(wled.targets[0].host, { port: WLED_WEB });
  if (asked) {
    strings = asked;
    count = asked.reduce((a, b) => a + b, 0);
  }
}
let frame = null; // what the lights show: settled at the start, once it is known what they were doing
const listeners = new Set();

function warmWhite(n) {
  const buf = Buffer.alloc(n * 3);
  for (let i = 0; i < n; i++) buf.set([255, 150, 50], i * 3);
  return buf;
}

function emit(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function broadcast(event, data) {
  for (const res of listeners) emit(res, event, data);
}

// ---- an even beat for the lights ----
//
// Frames of an effect come from a phone over Wi-Fi, and Wi-Fi delivers in fits and starts: most
// frames a thirtieth of a second apart, some a quarter of a second late, with the ones behind
// them arriving in a bunch. Shown as they arrive, the lights stutter. So each frame says when the
// phone made it ("x-t", by the phone's own clock), and it is shown a fixed moment after that:
// late enough that nearly every frame has arrived by its turn, and evenly spaced whatever the
// network did. Frames with no time (a calibration's flashes, a single picture) are shown at once.
const HOLD_MS = 150;
const beat = { client: null, transit: [], queue: [], lastMade: -Infinity, timer: null };
const pace = { arrived: [], made: [], shown: [] }; // when the last frames came in, were made and were shown (see /api/pace)
const note = (list, t) => {
  list.push(t);
  if (list.length > 600) list.shift();
};

function clearBeat() {
  clearTimeout(beat.timer);
  Object.assign(beat, { transit: [], queue: [], lastMade: -Infinity });
}

function later(body, made, client) {
  const now = performance.now();
  // Another phone, or the same one after a reload (its clock starts again): start afresh.
  if (client !== beat.client || made < beat.lastMade - 500) {
    clearBeat();
    beat.client = client;
  }
  note(pace.made, made);
  // The phone's clock and ours are not the same clock. The quickest any recent frame got here
  // says how far apart they are (plus the least the trip can take).
  beat.transit.push([now, now - made]);
  while (now - beat.transit[0][0] > 5000) beat.transit.shift();
  let quickest = Infinity;
  for (const [, trip] of beat.transit) quickest = Math.min(quickest, trip);
  if (made <= beat.lastMade) return; // something newer is already showing
  beat.queue.push({ due: made + quickest + HOLD_MS, made, body });
  beat.queue.sort((a, b) => a.made - b.made);
  wait();
}

function wait() {
  clearTimeout(beat.timer);
  if (beat.queue.length) beat.timer = setTimeout(show, Math.max(0, beat.queue[0].due - performance.now()));
}

function show() {
  const now = performance.now();
  let next = null;
  while (beat.queue.length && beat.queue[0].due <= now + 1) next = beat.queue.shift();
  if (next) {
    beat.lastMade = next.made;
    note(pace.shown, now);
    setFrame(next.body);
  }
  wait();
}

let whole = null; // the frame as it was made, before any fading
function setFrame(buf) {
  whole = buf;
  frame = fade.level === 1 ? buf : Buffer.from(buf.map((v) => v * fade.level));
  broadcast('frame', frame.toString('base64'));
  wled?.send(frame);
}

// ---- on, off, and fading between them ----

// `at` goes evenly from 0 to 1, and `level`, what the frames are multiplied by, along a curve: the
// eye takes half the light for much more than half as bright, and an even fade would seem to stop short.
const fade = { at: 1, level: 1, timer: null };
function fadeTo(to, seconds, then) {
  clearInterval(fade.timer);
  fade.timer = null;
  const [from, start] = [fade.at, performance.now()];
  const step = () => {
    const k = seconds > 0 ? Math.min(1, (performance.now() - start) / 1000 / (seconds * Math.abs(to - from) || 1e-9)) : 1;
    fade.at = from + (to - from) * k;
    fade.level = fade.at >= 1 ? 1 : fade.at ** 2.2;
    // (With a pattern playing, its next frame shows the new level; a still picture is sent again.)
    if (whole && !player.running) setFrame(whole);
    if (k < 1) return;
    clearInterval(fade.timer);
    fade.timer = null;
    then?.();
  };
  if (from !== to && seconds > 0) fade.timer = setInterval(step, 1000 / 30);
  step();
}

// ---- what the lights are doing ----
//
// This program knows it, and any number of phones may ask (/api/state). A phone that has just been
// opened shows what is playing and changes nothing until its user does.

let playN = 0; // the number on the request that last asked for an effect to be played here
// Plays effects here, when a phone asks (player.js).
const player = createPlayer((buf) => setFrame(buf), {
  // The pattern cannot be played: a plain light instead, and it is not taken up again on a restart.
  trouble() {
    lastPlay.body = null;
    driver = null;
    look = null;
    showPicture(warmWhite(count));
    changed('server', null);
  },
});

const now = {
  rev: Date.now(), // goes up with every change, so a phone can tell whether there is anything new
  by: null, // the phone that chose what is showing
  key: null, // and which opening of its page that was
  brightness: 1,
  picture: null, // with no effect playing: the drawing from a phone (black for the older app's "Off"), at full brightness
  on: true, // false when switched off: what was playing is kept, and comes back with "On"
};
// What is playing as the user would name it (a "look": see home.js), the ones before it, and those
// come back from. At most TRAIL of each.
const TRAIL = 20;
let look = null;
let trail = [];
let ahead = [];
let round = null; // playing through a list by itself: { of, every (minutes), nextAt, bag, last }
let sleep = null; // to go off by itself: { at, dimming }
let ears = null; // a phone is listening to music: { by, at, back: the look to go back to, or null }
// What a phone is sending frames for, if one is: { kind: 'scan', 'music' or 'picture', at, by }.
let live = null;
const QUIET_MS = 3000; // a phone sending nothing for this long has finished, or gone
// 'scan' while a phone is blinking the lights to map them, 'music' while one plays them by ear.
const busyWith = () => (live && live.kind !== 'picture' && Date.now() - live.at < QUIET_MS ? live.kind : null);
// Whether `client` must wait: a scan is not to be broken into, not even by a tap.
const mustWait = (client) => busyWith() === 'scan' && live.by !== client;

const share = (v, otherwise) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(1, Math.max(0, Number(v))) : otherwise);
const dimmed = (buf) => (now.brightness === 1 ? buf : Buffer.from(buf.map((v) => v * now.brightness)));

function showPicture(buf) {
  now.picture = Buffer.from(buf);
  clearBeat();
  setFrame(dimmed(now.picture));
}

function changed(by, key) {
  now.rev++;
  if (by !== undefined) {
    now.by = by;
    now.key = key;
  }
  rememberSoon();
  tellSoon();
}

// It is written down, so that if this program is stopped and started again (a restart, a new
// version, a power cut) the lights carry on as they were, off if they were off, with the phone
// that asked still asleep in a pocket.
const PLAY_FILE = process.env.PLAY_FILE || path.join(DATA, `.last-play-${PORT}.json`);
const lastPlay = { body: null }; // the last request to play an effect, whole
const sentOnce = {}; // the layout, letters and map points, which a phone sends once and afterwards only names
let saving = null;
function rememberPlay(body) {
  for (const part of ['lights', 'glyphs', 'points']) {
    const key = body[`${part}Key`];
    if (body[part] !== undefined) sentOnce[part] = { key, value: body[part] };
    else if (key !== undefined && sentOnce[part]?.key === key) body[part] = sentOnce[part].value;
  }
  lastPlay.body = body;
}
let beforeScan = null; // a scan's flashes are nothing to come back to: what was so before it is
const toRemember = () => (!lastPlay.body && !now.picture && beforeScan) || JSON.stringify({
  body: lastPlay.body, picture: lastPlay.body ? null : now.picture?.toString('base64') ?? null,
  brightness: now.brightness, driver: now.by, key: now.key, count, strings, at: Date.now(),
  on: now.on, look: ears?.back || look, trail, round: round && { of: round.of, every: round.every }, sleepAt: sleep?.at ?? null,
});
// Written once things have been still for half a second: a slider being dragged, or music, would
// otherwise keep a disk busy. (And without holding up the lights, whose frames go on meanwhile.)
let writing = Promise.resolve();
function rememberSoon() {
  clearTimeout(saving);
  saving = setTimeout(() => {
    saving = null;
    writing = writing.then(async () => {
      await fs.promises.writeFile(`${PLAY_FILE}.next`, toRemember());
      await fs.promises.rename(`${PLAY_FILE}.next`, PLAY_FILE);
    }).catch(() => {});
  }, 500);
}
function readRemembered() {
  try {
    return JSON.parse(fs.readFileSync(PLAY_FILE, 'utf8')) || {};
  } catch {
    return {};
  }
}
// Carry on with what was playing. False if there is nothing to carry on with.
function resume(saved) {
  now.brightness = share(saved.brightness ?? saved.body?.brightness, 1);
  if (saved.on === false) {
    now.on = false;
    fade.at = fade.level = 0;
  }
  look = home.tidy(saved.look);
  trail = (Array.isArray(saved.trail) ? saved.trail : []).map(home.tidy).filter(Boolean).slice(-TRAIL);
  if (saved.round && now.on) round = { of: String(saved.round.of), every: Number(saved.round.every) || 5, nextAt: Date.now() + 6e4 * (Number(saved.round.every) || 5), bag: [], last: null };
  if (saved.sleepAt && now.on) sleep = { at: Math.max(Date.now() + 5000, Number(saved.sleepAt)), dimming: false };
  try {
    if (saved.body) {
      // (A pattern that was drifting has drifted on for as long as this program was away.)
      if (Number.isFinite(saved.body.now)) saved.body.now += Date.now() - saved.at;
      if (player.set(saved.body, count).need?.length) return false;
      lastPlay.body = saved.body;
      look ??= lookFrom(saved.body);
      if (!now.on) {
        frame = whole = Buffer.alloc(count * 3);
        settle();
      }
      console.log(now.on ? `Carrying on with what was playing: ${saved.body.effect}` : 'The lights were off, and stay off');
    } else {
      const picture = Buffer.from(saved.picture || '', 'base64');
      if (picture.length !== count * 3) return false;
      now.picture = picture;
      whole = dimmed(picture);
      frame = now.on ? whole : Buffer.alloc(count * 3);
      console.log(picture.some((v) => v) ? 'Carrying on with the drawing that was showing' : 'The lights were off, and stay off');
    }
  } catch (err) {
    console.log(`Could not carry on with what was playing (${err.message})`);
    return false;
  }
  driver = now.by = saved.driver ?? null;
  now.key = saved.key ?? saved.body?.key ?? null;
  driverSeen = Date.now();
  return true;
}

// All a phone needs to show what the lights are doing.
function stateNow() {
  // (To the older app, off is a black picture. And of a drawing by itself, it is told the picture.)
  const off = !now.on;
  const playing = off || lastPlay.body?.effect === BLANK.id ? null : player.now;
  const picture = off ? Buffer.alloc(count * 3) : player.playing && !playing ? inkAsPicture(lastPlay.body?.ink) : now.picture;
  return {
    rev: now.rev, by: now.by, key: now.key, count, strings,
    brightness: now.brightness,
    effect: playing?.effect ?? null,
    settings: playing?.settings ?? null,
    drift: playing?.drifting ? lastPlay.body?.settings?.drift?.seed ?? null : null,
    ink: playing ? lastPlay.body?.ink ?? null : null,
    picture: playing ? null : picture?.toString('base64') ?? null,
    busy: busyWith(),
    fresh: !playing && !picture && !now.by, // nothing has been asked for yet
  };
}
function inkAsPicture(ink) {
  const drawn = Buffer.from(ink || '', 'base64');
  const out = Buffer.alloc(count * 3);
  if (drawn.length === count * 4) for (let i = 0; i < count; i++) drawn.copy(out, i * 3, i * 4, i * 4 + 3);
  return out;
}

// ---- where the lights are ----
//
// Worked out here from the scan in use (public/layout.js), so that patterns can be played with no
// phone about, and every page draws the same lights.

let layout = null; // { key, map, pos, ok, strings, flat, sure, guess }
const spaces = new Map(); // scan id -> its map in 3D, for scans of the old kind (null while it is being worked out)
function layoutNow() {
  if (layout && layout.count === count && layout.strings.join() === strings.join()) return layout;
  const saved = scans.load();
  const maps = mapsOf(saved.views, count);
  const map = chosen(maps, saved.use?.[count]);
  let space = map?.solved;
  if (map && !space && !map.flat) {
    const known = `${map.id}:${map.views.length}:${strings}`;
    space = spaces.get(known);
    if (!spaces.has(known)) {
      spaces.set(known, null);
      workOut(spotsOf(map), strings).then((made) => {
        spaces.set(known, made);
        if (made) relayout();
      });
    }
  }
  const made = place(map, { count, strings, space, yaw: home.home.front[map?.id] || 0, above: home.home.above[map?.id] ?? null });
  const key = `home:${crypto.createHash('sha1').update(Buffer.from(made.pos.buffer)).update(made.ok).update(strings.join()).update(String(made.flat)).digest('hex').slice(0, 16)}`;
  layout = { ...made, key, map, count, strings: [...strings] };
  return layout;
}
// The scans, or the one in use, or how it stands, have changed: whatever is playing moves over to
// the new places. (What an older page plays, it places itself.)
function relayout() {
  const was = layout?.key;
  layout = null;
  const fresh = layoutNow();
  if (fresh.key !== was) {
    if (player.playing && lastPlay.body?.lightsKey?.startsWith('home:')) play(look, { again: true });
    tellSoon();
  }
}
const asText = (a) => a && Buffer.from(a.buffer ?? a, a.byteOffset ?? 0, a.byteLength ?? a.length).toString('base64');
const layoutForPhones = () => {
  const l = layoutNow();
  return { key: l.key, count, strings, flat: l.flat, above: l.above, guess: l.guess, pos: asText(l.pos), ok: asText(l.ok), sure: l.sure ? asText(Uint8Array.from(l.sure, Number)) : null, map: l.map && { id: l.map.id, name: l.map.name, at: l.map.at }, yaw: home.home.front[l.map?.id] || 0, lean: l.map?.views[0].pose?.roll || 0 };
};

// ---- playing a look ----

const LETTERS_FILE = path.join(DATA, 'letters.json');
const drawnLetters = (() => { // every letter a phone has drawn for the word patterns, to write with when none is about
  try {
    return JSON.parse(fs.readFileSync(LETTERS_FILE, 'utf8')) || {};
  } catch {
    return {};
  }
})();
function learnLetters(given) {
  const fresh = Object.entries(given && typeof given === 'object' ? given : {}).filter(([ch, g]) => ch.length < 20 && typeof g?.data === 'string' && g.data.length < 60000 && drawnLetters[ch]?.data !== g.data);
  if (!fresh.length) return;
  if (Object.keys(drawnLetters).length + fresh.length > 600) for (const ch of Object.keys(drawnLetters)) delete drawnLetters[ch];
  for (const [ch, g] of fresh) drawnLetters[ch] = g;
  try {
    replaceFile(LETTERS_FILE, JSON.stringify(drawnLetters));
  } catch {}
}

// Plays a look. again: it is the one already playing, placed afresh. steer: how the trail goes on
// ('new' adds what was playing to it). glide: seconds for one pattern to turn into the next.
function play(want, { by = 'server', key = null, again = false, steer = 'new', glide = 2.4 } = {}) {
  const l = layoutNow();
  const { fav, drawing, ink, life, name, pattern, effect, ...settings } = want;
  const drawn = ink ?? (drawing && home.home.drawings.find((d) => d.id === drawing)?.ink) ?? null;
  const body = {
    key: key || 'home', effect, settings: { brush: '#ffffff', ...settings, life }, ink: drawn, brightness: now.brightness, now: Date.now(), glide,
    lightsKey: l.key, lights: { pos: asText(l.pos), ok: asText(l.ok), strings: l.strings, flat: l.flat, sure: l.sure ? Array.from(l.sure, Boolean) : null },
  };
  if (settings.text) {
    body.glyphsKey = `home:${settings.text}`;
    body.glyphs = Object.fromEntries([...new Set([...letters(settings.text), ...'HELLO0123456789:'])].filter((ch) => drawnLetters[ch]).map((ch) => [ch, drawnLetters[ch]]));
  }
  clearBeat();
  const { need } = player.set(body, count);
  if (need.length) throw new Error(`the pattern cannot be played without its ${need.join(' and ')}`);
  if (!again) {
    if (steer === 'new' && look) {
      trail = [...trail, look].slice(-TRAIL);
      ahead = [];
    }
    driver = by;
    driverSeen = Date.now();
    playN = 0;
  }
  look = want;
  live = null;
  now.picture = null;
  // (Music is nothing to come back to after a restart: nobody would be listening.)
  if (!isMusic(effect)) rememberPlay(body);
  if (!again) changed(by, key);
}
const isMusic = (effect) => EFFECTS.some((e) => e.id === effect && e.music);

// What an older page asked for, as a look.
const lookFrom = (body) => home.tidy({ ...nameFor(body.effect, body.settings?.genes), effect: body.effect, ...body.settings, ...(body.ink ? { ink: body.ink } : {}) });
// An older page has chosen something (or is still moving a dial of the same).
function olderChose(next) {
  if (!next) return;
  if (look && (look.effect !== next.effect || (next.effect === 'morph' && next.pattern && next.pattern !== look.pattern))) {
    trail = [...trail, look].slice(-TRAIL);
    ahead = [];
  }
  look = next;
  round = null;
}
function awake() {
  now.on = true;
  if (fade.at !== 1 || fade.timer) fadeTo(1, 0);
  settle();
}

const isOn = () => now.on && !(now.picture && !player.playing && now.picture.every((v) => !v));
function power(on, seconds = 0.9) {
  if (on === isOn() && !fade.timer) return;
  if (on) {
    // (The older app's "Off" is a black picture. Go back to what was playing before it.)
    if (now.on && !isOn()) {
      fade.at = fade.level = 0;
      play(look || firstLook(), { again: !!look });
    } else if (look && !player.playing) play(look, { again: true });
    now.on = true;
    settle();
    fadeTo(1, seconds);
    if (round) round.nextAt = Date.now() + round.every * 6e4;
  } else {
    now.on = false;
    sleep = null;
    stopListening();
    fadeTo(0, seconds, settle);
  }
}
const firstLook = () => home.tidy(home.home.favourites[0]) || home.tidy({ effect: 'rainbow' });

// Play through a list by itself.
function nextOfRound(by, key) {
  const got = home.pick(round.of, round.bag, round.last);
  if (!got) return false;
  round.last = got.name;
  round.nextAt = Date.now() + round.every * 6e4;
  play(home.tidy(got.look), { by, key, glide: 4 });
  return true;
}
function startRound({ of, every }, by, key) {
  round = { of: String(of || 'favourites'), every: Math.min(240, Math.max(0.05, Number(every) || 5)), nextAt: 0, bag: [], last: look?.fav || look?.pattern };
  if (!nextOfRound(by, key)) {
    round = null;
    throw new Error('there is nothing in that list yet');
  }
}

// Music: the phone's microphone hears it, and the pictures are made here.
const DEAF_MS = 6000;
function stopListening() {
  if (!ears) return;
  const { back } = ears;
  ears = null;
  player.hear(null);
  if (back && isMusic(look?.effect)) play(back, { steer: 'none' });
  else changed();
}

// Whatever a scan's flashes, or a turn of the lights to find the front, left them at: back to the look.
function carryOn(by, key) {
  live = null;
  if (look) play(look, { by, key, steer: 'none' });
  else play(firstLook(), { by, key });
}

const SCAN_LEFT_MS = 20000; // a scan that has sent nothing for this long was left, and will not be finished
const DIM_MS = 5 * 6e4; // going off by itself, the lights dim over the last five minutes
setInterval(() => {
  const t = Date.now();
  try {
    if (ears && t - ears.at > DEAF_MS) stopListening();
    if (live?.kind === 'scan' && t - live.at > SCAN_LEFT_MS && look && !player.playing) carryOn('server', null);
    if (busyWith() === 'scan') return;
    for (const kind of home.due(t)) {
      home.did(kind, t);
      if (kind === 'off') power(false, 60);
      else if (!isOn()) {
        const { play: which } = home.home.timers.on;
        const fav = home.home.favourites.find((f) => f.id === which);
        if (which === 'round') startRound(home.home.round, 'server', null);
        else if (fav) play(home.tidy({ ...fav, fav: fav.id }), { steer: now.on ? 'none' : 'new' });
        power(true, 20);
      }
      console.log(`A timer: ${kind}`);
      changed();
    }
    if (sleep && now.on) {
      const left = sleep.at - t;
      if (left <= 0) {
        power(false, 2);
        changed();
      } else if (left < DIM_MS && !sleep.dimming) {
        sleep.dimming = true;
        fadeTo(0.12, left / 1000 / 0.88);
      }
    }
    if (round && now.on && t >= round.nextAt) nextOfRound('server', null);
  } catch (err) {
    console.log(`The clock: ${err.message}`);
  }
}, 1000);

// All that is going on, for the phones: sent to every open page whenever it changes.
function nowForPhones() {
  const shown = look && (({ ink, ...rest }) => ({ ...rest, drawn: !!(ink || rest.drawing) }))(look);
  return {
    rev: now.rev, by: now.by, key: now.key, on: isOn(), brightness: now.brightness, count, strings, layout: layoutNow().key,
    look: shown, back: trail.length, ahead: ahead.length, busy: busyWith(), lights: wled ? (lightsOn ? 'on' : 'off') : 'simulated',
    listening: ears ? { by: ears.by } : null, round: round && { of: round.of, every: round.every, nextAt: round.nextAt }, sleepAt: sleep?.at ?? null,
    timers: home.moments(), clock: Date.now(), home: home.home.rev, build: BUILD, notice: scans.notice?.text ?? null, noticeAt: scans.notice?.at ?? null,
  };
}
let telling = null;
let toldAt = 0;
function tellSoon() {
  telling ??= setTimeout(() => {
    telling = null;
    toldAt = Date.now();
    if (listeners.size) broadcast('now', nowForPhones());
  }, Math.max(25, 200 - (Date.now() - toldAt)));
}

// ---- nobody home ----
//
// With the lights' controller switched off there is nobody to show anything to. So nothing is
// worked out and nothing is sent: this program sits idle but for a knock on the controller's door
// every few seconds, and carries on with whatever it was playing when the door is answered.
// (A simulator page that is open is somebody to show things to, so frames are made for it.)
// ALWAYS_ON=1 turns this off, for a controller whose door cannot be knocked on.
const KNOCK_MS = { on: 10000, off: 5000 };
const MISSES = 3; // unanswered knocks in a row before the lights are taken to be off
const watching = wled && process.env.ALWAYS_ON !== '1';
let lightsOn = true;
// (Asked about its lights just now and gave no answer: one more unanswered knock settles it.)
let missed = askable && !asked ? MISSES - 1 : 0;
let knocking = false;
let nextKnock = null;

function settle() {
  player.rest((!now.on && fade.at === 0) || (watching && !lightsOn && !listeners.size));
}

async function knock() {
  if (!watching || knocking) return;
  knocking = true;
  clearTimeout(nextKnock);
  const here = (await Promise.all(wled.targets.map((t) => answers(t.host, { port: WLED_WEB })))).some(Boolean);
  knocking = false;
  if (here) {
    missed = 0;
    if (!lightsOn) {
      lightsOn = true;
      console.log('The lights are back on: carrying on.');
      // (Never yet heard how the lights are set up, because they were off when this started: ask now.)
      if (askable && !asked) {
        asked = await readLayout(wled.targets[0].host, { port: WLED_WEB });
        if (asked) setLayout(asked.reduce((a, b) => a + b, 0), asked);
      }
      wled.wake();
      settle();
      tellSoon();
    }
  } else if (lightsOn && ++missed >= MISSES) {
    lightsOn = false;
    console.log('The lights\' controller is not answering, so it is taken to be switched off: resting until it is back.');
    wled.rest();
    settle();
    tellSoon();
  }
  nextKnock = setTimeout(knock, lightsOn ? KNOCK_MS.on : KNOCK_MS.off);
}
// Something has been asked for while resting: look at once whether the lights have come on.
const stir = () => {
  if (watching && !lightsOn) knock();
};

// ---- how this copy is doing ----
//
// For a copy running somewhere its log cannot be read from (a container on a NAS): which build it
// is, whether it can save, whether https is up, and whether it can see the lights.
const BUILD = (() => {
  // Written into a container image when it is built; a copy run from the source has none.
  try {
    return fs.readFileSync(path.join(ROOT, 'build.txt'), 'utf8').trim() || 'source';
  } catch {
    return process.env.BUILD || 'source';
  }
})();
const secure = { on: false, why: 'not started yet' };
function canSave() {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    const probe = path.join(DATA, '.can-save');
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return { saves: true };
  } catch (err) {
    return { saves: false, whyNot: err.message };
  }
}
function health() {
  return {
    build: BUILD,
    ...canSave(),
    user: process.getuid?.() ?? null,
    https: secure.on,
    ...(secure.on ? {} : { httpsWhyNot: secure.why }),
    lights: wled ? (lightsOn ? 'on' : 'off') : 'simulated',
    playing: player.playing,
    notice: scans.notice?.text ?? null,
    noticeAt: scans.notice?.at ?? null,
  };
}

function setLayout(n, list) {
  const resized = n !== count;
  if (resized) {
    player.forget();
    lastPlay.body = beforeScan = null;
    layout = null;
    trail = trail.filter((l) => !l.ink);
    if (look?.ink) look = null;
    now.picture = null;
    clearBeat();
  }
  count = n;
  strings = list;
  broadcast('config', { count, strings });
  if (resized) {
    setFrame(dimmed(warmWhite(n)));
    if (look) play(look, { by: null }); // (what was playing goes on, on the new set)
    else changed(null, null);
  }
}

// ---- saved viewpoints ----

const scans = createScans(CAL_FILE); // see store.js
try {
  scans.load(); // (if the file is damaged, it is put right now, before a phone asks how things are)
} catch (err) {
  console.log(err.message);
}
const loadViews = () => scans.load().views;
const saveViews = (views) => {
  scans.save({ ...scans.load(), views });
  relayout();
};
const home = createHome(DATA); // favourites, drawings, timers and the rest: see home.js

// Every scan leaves a recording (public/newscan.js), and nobody clears up on a NAS: only those of
// the last few scans are kept there. Run from the source, the folder is where a developer keeps
// recordings to try things out on, so nothing is ever removed from it. KEEP_RECORDINGS=<scans>
// sets the number, 0 for all of them.
const KEEP_RECORDINGS = Number(process.env.KEEP_RECORDINGS ?? (process.env.DATA_DIR ? 10 : 0)) || 0;
function tidyRecordings(folder) {
  if (!KEEP_RECORDINGS) return;
  const names = fs.readdirSync(folder).filter((name) => /^\d+\.(mp4|webm|json)$/.test(name));
  const scansKept = [...new Set(names.map(parseFloat))].sort((a, b) => b - a).slice(0, KEEP_RECORDINGS);
  for (const name of names) if (!scansKept.includes(parseFloat(name))) fs.rmSync(path.join(folder, name), { force: true });
}

// ---- http ----

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function sendFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

// Any web page open in a browser at home can send requests here, whatever site it came from. The
// browser says which site that was; only this server's own pages may change anything. (The tools
// are no page, and say nothing. Behind a proxy, the address the page was asked for by comes in
// x-forwarded-host, which a page from elsewhere cannot set.)
function fromElsewhere(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return true;
  const { origin } = req.headers;
  if (origin === undefined) return false;
  try {
    const from = new URL(origin);
    return ![req.headers.host, req.headers['x-forwarded-host']].some((host) => host && new URL(`${from.protocol}//${host}`).host === from.host);
  } catch {
    return true; // ("null", from a page that will not say)
  }
}

// ---- what the new app may ask for ----

// The scans, for a list: each with how many lights it placed, and how well it agrees with the rest
// (how far a light typically is from where the other scans put it, as a share of the tree's height).
const agreed = new Map();
const MOVED = 0.15; // further apart than this, and the lights themselves were moved between the two
function apart(a, b) {
  const key = [a.id, b.id].sort().join();
  if (!agreed.has(key)) {
    let far = null;
    try {
      far = compare(a.solved, b.solved).median ?? null;
    } catch {}
    agreed.set(key, far);
  }
  return agreed.get(key);
}
function mapsForPhones() {
  const maps = mapsOf(loadViews(), count);
  const inUse = layoutNow().map?.id;
  const good = maps.filter((m) => m.solved && !m.flat);
  return maps.map((m) => {
    // (Scans of the lights hung some other way say nothing about how good this one is.)
    const all = good.filter((o) => o !== m && m.solved && !m.flat).map((o) => apart(m, o)).filter((v) => v !== null).sort((a, b) => a - b);
    const others = all.filter((v) => v < MOVED);
    return {
      id: m.id, name: m.name, at: m.at, flat: m.flat, views: m.views.length, inUse: m.id === inUse, lean: m.views[0].pose?.roll || 0, yaw: home.home.front[m.id] || 0,
      located: m.solved ? m.solved.sure.filter(Boolean).length : null, seconds: m.solved?.seconds ?? null, still: !!m.solved?.still, apart: others.length > 1 ? others[others.length >> 1] : null, moved: all.length > 1 && !others.length,
      above: !!m.solved && !m.flat && (home.home.above[m.id] ?? liesFlat(m.solved.points)),
    };
  });
}

const gone = new Map(); // scans just removed, to be put back if that was a slip
const byHand = () => (round = null); // choosing a pattern oneself ends a round
const ACTS = {
  // Play a look: { look, glyphs, glide }.
  play({ look: want, glyphs, glide }, { by, key }) {
    const next = home.tidy(want);
    if (!next) throw new Error('That is no pattern this can play.');
    learnLetters(glyphs);
    if (next.text) home.said(next.text);
    if (ears && !isMusic(next.effect)) ears.back = null;
    if (ears && isMusic(next.effect) && look && !isMusic(look.effect)) ears.back = look;
    byHand();
    play(next, { by, key, steer: ears && isMusic(look?.effect) ? 'none' : 'new', glide: Number(glide) || undefined });
    if (sleep?.dimming) sleep = null;
    if (!now.on || fade.at < 1) power(true, 0.6);
  },
  // Change the look that is playing, a dial at a time: any of its parts.
  tweak(some, { by, key }) {
    if (!look) return {};
    const { glide, glyphs, brightness, ...parts } = some;
    if (brightness !== undefined) now.brightness = share(brightness, now.brightness);
    learnLetters(glyphs);
    const next = home.tidy({ ...look, ...parts });
    if (!next) throw new Error('That cannot be done to this pattern.');
    const whole = !player.playing || next.effect !== look.effect || (parts.text !== undefined && next.text !== look.text);
    if (whole && Object.keys(parts).length) play(next, { by, key, steer: 'none' });
    else {
      const { palette, speed, size, genes, mix, life } = next;
      player.adjust({ brightness: now.brightness, ...(parts.palette !== undefined ? { palette } : {}), ...(parts.speed !== undefined ? { speed } : {}), ...(parts.size !== undefined ? { size } : {}), ...(parts.genes || parts.mix ? { genes, mix } : {}), ...(parts.life !== undefined ? { life } : {}) }, { glide: Math.min(10, Number(glide) || 0) });
      if (parts.ink !== undefined) player.draw(next.ink ? Buffer.from(next.ink, 'base64') : null);
      look = next;
      if (lastPlay.body && !isMusic(next.effect)) lastPlay.body = { ...lastPlay.body, ink: next.ink ?? lastPlay.body.ink, brightness: now.brightness, settings: { ...lastPlay.body.settings, palette, speed, size, genes, mix, life } };
      if (!player.playing && now.picture) showPicture(now.picture);
      changed(by, key);
    }
  },
  power({ on }) {
    power(on === undefined ? !isOn() : !!on);
    changed();
  },
  back(_, { by, key }) {
    const last = trail.pop();
    if (!last) return;
    if (look) ahead = [...ahead, look].slice(-TRAIL);
    byHand();
    play(last, { by, key, steer: 'none' });
    if (!isOn()) power(true);
  },
  // On to the next: forward again after going back, or the next favourite, or the next of a round.
  next(_, { by, key }) {
    if (round) nextOfRound(by, key);
    else if (ahead.length) {
      const next = ahead.pop();
      if (look) trail = [...trail, look].slice(-TRAIL);
      play(next, { by, key, steer: 'none' });
    } else {
      const favs = home.home.favourites;
      const f = favs[(favs.findIndex((q) => q.id === look?.fav) + 1) % (favs.length || 1)];
      if (f) play(home.tidy({ ...f, fav: f.id }), { by, key });
    }
    if (!isOn()) power(true);
  },
  round({ stop, of, every }, { by, key }) {
    if (stop) round = null;
    else if (round && !of && every) Object.assign(round, { every: Number(every), nextAt: Date.now() + Number(every) * 6e4 });
    else {
      startRound({ of, every }, by, key);
      if (!isOn()) power(true);
    }
    if (round) {
      home.home.round = { of: round.of, every: round.every };
      home.changed();
    }
    changed();
  },
  sleep({ minutes }) {
    const m = Number(minutes) || 0;
    if (sleep?.dimming) fadeTo(1, 1);
    sleep = m > 0 && isOn() ? { at: Date.now() + Math.min(m, 720) * 6e4, dimming: false } : null;
    changed();
  },
  // A touch on the picture of the lights: a ring of light spreads from there on the real ones.
  touch({ at, colour }) {
    const three = (v, most) => Array.isArray(v) && v.length === 3 && v.every((q) => Number.isFinite(q) && Math.abs(q) <= most);
    if (three(at, 4)) player.touch(at, three(colour, 255) ? colour : undefined);
  },
  // A phone listens to music: with a music pattern to show it by, or the pattern playing already.
  listen({ look: want }, { by, key }) {
    const next = want && home.tidy(want);
    byHand();
    const back = ears?.back ?? (look && !isMusic(look.effect) ? look : null);
    ears = { by, at: Date.now(), back: next ? back : null };
    player.hear({ level: 0, bass: 0, mid: 0, treble: 0, beat: 0, hit: false, bands: new Array(16).fill(0) });
    if (next) {
      play(next, { by, key, steer: 'none' });
      ears.back = back;
    }
    if (!isOn()) power(true);
    changed(by, key);
  },
  hush: () => stopListening(),
  'carry-on': (_, { by, key }) => carryOn(by, key),

  favourite({ look: want, name, id, place, glyphs }) {
    learnLetters(glyphs);
    // (One that is only being renamed keeps its look.)
    const kept = want ? home.tidy(want) : home.home.favourites.find((f) => f.id === id);
    if (!kept) throw new Error('That is nothing that can be kept.');
    if (name) kept.name = String(name).slice(0, 60);
    const { fav, ...rest } = kept;
    const made = home.keep('favourites', { ...rest, ...(id ? { id } : {}), ...(Number.isInteger(place) ? { place } : {}) });
    if (want && look && want.now) look = { ...look, name: rest.name, fav: made };
    changed();
    return { id: made };
  },
  'favourite-remove'({ id }) {
    const gone = home.drop('favourites', id);
    if (look?.fav === id) delete look.fav;
    changed();
    return { gone };
  },
  'favourite-order': ({ ids }) => (home.order('favourites', (Array.isArray(ids) ? ids : []).map(String)), changed()),
  colours(c) {
    const id = home.keep('colours', home.palette(c));
    changed();
    return { id };
  },
  'colours-remove'({ id }) {
    const gone = home.drop('colours', id);
    changed();
    return { gone };
  },
  drawing({ id, ink, name, life, under, place }) {
    const was = home.home.drawings.find((d) => d.id === id);
    const drawn = typeof ink === 'string' ? ink : was?.ink;
    if (!drawn || Buffer.from(drawn, 'base64').length !== count * 4) throw new Error('That drawing is for another set of lights.');
    const made = home.keep('drawings', { ...(id ? { id } : {}), ink: drawn, count, name: String(name || was?.name || `Drawing ${home.home.drawings.length + 1}`).slice(0, 60), life: String(life || was?.life || 'still'), under: under === undefined ? was?.under ?? null : home.tidy(under), at: Date.now(), ...(Number.isInteger(place) ? { place } : {}) });
    if (look?.ink === drawn) look = { ...look, drawing: made, name: home.home.drawings.find((d) => d.id === made).name };
    changed();
    return { id: made };
  },
  'drawing-remove'({ id }) {
    const gone = home.drop('drawings', id);
    changed();
    return { gone };
  },
  timers(t) {
    if (t.zone || t.lat !== undefined) home.setPlace(t);
    home.setTimers(t);
    changed();
  },
  place(p) {
    home.setPlace(p);
    changed();
  },

  'scan-use'({ id }) {
    const saved = scans.load();
    scans.save({ ...saved, use: { ...saved.use, [count]: String(id) } });
    relayout();
  },
  'scan-rename'({ id, name }) {
    saveViews(loadViews().map((v) => (v.id === id ? { ...v, name: String(name || v.name).slice(0, 60) } : v)));
    layout = null;
  },
  // Where the lights are watched from (yaw, radians), which way is up (lean, degrees), and whether
  // they are looked down on (above).
  'scan-stand'({ id, yaw, lean, above }) {
    if (typeof above === 'boolean') {
      home.home.above[id] = above;
      home.changed();
    }
    if (Number.isFinite(yaw)) {
      home.home.front[id] = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      home.changed();
    }
    if (Number.isFinite(lean)) scans.save({ ...scans.load(), views: loadViews().map((v) => (v.id === id ? { ...v, pose: { ...v.pose, roll: Math.max(-180, Math.min(180, lean)) } } : v)) });
    relayout();
  },
  'scan-remove'({ id }) {
    const views = loadViews();
    const at = views.findIndex((v) => v.id === id);
    if (at < 0) throw new Error('That scan is not here any more.');
    gone.set(id, { view: views[at], at });
    saveViews(views.filter((v) => v.id !== id));
  },
  'scan-restore'({ id }) {
    const back = gone.get(id);
    if (!back) throw new Error('That scan is not here any more.');
    gone.delete(id);
    saveViews(loadViews().toSpliced(back.at, 0, back.view));
  },
};
// Those that change what the lights show, and so must wait while another phone scans them.
const LIGHTS_ACTS = new Set(['play', 'tweak', 'power', 'back', 'next', 'round', 'touch', 'listen', 'carry-on', 'sleep'].map((k) => ACTS[k]));

function simply(what, value) {
  if (busyWith() === 'scan') return 'The lights are being scanned';
  const who = { by: 'address', key: null };
  const plain = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const dim = (v) => {
    now.brightness = share(v, now.brightness);
    ACTS.tweak({ brightness: now.brightness }, who);
    return `Brightness ${Math.round(now.brightness * 100)}%`;
  };
  if (what === 'on' || what === 'off' || what === 'toggle') {
    ACTS.power({ on: what === 'toggle' ? undefined : what === 'on' });
    return isOn() ? `On: ${look?.name || 'plain light'}` : 'Off';
  }
  if (what === 'next' || what === 'back') return (ACTS[what]({}, who), look?.name || 'Nothing');
  if (what === 'brightness') return dim(Number(value) / 100);
  if (what === 'dim') return dim(Math.max(0.01, now.brightness * 0.5));
  if (what === 'bright') return dim(Math.max(0.02, now.brightness * 2));
  if (what === 'sleep') return (ACTS.sleep({ minutes: Number(value) }), sleep ? `Off in ${value} minutes` : 'Staying on');
  if (what === 'favourites') return (ACTS.round({ of: 'favourites', every: Number(value) || home.home.round.every }, who), 'Playing your favourites');
  if (what === 'play' && value) {
    const want = plain(value);
    const all = [...home.home.favourites.map((f) => ({ ...f, fav: f.id })), ...PATTERNS.map((p) => lookOf(p))];
    const hit = all.find((l) => plain(l.name) === want) || all.find((l) => plain(l.name).startsWith(want)) || all.find((l) => plain(l.name).includes(want));
    if (!hit) return `There is no pattern called ${value}`;
    ACTS.play({ look: hit }, who);
    return `Playing ${hit.name}`;
  }
  return null;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = `${req.method} ${url.pathname}`;
  if (req.method !== 'GET' && req.method !== 'HEAD' && fromElsewhere(req)) return json(res, 403, { error: 'only the lights\' own pages may change anything' });

  if (route === 'GET /api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    emit(res, 'config', { count, strings });
    emit(res, 'frame', frame.toString('base64'));
    emit(res, 'now', nowForPhones());
    listeners.add(res);
    settle();
    req.on('close', () => {
      listeners.delete(res);
      settle();
    });
    return;
  }

  if (route === 'GET /api/config') return json(res, 200, { count, strings });
  if (route === 'GET /api/health') return json(res, 200, health());

  // How evenly frames have been arriving from whoever is driving, for chasing choppy lights:
  // the gaps between the last few hundred, in milliseconds.
  if (route === 'GET /api/pace') {
    const sum = (times) => {
      const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0 && g < 2000).sort((a, b) => a - b);
      const at = (q) => Math.round(gaps[Math.min(gaps.length - 1, Math.floor(q * gaps.length))] || 0);
      return { frames: gaps.length, median: at(0.5), slow10: at(0.9), slow1: at(0.99), worst: at(1), over60: gaps.filter((g) => g > 60).length };
    };
    return json(res, 200, { made: sum([...pace.made].sort((a, b) => a - b)), arrived: sum(pace.arrived), shown: sum(pace.shown) });
  }

  if (route === 'POST /api/config') {
    const body = JSON.parse(await readBody(req, 1e4));
    // With real lights attached, their number is fixed; the simulator just shows what it can.
    if (wled) return json(res, 409, { error: 'the number of lights is set by the real lights', count, strings });
    const n = Number(body.count);
    if (!Number.isInteger(n) || n < 2 || n > 2048) return json(res, 400, { error: 'count must be 2-2048' });
    let list = Array.isArray(body.strings) ? body.strings.map(Number) : [n];
    if (!list.every((v) => Number.isInteger(v) && v > 0) || list.reduce((a, b) => a + b, 0) !== n) list = [n];
    if (n !== count || list.join() !== strings.join()) setLayout(n, list);
    return json(res, 200, { count, strings });
  }

  if (route === 'POST /api/frame') {
    const body = await readBody(req, 1e5);
    if (body.length !== count * 3) {
      return json(res, 400, { error: `expected ${count * 3} bytes, got ${body.length}`, count });
    }
    // Only one device drives the lights at a time. A device takes over when its user changes
    // something or starts a scan ("x-take"); the others are told to stand down, and follow.
    // A driver that has sent nothing for a while has gone away, and anyone may step in.
    const client = req.headers['x-client'] || 'unknown';
    if (mustWait(client)) return json(res, 423, { error: 'another device is scanning the lights', busy: 'scan' });
    // (While an effect is playing here its phone may be asleep, and is still the one driving.)
    if (req.headers['x-take'] || !driver || (!player.playing && Date.now() - driverSeen > 10000)) driver = client;
    if (client !== driver) return json(res, 423, { error: 'another device is driving the lights' });
    driverSeen = Date.now();
    stir();
    // Frames that say when they were made are pictures for people: a drawing, black for "Off", or
    // music. The rest are flashes for the camera.
    const made = Number(req.headers['x-t']);
    const timed = req.headers['x-t'] !== undefined && Number.isFinite(made);
    if (player.playing) {
      // A frame sent before the phone asked for an effect to be played here: too late. (Each
      // thing a page sends is numbered, "x-n", by a count of its own.)
      if ((req.headers['x-key'] || null) === now.key && Number(req.headers['x-n']) < playN) {
        res.writeHead(204);
        res.end();
        return;
      }
      player.stop(); // the phone is drawing the frames itself again
    }
    if (!timed && (lastPlay.body || now.picture)) beforeScan = toRemember();
    lastPlay.body = null;
    ears = null;
    awake();
    live = { kind: !timed ? 'scan' : req.headers['x-kind'] === 'music' ? 'music' : 'picture', at: Date.now(), by: client };
    if (timed) {
      // It comes at full brightness, and says how bright it should be.
      now.brightness = share(req.headers['x-brightness'], 1);
      now.picture = body;
      // (A drawing made on an older page has no name. Black is its way of saying "Off".)
      if (live.kind === 'picture' && body.some((v) => v)) olderChose(home.tidy({ name: 'A drawing', effect: BLANK.id, ink: Buffer.from(Array.from({ length: count }, (_, i) => [...body.subarray(i * 3, i * 3 + 3), body[i * 3] || body[i * 3 + 1] || body[i * 3 + 2] ? 255 : 0]).flat()).toString('base64') }));
      later(dimmed(body), made, client);
    } else {
      now.picture = null;
      clearBeat();
      setFrame(body);
    }
    changed(client, req.headers['x-key'] || null);
    res.writeHead(204);
    res.end();
    return;
  }

  // Play an effect here instead of having the phone send every frame: see player.js.
  if (route === 'GET /api/play') return json(res, 200, { key: player.key, driver, resting: !lightsOn });
  if (route === 'GET /api/playing') return json(res, 200, player.now || {});
  if (route === 'POST /api/play') {
    const body = JSON.parse(await readBody(req, 8e6));
    const client = req.headers['x-client'] || 'unknown';
    if (mustWait(client)) return json(res, 423, { error: 'another device is scanning the lights', busy: 'scan' });
    if (req.headers['x-take'] || !driver || (!player.playing && Date.now() - driverSeen > 10000)) driver = client;
    if (client !== driver) return json(res, 423, { error: 'another device is driving the lights' });
    driverSeen = Date.now();
    stir();
    try {
      clearBeat();
      playN = Number(req.headers['x-n']) || 0;
      const made = player.set(body, count);
      if (made.need?.length) return json(res, 200, made);
      rememberPlay(body);
      live = null;
      ears = null;
      now.picture = null;
      now.brightness = share(body.brightness, 1);
      olderChose(lookFrom(body));
      awake();
      changed(client, body.key ?? null);
      return json(res, 200, { ...made, rev: now.rev });
    } catch (err) {
      return json(res, 400, { error: err.message, count });
    }
  }

  // Change how the lights are, whoever chose what is playing: any of { brightness, palette, speed,
  // size, brush }. Only what is named is changed, so a phone that has been asleep cannot bring
  // back old settings along with it.
  if (route === 'POST /api/adjust') {
    const body = JSON.parse(await readBody(req, 1e4)) || {};
    if (mustWait(req.headers['x-client'] || 'unknown')) return json(res, 423, { error: 'another device is scanning the lights', busy: 'scan' });
    stir();
    const some = {};
    for (const k of ['palette', 'brush']) if (typeof body[k] === 'string') some[k] = body[k].slice(0, 40);
    for (const k of ['speed', 'size']) if (Number(body[k]) > 0 && Number(body[k]) < 100) some[k] = Number(body[k]);
    now.brightness = share(body.brightness, now.brightness);
    if (look) look = home.tidy({ ...look, ...some }) || look;
    if (player.playing) {
      player.adjust({ ...some, brightness: now.brightness });
      if (lastPlay.body) lastPlay.body = { ...lastPlay.body, settings: { ...lastPlay.body.settings, ...some }, brightness: now.brightness };
    } else if (now.picture) showPicture(now.picture);
    changed();
    return json(res, 200, { rev: now.rev });
  }
  if (route === 'GET /api/state') return json(res, 200, stateNow());

  // Saved viewpoints: each is one calibration (where every light sits in the camera picture)
  // taken from one spot, with a name.
  if (route === 'GET /api/views') return json(res, 200, loadViews());

  if (route === 'POST /api/views') {
    const body = JSON.parse(await readBody(req, 8e6));
    const views = loadViews();
    const view = {
      id: body.id || crypto.randomBytes(6).toString('hex'),
      name: String(body.name || 'Viewpoint').slice(0, 60),
      count: body.count, aspect: body.aspect, points: body.points, pose: body.pose,
      frames: body.frames, // from a walk-around scan: the lights as seen from other spots along the walk
      more: body.more, // and from many in-between spots, used to refine the 3D map
      solved: body.solved, // from the new scan: the lights' places as it worked them out
      at: Number(body.at) || (body.id ? undefined : Date.now()), // when it was made
    };
    const at = views.findIndex((v) => v.id === view.id);
    if (at >= 0) views[at] = view;
    else views.push(view);
    saveViews(views);
    return json(res, 200, { id: view.id });
  }

  if (route === 'POST /api/views/rename') {
    const body = JSON.parse(await readBody(req, 1e4));
    const views = loadViews();
    const view = views.find((v) => v.id === body.id);
    if (!view) return json(res, 404, { error: 'no such viewpoint' });
    view.name = String(body.name || view.name).slice(0, 60);
    saveViews(views);
    return json(res, 200, { ok: true });
  }

  if (route === 'POST /api/views/delete') {
    const body = JSON.parse(await readBody(req, 1e4));
    saveViews(loadViews().filter((v) => v.id !== body.id));
    return json(res, 200, { ok: true });
  }

  // Which map the lights are using: one whole scan, or the separate viewpoints together. Kept
  // here, by number of lights, so every phone and page agrees.
  if (route === 'GET /api/use') return json(res, 200, scans.load().use || {});

  if (route === 'POST /api/use') {
    const body = JSON.parse(await readBody(req, 1e4));
    const saved = scans.load();
    saved.use = { ...saved.use, [String(body.count)]: body.map ? String(body.map).slice(0, 60) : undefined };
    scans.save(saved);
    relayout();
    return json(res, 200, { ok: true });
  }

  // ---- the new app (public/new) ----

  if (route === 'GET /api/now') return json(res, 200, nowForPhones());
  if (route === 'GET /api/layout') return json(res, 200, layoutForPhones());
  if (route === 'GET /api/home') return json(res, 200, { ...home.home, moments: home.moments() });
  if (route === 'GET /api/maps') return json(res, 200, mapsForPhones());
  if (req.method === 'POST' && url.pathname.startsWith('/api/home/')) {
    const what = url.pathname.slice('/api/home/'.length);
    const act = Object.hasOwn(ACTS, what) && ACTS[what];
    if (!act) return json(res, 404, { error: 'no such thing to do' });
    const raw = await readBody(req, 8e6);
    const body = raw.length ? JSON.parse(raw) : {};
    const who = { by: req.headers['x-client'] || 'unknown', key: req.headers['x-key'] || null };
    if (LIGHTS_ACTS.has(act) && mustWait(who.by)) return json(res, 423, { error: 'Another phone is scanning the lights.', busy: 'scan' });
    stir();
    const said = act(body || {}, who);
    return json(res, 200, { ok: true, ...said, now: nowForPhones() });
  }
  // What a phone hears, thirty times a second: 22 bytes, being level, bass, mid, treble, beat, whether
  // a beat has just landed, and the loudness of 16 bands from low to high.
  if (route === 'POST /api/heard') {
    const b = await readBody(req, 100);
    if (!ears || ears.by !== req.headers['x-client'] || b.length !== 22) return json(res, 409, { error: 'nobody is listening' });
    ears.at = Date.now();
    const v = Array.from(b, (n) => n / 255);
    player.hear({ level: v[0], bass: v[1], mid: v[2], treble: v[3], beat: v[4], hit: b[5] > 0, bands: v.slice(6) });
    res.writeHead(204);
    res.end();
    return;
  }

  // A copy of everything, to keep somewhere else, and to put back.
  if (route === 'GET /api/copy') {
    res.setHeader('Content-Disposition', `attachment; filename="smart-lights-${new Date().toISOString().slice(0, 10)}.json"`);
    return json(res, 200, { what: 'smart-lights copy', made: Date.now(), scans: scans.load(), home: home.home, letters: drawnLetters });
  }
  if (route === 'POST /api/copy') {
    const copy = JSON.parse(await readBody(req, 6e7));
    if (copy?.what !== 'smart-lights copy' || !Array.isArray(copy.scans?.views) || !Array.isArray(copy.home?.favourites)) return json(res, 400, { error: 'That file is not a copy of these lights.' });
    scans.save(copy.scans); // (how things were before is kept: see store.js)
    const { rev, key } = home.home;
    Object.assign(home.home, copy.home, { rev, key });
    home.changed();
    learnLetters(copy.letters);
    relayout();
    changed();
    return json(res, 200, { ok: true });
  }

  // Simple addresses, for a phone's shortcuts, a button on the wall, or a voice: /do/<key>/on, off,
  // toggle, next, back, dim, bright, brightness/40, sleep/30, play/<name of a favourite or pattern>.
  // The key keeps other web pages from guessing them.
  const asked = /^\/do\/([0-9a-f]+)\/([a-z]+)(?:\/(.+))?$/.exec(url.pathname);
  if (asked && (req.method === 'GET' || req.method === 'POST')) {
    const said = asked[1] === home.home.key ? (stir(), simply(asked[2], asked[3] && decodeURIComponent(asked[3]))) : null;
    res.writeHead(said ? 200 : 404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(said || 'No such address');
    return;
  }

  // A film of a scan, sent by the phone so a scan that went badly can be studied afterwards.
  const film = /^\/api\/recording\/(\d+\.(mp4|webm|json))$/.exec(url.pathname);
  const films = path.join(DATA, 'recordings');
  if (film && req.method === 'POST') {
    fs.mkdirSync(films, { recursive: true });
    const body = await readBody(req, 2e8);
    fs.writeFileSync(path.join(films, film[1]), body);
    console.log('[recording]', film[1], body.length, 'bytes');
    tidyRecordings(films);
    res.writeHead(204);
    res.end();
    return;
  }
  // Studying them means getting them off this machine: list them, fetch one, and remove it once
  // it has been fetched, so films of the room do not pile up here.
  if (route === 'GET /api/recordings') {
    let names = [];
    try {
      names = fs.readdirSync(films).filter((name) => /^\d+\.(mp4|webm|json)$/.test(name));
    } catch {}
    return json(res, 200, names.sort().map((name) => ({ name, bytes: fs.statSync(path.join(films, name)).size })));
  }
  if (film && req.method === 'GET') {
    const file = path.join(films, film[1]);
    if (!fs.existsSync(file)) return json(res, 404, { error: 'no such recording' });
    res.writeHead(200, {
      'Content-Type': film[2] === 'json' ? 'application/json' : `video/${film[2]}`,
      'Content-Length': fs.statSync(file).size,
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(file).pipe(res);
    return;
  }
  if (film && req.method === 'DELETE') {
    fs.rmSync(path.join(films, film[1]), { force: true });
    return json(res, 200, { ok: true });
  }

  // A capture of the room: photographs with the camera position of each (public/capture.js).
  const shot = req.method === 'POST' && /^\/api\/capture\/(\d+)\/(\d{4}\.jpg|transforms\.json|lights\.json)$/.exec(url.pathname);
  if (shot) {
    const dir = path.join(DATA, 'captures', shot[1], shot[2].endsWith('.jpg') ? 'images' : '');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, shot[2]), await readBody(req, 3e7));
    if (shot[2] === 'transforms.json') console.log('[capture]', path.join('captures', shot[1]));
    res.writeHead(204);
    res.end();
    return;
  }

  if (route === 'POST /api/log') {
    console.log('[calibration]', (await readBody(req, 1e4)).toString());
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== 'GET') {
    res.writeHead(405);
    res.end();
    return;
  }

  if (url.pathname === '/lab') {
    res.writeHead(302, { Location: '/?cam=sim' });
    res.end();
    return;
  }

  // /vendor/three/... is served from the installed three.js package, everything else from public/.
  const vendor = url.pathname.startsWith('/vendor/three/');
  const base = vendor ? THREE_DIR : PUBLIC;
  const rel = vendor ? url.pathname.slice('/vendor/three/'.length) : PAGES[url.pathname] || url.pathname.slice(1);
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base + path.sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  sendFile(res, file);
}

function listener(req, res) {
  handle(req, res).catch((err) => {
    if (!res.headersSent) json(res, 400, { error: err.message });
    else res.end();
  });
}

// ---- startup ----

function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
}

// Phones only allow camera access over https, so make a self-signed certificate once.
// In a container the addresses seen here are not the ones phones use, so CERT_NAMES lists those:
// the machine's address on the network, and any name it goes by ("192.168.1.20,nas.local").
const CERT_NAMES = (process.env.CERT_NAMES || '').split(',').map((s) => s.trim()).filter(Boolean);
const RENEW_DAYS = 30;
function loadCert(ips) {
  const keyFile = path.join(CERT_DIR, 'key.pem');
  const certFile = path.join(CERT_DIR, 'cert.pem');
  const namesFile = path.join(CERT_DIR, 'names.txt');
  // A certificate is made once and kept, so a phone is asked to accept it only once; a new one is
  // made only if the names asked for have changed, or this one is about to run out.
  let namesWere = '';
  let left = 0; // days
  try {
    namesWere = fs.readFileSync(namesFile, 'utf8');
    const cert = new crypto.X509Certificate(fs.readFileSync(certFile));
    if (cert.checkPrivateKey(crypto.createPrivateKey(fs.readFileSync(keyFile)))) left = (Date.parse(cert.validTo) - Date.now()) / 864e5;
  } catch {}
  if (!(left > RENEW_DAYS) || namesWere !== CERT_NAMES.join(',')) {
    fs.mkdirSync(CERT_DIR, { recursive: true });
    const named = CERT_NAMES.map((name) => `${net.isIP(name) ? 'IP' : 'DNS'}:${name}`);
    const san = [...new Set(['DNS:localhost', 'IP:127.0.0.1', ...ips.map((ip) => `IP:${ip}`), ...named])].join(',');
    try {
      execFileSync(
        'openssl',
        ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365',
          '-keyout', `${keyFile}.new`, '-out', `${certFile}.new`,
          '-subj', '/CN=smartlights', '-addext', `subjectAltName=${san}`],
        { stdio: 'ignore' },
      );
      fs.renameSync(`${keyFile}.new`, keyFile);
      fs.renameSync(`${certFile}.new`, certFile);
      fs.writeFileSync(namesFile, CERT_NAMES.join(','));
      if (left > 0 && left <= RENEW_DAYS) console.log('The https certificate was about to run out, so there is a new one: phones will ask once more whether to trust it.');
    } catch (err) {
      if (!(left > 0)) throw err;
      console.log(`The https certificate has ${Math.floor(left)} days left, and a new one could not be made (${err.message})`);
    }
  }
  return { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) };
}

setInterval(() => {
  for (const res of listeners) res.write(': ping\n\n');
}, 15000);

const ips = lanAddresses();

if (wled) {
  for (const t of wled.targets) {
    const last = t.count === Infinity ? 'the last' : t.start + t.count;
    console.log(`Real lights:      WLED at ${t.host}, lights ${t.start + 1} to ${last}`);
  }
  if (asked) console.log(`                  ${count} lights, as set in the controller${strings.length > 1 ? ` (strings of ${strings.join(', ')})` : ''}`);
  else if (askable) {
    console.log(`                  The controller did not answer, so assuming ${count} lights until it does. Check the address, or set LEDS=<number>.`);
  }
}

{
  const saved = readRemembered();
  // With the controller off, or slow to wake after a power cut, there is no asking it how many
  // lights there are: go by how many there were.
  if (askable && !asked && Number.isInteger(saved.count) && saved.count > 0 && Array.isArray(saved.strings)) {
    count = saved.count;
    strings = saved.strings;
  }
  if (!resume(saved)) frame = whole = dimmed(warmWhite(count));
  frame ??= Buffer.alloc(count * 3); // (an effect is playing: its first frame is a moment away)
  whole ??= frame;
  if (!player.playing) wled?.send(frame);
}
if (watching) knock();

// Asked to stop (as a container is, when it is stopped or replaced): write down what is playing
// first, so the next start carries on with it.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (saving) {
      try {
        replaceFile(PLAY_FILE, toRemember());
      } catch {}
    }
    process.exit(0);
  });
}

http.createServer(listener).listen(PORT, () => {
  console.log(`Simulator:        http://localhost:${PORT}/sim`);
  console.log(`All in one (lab): http://localhost:${PORT}/lab`);
});

try {
  const tls = https.createServer(loadCert(ips), listener);
  // (This may run for longer than a certificate lasts.)
  setInterval(() => {
    try {
      tls.setSecureContext(loadCert(ips));
    } catch (err) {
      console.log(`The https certificate could not be looked after (${err.message})`);
    }
  }, 864e5);
  tls.listen(TLS_PORT, () => {
    secure.on = true;
    for (const name of CERT_NAMES.length ? CERT_NAMES : ips) console.log(`Phone app:        https://${name}:${TLS_PORT}/`);
  });
} catch (err) {
  secure.why = err.message;
  console.log(`No https, so phones cannot use the camera (${err.message})`);
}
{
  const { saves, whyNot } = canSave();
  if (!saves) console.log(`NOTHING CAN BE SAVED: the data folder ${DATA} cannot be written to (${whyNot}). Scans and settings will be lost.`);
}
