// Analyze the Monza GLB: per-material stats and a top-down raster image.
// Usage: node tools/assets/analyze-track.mjs [path/to/track.glb]
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';

const SRC = process.argv[2] || 'assets/originals/monza/source/untitled.glb';
const OUT = 'tools/assets/out';
fs.mkdirSync(OUT, { recursive: true });

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(SRC);
const root = doc.getRoot();
const node = root.listNodes().find((n) => n.getMesh());
const M = node.getWorldMatrix(); // column-major 4x4

const xf = (p) => [
  M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12],
  M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13],
  M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14],
];

const stats = [];
const prims = node.getMesh().listPrimitives();
let gmin = [Infinity, Infinity, Infinity], gmax = [-Infinity, -Infinity, -Infinity];
const cache = [];
for (const [i, prim] of prims.entries()) {
  const pos = prim.getAttribute('POSITION');
  const idx = prim.getIndices();
  const n = pos.getCount();
  const world = new Float32Array(n * 3);
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  const v = [0, 0, 0];
  for (let k = 0; k < n; k++) {
    pos.getElement(k, v);
    const w = xf(v);
    world.set(w, k * 3);
    for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], w[a]); mx[a] = Math.max(mx[a], w[a]); }
  }
  const tris = idx ? idx.getCount() / 3 : n / 3;
  const mat = prim.getMaterial()?.getName() ?? '(none)';
  stats.push({ prim: i, material: mat, tris, verts: n, bboxMin: mn.map((x) => +x.toFixed(2)), bboxMax: mx.map((x) => +x.toFixed(2)) });
  cache.push({ world, idx: idx ? idx.getArray() : null, n, mat });
  for (let a = 0; a < 3; a++) { gmin[a] = Math.min(gmin[a], mn[a]); gmax[a] = Math.max(gmax[a], mx[a]); }
}
fs.writeFileSync(path.join(OUT, 'track-stats.json'), JSON.stringify({ gmin, gmax, stats }, null, 1));
for (const s of stats) console.log(String(s.prim).padStart(3), s.material.padEnd(28), String(s.tris).padStart(8), JSON.stringify(s.bboxMin), JSON.stringify(s.bboxMax));

// Top-down raster (world X → image x, world Z → image y)
// Optional: REGION="x0,x1,z0,z1" to zoom, ONLY=regex to filter materials, NAME=output basename
const RES = Number(process.env.RES || 2); // metres per pixel
if (process.env.REGION) {
  const [x0, x1, z0, z1] = process.env.REGION.split(',').map(Number);
  gmin = [x0, gmin[1], z0]; gmax = [x1, gmax[1], z1];
}
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
if (ONLY) for (let i = cache.length - 1; i >= 0; i--) if (!ONLY.test(cache[i].mat)) cache.splice(i, 1);
const W = Math.ceil((gmax[0] - gmin[0]) / RES) + 1;
const H = Math.ceil((gmax[2] - gmin[2]) / RES) + 1;
const img = Buffer.alloc(W * H * 3, 8);
const colorFor = (m) => {
  if (/^apsh-shader-norm|^apsh-shader-scuro/.test(m)) return [200, 200, 200];
  if (/^apsh-shader2/.test(m)) return [120, 120, 160];
  if (/asph-pitlane/.test(m)) return [90, 140, 220];
  if (/^groove/.test(m)) return [255, 60, 60];
  if (/curb/.test(m)) return [255, 200, 0];
  if (/whiteline/.test(m)) return [255, 255, 255];
  if (/tree|branch|bush|hedge|Bark/i.test(m)) return [40, 170, 60];
  if (/grass|grs/.test(m)) return [20, 70, 25];
  if (/sand/.test(m)) return [150, 120, 70];
  return [70, 50, 90];
};
const order = (m) => (/grass|grs/.test(m) ? 0 : /sand/.test(m) ? 1 : /tree|branch|bush|hedge|Bark/i.test(m) ? 2 : /apsh|asph/.test(m) ? 3 : /curb|whiteline/.test(m) ? 4 : /groove/.test(m) ? 5 : 1);
const sorted = [...cache].sort((a, b) => order(a.mat) - order(b.mat));
const toPx = (x, z) => [(x - gmin[0]) / RES, (z - gmin[2]) / RES];
for (const c of sorted) {
  const col = colorFor(c.mat);
  const triCount = c.idx ? c.idx.length / 3 : c.n / 3;
  for (let t = 0; t < triCount; t++) {
    const ia = c.idx ? c.idx[t * 3] : t * 3, ib = c.idx ? c.idx[t * 3 + 1] : t * 3 + 1, ic = c.idx ? c.idx[t * 3 + 2] : t * 3 + 2;
    const A = toPx(c.world[ia * 3], c.world[ia * 3 + 2]);
    const B = toPx(c.world[ib * 3], c.world[ib * 3 + 2]);
    const C = toPx(c.world[ic * 3], c.world[ic * 3 + 2]);
    const minX = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))), maxX = Math.min(W - 1, Math.ceil(Math.max(A[0], B[0], C[0])));
    const minY = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))), maxY = Math.min(H - 1, Math.ceil(Math.max(A[1], B[1], C[1])));
    const area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    if (Math.abs(area) < 1e-9) { const px = Math.round(A[0]), py = Math.round(A[1]); if (px >= 0 && py >= 0 && px < W && py < H) img.set(col, (py * W + px) * 3); continue; }
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((B[0] - px) * (C[1] - py) - (B[1] - py) * (C[0] - px)) / area;
      const w1 = ((C[0] - px) * (A[1] - py) - (C[1] - py) * (A[0] - px)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 >= -0.01 && w1 >= -0.01 && w2 >= -0.01) img.set(col, (y * W + x) * 3);
    }
  }
}
await sharp(img, { raw: { width: W, height: H, channels: 3 } }).png().toFile(path.join(OUT, (process.env.NAME || 'track-topdown') + '.png'));
console.log('image', W, 'x', H, 'res', RES, 'm/px', 'gmin', gmin, 'gmax', gmax);
