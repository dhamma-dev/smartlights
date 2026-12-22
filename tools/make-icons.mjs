// Draws the new app's icon: a tree of lights on black. Run once, and again only to change it:
//   node tools/make-icons.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';

const crc = (b) => zlib.crc32(b) >>> 0;
function png(size, rgb) {
  const part = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) rgb.copy(rows, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(rows, { level: 9 })), part('IEND', Buffer.alloc(0))]);
}

// A string wound five times round a cone, seen from a little above: warm white, with a few colours.
const COLOURS = [[255, 176, 84], [255, 176, 84], [255, 70, 40], [255, 176, 84], [70, 200, 120], [255, 176, 84], [80, 140, 255]];
const bulbs = Array.from({ length: 46 }, (_, i) => {
  const t = (i + 0.5) / 46;
  const down = t ** 0.62; // more of them low down, where the cone is wide
  const a = down * Math.PI * 2 * 5.2;
  const r = 0.035 + down * 0.27;
  return { x: 0.5 + Math.cos(a) * r, y: 0.17 + down * 0.6 + Math.sin(a) * r * 0.24, near: 0.5 + 0.5 * Math.sin(a), c: COLOURS[(i * 3) % COLOURS.length] };
});
bulbs.push({ x: 0.5, y: 0.13, near: 1.25, c: [255, 236, 190] });

for (const size of [180, 512]) {
  const rgb = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = [11, 11, 12];
      for (const b of bulbs) {
        const d = Math.hypot((x + 0.5) / size - b.x, (y + 0.5) / size - b.y);
        const big = 0.6 + 0.6 * b.near;
        const glow = Math.exp(-((d / (0.034 * big)) ** 2)) * 0.5 * big;
        const core = 1 / (1 + Math.exp((d - 0.0125 * big) * 420));
        for (let k = 0; k < 3; k++) p[k] += b.c[k] * glow + (b.c[k] * 0.45 + 140) * core * (0.4 + 0.6 * b.near);
      }
      for (let k = 0; k < 3; k++) rgb[(y * size + x) * 3 + k] = Math.min(255, p[k]);
    }
  }
  fs.writeFileSync(new URL(`../public/new/icon-${size}.png`, import.meta.url), png(size, rgb));
}
