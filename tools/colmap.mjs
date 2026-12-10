// Turn a capture of the room (captures/<id>, made by the app's "Capture room") into the layout
// COLMAP and the original Gaussian-splat trainers read: <capture>/sparse/0/{cameras,images,points3D}.txt
//
//   node tools/colmap.mjs captures/<id>
//
// The capture's transforms.json already suits nerfstudio and Brush as it is; this is for the rest.
// Not yet proven: COLMAP 4.2's point_triangulator refused this export (it now also wants its
// rig and frame tables), so treat this file as a starting point.
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('Which capture? node tools/colmap.mjs captures/<id>');
const t = JSON.parse(fs.readFileSync(path.join(dir, 'transforms.json'), 'utf8'));
const out = path.join(dir, 'sparse', '0');
fs.mkdirSync(out, { recursive: true });

fs.writeFileSync(path.join(out, 'cameras.txt'), `1 PINHOLE ${t.w} ${t.h} ${t.fl_x} ${t.fl_y} ${t.cx} ${t.cy}\n`);
const frames = [...t.frames].sort((a, b) => a.file_path.localeCompare(b.file_path));
const lines = frames.map((f, k) => {
  const M = f.transform_matrix; // camera to world, camera looking down its -z with y up
  // World to camera, camera looking down +z with y down.
  const R = [[M[0][0], M[1][0], M[2][0]], [-M[0][1], -M[1][1], -M[2][1]], [-M[0][2], -M[1][2], -M[2][2]]];
  const C = [M[0][3], M[1][3], M[2][3]];
  const T = R.map((r) => -(r[0] * C[0] + r[1] * C[1] + r[2] * C[2]));
  const w = Math.sqrt(Math.max(0, 1 + R[0][0] + R[1][1] + R[2][2])) / 2;
  let q;
  if (w > 1e-4) q = [w, (R[2][1] - R[1][2]) / (4 * w), (R[0][2] - R[2][0]) / (4 * w), (R[1][0] - R[0][1]) / (4 * w)];
  else {
    // Turned half-way round: take the largest of the other three.
    const x = Math.sqrt(Math.max(0, 1 + R[0][0] - R[1][1] - R[2][2])) / 2;
    const y = Math.sqrt(Math.max(0, 1 - R[0][0] + R[1][1] - R[2][2])) / 2;
    const z = Math.sqrt(Math.max(0, 1 - R[0][0] - R[1][1] + R[2][2])) / 2;
    q = x >= y && x >= z ? [(R[2][1] - R[1][2]) / (4 * x), x, (R[0][1] + R[1][0]) / (4 * x), (R[0][2] + R[2][0]) / (4 * x)]
      : y >= z ? [(R[0][2] - R[2][0]) / (4 * y), (R[0][1] + R[1][0]) / (4 * y), y, (R[1][2] + R[2][1]) / (4 * y)]
        : [(R[1][0] - R[0][1]) / (4 * z), (R[0][2] + R[2][0]) / (4 * z), (R[1][2] + R[2][1]) / (4 * z), z];
  }
  return `${k + 1} ${q.join(' ')} ${T.join(' ')} 1 ${path.basename(f.file_path)}\n`; // then an empty line: no points yet
});
fs.writeFileSync(path.join(out, 'images.txt'), lines.join('\n') + '\n');
fs.writeFileSync(path.join(out, 'points3D.txt'), '');
console.log(`${frames.length} photographs written to ${out}`);
