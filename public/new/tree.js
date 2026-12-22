// Draws the lights where they really are, on whatever they are hung on. Nobody has told this page
// what that is; but the light of real bulbs falls on what is round them, so a scatter of small
// flecks is laid between neighbouring lights, each lit by the lights nearest to it. On a tree they
// look like needles.
//
//   modelOf(layout, flecks)   what is needed to draw a layout (made once)
//   draw(canvas, model, rgb, { yaw, gain, zoom, lean })
//   place(model, W, H, yaw)   where each light falls on a picture W by H: [{ i, x, y, near, s }]
// (lean, in radians: the whole thing leant to one side as it is looked at, as in layout.js.)
//
// All pictures, large and small, are made on one hidden WebGL canvas and copied out: a page may
// have only a few such canvases, and the wall of patterns wants dozens of pictures.

const TILT = 0.15; // looked at from a little above
const FAR = 4.6; // from the eye to the middle of the lights, in the layout's measure

const seeded = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);

export function modelOf({ n, pos, ok }, flecks = 1500) {
  const lit = [];
  for (let i = 0; i < n; i++) if (ok[i]) lit.push(i);
  // About the upright line through the middle, which is what a tree is turned about.
  const mid = [0, 1, 2].map((c) => lit.reduce((s, i) => s + pos[i * 3 + c], 0) / (lit.length || 1));
  const ys = lit.map((i) => pos[i * 3 + 1]);
  mid[1] = (Math.min(...ys) + Math.max(...ys)) / 2 || 0;
  const at = new Float32Array(n * 3);
  let round = 0.05;
  let tall = 0.05;
  for (const i of lit) {
    for (let c = 0; c < 3; c++) at[i * 3 + c] = pos[i * 3 + c] - mid[c];
    round = Math.max(round, Math.hypot(at[i * 3], at[i * 3 + 2]));
    tall = Math.max(tall, Math.abs(at[i * 3 + 1]));
  }
  // Each light's neighbours, the nearest first. (Of a great many lights, only a share are looked through.)
  const near = new Map();
  const step = Math.max(1, Math.ceil(lit.length / 500));
  const pool = lit.filter((_, k) => k % step === 0);
  const d2 = (i, x, y, z) => (at[i * 3] - x) ** 2 + (at[i * 3 + 1] - y) ** 2 + (at[i * 3 + 2] - z) ** 2;
  for (const i of pool) near.set(i, pool.filter((j) => j !== i).map((j) => [j, d2(j, at[i * 3], at[i * 3 + 1], at[i * 3 + 2])]).sort((a, b) => a[1] - b[1]).slice(0, 9).map((q) => q[0]));
  const rnd = seeded(7);
  const bell = () => rnd() + rnd() + rnd() - 1.5;
  const m = pool.length > 2 ? flecks : 0;
  const fleck = { m, at: new Float32Array(m * 3), from: new Uint16Array(m * 3), share: new Float32Array(m * 3) };
  const gap = pool.map((i) => Math.sqrt(d2(near.get(i)?.[2] ?? i, at[i * 3], at[i * 3 + 1], at[i * 3 + 2]))).sort((a, b) => a - b)[pool.length >> 1] || 0.1;
  for (let k = 0; k < m; k++) {
    const i = pool[(rnd() * pool.length) | 0];
    const round_ = near.get(i);
    const j = round_[(rnd() * Math.min(7, round_.length)) | 0];
    const t = rnd();
    const p = [0, 1, 2].map((c) => at[i * 3 + c] * (1 - t) + at[j * 3 + c] * t + bell() * gap * 0.5);
    fleck.at.set(p, k * 3);
    [i, ...round_, ...near.get(j)].filter((q, w, all) => all.indexOf(q) === w).map((q) => [q, d2(q, ...p)]).sort((a, b) => a[1] - b[1]).slice(0, 3).forEach(([q, d], w) => {
      fleck.from[k * 3 + w] = q;
      fleck.share[k * 3 + w] = 0.55 / (1 + d / (gap * gap * 0.16)) * (0.5 + 0.8 * rnd());
    });
  }
  const bulbs = new Float32Array(lit.length * 3);
  lit.forEach((i, k) => bulbs.set(at.subarray(i * 3, i * 3 + 3), k * 3));
  return { n, lit, at, bulbs, round, tall, mid, fleck, colours: new Float32Array(Math.max(n, m) * 3) };
}

const scaleFor = (model, W, H, zoom) => Math.min(W / (model.round * 2.5 + 0.12), H / (model.tall * 2.24 + model.round * 0.4 + 0.12)) * zoom;

export function place(model, W, H, yaw, zoom = 1, lean = 0) {
  const s = scaleFor(model, W, H, zoom);
  const [c, d, ct, st] = [Math.cos(yaw), Math.sin(yaw), Math.cos(TILT), Math.sin(TILT)];
  const [cl, sl] = [Math.cos(lean), Math.sin(lean)];
  const { at } = model;
  return model.lit.map((i) => {
    const x0 = at[i * 3] * c + at[i * 3 + 2] * d;
    const z0 = at[i * 3 + 2] * c - at[i * 3] * d;
    const x = x0 * cl - at[i * 3 + 1] * sl;
    const y0 = x0 * sl + at[i * 3 + 1] * cl;
    const y = y0 * ct - z0 * st;
    const z = z0 * ct + y0 * st;
    const p = FAR / (FAR - z);
    return { i, x: W / 2 + x * s * p, y: H / 2 - y * s * p, near: 0.5 + z / (2 * model.round), s };
  });
}

// ---- the drawing ----

const VERTEX = `
attribute vec3 at; attribute vec3 colour;
uniform vec4 turn; uniform vec2 scale; uniform vec2 lean; uniform vec4 look; // turn: cos, sin of yaw, then of tilt; look: size, lift, reach round, dim
varying vec3 c; varying float n;
void main() {
  float x0 = at.x * turn.x + at.z * turn.y;
  float z0 = at.z * turn.x - at.x * turn.y;
  float x = x0 * lean.x - at.y * lean.y;
  float y0 = x0 * lean.y + at.y * lean.x;
  float y = y0 * turn.z - z0 * turn.w;
  float z = z0 * turn.z + y0 * turn.w;
  float p = ${FAR.toFixed(1)} / (${FAR.toFixed(1)} - z);
  n = clamp(0.5 + z / (2.0 * look.z), 0.0, 1.0);
  c = pow(max(colour, 0.0), vec3(look.y)) * mix(look.w, 1.0, n);
  gl_Position = vec4(x * scale.x * p, y * scale.y * p, 0.0, 1.0);
  gl_PointSize = max(1.0, look.x * p * mix(0.8, 1.15, n));
}`;
const FRAGMENT = `
precision mediump float;
varying vec3 c; varying float n;
uniform int kind; uniform float soft;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  vec3 o;
  float top = max(c.r, max(c.g, c.b));
  if (kind == 0) o = c * (1.0 - d * d) * soft;                       // a fleck
  else if (kind == 1) { float g = exp(-d * d * 4.5) - 0.011; o = c * g * 0.35 * soft; }  // the glow round a bulb
  else {                                                       // the bulb: white at the heart
    float g = 1.0 - smoothstep(0.55, 1.0, d);
    o = (c + vec3(top * 0.55) * (1.0 - d)) * g + vec3(0.085, 0.082, 0.075) * g * (1.0 - min(1.0, top * 6.0)) * mix(0.5, 1.2, n);
  }
  gl_FragColor = vec4(o, clamp(max(o.r, max(o.g, o.b)), 0.0, 1.0));
}`;

let gl = null;
let use = null;
const sheet = document.createElement('canvas');
function begin() {
  gl = sheet.getContext('webgl', { alpha: true, antialias: false, depth: false, premultipliedAlpha: true, preserveDrawingBuffer: false });
  if (!gl) return false;
  const part = (type, text) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, text);
    gl.compileShader(s);
    return s;
  };
  const program = gl.createProgram();
  gl.attachShader(program, part(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, part(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return (gl = null), false;
  gl.useProgram(program);
  use = Object.fromEntries(['turn', 'scale', 'lean', 'look', 'kind', 'soft'].map((u) => [u, gl.getUniformLocation(program, u)]));
  use.at = gl.getAttribLocation(program, 'at');
  use.colour = gl.getAttribLocation(program, 'colour');
  use.places = gl.createBuffer();
  use.colours = gl.createBuffer();
  gl.enableVertexAttribArray(use.at);
  gl.enableVertexAttribArray(use.colour);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(0, 0, 0, 0);
  return true;
}
let able = null;
sheet.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  gl = null;
});
sheet.addEventListener('webglcontextrestored', () => (able = null));

function points(places, colours, count) {
  gl.bindBuffer(gl.ARRAY_BUFFER, use.places);
  gl.bufferData(gl.ARRAY_BUFFER, places, gl.DYNAMIC_DRAW);
  gl.vertexAttribPointer(use.at, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, use.colours);
  gl.bufferData(gl.ARRAY_BUFFER, colours.subarray(0, count * 3), gl.DYNAMIC_DRAW);
  gl.vertexAttribPointer(use.colour, 3, gl.FLOAT, false, 0, 0);
}

// rgb: 3 bytes (or numbers 0..255) a light, or null for lights that are off.
export function draw(canvas, model, rgb, { yaw = 0, gain = 1, zoom = 1, lean = 0 } = {}) {
  const dpr = Math.min(2.5, devicePixelRatio || 1);
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (!W || !H || !model) return;
  const w = Math.round(W * dpr);
  const hh = Math.round(H * dpr);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== hh) canvas.height = hh;
  const g = (canvas.pen ||= canvas.getContext('2d'));
  g.clearRect(0, 0, w, hh);
  able ??= begin();
  if (!able || !gl) return plainly(g, dpr, W, H, model, rgb, yaw, gain, zoom, lean);
  if (sheet.width < w || sheet.height < hh) {
    sheet.width = Math.max(sheet.width, w);
    sheet.height = Math.max(sheet.height, hh);
  }
  gl.viewport(0, 0, w, hh);
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(0, 0, w, hh);
  gl.clear(gl.COLOR_BUFFER_BIT);
  const s = scaleFor(model, W, H, zoom);
  const bulb = s * dpr * Math.min(0.036, 0.36 / Math.sqrt(model.lit.length || 1)) + 1.2 * dpr;
  gl.uniform4f(use.turn, Math.cos(yaw), Math.sin(yaw), Math.cos(TILT), Math.sin(TILT));
  gl.uniform2f(use.scale, (2 * s) / W, (2 * s) / H);
  gl.uniform2f(use.lean, Math.cos(lean), Math.sin(lean));
  // In a small picture the glows lie closer together, and would run into one white blot.
  const small = Math.min(1, W / 260);
  gl.uniform1f(use.soft, 0.42 + 0.58 * small);
  const c = model.colours;
  const { fleck } = model;
  if (fleck.m) {
    // What each fleck is lit by; and a little of the night, so that the shape is there with the lights off.
    for (let k = 0; k < fleck.m * 3; k += 3) {
      let r = 0.011;
      let gr = 0.015;
      let b = 0.013;
      if (rgb) {
        for (let q = k; q < k + 3; q++) {
          const v = (fleck.share[q] * gain) / 255;
          const o = fleck.from[q] * 3;
          r += rgb[o] * v;
          gr += rgb[o + 1] * v;
          b += rgb[o + 2] * v;
        }
      }
      c[k] = r;
      c[k + 1] = gr;
      c[k + 2] = b;
    }
    points(fleck.at, c, fleck.m);
    gl.uniform1i(use.kind, 0);
    gl.uniform4f(use.look, s * dpr * 0.017 + 0.7 * dpr, 0.8, model.round, 0.22);
    gl.drawArrays(gl.POINTS, 0, fleck.m);
  }
  const count = model.lit.length;
  for (let k = 0; k < count; k++) for (let q = 0; q < 3; q++) c[k * 3 + q] = rgb ? (rgb[model.lit[k] * 3 + q] / 255) * gain : 0;
  points(model.bulbs, c, count);
  gl.uniform1i(use.kind, 1);
  gl.uniform4f(use.look, bulb * (5 + 3 * small), 0.75, model.round, 0.4);
  gl.drawArrays(gl.POINTS, 0, count);
  gl.uniform1i(use.kind, 2);
  gl.uniform4f(use.look, bulb, 0.6, model.round, 0.42);
  gl.drawArrays(gl.POINTS, 0, count);
  g.drawImage(sheet, 0, sheet.height - hh, w, hh, 0, 0, w, hh);
}

// Without WebGL: the bulbs alone.
function plainly(g, dpr, W, H, model, rgb, yaw, gain, zoom, lean) {
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.globalCompositeOperation = 'lighter';
  for (const p of place(model, W, H, yaw, zoom, lean).sort((a, b) => a.near - b.near)) {
    const c = [0, 1, 2].map((k) => 255 * (((rgb?.[p.i * 3 + k] || 0) / 255) * gain) ** 0.7);
    const top = Math.max(...c);
    const r = p.s * 0.014 + 0.6;
    if (top < 14) {
      g.fillStyle = 'rgba(120,118,112,.3)';
      g.beginPath();
      g.arc(p.x, p.y, r * 0.7, 0, 7);
      g.fill();
      continue;
    }
    for (const [size, a] of [[5, 0.07], [2.8, 0.16], [1, 1]]) {
      g.fillStyle = `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a * (0.45 + 0.55 * p.near)})`;
      g.beginPath();
      g.arc(p.x, p.y, r * size, 0, 7);
      g.fill();
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
}

// ---- turning it with a finger ----

// Makes a canvas turnable: { yaw } moves with a drag and coasts to a stop. ontap(x, y) for a touch
// that was not a drag.
export function turnable(canvas, { yaw = 0, ontap } = {}) {
  const t = { yaw, spin: 0, held: false, touchedAt: -1e9 };
  let from = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (from) return;
    canvas.setPointerCapture(e.pointerId);
    from = { id: e.pointerId, x: e.clientX, x0: e.clientX, y0: e.clientY, at: performance.now(), moved: false };
    t.spin = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (from?.id !== e.pointerId) return;
    if (!from.moved && Math.hypot(e.clientX - from.x0, e.clientY - from.y0) < 7) return;
    from.moved = t.held = true;
    t.spin = ((e.clientX - from.x) / canvas.clientWidth) * 3.6;
    t.yaw += t.spin;
    from.x = e.clientX;
    t.touchedAt = performance.now();
  });
  const end = (e) => {
    if (from?.id !== e.pointerId) return;
    const box = canvas.getBoundingClientRect();
    if (!from.moved && e.type === 'pointerup' && performance.now() - from.at < 600) ontap?.(e.clientX - box.left, e.clientY - box.top);
    if (performance.now() - t.touchedAt > 90) t.spin = 0; // (held still before letting go)
    from = null;
    t.held = false;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  // Once a frame, dt in seconds.
  t.coast = (dt) => {
    if (t.held || !t.spin) return;
    t.yaw += t.spin * dt * 60;
    t.spin *= 0.93 ** (dt * 60);
    if (Math.abs(t.spin) < 1e-4) t.spin = 0;
  };
  return t;
}
