// The Morph screen: a map of patterns to wander over, and the dials underneath.
//
// Every dot on the map is a setting of the one morphing pattern (fx-morph.js). The ring is where
// you are. Drag it and the pattern is a mix of the dots nearest the ring, so the map can be
// explored by feel. Tap a dot and the pattern you have turns straight into that one, however far
// away it is. The dials below show what the pattern comes to, and can be nudged by hand; a nudge
// stays as you move about the map until it is undone.

import { PALETTES } from './fx-core.js';
import { GENES, GENE_GROUPS, PRESETS, layout, blendAt, stir, nudge } from './fx-morph.js';

const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};

// A few colours that a palette is known by, for its dot on the map.
const dotColours = (id) => {
  const p = PALETTES.find((q) => q.id === id) || PALETTES[0];
  if (!p.loop) return p.stops.slice(-3, -1);
  return p.stops.length > 4 ? [0, 1, 2].map((k) => p.stops[Math.floor((k * p.stops.length) / 3)]) : p.stops.slice(0, 3);
};

const TAP_S = 2.5; // seconds for a tapped pattern to take over
const DRIFT_S = 9; // the same when drifting, and then as long again resting there

// root: the element to build in. saved: what save() was last given, if anything.
// change({ genes, mix }): the pattern to show now. save(state): keep this for next time.
export function createMorph({ root, saved, change, save }) {
  const places = layout(PRESETS);
  const first = places[PRESETS.findIndex((p) => p.id === 'lighthouse')];
  const m = { x: first[0], y: first[1], tweak: {}, kept: [], drift: false, open: [], ...saved };
  let points = []; // every dot: the presets, then the ones kept by hand
  const gather = () => {
    points = [
      ...PRESETS.map((p, k) => ({ ...p, at: places[k] })),
      ...m.kept.map((p) => ({ ...p, kind: 'kept', at: [p.x, p.y] })),
    ];
  };
  gather();

  const canvas = el('canvas', { id: 'morph-map' });
  const now = el('p', { id: 'morph-now' });
  const driftBtn = el('button', { textContent: 'Drift', title: 'Wander from pattern to pattern by itself' });
  const mutateBtn = el('button', { textContent: 'Mutate', title: 'Nudge a few dials at random' });
  const undoBtn = el('button', { textContent: 'Undo nudges', title: 'Put every dial back to what the map says' });
  const keepBtn = el('button', { textContent: 'Keep', title: 'Add this pattern to the map' });
  const dropBtn = el('button', { textContent: 'Remove', title: 'Take this kept pattern off the map' });
  const dials = el('div', { id: 'morph-genes' });
  const hint = el('p', { id: 'morph-hint', textContent: 'Tap a dot to turn into that pattern. Drag the ring to mix the ones around it. Diamonds are new patterns.' });
  root.append(canvas, now, el('div', { className: 'row' }, driftBtn, mutateBtn, undoBtn, keepBtn, dropBtn), hint, dials);

  // ---- where we are ----

  let parts = []; // what the spot under the ring is made of: [{ at, share }]
  let plain = { genes: GENES.map((g) => g.usual), mix: [['rainbow', 1]] }; // the pattern, before nudges
  let mixed = null; // and after: what is shown
  let trip = null; // on the way to a tapped dot: { from, to, x, y, t, time }
  let fresh = true; // something changed: work the pattern out again
  let saving = 0;
  const later = () => {
    clearTimeout(saving);
    saving = setTimeout(() => save({ x: m.x, y: m.y, tweak: m.tweak, kept: m.kept, drift: m.drift, open: m.open }), 400);
  };
  const ease = (k) => k * k * (3 - 2 * k);

  function work() {
    let said;
    if (trip) {
      // Straight from the pattern we had to the one tapped, whatever lies between them on the map.
      const k = ease(Math.min(1, trip.t / trip.time));
      plain = stir([[trip.from, 1 - k], [points[trip.to], k]]);
      parts = [{ at: trip.to, share: k }];
      said = `Turning into ${points[trip.to].name}: ${Math.round(k * 100)}%`;
    } else {
      parts = blendAt(points.map((p) => p.at), m.x, m.y);
      plain = stir(parts.map((p) => [points[p.at], p.share]));
      said = parts.map((p) => `${points[p.at].name} ${Math.round(p.share * 100)}%`).join(' + ');
    }
    mixed = nudge(plain, m.tweak);
    change(mixed);
    const nudged = Object.keys(m.tweak).length;
    now.textContent = said + (nudged ? `, with ${nudged} ${nudged === 1 ? 'dial' : 'dials'} nudged` : '');
    undoBtn.disabled = !nudged;
    dropBtn.hidden = !(!trip && parts.length === 1 && points[parts[0].at].kind === 'kept');
    showDials();
    draw();
    later();
  }

  // Set off for dot `to`, to arrive in `time` seconds.
  function head(to, time) {
    trip = { from: plain, to, x: m.x, y: m.y, t: 0, time };
    fresh = true;
  }

  // ---- the dials ----

  const rows = new Map(); // gene id -> { row, input, value, box }
  let holding = null; // the dial under a finger, which must not be moved from under it
  for (const group of GENE_GROUPS) {
    const box = el('details', { open: m.open.includes(group.id) }, el('summary', { textContent: group.name }));
    box.ontoggle = () => {
      m.open = GENE_GROUPS.map((g) => g.id).filter((id) => (id === group.id ? box.open : m.open.includes(id)));
      later();
      showDials();
    };
    for (const gene of GENES.filter((g) => g.group === group.id)) {
      const input = el('input', { type: 'range', min: 0, max: 1000, step: 1 });
      const value = el('output');
      const name = el('button', { className: 'gname', textContent: gene.name, title: 'Tap to undo this nudge' });
      const row = el('div', { className: 'gene' }, name, input, value, el('small', { textContent: gene.about }));
      input.oninput = () => {
        holding = gene.id;
        stopDrift();
        const want = gene.min + ((gene.max - gene.min) * Number(input.value)) / 1000;
        m.tweak[gene.id] = want - plain.genes[gene.at];
        fresh = true;
      };
      input.onchange = () => (holding = null);
      name.onclick = () => {
        delete m.tweak[gene.id];
        fresh = true;
      };
      rows.set(gene.id, { row, input, value, box });
      box.append(row);
    }
    dials.append(box);
  }

  function showDials() {
    for (const gene of GENES) {
      const { row, input, value, box } = rows.get(gene.id);
      if (!box.open) continue;
      const v = mixed.genes[gene.at];
      if (holding !== gene.id) input.value = Math.round(((v - gene.min) / (gene.max - gene.min)) * 1000);
      value.textContent = v.toFixed(2);
      row.classList.toggle('nudged', gene.id in m.tweak);
    }
  }

  // ---- the map ----

  const g = canvas.getContext('2d');
  let side = 0;
  function fit() {
    const wide = canvas.clientWidth;
    if (!wide) return;
    const scale = window.devicePixelRatio || 1;
    if (side !== wide || canvas.width !== Math.round(wide * scale)) {
      canvas.width = canvas.height = Math.round(wide * scale);
      side = wide;
      g.setTransform(scale, 0, 0, scale, 0, 0);
    }
  }
  function draw() {
    fit();
    if (!side) return;
    g.clearRect(0, 0, side, side);
    const share = new Map(parts.map((p) => [p.at, p.share]));
    // Threads from the ring to what the pattern is made of.
    for (const [at, w] of share) {
      g.strokeStyle = `rgba(255,255,255,${0.15 + 0.6 * w})`;
      g.lineWidth = 1 + 2.5 * w;
      g.beginPath();
      g.moveTo(m.x * side, m.y * side);
      g.lineTo(points[at].at[0] * side, points[at].at[1] * side);
      g.stroke();
    }
    g.textAlign = 'center';
    g.textBaseline = 'top';
    points.forEach((p, at) => {
      const x = p.at[0] * side;
      const y = p.at[1] * side;
      const on = share.has(at);
      // A dot in its palette's colours: round for the old effects, a diamond for new and kept ones.
      const cols = dotColours(p.mix[0][0]);
      const r = p.kind === 'classic' ? (on ? 6.5 : 5) : on ? 8.5 : 7;
      g.save();
      g.beginPath();
      if (p.kind === 'classic') g.arc(x, y, r, 0, Math.PI * 2);
      else {
        g.moveTo(x, y - r);
        g.lineTo(x + r, y);
        g.lineTo(x, y + r);
        g.lineTo(x - r, y);
        g.closePath();
      }
      g.clip();
      cols.forEach((col, k) => {
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(x, y);
        g.arc(x, y, r + 2, (k / cols.length) * Math.PI * 2 - 1.2, ((k + 1) / cols.length) * Math.PI * 2 - 1.2);
        g.fill();
      });
      g.restore();
      if (p.kind === 'kept') {
        g.fillStyle = '#0b0d11';
        g.beginPath();
        g.arc(x, y, 2.2, 0, Math.PI * 2);
        g.fill();
      }
      g.font = `${on ? '600 ' : ''}11px system-ui, sans-serif`;
      g.fillStyle = on ? '#fff' : '#9aa3ae';
      g.fillText(p.name, Math.min(side - 30, Math.max(30, x)), y + 9);
    });
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(m.x * side, m.y * side, 13, 0, Math.PI * 2);
    g.stroke();
  }

  const spot = (e) => {
    const box = canvas.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)), y: Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)) };
  };
  const dotNear = (at) => {
    const hit = points.map((p, k) => ({ k, d: Math.hypot(p.at[0] - at.x, p.at[1] - at.y) * side })).sort((a, b) => a.d - b.d)[0];
    return hit && hit.d < 22 ? hit.k : -1;
  };
  let finger = null; // { from, dragged, dot }
  let aim = null; // where a dragging finger wants the ring
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    stopDrift();
    const at = spot(e);
    finger = { from: at, dragged: false, dot: dotNear(at) };
    // A touch on empty map takes the ring there; a touch on a dot waits to see if it is a tap.
    if (finger.dot < 0) {
      trip = null;
      aim = at;
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!finger) return;
    const at = spot(e);
    if (Math.hypot(at.x - finger.from.x, at.y - finger.from.y) * side > 7) finger.dragged = true;
    if (finger.dragged) {
      trip = null;
      aim = at;
    }
  });
  canvas.addEventListener('pointerup', () => {
    if (finger && !finger.dragged && finger.dot >= 0) head(finger.dot, TAP_S);
    finger = null;
  });
  canvas.addEventListener('pointercancel', () => (finger = null));

  // ---- drifting ----

  let rest = 0; // seconds left to stay where we are
  const been = [];
  function setDrift(on) {
    m.drift = on;
    driftBtn.classList.toggle('on', on);
    rest = 0;
    later();
  }
  const stopDrift = () => m.drift && setDrift(false);
  function wander(dt) {
    if (trip) return;
    rest -= dt;
    if (rest > 0) return;
    // On to a pattern nearby that has not just been visited.
    const near = points.map((p, at) => ({ at, d: Math.hypot(p.at[0] - m.x, p.at[1] - m.y) }))
      .filter((p) => p.d > 0.02 && !been.includes(p.at)).sort((a, b) => a.d - b.d).slice(0, 6);
    const next = near[Math.floor(Math.random() * near.length)];
    if (!next) return;
    been.push(next.at);
    if (been.length > Math.min(12, points.length - 7)) been.shift();
    head(next.at, DRIFT_S);
    rest = DRIFT_S;
  }

  // ---- buttons ----

  driftBtn.onclick = () => setDrift(!m.drift);
  mutateBtn.onclick = () => {
    stopDrift();
    const some = [...GENES].sort(() => Math.random() - 0.5).slice(0, 5);
    for (const gene of some) {
      // Roughly bell-shaped, a sixth of the dial's travel either way.
      const push = (Math.random() + Math.random() + Math.random() - 1.5) * 0.33 * (gene.max - gene.min);
      m.tweak[gene.id] = (m.tweak[gene.id] || 0) + push;
    }
    fresh = true;
  };
  undoBtn.onclick = () => {
    m.tweak = {};
    fresh = true;
  };
  keepBtn.onclick = () => {
    const name = (prompt('A name for this pattern:', `Mine ${m.kept.length + 1}`) || '').trim().slice(0, 24);
    if (!name) return;
    stopDrift();
    trip = null;
    m.kept.push({ name, x: m.x, y: m.y, genes: mixed.genes, mix: mixed.mix });
    m.tweak = {};
    gather();
    fresh = true;
  };
  dropBtn.onclick = () => {
    const at = parts[0].at - PRESETS.length;
    if (at < 0 || !confirm(`Remove "${m.kept[at].name}" from the map?`)) return;
    m.kept.splice(at, 1);
    gather();
    fresh = true;
  };
  setDrift(m.drift);
  work();

  let last = 0;
  return {
    // Call every frame while the screen is showing. t: milliseconds.
    tick(t) {
      const dt = Math.min(0.1, Math.max(0, (t - last) / 1000));
      last = t;
      if (m.drift) wander(dt);
      if (trip) {
        trip.t += dt;
        const k = ease(Math.min(1, trip.t / trip.time));
        const to = points[trip.to].at;
        m.x = trip.x + (to[0] - trip.x) * k;
        m.y = trip.y + (to[1] - trip.y) * k;
        fresh = true;
        if (trip.t >= trip.time) {
          work(); // the last step of the way, before the map takes over again
          trip = null;
        }
      } else if (aim) {
        // The ring follows the finger a touch behind, which takes the jitter out.
        const gap = Math.hypot(aim.x - m.x, aim.y - m.y);
        const part = gap < 0.001 ? 1 : 1 - Math.exp(-dt / 0.1);
        m.x += (aim.x - m.x) * part;
        m.y += (aim.y - m.y) * part;
        if (part === 1) aim = null;
        fresh = true;
      }
      if (fresh || canvas.clientWidth !== side) {
        fresh = false;
        work();
      }
    },
    // The pattern as it stands.
    get mixed() {
      return mixed;
    },
    // Go to a preset by id or name: turning into it as a tap does, or at once.
    go(to, atOnce = false) {
      const at = points.findIndex((q) => q.id === to || q.name === to);
      if (at < 0) return;
      if (atOnce) {
        trip = null;
        [m.x, m.y] = points[at].at;
        fresh = true;
      } else head(at, TAP_S);
    },
    points: () => points,
    state: m,
  };
}
