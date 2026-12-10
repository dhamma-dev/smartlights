// Following the camera against the map of the lights.
//
// Once the lights are mapped in 3D, any picture that shows a fair number of them says exactly
// where the camera was: no codes needed, the lights can be steady. This is what lets ordinary
// photographs of the room be taken with a known camera position for each (capture.js).
//
// createTracker({ points, sure, focal, W, H }) ->
//   start(named)  named: Map of light index -> { x, y } in picture pixels. Finds the camera from
//                 lights whose identities are known (a quick coded flash gives them). -> pose or null
//   frame(dots)   dots: [{ x, y }] in picture pixels, identities unknown. Follows on from the last
//                 pose: each mapped light is looked for near where it should now appear.
//                 -> { cam, matched: [{ light, x, y }], moved (pixels since the last picture) } or null
//   pose()        the last good pose: { R, t } with camera = R * world + t, camera x right,
//                 y down, z forwards, in the map's own units
// A pose is trusted only when plenty of lights land where the map says they should.

import { placeCameraCarefully } from './space.js';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const apply = (R, v) => [R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2], R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2], R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2]];
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

// The turn of `w` radians about the direction of w, as a matrix.
function turnOf(w) {
  const angle = Math.hypot(...w);
  if (angle < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const [x, y, z] = w.map((v) => v / angle);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = 1 - c;
  return [
    [c + x * x * k, x * y * k - z * s, x * z * k + y * s],
    [y * x * k + z * s, c + y * y * k, y * z * k - x * s],
    [z * x * k - y * s, z * y * k + x * s, c + z * z * k],
  ];
}
const times = (A, B) => A.map((row) => [0, 1, 2].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));

// Solve a small set of equations A x = b (A is changed).
function solve(A, b) {
  const n = b.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
    if (Math.abs(A[pivot][col]) < 1e-14) return null;
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    for (let row = col + 1; row < n; row++) {
      const f = A[row][col] / A[col][col];
      for (let k = col; k < n; k++) A[row][k] -= f * A[col][k];
      b[row] -= f * b[col];
    }
  }
  const x = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row];
    for (let k = row + 1; k < n; k++) sum -= A[row][k] * x[k];
    x[row] = sum / A[row][row];
  }
  return x;
}

// Nudge a pose to fit the pairs [{ X, x, y }] better (x, y in focal lengths). Pairs that fit badly
// count for less, so a few wrong ones do not drag it off. `soft` is where "badly" begins.
export function refine(cam, pairs, soft, rounds = 4) {
  let { R, t } = cam;
  for (let round = 0; round < rounds; round++) {
    const A = Array.from({ length: 6 }, () => new Array(6).fill(0));
    const b = new Array(6).fill(0);
    for (const { X, x, y } of pairs) {
      const p = apply(R, X).map((v, i) => v + t[i]);
      if (p[2] < 1e-3) continue;
      const u = p[0] / p[2];
      const v = p[1] / p[2];
      const rx = u - x;
      const ry = v - y;
      const size = Math.hypot(rx, ry);
      const weight = size <= soft ? 1 : soft / size;
      // How the light's place in the picture changes with a small turn (3) and shift (3).
      const iz = 1 / p[2];
      const du = [iz, 0, -u * iz];
      const dv = [0, iz, -v * iz];
      const ju = [...cross(p, du), ...du]; // d(w x p)/dw . du = p x du
      const jv = [...cross(p, dv), ...dv];
      for (let i = 0; i < 6; i++) {
        b[i] -= weight * (ju[i] * rx + jv[i] * ry);
        for (let j = 0; j < 6; j++) A[i][j] += weight * (ju[i] * ju[j] + jv[i] * jv[j]);
      }
    }
    for (let i = 0; i < 6; i++) A[i][i] *= 1.0001;
    const step = solve(A, b);
    if (!step) break;
    const turn = turnOf(step.slice(0, 3));
    R = times(turn, R);
    t = apply(turn, t).map((v, i) => v + step[3 + i]);
  }
  return { R, t };
}

export function createTracker({ points, sure, focal, W, H }) {
  const side = Math.max(W, H);
  // Picture pixels to the camera's own measure: across and down from the middle, in focal lengths.
  const ux = (x) => (x - W / 2) / side / focal;
  const uy = (y) => (y - H / 2) / side / focal;
  const unit = 1 / side / focal; // one pixel, in focal lengths
  const lights = [];
  points.forEach((p, i) => p && (!sure || sure[i]) && lights.push(i));
  let cam = null;

  const seenAt = (pose) => {
    const at = [];
    for (const i of lights) {
      const p = apply(pose.R, points[i]).map((v, k) => v + pose.t[k]);
      if (p[2] > 0.05) at.push({ light: i, x: p[0] / p[2], y: p[1] / p[2] });
    }
    return at;
  };
  // Pair each expected light with the dot nearest it (after sliding everything by `shift`), within
  // `gate`; a dot goes to the light it is nearest to.
  const pair = (expected, dots, shift, gate) => {
    const taken = new Map(); // dot -> { light, d }
    for (const e of expected) {
      let best = -1;
      let near = gate * gate;
      for (let k = 0; k < dots.length; k++) {
        const d = (dots[k].x - e.x - shift[0]) ** 2 + (dots[k].y - e.y - shift[1]) ** 2;
        if (d < near) {
          near = d;
          best = k;
        }
      }
      if (best < 0) continue;
      const held = taken.get(best);
      if (!held || near < held.d) taken.set(best, { light: e.light, d: near, ex: e.x, ey: e.y });
    }
    return [...taken].map(([k, m]) => ({ light: m.light, X: points[m.light], x: dots[k].x, y: dots[k].y, ex: m.ex, ey: m.ey, dot: k }));
  };

  function start(named) {
    const pairs = [];
    for (const [i, p] of named) if (points[i] && (!sure || sure[i])) pairs.push({ X: points[i], x: ux(p.x), y: uy(p.y) });
    if (pairs.length < 10) return null;
    const rough = placeCameraCarefully(pairs);
    if (!rough) return null;
    const fine = refine(rough, pairs, 3 * unit, 6);
    const errors = pairs.map(({ X, x, y }) => {
      const p = apply(fine.R, X).map((v, k) => v + fine.t[k]);
      return Math.hypot(p[0] / p[2] - x, p[1] / p[2] - y) / unit;
    });
    if (median(errors) > 3) return null;
    cam = fine;
    return cam;
  }

  function frame(blobs) {
    if (!cam) return null;
    const dots = blobs.map((b) => ({ x: ux(b.x), y: uy(b.y) }));
    let expected = seenAt(cam);
    // How far the whole picture has slid since the last pose (the camera turning does this).
    const loose = pair(expected, dots, [0, 0], 40 * unit);
    if (loose.length < 8) return null;
    const shift = [median(loose.map((m) => m.x - m.ex)), median(loose.map((m) => m.y - m.ey))];
    let pose = cam;
    let matches = pair(expected, dots, shift, 14 * unit);
    if (matches.length < 8) return null;
    pose = refine(pose, matches, 2.5 * unit);
    // Again, now that the pose is close: tighter, so a light's neighbour is not taken for it.
    for (let again = 0; again < 2; again++) {
      expected = seenAt(pose);
      matches = pair(expected, dots, [0, 0], (again ? 5 : 8) * unit);
      if (matches.length < 8) return null;
      pose = refine(pose, matches, 2 * unit, 3);
    }
    const errors = matches.map(({ X, x, y }) => {
      const p = apply(pose.R, X).map((v, k) => v + pose.t[k]);
      return Math.hypot(p[0] / p[2] - x, p[1] / p[2] - y) / unit;
    });
    const good = errors.filter((e) => e < 3).length;
    // Trusted when plenty of lights agree, and they are most of what could be paired at all.
    if (good < 10 || good < matches.length * 0.7 || median(errors) > 2) return null;
    cam = pose;
    return {
      cam,
      matched: matches.filter((_, k) => errors[k] < 3).map((m) => ({ light: m.light, x: blobs[m.dot].x, y: blobs[m.dot].y })),
      moved: Math.hypot(shift[0], shift[1]) / unit,
      error: median(errors),
    };
  }

  return { start, frame, pose: () => cam };
}

// A pose as the 4x4 "camera to world" table that 3D tools expect, with their camera axes
// (x right, y up, z backwards), row by row.
export function poseTable({ R, t }) {
  const centre = [0, 1, 2].map((k) => -(R[0][k] * t[0] + R[1][k] * t[1] + R[2][k] * t[2]));
  return [
    [R[0][0], -R[1][0], -R[2][0], centre[0]],
    [R[0][1], -R[1][1], -R[2][1], centre[1]],
    [R[0][2], -R[1][2], -R[2][2], centre[2]],
    [0, 0, 0, 1],
  ];
}
