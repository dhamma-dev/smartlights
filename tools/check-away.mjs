// Checks running the lights from a laptop, away from the usual server (tools/away.mjs): packing a
// copy from one server, and then playing it to a controller found somewhere else.
//
//   node tools/check-away.mjs

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LIGHTS as N, ROOT, check, controller, finish, freePort, server, until, wait } from './server-stand.mjs';

const TOOL = path.join(ROOT, 'tools', 'away.mjs');

async function away() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'check-away-'));
  const c = await controller();
  const usual = await server({ env: c.env });
  const points = Array.from({ length: N }, (_, i) => [Math.sin(i), i / N, Math.cos(i)]);
  await usual.send('/api/views', { id: 'aaaaaa', name: 'Scan 1', count: N, aspect: 1, points: points.map(() => ({ x: 0.5, y: 0.5, seen: true })), solved: { points, sure: points.map(() => true) } });
  const [port, tls] = [await freePort(), await freePort()];
  const env = { ...process.env, ...c.env, AWAY_DIR: folder, PORT: port, TLS_PORT: tls };
  delete env.WLED;
  const run = (...args) => new Promise((done) => execFile(process.execPath, [TOOL, ...args], { env, timeout: 20000 }, (err, out, trouble) => done({ code: err ? err.code ?? 1 : 0, said: out + trouble })));

  check((await run()).code === 1, 'nothing is played before anything is packed');
  const packed = await run('pack', usual.base);
  const kept = JSON.parse(fs.readFileSync(path.join(folder, 'calibration.json'), 'utf8'));
  const key = JSON.parse(fs.readFileSync(path.join(folder, 'home.json'), 'utf8')).key;
  check(packed.code === 0 && kept.views[0].id === 'aaaaaa' && key === undefined, 'the scans and favourites are packed');
  await until(async () => (await usual.get('/api/health')).lights === 'on');
  const both = await run('--wled', '127.0.0.1');
  check(both.code === 1 && /already/.test(both.said), 'with the usual server playing the lights, this one keeps out of the way');

  await usual.stop();
  c.frames.length = 0;
  const child = spawn(process.execPath, [TOOL, '--wled', '127.0.0.1'], { env });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (d) => (said += d));
  const base = `http://localhost:${port}`;
  const up = await until(() => fetch(`${base}/api/health`).then((r) => r.ok, () => false), 15000);
  const layout = up ? await (await fetch(`${base}/api/layout`)).json() : {};
  const lit = await until(() => c.frames.length > 2, 5000);
  check(up && lit && layout.map?.id === 'aaaaaa', 'without it, the lights are found and played, by the same scan');
  await until(() => /On the phone, open {2}https:\/\/[\d.a-z]+:\d+\/new/.test(said));
  check(new RegExp(`https://[\\d.a-z]+:${tls}/new`).test(said), 'and what to open on the phone is said');
  child.kill('SIGTERM');
  await wait(800);
  check(!(await fetch(`${base}/api/health`).then(() => true, () => false)), 'stopping it stops the server');
  c.close();
  fs.rmSync(folder, { recursive: true, force: true });
}

await finish({ away });
