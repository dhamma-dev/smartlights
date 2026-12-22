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
// The engine is the very one the phone runs (public/fx-core.js, fx-library.js). The two things it
// cannot do here are left with the phone, which sends its own frames for them as before: effects
// driven by the microphone, and a picture with no effect under it.

import { createEngine } from './public/fx-core.js';
import { EFFECTS } from './public/fx-library.js';
import { setGlyphs } from './public/fx-text.js';
import { makeWalk, nudge } from './public/fx-morph.js';

const FRAME_MS = 1000 / 30;
const bytes = (text) => new Uint8Array(Buffer.from(text, 'base64'));
// A pattern of the morphing effect as a phone sent it, made safe to use.
const pattern = (p) => ({
  genes: Array.isArray(p?.genes) ? p.genes.slice(0, 200).map(Number) : [],
  mix: Array.isArray(p?.mix) && p.mix.length ? p.mix.slice(0, 4).map((m) => [String(m?.[0]), Number(m?.[1]) || 0]) : [['rainbow', 1]],
});

const GIVE_UP = 30; // frames in a row that fail before a pattern is stopped: a second of them

// show(buf): put a frame (3 bytes a light) on the lights.
// trouble(err): a pattern failed again and again, and has been stopped.
export function createPlayer(show, { trouble = () => {} } = {}) {
  const engine = createEngine(EFFECTS.filter((e) => !e.music));
  let timer = null;
  let playing = null; // { key, effect, settings, brightness }
  let lights = null; // { key, n }
  let glyphsKey = null;
  let ink = null; // 4 bytes a light: the drawing's colour, and how solidly it covers the light
  let since = 0;
  let resting = false; // nobody to show anything to: what is playing is kept, and no frames are made
  let table = null; // { key, list }: the patterns on the phone's map, for drifting among
  let walk = null; // a drift: { id, at(seconds), start (by the clock here), tweak }
  let failed = 0; // frames in a row that could not be made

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
    const direct = engine.render(performance.now(), playing.settings);
    if (!direct) return;
    const out = Buffer.alloc(direct.length);
    const gain = playing.brightness;
    for (let i = 0; i < direct.length; i++) {
      let v = direct[i];
      if (ink) {
        const o = ((i / 3) | 0) * 4;
        v = Math.min(255, v * (1 - ink[o + 3] / 255) + ink[o + (i % 3)]);
      }
      out[i] = v * gain;
    }
    show(out);
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    playing = null;
    walk = null;
    failed = 0;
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
    // Change how it is played, leaving what is played alone: any of { palette, speed, size, brush, brightness }.
    adjust(some) {
      if (!playing) return;
      const { brightness, ...rest } = some;
      Object.assign(playing.settings, rest);
      if (brightness !== undefined) playing.brightness = brightness;
    },
    stop,
    // The set of lights changed: what was known about the old set is no use.
    forget() {
      stop();
      lights = null;
      ink = null;
    },
    // What a phone asks for:
    //   key          anything: handed back by `key`, so the phone can tell its request still stands
    //   effect       an effect's id
    //   settings     { palette, speed, size, brush, text, genes, mix, drift }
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
          lights = { key: body.lightsKey, n: count, placed: { pos: Array.from(pos), ok: Array.from(ok), strings: body.lights.strings, flat: !!body.lights.flat, sure: sure && Array.from(sure) } };
        }
      }
      if (body.glyphsKey !== glyphsKey) {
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
      const drawing = body.ink ? bytes(body.ink) : null;
      ink = drawing && drawing.length === count * 4 ? drawing : null;
      if (!EFFECTS.some((e) => e.id === body.effect && !e.music)) throw new Error('no such effect');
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
