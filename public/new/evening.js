// What the lights do by themselves: go off after a while, come on at dusk, take turns through the
// favourites. All of it happens on the server, with every phone asleep.

import { GROUPS } from './catalogue.js';
import { link } from './link.js';
import { dropFavourite } from './play.js';
import { clockTime, h, icon, minutesTo, sheet } from './ui.js';

export const zoneHere = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const at = (t) => clockTime(t - link.skew);
const day = (t) => (new Date(t - link.skew).toDateString() === new Date().toDateString() ? 'today' : 'tomorrow');

// ---- timers ----

const setTimers = (more) => link.do('timers', { ...(link.home?.place ? {} : { zone: zoneHere() }), ...more }).catch(() => {});
const choose = (label, options, value, onpick) => {
  const s = h('select', { class: 'box', 'aria-label': label, onchange: () => onpick(s.value) }, ...options.map(([v, text]) => h('option', { value: v }, text)));
  s.value = value;
  return s;
};

const WHEN = { [-60]: 'an hour before dusk', [-30]: 'half an hour before dusk', 0: 'at dusk', 30: 'half an hour after dusk', 60: 'an hour after dusk' };
export function timerRows() {
  const root = h('div');
  root.fill = () => {
    if (!link.home || !link.now || root.contains(document.activeElement) && /SELECT|INPUT/.test(document.activeElement.tagName) && document.activeElement.type !== 'checkbox') return;
    const { on, off } = link.home.timers;
    const { timers } = link.now;
    const swap = (kind) => h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: (kind === 'on' ? on : off).set, 'aria-label': kind === 'on' ? 'Come on by themselves' : 'Go off by themselves', onchange: (e) => setTimers({ [kind]: { set: e.target.checked } }) });
    const dusk = on.at === 'dusk';
    const shifts = [...Object.entries(WHEN).sort((x, y) => x[0] - y[0]).map(([m, text]) => [m, text[0].toUpperCase() + text.slice(1)]), ['time', 'At a set time']];
    const plays = [['last', 'What was playing last'], ['round', 'Favourites, in turn'], ...link.home.favourites.map((f) => [f.id, f.name])];
    root.replaceChildren(h('ul', { class: 'rows' },
      h('li', {}, h('span', { class: 'what' }, h('b', {}, `On ${dusk ? WHEN[on.shift] || 'around dusk' : 'at'}`),
        h('small', {}, on.set && timers.on ? `Next: ${day(timers.on)}, ${at(timers.on)}` : dusk && timers.dusk ? `Dusk is at ${at(timers.dusk)} today` : 'Not set')), swap('on')),
      on.set ? h('li', {}, h('span', { class: 'what' }, h('small', {}, 'When')), choose('When they come on', shifts, dusk ? String(on.shift) : 'time', (v) => setTimers({ on: v === 'time' ? { at: '17:00' } : { at: 'dusk', shift: Number(v) } })),
        dusk ? null : h('input', { type: 'time', value: on.at.padStart(5, '0'), 'aria-label': 'On at', onchange: (e) => e.target.value && setTimers({ on: { at: e.target.value } }) })) : null,
      on.set ? h('li', {}, h('span', { class: 'what' }, h('small', {}, 'Showing')), choose('What they show', plays, on.play, (v) => setTimers({ on: { play: v } }))) : null,
      h('li', {}, h('span', { class: 'what' }, h('b', {}, 'Off at'), h('small', {}, off.set && timers.off ? `Next: ${day(timers.off)}, fading over a minute` : 'Not set')),
        h('input', { type: 'time', value: off.at.padStart(5, '0'), 'aria-label': 'Off at', onchange: (e) => e.target.value && setTimers({ off: { at: e.target.value, set: true } }) }), swap('off'))));
  };
  root.fill();
  return root;
}

// ---- the sheet ----

let tune = null;
export const tuneEvening = () => tune?.();

export function openEvening() {
  const naps = h('div', { class: 'chips wrap' });
  const timers = timerRows();
  const turns = h('div');
  let of = link.home?.round.of || 'favourites';
  let every = link.home?.round.every || 5;
  tune = () => {
    const n = link.now;
    const left = n.sleepAt ? (n.sleepAt - link.skew - Date.now()) / 6e4 : 0;
    naps.replaceChildren(...[[30, '30 min'], [60, '1 hour'], [120, '2 hours']].map(([m, text]) => h('button', { 'aria-pressed': 'false', onclick: () => link.do('sleep', { minutes: m }).catch(() => {}) }, text)),
      ...(left > 0 ? [h('button', { 'aria-pressed': 'true', onclick: () => link.do('sleep', { minutes: 0 }).catch(() => {}) }, `Off ${minutesTo(n.sleepAt - link.skew)}. Cancel`)] : []));
    timers.fill();
    const { round } = n;
    if (round) ((of = round.of), (every = round.every));
    const lists = [['favourites', 'Favourites'], ['calm', 'Calm'], ['tree', 'Whole tree'], ...GROUPS.filter((g) => !['calm', 'tree', 'plain'].includes(g.id)).map((g) => [g.id, g.name]), ['all', 'Everything']];
    const start = (more) => link.do('round', { of, every, ...more }).catch(() => {});
    turns.replaceChildren(
      h('div', { class: 'chips wrap' }, ...lists.map(([id, name]) => h('button', { 'aria-pressed': String(id === of), onclick: () => ((of = id), round ? start() : tune()) }, name))),
      h('div', { class: 'chips wrap gap' }, ...[[1, 'Every minute'], [5, '5 min'], [15, '15 min'], [60, 'Hour']].map(([m, name]) => h('button', { 'aria-pressed': String(m === every), onclick: () => ((every = m), round ? link.do('round', { every: m }).catch(() => {}) : tune()) }, name))),
      h('div', { class: 'row gap' }, round
        ? [h('button', { class: 'big', style: { flex: 1 }, onclick: () => link.do('round', { stop: true }).catch(() => {}) }, 'Stop'), h('button', { class: 'big', style: { flex: 1 }, onclick: () => link.do('next').catch(() => {}) }, 'Next one now')]
        : [h('button', { class: 'big', onclick: () => start() }, 'Start')]),
      h('p', { class: 'quiet gap' }, round ? `Playing now: ${n.look?.name}. The next comes ${minutesTo(round.nextAt - link.skew)}. Choosing a pattern yourself ends it.` : 'One turns slowly into the next. Patterns that flash are left out, unless they are favourites of yours.'));
  };
  tune();
  sheet({ title: 'By themselves', tall: true, onclose: () => (tune = null), body: [h('h3', {}, 'Go off in'), naps, h('h3', {}, 'Every day'), timers, h('h3', {}, 'Take turns'), turns] });
}

// ---- arranging the favourites ----

export function arrangeFavourites() {
  const list = h('ul', { class: 'rows' });
  const fill = () => {
    list.replaceChildren(...link.home.favourites.map((f) => {
      const name = h('input', { class: 'box', value: f.name, maxlength: '60', 'aria-label': `Name of ${f.name}`, onchange: () => name.value.trim() && link.do('favourite', { id: f.id, name: name.value.trim() }).catch(() => {}) });
      name.value = f.name;
      const grip = h('button', { class: 'round', 'aria-label': `Move ${f.name}. Use the arrow keys, or drag.`, style: { 'touch-action': 'none', cursor: 'grab' } }, icon('grip'));
      const row = h('li', { 'data-id': f.id }, grip, name, h('button', { class: 'round', 'aria-label': `Take out ${f.name}`, onclick: () => (row.remove(), dropFavourite(f)) }, icon('bin')));
      const save = () => link.do('favourite-order', { ids: [...list.children].map((r) => r.dataset.id) }).catch(() => {});
      grip.onpointerdown = (e) => {
        grip.setPointerCapture(e.pointerId);
        row.style.opacity = 0.6;
        grip.onpointermove = (m) => {
          const over = [...list.children].find((r) => r !== row && m.clientY > r.getBoundingClientRect().top && m.clientY < r.getBoundingClientRect().bottom);
          if (over) list.insertBefore(row, over.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING ? over : over.nextSibling);
        };
        grip.onpointerup = grip.onpointercancel = () => {
          grip.onpointermove = null;
          row.style.opacity = '';
          save();
        };
      };
      grip.onkeydown = (e) => {
        const to = e.key === 'ArrowUp' ? row.previousElementSibling : e.key === 'ArrowDown' ? row.nextElementSibling?.nextElementSibling ?? null : undefined;
        if (to === undefined || (e.key === 'ArrowUp' && !to)) return;
        e.preventDefault();
        list.insertBefore(row, to);
        grip.focus();
        save();
      };
      return row;
    }));
  };
  fill();
  sheet({ title: 'Favourites', tall: true, body: link.home.favourites.length ? [list, h('p', { class: 'quiet gap' }, 'Drag to put them in order. Each keeps its colours, speed and dials as they were.')] : [h('p', { class: 'none' }, 'None yet. Touch the heart beside a pattern you like.')] });
}
