// Where the lights are watched from, and which way is up. Words face that way, a slice starts from
// that side, and the tree on the screen is the tree as it is seen from the sofa.
//
// While the model is turned the real lights show which side is which: red on the left, blue on the
// right, white at the top. So there is no need to recognise the model: stand where you will watch
// from, and turn it until the real lights run from red to blue, left to right.

import { link } from './link.js';
import { draw, modelOf, place, turnable } from './tree.js';
import { bar, h, sheet, toast } from './ui.js';

const rad = Math.PI / 180;
const sideways = (l) => (Math.abs(l) < 0.5 ? 'Straight' : `${Math.abs(Math.round(l))}° to the ${l > 0 ? 'left' : 'right'}`);

export function openStand() {
  const { layout } = link;
  if (!layout?.map) return toast('There is nothing to turn yet: scan the lights first.');
  const { id } = layout.map;
  const sheetLike = layout.flat; // (lying down, or seen from one spot: it only turns round as a picture does)
  // The layout as it is without its lean, which is put back in the drawing: it can then be changed.
  const was = { yaw: layout.yaw || 0, lean: layout.lean || 0 };
  const pos = layout.pos.slice();
  const [c, s] = [Math.cos(was.lean * rad), Math.sin(was.lean * rad)];
  for (let i = 0; i < layout.n; i++) {
    const [x, y] = [pos[i * 3], pos[i * 3 + 1]];
    pos[i * 3] = x * c + y * s;
    pos[i * 3 + 1] = -x * s + y * c;
  }
  const model = modelOf({ ...layout, pos }, 900);
  let lean = was.lean;
  let open = true;
  const canvas = h('canvas', { class: 'stand', 'aria-label': 'The lights, seen from where you watch. Drag to turn them.' });
  const turn = sheetLike ? { yaw: 0, spin: 0, held: false, coast() {} } : turnable(canvas, { yaw: 0 });
  const around = bar({ label: 'Turn', min: -180, max: 180, value: 0, onmove: (v) => ((turn.yaw = v * rad), (turn.spin = 0)) });
  const most = sheetLike ? 180 : Math.max(30, Math.ceil(Math.abs(lean))); // (the older app's slider goes right round)
  const up = bar({ label: sheetLike ? 'Turn' : 'Lean', min: -most, max: most, value: lean, say: sideways, onmove: (v) => (lean = v) });
  const straight = h('button', { class: 'pill', style: { background: 'var(--up2)' }, onclick: () => up.set((lean = 0), true) }, sheetLike ? 'As it was scanned' : 'Stand it straight');
  const saved = async () => {
    const next = { yaw: was.yaw + turn.yaw, lean };
    if (Math.abs(turn.yaw) < 0.01 && lean === was.lean) return;
    await link.do('scan-stand', { id, ...next }).catch(() => {});
    toast('Kept. Everything now faces you.', 'Undo', () => link.do('scan-stand', { id, ...was }).catch(() => {}));
  };
  const made = sheet({
    title: sheetLike ? 'Which way is up' : 'Where you watch from', tall: true,
    onclose() {
      open = false;
      saved().then(() => link.do('carry-on', {}, { quiet: true }).catch(() => {}));
    },
    body: [h('p', { class: 'quiet' }, 'Stand where you usually watch. Turn the picture until the real lights are red on your left, blue on your right.'), canvas, sheetLike ? null : around, up,
      h('div', { class: 'row gap' }, straight)],
  });
  made.box.querySelector('.scroller').classList.add('steady');

  // One set of colours for the screen and the real lights.
  const rgb = new Uint8Array(layout.n * 3);
  let sentAt = 0;
  let sent = '';
  let last = 0;
  const step = (t) => {
    if (!open) return;
    requestAnimationFrame(step);
    if (t - last < 26) return;
    turn.coast(Math.min(0.1, (t - last) / 1000));
    last = t;
    if (turn.held || turn.spin) around.set((Math.atan2(Math.sin(turn.yaw), Math.cos(turn.yaw)) / rad), true);
    const at = place(model, 100, 100, turn.yaw, 1, lean * rad);
    const xs = at.map((p) => p.x);
    const ys = at.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    for (const p of at) {
      const x = (p.x - x0) / (x1 - x0 || 1);
      rgb.set((p.y - y0) / (y1 - y0 || 1) < 0.1 ? [200, 200, 200] : [255 * (1 - x) ** 1.4, 0, 255 * x ** 1.4], p.i * 3);
    }
    draw(canvas, model, rgb, { yaw: turn.yaw, lean: lean * rad });
    const now = `${turn.yaw.toFixed(2)},${lean}`;
    // (Sent when it changes, and now and then so that the server knows somebody is still at it.)
    if (t - sentAt > (now === sent ? 3000 : 110)) {
      sentAt = t;
      sent = now;
      link.show(rgb.map((v) => v * 0.6)).catch(() => {});
    }
  };
  requestAnimationFrame(step);
}
