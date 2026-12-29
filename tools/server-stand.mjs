// Copies of the server with folders and ports of their own, and a stand-in for the lights' controller
// that notes every frame it is sent: what check-server.mjs and check-home.mjs try things out on.
// Nothing real is touched.

import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LIGHTS = 100;
let bad = 0;
export const check = (ok, what) => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'BAD '} ${what}`);
};
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(25)) if (await test()) return true;
  return false;
};
export const freePort = () => new Promise((done) => {
  const s = net.createServer().listen(0, () => {
    const { port } = s.address();
    s.close(() => done(port));
  });
});
export const b64 = (a) => Buffer.from(a.buffer ?? a).toString('base64');

// A stand-in for the controller: answers on its web port, and keeps the frames it is sent.
export async function controller() {
  const web = http.createServer((req, res) => res.end(JSON.stringify({ hw: { led: { ins: [{ start: 0, len: LIGHTS }] } }, leds: { count: LIGHTS } }))).listen(0);
  const udp = dgram.createSocket('udp4');
  const frames = [];
  udp.on('message', (m) => frames.push(m.subarray(10)));
  await new Promise((done) => udp.bind(0, '127.0.0.1', done));
  await until(() => web.listening);
  return { frames, env: { WLED: '127.0.0.1', WLED_PORT: udp.address().port, WLED_HTTP_PORT: web.address().port }, close: () => (web.close(), udp.close()) };
}

export const servers = [];
export async function server({ data = fs.mkdtempSync(path.join(os.tmpdir(), 'check-server-')), env = {} } = {}) {
  const [port, tls] = [await freePort(), await freePort()];
  const base = `http://localhost:${port}`;
  const s = { data, base, port, log: '', code: undefined, env };
  s.start = async () => {
    s.code = undefined;
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(WLED|LEDS|STRINGS|CAL_FILE|PLAY_FILE|KEEP_|CERT_)/.test(k)));
    s.child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...clean, DATA_DIR: data, PORT: port, TLS_PORT: tls, ...env } });
    for (const out of [s.child.stdout, s.child.stderr]) out.on('data', (d) => (s.log += d));
    s.child.on('exit', (code, signal) => (s.code = code ?? signal));
    if (!(await until(() => fetch(`${base}/api/config`).then(() => true, () => s.code !== undefined), 15000)) || s.code !== undefined) throw new Error(`the server did not start:\n${s.log}`);
  };
  s.stop = async (signal = 'SIGTERM') => {
    s.child.kill(signal);
    await until(() => s.code !== undefined);
  };
  s.get = async (url) => (await fetch(base + url)).json().catch(() => ({}));
  s.send = async (url, body, headers = {}, method = 'POST') => {
    const res = await fetch(base + url, { method, headers, body: body instanceof Uint8Array || typeof body === 'string' || body === undefined ? body : JSON.stringify(body) });
    return { status: res.status, said: await res.json().catch(() => null) };
  };
  // What the lights show now.
  s.frame = async () => {
    const stop = new AbortController();
    const reader = (await fetch(`${base}/api/events`, { signal: stop.signal })).body.getReader();
    let text = '';
    let m;
    while (!(m = /event: frame\ndata: "([^"]*)"/.exec(text))) text += Buffer.from((await reader.read()).value).toString();
    stop.abort();
    return Buffer.from(m[1], 'base64');
  };
  servers.push(s);
  await s.start();
  return s;
}


// Runs the parts of a check side by side (or only those named on the command line), clears up, and
// ends with 1 if anything was bad.
export async function finish(parts) {
  const only = process.argv.slice(2);
  for (const result of await Promise.allSettled(Object.entries(parts).filter(([name]) => !only.length || only.includes(name)).map(([, run]) => run()))) {
    if (result.status === 'rejected') check(false, result.reason.stack);
  }
  for (const s of servers) {
    if (s.code === undefined) await s.stop('SIGKILL');
    fs.rmSync(s.data, { recursive: true, force: true });
  }
  console.log(bad ? `${bad} BAD` : 'all ok');
  process.exit(bad ? 1 : 0);
}
