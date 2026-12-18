// Where the lights are, and where the camera was, from sightings taken with the camera's turning
// known (the phone's motion sensors give it).
//
// A sighting says: this point lies on this line from that camera position. With the turning known
// the line's direction is known, and what is left, where each point is and where the camera
// stood for each picture, is the answer to one set of linear equations. There are no pairs of
// pictures to choose, no zoom to search for and no first guess to get wrong, and standing at one
// distance the whole way round is no trouble.
//
// A "point" is whatever was followed from picture to picture: a bulb, its image in a window, or a
// glint off a needle. Each is solved as a point of its own; telling a light's bulb from its
// reflections is done afterwards, by whoever knows which light each point claims to be.
//
// Nothing here touches the page, so it runs the same in a worker or in Node.

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Solves S x = b for a symmetric, positive matrix S (n by n, row-major), in place. Returns x.
function solveSymmetric(S, b, n) {
  // Cholesky: S = L L', L kept in the lower half.
  for (let j = 0; j < n; j++) {
    let d = S[j * n + j];
    for (let k = 0; k < j; k++) d -= S[j * n + k] * S[j * n + k];
    if (!(d > 0)) return null;
    d = Math.sqrt(d);
    S[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let v = S[i * n + j];
      const ri = i * n;
      const rj = j * n;
      for (let k = 0; k < j; k++) v -= S[ri + k] * S[rj + k];
      S[ri + j] = v / d;
    }
  }
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    let v = x[i];
    for (let k = 0; k < i; k++) v -= S[i * n + k] * x[k];
    x[i] = v / S[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let v = x[i];
    for (let k = i + 1; k < n; k++) v -= S[k * n + i] * x[k];
    x[i] = v / S[i * n + i];
  }
  return x;
}

// The inverse of a symmetric 3 by 3 matrix given as [xx, xy, xz, yy, yz, zz], in the same form.
function inverse3(m) {
  const [a, b, c, d, e, f] = m;
  const A = d * f - e * e;
  const B = c * e - b * f;
  const C = b * e - c * d;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-300)) return null;
  return [A / det, B / det, C / det, (a * f - c * c) / det, (b * c - a * e) / det, (a * d - b * b) / det];
}
const times3 = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[1] * v[0] + m[3] * v[1] + m[4] * v[2], m[2] * v[0] + m[4] * v[1] + m[5] * v[2]];

// Leaves out what is not pinned down: a point must be seen at least three times, from directions
// that differ (with the turning known, a change in direction is a real change of place), and a
// picture must hold at least three such points. Anything less would be free to slide.
function pinned(sightings, world, { least = 3, spread = 6 } = {}) {
  const ok = sightings.map(() => true);
  const cosSpread = Math.cos((spread * Math.PI) / 180);
  for (let pass = 0; pass < 6; pass++) {
    let dropped = 0;
    const byPoint = new Map();
    const byPicture = new Map();
    sightings.forEach((s, n) => {
      if (!ok[n]) return;
      (byPoint.get(s[1]) || byPoint.set(s[1], []).get(s[1])).push(n);
    });
    for (const list of byPoint.values()) {
      let apart = false;
      if (list.length >= least) {
        // Enough to check each against the first and the last: the camera moves steadily.
        outer: for (const a of [list[0], list[list.length - 1], list[list.length >> 1]]) {
          for (const b of list) if (dot(world[a], world[b]) < cosSpread) { apart = true; break outer; }
        }
      }
      if (!apart) for (const n of list) (ok[n] = false), dropped++;
    }
    sightings.forEach((s, n) => {
      if (!ok[n]) return;
      (byPicture.get(s[0]) || byPicture.set(s[0], []).get(s[0])).push(n);
    });
    for (const list of byPicture.values()) {
      if (list.length < least) for (const n of list) (ok[n] = false), dropped++;
    }
    if (!dropped) break;
  }
  return ok;
}

// sightings: [picture, point, x, y, z] each: which picture (0, 1, 2, ...), which point (any
//   number), and the direction the point was seen in, in the camera's own frame.
// turning: for each picture, the nine numbers (row by row) of the rotation that takes the camera's
//   frame to the world's.
// Returns { cameras: Map picture -> [x, y, z], points: Map point -> { at: [x, y, z], seen, miss },
//   angle } or null. The size of it all is set by the points being, on average, one unit from
//   the camera; the first picture used is the origin. `miss` is each point's typical miss in
//   degrees, `angle` the same over everything.
export function place(sightings, turning, { rounds = 4, soft = 0.4, least = 3, spread = 6 } = {}) {
  const world = sightings.map((s) => {
    const R = turning[s[0]];
    const v = [R[0] * s[2] + R[1] * s[3] + R[2] * s[4], R[3] * s[2] + R[4] * s[3] + R[5] * s[4], R[6] * s[2] + R[7] * s[3] + R[8] * s[4]];
    const n = Math.hypot(...v);
    return [v[0] / n, v[1] / n, v[2] / n];
  });
  const ok = pinned(sightings, world, { least, spread });
  const used = [];
  sightings.forEach((s, n) => ok[n] && used.push(n));
  if (used.length < 6) return null;
  const pictures = [...new Set(used.map((n) => sightings[n][0]))].sort((a, b) => a - b);
  const pointIds = [...new Set(used.map((n) => sightings[n][1]))];
  const camIndex = new Map(pictures.map((p, i) => [p, i - 1])); // the first is the origin: index -1
  const ptIndex = new Map(pointIds.map((p, i) => [p, i]));
  const K = pictures.length - 1;
  const P = pointIds.length;
  if (K < 1) return null;
  const cam = used.map((n) => camIndex.get(sightings[n][0]));
  const pt = used.map((n) => ptIndex.get(sightings[n][1]));
  const d = used.map((n) => world[n]);
  const M = used.length;
  // Which sightings each point has.
  const ofPoint = Array.from({ length: P }, () => []);
  for (let m = 0; m < M; m++) ofPoint[pt[m]].push(m);

  const softRad = (soft * Math.PI) / 180;
  let w = new Float64Array(M).fill(1);
  let C = null;
  let X = null;
  let ang = null;
  const n3 = 3 * K;
  for (let round = 0; round < rounds; round++) {
    // Each sighting adds w (I - d d') to its camera's block, its point's block, and (negated)
    // between them. The points are taken out first (each is a 3 by 3 block of its own), which
    // leaves a much smaller set of equations in the cameras alone.
    const S = new Float64Array(n3 * n3);
    const rhs = new Float64Array(n3);
    const gPoint = new Float64Array(3 * P); // the "average distance is one" condition, per unknown
    const gCam = new Float64Array(n3);
    const blocks = new Array(M);
    for (let m = 0; m < M; m++) {
      const [x, y, z] = d[m];
      const a = w[m];
      blocks[m] = [a * (1 - x * x), -a * x * y, -a * x * z, a * (1 - y * y), -a * y * z, a * (1 - z * z)];
      for (let c = 0; c < 3; c++) {
        gPoint[3 * pt[m] + c] += d[m][c] / M;
        if (cam[m] >= 0) gCam[3 * cam[m] + c] -= d[m][c] / M;
      }
    }
    let trace = 0;
    for (let m = 0; m < M; m++) trace += blocks[m][0] + blocks[m][3] + blocks[m][5];
    const ridge = (1e-10 * trace) / M;
    const addBlock = (k1, k2, b, sign) => {
      const r = 3 * k1;
      const c = 3 * k2;
      S[r * n3 + c] += sign * b[0]; S[r * n3 + c + 1] += sign * b[1]; S[r * n3 + c + 2] += sign * b[2];
      S[(r + 1) * n3 + c] += sign * b[1]; S[(r + 1) * n3 + c + 1] += sign * b[3]; S[(r + 1) * n3 + c + 2] += sign * b[4];
      S[(r + 2) * n3 + c] += sign * b[2]; S[(r + 2) * n3 + c + 1] += sign * b[4]; S[(r + 2) * n3 + c + 2] += sign * b[5];
    };
    for (let m = 0; m < M; m++) if (cam[m] >= 0) addBlock(cam[m], cam[m], blocks[m], 1);
    for (let k = 0; k < n3; k++) S[k * n3 + k] += ridge;
    const inverses = new Array(P);
    for (let p = 0; p < P; p++) {
      const sum = [ridge, 0, 0, ridge, 0, ridge];
      for (const m of ofPoint[p]) for (let c = 0; c < 6; c++) sum[c] += blocks[m][c];
      const inv = inverse3(sum);
      if (!inv) return null;
      inverses[p] = inv;
      // Taking the point out: for every pair of its sightings, subtract B D^-1 B' (B = -block).
      const g = [gPoint[3 * p], gPoint[3 * p + 1], gPoint[3 * p + 2]];
      const ig = times3(inv, g);
      for (const m1 of ofPoint[p]) {
        if (cam[m1] < 0) continue;
        const b1 = blocks[m1];
        // rhs: g_cam - B D^-1 g_point, with B = -block
        const add = times3(b1, ig);
        rhs[3 * cam[m1]] += add[0]; rhs[3 * cam[m1] + 1] += add[1]; rhs[3 * cam[m1] + 2] += add[2];
        // b1 * inv, a full 3 by 3
        const t = [
          b1[0] * inv[0] + b1[1] * inv[1] + b1[2] * inv[2], b1[0] * inv[1] + b1[1] * inv[3] + b1[2] * inv[4], b1[0] * inv[2] + b1[1] * inv[4] + b1[2] * inv[5],
          b1[1] * inv[0] + b1[3] * inv[1] + b1[4] * inv[2], b1[1] * inv[1] + b1[3] * inv[3] + b1[4] * inv[4], b1[1] * inv[2] + b1[3] * inv[4] + b1[4] * inv[5],
          b1[2] * inv[0] + b1[4] * inv[1] + b1[5] * inv[2], b1[2] * inv[1] + b1[4] * inv[3] + b1[5] * inv[4], b1[2] * inv[2] + b1[4] * inv[4] + b1[5] * inv[5],
        ];
        for (const m2 of ofPoint[p]) {
          if (cam[m2] < 0) continue;
          const b2 = blocks[m2];
          const r = 3 * cam[m1];
          const c = 3 * cam[m2];
          for (let i = 0; i < 3; i++) {
            const t0 = t[3 * i]; const t1 = t[3 * i + 1]; const t2 = t[3 * i + 2];
            S[(r + i) * n3 + c] -= t0 * b2[0] + t1 * b2[1] + t2 * b2[2];
            S[(r + i) * n3 + c + 1] -= t0 * b2[1] + t1 * b2[3] + t2 * b2[4];
            S[(r + i) * n3 + c + 2] -= t0 * b2[2] + t1 * b2[4] + t2 * b2[5];
          }
        }
      }
    }
    for (let k = 0; k < n3; k++) rhs[k] += gCam[k];
    const yc = solveSymmetric(S, rhs, n3);
    if (!yc) return null;
    // The points, from the cameras: y_p = D^-1 (g_p + sum of block * y_camera).
    const yp = new Float64Array(3 * P);
    for (let p = 0; p < P; p++) {
      const sum = [gPoint[3 * p], gPoint[3 * p + 1], gPoint[3 * p + 2]];
      for (const m of ofPoint[p]) {
        if (cam[m] < 0) continue;
        const add = times3(blocks[m], [yc[3 * cam[m]], yc[3 * cam[m] + 1], yc[3 * cam[m] + 2]]);
        sum[0] += add[0]; sum[1] += add[1]; sum[2] += add[2];
      }
      const v = times3(inverses[p], sum);
      yp[3 * p] = v[0]; yp[3 * p + 1] = v[1]; yp[3 * p + 2] = v[2];
    }
    // Scale so the condition holds: the average distance along the line of sight is one.
    let g = 0;
    for (let k = 0; k < n3; k++) g += gCam[k] * yc[k];
    for (let k = 0; k < 3 * P; k++) g += gPoint[k] * yp[k];
    if (!(Math.abs(g) > 1e-300)) return null;
    C = Array.from({ length: K + 1 }, (_, i) => (i ? [yc[3 * i - 3] / g, yc[3 * i - 2] / g, yc[3 * i - 1] / g] : [0, 0, 0]));
    X = Array.from({ length: P }, (_, p) => [yp[3 * p] / g, yp[3 * p + 1] / g, yp[3 * p + 2] / g]);
    // How well each sighting fits, as an angle; the next round weighs by that, so strays count
    // for little, and by distance, so that it is angles and not centimetres that are being fitted.
    ang = new Float64Array(M);
    const next = new Float64Array(M);
    let total = 0;
    for (let m = 0; m < M; m++) {
      const c = C[cam[m] + 1];
      const v = [X[pt[m]][0] - c[0], X[pt[m]][1] - c[1], X[pt[m]][2] - c[2]];
      const along = dot(v, d[m]);
      const off = Math.hypot(v[0] - along * d[m][0], v[1] - along * d[m][1], v[2] - along * d[m][2]);
      ang[m] = Math.atan2(off, Math.abs(along) + 1e-9);
      next[m] = 1 / Math.max(along, 0.05) ** 2 / (1 + (ang[m] / softRad) ** 2);
      if (along <= 0) next[m] *= 1e-3;
      total += next[m];
    }
    for (let m = 0; m < M; m++) next[m] *= M / total;
    w = next;
  }
  const middle = (list) => (list.length ? list.sort((a, b) => a - b)[list.length >> 1] : 0);
  const deg = 180 / Math.PI;
  return {
    cameras: new Map(pictures.map((p, i) => [p, C[i]])),
    points: new Map(pointIds.map((id, p) => [id, { at: X[p], seen: ofPoint[p].length, miss: middle(ofPoint[p].map((m) => ang[m])) * deg }])),
    angle: middle(Array.from(ang)) * deg,
  };
}
