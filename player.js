// The effects, played here on the server.
//
// A phone drawing every frame and posting it over Wi-Fi cannot keep an even beat: the network
// delivers in fits and starts, and the phone itself falls behind now and then. So for an effect
// the phone only says what to play (which effect, its settings, where the lights are, and any
// drawing to lay over it), and the frames are made here, next to the lights, on a steady clock.
// The lights then keep playing with the phone asleep or gone.
//
// The engine is the very one the phone runs (public/fx-core.js, fx-library.js). The two things it
// cannot do here are left with the phone, which sends its own frames for them as before: effects
// driven by the microphone, and a picture with no effect under it.

import { createEngine } from './public/fx-core.js';
import { EFFECTS } from './public/fx-library.js';
import { setGlyphs } from './public/fx-text.js';

const FRAME_MS = 1000 / 30;
const bytes = (text) => new Uint8Array(Buffer.from(text, 'base64'));

// show(buf): put a frame (3 bytes a light) on the lights.
export function createPlayer(show) {
  const engine = createEngine(EFFECTS.filter((e) => !e.music));
  let timer = null;
  let playing = null; // { key, effect, settings, brightness }
  let lights = null; // { key, n }
  let glyphsKey = null;
  let ink = null; // 4 bytes a light: the drawing's colour, and how solidly it covers the light
  let since = 0;

  function tick() {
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
  }

  return {
    get playing() {
      return !!timer;
    },
    get key() {
      return playing?.key ?? null;
    },
    get since() {
      return since;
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
    //   settings     { palette, speed, size, brush, text, genes, mix }
    //   brightness   0..1
    //   lightsKey    names the layout; `lights` itself ({ pos, ok, strings, flat, sure }, the arrays
    //                as base64) need only come when the key is new
    //   glyphsKey, glyphs   the same for the letters the word effects write with (fx-text.js)
    //   ink          the drawing over the effect, base64, or null for none
    // Returns { need: [...] } naming any of 'lights' and 'glyphs' that must be sent again in full.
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
          lights = { key: body.lightsKey, n: count };
        }
      }
      if (body.glyphsKey !== glyphsKey) {
        if (!body.glyphs) need.push('glyphs');
        else {
          setGlyphs(body.glyphs);
          glyphsKey = body.glyphsKey;
        }
      }
      if (need.length) return { need };
      const drawing = body.ink ? bytes(body.ink) : null;
      ink = drawing && drawing.length === count * 4 ? drawing : null;
      if (!EFFECTS.some((e) => e.id === body.effect && !e.music)) throw new Error('no such effect');
      engine.setEffect(body.effect);
      const s = body.settings || {};
      playing = {
        key: body.key, effect: body.effect,
        settings: {
          palette: String(s.palette || 'own'), speed: Number(s.speed) || 1, size: Number(s.size) || 1,
          brush: String(s.brush || '#ffffff'), text: String(s.text || '').slice(0, 80),
          // For the morphing pattern (public/fx-morph.js): its dials, and the palettes it mixes.
          genes: Array.isArray(s.genes) ? s.genes.slice(0, 80).map(Number) : null,
          mix: Array.isArray(s.mix) ? s.mix.slice(0, 4).map((m) => [String(m[0]), Number(m[1]) || 0]) : null,
        },
        brightness: Math.min(1, Math.max(0, Number(body.brightness ?? 1))),
      };
      if (!timer) {
        since = performance.now();
        timer = setInterval(tick, FRAME_MS);
      }
      return { need };
    },
  };
}
