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
// Returns { cameras: Map picture -> [x, y, z], points: Map point -> { at: [x, y, z], seen, miss,
//   away }, angle, sightings } or null. The size of it all is set by the points being, on average, one
//   unit from the camera; the first picture used is the origin. `miss` is each point's typical
//   miss in degrees, `angle` the same over everything, `away` how far the point was from the
//   camera, typically, when it was seen.
//
// If the sightings fall into parts that share no point (the camera swung away and came back to
// lights it then followed afresh), this is the largest part. placeParts gives them all.
export function place(sightings, turning, options) {
  return placeParts(sightings, turning, options)[0] ?? null;
}

// Every part that can be solved, the largest first. Each has its own origin and its own size, but
// all share the world's directions, so one part sits in another's frame after a change of size and
// a shift alone.
//
// A walk held together at some moment by only a few points is cut there (`tie`: how many points
// must carry it from one picture to the next). Three or four points would fix the two sides to
// each other on paper, but badly: one glint among them and one side sits centimetres out. The
// two sides are better laid together afterwards by everything they share (see weave.js). A point
// that crosses a cut is solved once on each side, so the same point can turn up in two parts.
// again: how many times a part may be solved over without the cameras that turned out to have no
// spot (see solvePart); 0 leaves them out of the answer and lets the rest stand as it came.
// adrift: how many times a part may be solved over without the points that turned out not to be
// fixed things (see `steady`); 0 for never. Each part says which those were (`adrift`, a list),
// and which points still in it look no better (`unsteady`).
export function placeParts(sightings, turning, { rounds = 4, soft = 0.4, least = 3, spread = 6, tie = 8, again = 2, adrift = 3 } = {}) {
  const world = sightings.map((s) => {
    const R = turning[s[0]];
    const v = [R[0] * s[2] + R[1] * s[3] + R[2] * s[4], R[3] * s[2] + R[4] * s[3] + R[5] * s[4], R[6] * s[2] + R[7] * s[3] + R[8] * s[4]];
    const n = Math.hypot(...v);
    return [v[0] / n, v[1] / n, v[2] / n];
  });
  let ok = pinned(sightings, world, { least, spread });
  let keyed = sightings;
  const original = new Map(); // what each point solved here is called outside
  const stretch = stretches(sightings, ok, tie);
  if (stretch) {
    keyed = sightings.map((s) => {
      const key = `${s[1]}|${stretch.get(s[0]) ?? 0}`;
      original.set(key, s[1]);
      return [s[0], key, s[2], s[3], s[4]];
    });
    ok = pinned(keyed, world, { least, spread });
  }
  // Pictures and points that are tied together, directly or through others, make a part.
  const root = new Map();
  const find = (x) => {
    let r = x;
    while (root.get(r) !== r) r = root.get(r);
    while (root.get(x) !== r) [x] = [root.get(x), root.set(x, r)];
    return r;
  };
  const node = (x) => (root.has(x) ? find(x) : root.set(x, x) && x);
  keyed.forEach((s, n) => ok[n] && root.set(node(`c${s[0]}`), node(`p${s[1]}`)));
  const groups = new Map();
  keyed.forEach((s, n) => {
    if (!ok[n]) return;
    const r = find(`c${s[0]}`);
    (groups.get(r) || groups.set(r, []).get(r)).push(n);
  });
  return [...groups.values()]
    .sort((a, b) => b.length - a.length)
    .map((used) => steady(keyed, world, used, { rounds, soft }, (key) => (original.has(key) ? original.get(key) : key), again, adrift))
    .filter(Boolean);
}

// Not every dot is a fixed thing. A bulb is, and so is its image in a window. A glint of the sun
// on a glossy needle or a bauble beside a bulb is not: it takes the bulb's colour, so it blinks
// the bulb's code, and it slides over the needle as the camera moves. Followed smoothly from
// picture to picture, it looks like any other dot, but its lines of sight meet nowhere. On a
// dull day or by night there are few of these and the solve shrugs them off (they are weighed
// down as strays). In sunshine they can be two dots in three, and then there is nothing left to
// shrug them off with: the whole part comes out wrong, and sometimes at no size at all.
// What still tells them is how well each point's own lines of sight meet, measured against the
// best of the part: a point that misses by more than three times what the best-fitting three in
// ten miss by (and by more than a bulb ever does) is left out, and the part is solved again, up
// to `times` over. Where everything is a fixed thing, nothing is left out and nothing is solved
// twice; and where everything misses alike, because the phone's turning is itself a little
// out, the worst are not three times the best, and nothing is left out either.
const ADRIFT = 0.15; // degrees: a fixed thing may miss by this much whatever the rest does
function steady(sightings, world, used, how, nameOf, again, times) {
  let part = solvePart(sightings, world, used, how, nameOf, again);
  const out = [];
  let bad = new Set();
  for (let round = 0; part; round++) {
    const misses = [...part.points.values()].map((p) => p.miss).sort((a, b) => a - b);
    const line = Math.max(ADRIFT, 3 * misses[Math.floor(0.3 * misses.length)]);
    bad = new Set();
    for (const [name, p] of part.points) if (p.miss > line) bad.add(name);
    if (!bad.size || round >= times) break;
    const kept = used.filter((n) => !bad.has(nameOf(sightings[n][1])));
    const next = solvePart(sightings, world, kept, how, nameOf, again);
    if (!next) break;
    used = kept;
    part = next;
    out.push(...bad);
  }
  // adrift: left out, and the part solved without them. unsteady: they miss as badly, but are
  // still in the answer (the part was not solved again, or not often enough).
  if (part) (part.adrift = out), (part.unsteady = [...bad].filter((name) => part.points.has(name)));
  return part;
}

// Where the walk is held together by fewer than `tie` points, it is cut. Returns Map picture ->
// which stretch it is in, or null if there is nowhere to cut.
function stretches(sightings, ok, tie) {
  if (!(tie > 0)) return null;
  const pictures = [...new Set(sightings.filter((s, n) => ok[n]).map((s) => s[0]))].sort((a, b) => a - b);
  const order = new Map(pictures.map((p, i) => [p, i]));
  const first = new Map();
  const last = new Map();
  sightings.forEach((s, n) => {
    if (!ok[n]) return;
    const i = order.get(s[0]);
    if (!(first.get(s[1]) <= i)) first.set(s[1], i);
    if (!(last.get(s[1]) >= i)) last.set(s[1], i);
  });
  const carried = new Int32Array(pictures.length); // points seen both at or before picture i and after it
  for (const [id, a] of first) for (let i = a; i < last.get(id); i++) carried[i]++;
  const stretch = new Map();
  let now = 0;
  pictures.forEach((p, i) => {
    if (i && carried[i - 1] < tie) now++;
    stretch.set(p, now);
  });
  return now ? stretch : null;
}

// A camera is taken to be lost if it has fewer sightings than this (one line of sight fixes no
// spot, and two only just), if its sightings typically miss by more than this many degrees, or
// if it stands more than this many times as far from what it sees as cameras usually do.
const LOST_FEW = 3;
const LOST_MISS = 3;
const LOST_FAR = 10;

function solvePart(sightings, world, used, { rounds, soft }, nameOf, again = 2) {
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
  // Which sightings each point has, and each camera.
  const ofPoint = Array.from({ length: P }, () => []);
  const ofCam = Array.from({ length: K }, () => []);
  for (let m = 0; m < M; m++) {
    ofPoint[pt[m]].push(m);
    if (cam[m] >= 0) ofCam[cam[m]].push(m);
  }
  // The equations tie cameras to points and nothing else, so either kind can be taken out first
  // (each is then a 3 by 3 block of its own), leaving a set of equations in the other kind
  // alone. Whichever leaves less work is taken out: the points, on a short stretch with many
  // dots; the cameras, once a long walk's dots have been gathered into a hundred lights.
  const work = (lists, kept) => lists.reduce((s, l) => s + 27 * l.length * l.length, 0) + (3 * kept) ** 3 / 3;
  const outCameras = work(ofCam, P) < work(ofPoint, K);
  const [out, keep, ofOut, nOut, nKeep] = outCameras ? [cam, pt, ofCam, K, P] : [pt, cam, ofPoint, P, K];
  const signOut = outCameras ? -1 : 1; // the "average distance is one" condition is +d for a point, -d for a camera

  const softRad = (soft * Math.PI) / 180;
  let w = new Float64Array(M).fill(1);
  let C = null;
  let X = null;
  let ang = null;
  const n3 = 3 * nKeep;
  for (let round = 0; round < rounds; round++) {
    // Each sighting adds w (I - d d') to its camera's block, its point's block, and (negated)
    // between them.
    const S = new Float64Array(n3 * n3);
    const rhs = new Float64Array(n3);
    const gOut = new Float64Array(3 * nOut); // the "average distance is one" condition, per unknown
    const gKeep = new Float64Array(n3);
    const blocks = new Array(M);
    let trace = 0;
    for (let m = 0; m < M; m++) {
      const [x, y, z] = d[m];
      const a = w[m];
      blocks[m] = [a * (1 - x * x), -a * x * y, -a * x * z, a * (1 - y * y), -a * y * z, a * (1 - z * z)];
      trace += blocks[m][0] + blocks[m][3] + blocks[m][5];
      for (let c = 0; c < 3; c++) {
        if (out[m] >= 0) gOut[3 * out[m] + c] += (signOut * d[m][c]) / M;
        if (keep[m] >= 0) gKeep[3 * keep[m] + c] -= (signOut * d[m][c]) / M;
      }
    }
    const ridge = (1e-10 * trace) / M;
    for (let m = 0; m < M; m++) {
      if (keep[m] < 0) continue;
      const b = blocks[m];
      const r = 3 * keep[m];
      S[r * n3 + r] += b[0]; S[r * n3 + r + 1] += b[1]; S[r * n3 + r + 2] += b[2];
      S[(r + 1) * n3 + r] += b[1]; S[(r + 1) * n3 + r + 1] += b[3]; S[(r + 1) * n3 + r + 2] += b[4];
      S[(r + 2) * n3 + r] += b[2]; S[(r + 2) * n3 + r + 1] += b[4]; S[(r + 2) * n3 + r + 2] += b[5];
    }
    for (let k = 0; k < n3; k++) S[k * n3 + k] += ridge;
    const inverses = new Array(nOut);
    for (let e = 0; e < nOut; e++) {
      const sum = [ridge, 0, 0, ridge, 0, ridge];
      for (const m of ofOut[e]) for (let c = 0; c < 6; c++) sum[c] += blocks[m][c];
      const inv = inverse3(sum);
      if (!inv) return null;
      inverses[e] = inv;
      // Taking it out: for every pair of its sightings, subtract B D^-1 B' (B = -block).
      const ig = times3(inv, [gOut[3 * e], gOut[3 * e + 1], gOut[3 * e + 2]]);
      for (const m1 of ofOut[e]) {
        if (keep[m1] < 0) continue;
        const b1 = blocks[m1];
        // rhs: g_kept - B D^-1 g_out, with B = -block
        const add = times3(b1, ig);
        rhs[3 * keep[m1]] += add[0]; rhs[3 * keep[m1] + 1] += add[1]; rhs[3 * keep[m1] + 2] += add[2];
        // b1 * inv, a full 3 by 3
        const t = [
          b1[0] * inv[0] + b1[1] * inv[1] + b1[2] * inv[2], b1[0] * inv[1] + b1[1] * inv[3] + b1[2] * inv[4], b1[0] * inv[2] + b1[1] * inv[4] + b1[2] * inv[5],
          b1[1] * inv[0] + b1[3] * inv[1] + b1[4] * inv[2], b1[1] * inv[1] + b1[3] * inv[3] + b1[4] * inv[4], b1[1] * inv[2] + b1[3] * inv[4] + b1[4] * inv[5],
          b1[2] * inv[0] + b1[4] * inv[1] + b1[5] * inv[2], b1[2] * inv[1] + b1[4] * inv[3] + b1[5] * inv[4], b1[2] * inv[2] + b1[4] * inv[4] + b1[5] * inv[5],
        ];
        for (const m2 of ofOut[e]) {
          if (keep[m2] < 0) continue;
          const b2 = blocks[m2];
          const r = 3 * keep[m1];
          const c = 3 * keep[m2];
          for (let i = 0; i < 3; i++) {
            const t0 = t[3 * i]; const t1 = t[3 * i + 1]; const t2 = t[3 * i + 2];
            S[(r + i) * n3 + c] -= t0 * b2[0] + t1 * b2[1] + t2 * b2[2];
            S[(r + i) * n3 + c + 1] -= t0 * b2[1] + t1 * b2[3] + t2 * b2[4];
            S[(r + i) * n3 + c + 2] -= t0 * b2[2] + t1 * b2[4] + t2 * b2[5];
          }
        }
      }
    }
    for (let k = 0; k < n3; k++) rhs[k] += gKeep[k];
    const yKeep = solveSymmetric(S, rhs, n3);
    if (!yKeep) return null;
    // Those taken out, from those kept: y = D^-1 (g + sum of block * y_kept).
    const yOut = new Float64Array(3 * nOut);
    for (let e = 0; e < nOut; e++) {
      const sum = [gOut[3 * e], gOut[3 * e + 1], gOut[3 * e + 2]];
      for (const m of ofOut[e]) {
        if (keep[m] < 0) continue;
        const add = times3(blocks[m], [yKeep[3 * keep[m]], yKeep[3 * keep[m] + 1], yKeep[3 * keep[m] + 2]]);
        sum[0] += add[0]; sum[1] += add[1]; sum[2] += add[2];
      }
      const v = times3(inverses[e], sum);
      yOut[3 * e] = v[0]; yOut[3 * e + 1] = v[1]; yOut[3 * e + 2] = v[2];
    }
    // Scale so the condition holds: the average distance along the line of sight is one.
    let g = 0;
    for (let k = 0; k < n3; k++) g += gKeep[k] * yKeep[k];
    for (let k = 0; k < 3 * nOut; k++) g += gOut[k] * yOut[k];
    if (!(Math.abs(g) > 1e-300)) return null;
    const [yc, yp] = outCameras ? [yOut, yKeep] : [yKeep, yOut];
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
  // A camera whose sightings fit nothing gets no say (they are weighed down as strays), and then
  // nothing holds it: it comes out anywhere, often thousands of units off. Such a camera has no
  // spot. It is left out, so that nothing is afterwards measured from it, and the rest is solved
  // again without it, since it has a part in how big everything comes out.
  const far = (m) => Math.hypot(X[pt[m]][0] - C[cam[m] + 1][0], X[pt[m]][1] - C[cam[m] + 1][1], X[pt[m]][2] - C[cam[m] + 1][2]);
  const usual = middle(Array.from({ length: M }, (_, m) => far(m)));
  const lost = new Set();
  ofCam.forEach((mine, k) => {
    if (mine.length < LOST_FEW || middle(mine.map((m) => ang[m])) * deg > LOST_MISS || middle(mine.map(far)) > LOST_FAR * usual) lost.add(k + 1);
  });
  if (lost.size && again > 0) {
    const without = used.filter((n) => !lost.has(camIndex.get(sightings[n][0]) + 1));
    const better = without.length < used.length ? solvePart(sightings, world, without, { rounds, soft }, nameOf, again - 1) : null;
    if (better) return better;
  }
  return {
    cameras: new Map(pictures.flatMap((p, i) => (lost.has(i) ? [] : [[p, C[i]]]))),
    points: new Map(pointIds.map((id, p) => [nameOf(id), {
      at: X[p],
      seen: ofPoint[p].length,
      miss: middle(ofPoint[p].map((m) => ang[m])) * deg,
      away: middle(ofPoint[p].map((m) => Math.hypot(X[p][0] - C[cam[m] + 1][0], X[p][1] - C[cam[m] + 1][1], X[p][2] - C[cam[m] + 1][2]))),
    }])),
    angle: middle(Array.from(ang)) * deg,
    sightings: M,
  };
}

// Where the camera stands, from points whose places are known and the directions (in the world's
// frame) in which it sees them: the spot that lies nearest those lines of sight.
// Not every sighting is of the point itself: some are of its image in a window, or of a glint
// beside it, and the images agree with one another (on a camera behind the glass). So spots are
// tried from two sightings at a time, and the one most sightings agree with is settled on.
// at: [[x, y, z]], dirs: unit vectors, one for each. Returns { at, agree } or null if fewer than
// `need` sightings agree to within about `soft` degrees.
export function standing(at, dirs, { soft = 1, need = 3, tries = 80 } = {}) {
  const n = at.length;
  if (n < need || n < 2) return null;
  const gate = (1.5 * soft * Math.PI) / 180;
  const nearest = (ids) => {
    const A = [0, 0, 0, 0, 0, 0];
    const b = [0, 0, 0];
    for (const i of ids) {
      const [x, y, z] = dirs[i];
      const M = [1 - x * x, -x * y, -x * z, 1 - y * y, -y * z, 1 - z * z];
      for (let k = 0; k < 6; k++) A[k] += M[k];
      const add = times3(M, at[i]);
      b[0] += add[0]; b[1] += add[1]; b[2] += add[2];
    }
    const inv = inverse3(A);
    return inv && times3(inv, b);
  };
  const agreeing = (c) => {
    const ids = [];
    for (let i = 0; i < n; i++) {
      const v = [at[i][0] - c[0], at[i][1] - c[1], at[i][2] - c[2]];
      const along = dot(v, dirs[i]);
      const off = Math.hypot(v[0] - along * dirs[i][0], v[1] - along * dirs[i][1], v[2] - along * dirs[i][2]);
      if (along > 0 && Math.atan2(off, along) < gate) ids.push(i);
    }
    return ids;
  };
  let best = [];
  const pairs = (n * (n - 1)) / 2;
  for (let t = 0; t < Math.min(tries, pairs); t++) {
    // Every pair when there are few; otherwise a spread of them.
    let i;
    let j;
    if (pairs <= tries) {
      i = 0;
      for (let left = t; left >= n - 1 - i; i++) left -= n - 1 - i;
      let before = 0;
      for (let k = 0; k < i; k++) before += n - 1 - k;
      j = i + 1 + (t - before);
    } else {
      i = (t * 7) % n;
      j = (i + 1 + ((t * 13) % (n - 1))) % n;
    }
    if (dot(dirs[i], dirs[j]) > 0.9995) continue; // nearly one line of sight: no fix to be had
    const c = nearest([i, j]);
    if (!c) continue;
    const ids = agreeing(c);
    if (ids.length > best.length) best = ids;
  }
  let c = null;
  for (let again = 0; again < 2 && best.length >= need; again++) {
    c = nearest(best);
    if (!c) return null;
    best = agreeing(c);
  }
  return c && best.length >= need ? { at: c, agree: best.length } : null;
}
