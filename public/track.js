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

import { placeCamera } from './space.js';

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
  let why = ''; // what the last call made of it, for the report
  let tried = []; // the cameras place() considered
  let fresh = false; // just found from the blink codes, so only roughly right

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

  // The blink codes are read over a few seconds with the phone held by hand, so the places they
  // give are several pixels out: the camera found from them is rough, and only has to be near
  // enough for the steady lights to be picked up, which then place it exactly.
  // `spots`, when given, are the bright spots of a picture taken right after the codes were read,
  // with the lights steady. The rough camera says where every mapped light should be; each is
  // pinned to the spot found there, which is exact where a code's reading is rough, and the
  // camera is found again from those.
  // How far the whole picture has slid from where the lights were expected, in focal lengths.
  // Every light votes for the slide to each spot near it; the true slide gets a vote from nearly
  // every light, any other only by chance. (Taking each light's nearest spot instead goes wrong
  // once the slide is about half the gap between lights.)
  function slideOf(expected, dots, reach) {
    const cell = 2 * unit * (Math.max(W, H) / 640);
    const span = Math.ceil(reach / cell);
    const size = span * 2 + 1;
    const votes = new Float32Array(size * size);
    for (const e of expected) {
      for (const d of dots) {
        const dx = d.x - e.x;
        const dy = d.y - e.y;
        if (Math.abs(dx) >= reach || Math.abs(dy) >= reach) continue;
        // Shared between the four cells around it, so a slide on a cell's edge is not split.
        const fx = dx / cell + span - 0.5;
        const fy = dy / cell + span - 0.5;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const x = ix + ox;
          const y = iy + oy;
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          votes[y * size + x] += (ox ? fx - ix : 1 - fx + ix) * (oy ? fy - iy : 1 - fy + iy);
        }
      }
    }
    let top = 0;
    for (let i = 1; i < votes.length; i++) if (votes[i] > votes[top]) top = i;
    const guess = [((top % size) - span + 0.5) * cell, (Math.floor(top / size) - span + 0.5) * cell];
    // Exactly: the middle of the pairs that agree with that.
    const close = pair(expected, dots, guess, cell * 1.5);
    if (close.length < 6) return { shift: guess, votes: votes[top] };
    return { shift: [median(close.map((m) => m.x - m.ex)), median(close.map((m) => m.y - m.ey))], votes: votes[top] };
  }

  function start(named, spots = null) {
    const rough = place(named, Math.max(W, H) / 50);
    if (!rough || !spots) return rough;
    const said = why;
    // Lights strung evenly round a tree look much the same slid one turn along, so the rough
    // readings can favour a camera that is wrong. The few best rough cameras are each put to the
    // steady lights, and the one those bear out is kept.
    const centreOf = ({ R, t }) => [0, 1, 2].map((k) => -(R[0][k] * t[0] + R[1][k] * t[1] + R[2][k] * t[2]));
    const options = [{ pose: rough, n: Infinity }];
    for (const c of tried.sort((a, b) => b.n - a.n)) {
      if (options.length >= 6) break;
      const at = centreOf(c.pose);
      const reach = Math.hypot(...at) * 0.03;
      if (options.every((o) => Math.hypot(...centreOf(o.pose).map((v, k) => v - at[k])) > reach)) options.push(c);
    }
    const dots = spots.map((b) => ({ x: ux(b.x), y: uy(b.y) }));
    const px = Math.max(W, H) / 640; // gates below are in pixels of a 640 picture
    let won = null;
    for (const option of options) {
      // Close in on the steady spots: pair each light with the spot where it should be, fit,
      // and pair again more strictly.
      let pose = option.pose;
      const slide = slideOf(seenAt(pose), dots, 40 * px * unit);
      if (slide.votes < 8) continue;
      const turn = turnOf([-slide.shift[1], slide.shift[0], 0]);
      pose = { R: times(turn, pose.R), t: apply(turn, pose.t) };
      let matches = [];
      for (const gate of [10, 7, 5, 4]) {
        matches = pair(seenAt(pose), dots, [0, 0], gate * px * unit);
        if (matches.length < 12) break;
        pose = refine(pose, matches, (gate / 2) * px * unit, 4);
      }
      if (matches.length < 12) continue;
      const agreed = matches.filter(({ X, x, y }) => {
        const q = apply(pose.R, X).map((v, k) => v + pose.t[k]);
        return Math.hypot(q[0] / q[2] - x, q[1] / q[2] - y) < 2 * px * unit;
      }).length;
      const inView = seenAt(pose).filter((e) => Math.abs(e.x) < (W / 2) * unit && Math.abs(e.y) < (H / 2) * unit).length;
      // Borne out: most of the lights that should be in the picture have a spot right on them.
      if (agreed >= Math.max(12, inView * 0.5) && (!won || agreed > won.agreed)) won = { pose, agreed, of: inView };
    }
    why = `${said}; ${options.length} tried, ${won ? `${won.agreed} of ${won.of} in view have a spot on them` : 'none borne out'}`;
    // If the steady lights bear none of them out, the caller has the codes read again.
    cam = won ? won.pose : null;
    fresh = false;
    return cam;
  }
  // near: pixels, how far out a light may be and still count as agreeing.
  function place(named, near, share = 0.4) {
    const pairs = [];
    for (const [i, p] of named) if (points[i] && (!sure || sure[i])) pairs.push({ X: points[i], x: ux(p.x), y: uy(p.y) });
    if (pairs.length < 10) return (why = `start: only ${pairs.length} named lights are on the map`), null;
    const miss = (pose, { X, x, y }) => {
      const p = apply(pose.R, X).map((v, k) => v + pose.t[k]);
      return p[2] > 0.05 ? Math.hypot(p[0] / p[2] - x, p[1] / p[2] - y) / unit : Infinity;
    };
    let best = null;
    tried = [];
    let seed = 12345;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    // Rough places make a camera fitted to a handful of lights wild, so most tries take many
    // lights at once (all of them first); the small handfuls are for when some are misread.
    for (let round = 0; round < 200; round++) {
      const size = round === 0 ? pairs.length : Math.min(pairs.length, round % 3 === 0 ? 8 : round % 3 === 1 ? 16 : 30);
      const pick = new Set();
      while (pick.size < size) pick.add(Math.floor(random() * pairs.length));
      let pose = placeCamera([...pick].map((k) => pairs[k]));
      if (!pose) continue;
      for (const soft of [4, 2, 1]) pose = refine(pose, pairs, soft * near * unit, 3);
      const agree = pairs.filter((p) => miss(pose, p) < near);
      tried.push({ pose, n: agree.length });
      if (!best || agree.length > best.agree.length) best = { pose, agree };
      if (near < 4 && best.agree.length > pairs.length * 0.8) break;
    }
    why = `start: ${best?.agree.length || 0} of ${pairs.length} agree within ${near.toFixed(0)}`;
    if (!best || best.agree.length < Math.max(10, pairs.length * share)) return null;
    let pose = refine(best.pose, best.agree, near * unit, 8);
    const agree = pairs.filter((p) => miss(pose, p) < near);
    if (agree.length < Math.max(10, pairs.length * share)) return null;
    pose = refine(pose, agree, (near / 2) * unit, 6);
    cam = pose;
    fresh = near > 4;
    return cam;
  }

  function frame(blobs) {
    if (!cam) return null;
    const dots = blobs.map((b) => ({ x: ux(b.x), y: uy(b.y) }));
    let expected = seenAt(cam);
    // How far the whole picture has slid since the last pose (the camera turning does this).
    const slide = slideOf(expected, dots, 40 * unit * (Math.max(W, H) / 640));
    if (slide.votes < 6) return (why = `few near: ${slide.votes.toFixed(0)} of ${expected.length}, ${dots.length} spots`), null;
    const shift = slide.shift;
    // Take the slide up as a turn of the camera, which is what it nearly always is, so the
    // fitting below starts close and does not have to drag every light the same long way.
    const turn = turnOf([-shift[1], shift[0], 0]);
    let pose = { R: times(turn, cam.R), t: apply(turn, cam.t) };
    expected = seenAt(pose);
    let matches = pair(expected, dots, [0, 0], 14 * unit);
    if (matches.length < 8) return (why = `few paired: ${matches.length}`), null;
    if (fresh) {
      // From a rough start: close in gently, re-pairing as it goes.
      for (const soft of [10, 6, 4]) {
        pose = refine(pose, matches, soft * unit, 4);
        matches = pair(seenAt(pose), dots, [0, 0], soft * 1.5 * unit);
        if (matches.length < 8) return (why = `few paired: ${matches.length}`), null;
      }
    }
    pose = refine(pose, matches, 6 * unit, 3);
    pose = refine(pose, matches, 2.5 * unit, 4);
    // Again, now that the pose is close: tighter, so a light's neighbour is not taken for it.
    for (let again = 0; again < 2; again++) {
      expected = seenAt(pose);
      matches = pair(expected, dots, [0, 0], (again ? 5 : 8) * unit);
      if (matches.length < 8) return (why = `few paired: ${matches.length}`), null;
      pose = refine(pose, matches, 2 * unit, 3);
    }
    const errors = matches.map(({ X, x, y }) => {
      const p = apply(pose.R, X).map((v, k) => v + pose.t[k]);
      return Math.hypot(p[0] / p[2] - x, p[1] / p[2] - y) / unit;
    });
    const good = errors.filter((e) => e < 4).length;
    // Trusted when plenty of lights agree, and they are most of what could be paired at all. How
    // closely they agree depends on how good the map is; `error` says, for the caller to judge.
    if (good < 12 || good < matches.length * 0.6 || median(errors) > 3.5) return (why = `poor fit: ${good} of ${matches.length} good, median ${median(errors).toFixed(1)}`), null;
    cam = pose;
    fresh = false;
    why = '';
    return {
      cam,
      matched: matches.filter((_, k) => errors[k] < 4).map((m) => ({ light: m.light, x: blobs[m.dot].x, y: blobs[m.dot].y })),
      moved: Math.hypot(shift[0], shift[1]) / unit,
      error: median(errors),
    };
  }

  return { start, frame, pose: () => cam, why: () => why };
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
