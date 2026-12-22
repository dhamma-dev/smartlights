// Listening to music. The phone hears it and sends the server a few numbers, thirty times a second:
// how loud, how much bass, whether a beat has landed. The server makes the pictures, so the lights
// stay even whatever the Wi-Fi does. Listening goes on while other screens are looked at, and ends
// with the page.

import { createAudio } from '../audio.js';
import { link } from './link.js';
import { toast } from './ui.js';

const audio = createAudio();
export const music = { on: false, trouble: null, quiet: false, bands: audio.state.bands };
let awake = null;
let hit = false;
let going = 0;
let heardAt = 0;
let timer = null;

// What music tiles move to while nobody is listening: a made-up beat.
const demo = createAudio();
Object.assign(demo.state, { on: true, mode: 'demo' });
let demoAt = -1;
export function pretend(now) {
  if (music.on) return audio.state;
  if (now !== demoAt) demo.read((demoAt = now));
  return demo.state;
}

function step() {
  const now = performance.now();
  const s = audio.read(now);
  hit ||= s.hit;
  if (s.level > 0.05) heardAt = now;
  music.quiet = now - heardAt > 4000;
  if (going > 1) return; // (the network is behind: the newest numbers will do)
  going++;
  const b = Uint8Array.from([s.level, s.bass, s.mid, s.treble, s.beat, hit ? 1 : 0, ...s.bands].map((v) => Math.max(0, Math.min(255, Math.round(v * 255)))));
  hit = false;
  fetch('/api/heard', { method: 'POST', headers: link.headers, body: b }).then((res) => {
    if (res.status === 409 && music.on) hush(true); // (another phone listens now, or the lights were turned off)
  }).catch(() => {}).finally(() => going--);
}

// look: a music pattern to show it with, or null for the pattern that is playing to move to the beat.
export async function listen(look) {
  music.trouble = null;
  if (!music.on) {
    if (!window.isSecureContext) {
      music.trouble = 'A phone only lends its microphone to a page with a secure address, one that begins with https. Open the lights at that address, and try again.';
      return false;
    }
    const mode = await audio.start();
    if (mode !== 'mic') {
      audio.stop();
      music.trouble = 'The microphone was not allowed. Allow it for this page in the browser’s settings (on an iPhone: the button beside the address, then Website Settings), and try again.';
      return false;
    }
    music.on = true;
    heardAt = performance.now();
    awake = await navigator.wakeLock?.request('screen').catch(() => null);
  }
  try {
    await link.do('listen', { look });
  } catch {
    hush(true);
    return false;
  }
  clearInterval(timer);
  timer = setInterval(step, 33);
  return true;
}

export function hush(told) {
  if (!music.on) return;
  music.on = false;
  clearInterval(timer);
  audio.stop();
  awake?.release().catch(() => {});
  awake = null;
  if (!told) link.do('hush').catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  // A phone lets go of the microphone when it sleeps, and the lights go back to what they were playing.
  if (document.hidden && music.on) {
    hush();
    toast('Stopped listening while the page was away.');
  }
});
