// The shape the lights make, worked out once from where they are. Effects that want to follow
// the object itself (climb its trunk, wrap round it, light its surface) read these, rather than
// treating the lights as loose points in a box.
//
// shapeOf(L, sure) -> {
//   axis: [x, y, z]   the direction the shape runs in ("up" for a tree, along a garland)
//   h:    0..1 along that axis                      fill: the same, by count (0.5 = half the lights are below)
//   ang:  angle round the shape's centre-line       out:  0 at the centre-line .. 1 at the tips, for that height
//   skin: 0 buried .. 1 on the surface              nx, ny, nz: which way the surface faces there
//   even: brightness that evens out bunched and sparse lights (about 0.6 .. 1.5)
//   path: 0..1, how far from the base, travelling from light to light
//   near: the nearest lights to each (NEAR of them, -1 where there are none), nearest first
//   from(seeds) -> distance of every light from the nearest seed, travelling from light to light
//   span: the length of the longest such journey from the base, in the box's units
// }
// `sure[i]` is true where light i was located directly (not placed by guesswork along its string):
// the centre-line and widths are measured from those alone.

export const NEAR = 8;

export function shapeOf(L, sure = null) {
  const { n, lit } = L;
  const X = [L.x, L.y, L.z];
  const S = {
    axis: [0, 1, 0],
    h: new Float32Array(n), fill: new Float32Array(n), ang: new Float32Array(n), out: new Float32Array(n),
    skin: new Float32Array(n), nx: new Float32Array(n), ny: new Float32Array(n), nz: new Float32Array(n),
    even: new Float32Array(n).fill(1), path: new Float32Array(n),
    near: new Int32Array(n * NEAR).fill(-1), gap: new Float32Array(n * NEAR),
    span: 1,
    from: () => new Float32Array(n),
  };
  if (lit.length < 4) return S;
  const good = sure ? lit.filter((i) => sure[i]) : lit;
  const core = good.length >= 8 ? good : lit; // the lights the measurements are taken from

  // ---- the axis: upright, unless the shape is clearly long in some other direction ----
  const mean = [0, 1, 2].map((k) => core.reduce((s, i) => s + X[k][i], 0) / core.length);
  if (!L.flat) {
    const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const i of core) {
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += (X[a][i] - mean[a]) * (X[b][i] - mean[b]);
    }
    let v = [0.3, 1, 0.2];
    for (let round = 0; round < 40; round++) {
      const w = C.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
      const len = Math.hypot(...w) || 1;
      v = w.map((c) => c / len);
    }
    const along = v[0] * (C[0][0] * v[0] + C[0][1] * v[1] + C[0][2] * v[2]) + v[1] * (C[1][0] * v[0] + C[1][1] * v[1] + C[1][2] * v[2]) + v[2] * (C[2][0] * v[0] + C[2][1] * v[1] + C[2][2] * v[2]);
    // Twice as long that way as it is tall, and that way is nowhere near upright: follow it.
    if (along > C[1][1] * 4 && Math.abs(v[1]) < 0.5) S.axis = v[1] < 0 || (v[1] === 0 && v[0] < 0) ? v.map((c) => -c) : v;
  }
  const A = S.axis;
  // Two directions at right angles to the axis, to measure angles round it with.
  const ref = Math.abs(A[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const dot = ref[0] * A[0] + ref[1] * A[1] + ref[2] * A[2];
  let U = ref.map((c, k) => c - A[k] * dot);
  const ul = Math.hypot(...U);
  U = U.map((c) => c / ul);
  const V = [A[1] * U[2] - A[2] * U[1], A[2] * U[0] - A[0] * U[2], A[0] * U[1] - A[1] * U[0]];

  // ---- height along the axis ----
  const t = new Float32Array(n);
  for (const i of lit) t[i] = X[0][i] * A[0] + X[1][i] * A[1] + X[2][i] * A[2];
  const ts = core.map((i) => t[i]).sort((a, b) => a - b);
  const lo = ts[Math.floor(ts.length * 0.01)];
  const hi = ts[Math.ceil(ts.length * 0.99) - 1];
  const tall = hi - lo || 1;
  for (const i of lit) S.h[i] = Math.min(1, Math.max(0, (t[i] - lo) / tall));
  const byHeight = [...lit].sort((a, b) => t[a] - t[b]);
  byHeight.forEach((i, k) => (S.fill[i] = lit.length > 1 ? k / (lit.length - 1) : 0));

  // ---- the centre-line and the width, slice by slice up the axis ----
  const slices = Math.max(3, Math.min(14, Math.round(core.length / 12)));
  const sliceOf = (i) => Math.min(slices - 1, Math.floor(S.h[i] * slices));
  const cu = new Float32Array(slices);
  const cv = new Float32Array(slices);
  const cn = new Float32Array(slices);
  const pu = new Float32Array(n);
  const pv = new Float32Array(n);
  for (const i of lit) {
    pu[i] = X[0][i] * U[0] + X[1][i] * U[1] + X[2][i] * U[2];
    pv[i] = X[0][i] * V[0] + X[1][i] * V[1] + X[2][i] * V[2];
  }
  for (const i of core) {
    const s = sliceOf(i);
    cu[s] += pu[i];
    cv[s] += pv[i];
    cn[s]++;
  }
  // Empty and thin slices borrow from their neighbours; then smooth, so the line does not jump.
  const all = [core.reduce((s, i) => s + pu[i], 0) / core.length, core.reduce((s, i) => s + pv[i], 0) / core.length];
  let lineU = Array.from(cu, (v, s) => (v + all[0] * 3) / (cn[s] + 3));
  let lineV = Array.from(cv, (v, s) => (v + all[1] * 3) / (cn[s] + 3));
  const soften = (list) => list.map((v, s) => (list[Math.max(0, s - 1)] + v * 2 + list[Math.min(slices - 1, s + 1)]) / 4);
  lineU = soften(soften(lineU));
  lineV = soften(soften(lineV));
  const between = (list, h) => {
    const p = Math.min(slices - 1, Math.max(0, h * slices - 0.5));
    const a = Math.floor(p);
    const b = Math.min(slices - 1, a + 1);
    return list[a] + (list[b] - list[a]) * (p - a);
  };
  const rad = new Float32Array(n);
  for (const i of lit) {
    const du = pu[i] - between(lineU, S.h[i]);
    const dv = pv[i] - between(lineV, S.h[i]);
    rad[i] = Math.hypot(du, dv);
    S.ang[i] = Math.atan2(dv, du);
  }
  // The width of each slice: nearly its furthest light.
  let wide = Array.from({ length: slices }, (_, s) => {
    const list = core.filter((i) => sliceOf(i) === s).map((i) => rad[i]).sort((a, b) => a - b);
    return list.length >= 3 ? list[Math.floor(list.length * 0.9)] : 0;
  });
  const widest = Math.max(...wide, 1e-6);
  wide = soften(wide.map((w) => w || widest * 0.5)).map((w) => Math.max(w, widest * 0.08));
  for (const i of lit) S.out[i] = Math.min(1, rad[i] / between(wide, S.h[i]));

  // ---- neighbours ----
  const m = lit.length;
  const dist = (a, b) => Math.hypot(X[0][a] - X[0][b], X[1][a] - X[1][b], X[2][a] - X[2][b]);
  const closeness = new Float32Array(n);
  for (const i of lit) {
    const best = []; // [distance, light], nearest first, at most NEAR
    for (let q = 0; q < m; q++) {
      const j = lit[q];
      if (j === i) continue;
      const d = dist(i, j);
      if (best.length === NEAR && d >= best[NEAR - 1][0]) continue;
      let at = best.length;
      while (at > 0 && best[at - 1][0] > d) at--;
      best.splice(at, 0, [d, j]);
      if (best.length > NEAR) best.pop();
    }
    best.forEach(([d, j], k) => {
      S.near[i * NEAR + k] = j;
      S.gap[i * NEAR + k] = d;
    });
    closeness[i] = best.reduce((s, b) => s + b[0], 0) / (best.length || 1);
  }

  // ---- bunched or sparse: a brightness that evens the two out ----
  const usual = [...lit].map((i) => closeness[i]).sort((a, b) => a - b)[m >> 1] || 1;
  for (const i of lit) S.even[i] = Math.min(1.5, Math.max(0.6, Math.sqrt(closeness[i] / usual)));

  // ---- surface: a light whose neighbours all lie to one side of it is on the outside ----
  const lop = new Float32Array(n);
  for (const i of lit) {
    let sx = 0, sy = 0, sz = 0, count = 0;
    for (let k = 0; k < NEAR; k++) {
      const j = S.near[i * NEAR + k];
      if (j < 0) break;
      const d = S.gap[i * NEAR + k] || 1e-6;
      sx += (X[0][i] - X[0][j]) / d;
      sy += (X[1][i] - X[1][j]) / d;
      sz += (X[2][i] - X[2][j]) / d;
      count++;
    }
    const len = Math.hypot(sx, sy, sz);
    lop[i] = count ? len / count : 0;
    // Which way it faces: away from its neighbours, steadied by "outwards from the centre-line".
    const ca = Math.cos(S.ang[i]);
    const sa = Math.sin(S.ang[i]);
    const ox = U[0] * ca + V[0] * sa;
    const oy = U[1] * ca + V[1] * sa;
    const oz = U[2] * ca + V[2] * sa;
    const w = len > 1e-6 ? 1 / len : 0;
    let nx = sx * w + ox * 0.6;
    let ny = sy * w + oy * 0.6;
    let nz = L.flat ? 0 : sz * w + oz * 0.6;
    const nl = Math.hypot(nx, ny, nz) || 1;
    S.nx[i] = nx / nl;
    S.ny[i] = ny / nl;
    S.nz[i] = nz / nl;
  }
  // Rank it, mix in how far out the light is, and smooth over neighbours.
  const ranked = [...lit].sort((a, b) => lop[a] - lop[b]);
  const raw = new Float32Array(n);
  ranked.forEach((i, k) => (raw[i] = 0.35 * (m > 1 ? k / (m - 1) : 1) + 0.65 * S.out[i]));
  for (const i of lit) {
    let sum = raw[i] * 2;
    let count = 2;
    for (let k = 0; k < 4; k++) {
      const j = S.near[i * NEAR + k];
      if (j < 0) break;
      sum += raw[j];
      count++;
    }
    S.skin[i] = sum / count;
  }
  const skins = [...lit].map((i) => S.skin[i]).sort((a, b) => a - b);
  const s0 = skins[0];
  const s1 = skins[m - 1] - s0 || 1;
  for (const i of lit) S.skin[i] = (S.skin[i] - s0) / s1;

  // ---- journeys from light to light ----
  // Links: each light's nearest few, both ways, and its neighbours along the string.
  const links = Array.from({ length: n }, () => []);
  const link = (a, b, d) => {
    if (!links[a].some((e) => e[0] === b)) links[a].push([b, d]);
    if (!links[b].some((e) => e[0] === a)) links[b].push([a, d]);
  };
  for (const i of lit) {
    for (let k = 0; k < 5; k++) {
      const j = S.near[i * NEAR + k];
      if (j >= 0) link(i, j, S.gap[i * NEAR + k]);
    }
  }
  for (let i = 0; i + 1 < n; i++) {
    if (L.ok[i] && L.ok[i + 1] && L.str[i] === L.str[i + 1]) link(i, i + 1, dist(i, i + 1));
  }
  S.from = (seeds) => {
    const d = new Float32Array(n).fill(Infinity);
    const heap = []; // [distance, light], smallest first
    const push = (item) => {
      heap.push(item);
      let k = heap.length - 1;
      while (k > 0) {
        const up = (k - 1) >> 1;
        if (heap[up][0] <= heap[k][0]) break;
        [heap[up], heap[k]] = [heap[k], heap[up]];
        k = up;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let k = 0;
        for (;;) {
          let least = k;
          const a = k * 2 + 1;
          const b = a + 1;
          if (a < heap.length && heap[a][0] < heap[least][0]) least = a;
          if (b < heap.length && heap[b][0] < heap[least][0]) least = b;
          if (least === k) break;
          [heap[least], heap[k]] = [heap[k], heap[least]];
          k = least;
        }
      }
      return top;
    };
    for (const s of seeds) {
      d[s] = 0;
      push([0, s]);
    }
    while (heap.length) {
      const [far, i] = pop();
      if (far > d[i]) continue;
      for (const [j, step] of links[i]) {
        if (far + step < d[j]) {
          d[j] = far + step;
          push([d[j], j]);
        }
      }
    }
    // Lights cut off from every seed: as far as the furthest that was reached, and a bit.
    let most = 0;
    for (const i of lit) if (d[i] < Infinity && d[i] > most) most = d[i];
    for (let i = 0; i < n; i++) if (d[i] === Infinity) d[i] = most * 1.05;
    return d;
  };
  // The base: the lowest lights, nearest the centre-line first.
  const low = byHeight.slice(0, Math.max(3, Math.round(m * 0.04)));
  const base = low.sort((a, b) => rad[a] - rad[b]).slice(0, Math.max(1, Math.ceil(low.length / 2)));
  S.base = base;
  const far = S.from(base);
  S.span = Math.max(...lit.map((i) => far[i]), 1e-6);
  for (const i of lit) S.path[i] = far[i] / S.span;
  return S;
}
