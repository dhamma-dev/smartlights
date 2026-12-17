// Output to real lights: sends each frame to one or more WLED controllers over the network.
//
// Uses DDP, a simple protocol WLED accepts on UDP port 4048 with no setup: a 10-byte header
// followed by raw RGB bytes. Each controller shows one run of consecutive lights.
//
// WLED goes back to its own effect about 2.5 seconds after frames stop arriving, so the last
// frame is sent again every second to hold a still picture.

import dgram from 'node:dgram';
import net from 'node:net';

const DDP_PORT = 4048;
const MAX_DATA = 1440; // bytes of colour per packet (480 lights), small enough to never be fragmented
const RESEND_MS = 1000;

// "192.168.1.50"                      one controller showing every light
// "192.168.1.50:300,192.168.1.51:200" the first 300 lights on one controller, the next 200 on another
// A controller without a number takes all the lights that are left.
export function parseTargets(spec) {
  const targets = [];
  let start = 0;
  for (const part of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [host, n] = part.split(':');
    const count = n === undefined ? Infinity : Number(n);
    if (!host || !(count > 0) || (count !== Infinity && !Number.isInteger(count))) {
      throw new Error(`WLED: cannot understand "${part}" (expected an address, or address:lights)`);
    }
    if (start === Infinity) throw new Error(`WLED: "${part}" comes after a controller that already takes all the lights`);
    targets.push({ host, start, count });
    start += count;
  }
  if (!targets.length) throw new Error('WLED: no controller address given');
  return targets;
}

// How many lights the listed controllers hold in total, or null if one of them is open-ended.
export function totalLights(targets) {
  const total = targets.reduce((sum, t) => sum + t.count, 0);
  return Number.isFinite(total) ? total : null;
}

// The packets that show `rgb` (3 bytes per light) on one controller.
// Only the last packet carries the "push" flag, so the controller updates all its lights at once.
export function ddpPackets(rgb, sequence) {
  const packets = [];
  for (let offset = 0; offset < rgb.length; offset += MAX_DATA) {
    const data = rgb.subarray(offset, offset + MAX_DATA);
    const last = offset + MAX_DATA >= rgb.length;
    const packet = Buffer.alloc(10 + data.length);
    packet[0] = 0x40 | (last ? 0x01 : 0); // protocol version 1, plus push
    packet[1] = sequence;
    packet[2] = 0x01; // RGB, 8 bits per colour
    packet[3] = 0x01; // default output
    packet.writeUInt32BE(offset, 4);
    packet.writeUInt16BE(data.length, 8);
    packet.set(data, 10);
    packets.push(packet);
  }
  return packets;
}

export function createWledOutput(spec, { port = DDP_PORT } = {}) {
  const targets = parseTargets(spec);
  const socket = dgram.createSocket('udp4');
  let sequence = 0;
  let current = null;
  let complained = false;
  let resting = false; // nothing is sent while the controllers are switched off

  const failed = (err) => {
    if (err && !complained) {
      complained = true;
      console.log(`WLED: could not send to a controller (${err.message})`);
    }
  };
  socket.on('error', failed);

  const flush = () => {
    if (!current || resting) return;
    sequence = (sequence % 15) + 1; // 1..15; 0 would mean "not numbered"
    for (const t of targets) {
      const rgb = current.subarray(t.start * 3, t.count === Infinity ? undefined : (t.start + t.count) * 3);
      for (const packet of ddpPackets(rgb, sequence)) socket.send(packet, port, t.host, failed);
    }
  };
  const timer = setInterval(flush, RESEND_MS);
  timer.unref();

  return {
    targets,
    send(frame) {
      current = frame;
      flush();
    },
    // Stop sending (the last frame is kept), and start again with it.
    rest() {
      resting = true;
    },
    wake() {
      resting = false;
      complained = false;
      flush();
    },
    close() {
      clearInterval(timer);
      socket.close();
    },
  };
}

// Asks a controller how its lights are set up: how many are on each of its outputs, in order.
// Returns a list such as [50, 50, 100], or null if the controller does not answer.
export async function readLayout(host, { timeout = 3000, port = 80 } = {}) {
  const ask = async (path) => {
    const res = await fetch(`http://${host}${port === 80 ? '' : `:${port}`}${path}`, { signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.json();
  };
  const whole = (n) => Number.isInteger(n) && n > 0;
  try {
    const outputs = (await ask('/json/cfg'))?.hw?.led?.ins;
    if (Array.isArray(outputs) && outputs.length) {
      const list = [...outputs].sort((a, b) => a.start - b.start).map((o) => o.len);
      if (list.every(whole)) return list;
    }
  } catch {}
  try {
    const n = (await ask('/json/info'))?.leds?.count;
    if (whole(n)) return [n];
  } catch {}
  return null;
}

// Is a controller switched on? The lightest way to find out: ring its web port and see if it picks
// up. No page is asked for, so a controller busy showing frames is not held up. Nothing answers
// for a controller with no power.
export function answers(host, { port = 80, timeout = 2500 } = {}) {
  return new Promise((done) => {
    const socket = net.connect({ host, port });
    const end = (yes) => {
      socket.destroy();
      done(yes);
    };
    socket.setTimeout(timeout, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
}
