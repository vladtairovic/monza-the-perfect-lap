// Extracts the racing line of Monza from the supplied 3D model.
//
// Method (documented in docs/ASSET_INVENTORY.md):
//  1. Rasterise, top-down at RES m/px, the "groove" materials (the rubbered racing-line decals of the
//     original track) into a mask, and the drivable surface (asphalt + kerbs + groove + lines) into a
//     mask + height map.
//  2. Track the groove band with a look-ahead arc tracker starting at the start/finish gantry,
//     always following the band centre closest to the current heading.
//  3. Resample by arc length, smooth (periodic Gaussian), compute heading, signed curvature,
//     elevation, track-edge distances, then detect corners.
// Output: public/data/track/monza-line.json (contract: AGENTS.md §4.1) + debug PNG.
//
// Usage: node --max-old-space-size=8192 tools/assets/extract-racing-line.mjs [track.glb]
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';

const SRC = process.argv[2] || 'assets/originals/monza/source/untitled.glb';
const OUT_JSON = 'public/data/track/monza-line.json';
const OUT_DEBUG = 'tools/assets/out';
fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.mkdirSync(OUT_DEBUG, { recursive: true });

const RES = 0.5; // m per pixel
const X0 = -320, X1 = 1130, Z0 = -1350, Z1 = 1020;
const W = Math.ceil((X1 - X0) / RES), H = Math.ceil((Z1 - Z0) / RES);

// Start/finish gantry (material "lights.005" in the original model, ~8 m above the main straight).
const SF = { x: -175.6, z: 65.5 };
const SF_HEADING = Math.PI; // travelling towards -Z on the main straight (towards the Rettifilo)

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(SRC);
const node = doc.getRoot().listNodes().find((n) => n.getMesh());
const M = node.getWorldMatrix();
const xf = (p, o) => {
  o[0] = M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12];
  o[1] = M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13];
  o[2] = M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14];
  return o;
};

const groove = new Uint8Array(W * H);
const surface = new Uint8Array(W * H);
const height = new Float32Array(W * H).fill(NaN);

const isGroove = (m) => /^groove/.test(m);
const isSurface = (m) => /^apsh-shader-norm|^apsh-shader-scuro|^curb|^groove|^whiteline/.test(m);

function rasterTri(A, B, C, cb) {
  const ax = (A[0] - X0) / RES, ay = (A[2] - Z0) / RES;
  const bx = (B[0] - X0) / RES, by = (B[2] - Z0) / RES;
  const cx = (C[0] - X0) / RES, cy = (C[2] - Z0) / RES;
  const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
  const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (Math.abs(area) < 1e-9) return;
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    const px = x + 0.5, py = y + 0.5;
    const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
    const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
    const w2 = 1 - w0 - w1;
    if (w0 >= -0.02 && w1 >= -0.02 && w2 >= -0.02) cb(y * W + x, w0 * A[1] + w1 * B[1] + w2 * C[1]);
  }
}

const tmpIn = [0, 0, 0];
for (const prim of node.getMesh().listPrimitives()) {
  const mat = prim.getMaterial()?.getName() ?? '';
  const g = isGroove(mat), s = isSurface(mat);
  if (!g && !s) continue;
  const pos = prim.getAttribute('POSITION');
  const n = pos.getCount();
  const world = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) { pos.getElement(k, tmpIn); const o = xf(tmpIn, [0, 0, 0]); world[k * 3] = o[0]; world[k * 3 + 1] = o[1]; world[k * 3 + 2] = o[2]; }
  const idx = prim.getIndices()?.getArray();
  const tc = idx ? idx.length / 3 : n / 3;
  const V = (i) => [world[i * 3], world[i * 3 + 1], world[i * 3 + 2]];
  for (let t = 0; t < tc; t++) {
    const a = idx ? idx[t * 3] : t * 3, b = idx ? idx[t * 3 + 1] : t * 3 + 1, c = idx ? idx[t * 3 + 2] : t * 3 + 2;
    rasterTri(V(a), V(b), V(c), (p, yy) => {
      if (g) groove[p] = 1;
      if (s) { surface[p] = 1; if (!(height[p] >= yy)) height[p] = yy; }
    });
  }
}
console.log('raster done', W, 'x', H);

// Morphological closing on the groove mask (radius 2 px = 1 m) to bridge decal seams.
function dilate(src, r) {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!src[y * W + x]) continue;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H && dx * dx + dy * dy <= r * r) out[yy * W + xx] = 1;
    }
  }
  return out;
}
function erode(src, r) {
  const inv = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i++) inv[i] = src[i] ? 0 : 1;
  const d = dilate(inv, r);
  for (let i = 0; i < d.length; i++) d[i] = d[i] ? 0 : 1;
  return d;
}
const grooveC = erode(dilate(groove, 2), 2);

const at = (mask, x, z) => {
  const px = Math.floor((x - X0) / RES), py = Math.floor((z - Z0) / RES);
  if (px < 0 || py < 0 || px >= W || py >= H) return 0;
  return mask[py * W + px];
};

// Least-cost path tracker (replaces the look-ahead arc tracker).
// Waypoints (world x, z) in driving order fix the topology; the path between them follows the
// ridge of the groove band (cost lowest at the band centre), may bridge decal gaps over asphalt
// (expensive) and can never leave the drivable surface.
const WAYPOINTS = [
  [-165, -33], [-128, -432], [-101, -790], [-38, -976], [319, -1126], [519, -1137],
  [800, -1237], [1015, -1235], [1035, -1100], [1030, -950], [607.8, -683], [349.8, -456],
  [105, -5], [70, 350], [-30, 888], [-190, 800], [-200, 450],
];

// chamfer distance transform (inside groove band), in pixels
function distanceTransform(mask) {
  const INF = 1e9, d = new Float32Array(W * H);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? INF : 0;
  const a = 1, b = Math.SQRT2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!d[i]) continue;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + a);
    if (y > 0) { v = Math.min(v, d[i - W] + a); if (x > 0) v = Math.min(v, d[i - W - 1] + b); if (x < W - 1) v = Math.min(v, d[i - W + 1] + b); }
    d[i] = v;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; if (!d[i]) continue;
    let v = d[i];
    if (x < W - 1) v = Math.min(v, d[i + 1] + a);
    if (y < H - 1) { v = Math.min(v, d[i + W] + a); if (x < W - 1) v = Math.min(v, d[i + W + 1] + b); if (x > 0) v = Math.min(v, d[i + W - 1] + b); }
    d[i] = v;
  }
  return d;
}

class MinHeap {
  constructor() { this.k = []; this.v = []; }
  push(key, val) { const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val); while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; } k[i] = key; v[i] = val; }
  pop() { const k = this.k, v = this.v; const topV = v[0], topK = k[0]; const lk = k.pop(), lv = v.pop(); if (k.length) { let i = 0; const n = k.length; while (true) { let l = 2 * i + 1, r = l + 1, m = i; let mk = lk; if (l < n && k[l] < mk) { m = l; mk = k[l]; } if (r < n && k[r] < mk) { m = r; } if (m === i) break; k[i] = k[m]; v[i] = v[m]; i = m; } k[i] = lk; v[i] = lv; } return [topK, topV]; }
  get size() { return this.k.length; }
}

function track() {
  const dt = distanceTransform(grooveC);
  const cost = new Float32Array(W * H);
  for (let i = 0; i < cost.length; i++) {
    if (grooveC[i]) cost[i] = 1 + 6 / (1 + dt[i] * dt[i]);
    else if (surface[i]) cost[i] = 30;
    else cost[i] = Infinity;
  }
  const toPx = ([x, z]) => [Math.floor((x - X0) / RES), Math.floor((z - Z0) / RES)];
  // snap waypoints to the band ridge within 30 m
  const snapped = WAYPOINTS.map((wp) => {
    const [px, py] = toPx(wp); let best = null, bd = -1;
    const R = Math.round(30 / RES);
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const xx = px + dx, yy = py + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      const score = dt[yy * W + xx] - Math.hypot(dx, dy) * 0.05;
      if (dt[yy * W + xx] > 0 && score > bd) { bd = score; best = [xx, yy]; }
    }
    if (!best) throw new Error('waypoint not near groove: ' + wp);
    return best;
  });
  const path = [];
  const dist = new Float64Array(W * H);
  const prev = new Int32Array(W * H);
  const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  for (let w = 0; w < snapped.length; w++) {
    const [sx, sy] = snapped[w], [ex, ey] = snapped[(w + 1) % snapped.length];
    const m = Math.round(150 / RES);
    const bx0 = Math.max(0, Math.min(sx, ex) - m), bx1 = Math.min(W - 1, Math.max(sx, ex) + m);
    const by0 = Math.max(0, Math.min(sy, ey) - m), by1 = Math.min(H - 1, Math.max(sy, ey) + m);
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) { dist[y * W + x] = Infinity; prev[y * W + x] = -1; }
    const s = sy * W + sx, e = ey * W + ex;
    dist[s] = 0; const heap = new MinHeap(); heap.push(0, s);
    while (heap.size) {
      const [d, i] = heap.pop();
      if (d > dist[i]) continue;
      if (i === e) break;
      const x = i % W, y = (i / W) | 0;
      for (const [dx, dy, len] of NB) {
        const xx = x + dx, yy = y + dy;
        if (xx < bx0 || yy < by0 || xx > bx1 || yy > by1) continue;
        const j = yy * W + xx; const c = cost[j]; if (c === Infinity) continue;
        const nd = d + c * len;
        if (nd < dist[j]) { dist[j] = nd; prev[j] = i; heap.push(nd, j); }
      }
    }
    if (dist[e] === Infinity) throw new Error('no path between waypoints ' + w + ' and ' + (w + 1));
    const seg = []; for (let i = e; i !== s; i = prev[i]) seg.push(i); seg.push(s); seg.reverse();
    if (path.length) seg.shift();
    for (const i of seg) path.push(i);
  }
  path.pop(); // last equals first
  const pts = path.map((i) => [X0 + ((i % W) + 0.5) * RES, Z0 + (((i / W) | 0) + 0.5) * RES]);
  // decimate the 8-connected staircase before smoothing
  const dec = pts.filter((_, k) => k % 3 === 0);
  let len = 0; for (let k = 1; k < dec.length; k++) len += Math.hypot(dec[k][0] - dec[k - 1][0], dec[k][1] - dec[k - 1][1]);
  const offGroove = path.filter((i) => !grooveC[i]).length * RES;
  return { pts: dec, dist: len, fallbackSteps: Math.round(offGroove) };
}

if(process.env.QUERY){for(const zq of process.env.QUERY.split(",").map(Number)){const py=Math.floor((zq-Z0)/RES);const runs=[];let c=null;for(let x=0;x<W;x++){const on=grooveC[py*W+x];if(on&&!c)c=[x,x];else if(on)c[1]=x;else if(c){runs.push(c);c=null;}}console.log("z",zq,runs.map(r=>((X0+(r[0]+r[1])/2*RES)).toFixed(1)+"(w"+((r[1]-r[0])*RES).toFixed(1)+")").join(" "));}process.exit(0);}
const tr = track();
if (process.env.DEBUG_TRACK) { for (let k = 0; k < tr.pts.length; k += 200) console.log("trk", k, tr.pts[k][0].toFixed(1), tr.pts[k][1].toFixed(1)); }
console.log('tracked length', tr.dist.toFixed(1), 'points', tr.pts.length, 'off-groove metres', tr.fallbackSteps);

// Close the loop, resample uniformly
function resample(pts, ds) {
  const P = [...pts, pts[0]];
  const cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const L = cum[cum.length - 1];
  const N = Math.round(L / ds);
  const out = [];
  let j = 0;
  for (let k = 0; k < N; k++) {
    const s = (k * L) / N;
    while (cum[j + 1] < s) j++;
    const t = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    out.push([P[j][0] + t * (P[j + 1][0] - P[j][0]), P[j][1] + t * (P[j + 1][1] - P[j][1])]);
  }
  return { out, L };
}
function gaussPeriodic(arr, sigmaSamples) {
  const n = arr.length, r = Math.ceil(sigmaSamples * 3);
  const w = []; let ws = 0;
  for (let k = -r; k <= r; k++) { const v = Math.exp(-(k * k) / (2 * sigmaSamples * sigmaSamples)); w.push(v); ws += v; }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) { let acc = 0; for (let k = -r; k <= r; k++) acc += arr[(i + k + n) % n] * w[k + r]; out[i] = acc / ws; }
  return out;
}

let { out: fine } = resample(tr.pts, 0.5);
let fx = gaussPeriodic(fine.map((p) => p[0]), 6); // σ = 3 m
let fz = gaussPeriodic(fine.map((p) => p[1]), 6);
// second pass resample to remove step artefacts after smoothing
const smoothPts = Array.from(fx, (x, i) => [x, fz[i]]);
const DS = 2.0;
let { out: line, L } = resample(smoothPts, DS);

// rotate so index 0 is closest to the S/F gantry
let best = 0, bd = Infinity;
line.forEach((p, i) => { const d = Math.hypot(p[0] - SF.x, p[1] - SF.z); if (d < bd) { bd = d; best = i; } });
line = [...line.slice(best), ...line.slice(0, best)];
const N = line.length;
const ds = L / N;

// heading & curvature
const heading = new Float64Array(N);
for (let i = 0; i < N; i++) {
  const a = line[(i - 1 + N) % N], b = line[(i + 1) % N];
  heading[i] = Math.atan2(b[0] - a[0], b[1] - a[1]);
}
const unwrapped = new Float64Array(N); unwrapped[0] = heading[0];
for (let i = 1; i < N; i++) { let d = heading[i] - heading[i - 1]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; unwrapped[i] = unwrapped[i - 1] + d; }
let totalTurn = 0;
const kRaw = new Float64Array(N);
for (let i = 0; i < N; i++) {
  let d = heading[(i + 1) % N] - heading[(i - 1 + N) % N];
  while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
  kRaw[i] = d / (2 * ds);
  totalTurn += kRaw[i] * ds;
}
const kappa = gaussPeriodic(Array.from(kRaw), 2.0); // σ = 4 m

// elevation from the drivable-surface height map (neighbourhood search), smoothed
const yRaw = line.map(([x, z]) => {
  const px = Math.floor((x - X0) / RES), py = Math.floor((z - Z0) / RES);
  for (let r = 0; r < 12; r++) {
    let acc = 0, c = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = px + dx, yy = py + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      const h = height[yy * W + xx];
      if (h === h) { acc += h; c++; }
    }
    if (c) return acc / c;
  }
  return NaN;
});
const yFill = yRaw.map((v, i) => (v === v ? v : yRaw.find((u) => u === u)));
const ySm = gaussPeriodic(yFill, 5); // σ = 10 m

// track-edge distances (left/right of travel direction) on the drivable surface
const wL = new Float64Array(N), wR = new Float64Array(N);
for (let i = 0; i < N; i++) {
  const th = heading[i];
  const lx = Math.cos(th), lz = -Math.sin(th); // left normal: rotate forward (sin,cos) by +90° about Y → (cos, -sin)
  for (const [arr, sign] of [[wL, 1], [wR, -1]]) {
    let d = 0;
    for (; d < 25; d += 0.25) if (!at(surface, line[i][0] + sign * lx * d, line[i][1] + sign * lz * d)) break;
    arr[i] = d;
  }
}

// corners: contiguous zones of |kappa| > 1/450 m^-1, split at sign changes
const KTH = 1 / 450;
const zones = [];
let cur = null;
for (let i = 0; i < N; i++) {
  const k = kappa[i];
  const on = Math.abs(k) > KTH;
  const sg = Math.sign(k);
  if (on && (!cur || cur.sign !== sg)) { if (cur) zones.push(cur); cur = { i0: i, i1: i, sign: sg, peak: i }; }
  else if (on) { cur.i1 = i; if (Math.abs(k) > Math.abs(kappa[cur.peak])) cur.peak = i; }
  else if (cur) { zones.push(cur); cur = null; }
}
if (cur) zones.push(cur);
const zoneInfo = zones.filter((z) => (z.i1 - z.i0) * ds > 8).map((z) => ({
  sStart: +(z.i0 * ds).toFixed(1), sApex: +(z.peak * ds).toFixed(1), sEnd: +(z.i1 * ds).toFixed(1),
  minRadius: +(1 / Math.abs(kappa[z.peak])).toFixed(1), direction: z.sign > 0 ? 'left' : 'right',
  turn: +((z.i1 - z.i0) * ds * Math.abs(kappa[z.peak])).toFixed(2),
}));
console.log('length', L.toFixed(1), 'm  samples', N, 'ds', ds.toFixed(3), 'total turning (deg)', (totalTurn * 180 / Math.PI).toFixed(1), 'S/F snap dist', bd.toFixed(2));
console.log('zones (|kappa| > 1/450):');
for (const z of zoneInfo) console.log(`  s ${String(z.sStart).padStart(7)}..${String(z.sEnd).padStart(7)} apex ${String(z.sApex).padStart(7)}  Rmin ${String(z.minRadius).padStart(6)} m  ${z.direction}`);
console.log('elevation range', Math.min(...ySm).toFixed(2), Math.max(...ySm).toFixed(2));
console.log('width L/R mean', (wL.reduce((a, b) => a + b) / N).toFixed(2), (wR.reduce((a, b) => a + b) / N).toFixed(2));

fs.writeFileSync('tools/assets/out/racing-line-raw.json', JSON.stringify({
  L, ds, N, zones: zoneInfo,
  x: line.map((p) => +p[0].toFixed(3)), z: line.map((p) => +p[1].toFixed(3)), y: Array.from(ySm, (v) => +v.toFixed(3)),
  heading: Array.from(heading, (v) => +v.toFixed(5)), kappa: Array.from(kappa, (v) => +v.toFixed(6)),
  wL: Array.from(wL, (v) => +v.toFixed(2)), wR: Array.from(wR, (v) => +v.toFixed(2)),
}));

// debug image: surface grey, groove red, extracted line cyan, corners yellow
const DW = Math.floor(W / 2), DH = Math.floor(H / 2);
const img = Buffer.alloc(DW * DH * 3, 10);
for (let y = 0; y < DH; y++) for (let x = 0; x < DW; x++) {
  const p = (y * 2) * W + x * 2;
  const o = (y * DW + x) * 3;
  if (grooveC[p]) { img[o] = 150; img[o + 1] = 40; img[o + 2] = 40; }
  else if (surface[p]) { img[o] = 70; img[o + 1] = 70; img[o + 2] = 70; }
}
const plot = (x, z, c, r = 1) => {
  const px = Math.floor((x - X0) / RES / 2), py = Math.floor((z - Z0) / RES / 2);
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const xx = px + dx, yy = py + dy;
    if (xx >= 0 && yy >= 0 && xx < DW && yy < DH) img.set(c, (yy * DW + xx) * 3);
  }
};
line.forEach((p) => plot(p[0], p[1], [0, 220, 255], 0));
for (const z of zoneInfo) { const i = Math.round(z.sApex / ds); plot(line[i][0], line[i][1], [255, 220, 0], 4); }
plot(line[0][0], line[0][1], [0, 255, 0], 6);
await sharp(img, { raw: { width: DW, height: DH, channels: 3 } }).png().toFile(path.join(OUT_DEBUG, 'racing-line-debug.png'));
console.log('debug image written');

// ---------------------------------------------------------------------------------------------
// Named corners: merge same-direction curvature zones separated by < 120 m, keep corners whose
// total turning |∫κ ds| ≥ 20°, then name them in driving order (F1 numbering T1–T11).
const NAMES = [
  ['T1', 'Variante del Rettifilo (1ª)'], ['T2', 'Variante del Rettifilo (2ª)'], ['T3', 'Curva Biassono (Curva Grande)'],
  ['T4', 'Variante della Roggia (1ª)'], ['T5', 'Variante della Roggia (2ª)'], ['T6', 'Lesmo 1'], ['T7', 'Lesmo 2'],
  ['T8', 'Variante Ascari (1ª)'], ['T9', 'Variante Ascari (2ª)'], ['T10', 'Variante Ascari (3ª)'], ['T11', 'Curva Alboreto (Parabolica)'],
];
const merged = [];
for (const z of zoneInfo) {
  const last = merged[merged.length - 1];
  if (last && last.direction === z.direction && z.sStart - last.sEnd < 120) { last.sEnd = z.sEnd; last.parts.push(z); }
  else merged.push({ sStart: z.sStart, sEnd: z.sEnd, direction: z.direction, parts: [z] });
}
for (const c of merged) {
  const i0 = Math.round(c.sStart / ds), i1 = Math.round(c.sEnd / ds);
  let turn = 0, peak = i0;
  for (let i = i0; i <= i1; i++) { turn += kappa[i % N] * ds; if (Math.abs(kappa[i % N]) > Math.abs(kappa[peak % N])) peak = i; }
  c.turnDeg = +(turn * 180 / Math.PI).toFixed(1);
  c.sApex = +(peak * ds).toFixed(1);
  c.minRadius = +(1 / Math.abs(kappa[peak % N])).toFixed(1);
  delete c.parts;
}
const majors = merged.filter((c) => Math.abs(c.turnDeg) >= 20);
const kinks = merged.filter((c) => Math.abs(c.turnDeg) < 20);
console.log('merged corners (|turn| >= 20 deg):', majors.length);
majors.forEach((c, k) => console.log('  ', NAMES[k]?.[0] ?? '?', c.direction.padEnd(5), 's', c.sStart, '..', c.sEnd, 'apex', c.sApex, 'Rmin', c.minRadius, 'turn', c.turnDeg));
if (majors.length !== NAMES.length) console.warn('WARNING: expected', NAMES.length, 'corners, found', majors.length, '— names not assigned');
const corners = majors.length === NAMES.length
  ? majors.map((c, k) => ({ id: NAMES[k][0], name: NAMES[k][1], ...c }))
  : majors.map((c, k) => ({ id: 'C' + (k + 1), name: 'Curva ' + (k + 1), ...c }));
const serraglio = kinks.find((c) => c.direction === 'left' && c.sApex > 2700 && c.sApex < 3200);
if (serraglio) corners.push({ id: 'K1', name: 'Curva del Serraglio (kink)', ...serraglio });

const r = (a, d) => Array.from(a, (v) => +v.toFixed(d));
const out = {
  status: 'model',
  source: 'Extraído do modelo 3D fornecido (autodromo-nazionale-monza-circuit-2020-layout): faixa de borracha (materiais groove*) rastreada por caminho de custo mínimo; ver tools/assets/extract-racing-line.mjs',
  generatedAt: new Date().toISOString().slice(0, 10),
  ds: +ds.toFixed(5),
  length: +L.toFixed(2),
  officialLength: 5793,
  lengthDifferencePct: +(((L - 5793) / 5793) * 100).toFixed(3),
  closed: true,
  direction: 'clockwise',
  totalTurningDeg: +(totalTurn * 180 / Math.PI).toFixed(2),
  smoothing: { positionSigmaM: 3, curvatureSigmaM: 4, elevationSigmaM: 10 },
  startFinish: { x: SF.x, z: SF.z, note: 'pórtico de largada (material lights.005) do modelo; s = 0 no ponto da linha mais próximo' },
  s: Array.from({ length: N }, (_, i) => +(i * ds).toFixed(3)),
  x: line.map((p) => +p[0].toFixed(3)),
  y: r(ySm, 3),
  z: line.map((p) => +p[1].toFixed(3)),
  heading: r(heading, 5),
  kappa: r(kappa, 6),
  edgeLeft: r(wL, 2),
  edgeRight: r(wR, 2),
  corners,
  sectors: [
    { id: 1, sStart: 0, sEnd: 1650, status: 'approximate' },
    { id: 2, sStart: 1650, sEnd: 3400, status: 'approximate' },
    { id: 3, sStart: 3400, sEnd: +L.toFixed(2), status: 'approximate' },
  ],
  notes: [
    'Linha de corrida = centro da faixa de borracha do modelo, suavizada (gaussiana periódica).',
    'Curvatura com sinal: positiva = curva à esquerda (eixo +X à esquerda do carro, +Z à frente, +Y para cima).',
    'Setores aproximados: substituir pelos limites reais quando a telemetria do jogo (LapData.sector) estiver disponível.',
    'edgeLeft/edgeRight: distância (m) da linha até o fim da superfície pavimentada (asfalto + zebras) à esquerda/direita.',
  ],
};
fs.writeFileSync(OUT_JSON, JSON.stringify(out));
console.log('wrote', OUT_JSON, (fs.statSync(OUT_JSON).size / 1024).toFixed(0), 'KB');
