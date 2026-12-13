// Scenes for the 3D simulator. Units are metres: x across the room, y up, z out from the back wall.
//
// make() returns:
//   route      where the string is first hung. P() points are pinned (a nail or clip), F() are free.
//   strings    instead of route, for several separate strings: [{ route, perMetre, slack }, ...].
//              Each string gets lights according to its own length and lights per metre.
//   colliders  solid objects the string can rest on.
//   decor      things that are only looked at; the string passes through them.
// A scene may also set `env`: wall and floor colours, `outdoor: true` (night sky, no back wall),
// `view` (where the camera starts), `look` (how the bulbs are drawn, for a scene at another scale) and `spill` (how strongly the lights light their surroundings, 1 as normal). Shapes sharing a `group` are dragged around together.

export const ROOM = { w: 4.4, d: 4 };

// ---- shapes ----

// slab() takes the two opposite corners of a box.
const slab = (x0, x1, y0, y1, z0, z1, color) => ({
  type: 'box', x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2,
  w: x1 - x0, h: y1 - y0, d: z1 - z0, color,
});
const ball = (x, y, z, r, color) => ({ type: 'ball', x, y, z, r, color });
// Cylinders and cones stand upright; x, y, z is the centre of the base.
const post = (x, y, z, r, h, color) => ({ type: 'post', x, y, z, r, h, color });
const cone = (x, y, z, r, h, color) => ({ type: 'cone', x, y, z, r, h, color });
// A round bar between any two points: rails, beams, branches.
const bar = (a, b, r, color) => ({
  type: 'bar', x0: a[0], y0: a[1], z0: a[2], x1: b[0], y1: b[1], z1: b[2], r, color,
});
// A pitched roof with its ridge running along x. Only looked at, never collided with.
const roof = (x0, x1, y, h, z0, z1, color) => ({ type: 'roof', x0, x1, y, h, z0, z1, color });
const glowing = (shape) => ({ ...shape, glow: true }); // shines by itself: a flame, a lamp, a star
const together = (group, shapes) => shapes.map((s) => ({ ...s, group }));

const P = (x, y, z) => ({ x, y, z, pin: true });
const F = (x, y, z) => ({ x, y, z });

// Route points winding around the straight line from a to b, clipped on every half turn.
// `phase` is the starting angle; pass the returned route's `.phase` on to continue smoothly.
function wind(a, b, radius, turns, phase = 0) {
  const dir = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(...dir);
  const d = dir.map((v) => v / len);
  // u and v are two directions at right angles to the line and to each other.
  const ref = Math.abs(d[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  const dot = ref[0] * d[0] + ref[1] * d[1] + ref[2] * d[2];
  let u = ref.map((v, i) => v - d[i] * dot);
  const ul = Math.hypot(...u);
  u = u.map((v) => v / ul);
  const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
  const steps = Math.max(4, Math.round(turns * 8));
  const route = [];
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const angle = phase + t * turns * Math.PI * 2;
    const c = Math.cos(angle) * radius;
    const s = Math.sin(angle) * radius;
    route.push({
      x: a[0] + dir[0] * t + u[0] * c + v[0] * s,
      y: a[1] + dir[1] * t + u[1] * c + v[1] * s,
      z: a[2] + dir[2] * t + u[2] * c + v[2] * s,
      pin: k % 4 === 0,
    });
  }
  route.phase = phase + turns * Math.PI * 2;
  return route;
}

// ---- colours ----

const WOOD = 0x6b4c33;
const WOOD_DARK = 0x4a3524;
const WOOD_PALE = 0x9a7b55;
const PLUM = 0x5a4a6e;
const TEAL = 0x3f6478;
const WINE = 0x7a3f4f;
const OLIVE = 0x6b6738;
const PINE = 0x1f4a30;
const LEAF = 0x2f5a35;
const CREAM = 0xb8ab94;
const BRICK = 0x7a4032;
const STONE = 0x5d6066;
const IRON = 0x25282d;
const CLAY = 0x9a5a3c;
const WARM = 0xffd9a0;
const FIRE = 0xff7a2a;

const NIGHT = { outdoor: true, floor: 0x1c2a1c };

// A scene made from a photo (tools/photo-scene.py): the photo with its bulbs painted out stands as
// a backdrop PHOTO_WIDE metres across, and one of our lights hangs where each bulb was. The lights
// are fixed, and the scene comes with its viewpoint already saved, since there is nothing to scan:
// where every light sits in the picture is known from the photo.
export const PHOTO_WIDE = 6;

export const SCENES = {
  parliament: {
    label: 'Parliament, Victoria (photo)',
    photo: 'scenes/parliament', // .jpg is the backdrop, .json the lights
    // A model 6 m wide of a building 150 m wide, so the bulbs are drawn small and with no lens glare.
    env: {
      outdoor: true, bare: true, view: { fit: [6, 4] },
      look: { size: 0.0055, glow: 0.075, glare: 0, wash: 0.45 },
    },
    make: () => ({ route: [], colliders: [], decor: [] }),
  },

  hooks: {
    label: 'Wall hooks',
    slack: 1.2,
    make() {
      const route = [];
      for (let i = 0; i < 6; i++) route.push(P(-1.75 + i * 0.7, i % 2 ? 1.95 : 2.15, 0.04));
      for (let i = 5; i >= 0; i--) route.push(P(-1.75 + i * 0.7, i % 2 ? 1.05 : 1.25, 0.04));
      return {
        route,
        colliders: [
          slab(-0.8, 0.8, 0, 0.55, 0, 0.45, WOOD),
          ball(1.5, 0.2, 1.0, 0.2, TEAL),
          slab(-1.7, -1.2, 0, 0.4, 0.6, 1.1, WOOD_DARK),
          post(-0.45, 0.55, 0.22, 0.07, 0.22, CLAY),
          ball(-0.45, 0.9, 0.22, 0.16, LEAF),
          slab(0.1, 0.55, 0.55, 0.61, 0.08, 0.36, WINE),
          slab(0.14, 0.52, 0.61, 0.66, 0.1, 0.34, OLIVE),
        ],
        decor: [slab(-1.3, 1.3, 0, 0.006, 0.7, 2.3, 0x3d3550)],
      };
    },
  },

  grid: {
    label: 'Wall grid',
    slack: 1.01,
    env: { wall: 0x262a33 },
    make() {
      // Up and down the wall in columns, clipped top and bottom: a rough screen to draw pictures on.
      const route = [];
      for (let i = 0; i < 12; i++) {
        const x = -1.65 + i * 0.3;
        const ends = i % 2 ? [0.6, 2.3] : [2.3, 0.6];
        route.push(P(x, ends[0], 0.04), P(x, ends[1], 0.04));
      }
      return {
        route,
        colliders: [
          slab(-1.9, -1.0, 0, 0.42, 0.9, 1.5, WOOD_DARK),
          ball(1.4, 0.22, 1.2, 0.22, PLUM),
          ball(1.75, 0.14, 0.9, 0.14, TEAL),
        ],
        decor: [slab(-1.6, 1.6, 0, 0.006, 0.8, 2.6, 0x2f3d4a)],
      };
    },
  },

  heart: {
    label: 'Heart',
    slack: 1.03,
    env: { wall: 0x33262c },
    make() {
      const route = [];
      const steps = 48;
      for (let k = 0; k <= steps; k++) {
        const t = (k / steps) * Math.PI * 2;
        const hx = 16 * Math.sin(t) ** 3;
        const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        route.push({ x: hx * 0.062, y: 1.62 + hy * 0.058, z: 0.04, pin: k % 2 === 0 });
      }
      return {
        route,
        colliders: [
          slab(-1.0, 1.0, 0.42, 0.48, 0, 0.4, WOOD),
          slab(-0.95, -0.89, 0, 0.42, 0.04, 0.36, WOOD_DARK),
          slab(0.89, 0.95, 0, 0.42, 0.04, 0.36, WOOD_DARK),
          post(-0.7, 0.48, 0.2, 0.06, 0.16, CLAY),
          ball(-0.7, 0.72, 0.2, 0.11, LEAF),
          post(0.72, 0.48, 0.2, 0.025, 0.2, CREAM),
        ],
        decor: [glowing(ball(0.72, 0.71, 0.2, 0.018, WARM))],
      };
    },
  },

  tree: {
    label: 'Christmas tree',
    slack: 1.03,
    make() {
      // Wind the string down the tree in a spiral, clipped on every half turn.
      const tree = { x: 0, z: 1.3, base: 0.3, r: 0.8, h: 1.9 };
      const top = tree.base + tree.h;
      const route = [];
      const steps = 80;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const y = top - 0.12 - t * 1.66;
        const r = (tree.r * (top - y)) / tree.h + 0.03;
        const a = t * 5 * Math.PI * 2;
        route.push({ x: tree.x + r * Math.cos(a), y, z: tree.z + r * Math.sin(a), pin: k % 8 === 0 });
      }
      return {
        route,
        colliders: [
          ...together('tree', [
            cone(tree.x, tree.base, tree.z, tree.r, tree.h, PINE),
            post(tree.x, 0, tree.z, 0.07, tree.base, WOOD_DARK),
          ]),
          slab(-1.5, -1.1, 0, 0.3, 1.5, 1.9, WINE),
          slab(1.0, 1.5, 0, 0.35, 1.7, 2.1, TEAL),
          slab(-1.05, -0.75, 0, 0.2, 2.0, 2.3, OLIVE),
          slab(0.6, 0.85, 0, 0.22, 2.2, 2.45, PLUM),
        ],
        decor: [
          ...together('tree', [glowing(ball(tree.x, top + 0.04, tree.z, 0.07, 0xffe08a))]),
          slab(-1.5, -1.1, 0.3, 0.32, 1.67, 1.73, WARM),
          slab(1.0, 1.5, 0.35, 0.37, 1.87, 1.93, WARM),
          post(0, 0, 1.3, 1.25, 0.008, 0x5a2a30),
        ],
      };
    },
  },

  shelf: {
    label: 'Bookshelf',
    slack: 1.15,
    make() {
      return {
        route: [
          P(-1.15, 1.92, 0.18), F(-0.5, 2.2, 0.18), F(0, 2.25, 0.18), F(0.5, 2.2, 0.18), P(1.15, 1.92, 0.18),
          P(1.0, 1.52, 0.42), P(-1.0, 1.52, 0.42), P(-1.0, 0.92, 0.42), P(1.0, 0.92, 0.42),
        ],
        colliders: [
          slab(-0.94, -0.9, 0, 1.84, 0, 0.36, WOOD_DARK),
          slab(0.9, 0.94, 0, 1.84, 0, 0.36, WOOD_DARK),
          slab(-0.9, 0.9, 1.8, 1.84, 0, 0.36, WOOD),
          slab(-0.9, 0.9, 1.2, 1.24, 0, 0.36, WOOD),
          slab(-0.9, 0.9, 0.6, 0.64, 0, 0.36, WOOD),
          ball(0, 1.98, 0.18, 0.14, TEAL),
          slab(-0.6, -0.3, 1.84, 2.0, 0.05, 0.3, WINE),
          slab(0.4, 0.6, 1.84, 2.06, 0.06, 0.28, OLIVE),
          slab(-0.8, -0.72, 1.24, 1.5, 0.05, 0.3, WINE),
          slab(-0.7, -0.63, 1.24, 1.55, 0.05, 0.3, TEAL),
          slab(-0.61, -0.55, 1.24, 1.47, 0.05, 0.3, CREAM),
          slab(-0.53, -0.45, 1.24, 1.52, 0.05, 0.3, PLUM),
          ball(0.3, 1.34, 0.18, 0.1, PLUM),
          slab(0.2, 0.6, 0.64, 0.85, 0.05, 0.3, OLIVE),
          ball(-0.4, 0.76, 0.18, 0.12, WINE),
          slab(-0.8, -0.3, 0, 0.3, 0.02, 0.32, CREAM),
          slab(0.1, 0.75, 0, 0.42, 0.02, 0.32, TEAL),
        ],
        decor: [slab(-0.9, 0.9, 0, 1.84, 0, 0.012, 0x2e2118)],
      };
    },
  },

  living: {
    label: 'Living room',
    slack: 1.15,
    make() {
      return {
        route: [
          P(-2.1, 1.8, 0.04), F(-1.0, 1.2, 0.36), F(0, 1.15, 0.36), F(1.0, 1.2, 0.36),
          F(1.65, 1.95, 0.7), P(2.1, 1.6, 0.04),
        ],
        colliders: [
          slab(-1, 1, 0.12, 0.45, 0.25, 1.05, PLUM),
          slab(-1, 1, 0.12, 0.92, 0.25, 0.47, PLUM),
          slab(-1.18, -1, 0.12, 0.62, 0.25, 1.05, PLUM),
          slab(1, 1.18, 0.12, 0.62, 0.25, 1.05, PLUM),
          slab(-0.9, -0.5, 0.45, 0.75, 0.47, 0.6, WINE),
          slab(0.45, 0.9, 0.45, 0.75, 0.47, 0.6, TEAL),
          post(1.65, 0, 0.7, 0.02, 1.45, WOOD_DARK),
          ball(1.65, 1.6, 0.7, 0.2, OLIVE),
          ball(-1.6, 0.18, 1.6, 0.18, TEAL),
          slab(1.2, 1.7, 0, 0.45, 1.6, 2.1, WOOD),
          slab(-0.6, 0.6, 0.3, 0.36, 1.6, 2.2, WOOD_PALE),
          slab(-0.55, -0.49, 0, 0.3, 1.65, 2.15, WOOD_DARK),
          slab(0.49, 0.55, 0, 0.3, 1.65, 2.15, WOOD_DARK),
        ],
        decor: [
          slab(-1.5, 1.5, 0, 0.006, 1.1, 2.9, 0x4a3a44),
          slab(-0.7, 0.7, 1.45, 2.25, 0, 0.02, WOOD_DARK),
          slab(-0.64, 0.64, 1.51, 2.19, 0.02, 0.025, 0x3a4c5c),
        ],
      };
    },
  },

  mantel: {
    label: 'Fireplace',
    slack: 1.22,
    env: { wall: 0x34302c, floor: 0x2c2420 },
    make() {
      return {
        route: [
          // A garland swagged along the mantel, then a frame around the mirror above it.
          P(-1.05, 1.21, 0.46), P(-0.52, 1.21, 0.46), P(0, 1.21, 0.46), P(0.52, 1.21, 0.46), P(1.05, 1.21, 0.46),
          P(0.7, 1.5, 0.05), P(0.7, 2.35, 0.05), P(0, 2.5, 0.05), P(-0.7, 2.35, 0.05), P(-0.7, 1.5, 0.05),
        ],
        colliders: [
          slab(-0.95, -0.45, 0, 1.1, 0, 0.35, BRICK),
          slab(0.45, 0.95, 0, 1.1, 0, 0.35, BRICK),
          slab(-0.45, 0.45, 0.7, 1.1, 0, 0.35, BRICK),
          slab(-1.08, 1.08, 1.1, 1.18, 0, 0.45, WOOD_DARK),
          slab(-1.2, 1.2, 0, 0.05, 0, 0.8, STONE),
          post(-0.85, 1.18, 0.2, 0.03, 0.22, CREAM),
          post(-0.7, 1.18, 0.24, 0.03, 0.15, CREAM),
          slab(0.55, 0.9, 1.18, 1.42, 0.1, 0.24, WOOD_PALE),
          ball(0.2, 1.28, 0.2, 0.1, TEAL),
          slab(-1.9, -1.3, 0, 0.5, 0.5, 1.1, WINE),
          slab(-1.9, -1.3, 0.5, 1.0, 0.5, 0.62, WINE),
        ],
        decor: [
          slab(-0.45, 0.45, 0.05, 0.7, 0, 0.06, 0x120c0a),
          glowing(cone(-0.12, 0.08, 0.2, 0.1, 0.3, FIRE)),
          glowing(cone(0.1, 0.08, 0.22, 0.08, 0.22, 0xffb040)),
          glowing(cone(0.0, 0.08, 0.16, 0.06, 0.38, 0xff5a1e)),
          bar([-0.3, 0.09, 0.2], [0.3, 0.09, 0.24], 0.04, 0x2a1a12),
          glowing(ball(-0.85, 1.42, 0.2, 0.015, WARM)),
          glowing(ball(-0.7, 1.35, 0.24, 0.015, WARM)),
          slab(-0.6, 0.6, 1.55, 2.3, 0, 0.02, 0x8a7a50),
          slab(-0.54, 0.54, 1.61, 2.24, 0.02, 0.025, 0x4a5560),
          slab(-0.75, -0.6, 0.72, 1.1, 0.45, 0.47, WINE),
          slab(0.6, 0.75, 0.72, 1.1, 0.45, 0.47, PINE),
        ],
      };
    },
  },

  stairs: {
    label: 'Staircase',
    slack: 1.03,
    env: { wall: 0x2e3238, view: { pos: [0.4, 1.9, 5.6], target: [0.2, 1.3, 0.6] } },
    make() {
      const colliders = [];
      const rise = 0.18;
      const run = 0.3;
      const left = -1.4;
      const edge = 0.95; // z of the handrail
      for (let i = 0; i < 8; i++) {
        const x = left + i * run;
        colliders.push(slab(x, x + run, 0, (i + 1) * rise, 0, 1.0, i % 2 ? WOOD : WOOD_PALE));
        colliders.push(post(x + run / 2, (i + 1) * rise, edge, 0.012, 0.85, IRON));
      }
      const top = 8 * rise;
      colliders.push(slab(left + 8 * run, 2.2, 0, top, 0, 1.0, WOOD));
      const railStart = [left + run / 2, rise + 0.85, edge];
      const railTurn = [left + 7.5 * run, top + 0.85, edge];
      const railEnd = [2.15, top + 0.85, edge];
      colliders.push(
        bar(railStart, railTurn, 0.03, WOOD_DARK),
        bar(railTurn, railEnd, 0.03, WOOD_DARK),
        post(railStart[0], rise, edge, 0.04, 0.9, WOOD_DARK),
        post(1.5, top, edge, 0.012, 0.85, IRON),
        post(2.15, top, edge, 0.04, 0.9, WOOD_DARK),
        post(1.8, top, 0.4, 0.12, 0.25, CLAY),
        ball(1.8, top + 0.5, 0.4, 0.28, LEAF),
        ball(-1.9, 0.2, 1.5, 0.2, PLUM),
      );
      const up = wind(railStart, railTurn, 0.065, 8);
      const along = wind(railTurn, railEnd, 0.065, 4, up.phase);
      return {
        route: [F(-2.0, 0.05, 1.7), F(-1.6, 0.05, 1.4), ...up, ...along.slice(1)],
        colliders,
        decor: [
          slab(-0.9, -0.5, 1.5, 1.95, 0, 0.02, WOOD_DARK),
          slab(-0.2, 0.2, 1.9, 2.35, 0, 0.02, WOOD_DARK),
          slab(0.5, 0.9, 2.3, 2.75, 0, 0.02, WOOD_DARK),
          slab(-0.86, -0.54, 1.54, 1.91, 0.02, 0.025, 0x55606e),
          slab(-0.16, 0.16, 1.94, 2.31, 0.02, 0.025, 0x6e5560),
          slab(0.54, 0.86, 2.34, 2.71, 0.02, 0.025, 0x5c6e55),
        ],
      };
    },
  },

  bedroom: {
    label: 'Four-poster bed',
    slack: 1.12,
    env: { wall: 0x2d2b38, floor: 0x2a2622, view: { pos: [0.6, 1.9, 6.0], target: [0, 1.2, 1.1] } },
    make() {
      const back = 0.14;
      const front = 2.1;
      const high = 2.1;
      const corner = (x, z) => post(x, 0, z, 0.035, high, WOOD_DARK);
      const frame = [
        bar([-1, high, back], [1, high, back], 0.03, WOOD_DARK),
        bar([1, high, back], [1, high, front], 0.03, WOOD_DARK),
        bar([1, high, front], [-1, high, front], 0.03, WOOD_DARK),
        bar([-1, high, front], [-1, high, back], 0.03, WOOD_DARK),
      ];
      const y = high + 0.05;
      return {
        route: [
          // Swags hanging around the top of the frame, then wound down the near post.
          P(-1, y, back), F(-0.5, y - 0.2, back), P(0, y, back), F(0.5, y - 0.2, back), P(1, y, back),
          F(1, y - 0.2, 0.65), P(1, y, 1.12), F(1, y - 0.2, 1.6), P(1, y, front),
          F(0.5, y - 0.2, front), P(0, y, front), F(-0.5, y - 0.2, front), P(-1, y, front),
          ...wind([-1, high - 0.1, front], [-1, 0.35, front], 0.075, 5),
        ],
        colliders: [
          corner(-1, back), corner(1, back), corner(-1, front), corner(1, front),
          ...frame,
          slab(-1, 1, 0, 1.15, 0.02, 0.1, WOOD_DARK),
          slab(-0.95, 0.95, 0.2, 0.5, 0.1, 2.08, CREAM),
          slab(-0.97, 0.97, 0.5, 0.56, 0.9, 2.1, TEAL),
          slab(-0.8, -0.1, 0.5, 0.66, 0.16, 0.6, 0xc9c0b0),
          slab(0.1, 0.8, 0.5, 0.66, 0.16, 0.6, 0xc9c0b0),
          slab(1.35, 1.85, 0, 0.5, 0.05, 0.5, WOOD),
          post(1.6, 0.5, 0.28, 0.03, 0.25, IRON),
          slab(-1.9, -1.35, 0, 0.4, 0.9, 1.5, WINE),
        ],
        decor: [
          glowing(ball(1.6, 0.83, 0.28, 0.09, WARM)),
          slab(-1.6, 1.6, 0, 0.006, 1.2, 3.0, 0x3b3348),
          slab(-0.5, 0.5, 1.45, 1.95, 0, 0.02, WOOD_PALE),
          slab(-0.45, 0.45, 1.5, 1.9, 0.02, 0.025, 0x4a5c58),
        ],
      };
    },
  },

  pergola: {
    label: 'Patio pergola',
    slack: 1.08,
    env: { ...NIGHT, floor: 0x2b2a28, view: { pos: [0, 3.9, 6.4], target: [0, 1.5, 1.9] } },
    make() {
      const back = 0.7;
      const front = 3.1;
      const high = 2.3;
      const route = [];
      // Back and forth between the two side beams, like café lights.
      for (let k = 0; k <= 6; k++) {
        route.push(P(k % 2 ? 1.5 : -1.5, high + 0.07, back + 0.1 + (k * (front - back - 0.2)) / 6));
      }
      const planter = (x, z) => [post(x, 0, z, 0.2, 0.35, CLAY), ball(x, 0.55, z, 0.26, LEAF)];
      return {
        route,
        colliders: [
          post(-1.5, 0, back, 0.06, high, WOOD), post(1.5, 0, back, 0.06, high, WOOD),
          post(-1.5, 0, front, 0.06, high, WOOD), post(1.5, 0, front, 0.06, high, WOOD),
          bar([-1.5, high, back - 0.2], [-1.5, high, front + 0.2], 0.05, WOOD_DARK),
          bar([1.5, high, back - 0.2], [1.5, high, front + 0.2], 0.05, WOOD_DARK),
          bar([-1.75, high - 0.1, back], [1.75, high - 0.1, back], 0.05, WOOD_DARK),
          bar([-1.75, high - 0.1, front], [1.75, high - 0.1, front], 0.05, WOOD_DARK),
          ...together('table', [
            post(0, 0, 1.9, 0.05, 0.72, IRON),
            post(0, 0.72, 1.9, 0.55, 0.04, WOOD_PALE),
          ]),
          post(-0.9, 0, 1.9, 0.17, 0.45, WINE),
          post(0.9, 0, 1.9, 0.17, 0.45, TEAL),
          post(0, 0, 2.8, 0.17, 0.45, OLIVE),
          ...planter(-1.95, 0.5), ...planter(1.95, 0.5),
        ],
        decor: [
          ...together('table', [
            post(0, 0.76, 1.9, 0.04, 0.1, 0x8a8f96),
            glowing(ball(0, 0.9, 1.9, 0.03, WARM)),
          ]),
          slab(-1.9, 1.9, 0, 0.012, 0.3, 3.5, 0x3a3835),
        ],
      };
    },
  },

  fence: {
    label: 'Garden fence',
    slack: 1.12,
    env: { ...NIGHT, view: { pos: [0, 1.7, 6.0], target: [0, 0.8, 1.2] } },
    make() {
      const colliders = [];
      const route = [];
      const z = 1.0;
      for (let i = 0; i < 7; i++) {
        const x = -2.1 + i * 0.7;
        colliders.push(slab(x - 0.05, x + 0.05, 0, 1.15, z - 0.05, z + 0.05, WOOD_DARK));
        if (i < 6) colliders.push(slab(x + 0.05, x + 0.65, 0.12, 1.0, z - 0.012, z + 0.012, WOOD));
        route.push(P(x, 1.18, z));
      }
      // Off the last post and over the bushes in front, ending loose on the grass.
      route.push(
        F(1.75, 0.9, 1.6), F(1.25, 0.95, 1.95), F(0.5, 0.3, 2.1), F(-0.25, 1.0, 1.95),
        F(-0.95, 0.3, 2.15), F(-1.55, 0.8, 1.95), F(-2.0, 0.1, 2.3),
      );
      colliders.push(
        ball(1.25, 0.36, 1.95, 0.46, LEAF),
        ball(-0.25, 0.4, 1.95, 0.52, PINE),
        ball(-1.55, 0.3, 1.95, 0.4, LEAF),
        post(0.55, 0, 2.7, 0.16, 0.3, CLAY),
        ball(0.55, 0.45, 2.7, 0.2, 0x6a4a6e),
      );
      return {
        route,
        colliders,
        decor: [
          post(1.3, 0, 0.2, 0.13, 1.7, WOOD_DARK),
          ball(1.3, 2.2, 0.2, 0.75, 0x1d3a24),
          ball(0.75, 1.95, 0.35, 0.5, 0x21402a),
          ball(1.85, 2.0, 0.1, 0.55, 0x1a3320),
          post(-1.2, 0, 0.1, 0.09, 1.2, WOOD_DARK),
          cone(-1.2, 0.6, 0.1, 0.6, 1.8, 0x1a3324),
          post(-0.6, 0, 3.0, 0.3, 0.012, STONE),
          post(0.1, 0, 3.4, 0.3, 0.012, STONE),
          post(-0.4, 0, 3.9, 0.3, 0.012, STONE),
        ],
      };
    },
  },

  oak: {
    label: 'Old oak',
    slack: 1.03,
    env: { ...NIGHT, view: { pos: [0.6, 1.9, 6.6], target: [0.3, 1.4, 1.8] } },
    make() {
      const x = 0;
      const z = 1.8;
      const fork = [x, 1.65, z];
      const limb = [1.6, 2.35, 2.2];
      const trunk = wind([x, 0.15, z], [x, 1.55, z], 0.235, 4);
      const out = wind(
        [fork[0] + 0.3, fork[1] + 0.13, fork[2] + 0.07], limb, 0.11, 5, trunk.phase,
      );
      return {
        route: [...trunk, ...out, F(limb[0] + 0.1, limb[1] - 0.7, limb[2])],
        colliders: [
          ...together('oak', [
            post(x, 0, z, 0.2, 1.7, 0x3d2c20),
            bar(fork, limb, 0.075, 0x3d2c20),
            bar(fork, [-1.4, 2.5, 1.5], 0.08, 0x3d2c20),
            bar(fork, [-0.2, 2.9, 2.2], 0.07, 0x3d2c20),
          ]),
          slab(-1.9, -0.9, 0.38, 0.44, 2.3, 2.7, WOOD_PALE),
          slab(-1.85, -1.78, 0, 0.38, 2.35, 2.65, IRON),
          slab(-1.02, -0.95, 0, 0.38, 2.35, 2.65, IRON),
          slab(-1.9, -0.9, 0.44, 0.9, 2.3, 2.35, WOOD_PALE),
          ball(1.5, 0.22, 3.0, 0.22, STONE),
        ],
        decor: [
          ...together('oak', [
            ball(-1.3, 2.9, 1.4, 0.6, 0x1d3a24),
            ball(-0.3, 3.3, 2.0, 0.7, 0x21402a),
            ball(0.9, 3.1, 1.5, 0.6, 0x1a3320),
            ball(0.2, 3.0, 1.2, 0.55, 0x1d3a24),
          ]),
          post(-0.6, 0, 2.5, 0.05, 0.3, IRON),
          glowing(ball(-0.6, 0.36, 2.5, 0.06, WARM)),
        ],
      };
    },
  },

  arch: {
    label: 'Garden arch',
    slack: 1.03,
    env: { ...NIGHT, view: { pos: [0, 1.6, 6.2], target: [0, 1.2, 1.6] } },
    make() {
      const z = 1.6;
      const R = 0.95;
      const spring = 1.15; // height where the legs end and the curve begins
      const colliders = [
        post(-R, 0, z, 0.04, spring, IRON),
        post(R, 0, z, 0.04, spring, IRON),
      ];
      const curve = [];
      for (let k = 0; k <= 10; k++) {
        const a = Math.PI - (k / 10) * Math.PI;
        curve.push([R * Math.cos(a), spring + R * Math.sin(a), z]);
      }
      let route = wind([-R, 0.42, z], curve[0], 0.085, 2.5);
      for (let k = 0; k < 10; k++) {
        colliders.push(bar(curve[k], curve[k + 1], 0.04, IRON));
        const next = wind(curve[k], curve[k + 1], 0.085, 1, route.phase);
        route = Object.assign([...route, ...next.slice(1)], { phase: next.phase });
      }
      route = [...route, ...wind(curve[10], [R, 0.42, z], 0.085, 2.5, route.phase).slice(1)];
      colliders.push(
        post(-R, 0, z, 0.22, 0.34, CLAY), post(R, 0, z, 0.22, 0.34, CLAY),
        ball(-1.8, 0.35, 1.1, 0.42, LEAF), ball(1.85, 0.3, 1.2, 0.38, PINE),
      );
      const decor = [
        glowing(ball(-0.5, 0.1, 2.6, 0.05, WARM)), glowing(ball(0.5, 0.1, 2.6, 0.05, WARM)),
        post(-0.5, 0, 2.6, 0.07, 0.06, IRON), post(0.5, 0, 2.6, 0.07, 0.06, IRON),
      ];
      for (let k = 0; k < 5; k++) decor.push(post((k % 2 ? 0.18 : -0.18), 0, 0.5 + k * 0.75, 0.3, 0.012, STONE));
      return { route, colliders, decor };
    },
  },

  // ---- scenes with several separate strings ----

  stripes: {
    label: 'Striped tree (10 strings)',
    slack: 1.02,
    perMetre: 16,
    make() {
      // One string from the tip to the skirt every 36 degrees.
      const tree = { x: 0, z: 1.4, base: 0.3, r: 0.8, h: 1.9 };
      const top = tree.base + tree.h;
      const strings = [];
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + 0.3;
        const route = [];
        for (let k = 0; k <= 6; k++) {
          const y = top - 0.14 - (k / 6) * 1.68;
          const r = (tree.r * (top - y)) / tree.h + 0.03;
          route.push({ x: tree.x + r * Math.cos(a), y, z: tree.z + r * Math.sin(a), pin: k % 3 === 0 });
        }
        strings.push({ route });
      }
      return {
        strings,
        colliders: [
          ...together('tree', [
            cone(tree.x, tree.base, tree.z, tree.r, tree.h, PINE),
            post(tree.x, 0, tree.z, 0.07, tree.base, WOOD_DARK),
          ]),
          slab(-1.5, -1.1, 0, 0.3, 1.6, 2.0, WINE),
          slab(1.05, 1.5, 0, 0.35, 1.8, 2.2, TEAL),
        ],
        decor: [
          ...together('tree', [glowing(ball(tree.x, top + 0.04, tree.z, 0.07, 0xffe08a))]),
          post(0, 0, 1.4, 1.25, 0.008, 0x5a2a30),
        ],
      };
    },
  },

  layers: {
    label: 'Tree, inside and out (3 strings)',
    slack: 1.01,
    perMetre: 14,
    make() {
      // A see-through tree with lights at three depths: an outer wrap, a second wrap halfway in,
      // and a core wound up the trunk. From any side it is a small 3D cloud of lights.
      const tree = { x: 0, z: 1.5, base: 0.3, r: 0.85, h: 2.0 };
      const top = tree.base + tree.h;
      const spiral = (scale, turns, spin) => {
        const route = [];
        const steps = Math.round(turns * 16);
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          const y = top - 0.15 - t * 1.75;
          const r = ((tree.r * (top - y)) / tree.h) * scale + 0.02;
          const a = spin * t * turns * Math.PI * 2;
          route.push({ x: tree.x + r * Math.cos(a), y, z: tree.z + r * Math.sin(a), pin: k % 2 === 0 });
        }
        return route;
      };
      return {
        strings: [
          { route: spiral(1, 5, 1) },
          { route: spiral(0.55, 4, -1) },
          { route: wind([tree.x, 0.4, tree.z], [tree.x, top - 0.25, tree.z], 0.07, 7) },
        ],
        colliders: [
          post(tree.x, 0, tree.z, 0.045, top - 0.2, WOOD_DARK),
          slab(-1.6, -1.2, 0, 0.3, 1.7, 2.1, WINE),
          slab(1.2, 1.65, 0, 0.35, 1.9, 2.3, OLIVE),
        ],
        decor: [
          { ...cone(tree.x, tree.base, tree.z, tree.r, tree.h, 0x2f6a45), opacity: 0.16 },
          glowing(ball(tree.x, top + 0.02, tree.z, 0.07, 0xffe08a)),
          post(0, 0, 1.5, 1.3, 0.008, 0x5a2a30),
        ],
      };
    },
  },

  bigtree: {
    label: 'Big fir tree (4 strings)',
    slack: 1.01,
    perMetre: 16,
    env: { ...NIGHT, view: { pos: [0.4, 1.9, 7.4], target: [0, 1.5, 1.8] } },
    make() {
      // A tall fir: a tapering trunk, whorls of branches that sag at the bottom of the tree and
      // reach upwards near the top, side twigs, and needles on all of it. The lights go all
      // through: an outer wrap over the branch tips, a second wrap halfway in, one string run
      // out along some branches and back, and a core wound up the trunk. Branches and needles
      // hide lights from some sides, as a real tree does.
      const tree = { x: 0, z: 1.8, base: 0.45, r: 1.25, h: 2.7 };
      const top = tree.base + tree.h;
      let seed = 11;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
      // How far out the tree goes at height y: a cone, a little fuller in the middle.
      const reach = (y) => {
        const t = Math.max(0, (top - y) / tree.h);
        return tree.r * (t + 0.12 * Math.sin(t * Math.PI));
      };
      const spiral = (scale, turns, spin, from) => {
        const route = [];
        const steps = Math.round(turns * 16);
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          const y = top - 0.22 - t * (tree.h - 0.42);
          const r = reach(y) * scale + 0.02;
          const a = from + spin * t * turns * Math.PI * 2;
          route.push({ x: tree.x + r * Math.cos(a), y: y + 0.06, z: tree.z + r * Math.sin(a), pin: k % 2 === 0 || k === steps });
        }
        return route;
      };
      // Whorls of branches. Each branch is two straight pieces: out from the trunk, then a tip
      // that turns upwards. `rise` is the slope of the first piece: down at the bottom, up at the top.
      const whorls = 10;
      const branches = [];
      for (let w = 0; w < whorls; w++) {
        const f = w / (whorls - 1);
        const y = tree.base + 0.12 + f * (tree.h - 0.5) + (rnd() - 0.5) * 0.04;
        const n = w < 6 ? 7 : w < 8 ? 6 : 5;
        const rise = -0.22 + f * 0.75;
        const turn = rnd() * Math.PI * 2;
        for (let k = 0; k < n; k++) {
          const a = turn + ((k + (rnd() - 0.5) * 0.35) / n) * Math.PI * 2;
          const len = reach(y) * (0.84 + rnd() * 0.18);
          const dir = [Math.cos(a), Math.sin(a)];
          const point = (t) => {
            const bend = Math.min(t, 0.6);
            const lift = bend * rise + Math.max(0, t - 0.6) * (rise + 0.55);
            return [tree.x + dir[0] * len * t, y + len * lift, tree.z + dir[1] * len * t];
          };
          branches.push({ w, k, a, len, dir, point, mid: point(0.6), root: point(0), tip: point(1) });
        }
      }
      // Side twigs off each branch, to left and right, shorter towards the tip.
      const twigs = [];
      for (const b of branches) {
        twigs.push([b.point(0.12), b.mid], [b.mid, b.tip]);
        for (const t of [0.3, 0.48, 0.66, 0.84]) {
          for (const side of [-1, 1]) {
            const swing = b.a + side * (0.75 + rnd() * 0.35);
            const size = b.len * 0.34 * (1.15 - t) * (0.8 + rnd() * 0.4);
            const from = b.point(t);
            twigs.push([from, [from[0] + Math.cos(swing) * size, from[1] + size * (0.1 - rnd() * 0.25), from[2] + Math.sin(swing) * size]]);
          }
        }
      }
      // The leader at the very top, and a few short shoots round it.
      twigs.push([[tree.x, top - 0.45, tree.z], [tree.x, top, tree.z]]);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        twigs.push([[tree.x, top - 0.3, tree.z], [tree.x + Math.cos(a) * 0.14, top - 0.14, tree.z + Math.sin(a) * 0.14]]);
      }
      // The branch string: up the tree a whorl at a time, out along some of the branches and back.
      const along = [P(tree.x + 0.09, 0.55, tree.z)];
      for (const b of branches) {
        // One branch in every other whorl, a different side each time.
        if (b.w > 7 || b.w % 2 || b.k !== (b.w * 3) % 5) continue;
        const side = [-b.dir[1] * 0.035, b.dir[0] * 0.035];
        const at = (t, sign) => {
          const p = b.point(t);
          return P(p[0] + side[0] * sign, p[1] + 0.05, p[2] + side[1] * sign);
        };
        along.push(at(0.1, 1), at(0.6, 1), at(0.97, 1), at(0.97, -1), at(0.6, -1), at(0.1, -1));
      }
      // The trunk, tapering in four pieces.
      const trunk = [0, 1, 2, 3].map((k) => {
        const y0 = (k * (top - 0.3)) / 4;
        return post(tree.x, y0, tree.z, 0.075 - k * 0.014, (top - 0.3) / 4 + 0.01, 0x4a3524);
      });
      return {
        strings: [
          { route: spiral(0.97, 3.1, 1, 0) },
          { route: spiral(0.55, 3, -1, 1.3) },
          { route: along },
          { route: wind([tree.x, 0.5, tree.z], [tree.x, top - 0.45, tree.z], 0.1, 8) },
        ],
        colliders: [
          ...together('bigtree', [
            ...trunk,
            ...branches.flatMap((b) => [bar(b.root, b.mid, 0.02, 0x3d2c20), bar(b.mid, b.tip, 0.014, 0x3d2c20)]),
          ]),
          slab(-1.9, -1.4, 0, 0.32, 2.5, 3.0, WINE),
          slab(1.5, 2.0, 0, 0.4, 0.9, 1.4, OLIVE),
        ],
        decor: [
          ...together('bigtree', [
            { type: 'needles', x: 0, y: 0, z: 0, twigs, per: 420, length: 0.05, color: 0x2f7a48 },
          ]),
          glowing(ball(tree.x, top + 0.05, tree.z, 0.07, 0xffe08a)),
          post(tree.x, 0, tree.z, 1.75, 0.008, 0x3a3224),
        ],
      };
    },
  },

  curtain: {
    label: 'Light curtain (18 strings)',
    slack: 1,
    perMetre: 12,
    env: { wall: 0x262a33 },
    make() {
      // Separate strands, each clipped at the top only and left to hang.
      const strings = [];
      for (let i = 0; i < 18; i++) {
        const x = -1.7 + i * 0.2;
        strings.push({ route: [P(x, 2.42, 0.07), F(x, 0.72, 0.07)] });
      }
      return {
        strings,
        colliders: [
          bar([-1.85, 2.45, 0.05], [1.85, 2.45, 0.05], 0.02, IRON),
          slab(-0.9, 0.9, 0.3, 0.38, 0.5, 0.95, WOOD_PALE),
          slab(-0.85, -0.78, 0, 0.3, 0.55, 0.9, WOOD_DARK),
          slab(0.78, 0.85, 0, 0.3, 0.55, 0.9, WOOD_DARK),
          ball(1.8, 0.2, 1.2, 0.2, PLUM),
        ],
        decor: [slab(-1.7, 1.7, 0, 0.006, 0.4, 2.4, 0x2f3d4a)],
      };
    },
  },

  swirl: {
    label: 'Big swirl (3 strings)',
    slack: 1.01,
    perMetre: 14,
    env: { wall: 0x2a2630 },
    make() {
      const strings = [];
      for (let arm = 0; arm < 3; arm++) {
        const route = [];
        for (let k = 0; k <= 60; k++) {
          const t = k / 60;
          const r = 0.1 + t * 1.05;
          const a = (arm / 3) * Math.PI * 2 + t * 2.2 * Math.PI * 2;
          route.push({ x: r * Math.cos(a), y: 1.5 + r * Math.sin(a), z: 0.04, pin: k % 2 === 0 });
        }
        strings.push({ route });
      }
      return {
        strings,
        colliders: [
          ball(-1.8, 0.2, 1.0, 0.2, TEAL),
          slab(1.5, 2.0, 0, 0.4, 0.5, 1.0, WOOD_DARK),
        ],
        decor: [],
      };
    },
  },

  rooftop: {
    label: 'Rooftop (11 strings)',
    slack: 1,
    perMetre: 14,
    env: { ...NIGHT, view: { pos: [1.4, 2.0, 6.8], target: [0, 1.3, 1.4] } },
    make() {
      const front = 2.15; // z of the front eave
      const ridge = 1.2;
      const eave = 1.5; // height of the eaves
      const peak = 2.4;
      const side = 1.85;
      // A straight run clipped every so often.
      const run = (a, b, clips) => {
        const route = [];
        for (let k = 0; k <= clips; k++) {
          const t = k / clips;
          route.push(P(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t));
        }
        return { route };
      };
      // A closed outline around a rectangle on the front wall.
      const outline = (x0, x1, y0, y1) => ({
        route: [P(x0, y0, 2.03), P(x0, y1, 2.03), P(x1, y1, 2.03), P(x1, y0, 2.03), P(x0, y0, 2.03)],
      });
      const onSlope = (f) => [eave + (peak - eave) * f + 0.025, front + (ridge - front) * f + 0.025];
      const strings = [
        run([-side, eave + 0.02, front + 0.02], [side, eave + 0.02, front + 0.02], 10),
        run([-side, peak + 0.03, ridge], [side, peak + 0.03, ridge], 10),
        run([-side - 0.02, eave, front], [-side - 0.02, peak, ridge], 4),
        run([side + 0.02, eave, front], [side + 0.02, peak, ridge], 4),
      ];
      for (const f of [0.25, 0.5, 0.75]) {
        const [y, z] = onSlope(f);
        strings.push(run([-side + 0.1, y, z], [side - 0.1, y, z], 10));
      }
      strings.push(
        { route: [P(-0.36, 0.03, 2.03), P(-0.36, 1.12, 2.03), P(0.36, 1.12, 2.03), P(0.36, 0.03, 2.03)] },
        outline(-1.4, -0.75, 0.55, 1.2),
        outline(0.75, 1.4, 0.55, 1.2),
        { route: [P(-1.72, 0.05, 2.03), P(-1.72, 1.45, 2.03)] },
      );
      return {
        strings,
        colliders: [
          slab(-1.7, 1.7, 0, eave, 0.4, 2.0, 0x4d4640),
          ball(-2.0, 0.3, 2.6, 0.32, LEAF),
          ball(1.95, 0.35, 2.7, 0.36, PINE),
        ],
        decor: [
          roof(-side, side, eave, peak - eave, 0.25, front, 0x3a2f33),
          slab(0.85, 1.2, 1.7, 2.75, 0.75, 1.05, BRICK),
          slab(-0.3, 0.3, 0, 1.05, 2.0, 2.015, WOOD_DARK),
          glowing(slab(-1.33, -0.82, 0.62, 1.13, 2.0, 2.012, 0xd9a860)),
          glowing(slab(0.82, 1.33, 0.62, 1.13, 2.0, 2.012, 0xd9a860)),
          slab(-0.5, 0.5, 0, 0.012, 2.0, 4.0, STONE),
          post(-1.9, 0, 0.3, 0.1, 1.0, WOOD_DARK),
          cone(-1.9, 0.6, 0.3, 0.65, 2.2, 0x1a3324),
        ],
      };
    },
  },

  bowl: {
    label: 'Pile in a bowl (2 strings, close up)',
    slack: 1.15,
    perMetre: 10,
    env: { wall: 0x1b1a20, floor: 0x1d1a22, spill: 0.3, view: { pos: [0.45, 1.25, 2.75], target: [0, 0.5, 1.75] } },
    make() {
      // Two strings dropped in loose loops onto a round cushion with a raised rim: a tangle of
      // bulbs lying over and under each other, looked at from close by.
      const strings = [];
      let seed = 11;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
      for (let n = 0; n < 2; n++) {
        const route = [];
        for (let k = 0; k <= 44; k++) {
          const t = k / 44;
          const a = n * 2.1 + t * 4.2 * Math.PI * 2;
          const r = 0.05 + 0.24 * Math.abs(Math.sin(t * 5.3 + n)) + (rnd() - 0.5) * 0.06;
          route.push(F(r * Math.cos(a), 0.72 + n * 0.12 + rnd() * 0.1, 1.75 + r * Math.sin(a)));
        }
        strings.push({ route });
      }
      const colliders = [
        post(0, 0, 1.75, 0.44, 0.4, 0x8d8798),
        ball(0.05, 0.36, 1.7, 0.13, 0x8d8798), // a bump in the middle for the pile to lie over
      ];
      for (let k = 0; k < 18; k++) {
        const a = (k / 18) * Math.PI * 2;
        colliders.push(ball(0.41 * Math.cos(a), 0.42, 1.75 + 0.41 * Math.sin(a), 0.07, 0x7b7488));
      }
      return { strings, colliders, decor: [slab(-1.4, 1.4, 0, 0.006, 0.6, 2.9, 0x2e2a3c)] };
    },
  },

  cube: {
    label: 'Hanging cube (36 strings)',
    slack: 1,
    perMetre: 5,
    env: { wall: 0x23252c, floor: 0x24211f, view: { pos: [2.9, 2.2, 6.0], target: [0, 1.65, 1.75] } },
    make() {
      // Six rows of six strands hanging from a frame: a block of lights you can see into.
      const strings = [];
      const colliders = [];
      const top = 2.55;
      const at = (k) => -0.75 + k * 0.3;
      for (let i = 0; i < 6; i++) {
        colliders.push(bar([at(0), top, 1.75 + at(i)], [at(5), top, 1.75 + at(i)], 0.012, IRON));
        for (let j = 0; j < 6; j++) strings.push({ route: [P(at(i), top - 0.03, 1.75 + at(j)), F(at(i), top - 1.53, 1.75 + at(j))] });
      }
      const decor = [
        bar([at(0), top, 1.75 + at(0)], [at(0), top, 1.75 + at(5)], 0.012, IRON),
        bar([at(5), top, 1.75 + at(0)], [at(5), top, 1.75 + at(5)], 0.012, IRON),
      ];
      for (const [x, z] of [[at(0), at(0)], [at(5), at(0)], [at(0), at(5)], [at(5), at(5)]]) {
        decor.push(bar([x, top, 1.75 + z], [x, 3.6, 1.75 + z], 0.006, IRON));
      }
      colliders.push(
        post(0, 0, 1.75, 0.45, 0.4, 0x3a3540),
        ball(-1.7, 0.2, 2.6, 0.2, TEAL),
      );
      return { strings, colliders, decor };
    },
  },
};
