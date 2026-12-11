// Writing for the word effects: a line of text drawn once into a small picture, which the effects
// then read at each light's position. The browser does the drawing, so any alphabet works, and
// emoji come with their own colours.

const FONT = '900 40px system-ui, "Arial Black", sans-serif';
const PAD = 4; // spare pixels round the writing, for the thickened edges
const kept = new Map();
let ctx = null;

// The text as the letters a reader would count (so an emoji or an accented letter is one).
export function letters(text) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) return [...new Intl.Segmenter().segment(text)].map((s) => s.segment);
  return Array.from(text);
}

// The picture of `text`. `like` is the text whose height it should share, so that the letters of
// a word shown one at a time all sit on the same line at the same size.
//
//   aspect      how wide it is, in units of its own height
//   stops       where each letter starts and the last one ends, 0..1 across
//   at(u, v, c) the writing at u across and v down (both 0..1): returns how solid it is, and puts
//               its colour in c[0..2] and how far that colour is its own (an emoji's) in c[3]
export function line(text, like = text) {
  const key = `${text}\n${like}`;
  let made = kept.get(key);
  if (made) return made;
  if (kept.size > 200) kept.clear();

  ctx ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  ctx.font = FONT;
  const whole = ctx.measureText(like);
  const up = Math.max(1, Math.ceil(whole.actualBoundingBoxAscent || 30));
  const down = Math.max(0, Math.ceil(whole.actualBoundingBoxDescent || 0));
  const wide = Math.max(1, ctx.measureText(text).width);
  const parts = letters(text);
  const stops = [0];
  let so = '';
  for (const p of parts) stops.push(Math.min(1, ctx.measureText((so += p)).width / wide));
  stops[stops.length - 1] = 1;

  const w = Math.ceil(wide) + PAD * 2;
  const h = up + down + PAD * 2;
  ctx.canvas.width = w;
  ctx.canvas.height = h;
  ctx.font = FONT;
  ctx.fillStyle = ctx.strokeStyle = '#fff';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.5; // a little fatter than the font, so thin strokes still catch some lights
  ctx.strokeText(text, PAD, PAD + up);
  ctx.fillText(text, PAD, PAD + up);
  const px = ctx.getImageData(0, 0, w, h).data;
  const high = up + down;

  made = {
    aspect: wide / high,
    stops,
    at(u, v, c) {
      const x = PAD + u * wide - 0.5;
      const y = PAD + v * high - 0.5;
      if (!(x > -1 && y > -1 && x < w && y < h)) return 0;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const tx = x - x0;
      const ty = y - y0;
      let a = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < 2; dy++) {
        const iy = y0 + dy;
        if (iy < 0 || iy >= h) continue;
        for (let dx = 0; dx < 2; dx++) {
          const ix = x0 + dx;
          if (ix < 0 || ix >= w) continue;
          const o = (iy * w + ix) * 4;
          const k = ((dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * px[o + 3]) / 255;
          a += k;
          r += k * px[o];
          g += k * px[o + 1];
          b += k * px[o + 2];
        }
      }
      if (a < 0.004) return 0;
      c[0] = r / (a * 255);
      c[1] = g / (a * 255);
      c[2] = b / (a * 255);
      c[3] = Math.min(1, (Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])) * 5);
      return a;
    },
  };
  kept.set(key, made);
  return made;
}
