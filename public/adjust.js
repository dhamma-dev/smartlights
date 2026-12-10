// Bundle adjustment: given a rough 3D map (where the lights are, where each picture was taken
// from, how zoomed the camera is), nudge all of it together until every light projects as
// closely as possible to where each picture actually shows it. Sightings that will not fit
// (a misread light, a reflection) are given little say rather than being allowed to drag
// everything else out of place.
//
// It is the standard method of photogrammetry: Levenberg-Marquardt steps, with the lights
// eliminated first (the Schur complement) so that only a small system of the cameras is solved.

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const apply = (R, p) => [
  R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2],
  R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2],
  R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2],
];

// The rotation for a small turn w (axis times angle), applied before R.
function turned(R, w) {
  const angle = Math.hypot(w[0], w[1], w[2]);
  if (angle < 1e-12) return R;
  const axis = w.map((v) => v / angle);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const cols = [0, 1, 2].map((j) => {
    const v = [R[0][j], R[1][j], R[2][j]];
    const x = cross(axis, v);
    const d = axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2];
    return v.map((vi, i) => vi * c + x[i] * s + axis[i] * d * (1 - c));
  });
  return [0, 1, 2].map((i) => [cols[0][i], cols[1][i], cols[2][i]]);
}

function inverse3(m) {
  const d =
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  if (!(Math.abs(d) > 1e-300)) return null;
  return [
    (m[4] * m[8] - m[5] * m[7]) / d, (m[2] * m[7] - m[1] * m[8]) / d, (m[1] * m[5] - m[2] * m[4]) / d,
    (m[5] * m[6] - m[3] * m[8]) / d, (m[0] * m[8] - m[2] * m[6]) / d, (m[2] * m[3] - m[0] * m[5]) / d,
    (m[3] * m[7] - m[4] * m[6]) / d, (m[1] * m[6] - m[0] * m[7]) / d, (m[0] * m[4] - m[1] * m[3]) / d,
  ];
}

// Solves A x = b for a symmetric positive A (n x n, row-major), by Cholesky. Null if it is not.
function solveSymmetric(A, b, n) {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i * n + j];
      for (let k = 0; k < j; k++) sum -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (!(sum > 1e-300)) return null;
        L[i * n + i] = Math.sqrt(sum);
      } else L[i * n + j] = sum / L[j * n + j];
    }
  }
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) x[i] -= L[i * n + k] * x[k];
    x[i] /= L[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i] -= L[k * n + i] * x[k];
    x[i] /= L[i * n + i];
  }
  return x;
}

// seen[v][k]: where picture v shows light k, [x, y] from the picture's centre in units of its
// longer side, or null. cams[v]: { R, t } or null (not placed). X[k]: [x, y, z] or null.
// f: the zoom, in the same units. `fixed` is the picture that stays put, pinning the whole map.
// options.tight: how far off a sighting may be before it starts to lose its say.
// Returns { f, cams, X, typical, doubt } with the typical miss, and for each light how unsure
// its position is (in the map's units; null where not located). The inputs are left as they were.
export function adjust(seen, start, { fixed = 0, tight = 0.003, rounds = 25, zoom = true } = {}) {
  let f = start.f;
  let cams = start.cams.map((c) => c && { R: c.R.map((r) => [...r]), t: [...c.t] });
  let X = start.X.map((p) => p && [...p]);

  // The sightings to fit: light k in picture v.
  const sights = [];
  seen.forEach((list, v) => {
    if (!cams[v]) return;
    list.forEach((p, k) => p && X[k] && sights.push({ v, k, x: p[0], y: p[1] }));
  });
  const slot = new Int32Array(cams.length).fill(-1); // where each moving camera's six numbers go
  let nc = 0;
  cams.forEach((c, v) => {
    if (c && v !== fixed) slot[v] = 6 * nc++;
  });
  const zoomAt = zoom ? 6 * nc : -1;
  const N = 6 * nc + (zoom ? 1 : 0);
  const lights = [];
  const place = new Int32Array(X.length).fill(-1);
  X.forEach((p, k) => {
    if (p) {
      place[k] = lights.length;
      lights.push(k);
    }
  });
  if (!N || !sights.length) return { f, cams, X, typical: 0, doubt: X.map(() => null) };

  const say = (miss) => (miss <= tight ? 1 : tight / miss);
  const cost = (ff, cc, XX) => {
    let total = 0;
    for (const s of sights) {
      const p = apply(cc[s.v].R, XX[s.k]);
      const z = p[2] + cc[s.v].t[2];
      if (!(z > 1e-9)) return Infinity;
      const miss = Math.hypot((ff * (p[0] + cc[s.v].t[0])) / z - s.x, (ff * (p[1] + cc[s.v].t[1])) / z - s.y);
      total += miss <= tight ? miss * miss : tight * (2 * miss - tight);
    }
    return total;
  };

  let damping = 1e-3;
  let now = cost(f, cams, X);
  let lastV = null;
  for (let round = 0; round < rounds && now < Infinity; round++) {
    // Build the equations: U for the cameras (and zoom), V for each light, W linking them.
    const U = new Float64Array(N * N);
    const gc = new Float64Array(N);
    const V = lights.map(() => new Float64Array(9));
    const gp = lights.map(() => new Float64Array(3));
    const W = lights.map(() => new Map()); // light -> column in U -> three numbers
    const Jc = new Float64Array(7);
    for (const s of sights) {
      const cam = cams[s.v];
      const q = apply(cam.R, X[s.k]);
      const p = [q[0] + cam.t[0], q[1] + cam.t[1], q[2] + cam.t[2]];
      const iz = 1 / p[2];
      const u = f * p[0] * iz;
      const w = f * p[1] * iz;
      const ru = u - s.x;
      const rw = w - s.y;
      const weight = say(Math.hypot(ru, rw));
      // How the picture position changes with the point in the camera's own frame.
      const du = [f * iz, 0, -u * iz];
      const dw = [0, f * iz, -w * iz];
      const at = slot[s.v];
      const li = place[s.k];
      for (const [d, r, own] of [[du, ru, u], [dw, rw, w]]) {
        // By the light's position.
        const jp = [0, 1, 2].map((j) => d[0] * cam.R[0][j] + d[1] * cam.R[1][j] + d[2] * cam.R[2][j]);
        // By the camera's turn (about its own centre of the world, q) and shift, and the zoom.
        if (at >= 0) {
          Jc[0] = d[1] * -q[2] + d[2] * q[1];
          Jc[1] = d[0] * q[2] + d[2] * -q[0];
          Jc[2] = d[0] * -q[1] + d[1] * q[0];
          Jc[3] = d[0];
          Jc[4] = d[1];
          Jc[5] = d[2];
        }
        Jc[6] = own; // for a change in log zoom
        const cols = [];
        if (at >= 0) for (let a = 0; a < 6; a++) cols.push([at + a, Jc[a]]);
        if (zoomAt >= 0) cols.push([zoomAt, Jc[6]]);
        for (const [i, ji] of cols) {
          gc[i] -= weight * ji * r;
          for (const [j, jj] of cols) U[i * N + j] += weight * ji * jj;
          let link = W[li].get(i);
          if (!link) W[li].set(i, (link = [0, 0, 0]));
          for (let b = 0; b < 3; b++) link[b] += weight * ji * jp[b];
        }
        for (let a = 0; a < 3; a++) {
          gp[li][a] -= weight * jp[a] * r;
          for (let b = 0; b < 3; b++) V[li][a * 3 + b] += weight * jp[a] * jp[b];
        }
      }
    }
    lastV = V;

    let moved = false;
    for (let attempt = 0; attempt < 8 && !moved; attempt++) {
      // Take the lights out: S = U - sum W V^-1 W^T.
      const S = Float64Array.from(U);
      const rhs = Float64Array.from(gc);
      for (let i = 0; i < N; i++) S[i * N + i] += damping * (U[i * N + i] + 1e-12);
      const Vi = [];
      for (let li = 0; li < lights.length; li++) {
        const v = Float64Array.from(V[li]);
        for (let a = 0; a < 3; a++) v[a * 4] += damping * (v[a * 4] + 1e-12);
        const inv = inverse3(v);
        Vi.push(inv);
        if (!inv) continue;
        const links = [...W[li]];
        const half = links.map(([, l]) => [0, 1, 2].map((b) => l[0] * inv[b] + l[1] * inv[3 + b] + l[2] * inv[6 + b]));
        links.forEach(([i], a) => {
          const h = half[a];
          rhs[i] -= h[0] * gp[li][0] + h[1] * gp[li][1] + h[2] * gp[li][2];
          links.forEach(([j, l]) => {
            S[i * N + j] -= h[0] * l[0] + h[1] * l[1] + h[2] * l[2];
          });
        });
      }
      const dc = solveSymmetric(S, rhs, N);
      if (dc) {
        const tryCams = cams.map((c, v) => {
          if (!c || slot[v] < 0) return c;
          const a = slot[v];
          const w = [dc[a], dc[a + 1], dc[a + 2]];
          const R = turned(c.R, w);
          return { R, t: [c.t[0] + dc[a + 3], c.t[1] + dc[a + 4], c.t[2] + dc[a + 5]] };
        });
        const tryF = zoomAt >= 0 ? f * Math.exp(Math.max(-0.3, Math.min(0.3, dc[zoomAt]))) : f;
        const tryX = X.map((p) => p && [...p]);
        lights.forEach((k, li) => {
          const inv = Vi[li];
          if (!inv) return;
          const g = Float64Array.from(gp[li]);
          for (const [i, l] of W[li]) for (let b = 0; b < 3; b++) g[b] -= l[b] * dc[i];
          for (let a = 0; a < 3; a++) tryX[k][a] += inv[a * 3] * g[0] + inv[a * 3 + 1] * g[1] + inv[a * 3 + 2] * g[2];
        });
        const then = cost(tryF, tryCams, tryX);
        if (then < now) {
          const gain = (now - then) / now;
          cams = tryCams;
          f = tryF;
          X = tryX;
          now = then;
          damping = Math.max(1e-9, damping / 4);
          moved = true;
          if (gain < 1e-7) round = rounds;
          continue;
        }
      }
      damping *= 6;
    }
    if (!moved) break;
  }

  // How things stand: the typical miss, and how unsure each light is (a light seen from nearly
  // one direction only has a long, thin region it could be in; its length is what counts).
  const misses = sights.map((s) => {
    const p = apply(cams[s.v].R, X[s.k]);
    const z = p[2] + cams[s.v].t[2];
    return Math.hypot((f * (p[0] + cams[s.v].t[0])) / z - s.x, (f * (p[1] + cams[s.v].t[1])) / z - s.y);
  });
  const sorted = [...misses].sort((a, b) => a - b);
  const typical = sorted[sorted.length >> 1] || 0;
  const doubt = X.map(() => null);
  const worst = X.map(() => 0);
  const count = X.map(() => 0);
  sights.forEach((s, i) => {
    count[s.k]++;
    if (misses[i] > worst[s.k]) worst[s.k] = misses[i];
  });
  if (lastV) {
    lights.forEach((k, li) => {
      const inv = inverse3(lastV[li]);
      if (!inv) return;
      // The largest spread of the light's position, for sightings each off by the typical miss.
      const big = Math.max(inv[0], inv[4], inv[8], 0) + Math.abs(inv[1]) + Math.abs(inv[2]) + Math.abs(inv[5]);
      doubt[k] = Math.sqrt(big) * Math.max(typical, 1e-4);
    });
  }
  return { f, cams, X, typical, doubt, misses: { sights, misses }, sightings: count };
}
