// Which way the camera was turned at any moment, from the phone's own account of how it is held
// (the browser's "deviceorientation" readings: the phone's gyroscope and its sense of which way
// is down, already put together by the phone).
//
// The world here is the phone's: z straight up, x and y level, heading wherever the phone had it
// when the page began. That is all the new scan needs, since only changes in heading matter to it.
// Measured against a walk whose camera positions were known (18 Dec): within half a degree, and
// drifting about a degree a minute in heading.
//
// The camera's frame is the picture's: x to the right, y down, z out through the lens.

// alpha, beta, gamma in degrees, as the browser gives them. Returns a quaternion [w, x, y, z]
// taking the phone's frame (x right, y up the screen, z out of the screen) to the world's.
function fromAngles(alpha, beta, gamma) {
  const h = Math.PI / 360;
  const [ca, sa, cb, sb, cg, sg] = [Math.cos(alpha * h), Math.sin(alpha * h), Math.cos(beta * h), Math.sin(beta * h), Math.cos(gamma * h), Math.sin(gamma * h)];
  // About z by alpha, then x by beta, then y by gamma.
  return [ca * cb * cg - sa * sb * sg, ca * sb * cg - sa * cb * sg, ca * cb * sg + sa * sb * cg, sa * cb * cg + ca * sb * sg];
}

function matrix([w, x, y, z]) {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

// screenAngle: how far the page is turned from the phone's upright (0, 90, 180 or 270), as
// screen.orientation.angle gives it. Only upright (0) has been tried on a real phone.
export function createTurning({ screenAngle = 0, keep = 4000 } = {}) {
  const times = [];
  const turns = [];
  const s = (screenAngle * Math.PI) / 180;
  const [cs, ss] = [Math.cos(s), Math.sin(s)];
  return {
    get readings() {
      return times.length;
    },
    // A reading: the time it came (on the page's clock, milliseconds) and its three angles.
    add(time, alpha, beta, gamma) {
      if (alpha === null || beta === null || gamma === null || !(time > (times[times.length - 1] ?? -Infinity))) return;
      times.push(time);
      turns.push(fromAngles(alpha, beta, gamma));
      if (times.length > keep * 2) (times.splice(0, keep), turns.splice(0, keep));
    },
    // The rotation, nine numbers row by row, that takes the camera's frame to the world's at that
    // time; null if there is no reading within a quarter of a second of it.
    at(time) {
      let hi = times.length;
      let lo = 0;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] < time) lo = mid + 1;
        else hi = mid;
      }
      const a = Math.max(0, lo - 1);
      const b = Math.min(times.length - 1, lo);
      if (b < 0 || Math.min(Math.abs(times[a] - time), Math.abs(times[b] - time)) > 250) return null;
      const t = times[b] > times[a] ? Math.min(1, Math.max(0, (time - times[a]) / (times[b] - times[a]))) : 0;
      // Part-way between the two readings either side (they are a sixtieth of a second apart).
      const qa = turns[a];
      let qb = turns[b];
      if (qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3] < 0) qb = qb.map((v) => -v);
      const q = qa.map((v, k) => v + t * (qb[k] - v));
      const n = Math.hypot(...q);
      const m = matrix(q.map((v) => v / n));
      // Camera to page (x stays, y and z flip), page to phone (turned by the screen's angle).
      const out = new Array(9);
      for (let r = 0; r < 3; r++) {
        const [x, y, z] = [m[3 * r], m[3 * r + 1], m[3 * r + 2]];
        out[3 * r] = x * cs + y * ss;
        out[3 * r + 1] = -(-x * ss + y * cs);
        out[3 * r + 2] = -z;
      }
      return out;
    },
  };
}
