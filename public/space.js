// Works out where the lights are in 3D from two or more calibrated viewpoints.
//
// Every light has a number, so the same light is known in each picture with no guessing. From
// that alone the camera positions and the lights' positions in space can be recovered
// ("structure from motion"):
//
//   1. Take the two viewpoints that share the most lights and find the geometry between them
//      (the fundamental matrix), ignoring lights that do not fit.
//   2. The camera's zoom (focal length) is not known, so try a range and keep the one that
//      explains the pictures best.
//   3. Place the first two cameras, then each further one, and locate every light seen from at
//      least two of them. Repeat placing cameras and locating lights a few times to tighten it.
//
// If the lights all lie on one flat surface (a wall), or the viewpoints are nearly the same
// spot, depth cannot be recovered; the result is then a flat map and says so.
//
// Nothing here touches the page, so it can be tested on its own.

// ---- small matrix helpers (matrices are arrays of rows) ----

import { adjust } from './adjust.js';

const zeros = (r, c) => Array.from({ length: r }, () => new Array(c).fill(0));
const transpose = (A) => A[0].map((_, j) => A.map((row) => row[j]));
const mul = (A, B) => A.map((row) => B[0].map((_, j) => row.reduce((s, v, k) => s + v * B[k][j], 0)));
const apply = (A, v) => A.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
const det3 = (m) =>
  m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
  m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
  m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v) => Math.hypot(...v);
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? Infinity;

// Eigenvalues and eigenvectors of a symmetric matrix (Jacobi rotations), smallest value first.
function eigen(S) {
  const n = S.length;
  const A = S.map((row) => [...row]);
  const V = zeros(n, n);
  for (let i = 0; i < n; i++) V[i][i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p][q] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(A[p][q]) < 1e-300) continue;
        const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k][p];
          const akq = A[k][q];
          A[k][p] = c * akp - s * akq;
          A[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p][k];
          const aqk = A[q][k];
          A[p][k] = c * apk - s * aqk;
          A[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = V[k][p];
          const vkq = V[k][q];
          V[k][p] = c * vkp - s * vkq;
          V[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const order = A.map((_, i) => i).sort((i, j) => A[i][i] - A[j][j]);
  return { values: order.map((i) => A[i][i]), vectors: order.map((i) => V.map((row) => row[i])) };
}

// The direction x that makes |rows · x| smallest: the least-squares answer to "rows · x = 0".
function nullVector(rows) {
  const n = rows[0].length;
  const S = zeros(n, n);
  for (const r of rows) for (let i = 0; i < n; i++) for (let j = i; j < n; j++) S[i][j] += r[i] * r[j];
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) S[i][j] = S[j][i];
  return eigen(S).vectors[0];
}

// M = U * diag(s) * V^T for a 3x3 matrix, largest s first.
function svd3(M) {
  const e = eigen(mul(transpose(M), M));
  const vs = [e.vectors[2], e.vectors[1], e.vectors[0]];
  const s = [e.values[2], e.values[1], e.values[0]].map((v) => Math.sqrt(Math.max(0, v)));
  const us = [];
  for (let k = 0; k < 2; k++) {
    const u = apply(M, vs[k]);
    const len = norm(u) || 1;
    us.push(u.map((v) => v / len));
  }
  // Keep the first two exactly at right angles, then complete the set.
  const d = us[0][0] * us[1][0] + us[0][1] * us[1][1] + us[0][2] * us[1][2];
  us[1] = us[1].map((v, i) => v - d * us[0][i]);
  const len = norm(us[1]) || 1;
  us[1] = us[1].map((v) => v / len);
  us.push(cross(us[0], us[1]));
  return { U: transpose(us), s, V: transpose(vs) };
}

// Solve a 3x3 system by Cramer's rule; null if it has no single answer.
function solve3(A, b) {
  const d = det3(A);
  if (Math.abs(d) < 1e-14) return null;
  const col = (k) => A.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)));
  return [det3(col(0)) / d, det3(col(1)) / d, det3(col(2)) / d];
}

// Repeatable random numbers, so the same viewpoints always give the same map.
let randomState = 12345;
const random = () => (randomState = (randomState * 1103515245 + 12345) % 2147483648) / 2147483648;

// ---- geometry ----

// Fundamental matrix from matching points a[i] <-> b[i] (each [u, v]): b^T F a = 0.
function fundamental(a, b) {
  const scaleOf = (pts) => {
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const spread = pts.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / pts.length || 1;
    const k = Math.SQRT2 / spread;
    return [[k, 0, -k * cx], [0, k, -k * cy], [0, 0, 1]];
  };
  const Ta = scaleOf(a);
  const Tb = scaleOf(b);
  const rows = a.map((p, i) => {
    const x1 = Ta[0][0] * p[0] + Ta[0][2];
    const y1 = Ta[1][1] * p[1] + Ta[1][2];
    const x2 = Tb[0][0] * b[i][0] + Tb[0][2];
    const y2 = Tb[1][1] * b[i][1] + Tb[1][2];
    return [x2 * x1, x2 * y1, x2, y2 * x1, y2 * y1, y2, x1, y1, 1];
  });
  const f = nullVector(rows);
  const { U, s, V } = svd3([f.slice(0, 3), f.slice(3, 6), f.slice(6, 9)]);
  const rank2 = mul(mul(U, [[s[0], 0, 0], [0, s[1], 0], [0, 0, 0]]), transpose(V));
  return mul(mul(transpose(Tb), rank2), Ta);
}

// How badly a pair of points disagrees with F (Sampson distance, squared, in picture units).
function misfit(F, p, q) {
  const Fp = apply(F, [p[0], p[1], 1]);
  const Ftq = apply(transpose(F), [q[0], q[1], 1]);
  const e = q[0] * Fp[0] + q[1] * Fp[1] + Fp[2];
  return (e * e) / (Fp[0] ** 2 + Fp[1] ** 2 + Ftq[0] ** 2 + Ftq[1] ** 2 || 1e-30);
}

// How much of the scene a flat-surface mapping from a to b (a homography) explains, 0 to 1.
function flatFit(a, b) {
  const fit = (use) => {
    const rows = [];
    for (const i of use) {
      const [x, y] = a[i];
      const [u, v] = b[i];
      rows.push([-x, -y, -1, 0, 0, 0, u * x, u * y, u], [0, 0, 0, -x, -y, -1, v * x, v * y, v]);
    }
    const h = nullVector(rows);
    return a.map((p, i) => {
      const w = h[6] * p[0] + h[7] * p[1] + h[8];
      return Math.hypot((h[0] * p[0] + h[1] * p[1] + h[2]) / w - b[i][0], (h[3] * p[0] + h[4] * p[1] + h[5]) / w - b[i][1]);
    });
  };
  // Misread lights would spoil a fit to everything, so try small handfuls and keep the mapping
  // most lights agree with, then fit it to those.
  let agree = [];
  for (let round = 0; round < 120; round++) {
    const pick = new Set();
    while (pick.size < 5) pick.add(Math.floor(random() * a.length));
    const errors = fit([...pick]);
    const ok = a.map((_, i) => i).filter((i) => errors[i] < 0.006);
    if (ok.length > agree.length) agree = ok;
  }
  if (agree.length < 8) return 0;
  return fit(agree).filter((e) => e < 0.006).length / a.length;
}

// How far apart two sets of matching picture positions are once sliding, turning and zooming the
// picture have been allowed for. What is left is the lights' depth showing: the camera has moved
// to a different spot, not merely pointed elsewhere.
export function parallax(a, b) {
  const n = a.length;
  let ax = 0, ay = 0, bx = 0, by = 0;
  for (let i = 0; i < n; i++) {
    ax += a[i][0]; ay += a[i][1]; bx += b[i][0]; by += b[i][1];
  }
  ax /= n; ay /= n; bx /= n; by /= n;
  let dot = 0, wedge = 0, size = 0;
  for (let i = 0; i < n; i++) {
    const px = a[i][0] - ax, py = a[i][1] - ay, qx = b[i][0] - bx, qy = b[i][1] - by;
    dot += px * qx + py * qy;
    wedge += px * qy - py * qx;
    size += px * px + py * py;
  }
  if (!size) return 0;
  const c = dot / size;
  const s = wedge / size;
  const misses = [];
  for (let i = 0; i < n; i++) {
    const px = a[i][0] - ax, py = a[i][1] - ay;
    misses.push(Math.hypot(c * px - s * py - (b[i][0] - bx), s * px + c * py - (b[i][1] - by)));
  }
  misses.sort((x, y) => x - y);
  return misses[Math.floor(n * 0.75)];
}

// Where a light is, given the cameras that saw it. Each sight is { R, t, x, y } with x, y already
// divided by the focal length. Least squares over all the sight lines.
function locate(sights) {
  const A = zeros(3, 3);
  const rhs = [0, 0, 0];
  for (const { R, t, x, y } of sights) {
    for (const [row, c] of [
      [[x * R[2][0] - R[0][0], x * R[2][1] - R[0][1], x * R[2][2] - R[0][2]], t[0] - x * t[2]],
      [[y * R[2][0] - R[1][0], y * R[2][1] - R[1][1], y * R[2][2] - R[1][2]], t[1] - y * t[2]],
    ]) {
      for (let i = 0; i < 3; i++) {
        rhs[i] += row[i] * c;
        for (let j = 0; j < 3; j++) A[i][j] += row[i] * row[j];
      }
    }
  }
  return solve3(A, rhs);
}

const depth = (cam, X) => cam.R[2][0] * X[0] + cam.R[2][1] * X[1] + cam.R[2][2] * X[2] + cam.t[2];
export function project(cam, X) {
  const p = apply(cam.R, X).map((v, i) => v + cam.t[i]);
  return [p[0] / p[2], p[1] / p[2]];
}

// Where a camera is, from lights whose 3D positions are known. pairs: [{ X, x, y }].
export function placeCamera(pairs) {
  const n = pairs.length;
  const c = [0, 1, 2].map((k) => pairs.reduce((s, p) => s + p.X[k], 0) / n);
  const spread = pairs.reduce((s, p) => s + Math.hypot(p.X[0] - c[0], p.X[1] - c[1], p.X[2] - c[2]), 0) / n || 1;
  const rows = [];
  for (const { X, x, y } of pairs) {
    const [a, b, d] = X.map((v, k) => (v - c[k]) / spread);
    rows.push([a, b, d, 1, 0, 0, 0, 0, -x * a, -x * b, -x * d, -x], [0, 0, 0, 0, a, b, d, 1, -y * a, -y * b, -y * d, -y]);
  }
  let P = nullVector(rows);
  // Lights must be in front of the camera.
  const front = pairs.filter(({ X }) => {
    const [a, b, d] = X.map((v, k) => (v - c[k]) / spread);
    return P[8] * a + P[9] * b + P[10] * d + P[11] > 0;
  }).length;
  if (front < n / 2) P = P.map((v) => -v);
  let M = [P.slice(0, 3), P.slice(4, 7), P.slice(8, 11)];
  if (det3(M) < 0) return null; // a mirror image: the lights it was given do not make sense
  const { U, s, V } = svd3(M);
  const R = mul(U, transpose(V));
  if (det3(R) < 0) return null;
  const k = (s[0] + s[1] + s[2]) / 3;
  const tn = [P[3] / k, P[7] / k, P[11] / k]; // translation in the centred, scaled frame
  const Rc = apply(R, c);
  return { R, t: tn.map((v, i) => v * spread - Rc[i]) };
}

// The same, but safe against misread lights: try many small handfuls, keep the camera that the
// most lights agree with, then fit it to all of those.
export function placeCameraCarefully(pairs) {
  const miss = (cam, { X, x, y }) => {
    const p = project(cam, X);
    return depth(cam, X) > 0 ? Math.hypot(p[0] - x, p[1] - y) : Infinity;
  };
  let best = null;
  for (let round = 0; round < 80; round++) {
    const pick = new Set();
    while (pick.size < 8) pick.add(Math.floor(random() * pairs.length));
    const cam = placeCamera([...pick].map((k) => pairs[k]));
    if (!cam) continue;
    const agree = pairs.filter((p) => miss(cam, p) < 0.01);
    if (!best || agree.length > best.agree.length) best = { cam, agree };
  }
  if (!best || best.agree.length < 8) return null;
  let cam = placeCamera(best.agree) || best.cam;
  for (let round = 0; round < 3; round++) {
    const errors = pairs.map((p) => miss(cam, p));
    const limit = Math.max(0.004, median(errors) * 2.5);
    const kept = pairs.filter((_, i) => errors[i] < limit);
    if (kept.length < 8) break;
    cam = placeCamera(kept) || cam;
  }
  return cam;
}

// ---- the whole job ----

// views: [{ aspect, points: [{ x, y, seen }] }], all for the same lights.
// strings: how many lights on each string, for guessing the ones not located.
// Returns { points: [[x, y, z] | null], located, views, flat, error } with x right, y up and z
// towards the first viewpoint, centred, and scaled so most lights lie within 1 of the middle.
export function reconstruct(everyView, strings, { refine = true } = {}) {
  // The map is first roughed out from the main viewpoints. Pictures marked `extra` (the many
  // in-between pictures of a walk-around scan) join in afterwards, when everything is refined.
  const views = everyView.filter((v) => !v.extra);
  const extra = everyView.filter((v) => v.extra);
  if (!views.length) return { points: [], located: 0, views: 0, flat: false, error: null };
  const count = views[0].points.length;
  // Picture coordinates measured from the centre, in units of the picture's longer side.
  const seenIn = (view) => {
    const w = view.aspect >= 1 ? 1 : view.aspect;
    const h = view.aspect >= 1 ? 1 / view.aspect : 1;
    return view.points.map((p) => (p.seen ? [(p.x - 0.5) * w, (p.y - 0.5) * h] : null));
  };
  const seen = views.map(seenIn);
  const shared = (i, j) => seen[i].reduce((ids, p, k) => (p && seen[j][k] ? ids.push(k) && ids : ids), []);

  // Start from two viewpoints that share plenty of lights and are well apart. Of the pairs sharing
  // at least half as many lights as the best pair does, take the one whose pictures differ most
  // in a way only a change of position explains.
  const pairs = [];
  for (let i = 0; i < views.length; i++) {
    for (let j = i + 1; j < views.length; j++) pairs.push({ i, j, ids: shared(i, j) });
  }
  const most = Math.max(0, ...pairs.map((p) => p.ids.length));
  let pair = null;
  for (const p of pairs) {
    if (p.ids.length < 12 || p.ids.length < most * 0.5) continue;
    p.apart = pairs.length > 1 ? parallax(p.ids.map((k) => seen[p.i][k]), p.ids.map((k) => seen[p.j][k])) : 0;
    if (!pair || p.apart > pair.apart) pair = p;
  }
  const result = { points: new Array(count).fill(null), located: 0, views: 0, flat: false, error: null };
  if (!pair || pair.ids.length < 12) return result;

  const a = pair.ids.map((k) => seen[pair.i][k]);
  const b = pair.ids.map((k) => seen[pair.j][k]);

  // Flat lights, or two viewpoints from nearly the same spot: no depth to be had.
  randomState = 12345;
  if (flatFit(a, b) > 0.8) {
    result.flat = true;
    result.views = 2;
    seen[pair.i].forEach((p, k) => {
      if (p) result.points[k] = [p[0], -p[1], 0];
    });
    return finish(result, strings, 1);
  }

  // 1. Geometry between the two pictures, from the lights that agree with each other.
  randomState = 12345;
  const tolerance = 0.004 ** 2;
  let good = [];
  for (let round = 0; round < 250; round++) {
    const pick = new Set();
    while (pick.size < 8) pick.add(Math.floor(random() * a.length));
    const F = fundamental([...pick].map((k) => a[k]), [...pick].map((k) => b[k]));
    const fits = [];
    for (let k = 0; k < a.length; k++) if (misfit(F, a[k], b[k]) < tolerance) fits.push(k);
    if (fits.length > good.length) good = fits;
  }
  if (good.length < 10) return result;
  const F = fundamental(good.map((k) => a[k]), good.map((k) => b[k]));
  const goodIds = good.map((k) => pair.ids[k]);

  // 2 and 3. For each possible zoom, build the whole thing and keep the best: every fourth zoom
  // first, then the ones around the best of those.
  const tried = new Map();
  const attempt = (step) => {
    if (step < 0 || step > 12) return null;
    if (!tried.has(step)) tried.set(step, build(0.45 * 1.115 ** step)); // 0.45 to 1.66 of the picture's longer side
    return tried.get(step);
  };
  const better = (x, y) => (x && (!y || x.error < y.error) ? x : y);
  let best = null;
  let bestStep = 0;
  for (let step = 0; step <= 12; step += 4) {
    if (better(attempt(step), best) !== best) {
      best = attempt(step);
      bestStep = step;
    }
  }
  for (const reach of [2, 1]) {
    for (const step of [bestStep - reach, bestStep + reach]) {
      if (better(attempt(step), best) !== best) {
        best = attempt(step);
        bestStep = step;
      }
    }
  }
  if (!best) return result;
  result.error = best.error;
  if (refine) best = polish(best);

  // Turn it to face the first viewpoint: x right, y up, z towards the viewer.
  const first = best.cams.find(Boolean);
  best.X.forEach((X, k) => {
    if (!X) return;
    const p = apply(first.R, X).map((v, i) => v + first.t[i]);
    result.points[k] = [p[0], -p[1], -p[2]];
  });
  result.views = best.cams.filter(Boolean).length;
  result.focal = best.f;
  result.typical = best.typical;
  result.doubt = best.doubt;
  result.sightings = best.sightings;
  result.struck = best.struck;
  result.angle = best.angle;
  return finish(result, strings, 0.95);

  // Refine the rough map: adjust the lights, the cameras and the zoom together until every
  // sighting agrees as well as it can (adjust.js); bring in the extra pictures and the lights
  // only they can place; and drop the lights that still will not fit.
  function polish(rough) {
    // A copy, since sightings that turn out wrong (a dot followed onto a different light, say)
    // are struck out of it as they are found.
    const all = [...seen, ...extra.map(seenIn)].map((list) => [...list]);
    let struck = 0;
    const struckOf = new Array(count).fill(0);
    const shownIn = all[0].map((_, k) => all.reduce((sum, list) => sum + (list[k] ? 1 : 0), 0));
    let now = { f: rough.f, X: rough.X, cams: [...rough.cams, ...extra.map(() => null)] };
    const fit = () => {
      const out = adjust(all, now, { fixed: pair.i });
      now = { ...out };
    };
    const missOf = (v, k) => {
      const p = project(now.cams[v], now.X[k]);
      return Math.hypot(p[0] * now.f - all[v][k][0], p[1] * now.f - all[v][k][1]);
    };
    fit();
    for (let round = 0; round < 3; round++) {
      // Place the pictures not yet placed, from the lights already located.
      all.forEach((list, v) => {
        if (now.cams[v]) return;
        const pairs = [];
        list.forEach((p, k) => p && now.X[k] && pairs.push({ X: now.X[k], x: p[0] / now.f, y: p[1] / now.f }));
        if (pairs.length >= 8) now.cams[v] = placeCameraCarefully(pairs);
      });
      // Locate the lights not yet located, where enough placed pictures show them and agree.
      for (let k = 0; k < count; k++) {
        if (now.X[k]) continue;
        const sights = [];
        all.forEach((list, v) => {
          if (now.cams[v] && list[k]) sights.push({ ...now.cams[v], x: list[k][0] / now.f, y: list[k][1] / now.f, v });
        });
        if (sights.length < 2) continue;
        const at = locate(sights);
        if (!at || !sights.every((s) => depth(s, at) > 0)) continue;
        now.X[k] = at;
        const worst = Math.max(...sights.map((s) => missOf(s.v, k)));
        if (worst > 0.012) now.X[k] = null;
      }
      fit();
      // Strike out single sightings that are far from where their light, as now placed, would
      // show: with most sightings right, the wrong ones stand well clear.
      // The first pass takes only the gross ones; once those are out of the way the map is good
      // enough to catch the subtler kind, where a dot has slid off a bulb going out of view and
      // onto its glow.
      const far = round === 0 ? Math.max(0.006, now.typical * 6) : Math.max(0.003, now.typical * (globalThis.TUNE?.FAR ?? 4));
      all.forEach((list, v) => {
        if (!now.cams[v]) return;
        list.forEach((p, k) => {
          if (p && now.X[k] && missOf(v, k) > far) {
            list[k] = null;
            struck++;
            struckOf[k]++;
          }
        });
      });
      fit();
      // Drop the lights that most of their sightings disagree about.
      const limit = Math.max(0.004, now.typical * 5);
      for (let k = 0; k < count; k++) {
        if (!now.X[k]) continue;
        const misses = [];
        all.forEach((list, v) => now.cams[v] && list[k] && misses.push(missOf(v, k)));
        if (misses.length < 2 || median(misses) > limit) now.X[k] = null;
      }
      fit();
    }
    // A light with a good share of its sightings struck out was being confused with another,
    // and there is no telling which of its sightings were the true ones.
    for (let k = 0; k < count; k++) if (now.X[k] && struckOf[k] >= 3 && struckOf[k] > shownIn[k] * 0.35) now.X[k] = null;
    now.struck = struck;
    // The widest angle between any two of the directions each light was seen from, in degrees.
    // Seen from nearly one direction only, a light's distance from the camera is barely pinned
    // down, however many times it was seen.
    const centres = now.cams.map((cam) => cam && apply(transpose(cam.R), cam.t).map((v) => -v));
    now.angle = now.X.map((X, k) => {
      if (!X) return null;
      const rays = [];
      all.forEach((list, v) => {
        if (!centres[v] || !list[k]) return;
        const d = X.map((x, i) => x - centres[v][i]);
        const len = norm(d);
        rays.push(d.map((x) => x / len));
      });
      let least = 1;
      for (let a = 0; a < rays.length; a++) {
        for (let b = a + 1; b < rays.length; b++) least = Math.min(least, rays[a][0] * rays[b][0] + rays[a][1] * rays[b][1] + rays[a][2] * rays[b][2]);
      }
      return (Math.acos(Math.max(-1, least)) * 180) / Math.PI;
    });
    return now;
  }

  function build(f) {
    const ray = (v, k) => (seen[v][k] ? [seen[v][k][0] / f, seen[v][k][1] / f] : null);
    // The two cameras, from the essential matrix E = K^T F K.
    const K = [[f, 0, 0], [0, f, 0], [0, 0, 1]];
    const { U, V } = svd3(mul(mul(K, F), K));
    if (det3(U) < 0) for (const row of U) row[2] = -row[2];
    if (det3(V) < 0) for (const row of V) row[2] = -row[2];
    const W = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
    const t = U.map((row) => row[2]);
    const cams = new Array(views.length).fill(null);
    cams[pair.i] = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };
    let start = null;
    for (const R of [mul(mul(U, W), transpose(V)), mul(mul(U, transpose(W)), transpose(V))]) {
      for (const sign of [1, -1]) {
        const cam = { R, t: t.map((v) => v * sign) };
        let front = 0;
        for (const k of goodIds) {
          const [x1, y1] = ray(pair.i, k);
          const [x2, y2] = ray(pair.j, k);
          const X = locate([{ ...cams[pair.i], x: x1, y: y1 }, { ...cam, x: x2, y: y2 }]);
          if (X && X[2] > 0 && depth(cam, X) > 0) front++;
        }
        if (!start || front > start.front) start = { cam, front };
      }
    }
    if (start.front < goodIds.length * 0.7) return null;
    cams[pair.j] = start.cam;

    // Locate every light seen by at least two placed cameras, dropping sight lines that disagree.
    const X = new Array(count).fill(null);
    const locateAll = () => {
      for (let k = 0; k < count; k++) {
        const sights = [];
        cams.forEach((cam, v) => {
          const r = cam && ray(v, k);
          if (r) sights.push({ ...cam, x: r[0], y: r[1] });
        });
        X[k] = null;
        if (sights.length < 2) continue;
        const at = locate(sights);
        if (at && sights.every((s) => depth(s, at) > 0)) X[k] = at;
      }
    };
    const errorsOf = (v) => {
      const list = [];
      for (let k = 0; k < count; k++) {
        const r = X[k] && ray(v, k);
        if (!r) continue;
        const p = project(cams[v], X[k]);
        list.push(Math.hypot(p[0] - r[0], p[1] - r[1]) * f);
      }
      return list;
    };
    const place = (v) => {
      const pairs = [];
      for (let k = 0; k < count; k++) {
        const r = X[k] && ray(v, k);
        if (r) pairs.push({ X: X[k], x: r[0], y: r[1] });
      }
      return pairs.length >= 8 ? placeCameraCarefully(pairs) : null;
    };
    // Throw out lights that do not project back to where they were seen. Returns the typical miss.
    const clean = () => {
      const all = [];
      cams.forEach((cam, v) => cam && all.push(...errorsOf(v)));
      const typical = median(all);
      const limit = Math.max(0.004, typical * 4);
      for (let k = 0; k < count; k++) {
        if (!X[k]) continue;
        const bad = cams.some((cam, v) => {
          const r = cam && ray(v, k);
          if (!r) return false;
          const p = project(cam, X[k]);
          return Math.hypot(p[0] - r[0], p[1] - r[1]) * f > limit;
        });
        if (bad) X[k] = null;
      }
      return typical;
    };
    locateAll();
    clean();
    for (let round = 0; round < 6; round++) {
      for (let v = 0; v < views.length; v++) {
        if (v === pair.i) continue;
        if (v === pair.j && round === 0) continue;
        const cam = place(v);
        if (!cam) continue;
        // A viewpoint placed for the first time brings new lights into reach of the next one,
        // so a long chain of viewpoints (a walk right round) joins up in one go.
        const fresh = !cams[v];
        cams[v] = cam;
        if (fresh) locateAll();
      }
      locateAll();
      clean();
    }
    locateAll();
    const typical = clean();
    const kept = X.filter(Boolean).length;
    if (kept < 8) return null;
    // Judge this zoom by how well the lights fit, by how many had to be thrown out, and by how
    // many viewpoints could not be fitted in at all.
    const placed = cams.filter(Boolean).length;
    return { f, cams, X, error: typical * (count / kept) * (views.length / placed) ** 2 };
  }
}

// Centre and scale the located lights, then guess the rest from their neighbours on the string.
function finish(result, strings, share) {
  const known = result.points.filter(Boolean);
  result.located = known.length;
  result.sure = result.points.map(Boolean); // located directly, as opposed to guessed below
  if (!known.length) return result;
  const centre = [0, 1, 2].map((k) => median(known.map((p) => p[k])));
  const reach = known.map((p) => Math.hypot(p[0] - centre[0], p[1] - centre[1], p[2] - centre[2])).sort((x, y) => x - y);
  const scale = reach[Math.min(reach.length - 1, Math.floor(reach.length * share))] || 1;
  result.points = result.points.map((p) => p && p.map((v, k) => (v - centre[k]) / scale));
  if (result.doubt) result.doubt = result.doubt.map((d) => (d === null ? null : d / scale));

  // A light seen only a few times, or only from nearly the same direction, has a position that
  // is little better than a guess along the line of sight. Past a few per cent of the lights'
  // size it is not worth having: such a light is guessed from its neighbours instead.
  result.unsure = 0;
  if (result.doubt) {
    result.points.forEach((p, k) => {
      const few = result.views >= 30 && result.sightings?.[k] < 6; // glimpsed in a handful of many pictures
      if (!p || !(result.doubt[k] > 0.03 || few)) return;
      result.points[k] = null;
      result.sure[k] = false;
      result.unsure++;
    });
    result.located = result.points.filter(Boolean).length;
  }

  // Neighbours on a string are joined by a fixed length of wire, so no two can be further apart
  // than that. A light that is, has been mistaken for another: of such a pair, the one seen less
  // often is taken out and guessed from its neighbours like any light not located.
  const gap = (i, j) => Math.hypot(...result.points[i].map((v, k) => v - result.points[j][k]));
  const joined = []; // [i, i + 1] on the same string, both located
  let from = 0;
  for (const size of strings?.length ? strings : [result.points.length]) {
    const to = Math.min(result.points.length, from + size);
    for (let i = from; i + 1 < to; i++) if (result.points[i] && result.points[i + 1]) joined.push(i);
    from = to;
  }
  result.dropped = 0;
  if (joined.length >= 10 && result.sightings) {
    const lengths = joined.map((i) => gap(i, i + 1)).sort((x, y) => x - y);
    const wire = lengths[Math.floor(lengths.length * 0.85)] * 1.3;
    for (;;) {
      let worst = null;
      for (const i of joined) {
        if (!result.points[i] || !result.points[i + 1]) continue;
        const d = gap(i, i + 1);
        if (d > wire && (!worst || d > worst.d)) worst = { i, d };
      }
      if (!worst) break;
      const out = result.sightings[worst.i] < result.sightings[worst.i + 1] ? worst.i : worst.i + 1;
      result.points[out] = null;
      result.sure[out] = false;
      result.dropped++;
    }
    result.located = result.points.filter(Boolean).length;
  }

  let start = 0;
  for (const size of strings?.length ? strings : [result.points.length]) {
    const end = Math.min(result.points.length, start + size);
    const have = [];
    for (let i = start; i < end; i++) if (result.points[i]) have.push(i);
    for (let i = start; i < end && have.length; i++) {
      if (result.points[i]) continue;
      const before = have.filter((s) => s < i).pop();
      const after = have.find((s) => s > i);
      if (before === undefined) result.points[i] = [...result.points[after]];
      else if (after === undefined) result.points[i] = [...result.points[before]];
      else {
        const t = (i - before) / (after - before);
        result.points[i] = result.points[before].map((v, k) => v + (result.points[after][k] - v) * t);
      }
    }
    start = end;
  }
  return result;
}
