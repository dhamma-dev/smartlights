// The simulator on its own (solo.html): with no server and no phone app, the effects are played
// here, on the lights where they really are in the scene. Nothing is calibrated or scanned.

import { createEngine, PALETTES } from './fx-core.js';
import { EFFECTS, GROUPS } from './fx-library.js';

const $ = (id) => document.getElementById(id);

export function createPlayer() {
  // The music effects need the microphone, which a page like this is not given.
  const effects = EFFECTS.filter((e) => !e.music);
  const groups = GROUPS.filter((g) => effects.some((e) => e.group === g.id));
  const engine = createEngine(effects);
  const fx = { effect: 'none', palette: 'own', speed: 1, size: 1, text: 'HELLO', group: 'flow' };
  let idle = new Uint8Array(0); // what the lights show with no effect: a steady warm white

  function setEffect(id) {
    const def = effects.find((e) => e.id === id);
    fx.effect = def ? id : 'none';
    engine.setEffect(fx.effect);
    for (const b of document.querySelectorAll('[data-effect]')) b.setAttribute('aria-pressed', String(b.dataset.effect === fx.effect));
    $('fx-about').textContent = def ? def.about : 'Lights as they are. Pick an effect to play on them.';
  }

  function showGroup(id) {
    fx.group = id;
    for (const b of document.querySelectorAll('[data-group]')) b.setAttribute('aria-pressed', String(b.dataset.group === id));
    $('words-row').hidden = id !== 'words';
    $('fx-list').replaceChildren(...effects.filter((e) => e.group === id).map((e) => {
      const b = document.createElement('button');
      b.textContent = e.name;
      b.dataset.effect = e.id;
      b.title = e.about;
      b.setAttribute('aria-pressed', String(e.id === fx.effect));
      b.onclick = () => setEffect(e.id);
      return b;
    }));
  }

  for (const g of groups) {
    const b = document.createElement('button');
    b.textContent = g.name;
    b.dataset.group = g.id;
    b.onclick = () => showGroup(g.id);
    $('fx-groups').append(b);
  }
  $('fx-off').onclick = () => setEffect('none');
  $('palette').append(new Option("Each effect's own colours", 'own'), ...PALETTES.map((p) => new Option(p.name, p.id)));
  $('palette').onchange = (e) => (fx.palette = e.target.value);
  // The sliders sit in the middle at "normal" and multiply or divide from there.
  $('speed').oninput = (e) => (fx.speed = 4 ** ((Number(e.target.value) - 50) / 50));
  $('scale').oninput = (e) => (fx.size = 2.5 ** ((Number(e.target.value) - 50) / 50));
  $('words').value = fx.text;
  $('words').oninput = (e) => (fx.text = e.target.value);
  showGroup(fx.group);
  setEffect('none');

  return {
    get off() {
      return fx.effect === 'none';
    },
    // points: [x, y, z] in metres for every light, in order. sizes: lights on each string.
    place(points, sizes) {
      const n = points.length;
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const p of points) {
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], p[k]);
          hi[k] = Math.max(hi[k], p[k]);
        }
      }
      // Fitted into the box from -1 to 1 that the effects work in.
      const half = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-6) / 2;
      const flat = hi[2] - lo[2] < half * 0.04; // lights all on one wall
      const pos = new Float32Array(n * 3);
      points.forEach((p, i) => {
        for (let k = 0; k < 3; k++) pos[i * 3 + k] = (p[k] - (lo[k] + hi[k]) / 2) / half;
      });
      if (n) engine.setLights({ pos, ok: new Uint8Array(n).fill(1), strings: sizes, flat });
    },
    // The colours to show now: 3 bytes a light.
    render(now, count) {
      const out = fx.effect === 'none' ? null : engine.render(now, fx);
      if (out && out.length === count * 3) return out;
      if (idle.length !== count * 3) {
        idle = new Uint8Array(count * 3);
        for (let i = 0; i < count; i++) idle.set([150, 92, 38], i * 3);
      }
      return idle;
    },
  };
}
