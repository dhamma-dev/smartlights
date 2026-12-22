// Where the lights are, as the effects are to see them: worked out from the saved scans in one
// place, for the server (which plays the effects) and for any page that draws the lights, so that
// all of them agree. The present app has an older way of its own (placeLights in app.js), and for
// the same scan both give the same positions.
//
//   mapsOf(views, count)      the maps there are for that many lights
//   chosen(maps, id)          the one to use: the one asked for, or the newest in 3D
//   spotsOf(map)              what space.js needs to work a map out, for a scan of the old kind
//   place(map, { ... })       -> { pos, ok, strings, flat, sure, guess }

import { turn } from './angle.js';

export const STILLS = 'stills'; // the id of the map made of separate viewpoints together
const whole = (v) => v.frames?.length > 0 || !!v.solved;

export function mapsOf(views, count) {
  const real = views.filter((v) => v.count === count && !v.pose?.angle);
  const maps = real.filter(whole).map((v) => ({ id: v.id, name: v.name, at: v.at ?? null, views: [v], solved: v.solved?.points?.length === count ? v.solved : null }));
  const stills = real.filter((v) => !whole(v));
  if (stills.length) maps.push({ id: STILLS, name: stills.length > 1 ? `Separate viewpoints (${stills.length})` : stills[0].name, at: null, views: stills, solved: null });
  for (const map of maps) map.flat = map.solved ? !!map.solved.flat : spotsOf(map).length < 2;
  return maps;
}

export function chosen(maps, id) {
  const scans = maps.filter((m) => m.id !== STILLS);
  return maps.find((m) => m.id === id) || scans.filter((m) => !m.flat).pop() || scans.pop() || maps[0] || null;
}

// The lights as seen from every spot of a scan: an even share of the in-between ones, up to a total.
export function spotsOf(map, most = 200) {
  const extras = map.views.reduce((sum, v) => sum + (v.more?.length || 0), 0);
  const every = Math.max(1, extras / most);
  return map.views.flatMap((v) => [
    { aspect: v.aspect, points: v.points },
    ...(v.frames || []).map((points) => ({ aspect: v.aspect, points })),
    ...(v.more || []).filter((_, k) => Math.floor((k + 1) / every) > Math.floor(k / every)).map((points) => ({ aspect: v.aspect, points, extra: true })),
  ]);
}

const rounded = (v) => Math.round(v * 1e5) / 1e5;

// space: { points, sure, flat }, the map worked out in 3D (its own `solved`, or from space.js).
// yaw: how far the lights are turned, so that the front is where they are watched from (radians).
export function place(map, { count, strings, space = map?.solved, yaw = 0 }) {
  const pos = new Float32Array(count * 3);
  const ok = new Uint8Array(count);
  if (!map) return { ...standIn(count), strings, flat: false, sure: null, guess: true };
  const solid = space && !space.flat && space.points.length === count;
  if (solid) {
    space.points.forEach((p, i) => {
      if (!p) return;
      pos.set(yaw ? turn(p, yaw, 0) : p, i * 3);
      ok[i] = 1;
    });
  } else {
    // Flat, as the camera saw them, fitted into a box from -1 to 1.
    const { aspect, points } = map.views[0];
    const seen = points.filter((p) => p.x >= 0 || p.y >= 0); // (lights never seen are parked off the picture)
    const xs = seen.map((p) => p.x * aspect);
    const ys = seen.map((p) => -p.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const half = Math.max(Math.max(...xs) - cx, Math.max(...ys) - cy, 1e-6);
    points.forEach((p, i) => {
      if (p.x < 0 && p.y < 0) return;
      pos[i * 3] = (p.x * aspect - cx) / half;
      pos[i * 3 + 1] = (-p.y - cy) / half;
      ok[i] = 1;
    });
  }
  // Which way is up, as set for this scan: the whole layout leant about the line of sight.
  const lean = ((map.views[0].pose?.roll || 0) * Math.PI) / 180;
  if (lean) {
    const c = Math.cos(lean);
    const s = Math.sin(lean);
    for (let i = 0; i < count; i++) {
      const x = pos[i * 3];
      const y = pos[i * 3 + 1];
      pos[i * 3] = x * c - y * s;
      pos[i * 3 + 1] = x * s + y * c;
    }
  }
  for (let i = 0; i < pos.length; i++) pos[i] = rounded(pos[i]);
  return { pos, ok, strings, flat: !solid, sure: solid ? space.sure ?? null : null, guess: false };
}

// Not scanned yet: a tree with the wire wound up it from the ground, which is how most are hung.
// The patterns that need no map look right on it, and the others look like something.
function standIn(count) {
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const h = 1 - (1 - (i + 0.5) / count) ** 0.62; // more of the wire is round the bottom, where it is wide
    const r = 0.52 * (1 - h) + 0.02;
    const a = h * Math.PI * 2 * Math.max(4, Math.sqrt(count) * 0.8);
    pos.set([rounded(r * Math.cos(a)), rounded(h * 2 - 1), rounded(r * Math.sin(a))], i * 3);
  }
  return { pos, ok: new Uint8Array(count).fill(1) };
}
