// Listening to music: turns the microphone's sound into a few numbers the effects can use.
//
//   level   overall loudness, 0..1
//   bass, mid, treble   loudness of the low, middle and high notes, 0..1
//   bands   16 slices from low to high, 0..1 each
//   hit     true on the frame a beat lands
//   beat    jumps to 1 on a beat, then dies away
//
// Loudness is measured against the loudest the room has been lately, so it works whether the
// music is quiet or loud. If the microphone cannot be used, a built-in drum beat stands in.

const BANDS = 16;

export function createAudio() {
  const out = { on: false, mode: 'off', level: 0, bass: 0, mid: 0, treble: 0, beat: 0, hit: false, bands: new Float32Array(BANDS) };
  let context = null;
  let analyser = null;
  let stream = null;
  let bins = null;
  let edges = null; // which frequency bins each band covers
  let loudest = 0.2;
  let usual = 0; // the bass's running average, to spot beats against
  let lastHit = 0;
  let last = null;
  let lastKick = -1;

  const mean = (from, to) => {
    let sum = 0;
    for (let b = from; b < to; b++) sum += out.bands[b];
    return sum / (to - from);
  };

  return {
    state: out,
    // Returns 'mic', or 'demo' if the microphone could not be used.
    async start() {
      this.stop();
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
        context = new (window.AudioContext || window.webkitAudioContext)();
        await context.resume();
        analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.55;
        context.createMediaStreamSource(stream).connect(analyser);
        bins = new Uint8Array(analyser.frequencyBinCount);
        // Bands spaced evenly by pitch, 40 Hz to 12 kHz.
        const perBin = context.sampleRate / analyser.fftSize;
        edges = Array.from({ length: BANDS + 1 }, (_, b) => {
          const hz = 40 * (12000 / 40) ** (b / BANDS);
          return Math.min(bins.length - 1, Math.max(1, Math.round(hz / perBin)));
        });
        for (let b = 1; b <= BANDS; b++) edges[b] = Math.max(edges[b], edges[b - 1] + 1);
        out.mode = 'mic';
      } catch {
        this.stop();
        out.mode = 'demo';
      }
      out.on = true;
      return out.mode;
    },
    stop() {
      stream?.getTracks().forEach((t) => t.stop());
      context?.close().catch(() => {});
      stream = context = analyser = null;
      Object.assign(out, { on: false, mode: 'off', level: 0, bass: 0, mid: 0, treble: 0, beat: 0, hit: false });
      out.bands.fill(0);
    },
    // Call once a frame. now: milliseconds.
    read(now) {
      if (!out.on) return out;
      const dt = last === null ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      out.hit = false;
      if (out.mode === 'mic') {
        analyser.getByteFrequencyData(bins);
        let top = 0;
        const raw = new Float32Array(BANDS);
        for (let b = 0; b < BANDS; b++) {
          let sum = 0;
          for (let k = edges[b]; k < edges[b + 1]; k++) sum += bins[k];
          raw[b] = sum / (edges[b + 1] - edges[b]) / 255;
          top = Math.max(top, raw[b]);
        }
        loudest = Math.max(top, loudest - 0.04 * dt, 0.12);
        for (let b = 0; b < BANDS; b++) out.bands[b] = Math.min(1, raw[b] / loudest);
        const bass = mean(0, 3);
        if (bass > usual * 1.3 + 0.06 && bass > 0.25 && t - lastHit > 0.22) {
          out.hit = true;
          lastHit = t;
        }
        usual += (bass - usual) * Math.min(1, dt * 2.5);
      } else {
        // The stand-in: a kick drum twice a second, hi-hats between, and a wandering tune.
        const kick = (t * 2) % 1;
        const hat = (t * 4 + 0.5) % 1;
        for (let b = 0; b < BANDS; b++) {
          let v = 0.12 + 0.1 * Math.sin(t * 1.7 + b);
          if (b < 3) v += Math.exp(-kick * 7);
          else if (b > 10) v += 0.7 * Math.exp(-hat * 12);
          else v += 0.55 * Math.max(0, Math.sin(t * (0.9 + b * 0.23) + b * 2)) ** 2;
          out.bands[b] = Math.min(1, Math.max(0, v));
        }
        if (Math.floor(t * 2) !== lastKick) {
          lastKick = Math.floor(t * 2);
          out.hit = true;
        }
      }
      out.bass = mean(0, 3);
      out.mid = mean(3, 10);
      out.treble = mean(10, BANDS);
      out.level = Math.max(out.bass, mean(0, BANDS) * 1.6 > 1 ? 1 : mean(0, BANDS) * 1.6);
      out.beat = out.hit ? 1 : out.beat * Math.exp(-5 * dt);
      return out;
    },
  };
}
