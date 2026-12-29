// The new app: where one is (Now, Patterns, Create, Lights), the Now screen, and the clockwork that
// draws everything. The other screens each have a file of their own.
//
//   ?cam=sim          the simulator stands in for the camera, for trying the scan without a phone
//   ?replay=<name>    a scan goes through that recorded walk again (server: /api/recordings)

import { link } from './link.js';
import { $, clockTime, grabbable, h, icon, minutesTo, sheetOpen, still, toast } from './ui.js';
import { draw, modelOf, place, turnable } from './tree.js';
import { aboutOf, brightOf, cameFrom, clearTiles, drawTiles, dropFavourite, favourite, keepFavourite, markTiles, play, sliderOf, smallModel, tile } from './play.js';
import { openAdjust, tuneAdjust } from './adjust.js';
import { drawCreate, leaveCreate, openCreate, tuneCreate } from './create.js';
import { pretend } from './music.js';
import { openLights, tuneLights } from './lights.js';
import { openPatterns, tunePatterns } from './patterns.js';
import { arrangeFavourites, openEvening, tuneEvening, zoneHere } from './evening.js';
import { bringOver } from './older.js';

const app = $('#app');
const tree = $('#tree');
let model = null; // the lights as the large picture needs them
let shown = null; // what the picture shows, a little behind what the lights do, so that it moves smoothly
const rest = 0.35; // the way the tree is turned when nobody has turned it

// ---- places ----

let now = 'now';
const wide = matchMedia('(min-width: 900px)');
export const placeNow = () => now;
export function go(to, { quiet = false } = {}) {
  if (to !== now && now === 'create') leaveCreate();
  now = to;
  app.dataset.place = to;
  // (On a wide screen the tree is always there, and Now shows the patterns beside it.)
  const shows = to === 'now' && wide.matches ? 'patterns' : to;
  for (const id of ['patterns', 'create', 'lights']) $(`#${id}`).hidden = id !== shows;
  for (const b of document.querySelectorAll('nav button')) b.dataset.go === shows ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  if (shows === 'patterns') openPatterns();
  if (shows === 'create') openCreate();
  if (shows === 'lights') openLights();
  if (!quiet) history.replaceState(null, '', `${location.pathname}${location.search}${to === 'now' ? '' : `#${to}`}`);
  markTiles(link.now?.look);
}
for (const b of document.querySelectorAll('nav button')) b.onclick = () => go(b.dataset.go);
wide.onchange = () => go(now, { quiet: true });
const fromAddress = () => (['patterns', 'create', 'lights'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'now');
addEventListener('hashchange', () => go(fromAddress(), { quiet: true }));

// ---- the Now screen ----

$('#gear').append(icon('gear'));
$('#back').append(icon('back'));
$('#heart').append(icon('heart'));
$('#gear').onclick = () => go('lights');
$('#mini-open').onclick = () => go('now');
$('#open-adjust').onclick = $('#mini-adjust').onclick = () => openAdjust();
$('#evening').onclick = () => openEvening();
$('#back').onclick = () => link.do('back').catch(() => {});

export const power = (on = !link.now?.on) => {
  if (!link.now) return;
  link.now = { ...link.now, on }; // (shown at once; the server's word follows)
  show();
  link.do('power', { on }).catch(() => {});
};
$('#on').onclick = $('#mini-on').onclick = () => power();

const bright = $('#bright');
grabbable(bright);
let brightHeld = 0;
const fillBright = () => {
  bright.style.setProperty('--v', `${bright.value}%`);
  bright.setAttribute('aria-valuetext', bright.value < 1 ? 'night light' : `${Math.round(bright.value)}%`);
};
bright.addEventListener('input', () => {
  brightHeld = Date.now() + 900;
  fillBright();
  link.soon('tweak', { brightness: brightOf(Number(bright.value)) });
  if (!link.now?.on) power(true);
});

$('#heart').onclick = () => {
  const { look } = link.now || {};
  if (!look) return;
  const f = favourite(look);
  if (f) dropFavourite(f);
  else keepFavourite(look);
};

const turn = turnable(tree, {
  yaw: rest,
  // Touch the lights, and the real ones answer; with them off, that turns them on.
  ontap(x, y) {
    if (!link.now || !model) return;
    if (!link.now.on) return power(true);
    const spot = place(model, tree.clientWidth, tree.clientHeight, turn.yaw + sway).filter((p) => p.near > 0.35).map((p) => [Math.hypot(p.x - x, p.y - y), p.i]).sort((a, b) => a[0] - b[0])[0];
    if (spot && spot[0] < 70) link.do('touch', { at: [...link.layout.pos.subarray(spot[1] * 3, spot[1] * 3 + 3)], colour: [255, 236, 205] }, { quiet: true }).catch(() => {});
  },
});

// What to say under the name: whatever matters most just now.
function lineNow({ look, on, lights, busy, round, sleepAt, listening }) {
  if (!link.reach) return 'Looking for the lights…';
  if (busy === 'scan') return 'A phone is scanning the lights';
  if (lights === 'off') return 'They are switched off at the wall, or off the network';
  if (!on) return 'Touch the tree to turn them on';
  if (listening) return 'Following the music';
  if (sleepAt) return `Going off ${minutesTo(sleepAt - link.skew)}`;
  if (round) return `Taking turns, the next ${minutesTo(round.nextAt - link.skew)}`;
  return aboutOf(look);
}

export function show() {
  const n = link.now;
  if (!n) return;
  const { look, on } = n;
  const name = on ? look?.name || 'Plain light' : 'Off';
  const line = lineNow(n);
  if ($('#name').textContent !== name) $('#name').textContent = name;
  $('#mini-name').textContent = name;
  $('#line').textContent = $('#mini-line').textContent = line;
  $('#line').classList.toggle('warn', !link.reach || n.lights === 'off');
  app.classList.toggle('off', !on);
  for (const b of [$('#on'), $('#mini-on')]) {
    b.textContent = on ? 'On' : 'Off';
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? 'The lights are on. Turn them off.' : 'The lights are off. Turn them on.');
  }
  if (Date.now() > brightHeld) {
    bright.value = sliderOf(n.brightness);
    fillBright();
  }
  const f = on && favourite(look);
  $('#heart').setAttribute('aria-pressed', String(!!f));
  $('#heart').setAttribute('aria-label', f ? 'A favourite. Take it out.' : 'Make this a favourite');
  $('#heart').hidden = !on || !look;
  $('#back').hidden = !n.back || !on;
  const plays = on && look && look.effect !== 'blank';
  $('#open-adjust').hidden = $('#mini-adjust').hidden = !plays;
  // The corner: going off by itself, if that is near.
  const off = n.sleepAt ?? (n.timers.off && n.timers.off - n.clock < 5 * 36e5 && on ? n.timers.off : null);
  const label = !on && n.timers.on ? `On at ${clockTime(n.timers.on)}` : off ? `Off at ${clockTime(off)}` : n.round && on ? 'Taking turns' : '';
  $('#evening').replaceChildren(icon('moon'), ...(label ? [label] : []));
  $('#evening').setAttribute('aria-label', label ? `${label}. Timers and turns.` : 'Timers, and favourites taking turns');
  markTiles(on ? look : null);
}

let stripShows = '';
function showFavourites() {
  // (News of the household comes with every stroke of a drawing: only a change to these matters here.)
  const now = JSON.stringify([link.home?.favourites, link.home?.drawings.filter((d) => link.home.favourites.some((f) => f.drawing === d.id)).map((d) => d.at)]);
  if (now === stripShows) return;
  stripShows = now;
  const strip = $('#favs');
  clearTiles(strip);
  const list = link.home?.favourites || [];
  strip.append(...list.map((f) => tile({ ...f, fav: f.id }, (look) => play(look))));
  strip.append(h('button', { class: 'tile', 'aria-label': 'Arrange favourites', onclick: () => arrangeFavourites() }, h('span', { class: 'arrange' }, icon('grip')), h('span', {}, 'Arrange')));
  markTiles(link.now?.on ? link.now.look : null);
}

function showNotice() {
  const n = link.now;
  const box = $('#notice');
  const mine = localStorage.getItem('notice-read');
  if (link.layout?.guess) box.replaceChildren(h('button', { class: 'pill small', onclick: () => go('lights') }, 'Scan the lights to fit your tree'));
  else if (n?.notice && String(n.noticeAt) !== mine) box.replaceChildren(h('button', { class: 'pill small warn', onclick: () => (localStorage.setItem('notice-read', n.noticeAt), toast(n.notice, null, null, 14), showNotice()) }, 'About your scans'));
  else if (lyingOver()) box.replaceChildren(h('button', { class: 'pill small warn', onclick: standUp }, `Leaning ${Math.abs(Math.round(link.layout.lean))}°. Stand it up`));
  else box.replaceChildren();
}

// A scan knows which way is up, from the phone. So one that is leant far over was most likely
// knocked: the older app's Turn slider keeps whatever it is let go at. Undo says it was meant.
const lyingOver = () => {
  const l = link.layout;
  return !!l?.map && !l.flat && Math.abs(l.lean || 0) >= 25 && localStorage.getItem('lean-meant') !== `${l.map.id} ${l.lean}`;
};
async function standUp() {
  const { map: { id }, lean } = link.layout;
  if (!(await link.do('scan-stand', { id, lean: 0 }).catch(() => null))) return;
  toast('It stands straight again.', 'Undo', () => {
    localStorage.setItem('lean-meant', `${id} ${lean}`);
    link.do('scan-stand', { id, lean }).catch(() => {});
  }, 10);
}

// ---- news from the server ----

let first = true;
let toldZone = false;
link.on('now', () => {
  show();
  showNotice();
  tuneAdjust();
  tuneCreate();
  tuneEvening();
  tunePatterns();
  if (now === 'lights') tuneLights();
  if (first) {
    first = false;
    go(fromAddress(), { quiet: true });
    bringOver();
  }
});
link.on('home', () => {
  // (The server may be in a box that thinks it is in Greenwich: dusk goes by the first phone's clock.)
  if (!link.home.place && !toldZone) ((toldZone = true), link.do('place', { zone: zoneHere() }, { quiet: true }).catch(() => {}));
  showFavourites();
  show();
  tunePatterns(true);
  tuneAdjust(true);
  tuneCreate(true);
  tuneEvening();
  if (now === 'lights') tuneLights(true);
});
link.on('layout', (l) => {
  model = modelOf(l, still.matches ? 900 : 1700);
  shown = null;
  showNotice();
  if (now === 'lights') openLights(); // (another scan is in use, or another number of lights)
});
link.on('reach', show);
link.on('trouble', (text) => toast(text));
setInterval(show, 15000); // ("in 4 min" goes on by itself)

// ---- the clockwork ----

let last = 0;
let sway = 0;
let airAt = 0;
function tick(t) {
  requestAnimationFrame(tick);
  if (t - last < (turn.held ? 12 : 26)) return;
  if (document.getElementById('scan')) return void (last = t); // (all of the phone's time is for its camera)
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  turn.coast(dt);
  const f = link.frame;
  if (f && link.layout && f.length === link.layout.n * 3) {
    if (shown?.length !== f.length) shown = Float32Array.from(f);
    const k = 1 - 0.0000002 ** (dt); // (two thirds of the way there in a fifteenth of a second)
    for (let i = 0; i < f.length; i++) shown[i] += (f[i] - shown[i]) * k;
  }
  // Seen in a dark room, dimmed lights are far from dark: on the screen they are lifted.
  const gain = 1 / Math.max(0.02, link.now?.brightness ?? 1) ** 0.62;
  sway += ((still.matches || turn.held || t - turn.touchedAt < 2500 ? 0 : Math.sin(t / 5400) * 0.2) - sway) * Math.min(1, dt * 0.8);
  if (app.contains(tree) && tree.offsetParent) {
    draw(tree, model, shown, { yaw: turn.yaw + sway, gain });
    if (t - airAt > 220 && shown) {
      airAt = t;
      const mean = [0, 0, 0];
      for (let i = 0; i < shown.length; i += 3) for (let c = 0; c < 3; c++) mean[c] += shown[i + c];
      const top = Math.max(1, ...mean) / shown.length * 3;
      const lift = Math.min(150, (top * gain) ** 0.6 * 9) / top;
      $('#now').style.setProperty('--air', mean.map((v) => Math.round((v / shown.length) * 3 * lift)).join(' '));
    }
  }
  if ($('#mini').offsetParent) draw($('#mini-tree'), smallModel(), shown, { yaw: rest, gain });
  drawCreate(t, dt);
  drawTiles(t, pretend);
}
requestAnimationFrame(tick);

// ---- a keyboard ----
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || sheetOpen()) return;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') (e.preventDefault(), power());
  else if (e.key === 'ArrowLeft') link.do('back').catch(() => {});
  else if (e.key === 'ArrowRight') link.do('next').catch(() => {});
});

export { cameFrom };
