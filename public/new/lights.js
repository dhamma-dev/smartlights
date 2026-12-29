// Behind the gear: the scans, what happens by itself, the simple addresses, and how the thing is
// doing. Most days nobody opens it.

import { timerRows, zoneHere } from './evening.js';
import { get, link } from './link.js';
import { openScan } from './scan.js';
import { openStand } from './stand.js';
import { $, h, icon, plural, sheet, toast } from './ui.js';

const root = $('#lights');
let built = null;
let maps = [];
let health = null;

export function openLights() {
  if (!built) build();
  load();
  tuneLights(true);
}
async function load() {
  [maps, health] = await Promise.all([get('/api/maps').catch(() => maps), get('/api/health').catch(() => null)]);
  tuneLights(true);
}

const when = (t) => {
  if (!t) return '';
  const d = new Date(t);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : d.toLocaleDateString([], { day: 'numeric', month: 'long', ...(days > 300 ? { year: 'numeric' } : {}) });
};
const found = (m) => (m.located === null ? `${plural(m.views, 'viewpoint')}, made the older way` : m.flat ? `${m.located} of ${link.now?.count} found, from one spot` : m.located === link.now?.count ? `all ${m.located} found` : `${m.located} of ${link.now?.count} found`);
const newestFirst = (list) => [...list].sort((a, b) => (a.located === null) - (b.located === null) || (b.at || 0) - (a.at || 0) || maps.indexOf(b) - maps.indexOf(a));

function build() {
  built = { scans: h('ul', { class: 'rows' }), about: h('p', { class: 'quiet gap' }), timers: timerRows(), dusk: h('div'), ways: h('ul', { class: 'rows' }), state: h('ul', { class: 'rows' }), scan: h('button', { class: 'big solid', onclick: openScan }, 'Scan the lights') };
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => putBack(file) });
  root.append(h('div', { class: 'scroller' },
    h('h1', { style: { margin: '6px 0 18px' } }, 'Lights'), built.scan, built.about,
    h('h3', {}, 'Scans'), built.scans,
    h('h3', {}, 'By themselves'), built.timers, built.dusk,
    h('h3', {}, 'From elsewhere'), built.ways, h('p', { class: 'quiet gap' }, 'Opening one of these addresses does what it says: from the Shortcuts app on a phone (and so by voice), a button on the wall, or anything on the home network. Whoever has the address can use it.'),
    h('h3', {}, 'How it is doing'), built.state,
    h('h3', {}, 'Keep a copy'), h('div', { class: 'row' },
      h('a', { class: 'big link', href: '/api/copy', download: '' }, 'Save a copy'), h('button', { class: 'big', onclick: () => file.click() }, 'Put one back')), file,
    h('p', { class: 'quiet gap' }, 'Scans, favourites, colours, drawings and timers, in one file.'),
    h('p', { class: 'gap' }, h('a', { href: '/' }, 'Open the older app'))));
}

async function putBack(file) {
  const f = file.files[0];
  file.value = '';
  if (!f) return;
  const text = await f.text();
  let copy = null;
  try {
    copy = JSON.parse(text);
  } catch {}
  if (copy?.what !== 'smart-lights copy') return toast('That file is not a copy of these lights.');
  const made = sheet({ title: 'Put this copy back?', body: [
    h('p', {}, `It was made ${when(copy.made)}, and holds ${plural(copy.scans?.views?.length || 0, 'scan')} and ${plural(copy.home?.favourites?.length || 0, 'favourite')}. It takes the place of the scans, favourites, colours, drawings and timers there are now.`),
    h('button', { class: 'big solid gap', onclick: async () => {
      const res = await fetch('/api/copy', { method: 'POST', body: text }).catch(() => null);
      made.close();
      toast(res?.ok ? 'The copy is back in place.' : (await res?.json().catch(() => null))?.error || 'That did not work.');
      load();
    } }, 'Put it back')] });
}

// ---- one scan ----

function openMap(m) {
  const name = h('input', { class: 'box', maxlength: '60', 'aria-label': 'Name of this scan', onchange: () => name.value.trim() && link.do('scan-rename', { id: m.id, name: name.value.trim() }).then(load).catch(() => {}) });
  name.value = m.name;
  const closest = maps.filter((o) => o.apart !== null && !o.flat).sort((a, b) => a.apart - b.apart)[0];
  const older = m.views > 1; // (several photos together, from the way it was done before)
  const row = (label, about, run, solid) => h('li', {}, h('button', { class: 'what', onclick: run }, h('b', {}, label), about ? h('small', {}, about) : null), solid || null);
  const made = sheet({ title: m.name, body: [
    older ? null : name,
    h('p', { class: 'quiet gap' }, [`${found(m)}${m.at ? `, ${when(m.at)}` : ''}${m.seconds && !m.still ? `, a walk of ${Math.round(m.seconds)} seconds` : ''}.`,
      m.apart !== null ? `Its lights typically lie ${(m.apart * 100).toFixed(1)}% of the tree’s height from where the other scans put them${closest && closest !== m ? ` (closest is “${closest.name}”, at ${(closest.apart * 100).toFixed(1)}%)` : ', the closest of them all'}.` : '',
      m.moved ? 'The lights lay differently from every other scan here, so there is nothing to compare it with.' : '',
      m.lean && m.flat ? `It is turned ${Math.abs(Math.round(m.lean))}° to the ${m.lean > 0 ? 'left' : 'right'}.` : m.lean ? `It is set to lean ${Math.abs(Math.round(m.lean))}° to the ${m.lean > 0 ? 'left' : 'right'}.` : ''].filter(Boolean).join(' ')),
    h('ul', { class: 'rows gap' },
      m.inUse ? h('li', {}, h('span', { class: 'what' }, h('b', {}, 'In use')), icon('check')) : row('Use this scan', 'Every pattern goes by it from then on', () => link.do('scan-use', { id: m.id }).then(() => (made.close(), load(), toast(`The lights go by “${m.name}” now.`))).catch(() => {})),
      m.inUse ? (m.flat || m.above ? row('Which way is up', 'Turn it round to lie as you see it', () => openStand()) : row('Where you watch from, and which way is up', 'Turn it to face you, or stand it straight', () => openStand())) : null,
      m.inUse && !m.flat && m.located !== null ? row(m.above ? 'They hang upright' : 'They are lying down', m.above ? 'Shown from above now. Change to seen from the front' : 'On a floor or a table. Change to seen from above', () => link.do('scan-stand', { id: m.id, above: !m.above }).then(() => (made.close(), load(), toast(m.above ? 'Seen from the front now.' : 'Seen from above now.', 'Undo', () => link.do('scan-stand', { id: m.id, above: m.above }).then(load).catch(() => {})))).catch(() => {})) : null,
      older ? null : row('Remove', m.inUse ? 'The newest of the others takes its place' : 'It can be put back straight after', async () => {
        const back = m.inUse;
        if (!(await link.do('scan-remove', { id: m.id }).catch(() => null))) return;
        const next = back && newestFirst(maps.filter((o) => o.id !== m.id)).sort((a, b) => a.flat - b.flat)[0];
        if (next) await link.do('scan-use', { id: next.id }).catch(() => {});
        made.close();
        load();
        toast(`“${m.name}” removed.`, 'Undo', async () => {
          await link.do('scan-restore', { id: m.id }).catch(() => {});
          if (back) await link.do('scan-use', { id: m.id }).catch(() => {});
          load();
        }, 12);
      }))] });
}

// ---- the page, as things are ----

const copyable = (text) => h('button', { class: 'pill', onclick: async (e) => {
  try {
    await navigator.clipboard.writeText(text);
    e.target.textContent = 'Copied';
  } catch {
    getSelection().selectAllChildren(e.target.closest('li').querySelector('code'));
    e.target.textContent = 'Selected';
  }
  setTimeout(() => (e.target.textContent = 'Copy'), 1600);
} }, 'Copy');

let showing = '';
export function tuneLights(all) {
  if (!built || !link.now || !link.home) return;
  built.timers.fill();
  const n = link.now;
  const state = JSON.stringify([n.lights, n.count, n.timers.zone, n.timers.placed, health, n.reach]);
  if (!all && state === showing) return;
  showing = state;

  const inUse = maps.find((m) => m.inUse);
  built.scan.textContent = maps.length ? 'Scan again' : 'Scan the lights';
  built.scan.classList.toggle('solid', !maps.length);
  built.about.textContent = !maps.length ? 'Not scanned yet, so the patterns play on a made-up tree. A scan takes a minute or two: walk round the lights with the phone, and it learns where each one is.'
    : inUse ? `The lights go by “${inUse.name}”. Scan again whenever they are moved.` : '';
  // The one in use, then the newest; those from the way it was done before at the end.
  const order = newestFirst(maps).sort((a, b) => !!b.inUse - !!a.inUse);
  const few = built.allScans || order.length < 6 ? order : order.slice(0, 4);
  built.scans.replaceChildren(...few.map((m) => h('li', {}, h('button', { class: 'what', onclick: () => openMap(m) }, h('b', {}, m.name), h('small', {}, [found(m), when(m.at)].filter(Boolean).join(', '))), m.inUse ? h('em', { class: 'use' }, 'In use') : null)),
    ...(few.length < order.length ? [h('li', {}, h('button', { class: 'what', onclick: () => ((built.allScans = true), tuneLights(true)) }, `Show all ${order.length}`))] : []), ...(order.length ? [] : [h('li', { class: 'quiet' }, 'None yet')]));

  const exact = n.timers.placed === 'exact' || link.home.place?.exact;
  const where = n.timers.zone || link.home.place?.zone;
  built.dusk.replaceChildren(h('p', { class: 'quiet gap' }, `Dusk is worked out ${exact ? 'for where you are, to within a few kilometres' : `for ${(where || zoneHere()).split('/').pop().replaceAll('_', ' ')}`}. `,
    !exact && window.isSecureContext && navigator.geolocation ? h('button', { class: 'words', onclick: (e) => {
      e.target.disabled = true;
      navigator.geolocation.getCurrentPosition(({ coords }) => link.do('place', { zone: zoneHere(), lat: Math.round(coords.latitude * 10) / 10, lon: Math.round(coords.longitude * 10) / 10, exact: true }).then(() => tuneLights(true)).catch(() => {}),
        () => ((e.target.disabled = false), toast('The phone would not say where it is.')), { maximumAge: 36e5, timeout: 15000 });
    } }, 'Use this phone’s position') : ''));

  const base = `${location.origin}/do/${link.home.key}`;
  built.ways.replaceChildren(...[['On', 'on'], ['Off', 'off'], ['On or off', 'toggle'], ['Next pattern', 'next'], ['Brightness, 0 to 100', 'brightness/40'], ['Off in half an hour', 'sleep/30'], ['Favourites in turn, minutes each', 'favourites/5'], ['Play by name', `play/${encodeURIComponent((link.home.favourites[0]?.name || 'fire').toLowerCase())}`]]
    .map(([name, path]) => h('li', {}, h('span', { class: 'what' }, h('b', {}, name), h('code', {}, `${base}/${path}`)), copyable(`${base}/${path}`))));

  const lights = { on: ['Connected', 'The controller answers'], off: ['No answer from the lights', 'Switched off at the wall, or off the network. They pick up by themselves when they are back.'], simulated: ['Pretend lights', 'No controller is set up; patterns play on the screen only'] }[n.lights];
  built.state.replaceChildren(
    h('li', {}, h('span', { class: 'what' }, h('b', { class: n.lights === 'off' ? 'warn' : '' }, lights[0]), h('small', {}, lights[1]))),
    h('li', {}, h('span', { class: 'what' }, h('b', {}, plural(n.count, 'light')), h('small', {}, n.strings?.length > 1 ? `In ${n.strings.length} strings: ${n.strings.join(', ')}` : 'On one string')), n.lights === 'simulated' ? h('button', { class: 'pill', onclick: howMany }, 'Change') : null),
    ...(health && !health.saves ? [h('li', {}, h('span', { class: 'what' }, h('b', { class: 'warn' }, 'It cannot save'), h('small', {}, `Scans and favourites will be lost when it restarts. ${health.whyNot || ''}`)))] : []),
    ...(health && !health.https ? [h('li', {}, h('span', { class: 'what' }, h('b', { class: 'warn' }, 'No secure address'), h('small', {}, `The camera and microphone need one. ${health.httpsWhyNot || ''}`)))] : []),
    ...(n.notice ? [h('li', {}, h('span', { class: 'what' }, h('b', {}, 'A note about your scans'), h('small', {}, n.notice)))] : []),
    h('li', {}, h('span', { class: 'what' }, h('b', {}, 'Version'), h('small', {}, health?.build === 'source' || !health ? 'Run from the source' : health.build.slice(0, 7)))));
}

function howMany() {
  const field = h('input', { class: 'box', value: '', inputmode: 'text', 'aria-label': 'Lights on each string, with commas between' });
  field.value = link.now.strings?.join(', ') || link.now.count;
  const made = sheet({ title: 'How many lights', body: [h('p', { class: 'quiet' }, 'The number on each string, with commas between. Scans belong to one number of lights: change it back and they are there again.'), h('div', { class: 'gap' }, field),
    h('button', { class: 'big solid gap', onclick: async () => {
      const list = field.value.split(/[^0-9]+/).map(Number).filter(Boolean);
      const res = await fetch('/api/config', { method: 'POST', body: JSON.stringify({ count: list.reduce((a, b) => a + b, 0), strings: list }) }).catch(() => null);
      if (!res?.ok) return toast('Between 2 and 2048 lights in all.');
      made.close();
      load();
    } }, 'Set')] });
}
