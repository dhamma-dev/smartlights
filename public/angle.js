// Choosing where the lights are looked at from, once they are mapped in 3D, without calibrating
// from that spot: turn a model of the lights on the screen until it matches what you see.
//
// While it is turned, the real lights show which side is which: red on the left, blue on the
// right, white at the top. So the model never has to be recognised: stand where you will watch
// from and turn it until the real lights run red to blue, left to right.
//
// turn(p, yaw, pitch)  -> the 3D point as seen from that angle: [right, up, towards you]
// flatten(points, sure, angle) -> { aspect, points: [{ x, y, seen }] }, a viewpoint like a
//   calibration gives, as the lights would look from that angle
// pickAngle({ points, start, onTurn }) -> resolves to [yaw, pitch], or null if cancelled.
//   onTurn(rgb) is handed the colours for the real lights whenever the model moves.

export function turn(p, yaw, pitch) {
  const ca = Math.cos(yaw);
  const sa = Math.sin(yaw);
  const cb = Math.cos(pitch);
  const sb = Math.sin(pitch);
  const x = p[0] * ca + p[2] * sa;
  const z = -p[0] * sa + p[2] * ca;
  return [x, p[1] * cb - z * sb, p[1] * sb + z * cb];
}

// Where everything falls on a flat picture from that angle, fitted with a margin.
function layout(points, [yaw, pitch]) {
  const turned = points.map((p) => p && turn(p, yaw, pitch));
  const seen = turned.filter(Boolean);
  if (!seen.length) return { turned, aspect: 1, place: () => ({ x: -1, y: -1 }) };
  const xs = seen.map((p) => p[0]);
  const ys = seen.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  let w = (Math.max(...xs) - Math.min(...xs)) * 1.16 || 1;
  let h = (Math.max(...ys) - Math.min(...ys)) * 1.16 || 1;
  // Not too thin a picture either way.
  w = Math.max(w, h * 0.5);
  h = Math.max(h, w * 0.5);
  return { turned, aspect: w / h, place: (p) => ({ x: (p[0] - cx) / w + 0.5, y: 0.5 - (p[1] - cy) / h }) };
}

export function flatten(points, sure, angle) {
  const { turned, aspect, place } = layout(points, angle);
  return {
    aspect,
    points: turned.map((p, i) => (p ? { ...place(p), seen: !sure || !!sure[i] } : { x: -1, y: -1, seen: false })),
  };
}

// Red on the left shading through purple to blue on the right; the top tenth white.
function sideColour(x, y) {
  if (y < 0.1) return [255, 255, 255];
  const t = Math.min(1, Math.max(0, x));
  return [255 * (1 - t), 0, 255 * t];
}

export function pickAngle({ points, start = [0, 0], onTurn = () => {} }) {
  return new Promise((resolve) => {
    let [yaw, pitch] = start;
    const box = document.createElement('div');
    box.className = 'angle-picker';
    box.innerHTML = `
      <canvas></canvas>
      <div class="angle-foot">
        <p>Stand where you will watch from. Drag to turn the model until the real lights run <b style="color:#ff6b6b">red</b> on your left to <b style="color:#6b9dff">blue</b> on your right, with <b>white</b> at the top.</p>
        <div class="row">
          <button class="primary" data-do="use">Use this angle</button>
          <button data-do="cancel">Cancel</button>
        </div>
      </div>`;
    document.body.append(box);
    const canvas = box.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const rgb = new Uint8Array(points.length * 3);
    let sentAt = 0;
    let later = 0;

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const { turned, aspect, place } = layout(points, [yaw, pitch]);
      // The picture, as large as fits, in the middle.
      const w = Math.min(W, H * aspect) * 0.94;
      const h = w / aspect;
      const left = (W - w) / 2;
      const top = (H - h) / 2;
      const zs = turned.filter(Boolean).map((p) => p[2]);
      const near = Math.max(...zs);
      const deep = near - Math.min(...zs) || 1;
      // Furthest first, so nearer lights are drawn over them, larger and brighter.
      const order = turned.map((p, i) => i).filter((i) => turned[i]).sort((a, b) => turned[a][2] - turned[b][2]);
      rgb.fill(0);
      for (const i of order) {
        const at = place(turned[i]);
        const c = sideColour(at.x, at.y);
        rgb.set(c, i * 3);
        const front = 1 - (near - turned[i][2]) / deep; // 0 at the back .. 1 at the front
        ctx.globalAlpha = 0.35 + 0.65 * front;
        ctx.fillStyle = `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
        ctx.beginPath();
        ctx.arc(left + at.x * w, top + at.y * h, 2.2 + 2.6 * front, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      // The real lights follow, a few times a second at most.
      clearTimeout(later);
      const wait = 80 - (performance.now() - sentAt);
      const send = () => {
        sentAt = performance.now();
        onTurn(rgb);
      };
      if (wait <= 0) send();
      else later = setTimeout(send, wait);
    };

    let held = null;
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      held = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!held) return;
      // Dragging right brings the left side round to the front, as turning a real object would.
      yaw += ((e.clientX - held.x) / canvas.clientWidth) * Math.PI;
      pitch = Math.max(-1.4, Math.min(1.4, pitch + ((e.clientY - held.y) / canvas.clientHeight) * Math.PI));
      held = { x: e.clientX, y: e.clientY };
      draw();
    });
    for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => (held = null));
    window.addEventListener('resize', draw);

    const done = (answer) => {
      clearTimeout(later);
      window.removeEventListener('resize', draw);
      box.remove();
      resolve(answer);
    };
    box.querySelector('[data-do=use]').onclick = () => done([yaw, pitch]);
    box.querySelector('[data-do=cancel]').onclick = () => done(null);
    draw();
  });
}
