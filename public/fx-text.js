// Writing for the word effects: each letter is drawn once into a small picture, a line of text is
// those pictures side by side, and the effects read the line at each light's position.
//
// A browser does the drawing, so any alphabet works and emoji come with their own colours. Where
// there is no browser (the effects played by the server, player.js), the letters are handed over
// ready drawn by the phone that asked for them: glyphsFor() packs them, setGlyphs() takes them.

const FONT = '900 40px system-ui, "Arial Black", sans-serif';
const PAD = 4; // spare pixels either side of a letter, for its thickened edges
const HIGH = 72; // every letter's picture is this tall, with the line it stands on at BASE
const BASE = 50;
const DRAWS = typeof document !== 'undefined';
const lines = new Map();
const drawn = new Map(); // letter -> { adv, up, down, w, px }
let given = {}; // letters handed over ready drawn
let ctx = null;

// The text as the letters a reader would count (so an emoji or an accented letter is one).
export function letters(text) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) return [...new Intl.Segmenter().segment(text)].map((s) => s.segment);
  return Array.from(text);
}

const BLANK = { adv: 14, up: 0, down: 0, w: 14 + PAD * 2, px: new Uint8Array((14 + PAD * 2) * HIGH * 4) };

// One letter: how far it moves the line along (adv), how far its ink reaches above and below the
// line it stands on (up, down), and its picture, w wide and HIGH tall, 4 bytes a pixel.
function glyph(ch) {
  let g = drawn.get(ch);
  if (g) return g;
  if (!DRAWS) g = unpack(given[ch]) || BLANK;
  else {
    ctx ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    ctx.font = FONT;
    const m = ctx.measureText(ch);
    const adv = Math.max(1, Math.ceil(m.width));
    const w = adv + PAD * 2;
    ctx.canvas.width = w;
    ctx.canvas.height = HIGH;
    ctx.font = FONT;
    ctx.fillStyle = ctx.strokeStyle = '#fff';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.5; // a little fatter than the font, so thin strokes still catch some lights
    ctx.strokeText(ch, PAD, BASE);
    ctx.fillText(ch, PAD, BASE);
    const inked = ch.trim() !== '';
    g = {
      adv, w,
      up: inked ? Math.min(BASE, Math.max(1, Math.ceil(m.actualBoundingBoxAscent || 30))) : 0,
      down: inked ? Math.min(HIGH - BASE, Math.max(0, Math.ceil(m.actualBoundingBoxDescent || 0))) : 0,
      px: ctx.getImageData(0, 0, w, HIGH).data,
    };
  }
  if (drawn.size > 400) drawn.clear();
  drawn.set(ch, g);
  return g;
}

// ---- handing letters to a player with no browser ----

const toText = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(s);
};
const toBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

// Every letter the word effects could need to write `text` (and the clock's digits), ready drawn.
// Plain letters are sent as their shape alone; emoji with their colours.
export function glyphsFor(text) {
  const out = {};
  for (const ch of new Set([...letters(text), ...'HELLO0123456789:'])) {
    const g = glyph(ch);
    let plain = true;
    for (let i = 0; plain && i < g.px.length; i += 4) {
      if (g.px[i + 3] && (g.px[i] !== g.px[i + 1] || g.px[i] !== g.px[i + 2])) plain = false;
    }
    const data = plain ? g.px.filter((v, i) => i % 4 === 3) : g.px;
    out[ch] = { adv: g.adv, up: g.up, down: g.down, w: g.w, plain, data: toText(data) };
  }
  return out;
}

function unpack(packed) {
  if (!packed) return null;
  const data = toBytes(packed.data);
  let px = data;
  if (packed.plain) {
    px = new Uint8Array(data.length * 4).fill(255);
    for (let i = 0; i < data.length; i++) px[i * 4 + 3] = data[i];
  }
  if (px.length !== packed.w * HIGH * 4) return null;
  return { adv: packed.adv, up: packed.up, down: packed.down, w: packed.w, px };
}

export function setGlyphs(table) {
  given = table || {};
  drawn.clear();
  lines.clear();
}

// ---- a line of text ----

// The picture of `text`. `like` is the text whose height it should share, so that the letters of
// a word shown one at a time all sit on the same line at the same size.
//
//   aspect      how wide it is, in units of its own height
//   stops       where each letter starts and the last one ends, 0..1 across
//   at(u, v, c) the writing at u across and v down (both 0..1): returns how solid it is, and puts
//               its colour in c[0..2] and how far that colour is its own (an emoji's) in c[3]
export function line(text, like = text) {
  const key = `${text}\n${like}`;
  let made = lines.get(key);
  if (made) return made;
  if (lines.size > 200) lines.clear();

  const parts = letters(text).map(glyph);
  const model = like === text ? parts : letters(like).map(glyph);
  const up = Math.max(1, ...model.map((g) => g.up));
  const down = Math.max(0, ...model.map((g) => g.down));
  const high = up + down;
  const starts = [0];
  for (const g of parts) starts.push(starts[starts.length - 1] + g.adv);
  const wide = Math.max(1, starts[starts.length - 1]);
  const last = parts.length - 1;

  made = {
    aspect: wide / high,
    stops: starts.map((s) => s / wide),
    at(u, v, c) {
      const across = u * wide;
      if (last < 0 || across < -PAD || across > wide + PAD) return 0;
      let k = 0;
      while (k < last && across >= starts[k + 1]) k++;
      const g = parts[k];
      const w = g.w;
      const x = PAD + across - starts[k] - 0.5;
      const y = BASE - up + v * high - 0.5;
      if (!(x > -1 && y > -1 && x < w && y < HIGH)) return 0;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const tx = x - x0;
      const ty = y - y0;
      const px = g.px;
      let a = 0;
      let r = 0;
      let gr = 0;
      let b = 0;
      for (let dy = 0; dy < 2; dy++) {
        const iy = y0 + dy;
        if (iy < 0 || iy >= HIGH) continue;
        for (let dx = 0; dx < 2; dx++) {
          const ix = x0 + dx;
          if (ix < 0 || ix >= w) continue;
          const o = (iy * w + ix) * 4;
          const share = ((dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * px[o + 3]) / 255;
          a += share;
          r += share * px[o];
          gr += share * px[o + 1];
          b += share * px[o + 2];
        }
      }
      if (a < 0.004) return 0;
      c[0] = r / (a * 255);
      c[1] = gr / (a * 255);
      c[2] = b / (a * 255);
      c[3] = Math.min(1, (Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])) * 5);
      return a;
    },
  };
  lines.set(key, made);
  return made;
}
