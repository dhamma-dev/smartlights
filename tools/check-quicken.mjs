// Checks how the new scan sets the camera to 60 pictures a second ("Faster"), on stand-ins for
// cameras that take it in different ways: gladly; by changing the picture's shape unless the size
// is asked for along with the rate (an iPhone 16 Pro, 19 Dec); by changing the shape whatever is
// asked; not at all; or with a fault.
// usage: node tools/check-quicken.mjs
import { quicken } from '../public/newscan.js';

// A camera held upright: its sizes are given longer side first, the picture comes turned.
// `gives(ask)` says what comes of a request: [width, height, rate] of the picture as it comes.
function camera(gives, { most = 60, fault = null } = {}) {
  const first = { width: { ideal: 1280 }, facingMode: 'environment' };
  let asked = first;
  let now = gives(first);
  const asks = [];
  const video = {
    get videoWidth() { return now[0]; },
    get videoHeight() { return now[1]; },
    srcObject: {
      getVideoTracks: () => [{
        getSettings: () => ({ width: now[0], height: now[1], frameRate: now[2] }),
        getCapabilities: () => ({ frameRate: { min: 1, max: most } }),
        getConstraints: () => asked,
        applyConstraints: async (ask) => {
          asks.push(ask);
          if (fault && ask.frameRate) throw Object.assign(new Error(fault), { name: fault });
          asked = ask;
          now = gives(ask);
        },
      }],
    },
  };
  return { video, asks, first, shape: () => now };
}
const rate = (ask) => (ask.frameRate ? 60 : 30);
const sized = (ask) => ask.width?.ideal === 1280 && ask.height?.ideal === 720;

const cases = [
  ['a camera that takes it gladly', camera((ask) => [720, 1280, rate(ask)]),
    (out, cam) => out.ok && !out.crop && cam.shape().join() === '720,1280,60' && out.tries.length === 1],
  ['one that changes the picture unless the size is asked for too', camera((ask) => (ask.frameRate && !sized(ask) ? [960, 1280, 60] : [720, 1280, rate(ask)])),
    (out, cam) => out.ok && !out.crop && cam.shape().join() === '720,1280,60'],
  ['one that wants the size as the picture stands', camera((ask) => (ask.frameRate && !(ask.width?.ideal === 720 && ask.height?.ideal === 1280) ? [960, 1280, 60] : [720, 1280, rate(ask)])),
    (out, cam) => out.ok && !out.crop && cam.shape().join() === '720,1280,60' && out.tries.length === 2],
  ['one that changes the picture whatever is asked', camera((ask) => (ask.frameRate ? [960, 1280, 60] : [720, 1280, 30])),
    (out, cam) => out.ok && out.crop && JSON.stringify(out.crop) === JSON.stringify({ sx: 120, sy: 0, sw: 720, sh: 1280, of: [960, 1280] }) && cam.shape().join() === '960,1280,60'],
  ['one that gives a wider picture, lying down', camera((ask) => (ask.frameRate ? [1920, 1080, 60] : [1280, 960, 30])),
    (out) => out.ok && out.crop && JSON.stringify(out.crop) === JSON.stringify({ sx: 240, sy: 0, sw: 1440, sh: 1080, of: [1920, 1080] })],
  ['one that stays at its ordinary rate', camera(() => [720, 1280, 30]),
    (out, cam) => !out.ok && /ordinary rate/.test(out.why) && cam.shape().join() === '720,1280,30' && cam.video.srcObject.getVideoTracks()[0].getConstraints() === cam.first],
  ['one that gives 30 a second at most', camera(() => [720, 1280, 30], { most: 30 }),
    (out, cam) => !out.ok && /30 pictures a second at most/.test(out.why) && cam.asks.length === 0],
  ['one that will not have the request', camera(() => [720, 1280, 30], { fault: 'OverconstrainedError' }),
    (out, cam) => !out.ok && out.tries.every((t) => t[1] === null) && cam.shape().join() === '720,1280,30'],
  ['one that does not say its rate', camera((ask) => [720, 1280, undefined]),
    (out) => out.ok && !out.crop],
];
let bad = 0;
for (const [name, cam, right] of cases) {
  const out = await quicken(cam.video);
  const ok = !!right(out, cam);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'BAD '} ${name}: ${out.ok ? (out.crop ? `the middle ${out.crop.sw}x${out.crop.sh} of ${out.crop.of.join('x')}` : 'the picture as it was') : `not had (${out.why})`}; tried ${out.tries.map((t) => `${t[0]} -> ${t[1] ? t[1].join('x') : t[2]}${t[1] ? ` at ${t[2]}` : ''}`).join(', ') || 'nothing'}`);
}
console.log(bad ? `${bad} of ${cases.length} wrong` : `all ${cases.length} as they should be`);
process.exit(bad ? 1 : 0);
