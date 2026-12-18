// Blink every light's own code, over and over, through a running smart-lights server:
//
//   node tools/blink-codes.mjs http://192.168.1.20:8080 [minutes] [log file]
//
// For filming the lights with something other than the phone app (a recorder that also logs where
// the camera was, say), so the film can be worked out afterwards. The pattern is the walk-around
// scan's own (public/scan.js): a round is all red, all blue, then each bit of every light's code
// as red-or-blue followed by its opposite. No light is ever dark, and the all-red, all-blue pair
// marks where each round begins, so a film can be read with no clock shared with this program.
//
// The rounds alternate between two brightnesses, since nothing here can see how the camera is
// taking them: whichever films better is the one to read.

import fs from 'node:fs';
import { codeword } from '../public/coded.js';
import { bitsFor } from '../public/scan.js';

const [server, minutes = '10', logFile] = process.argv.slice(2);
if (!server) {
  console.error('Usage: node tools/blink-codes.mjs <server, like http://192.168.1.20:8080> [minutes] [log file]');
  process.exit(1);
}
const base = server.replace(/\/+$/, '');
const HOLD = 130; // milliseconds each step is shown, as in a scan
const LEVELS = [0.18, 0.35]; // of full brightness, turn about by round
const CALM = [40, 26, 8]; // what the lights are left showing: a dim warm white

const { count } = await (await fetch(`${base}/api/config`)).json();
const bits = bitsFor(count);
const words = Array.from({ length: count }, (_, i) => codeword(i));
const paint = (isRed, level) => {
  const buf = new Uint8Array(count * 3);
  const value = Math.round(255 * level);
  for (let i = 0; i < count; i++) buf[i * 3 + (isRed(i) ? 0 : 2)] = value;
  return buf;
};
const round = (level) => {
  const steps = [paint(() => true, level), paint(() => false, level)];
  for (let bit = 0; bit < bits; bit++) {
    steps.push(paint((i) => (words[i] >> bit) & 1, level), paint((i) => !((words[i] >> bit) & 1), level));
  }
  return steps;
};

let n = 0;
async function send(buf) {
  const res = await fetch(`${base}/api/frame`, {
    method: 'POST',
    body: buf,
    headers: { 'X-Client': 'blink-codes', 'X-Take': '1', 'X-N': String(++n) },
  });
  if (!res.ok) throw new Error(`The server would not take a frame: ${res.status} ${await res.text()}`);
}

const log = { server: base, count, bits, hold: HOLD, levels: LEVELS, began: Date.now(), steps: [] };
const save = () => logFile && fs.writeFileSync(logFile, JSON.stringify(log));
let stopping = false;
async function finish() {
  if (stopping) return;
  stopping = true;
  const calm = new Uint8Array(count * 3);
  for (let i = 0; i < count; i++) calm.set(CALM, i * 3);
  await send(calm).catch(() => {});
  log.ended = Date.now();
  save();
  console.log(`Stopped after ${log.steps.length} steps (${Math.floor(log.steps.length / (2 + 2 * bits))} whole rounds). The lights are left a dim warm white.`);
  process.exit(0);
}
process.on('SIGINT', finish);
process.on('SIGTERM', finish);

console.log(`${count} lights, ${bits} bits: a round is ${2 + 2 * bits} steps of ${HOLD} ms (${((2 + 2 * bits) * HOLD / 1000).toFixed(1)} s). Blinking for ${minutes} minutes.`);
const until = Date.now() + Number(minutes) * 60000;
let due = performance.now();
for (let r = 0; Date.now() < until && !stopping; r++) {
  const steps = round(LEVELS[r % LEVELS.length]);
  for (let s = 0; s < steps.length && !stopping; s++) {
    const wait = due - performance.now();
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    const sent = Date.now();
    await send(steps[s]);
    // [round, step, when sent, how long the server took to answer]
    log.steps.push([r, s, sent, Date.now() - sent]);
    due = Math.max(due + HOLD, performance.now() + HOLD * 0.5); // keep time, but never bunch steps up after a stall
  }
  if (r % 20 === 19) save();
}
await finish();
