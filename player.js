// The effects, played here on the server.
//
// A phone drawing every frame and posting it over Wi-Fi cannot keep an even beat: the network
// delivers in fits and starts, and the phone itself falls behind now and then. So for an effect
// the phone only says what to play (which effect, its settings, where the lights are, and any
// drawing to lay over it), and the frames are made here, next to the lights, on a steady clock.
// The lights then keep playing with the phone asleep or gone. That goes for a pattern drifting
// over the Morph screen's map too: the phone says where the walk set out and when, and the same
// walk is taken here (makeWalk in public/fx-morph.js).
//
// The engine is the very one the phone runs (public/fx-core.js, fx-library.js). What music sounds
// like only the phone can hear: it sends a few numbers for that (loudness, bass, the beat; see
// hear() below), and the pictures are still made here. (The older app draws its own frames for
// music, and sends those.)

import { createEngine, makeLights } from './public/fx-core.js';
import { EFFECTS } from './public/fx-library.js';
import { BLANK, TOUCH_S, addTouches, createInk } from './public/fx-ink.js';
import { setGlyphs } from './public/fx-text.js';
import { makeWalk, nudge, stir } from './public/fx-morph.js';

const FRAME_MS = 1000 / 30;
const bytes = (text) => new Uint8Array(Buffer.from(text, 'base64'));
// A pattern of the morphing effect as a phone sent it, made safe to use.
const pattern = (p) => ({
  genes: Array.isArray(p?.genes) ? p.genes.slice(0, 200).map(Number) : [],
  mix: Array.isArray(p?.mix) && p.mix.length ? p.mix.slice(0, 4).map((m) => [String(m?.[0]), Number(m?.[1]) || 0]) : [['rainbow', 1]],
});

const KNOWN = new Map([...EFFECTS, BLANK].map((e) => [e.id, e]));
const RECOLOUR_S = 0.7; // seconds for one set of colours to turn into another
const EASE = 0.35; // how much of the way to a new brightness is gone in each frame: there in a fifth of a second
const DEAF_MS = 1200; // nothing heard from the microphone for this long is silence
const smooth = (v) => v * v * (3 - 2 * v);

const GIVE_UP = 30; // frames in a row that fail before a pattern is stopped: a second of them

// show(buf): put a frame (3 bytes a light) on the lights.
// trouble(err): a pattern failed again and again, and has been stopped.
export function createPlayer(show, { trouble = () => {} } = {}) {
  const engine = createEngine([...EFFECTS, BLANK]);
  let timer = null;
  let playing = null; // { key, effect, settings, brightness }
  let lights = null; // { key, n }
  let glyphsKey = null;
  const ink = createInk(); // the drawing over the effect, if there is one (public/fx-ink.js)
  let since = 0;
  let resting = false; // nobody to show anything to: what is playing is kept, and no frames are made
  let table = null; // { key, list }: the patterns on the phone's map, for drifting among
  let walk = null; // a drift: { id, at(seconds), start (by the clock here), tweak }
  let failed = 0; // frames in a row that could not be made
  let bright = null; // how bright the lights are now, on the way to playing.brightness
  // What is on show of a morphing pattern's dials and of anything's colours, while they turn into
  // what `playing.settings` asks for: { genes, colours }; and the turn itself, if one is under way.
  let shown = null;
  let turning = null; // { from: { genes, colours }, start, seconds }
  let touches = []; // see addTouches in public/fx-ink.js
  let ears = null; // what the microphone hears, from the phone listening: { on, level, ..., at }

  // (Nothing that goes wrong in a pattern may stop the server: it would only be started again,
  // carry on with the same pattern, and stop again.)
  function tick() {
    try {
      draw();
      failed = 0;
    } catch (err) {
      if (++failed === 1) console.log(`A frame of ${playing?.effect} could not be made: ${err.stack}`);
      if (failed < GIVE_UP) return;
      stop();
      trouble(err);
    }
  }

  function draw() {
    if (walk) {
      const now = nudge(walk.at((performance.now() - walk.start) / 1000), walk.tweak);
      playing.settings.genes = now.genes;
      playing.settings.mix = now.mix;
    }
    const now = performance.now();
    turn(now);
    const direct = engine.render(now, shown ? { ...playing.settings, ...shown } : playing.settings, listen(now));
    if (!direct) return;
    bright = bright === null || Math.abs(playing.brightness - bright) < 0.004 ? playing.brightness : bright + (playing.brightness - bright) * EASE;
    const over = ink.at((now - since) / 1000, playing.settings.life);
    const out = Buffer.alloc(direct.length);
    for (let i = 0; i < direct.length; i++) {
      let v = direct[i];
      if (over) {
        const o = ((i / 3) | 0) * 4;
        v = Math.min(255, v * (1 - over[o + 3] / 255) + over[o + (i % 3)]);
      }
      out[i] = v;
    }
    if (touches.length) {
      touches = touches.filter((t) => now - t.t0 < TOUCH_S * 1000);
      addTouches(out, touches, lights.L, now);
    }
    if (bright !== 1) for (let i = 0; i < out.length; i++) out[i] *= bright;
    show(out);
  }

  // The colours asked for, as shares of palettes: what the engine mixes. Null for the brush's own
  // colour, which is no palette.
  function coloursOf({ effect, settings }) {
    if (settings.palette === 'brush') return null;
    if (settings.palette && settings.palette !== 'own') return [[settings.palette, 1]];
    return effect === 'morph' && settings.mix?.length ? settings.mix : [[KNOWN.get(effect).palette || 'rainbow', 1]];
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // Moves what is shown on towards what is asked for. New colours turn into place by themselves;
  // dials do so only when that was asked for (`glide`), since a dial under a finger is to be followed.
  function turn(now) {
    const { settings } = playing;
    const want = { genes: settings.genes, colours: coloursOf(playing) };
    if (!want.colours || walk) {
      shown = turning = null;
      return;
    }
    if (!shown || (!shown.colours && !turning)) shown = { ...want };
    if (!turning) {
      if (!same(want.colours, shown.colours)) turning = { from: shown, start: now, seconds: RECOLOUR_S, to: want.colours };
      else shown = want;
    } else if (!turning.genes && !same(want.colours, turning.to)) turning = { from: shown, start: now, seconds: RECOLOUR_S, to: want.colours };
    if (!turning) return;
    const k = Math.min(1, (now - turning.start) / 1000 / turning.seconds);
    if (k >= 1) {
      shown = want;
      turning = null;
      return;
    }
    const share = smooth(k);
    const flat = (p) => ({ genes: p.genes || [], mix: p.colours });
    const mixed = stir([[flat(turning.from), 1 - share], [flat(want), share]]);
    shown = { genes: turning.genes ? mixed.genes : want.genes, colours: mixed.mix };
  }

  // What the phone's microphone hears, for the engine. A beat is given out once.
  function listen(now) {
    if (!ears) return undefined;
    if (now - ears.at > DEAF_MS) {
      ears.level = ears.bass = ears.mid = ears.treble = 0;
      ears.bands.fill(0);
    }
    const heard = { ...ears };
    ears.hit = false;
    ears.beat *= 0.85;
    return heard;
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    playing = null;
    walk = null;
    failed = 0;
    shown = turning = ears = null;
    touches = [];
    bright = null;
  }

  return {
    // Whether an effect is being played here (even while resting), and whether frames are being made.
    get playing() {
      return !!playing;
    },
    get running() {
      return !!timer;
    },
    // Rest (make no frames, but keep what is playing) or carry on.
    rest(yes) {
      resting = !!yes;
      if (resting) {
        clearInterval(timer);
        timer = null;
      } else if (playing && !timer) timer = setInterval(tick, FRAME_MS);
    },
    get key() {
      return playing?.key ?? null;
    },
    get since() {
      return since;
    },
    // What is being played, for looking into why something does not look as it should.
    get now() {
      return playing && { effect: playing.effect, settings: playing.settings, brightness: playing.brightness, drifting: !!walk, lights: lights?.placed };
    },
    // Change how it is played, leaving what is played alone: any of { palette, speed, size, brush,
    // brightness, genes, mix, life }. glide: seconds for the dials to turn into the new ones.
    adjust(some, { glide = 0 } = {}) {
      if (!playing) return;
      const { brightness, ...rest } = some;
      if (rest.genes) walk = null; // (a hand on the dials ends a drift)
      if (glide && rest.genes && shown) turning = { from: shown, start: performance.now(), seconds: glide, genes: true };
      else if (rest.genes && turning?.genes) turning = null;
      Object.assign(playing.settings, rest);
      if (brightness !== undefined) playing.brightness = brightness;
    },
    // A touch at a place in the layout: a ring of light spreads from it.
    touch(at, colour = [255, 255, 255]) {
      if (!playing || touches.length > 12) return;
      touches.push({ at, colour, t0: performance.now() });
    },
    // What the microphone hears: { level, bass, mid, treble, beat, bands } 0..1, and hit, true on a
    // beat. Null when nobody is listening any more.
    hear(heard) {
      if (!heard) ears = null;
      else ears = { ...heard, on: true, bands: Float32Array.from(heard.bands), hit: !!heard.hit || !!ears?.hit, beat: Math.max(heard.beat, ears?.beat || 0), at: performance.now() };
    },
    // Put a drawing over what is playing, or take it off (null): 4 bytes a light.
    draw(drawing) {
      ink.set(drawing, lights?.L);
    },
    stop,
    // The set of lights changed: what was known about the old set is no use.
    forget() {
      stop();
      lights = null;
      ink.set(null);
    },
    // What a phone asks for:
    //   key          anything: handed back by `key`, so the phone can tell its request still stands
    //   effect       an effect's id
    //   settings     { palette, speed, size, brush, text, genes, mix, drift, life }
    //                life: how the drawing moves, if at all (public/fx-ink.js)
    //   glide        seconds for one morphing pattern to turn into the next, instead of a cut
    //                drift, for a pattern wandering by itself: { seed, t0, from, tweak }, where t0
    //                is when it set out by the phone's clock, which `now` gives the time by
    //   pointsKey, points   the patterns it wanders among ([{ at, genes, mix }]), as for lights
    //   brightness   0..1
    //   lightsKey    names the layout; `lights` itself ({ pos, ok, strings, flat, sure }, the arrays
    //                as base64) need only come when the key is new
    //   glyphsKey, glyphs   the same for the letters the word effects write with (fx-text.js)
    //   ink          the drawing over the effect, base64, or null for none
    // Returns { need: [...] } naming any of 'lights', 'glyphs' and 'points' that must be sent again in full.
    set(body, count) {
      const need = [];
      if (body.lightsKey !== lights?.key) {
        if (!body.lights) need.push('lights');
        else {
          const ok = bytes(body.lights.ok);
          if (ok.length !== count) throw new Error(`these are ${ok.length} lights, but there are ${count}`);
          const raw = bytes(body.lights.pos);
          const pos = new Float32Array(raw.buffer, raw.byteOffset, count * 3);
          const sure = body.lights.sure || null;
          engine.setLights({ pos, ok, strings: body.lights.strings, flat: !!body.lights.flat, sure });
          const L = makeLights({ pos, ok, strings: body.lights.strings, flat: !!body.lights.flat, sure });
          lights = { key: body.lightsKey, n: count, L, placed: { pos: Array.from(pos), ok: Array.from(ok), strings: body.lights.strings, flat: !!body.lights.flat, sure: sure && Array.from(sure) } };
        }
      }
      if (body.glyphsKey != null && body.glyphsKey !== glyphsKey) { // (not named: a pattern that writes nothing)
        if (!body.glyphs) need.push('glyphs');
        else {
          setGlyphs(body.glyphs);
          glyphsKey = body.glyphsKey;
        }
      }
      const s = body.settings || {};
      const drift = s.drift && typeof s.drift === 'object' ? s.drift : null;
      if (drift && body.pointsKey !== table?.key) {
        if (!Array.isArray(body.points)) need.push('points');
        else {
          const list = body.points.slice(0, 500).map((p) => ({ ...pattern(p), at: [Number(p?.at?.[0]) || 0, Number(p?.at?.[1]) || 0] }));
          table = { key: body.pointsKey, list };
        }
      }
      if (need.length) return { need };
      if (!KNOWN.has(body.effect)) throw new Error('no such effect');
      ink.set(body.ink ? bytes(body.ink) : null, lights.L);
      const glide = playing?.effect === 'morph' && body.effect === 'morph' && !drift && Number(body.glide) > 0;
      if (glide) turning = { from: shown || { genes: playing.settings.genes, colours: coloursOf(playing) || [['rainbow', 1]] }, start: performance.now(), seconds: Math.min(20, Number(body.glide)), genes: true };
      else shown = turning = null;
      engine.setEffect(body.effect);
      if (drift && table.list.length) {
        // The same walk as the phone's, begun as long ago by the clock here as by the phone's.
        const id = JSON.stringify([table.key, drift.seed, drift.t0]);
        const start = performance.now() - Math.max(0, Number(body.now) - Number(drift.t0) || 0);
        if (walk?.id !== id) {
          const from = { ...pattern(drift.from), x: Number(drift.from?.x) || 0, y: Number(drift.from?.y) || 0 };
          walk = { id, at: makeWalk(table.list, from, Number(drift.seed) || 0), start };
        } else walk.start = Math.min(walk.start, start); // (the message that took least time to get here tells it best)
        walk.tweak = Object.fromEntries(Object.entries(drift.tweak || {}).slice(0, 100).map(([id, by]) => [id, Number(by) || 0]));
      } else walk = null;
      playing = {
        key: body.key, effect: body.effect,
        settings: {
          palette: String(s.palette || 'own'), speed: Number(s.speed) || 1, size: Number(s.size) || 1,
          brush: String(s.brush || '#ffffff'), text: String(s.text || '').slice(0, 80),
          // For the morphing pattern (public/fx-morph.js): its dials, and the palettes it mixes.
          genes: Array.isArray(s.genes) ? s.genes.slice(0, 200).map(Number) : null,
          mix: Array.isArray(s.mix) ? s.mix.slice(0, 4).map((m) => [String(m?.[0]), Number(m?.[1]) || 0]) : null,
          life: typeof s.life === 'string' ? s.life : 'still',
        },
        brightness: Math.min(1, Math.max(0, Number(body.brightness ?? 1))),
      };
      if (!timer && !resting) {
        since = performance.now();
        timer = setInterval(tick, FRAME_MS);
      }
      return { need };
    },
  };
}
