// The Adjust sheet: a few large controls for what is playing, with the tree above it showing what
// the real lights make of them. Colours, speed, size, the one control that belongs to the pattern,
// a small random step, a blend with another pattern; and below them, for whoever wants them, the dials.

import { PALETTES, paletteNamed } from '../fx-core.js';
import { GENES, GENE_GROUPS, nudge, stir } from '../fx-morph.js';
import { byId, dialsOf, lookOf, ownOf } from './catalogue.js';
import { link } from './link.js';
import { cameFrom, clearTiles, favourite, keepFavourite, sameLook, tile, updateFavourite } from './play.js';
import { $, bar, h, icon, sheet, still, toast } from './ui.js';

// A slider's middle is "as it came", and it multiplies or divides from there.
const speedOf = (v) => 4 ** ((v - 50) / 50);
const speedAt = (s) => 50 + 50 * Math.log(s || 1) / Math.log(4);
const sizeOf = (v) => 2.2 ** ((v - 50) / 50);
const sizeAt = (s) => 50 + 50 * Math.log(s || 1) / Math.log(2.2);

let open = null; // the sheet, while there is one: { start, cur, undo, partner, base, ... }
let touchedAt = 0;

export const adjusting = () => !!open;

export function openAdjust(from) {
  const look = link.now?.look;
  if (!look || look.effect === 'blank' || !link.now.on) return;
  const o = { start: from || look, cur: { ...look }, undo: [], partner: null, base: null };
  const wasRound = link.now.round;
  if (wasRound) link.do('round', { stop: true }).catch(() => {}); // (it is not to change under the user's hands)
  o.reset = h('button', { class: 'pill', onclick: () => put(o.start, { glide: 0.8, whole: true }) }, 'As it was');
  o.body = h('div');
  document.body.classList.add('adjusting');
  if (!matchMedia('(min-width: 900px)').matches) $('#app').dataset.place = 'now';
  open = o;
  o.sheet = sheet({
    title: look.name, actions: [o.reset], body: o.body,
    onclose() {
      clearTiles(o.body);
      open = null;
      document.body.classList.remove('adjusting');
      $('#app').dataset.place = document.querySelector('nav [aria-current=page]')?.dataset.go ?? 'now';
      // Changed and not kept: say so once, since the next pattern takes its place.
      if (!o.moving && link.now?.look && !sameLook(o.start, o.cur) && !favourite(o.cur)) toast('Changed. Keep it?', 'Make it a favourite', () => keepFavourite(o.cur));
    },
  });
  build();
}

// Change the look: the parts given, at once on the lights.
function change(parts, { glide } = {}) {
  touchedAt = Date.now();
  open.cur = { ...open.cur, ...parts };
  link.soon('tweak', { ...parts, ...(glide ? { glide } : {}) });
  marks();
}
// Go to a whole look (undoing, or as it was).
function put(look, { glide = 0.8 } = {}) {
  const { palette = 'own', speed = 1, size = 1, genes, mix, name, pattern } = look;
  open.partner = null;
  change({ palette, speed, size, name, pattern, ...(genes ? { genes, mix } : {}) }, { glide });
  build();
}
const remember = () => {
  open.undo.push(open.cur);
  if (open.undo.length > 30) open.undo.shift();
};

function marks() {
  const o = open;
  o.reset.disabled = sameLook(o.start, o.cur);
  o.sheet.box.querySelector('h2').textContent = o.cur.name;
  o.colours?.mark();
  if (o.undoButton) o.undoButton.disabled = !o.undo.length;
  o.keep?.fill();
}

// ---- colours ----

const stripes = (stops) => (stops.length === 1 ? stops[0] : `linear-gradient(90deg, ${stops.join(',')})`);
const SINGLE = [['#ffa552', 'Warm white'], ['#ffd9a8', 'Soft white'], ['#e8f0ff', 'Cool white'], ['#ff1a1a', 'Red'], ['#ff6a00', 'Orange'], ['#ffb300', 'Gold'], ['#ffe600', 'Yellow'], ['#2bd12b', 'Green'], ['#00c8a0', 'Sea green'], ['#00b4ff', 'Sky'], ['#1440ff', 'Blue'], ['#7a1fff', 'Violet'], ['#ff2db0', 'Pink']];
const PAIRS = [['#ff1a1a-#12b83a', 'Red, green'], ['#ff1a1a-#ffd9a8', 'Red, white'], ['#1463ff-#ffffff', 'Blue, white'], ['#ffb300-#ffd9a8', 'Gold, white'], ['#7a1fff-#ffb300', 'Purple, gold'], ['#12b83a-#ffd9a8', 'Green, white'], ['#ff2db0-#00b4ff', 'Pink, sky'], ['#ff6a00-#6a00b8', 'Orange, purple']];

function colourStrip() {
  const { cur } = open;
  const given = byId.get(cur.pattern);
  const plain = { 'plain-warm': SINGLE, 'plain-candle': SINGLE, 'plain-one': SINGLE, 'plain-two': PAIRS }[cur.pattern];
  const own = cur.mix?.length ? cur.mix.flatMap(([id]) => paletteNamed(id).stops) : paletteNamed(given?.palette || 'rainbow').stops;
  const mine = (link.home?.colours || []).map((c) => ({ id: c.stops.join('-'), name: c.name, stops: c.stops, kept: c }));
  const list = [
    { id: 'own', name: 'Its own', stops: own }, ...mine,
    ...(plain ? plain.map(([id, name]) => ({ id, name, stops: id.split('-') })) : PALETTES),
  ];
  // Colours being tried that are not kept are shown as well.
  if (cur.palette?.[0] === '#' && !list.some((c) => c.id === cur.palette)) list.splice(1, 0, { id: cur.palette, name: 'Yours', stops: cur.palette.split('-') });
  const strip = h('div', { class: 'strip' }, ...list.map((c) => {
    const b = h('button', { class: 'swatch', onclick: () => (remember(), change({ palette: c.id }), b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: still.matches ? 'auto' : 'smooth' })) }, h('i', { style: { background: stripes(c.stops) } }), c.name);
    b.id_ = c.id;
    return b;
  }));
  strip.insertBefore(h('button', { class: 'swatch', onclick: () => editColours() }, h('i', {}, icon('plus')), 'Make your own'), strip.children[1]);
  strip.mark = () => {
    for (const b of strip.children) if (b.id_) b.setAttribute('aria-pressed', String(b.id_ === (open.cur.palette || 'own')));
  };
  return strip;
}

// ---- the sheet's contents ----

function build() {
  const o = open;
  const { cur } = o;
  clearTiles(o.body);
  o.colours = colourStrip();
  const parts = [o.colours];
  const steady = ['plain-warm', 'plain-one'].includes(cur.pattern);
  o.speed = bar({ label: 'Speed', low: 'Slow', high: 'Fast', value: speedAt(cur.speed), onmove: (v) => change({ speed: speedOf(v) }) });
  o.size = bar({ label: 'Size', low: 'Small', high: 'Large', value: sizeAt(cur.size), onmove: (v) => change({ size: sizeOf(v) }) });
  if (!steady) parts.push(o.speed);
  if (!cur.pattern?.startsWith('plain')) parts.push(o.size);
  const own = ownOf(cur);
  o.own = own && bar({ label: own.name, low: own.low, high: own.high, min: own.from, max: own.to, step: own.whole ? 1 : (own.to - own.from) / 200, value: cur.genes[own.gene], onmove: (v) => dial(own.gene, v) });
  if (own) parts.push(o.own);

  o.undoButton = h('button', { class: 'big', style: { flex: '0 0 96px' }, onclick: () => o.undo.length && put(o.undo.pop()) }, 'Undo');
  parts.push(h('div', { class: 'row gap' }, h('button', { class: 'big', style: { flex: 1 }, onclick: surprise }, 'Surprise me'), o.undoButton));

  if (cur.genes) {
    o.blend = bar({ label: 'Pick one, then slide', value: o.partner ? o.share * 100 : 0, onmove: (v) => blend(v / 100) });
    o.partners = h('div', { class: 'strip' }, ...partnersFor(cur).map((p) => tile(p, () => {
      o.base = o.partner ? o.base : { ...o.cur };
      if (!o.partner) remember();
      o.partner = p;
      o.blend.relabel(`${o.base.name} to ${p.name}`);
      o.blend.input.disabled = false;
      if (o.blend.input.value < 5) o.blend.set(50, true);
      for (const b of o.partners.children) b.setAttribute('aria-pressed', String(b.tile.look === p));
      blend(o.blend.input.value / 100, 1);
    }, { playing: () => o.partner && p === o.partner })));
    if (!o.partner) o.blend.input.disabled = true;
    parts.push(h('h3', {}, 'Blend with another'), o.partners, o.blend, dials());
  }
  o.keep = h('div', { class: 'row gap' });
  o.keep.fill = () => {
    const from = cameFrom(o.cur);
    const same = favourite(o.cur);
    const n = same ? 'kept' : from ? 'from' : 'new';
    if (o.keep.dataset.is === n) return;
    o.keep.dataset.is = n;
    o.keep.replaceChildren(...(same ? [h('p', { class: 'quiet' }, `This is your favourite “${same.name}”.`)]
      : from ? [h('button', { class: 'big', onclick: () => updateFavourite(from, o.cur) }, `Update “${from.name}”`), h('button', { class: 'big', onclick: () => keepFavourite(o.cur) }, 'Keep as a new favourite')]
        : [h('button', { class: 'big', onclick: () => keepFavourite(o.cur) }, 'Keep as a favourite')]));
  };
  parts.push(o.keep);
  o.body.append(...parts);
  marks();
}

const dial = (at, v) => {
  const genes = [...open.cur.genes];
  genes[at] = v;
  open.partner = null;
  change({ genes, mix: open.cur.mix });
};

function dials() {
  const o = open;
  const row = (g) => bar({ label: g.name, min: g.min, max: g.max, step: (g.max - g.min) / 200, value: o.cur.genes[g.at], onmove: (v) => dial(g.at, v) });
  const both = (g) => [row(g), h('p', { class: 'quiet about' }, g.about)];
  const used = dialsOf(o.cur);
  const box = h('div');
  const d = h('details', {}, h('summary', {}, `The ${used.length} dials this pattern uses`), box);
  d.addEventListener('toggle', () => {
    if (!d.open || box.children.length) return;
    box.append(...used.flatMap(both), h('button', { class: 'big gap', onclick(e) {
      box.replaceChildren();
      d.firstChild.textContent = `All ${GENES.length} dials`;
      for (const group of GENE_GROUPS) box.append(h('h3', {}, group.name), ...GENES.filter((g) => g.group === group.id).flatMap(both));
    } }, `Show all ${GENES.length}`));
  });
  return d;
}

// A small step in a random direction: new colours, and the dials it uses a little to either side.
const FIXED = ['blocks', 'copies', 'arms', 'tint', 'heat', 'steps', 'pick', 'own', 'sizing', 'liquid', 'level'];
function surprise() {
  remember();
  const { cur } = open;
  const tweak = {};
  if (cur.genes) for (const g of dialsOf(cur)) if (!FIXED.includes(g.id)) tweak[g.id] = (Math.random() - 0.5) * 0.26 * (g.max - g.min);
  const others = PALETTES.filter((p) => p.id !== cur.palette && p.loop);
  const speed = Math.min(4, Math.max(0.25, (cur.speed || 1) * 2 ** (Math.random() - 0.5)));
  const parts = { palette: Math.random() < 0.25 ? 'own' : others[(Math.random() * others.length) | 0].id, speed, ...(cur.genes ? { genes: nudge({ genes: cur.genes, mix: cur.mix }, tweak).genes, mix: cur.mix } : {}) };
  change(parts, { glide: 1.2 });
  const { undo } = open;
  build();
  open.undo = undo;
}

// ---- blending ----

const SPREAD = ['m-fire', 'm-quarters', 'm-vortex', 'm-galaxy', 'm-barber', 'm-snowglobe', 'm-lighthouse', 'm-breathe', 'm-fairy', 'm-lavaglass', 'm-northern', 'm-marblerun'];
function partnersFor(cur) {
  const list = [...(link.home?.favourites || []).filter((f) => f.genes).map((f) => ({ ...f, fav: f.id })), ...SPREAD.map((id) => lookOf(byId.get(id)))];
  const names = new Set([cur.name]);
  return list.filter((l) => !names.has(l.name) && names.add(l.name)).slice(0, 14);
}
function blend(share, glide = 0) {
  const { base, partner } = open;
  if (!partner) return;
  open.share = share;
  const colours = (l) => (l.palette && l.palette !== 'own' ? [[l.palette, 1]] : l.mix);
  const made = stir([[{ genes: base.genes, mix: colours(base) }, 1 - share], [{ genes: partner.genes, mix: colours(partner) }, share]]);
  const name = share < 0.04 ? base.name : share > 0.96 ? partner.name : `${base.name} + ${partner.name}`.slice(0, 60);
  change({ genes: made.genes.map((v) => Math.round(v * 1000) / 1000), mix: made.mix, palette: 'own', name, pattern: share > 0.5 ? partner.pattern : base.pattern }, { glide });
}

// ---- colours of one's own ----

export function editColours(kept) {
  const o = open;
  const back = o.start;
  const was = o.cur.palette || 'own';
  let stops = kept ? [...kept.stops] : (was[0] === '#' ? was.split('-') : was !== 'own' ? paletteNamed(was).stops : o.cur.mix ? paletteNamed(o.cur.mix[0][0]).stops : ['#ff3b1f', '#ffb300', '#1463ff']).filter((c) => c !== '#000000').slice(0, 6);
  const most = o.cur.pattern === 'plain-one' || o.cur.pattern === 'plain-warm' || o.cur.pattern === 'plain-candle' ? 1 : o.cur.pattern === 'plain-two' ? 2 : 6;
  stops = stops.slice(0, most);
  const dots = h('div', { class: 'dots row' });
  const name = h('input', { class: 'box', maxlength: '40', placeholder: 'A name for them', 'aria-label': 'A name for these colours' });
  name.value = kept?.name || '';
  let saved = false;
  const tell = () => link.soon('tweak', { palette: stops.join('-') });
  const fill = () => {
    dots.replaceChildren(...stops.map((c, k) => {
      const input = h('input', { type: 'color', 'aria-label': `Colour ${k + 1}`, oninput: () => ((stops[k] = input.value), (dot.style.background = input.value), tell()) });
      input.value = c;
      const dot = h('label', { class: 'dot', style: { background: c } }, input);
      return h('span', { style: { display: 'grid', 'justify-items': 'center', gap: '2px' } }, dot, stops.length > 1 ? h('button', { class: 'round', style: { background: 'none' }, 'aria-label': `Take out colour ${k + 1}`, onclick: () => (stops.splice(k, 1), fill(), tell()) }, icon('close')) : null);
    }), ...(stops.length < most ? [h('button', { class: 'dot', 'aria-label': 'Add a colour', onclick: () => (stops.push(stops[stops.length - 1]), fill(), tell()) }, icon('plus'))] : []));
  };
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    const got = file.files[0] && await coloursOf(file.files[0], Math.max(1, Math.min(most, 5))).catch(() => null);
    file.value = '';
    if (!got?.length) return toast('No colours could be read from that picture.');
    stops = got;
    fill();
    tell();
  } });
  fill();
  o.moving = true;
  sheet({
    title: 'Your own colours',
    actions: [h('button', { class: 'pill', onclick: async () => {
      saved = true;
      await link.do('colours', { ...(kept ? { id: kept.id } : {}), name: name.value.trim() || `Colours ${(link.home?.colours.length || 0) + 1}`, stops }).catch(() => (saved = false));
      if (saved) toast('Kept with your colours.');
    } }, 'Keep')],
    body: [dots, h('div', { class: 'row gap' }, h('button', { class: 'big', style: { display: 'flex', 'align-items': 'center', 'justify-content': 'center', gap: '10px' }, onclick: () => file.click() }, icon('photo'), 'Take them from a photo')), file, h('div', { class: 'gap' }, name),
      h('p', { class: 'quiet gap' }, 'Touch a colour to change it. The lights show them as you go. A photo stays on this phone; only its colours are used.'),
      ...(link.home?.colours.length ? [h('h3', {}, 'Kept'), h('ul', { class: 'rows' }, ...link.home.colours.map((c) => h('li', {}, h('i', { style: { width: '64px', height: '34px', 'border-radius': '10px', background: stripes(c.stops) } }), h('span', { class: 'what' }, c.name), h('button', { class: 'round', 'aria-label': `Remove ${c.name}`, onclick: async (e) => {
        e.target.closest('li').remove();
        const { gone } = await link.do('colours-remove', { id: c.id }).catch(() => ({}));
        if (gone) toast(`“${c.name}” removed.`, 'Undo', () => link.do('colours', gone));
      } }, icon('bin')))))] : [])],
    onclose() {
      link.do('tweak', { palette: stops.join('-') }).catch(() => {}).then(() => openAdjust(back));
    },
  });
}

// The colours a photo is mostly made of, left lively: the pale and the dark say little on a string of lights.
async function coloursOf(blob, k) {
  const img = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  const s = 96 / Math.max(img.width, img.height);
  c.width = Math.max(1, img.width * s);
  c.height = Math.max(1, img.height * s);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, c.width, c.height);
  const px = g.getImageData(0, 0, c.width, c.height).data;
  const dots = [];
  for (let i = 0; i < px.length; i += 4) {
    const top = Math.max(px[i], px[i + 1], px[i + 2]);
    const low = Math.min(px[i], px[i + 1], px[i + 2]);
    if (top < 36) continue;
    dots.push([px[i], px[i + 1], px[i + 2], (0.08 + (top - low) / top) * (top / 255)]);
  }
  if (!dots.length) return [];
  // The first is the liveliest, each next the one furthest from those there are; then they settle.
  const far = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const mid = [dots.reduce((a, b) => (b[3] > a[3] ? b : a))];
  while (mid.length < k) mid.push(dots.reduce((a, b) => (Math.min(...mid.map((m) => far(m, b))) * b[3] > Math.min(...mid.map((m) => far(m, a))) * a[3] ? b : a)));
  for (let round = 0; round < 8; round++) {
    const sum = mid.map(() => [0, 0, 0, 0]);
    for (const d of dots) {
      const q = mid.reduce((best, m, j) => (far(m, d) < far(mid[best], d) ? j : best), 0);
      for (let e = 0; e < 3; e++) sum[q][e] += d[e] * d[3];
      sum[q][3] += d[3];
    }
    sum.forEach((v, j) => v[3] && (mid[j] = [v[0] / v[3], v[1] / v[3], v[2] / v[3]]));
  }
  // Lights show a colour best at full strength.
  return mid.map((m) => {
    const top = Math.max(...m.slice(0, 3), 1);
    const low = Math.min(...m.slice(0, 3));
    return `#${m.slice(0, 3).map((v) => Math.round(255 * Math.max(0, (v - low * 0.55) / (top - low * 0.55))).toString(16).padStart(2, '0')).join('')}`;
  });
}

// ---- news from the server ----

export function tuneAdjust(homeToo) {
  if (!open) return;
  const n = link.now;
  if (!n.on || !n.look || n.look.effect === 'blank') return open.sheet.close();
  if (homeToo) {
    delete open.keep.dataset.is;
    open.keep.fill();
  }
  if (Date.now() - touchedAt < 1500) return;
  const other = n.look.name !== open.cur.name || n.look.effect !== open.cur.effect;
  if (other) {
    // Another phone has chosen something else: this sheet is about that now.
    Object.assign(open, { start: n.look, cur: { ...n.look }, undo: [], partner: null, base: null });
    build();
  } else if (!sameLook(n.look, open.cur)) {
    open.cur = { ...n.look };
    open.speed.set(speedAt(n.look.speed));
    open.size.set(sizeAt(n.look.size));
    const own = ownOf(n.look);
    if (own && open.own) open.own.set(n.look.genes[own.gene]);
    marks();
  } else if (n.look.fav !== open.cur.fav) {
    open.cur.fav = n.look.fav;
    delete open.keep.dataset.is;
    marks();
  }
}
