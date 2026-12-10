// Compares two 3D maps of the same lights: lines one up with the other (any turn, size and
// shift) and says how far apart each light ended up. Used to check a map against the truth in
// the simulator, and one scan against another of the same real lights.

const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const sub = (a, b) => a.map((v, k) => v - b[k]);

// Best turn, scale and shift taking points a onto points b (Kabsch, by repeated refinement of a
// quaternion-free 3x3 fit), ignoring the pairs that disagree most.
function align(a, b) {
  let keep = a.map((_, i) => i);
  let fit = null;
  for (let round = 0; round < 6; round++) {
    const ca = [0, 1, 2].map((k) => keep.reduce((s, i) => s + a[i][k], 0) / keep.length);
    const cb = [0, 1, 2].map((k) => keep.reduce((s, i) => s + b[i][k], 0) / keep.length);
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    let sa = 0;
    for (const i of keep) {
      const p = sub(a[i], ca), q = sub(b[i], cb);
      sa += p[0] ** 2 + p[1] ** 2 + p[2] ** 2;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) M[r][c] += q[r] * p[c];
    }
    // Rotation nearest to M, by Newton's iteration for the polar decomposition.
    let R = M.map((row) => row.map((v) => v / Math.sqrt(sa || 1)));
    for (let k = 0; k < 60; k++) {
      const inv = inverse3(R);
      if (!inv) break;
      R = R.map((row, r) => row.map((v, c) => (v + inv[c][r]) / 2));
    }
    if (det3(R) < 0) return null; // mirror image
    let num = 0;
    for (const i of keep) {
      const p = apply(R, sub(a[i], ca)), q = sub(b[i], cb);
      num += p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    }
    const s = num / sa;
    fit = (p) => apply(R, sub(p, ca)).map((v, k) => v * s + cb[k]);
    const miss = a.map((p, i) => Math.hypot(...sub(fit(p), b[i])));
    const limit = Math.max(1e-9, median(miss) * 3);
    keep = a.map((_, i) => i).filter((i) => miss[i] <= limit);
    if (keep.length < 4) break;
  }
  return fit;
}
const apply = (R, p) => R.map((row) => row[0] * p[0] + row[1] * p[1] + row[2] * p[2]);
const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
function inverse3(m) {
  const d = det3(m);
  if (Math.abs(d) < 1e-12) return null;
  const c = (r, s) => m[(r + 1) % 3][(s + 1) % 3] * m[(r + 2) % 3][(s + 2) % 3] - m[(r + 1) % 3][(s + 2) % 3] * m[(r + 2) % 3][(s + 1) % 3];
  return [0, 1, 2].map((r) => [0, 1, 2].map((s) => c(s, r) / d));
}

// How far apart two maps of the same lights are, as a share of the lights' overall width. Each
// map is { points: [[x, y, z]], sure: [bool] }; only lights sure in both are compared. With
// `each`, the result also lists every compared light as { i, apart }.
export function compare(one, two, each = false) {
  const both = one.points.map((_, i) => i).filter((i) => one.sure[i] && two.sure[i]);
  if (both.length < 6) return { both: both.length };
  const a = both.map((i) => one.points[i]);
  const b = both.map((i) => two.points[i]);
  const fit = align(a, b);
  if (!fit) return { both: both.length, mirrored: true };
  const centre = [0, 1, 2].map((k) => median(b.map((p) => p[k])));
  const size = median(b.map((p) => Math.hypot(...sub(p, centre)))) * 2; // about the width of the lights
  const raw = a.map((p, i) => Math.hypot(...sub(fit(p), b[i])) / size);
  const apart = [...raw].sort((x, y) => x - y);
  const at = (q) => apart[Math.min(apart.length - 1, Math.floor(apart.length * q))];
  return { each: each ? both.map((i, n) => ({ i, apart: raw[n] })) : undefined, fit, size, both: both.length, median: at(0.5), ninety: at(0.9), worst: at(1), within2: apart.filter((d) => d < 0.02).length, within5: apart.filter((d) => d < 0.05).length };
}
