// 3D light-string simulator: a rope with gravity, collisions and friction, drawn with three.js.
// LED colours come from the server, exactly as a real controller would receive them.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PHOTO_WIDE, SCENES, ROOM } from './scenes.js';
import { createCamera } from './sim-camera.js';

const SUB = 2; // rope nodes per LED (one LED, then SUB-1 bare wire nodes)
const MARGIN = 0.012; // how far the wire sits off a surface, metres
const SUBSTEPS = 4; // physics steps per 1/60 s
const ITERATIONS = 8; // passes over the rope's length constraints per step
const FALL = 9.8 / (60 * SUBSTEPS) ** 2; // gravity, metres per step^2
const DRAG = 0.998; // share of speed kept each step
const GRIP = 0.6; // share of sliding speed kept each step while touching something
const MAX_MOVE = 0.03; // metres per step
const STEP_MS = 1000 / 60;
const OFF_COLOR = new THREE.Color(0x2b3036);
const OFF_SCENE = new THREE.Color();
// How a lit bulb looks to the camera, set from measurements of real bulbs in the phone's scan
// films (12 mm bulbs about a metre away: the glow falls to half within 5 mm of the middle, keeps
// its colour, and only the very middle washes out).
// size: the bulb's radius, metres. core: how many times brighter than white paper it is.
// halo and glow: how bright and how wide (metres) the soft glow around it is.
// glare and glarePx: the bulb as a point of light through the lens, which is all that is seen of
// it from far off: a sharp spot the same size in the picture at any distance, its brightness
// falling with the square of the distance (so a bulb across a garden still shows, as a real one
// does). Close up it hides inside the washed-out middle. shine: the same for its reflection in the floor.
const LOOK = { size: 0.0025, core: 10, halo: 3.5, glow: 0.11, glare: 2.8, glarePx: 0.03, shine: 0.05 };
window.simLook = LOOK; // for tuning from the console
const WHITE = new THREE.Color(0xffffff);

// On its own (the page says data-solo), with no server and no phone app beside it: the effects
// are played here instead (sim-play.js), on the lights where they really are.
const SOLO = 'solo' in document.documentElement.dataset;
let player = null; // what plays the effects then
// What is remembered between visits, where the browser allows it.
const store = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch { /* not kept, then */ }
  },
};

const canvas = document.getElementById('scene');
const wrap = document.getElementById('wrap');
const sceneSelect = document.getElementById('scene-select');
const densitySelect = document.getElementById('density-select');
const summary = document.getElementById('summary');

let count = 0;
let frame = new Uint8Array(0);
let sceneKey = store.get('sim-scene') || (SOLO ? 'parliament' : 'hooks');
if (!SCENES[sceneKey]) sceneKey = 'hooks';
let density = Number(store.get('sim-density')) || 1;
let nodes = []; // { p, q (position one step ago), pinned, led, rest (length to the next node), last }
let sizes = []; // lights on each string
let colliders = [];
let hasWall = true;
let view = null; // where this scene's camera starts
let sceneLook = null; // how this scene's bulbs are drawn, where that differs (env.look)
let darkSince = null; // when the lights last went fully off
let idle = null; // the frame showing when a photo scene was entered
let shot = null; // for a scene made from a photo: { width, height, strings, lights, texture }

// ---- three.js scene ----

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
// What turns the scene into a phone's picture of it (sim-camera.js). Null on a graphics card that
// cannot, and the scene is then drawn plainly.
const eye = createCamera(renderer);
window.simEye = eye; // for tuning from the console
let picture = eye ? store.get('sim-camera') || 'phone' : 'plain'; // phone, clean, or plain (drawn as it was before the camera)
if (eye) eye.settings.phone = picture !== 'clean';
// (A scene made from a photo has been through a camera already, so it is always drawn plainly.)
const real = () => !!eye && picture !== 'plain' && !SCENES[sceneKey].photo;
let roomLight = Number(store.get('sim-room')) || 1; // how lit the room is: 1 is dim
const world = new THREE.Scene();
world.background = new THREE.Color(0x07090c);
world.fog = new THREE.Fog(0x07090c, 7, 28);
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 50);
const controls = new OrbitControls(camera, canvas);
controls.maxPolarAngle = Math.PI / 2 - 0.02;
controls.minDistance = 1.2;
controls.maxDistance = 12;

function resetView() {
  // A scene may ask for the camera to stand back just far enough to see a width and height.
  if (view?.fit) {
    const [w, h] = view.fit;
    const back = (Math.max(h, w / (wrap.clientWidth / wrap.clientHeight || camera.aspect)) / 2 / Math.tan((camera.fov * Math.PI) / 360)) * 1.02;
    view = { pos: [0, h / 2, back], target: [0, h / 2, 0], fit: view.fit };
  }
  camera.position.set(...(view?.pos || [0, 1.5, 5.4]));
  controls.target.set(...(view?.target || [0, 1.1, 0.6]));
  controls.update();
}
resetView();

// Moving the camera: drag turns it about the scene, right-drag (or Shift-drag) slides it, the
// wheel moves it in and out. "Move camera only" stops drags from picking things up, and "Walk
// around" carries the camera slowly round, both for scanning.
let cameraOnly = false;
const press = (button, on) => {
  button.setAttribute('aria-pressed', String(on));
  button.classList.toggle('primary', on);
};
const cameraOnlyButton = document.querySelector('#camera-only');
const walkButton = document.querySelector('#walk');
function setCameraOnly(on) {
  cameraOnly = on;
  press(cameraOnlyButton, on);
}
function setWalking(on) {
  controls.autoRotate = on;
  press(walkButton, on);
}
controls.autoRotateSpeed = 0.9; // a full turn in about a minute
controls.screenSpacePanning = true;
cameraOnlyButton.onclick = () => setCameraOnly(!cameraOnly);
walkButton.onclick = () => setWalking(!controls.autoRotate);

// For checking the 3D map against the truth: where every light really is.
window.simLights = () => nodes.filter((node) => node.led >= 0).sort((a, b) => a.led - b.led).map((node) => node.p.toArray());

// Lets the lab page read and restore where the camera is, so a saved viewpoint can be revisited.
window.simCamera = {
  // The lab page turns this on for the length of a scan.
  only: setCameraOnly,
  walk: setWalking,
  get: () => ({ pos: camera.position.toArray(), target: controls.target.toArray() }),
  // What a phone's motion readings would say of this camera, for the new scan: the nine numbers
  // (row by row) that take the camera's own frame (x right, y down, z forward) to the room's,
  // with z up. And its focal length, as a share of the picture's height.
  turning() {
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements; // its columns are the camera's right, up and backward in the room (y up)
    const axis = (c, sign) => [sign * e[4 * c], -sign * e[4 * c + 2], sign * e[4 * c + 1]];
    const [X, Y, Z] = [axis(0, 1), axis(1, -1), axis(2, -1)];
    return [X[0], Y[0], Z[0], X[1], Y[1], Z[1], X[2], Y[2], Z[2]];
  },
  focal: () => 0.5 / Math.tan((camera.fov * Math.PI) / 360),
  set(pose) {
    camera.position.fromArray(pose.pos);
    controls.target.fromArray(pose.target);
    controls.update();
  },
};

const ambient = new THREE.AmbientLight(0xffffff, 0.35);
const lamp = new THREE.DirectionalLight(0xffffff, 0.6);
lamp.position.set(2, 4, 5);
world.add(ambient, lamp);

// Surfaces with something on them. A real room's are never plain, and the lights pick the
// pattern out in their own colours, which a scan has to tell apart from the lights themselves.
function drawn(w, h, paint, repeat) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  let seed = 4321;
  paint(c.getContext('2d'), () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32));
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  if (repeat) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(...repeat);
  }
  return texture;
}
// Floorboards: pale to mid grey, so the scene's own floor colour tints them.
const boards = drawn(512, 512, (g, rnd) => {
  for (let row = 0; row < 8; row++) {
    let x = -rnd() * 300;
    while (x < 512) {
      const len = 180 + rnd() * 260;
      const v = 170 + rnd() * 80;
      g.fillStyle = `rgb(${v},${v * 0.97},${v * 0.93})`;
      g.fillRect(x, row * 64, len - 2, 62);
      for (let k = 0; k < 14; k++) {
        g.fillStyle = `rgba(0,0,0,${0.02 + rnd() * 0.05})`;
        g.fillRect(x, row * 64 + rnd() * 62, len - 2, 1 + rnd() * 2);
      }
      x += len;
    }
  }
}, [26, 26]);
const plaster = drawn(256, 256, (g, rnd) => {
  g.fillStyle = '#e9e9e9';
  g.fillRect(0, 0, 256, 256);
  for (let k = 0; k < 2600; k++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},${rnd() * 0.07})`;
    g.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 10, 2 + rnd() * 10);
  }
}, [20, 2]);
// A patterned rug, in the reds, oranges and blues that light strings are scanned in.
const weave = drawn(768, 512, (g, rnd) => {
  g.fillStyle = '#1d3a3c';
  g.fillRect(0, 0, 768, 512);
  const inks = ['#c9682c', '#e8d9b0', '#a8322a', '#2c4f8a', '#d9a441', '#7fa39a'];
  g.lineWidth = 10;
  g.strokeStyle = '#e8d9b0';
  g.strokeRect(22, 22, 724, 468);
  for (let x = 44; x < 730; x += 26) {
    for (const y of [40, 472]) {
      g.fillStyle = inks[(x / 26) % 2 | 0 ? 0 : 3];
      g.beginPath();
      g.moveTo(x, y - 9), g.lineTo(x + 11, y), g.lineTo(x, y + 9), g.lineTo(x - 11, y);
      g.fill();
    }
  }
  for (let k = 0; k < 46; k++) {
    const x = 80 + rnd() * 608;
    const y = 80 + rnd() * 352;
    const size = 14 + rnd() * 26;
    g.save();
    g.translate(x, y);
    g.rotate(rnd() * Math.PI);
    g.fillStyle = inks[Math.floor(rnd() * inks.length)];
    g.beginPath();
    g.ellipse(-size * 0.5, 0, size * 0.55, size * 0.3, 0.5, 0, Math.PI * 2);
    g.ellipse(size * 0.5, 0, size * 0.55, size * 0.3, -0.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = inks[Math.floor(rnd() * inks.length)];
    g.fillRect(-2, -size * 0.4, 4, size * 0.8);
    g.restore();
  }
});

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(80, 80),
  new THREE.MeshStandardMaterial({ color: 0x2a2520, roughness: 1, map: boards }),
);
floor.rotation.x = -Math.PI / 2;
floor.renderOrder = -1; // after the lights' reflections, which show faintly through it
const rug = new THREE.Mesh(
  new THREE.PlaneGeometry(3.0, 2.0),
  new THREE.MeshStandardMaterial({ roughness: 1, map: weave, color: 0x8a8a8a }),
);
rug.rotation.x = -Math.PI / 2;
rug.rotation.z = 0.12;
rug.position.set(0.2, 0.004, 2.1);
const wall = new THREE.Mesh(
  new THREE.PlaneGeometry(80, 8),
  new THREE.MeshStandardMaterial({ color: 0x2c313b, roughness: 1, map: plaster }),
);
wall.position.y = 4;
const skirting = new THREE.Mesh(
  new THREE.BoxGeometry(80, 0.09, 0.02),
  new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 1 }),
);
skirting.position.set(0, 0.045, 0.01);
world.add(floor, rug, wall, skirting);

// Night sky for the outdoor scenes.
const sky = new THREE.Group();
{
  const spots = [];
  for (let i = 0; i < 700; i++) {
    const a = Math.random() * Math.PI * 2;
    const up = Math.random() * 0.95 + 0.03;
    const flat = Math.sqrt(1 - up * up);
    spots.push(40 * flat * Math.cos(a), 40 * up, 40 * flat * Math.sin(a));
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  const stars = new THREE.Points(
    geom,
    new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, color: 0xaab4d0, fog: false }),
  );
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(1.3, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xcfd6e6, fog: false }),
  );
  moon.position.set(-11, 13, -30);
  sky.add(stars, moon);
}
world.add(sky);

// The room or garden the scene sits in.
function setEnv(env = {}) {
  const outdoor = !!env.outdoor;
  hasWall = !outdoor;
  view = env.view || null;
  spillPower = SPILL_POWER * (env.spill ?? 1);
  wall.visible = skirting.visible = hasWall;
  rug.visible = !outdoor && env.rug !== false;
  // A boarded floor shines a little: the lights show in it, faintly (see the mirrored glare).
  floor.material.transparent = !outdoor && real();
  floor.material.opacity = floor.material.transparent ? 0.9 : 1;
  floor.material.needsUpdate = true;
  sky.visible = outdoor && !env.bare;
  floor.visible = !env.bare;
  sceneLook = env.look || null;
  wall.material.color.set(env.wall ?? 0x2c313b);
  floor.material.color.set(env.floor ?? 0x2a2520);
  const back = outdoor ? 0x060a16 : 0x07090c;
  world.background.set(back);
  world.fog.color.set(back);
  ambient.color.set(outdoor ? 0x8fa4d8 : 0xffffff);
  ambient.intensity = (outdoor ? 0.3 : 0.35) * roomLight;
  lamp.color.set(outdoor ? 0x9db0e0 : 0xffffff);
  lamp.intensity = (outdoor ? 0.45 : 0.6) * roomLight;
  lamp.position.set(...(outdoor ? [-4, 6, -3] : [2, 4, 5]));
}

// The string really lights its surroundings: a few lamps ride along it, each taking the average
// colour of its stretch of lights. (One real lamp per light would be far too slow.)
const SPILL = 12;
const SPILL_POWER = 0.55;
let spillPower = SPILL_POWER; // a scene seen from close by turns it down (env.spill)
const spill = Array.from({ length: SPILL }, () => {
  const light = new THREE.PointLight(0xffffff, 0, 3.5, 2);
  world.add(light);
  return light;
});

const props = new THREE.Group(); // meshes for the scene's solid objects
const string = new THREE.Group(); // wire, bulbs, glow, pins
world.add(props, string);
let wireGeom, bulbs, glowGeom, pinGeom;
let mirror = null; // the lights' reflections in the floor
// What a lens makes of a point of light: a sharp middle and a long faint skirt, the same size in
// the picture however far away the light is, and fainter the further away.
const glareMaterial = new THREE.ShaderMaterial({
  uniforms: { px: { value: 100 }, gain: { value: 0.4 } },
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  vertexShader: /* glsl */ `
    attribute vec3 color;
    uniform float px;
    uniform float gain;
    varying vec3 vColor;
    void main() {
      vec4 seen = modelViewMatrix * vec4(position, 1.0);
      vColor = color * gain * min(3.0, 9.0 / (seen.z * seen.z));
      gl_PointSize = px;
      gl_Position = projectionMatrix * seen;
    }`,
  fragmentShader: /* glsl */ `
    varying vec3 vColor;
    void main() {
      vec2 q = gl_PointCoord * 2.0 - 1.0;
      float r2 = dot(q, q);
      if (r2 > 1.0) discard;
      gl_FragColor = vec4(vColor * (1.0 - r2) / pow(1.0 + r2 * 260.0, 1.35), 1.0);
    }`,
});
const shineMaterial = glareMaterial.clone(); // the reflections in the floor: far fainter
const lights = { n: 0, at: new Float32Array(0), tint: new Float32Array(0) }; // the lit ones, for the camera

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const GLOW = glowTexture();
// The glow of a real bulb, as measured: strongest at the middle and fading evenly, halving about
// every sixth of the way out.
function bodyTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  const edge = Math.exp(-1 / 0.26);
  for (let k = 0; k <= 16; k++) {
    const v = (Math.exp(-k / 16 / 0.26) - edge) / (1 - edge);
    grad.addColorStop(k / 16, `rgba(255,255,255,${v.toFixed(4)})`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const BODY = bodyTexture();

function emptyGroup(group) {
  for (const child of [...group.children]) {
    group.remove(child);
    child.geometry.dispose();
    child.material.dispose();
  }
}

const UP = new THREE.Vector3(0, 1, 0);

// A pitched roof: two slopes meeting at a ridge that runs along x, closed at both ends.
function roofGeometry(c) {
  const zm = (c.z0 + c.z1) / 2;
  const top = c.y + c.h;
  const A = [c.x0, c.y, c.z0], B = [c.x0, c.y, c.z1], C = [c.x0, top, zm];
  const D = [c.x1, c.y, c.z0], E = [c.x1, c.y, c.z1], F = [c.x1, top, zm];
  const corners = [B, E, F, B, F, C, D, A, C, D, C, F, A, B, C, E, D, F];
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(corners.flat(), 3));
  geom.computeVertexNormals();
  return geom;
}

// Needles: thousands of short lines bristling from the twigs they are given, drawn in one go.
// c.twigs is a list of [from, to] points; c.per is needles per metre of twig.
function needlesFor(c) {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const base = new THREE.Color(c.color);
  const at = [];
  const tint = [];
  for (const [a, b] of c.twigs) {
    const along = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = along.length();
    along.normalize();
    // Two directions at right angles to the twig.
    const u = new THREE.Vector3().crossVectors(along, Math.abs(along.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP).normalize();
    const v = new THREE.Vector3().crossVectors(along, u);
    const n = Math.ceil(len * c.per);
    for (let k = 0; k < n; k++) {
      const t = rnd();
      const angle = rnd() * Math.PI * 2;
      const size = c.length * (0.6 + rnd() * 0.7);
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t;
      const z = a[2] + (b[2] - a[2]) * t;
      // Needles lean towards the twig's tip, and hang a little.
      const dx = (along.x * 0.55 + (u.x * Math.cos(angle) + v.x * Math.sin(angle)) * 0.85) * size;
      const dy = (along.y * 0.55 + (u.y * Math.cos(angle) + v.y * Math.sin(angle)) * 0.85) * size - size * 0.15;
      const dz = (along.z * 0.55 + (u.z * Math.cos(angle) + v.z * Math.sin(angle)) * 0.85) * size;
      at.push(x, y, z, x + dx, y + dy, z + dz);
      const shade = 0.55 + rnd() * 0.75;
      tint.push(base.r * shade * 0.7, base.g * shade * 0.7, base.b * shade * 0.7, base.r * shade, base.g * shade, base.b * shade);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  const lines = new THREE.LineSegments(geom, new THREE.LineBasicMaterial({ vertexColors: true }));
  lines.userData.shape = c;
  return lines;
}

function meshFor(c) {
  if (c.type === 'needles') return needlesFor(c);
  let geom;
  if (c.type === 'box') geom = new THREE.BoxGeometry(c.w, c.h, c.d);
  else if (c.type === 'ball') geom = new THREE.SphereGeometry(c.r, 32, 16);
  else if (c.type === 'post') geom = new THREE.CylinderGeometry(c.r, c.r, c.h, 32);
  else if (c.type === 'cone') geom = new THREE.ConeGeometry(c.r, c.h, 48);
  else if (c.type === 'roof') geom = roofGeometry(c);
  else geom = new THREE.CapsuleGeometry(c.r, Math.hypot(c.x1 - c.x0, c.y1 - c.y0, c.z1 - c.z0), 6, 16);
  const material = c.glow
    ? new THREE.MeshBasicMaterial({ color: c.color })
    : new THREE.MeshStandardMaterial({ color: c.color, roughness: 0.9 });
  if (c.opacity) Object.assign(material, { transparent: true, opacity: c.opacity, depthWrite: false });
  const mesh = new THREE.Mesh(geom, material);
  if (c.type === 'roof') {
    material.side = THREE.DoubleSide;
  } else if (c.type === 'bar') {
    mesh.position.set((c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2, (c.z0 + c.z1) / 2);
    mesh.quaternion.setFromUnitVectors(UP, new THREE.Vector3(c.x1 - c.x0, c.y1 - c.y0, c.z1 - c.z0).normalize());
  } else {
    const upright = c.type === 'post' || c.type === 'cone';
    mesh.position.set(c.x, c.y + (upright ? c.h / 2 : 0), c.z);
  }
  mesh.userData.shape = c;
  return mesh;
}

// Slide a shape (and its mesh) across the floor.
function shift(mesh, dx, dz) {
  const c = mesh.userData.shape;
  if ('x0' in c) {
    c.x0 += dx;
    c.x1 += dx;
    c.z0 += dz;
    c.z1 += dz;
  } else {
    c.x += dx;
    c.z += dz;
  }
  mesh.position.x += dx;
  mesh.position.z += dz;
}

// Lay every string along its route, pinned at the route's nails, and build the meshes.
// Each string gets as many lights as its length and spacing call for; together they are numbered
// in one long run, which is how the controller sees them.
function build() {
  wake();
  const def = SCENES[sceneKey];
  const scene = def.make();
  colliders = scene.colliders;
  setEnv(def.env);
  emptyGroup(props);
  for (const c of colliders) props.add(meshFor(c));
  for (const c of scene.decor || []) props.add(meshFor({ ...c, decor: true }));

  nodes = [];
  sizes = [];
  let led = 0;
  shot = def.photo ? photos.get(def.photo) || null : null;
  idle = null;
  if (shot) {
    // The photo stands where the back wall would, and a light hangs just in front of it wherever
    // it showed a bulb.
    const high = (PHOTO_WIDE * shot.height) / shot.width;
    const backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(PHOTO_WIDE, high),
      new THREE.MeshBasicMaterial({ map: shot.texture, fog: false }),
    );
    backdrop.position.set(0, high / 2, 0);
    backdrop.userData.shape = { decor: true };
    props.add(backdrop);
    for (const [x, y] of shot.lights) {
      const p = new THREE.Vector3((x / shot.width - 0.5) * PHOTO_WIDE, (1 - y / shot.height) * high, 0.004);
      nodes.push({ p, q: p.clone(), pinned: true, fixed: true, rest: 0, last: true, led: led++ });
    }
    sizes.push(...shot.strings);
  }
  for (const str of shot ? [] : scene.strings || [{ route: scene.route }]) {
    const route = str.route.map((r) => ({ ...r, v: new THREE.Vector3(r.x, r.y, r.z) }));
    const cum = [0];
    for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + route[i].v.distanceTo(route[i - 1].v));
    const total = cum[cum.length - 1];
    const length = total * (str.slack ?? def.slack ?? 1.05);
    const lights = Math.max(2, Math.round(length * (str.perMetre ?? def.perMetre ?? 12) * density));
    const n = (lights - 1) * SUB + 1;
    const start = nodes.length;
    for (let i = 0, k = 1; i < n; i++) {
      const dist = (i / (n - 1)) * total;
      while (k < route.length - 1 && cum[k] < dist) k++;
      const t = (dist - cum[k - 1]) / (cum[k] - cum[k - 1] || 1);
      const p = route[k - 1].v.clone().lerp(route[k].v, t);
      nodes.push({
        p, q: p.clone(), pinned: false, rest: length / (n - 1), last: i === n - 1,
        led: i % SUB === 0 ? led + i / SUB : -1,
      });
    }
    route.forEach((r, k) => {
      if (!r.pin) return;
      const node = nodes[start + Math.round((cum[k] / total) * (n - 1))];
      node.p.copy(r.v);
      node.q.copy(r.v);
      node.pinned = true;
    });
    led += lights;
    sizes.push(lights);
  }
  count = led;
  const n = nodes.length;
  summary.textContent = `${count} lights on ${sizes.length} ${sizes.length === 1 ? 'string' : 'strings'}`;

  emptyGroup(string);
  wireGeom = new THREE.BufferGeometry();
  wireGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const links = [];
  nodes.forEach((node, i) => {
    if (!node.last) links.push(i, i + 1);
  });
  wireGeom.setIndex(links);
  const wire = new THREE.LineSegments(wireGeom, new THREE.LineBasicMaterial({ color: 0x2c5a3c }));

  bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.018, 12, 8), new THREE.MeshBasicMaterial({ toneMapped: false }), count);
  lights.at = new Float32Array(count * 3);
  lights.tint = new Float32Array(count * 3);

  glowGeom = new THREE.BufferGeometry();
  glowGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  glowGeom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const glow = new THREE.Points(
    glowGeom,
    new THREE.PointsMaterial({
      size: 0.32, map: GLOW, vertexColors: true, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  const glare = new THREE.Points(glowGeom, glareMaterial);
  mirror = new THREE.Points(glowGeom, shineMaterial);
  mirror.scale.y = -1;
  mirror.renderOrder = -2;
  mirror.visible = hasWall;

  pinGeom = new THREE.BufferGeometry();
  pinGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const pins = new THREE.Points(pinGeom, new THREE.PointsMaterial({ size: 0.035, color: 0xb9a47c }));

  for (const part of eye ? [wire, bulbs, glow, pins, glare, mirror] : [wire, bulbs, glow, pins]) {
    part.frustumCulled = false;
    string.add(part);
  }
}

// ---- physics ----

// Put a node at a surface point and slow its slide along the surface (n is the surface normal),
// so the string grips what it lies on instead of slipping off.
function land(node, x, y, z, nx, ny, nz) {
  const q = node.q;
  const dx = x - q.x;
  const dy = y - q.y;
  const dz = z - q.z;
  const along = dx * nx + dy * ny + dz * nz;
  node.p.set(
    q.x + along * nx + (dx - along * nx) * GRIP,
    q.y + along * ny + (dy - along * ny) * GRIP,
    q.z + along * nz + (dz - along * nz) * GRIP,
  );
}

function collide(node) {
  const p = node.p;
  for (const c of colliders) {
    if (c.type === 'bar') {
      // Nearest point on the bar's centre line, then treat it like a ball there.
      const ax = c.x1 - c.x0;
      const ay = c.y1 - c.y0;
      const az = c.z1 - c.z0;
      const t = Math.min(1, Math.max(0,
        ((p.x - c.x0) * ax + (p.y - c.y0) * ay + (p.z - c.z0) * az) / (ax * ax + ay * ay + az * az)));
      const cx = c.x0 + ax * t;
      const cy = c.y0 + ay * t;
      const cz = c.z0 + az * t;
      const reach = c.r + MARGIN;
      const dist = Math.hypot(p.x - cx, p.y - cy, p.z - cz);
      if (dist < reach && dist > 0) {
        const nx = (p.x - cx) / dist;
        const ny = (p.y - cy) / dist;
        const nz = (p.z - cz) / dist;
        land(node, cx + nx * reach, cy + ny * reach, cz + nz * reach, nx, ny, nz);
      }
      continue;
    }
    const dx = p.x - c.x;
    const dz = p.z - c.z;
    if (c.type === 'ball') {
      const dy = p.y - c.y;
      const reach = c.r + MARGIN;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < reach && dist > 0) {
        const k = reach / dist;
        land(node, c.x + dx * k, c.y + dy * k, c.z + dz * k, dx / dist, dy / dist, dz / dist);
      }
    } else if (c.type === 'box') {
      const dy = p.y - c.y;
      const ox = c.w / 2 + MARGIN - Math.abs(dx);
      const oy = c.h / 2 + MARGIN - Math.abs(dy);
      const oz = c.d / 2 + MARGIN - Math.abs(dz);
      if (ox > 0 && oy > 0 && oz > 0) {
        if (oy <= ox && oy <= oz) land(node, p.x, p.y + oy * Math.sign(dy), p.z, 0, Math.sign(dy), 0);
        else if (ox <= oz) land(node, p.x + ox * Math.sign(dx), p.y, p.z, Math.sign(dx), 0, 0);
        else land(node, p.x, p.y, p.z + oz * Math.sign(dz), 0, 0, Math.sign(dz));
      }
    } else {
      // Upright cylinder or cone. A cone's radius shrinks to nothing at the top.
      const up = p.y - c.y;
      if (up < -MARGIN || up > c.h + MARGIN) continue;
      const taper = c.type === 'cone' ? Math.min(1, Math.max(0, 1 - up / c.h)) : 1;
      const reach = c.r * taper + MARGIN;
      const dist = Math.hypot(dx, dz);
      if (dist >= reach || dist === 0) continue;
      const side = reach - dist;
      const top = c.type === 'cone' ? Infinity : c.h + MARGIN - up;
      const bottom = up + MARGIN;
      if (side <= top && side <= bottom) {
        const ux = dx / dist;
        const uz = dz / dist;
        const lean = c.type === 'cone' ? c.r / c.h : 0;
        const len = Math.hypot(1, lean);
        land(node, c.x + ux * reach, p.y, c.z + uz * reach, ux / len, lean / len, uz / len);
      } else if (top <= bottom) land(node, p.x, c.y + c.h + MARGIN, p.z, 0, 1, 0);
      else land(node, p.x, c.y - MARGIN, p.z, 0, -1, 0);
    }
  }
  if (p.y < MARGIN) land(node, p.x, MARGIN, p.z, 0, 1, 0);
  if (hasWall && p.z < MARGIN) land(node, p.x, p.y, MARGIN, 0, 0, 1);
  p.x = Math.max(-ROOM.w / 2, Math.min(ROOM.w / 2, p.x));
  p.z = Math.max(-1, Math.min(ROOM.d, p.z));
}

const move = new THREE.Vector3();
function step() {
  for (const node of nodes) {
    if (node.pinned) continue;
    move.subVectors(node.p, node.q).multiplyScalar(DRAG);
    move.y -= FALL;
    if (move.length() > MAX_MOVE) move.setLength(MAX_MOVE);
    node.q.copy(node.p);
    node.p.add(move);
  }
  for (let it = 0; it < ITERATIONS; it++) {
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i];
      if (a.last) continue; // the end of one string is not tied to the start of the next
      const b = nodes[i + 1];
      if (a.pinned && b.pinned) continue;
      move.subVectors(b.p, a.p);
      const len = move.length() || 1e-6;
      const share = a.pinned || b.pinned ? 1 : 0.5;
      move.multiplyScalar(((len - a.rest) / len) * share);
      if (!a.pinned) a.p.add(move);
      if (!b.pinned) b.p.sub(move);
    }
  }
  for (const node of nodes) if (!node.pinned) collide(node);
}

// ---- drawing ----

const matrix = new THREE.Matrix4();
const toEye = new THREE.Vector3();
const color = new THREE.Color();
function draw() {
  if (!wireGeom) return;
  const wire = wireGeom.attributes.position;
  const pin = pinGeom.attributes.position;
  const glowAt = glowGeom.attributes.position;
  const glowColor = glowGeom.attributes.color;
  let pinned = 0;
  lights.n = 0;
  const look = sceneLook || benchLook ? { ...LOOK, ...sceneLook, ...benchLook } : LOOK;
  const halo = real() ? look.halo : 1;
  const girth = real() || sceneLook ? look.size / 0.018 : 1;
  const off = sceneLook?.off === undefined ? OFF_COLOR : OFF_SCENE.set(sceneLook.off);
  glareMaterial.uniforms.px.value = shineMaterial.uniforms.px.value = canvas.height * look.glarePx;
  shineMaterial.uniforms.gain.value = look.shine / look.halo;
  glareMaterial.uniforms.gain.value = look.glare / look.halo; // the glare shares the halo's colours
  // A scene made from a photo shows the colours the photo had until something is first played on
  // it (the lights it starts with are whatever was left showing), and again once the lights have
  // been off for a few seconds: long enough that an effect's dark moments do not count.
  let asShot = false;
  if (shot) {
    if (player) idle = player.off ? frame : null;
    else if (!idle && frame.length === count * 3) idle = frame;
    if (!frame.every((v) => v <= 4)) darkSince = null;
    else darkSince ??= performance.now();
    asShot = frame === idle || (darkSince !== null && performance.now() - darkSince > 5000);
  }
  if (string.children[2]) {
    string.children[2].material.size = real() || sceneLook ? look.glow : 0.32;
    string.children[2].material.map = real() ? BODY : GLOW;
  }
  if (string.children[4]) string.children[4].visible = real();
  if (mirror) mirror.visible = real() && hasWall;
  nodes.forEach((node, i) => {
    const { x, y, z } = node.p;
    wire.setXYZ(i, x, y, z);
    if (node.pinned && !node.fixed) pin.setXYZ(pinned++, x, y + 0.02, z);
    if (node.led < 0) return;
    const was = asShot ? shot.lights[node.led] : null;
    const r = was ? was[2] : frame[node.led * 3] || 0;
    const g = was ? was[3] : frame[node.led * 3 + 1] || 0;
    const b = was ? was[4] : frame[node.led * 3 + 2] || 0;
    const lit = Math.max(r, g, b) > 4;
    // An LED's light is in step with the number it is sent: half the number, half the light.
    if (real() && !was) color.setRGB(r / 255, g / 255, b / 255);
    else color.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
    // (In a photo, a bulb that is off is too small to see at all.)
    const girthNow = shot && !lit ? 0 : girth;
    bulbs.setMatrixAt(node.led, matrix.makeScale(girthNow, girthNow, girthNow).setPosition(x, y, z));
    glowAt.setXYZ(node.led, x, y, z);
    glowColor.setXYZ(node.led, color.r * halo, color.g * halo, color.b * halo);
    if (lit) {
      lights.at.set([x, y, z], lights.n * 3);
      lights.tint.set([color.r, color.g, color.b], lights.n * 3);
      lights.n++;
    }
    if (real()) {
      // Its real brightness: the camera (sim-camera.js) is what washes its middle out to white.
      if (lit) color.multiplyScalar(look.core);
      bulbs.setColorAt(node.led, lit ? color : off);
      return;
    }
    // A bright bulb looks washed out towards white in its centre, as it does to a real camera;
    // a dim one keeps its own colour. The bulb itself is grey plastic, so a faint light never
    // makes it look darker than a bulb that is off.
    if (lit) {
      color.lerp(WHITE, (look.wash ?? 0.5) * (Math.max(r, g, b) / 255) ** 2);
      color.r = Math.max(color.r, off.r);
      color.g = Math.max(color.g, off.g);
      color.b = Math.max(color.b, off.b);
    }
    bulbs.setColorAt(node.led, lit ? color : off);
  });
  pinGeom.setDrawRange(0, pinned);

  // Each spill lamp sits at the middle light of its stretch, pulled a little towards the viewer
  // so it lights the surface the string lies on instead of grazing it.
  const at = glowAt.array;
  const shade = glowColor.array;
  for (let k = 0; k < SPILL; k++) {
    const from = Math.floor((k * count) / SPILL);
    const to = Math.max(from + 1, Math.floor(((k + 1) * count) / SPILL));
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = from; i < to && i < count; i++) {
      r += shade[i * 3] / halo;
      g += shade[i * 3 + 1] / halo;
      b += shade[i * 3 + 2] / halo;
    }
    const mid = Math.min(count - 1, (from + to) >> 1) * 3;
    const light = spill[k];
    light.position.set(at[mid], at[mid + 1], at[mid + 2]);
    toEye.subVectors(camera.position, light.position).setLength(0.3);
    light.position.add(toEye);
    light.color.setRGB(r / (to - from), g / (to - from), b / (to - from));
    light.intensity = spillPower;
  }
  wire.needsUpdate = pin.needsUpdate = glowAt.needsUpdate = glowColor.needsUpdate = true;
  bulbs.instanceMatrix.needsUpdate = true;
  bulbs.instanceColor.needsUpdate = true;
  if (real()) eye.render(world, camera, lights, sinceDraw);
  else renderer.render(world, camera);
}
let sinceDraw = 1 / 60; // seconds since the last picture

let last = 0;
let last0 = 0;
let owed = 0;
const REST = 90; // steps of stillness before the strings are left alone
const STILL = 4e-5; // metres a step: slower than this everywhere counts as still
let calm = 0;
const wake = () => (calm = 0);
let placed = false; // on its own: the effects have been told where the lights came to rest
renderer.setAnimationLoop((now) => {
  owed += Math.min(100, now - last);
  last = now;
  let frames = 0;
  sinceDraw = Math.min(0.1, (now - last0) / 1000);
  last0 = now;
  const t0 = performance.now();
  // Strings that have come to rest are left alone until something disturbs them (wake()): the
  // physics is most of the work in a big scene, and lights that creep spoil a scan.
  if (calm >= REST) owed = 0;
  while (owed >= STEP_MS && frames < 3) {
    for (let s = 0; s < SUBSTEPS; s++) step();
    owed -= STEP_MS;
    frames++;
  }
  if (frames === 3) owed = 0;
  if (frames) {
    let most = 0;
    for (const node of nodes) if (!node.pinned) most = Math.max(most, node.p.distanceToSquared(node.q));
    stats.most = Math.sqrt(most);
    calm = most < STILL * STILL ? calm + frames : 0;
  }
  if (player) {
    if (calm < REST) placed = false;
    else if (!placed) {
      placed = true;
      player.place(window.simLights(), sizes);
    }
    frame = player.render(now, count);
  }
  controls.update(sinceDraw); // by the clock, so the walk-around is the same speed on any screen
  const t1 = performance.now();
  draw();
  // How the time goes, for whoever is tuning the simulator: simStats() in the console.
  const t2 = performance.now();
  stats.frames++;
  stats.physics += t1 - t0;
  stats.draw += t2 - t1;
});
const stats = { frames: 0, physics: 0, draw: 0, most: 0, since: performance.now() };
window.simStats = () => {
  const span = performance.now() - stats.since;
  const out = {
    fps: Math.round((stats.frames * 1000) / span), physicsMs: +(stats.physics / stats.frames).toFixed(2), drawMs: +(stats.draw / stats.frames).toFixed(2),
    calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, lines: renderer.info.render.lines, points: renderer.info.render.points,
    nodes: nodes.length, colliders: colliders.length, size: [canvas.width, canvas.height],
    resting: calm >= REST, moving: +stats.most.toExponential(1), exposure: eye ? +eye.exposure().toFixed(2) : null,
  };
  Object.assign(stats, { frames: 0, physics: 0, draw: 0, since: performance.now() });
  return out;
};

let benchSize = false; // the bench (below) has set the picture's size: the window's is not followed
let benchLook = null; // and how the bulbs are drawn for it, where that differs
const benchRay = new THREE.Raycaster(undefined, undefined, 0.05);
new ResizeObserver(() => {
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  if (!w || !h || benchSize) return;
  renderer.setSize(w, h, false);
  eye?.setSize(canvas.width, canvas.height);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}).observe(wrap);

// ---- dragging lights and objects (dragging empty space turns the view) ----

const ray = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const plane = new THREE.Plane();
const hit = new THREE.Vector3();
let grab = null;

function aim(event) {
  const box = canvas.getBoundingClientRect();
  pointer.set(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
  ray.setFromCamera(pointer, camera);
  return box;
}

function pick(event) {
  const box = aim(event);
  let best = null;
  let bestDist = 16;
  const v = new THREE.Vector3();
  for (const node of nodes) {
    if (node.fixed) continue;
    v.copy(node.p).project(camera);
    if (v.z > 1) continue;
    const dist = Math.hypot(((v.x - pointer.x) * box.width) / 2, ((v.y - pointer.y) * box.height) / 2);
    if (dist < bestDist) {
      best = node;
      bestDist = dist;
    }
  }
  if (best) {
    // Move the light in the plane that faces the camera.
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), best.p);
    return { node: best };
  }
  // Decorations stay put unless they belong to a group with something solid.
  const found = ray.intersectObjects(props.children).find((f) => {
    const shape = f.object.userData.shape;
    return !shape.decor || shape.group;
  });
  if (!found) return null;
  // Slide the object across the floor.
  plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), found.point);
  return { mesh: found.object, at: found.point.clone() };
}

canvas.addEventListener(
  'pointerdown',
  (event) => {
    // With "Move camera only" on (as it is throughout a scan), or for a drag that slides the
    // view, nothing in the scene is picked up.
    grab = cameraOnly || event.button !== 0 || event.shiftKey ? null : pick(event);
    if (!grab) return;
    controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    grab.from = [event.clientX, event.clientY];
    wake();
    if (grab.node) grab.node.pinned = true;
  },
  { capture: true },
);

canvas.addEventListener('pointermove', (event) => {
  if (!grab) return;
  if (Math.hypot(event.clientX - grab.from[0], event.clientY - grab.from[1]) > 4) grab.moved = true;
  wake();
  aim(event);
  if (!ray.ray.intersectPlane(plane, hit)) return;
  if (grab.node) {
    hit.y = Math.max(MARGIN, hit.y);
    if (hasWall) hit.z = Math.max(MARGIN, hit.z);
    grab.node.p.copy(hit);
    grab.node.q.copy(hit);
  } else {
    // Everything in the same group moves as one object.
    const group = grab.mesh.userData.shape.group;
    for (const mesh of props.children) {
      if (mesh === grab.mesh || (group && mesh.userData.shape.group === group)) {
        shift(mesh, hit.x - grab.at.x, hit.z - grab.at.z);
      }
    }
    grab.at.copy(hit);
  }
});

for (const type of ['pointerup', 'pointercancel']) {
  canvas.addEventListener(type, () => {
    if (!grab) return;
    // Dragging a light hangs it where you let go; clicking a hung light lets it fall.
    if (grab.node) grab.node.pinned = !!grab.moved;
    wake();
    grab = null;
    controls.enabled = true;
  });
}

// ---- controls and server link ----

for (const [key, s] of Object.entries(SCENES)) sceneSelect.add(new Option(s.label, key));
sceneSelect.value = sceneKey;
sceneSelect.onchange = () => {
  sceneKey = sceneSelect.value;
  store.set('sim-scene', sceneKey);
  enter();
};

// A scene made from a photo has that to fetch before it can be built.
const photos = new Map();
async function enter() {
  const def = SCENES[sceneKey];
  if (def.photo && !photos.has(def.photo)) {
    summary.textContent = 'Fetching the photo…';
    const [data, texture] = await Promise.all([
      fetch(`${def.photo}.json`).then((r) => r.json()),
      new THREE.TextureLoader().loadAsync(`${def.photo}.jpg`),
    ]);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    photos.set(def.photo, { ...data, texture });
    if (SCENES[sceneKey] !== def) return; // another scene was chosen meanwhile
  }
  build();
  resetView();
  announce();
}

// Tell the server how many lights this scene has, and where each string ends.
function announce() {
  if (player) {
    placed = true;
    player.place(window.simLights(), sizes);
    return;
  }
  fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ count, strings: sizes }),
  })
    // A photo's lights are already placed: save its viewpoint, so effects can play straight away.
    .then((res) => (res.ok && shot ? fetch('/api/views', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: `photo-${sceneKey}`, name: 'As photographed', count, aspect: shot.width / shot.height,
        points: shot.lights.map(([x, y]) => ({ x: x / shot.width, y: y / shot.height, seen: true })),
        pose: view ? { pos: view.pos, target: view.target } : undefined,
      }),
    }) : null))
    // In the lab, tell the app beside us that the set of lights has changed.
    .then(() => window.parent !== window && window.parent.postMessage('lights-changed', location.origin))
    .catch(() => {});
}

densitySelect.value = String(density);
if (densitySelect.selectedIndex < 0) densitySelect.value = '1';
densitySelect.onchange = () => {
  density = Number(densitySelect.value);
  store.set('sim-density', density);
  build();
  announce();
};

document.getElementById('rehang').onclick = build;
document.getElementById('drop').onclick = () => {
  for (const node of nodes) node.pinned = !!node.fixed;
  wake();
};
// How lit the room is, and whether the picture is a phone's or a clean one.
const roomSelect = document.getElementById('room-select');
roomSelect.value = String(roomLight);
roomSelect.onchange = () => {
  roomLight = Number(roomSelect.value);
  store.set('sim-room', roomSelect.value);
  setEnv(SCENES[sceneKey].env);
};
const cameraSelect = document.getElementById('camera-select');
cameraSelect.value = picture;
cameraSelect.disabled = !eye;
cameraSelect.onchange = () => {
  picture = cameraSelect.value;
  if (eye) eye.settings.phone = picture !== 'clean';
  store.set('sim-camera', picture);
  setEnv(SCENES[sceneKey].env);
};
document.getElementById('view').onclick = resetView;

if (SOLO) player = (await import('./sim-play.js')).createPlayer();
const events = SOLO ? new EventTarget() : new EventSource('/api/events');
events.addEventListener('frame', (e) => {
  const next = Uint8Array.from(atob(JSON.parse(e.data)), (ch) => ch.charCodeAt(0));
  // (The same picture sent again is still the one that was showing.)
  if (frame === idle && next.length === frame.length && next.every((v, i) => v === frame[i])) return;
  frame = next;
});

// ?bench in the address: the scan bench (sim-bench.js) takes the simulator over. It films walks
// round the scenes one picture at a time, on a clock of its own, so that nothing depends on how
// fast this window happens to be drawn (in a window that is not on screen, hardly at all).
if (new URLSearchParams(location.search).has('bench')) {
  renderer.setAnimationLoop(null);
  const { runBench } = await import('./sim-bench.js');
  runBench({
    scenes: SCENES,
    canvas,
    gl: renderer.getContext(),
    say: (text) => (summary.textContent = text),
    // A scene, with its strings left to fall until they rest (`most` seconds of falling at most).
    async enter(key, most = 60) {
      sceneKey = key;
      sceneSelect.value = key;
      await enter();
      let steps = 0;
      for (calm = 0; calm < REST && steps < most * 60; steps++) {
        for (let s = 0; s < SUBSTEPS; s++) step();
        let far = 0;
        for (const node of nodes) if (!node.pinned) far = Math.max(far, node.p.distanceToSquared(node.q));
        calm = far < STILL * STILL ? calm + 1 : 0;
      }
      return { count, strings: [...sizes], outdoor: !hasWall, fell: steps / 60, resting: calm >= REST, lights: window.simLights() };
    },
    // The picture's size in pixels, the camera's upright field of view in degrees, how lit the
    // room is, how the bulbs are drawn where that differs (as LOOK), and the phone's kind of
    // picture. The clips that hold the strings up are marks for whoever hangs them, not things in
    // the room, and are left out. False where the graphics card cannot give such a picture.
    picture(w, h, fov, room = 1, look = null) {
      if (!eye) return false;
      benchSize = true;
      benchLook = look;
      if (string.children[3]) string.children[3].visible = false;
      renderer.setPixelRatio(1);
      renderer.setSize(w, h, false);
      eye.setSize(canvas.width, canvas.height);
      Object.assign(canvas.style, { width: 'auto', height: '100%', aspectRatio: `${w} / ${h}`, margin: '0 auto' });
      camera.aspect = w / h;
      camera.fov = fov;
      camera.updateProjectionMatrix();
      picture = 'phone';
      eye.settings.phone = true;
      roomLight = room;
      setEnv(SCENES[sceneKey].env);
      return true;
    },
    // One picture: the camera at `pos`, looking at `target`, tilted by `roll` (radians); the
    // lights showing `colours` (3 bytes each); `dt` seconds after the picture before.
    shot(pos, target, roll, colours, dt) {
      camera.position.fromArray(pos);
      camera.up.set(0, 1, 0);
      camera.lookAt(target[0], target[1], target[2]);
      if (roll) camera.rotateZ(roll);
      camera.updateMatrixWorld();
      frame = colours;
      sinceDraw = dt;
      draw();
    },
    turning: window.simCamera.turning,
    // Whether something solid stands between the camera and a point of the room. (Needles are
    // not counted, nor anything that can be seen through.)
    hidden(p) {
      benchRay.ray.origin.copy(camera.position);
      benchRay.ray.direction.set(p[0], p[1], p[2]).sub(camera.position);
      benchRay.far = benchRay.ray.direction.length() - 0.03;
      benchRay.ray.direction.normalize();
      for (const mesh of props.children) if (mesh.isMesh && !mesh.material.transparent && benchRay.intersectObject(mesh, false).length) return true;
      return false;
    },
    // Where a point of the room falls in the picture, in pixels; null behind the camera.
    seen(p, out = new THREE.Vector3()) {
      out.set(p[0], p[1], p[2]).applyMatrix4(camera.matrixWorldInverse);
      if (out.z > -0.05) return null;
      out.applyMatrix4(camera.projectionMatrix);
      return [(out.x + 1) * 0.5 * canvas.width, (1 - out.y) * 0.5 * canvas.height];
    },
  });
} else enter();
