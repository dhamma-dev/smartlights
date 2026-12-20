// Compares two 3D maps of the same lights: lines one up with the other (any turn, size and
// shift) and says how far apart each light ended up. Used to check a map against the truth in
// the simulator, and one scan against another of the same real lights.

const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const sub = (a, b) => a.map((v, k) => v - b[k]);

// The turn that best takes points p onto points q, both measured from their middles: S[a][b] is
// the sum over the pairs of p's a-th number times q's b-th. Found as a quaternion (Horn's way),
// which is always a true turn, never a mirror image, and holds as well for lights that all lie
// flat on a wall, where there is nothing to tell a turn from a mirror image by.
function turn(S) {
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  let B = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  // The quaternion is the direction this stretches most: shifted so that nothing is turned
  // about, and multiplied by itself until only that direction is left.
  const shift = Math.abs(xx) + Math.abs(yy) + Math.abs(zz) + Math.abs(xy) + Math.abs(yx) + Math.abs(xz) + Math.abs(zx) + Math.abs(yz) + Math.abs(zy) || 1;
  for (let k = 0; k < 4; k++) B[k][k] += shift;
  for (let round = 0; round < 12; round++) {
    const next = B.map((row) => [0, 1, 2, 3].map((c) => row[0] * B[0][c] + row[1] * B[1][c] + row[2] * B[2][c] + row[3] * B[3][c]));
    const most = Math.max(...next.map((row) => Math.max(...row.map(Math.abs)))) || 1;
    B = next.map((row) => row.map((v) => v / most));
  }
  const col = [0, 1, 2, 3].reduce((best, c) => (B[c][c] > B[best][best] ? c : best), 0);
  const q = B.map((row) => row[col]);
  const n = Math.hypot(...q) || 1;
  const [w, x, y, z] = q.map((v) => v / n);
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

// Best turn, scale and shift taking points a onto points b, ignoring the pairs that disagree
// most: { fit, miss (how far apart the kept pairs are left, typically), size (about the width of b) }.
function fitted(a, b) {
  const all = a.map((_, i) => i);
  const on = (keep) => {
    const ca = [0, 1, 2].map((k) => keep.reduce((s, i) => s + a[i][k], 0) / keep.length);
    const cb = [0, 1, 2].map((k) => keep.reduce((s, i) => s + b[i][k], 0) / keep.length);
    const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    let sa = 0;
    for (const i of keep) {
      const p = sub(a[i], ca), q = sub(b[i], cb);
      sa += p[0] ** 2 + p[1] ** 2 + p[2] ** 2;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += p[r] * q[c];
    }
    const R = turn(S);
    let num = 0;
    for (const i of keep) {
      const p = apply(R, sub(a[i], ca)), q = sub(b[i], cb);
      num += p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    }
    const s = num / (sa || 1);
    return (p) => apply(R, sub(p, ca)).map((v, k) => v * s + cb[k]);
  };
  const centre = [0, 1, 2].map((k) => median(b.map((p) => p[k])));
  const size = median(b.map((p) => Math.hypot(...sub(p, centre)))) * 2;
  // To begin with, the pairs that agree with the fit most of them agree with, of the fits made
  // from four pairs picked at random: a few lights that are wildly out (a scan's mistakes) would
  // drag a fit to all of them so far off that they could no longer be told from the rest.
  let keep = all;
  if (all.length >= 8) {
    let seed = 9;
    const pick = () => Math.floor(((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * all.length);
    for (let t = 0, most = 4; t < 80; t++) {
      const four = new Set();
      while (four.size < 4) four.add(pick());
      const fit = on([...four]);
      const agree = all.filter((i) => Math.hypot(...sub(fit(a[i]), b[i])) < 0.05 * size);
      if (agree.length > most) ((most = agree.length), (keep = agree));
    }
  }
  let fit = null;
  let left = Infinity;
  for (let round = 0; round < 6; round++) {
    fit = on(keep);
    const miss = a.map((p, i) => Math.hypot(...sub(fit(p), b[i])));
    left = median(keep.map((i) => miss[i]));
    const limit = Math.max(1e-9, median(miss) * 3);
    keep = all.filter((i) => miss[i] <= limit);
    if (keep.length < 4) break;
  }
  return { fit, miss: left, size };
}

// The same, or null if a is a mirror image of b: if a itself cannot be laid on b at all well, and
// a seen in a mirror can, far better. (Lights that lie flat on a wall are their own mirror image,
// near enough, and are never called one.)
function align(a, b) {
  const straight = fitted(a, b);
  if (!(straight.miss > 0.02 * straight.size)) return straight.fit;
  const mirrored = fitted(a.map((p) => [-p[0], p[1], p[2]]), b);
  return mirrored.miss < straight.miss / 2 ? null : straight.fit;
}
const apply = (R, p) => R.map((row) => row[0] * p[0] + row[1] * p[1] + row[2] * p[2]);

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
