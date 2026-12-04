// Ferrari SF-26 asset pipeline.
//
// The supplied GLB is ONE mesh (33 primitives = 33 materials), no separate wheels. This script:
//  1. bakes the original node rotation (Blender Z-up → glTF Y-up) and turns the car so that it
//     faces +Z with the origin on the ground, midway between the axles (AGENTS.md §3);
//  2. welds positions and finds connected components (mesh islands) per primitive;
//  3. classifies every island into a rig part:
//       wheel_{FL,FR,RL,RR}   – spinning parts (tyre, rim, hub, disc)  → pivot at the wheel centre
//       upright_{FL,FR,RL,RR} – non-spinning parts inside the wheel envelope (steer with the wheel)
//       steering_wheel        – pivot at its centre
//       front_wing, nose, rear_wing, floor, halo, suspension_front, suspension_rear, body
//  4. writes public/models/sf26.glb with one node per part (geometry re-centred on the pivot) and
//     public/models/sf26.rig.json (pivots, wheel radius/width, track, wheelbase, steering axis).
// Geometry is never altered: vertices are only regrouped and translated to their pivot frame.
//
// Usage: node --max-old-space-size=8192 tools/assets/process-car.mjs [--analyze]
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, textureCompress } from '@gltf-transform/functions';
import sharp from 'sharp';

const SRC = 'assets/originals/ferrari-sf26/source/f1_2026_sf26.glb';
const OUT = 'public/models/sf26.glb';
const OUT_RIG = 'public/models/sf26.rig.json';
const ANALYZE = process.argv.includes('--analyze');

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(SRC);
const root = doc.getRoot();
const srcNode = root.listNodes().find((n) => n.getMesh());
const srcMesh = srcNode.getMesh();
const Mw = srcNode.getWorldMatrix();

const toWorld = (p) => [
  Mw[0] * p[0] + Mw[4] * p[1] + Mw[8] * p[2] + Mw[12],
  Mw[1] * p[0] + Mw[5] * p[1] + Mw[9] * p[2] + Mw[13],
  Mw[2] * p[0] + Mw[6] * p[1] + Mw[10] * p[2] + Mw[14],
];
const rotN = (n) => [Mw[0] * n[0] + Mw[4] * n[1] + Mw[8] * n[2], Mw[1] * n[0] + Mw[5] * n[1] + Mw[9] * n[2], Mw[2] * n[0] + Mw[6] * n[1] + Mw[10] * n[2]];

// ---- gather primitives in the world (Y-up) frame
const prims = srcMesh.listPrimitives().map((prim, pi) => {
  const pos = prim.getAttribute('POSITION');
  const n = pos.getCount();
  const P = new Float32Array(n * 3);
  const v = [0, 0, 0];
  for (let k = 0; k < n; k++) { pos.getElement(k, v); P.set(toWorld(v), k * 3); }
  const idx = prim.getIndices().getArray();
  return { pi, prim, mat: prim.getMaterial(), matName: prim.getMaterial()?.getName() ?? '', P, n, idx };
});

const bbox = (P, sel) => {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  const each = sel ?? Array.from({ length: P.length / 3 }, (_, i) => i);
  for (const i of each) for (let a = 0; a < 3; a++) { const x = P[i * 3 + a]; if (x < mn[a]) mn[a] = x; if (x > mx[a]) mx[a] = x; }
  return { mn, mx, c: mn.map((m, a) => (m + mx[a]) / 2), size: mn.map((m, a) => mx[a] - m) };
};
const f3 = (a) => '[' + a.map((x) => x.toFixed(3)).join(', ') + ']';

// ---- orientation: rear light marks the back of the car
const rear = prims.find((p) => /rear_light/i.test(p.matName));
const rb = bbox(rear.P);
const flip = rb.c[2] > 0; // if the rear light is at +Z the car faces -Z → rotate 180° about Y
const orient = (P) => { if (flip) for (let i = 0; i < P.length; i += 3) { P[i] = -P[i]; P[i + 2] = -P[i + 2]; } };
for (const p of prims) orient(p.P);
console.log('rear light centre (Y-up, before flip):', f3(rb.c), '→ flip 180° about Y:', flip);

// ---- union-find islands per primitive (welded by position, 0.05 mm)
function islands(p) {
  const key = new Map();
  const rep = new Int32Array(p.n);
  for (let i = 0; i < p.n; i++) {
    const k = Math.round(p.P[i * 3] * 2e4) + ',' + Math.round(p.P[i * 3 + 1] * 2e4) + ',' + Math.round(p.P[i * 3 + 2] * 2e4);
    let r = key.get(k); if (r === undefined) { r = i; key.set(k, i); } rep[i] = r;
  }
  const parent = new Int32Array(p.n); for (let i = 0; i < p.n; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const unite = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  for (let t = 0; t < p.idx.length; t += 3) { unite(rep[p.idx[t]], rep[p.idx[t + 1]]); unite(rep[p.idx[t]], rep[p.idx[t + 2]]); }
  const groups = new Map();
  for (let t = 0; t < p.idx.length; t += 3) {
    const r = find(rep[p.idx[t]]);
    let g = groups.get(r); if (!g) { g = { tris: [], verts: new Set() }; groups.set(r, g); }
    g.tris.push(t / 3); g.verts.add(p.idx[t]); g.verts.add(p.idx[t + 1]); g.verts.add(p.idx[t + 2]);
  }
  return [...groups.values()].map((g) => ({ ...g, box: bbox(p.P, g.verts) }));
}

// ---- wheel centres from the tyre tread
const tread = prims.find((p) => /tyre_tread/i.test(p.matName));
const quad = { FL: [], FR: [], RL: [], RR: [] };
for (let i = 0; i < tread.n; i++) {
  const x = tread.P[i * 3], z = tread.P[i * 3 + 2];
  quad[(z > 0 ? 'F' : 'R') + (x > 0 ? 'L' : 'R')].push(i); // +X is the car's left
}
const wheels = {};
for (const [k, sel] of Object.entries(quad)) {
  const b = bbox(tread.P, sel);
  wheels[k] = { centre: b.c, radius: b.size[1] / 2, width: b.size[0], box: b };
}
const groundY = Math.min(...Object.values(wheels).map((w) => w.box.mn[1]));
const zFront = (wheels.FL.centre[2] + wheels.FR.centre[2]) / 2, zRear = (wheels.RL.centre[2] + wheels.RR.centre[2]) / 2;
const zMid = (zFront + zRear) / 2;
const shift = [0, -groundY, -zMid];
for (const p of prims) for (let i = 0; i < p.P.length; i += 3) { p.P[i + 1] += shift[1]; p.P[i + 2] += shift[2]; }
for (const w of Object.values(wheels)) { w.centre = [w.centre[0], w.centre[1] + shift[1], w.centre[2] + shift[2]]; }
const wheelbase = zFront - zRear;
console.log('wheelbase', wheelbase.toFixed(3), 'track F', (wheels.FL.centre[0] - wheels.FR.centre[0]).toFixed(3), 'R', (wheels.RL.centre[0] - wheels.RR.centre[0]).toFixed(3));
for (const [k, w] of Object.entries(wheels)) console.log('wheel', k, 'centre', f3(w.centre), 'r', w.radius.toFixed(3), 'w', w.width.toFixed(3));

if (ANALYZE) {
  for (const p of prims) {
    const b = bbox(p.P);
    const isl = islands(p);
    console.log(String(p.pi).padStart(2), p.matName.padEnd(22), 'tris', String(p.idx.length / 3).padStart(6), 'islands', String(isl.length).padStart(4), 'min', f3(b.mn), 'max', f3(b.mx));
  }
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------
// 3. Classification of islands into rig parts
const SPIN_MATS = /^(tyre_tread|tyre_sides|sf25_wheel_hub|discs)/i;
const SW_MATS = /^(sf25_sw|sf25_sw_carbon|sf25_sw_decals|CLEARLED|CLARED|plastic_interior|sf25_lcd|kers_|glass|sf25_carbon3)/i;
const wheelKeys = ['FL', 'FR', 'RL', 'RR'];

// steering wheel centre + column axis via PCA (smallest-variance axis of the rim/grip vertices)
const swPrim = prims.find((p) => /^sf25_sw$/i.test(p.matName));
function pcaSmallest(P) {
  const n = P.length / 3; const m = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) m[a] += P[i * 3 + a] / n;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) { const d = [P[i * 3] - m[0], P[i * 3 + 1] - m[1], P[i * 3 + 2] - m[2]]; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += d[a] * d[b] / n; }
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]; const A = C.map((r) => [...r]);
  for (let sweep = 0; sweep < 50; sweep++) for (let p = 0; p < 2; p++) for (let q = p + 1; q < 3; q++) {
    if (Math.abs(A[p][q]) < 1e-14) continue;
    const th = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]); const c = Math.cos(th), s = Math.sin(th);
    for (let k = 0; k < 3; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
    for (let k = 0; k < 3; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
    for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
  }
  const ev = [A[0][0], A[1][1], A[2][2]]; const i = ev.indexOf(Math.min(...ev));
  let ax = [V[0][i], V[1][i], V[2][i]]; if (ax[2] < 0) ax = ax.map((x) => -x);
  return { mean: m, axis: ax, eig: ev };
}
const swPca = pcaSmallest(swPrim.P);
const swBox = bbox(swPrim.P);
const swCentre = swBox.c;
console.log('steering wheel centre', f3(swCentre), 'column axis', f3(swPca.axis));

const inSW = (b) => b.mn[0] > -0.21 && b.mx[0] < 0.21 && b.mn[1] > 0.57 && b.mx[1] < 0.80 && b.mn[2] > 0.63 && b.mx[2] < 0.84;
const nearestWheel = (c) => { let best = null, bd = Infinity; for (const k of wheelKeys) { const w = wheels[k]; const d = Math.hypot(c[0] - w.centre[0], c[1] - w.centre[1], c[2] - w.centre[2]); if (d < bd) { bd = d; best = k; } } return { key: best, d: bd }; };
const inWheelEnvelope = (b, k) => {
  const w = wheels[k]; const side = Math.sign(w.centre[0]);
  const outer = w.centre[0] + side * (w.width / 2 + 0.02), inner = w.centre[0] - side * (w.width / 2 + 0.16);
  const xmin = Math.min(outer, inner), xmax = Math.max(outer, inner);
  if (b.mn[0] < xmin || b.mx[0] > xmax) return false;
  const cs = [[b.mn[1], b.mn[2]], [b.mn[1], b.mx[2]], [b.mx[1], b.mn[2]], [b.mx[1], b.mx[2]]];
  return cs.every(([y, z]) => Math.hypot(y - w.centre[1], z - w.centre[2]) < w.radius * 0.98);
};

const parts = new Map();
const addTris = (part, p, tris) => { if (!parts.has(part)) parts.set(part, new Map()); const m = parts.get(part); if (!m.has(p.pi)) m.set(p.pi, []); m.get(p.pi).push(...tris); };
const census = {};
for (const p of prims) {
  for (const isl of islands(p)) {
    const b = isl.box; const c = b.c;
    let part = 'body';
    const nw = nearestWheel(c);
    if (SPIN_MATS.test(p.matName) && nw.d < 0.6) part = 'wheel_' + nw.key;
    else if (SW_MATS.test(p.matName) && inSW(b)) part = 'steering_wheel';
    else if (inWheelEnvelope(b, nw.key)) part = 'upright_' + nw.key;
    else {
      const zF = wheels.FL.centre[2], zR = wheels.RL.centre[2];
      const spansToWheel = Math.max(Math.abs(b.mn[0]), Math.abs(b.mx[0])) > 0.42 && Math.min(Math.abs(b.mn[0]), Math.abs(b.mx[0])) < 0.6 && b.size[1] < 0.45 && b.size[0] > 0.12;
      if (spansToWheel && Math.abs(c[2] - zF) < 0.45 && c[1] > 0.12 && c[1] < 0.75) part = 'suspension_front';
      else if (spansToWheel && Math.abs(c[2] - zR) < 0.5 && c[1] > 0.12 && c[1] < 0.75) part = 'suspension_rear';
      else if (b.mn[2] > zF + 0.2 && c[1] < 0.45) part = 'front_wing';
      else if (c[2] > zF - 0.35 && Math.abs(c[0]) < 0.32 && c[1] < 0.75) part = 'nose';
      else if (c[2] < zR - 0.15 && c[1] > 0.55) part = 'rear_wing';
      else if (b.mx[1] < 0.2 && b.size[2] > 0.3) part = 'floor';
      else if (c[1] > 0.82 && c[2] > -0.35 && c[2] < 0.75 && b.size[0] < 0.75 && b.size[1] < 0.4 && !/paints/i.test(p.matName)) part = 'halo';
    }
    if (process.env.DIAG_WHEEL) { const w = wheels.FL; const d = Math.hypot(c[0]-w.centre[0], c[1]-w.centre[1], c[2]-w.centre[2]); if (d < 0.55) console.log('DIAG', p.matName.padEnd(20), part.padEnd(16), 'tris', String(isl.tris.length).padStart(5), 'd', d.toFixed(3), 'size', b.size.map(v=>v.toFixed(3)).join(','), 'x', b.mn[0].toFixed(3)+'..'+b.mx[0].toFixed(3)); }
    addTris(part, p, isl.tris);
    census[part] = (census[part] || 0) + isl.tris.length;
  }
}
console.log('triangle census by part:', census);

// ---------------------------------------------------------------------------------------------
// 4. Build the rigged hierarchy inside the original document (materials/textures are reused)
const pivots = {
  body: [0, 0, 0],
  steering_wheel: swCentre,
  ...Object.fromEntries(wheelKeys.map((k) => ['wheel_' + k, wheels[k].centre])),
  ...Object.fromEntries(wheelKeys.map((k) => ['upright_' + k, wheels[k].centre])),
};
const partCentre = (part) => {
  if (pivots[part]) return pivots[part];
  const P = []; for (const [pi, tris] of parts.get(part)) { const p = prims[pi]; for (const t of tris) for (let k = 0; k < 3; k++) { const v = p.idx[t * 3 + k]; P.push(p.P[v * 3], p.P[v * 3 + 1], p.P[v * 3 + 2]); } }
  return bbox(Float32Array.from(P)).c;
};
if (flip) throw new Error('flip handling for normals not implemented (not needed for this asset)');

const scene = root.listScenes()[0];
const rigRoot = doc.createNode('SF26');
scene.addChild(rigRoot);
const bodyGroup = doc.createNode('body_sprung');
rigRoot.addChild(bodyGroup);
const buffer = root.listBuffers()[0];

function buildMesh(part, pivot) {
  const mesh = doc.createMesh(part);
  for (const [pi, tris] of parts.get(part)) {
    const p = prims[pi];
    const src = p.prim;
    const remap = new Map(); const order = [];
    const newIdx = new Uint32Array(tris.length * 3);
    tris.forEach((t, k) => { for (let j = 0; j < 3; j++) { const v = p.idx[t * 3 + j]; let r = remap.get(v); if (r === undefined) { r = order.length; remap.set(v, r); order.push(v); } newIdx[k * 3 + j] = r; } });
    const prim = doc.createPrimitive().setMaterial(p.mat).setMode(src.getMode());
    for (const sem of src.listSemantics()) {
      const acc = src.getAttribute(sem); const size = acc.getElementSize(); const el = new Array(size).fill(0);
      const ArrayType = acc.getArray().constructor;
      const data = new ArrayType(order.length * size);
      order.forEach((v, k) => {
        acc.getElement(v, el);
        if (sem === 'POSITION') { el[0] = p.P[v * 3] - pivot[0]; el[1] = p.P[v * 3 + 1] - pivot[1]; el[2] = p.P[v * 3 + 2] - pivot[2]; }
        else if (sem === 'NORMAL' || sem === 'TANGENT') { const r = rotN(el); el[0] = r[0]; el[1] = r[1]; el[2] = r[2]; }
        for (let a = 0; a < size; a++) data[k * size + a] = el[a];
      });
      const na = doc.createAccessor().setType(acc.getType()).setArray(data).setNormalized(acc.getNormalized()).setBuffer(buffer);
      prim.setAttribute(sem, na);
    }
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(order.length > 65535 ? newIdx : Uint16Array.from(newIdx)).setBuffer(buffer));
    mesh.addPrimitive(prim);
  }
  return mesh;
}

const rig = {
  units: 'm', frame: '+Z forward, +Y up, +X left; origin on ground midway between axles',
  wheelbase: +wheelbase.toFixed(4),
  trackFront: +(wheels.FL.centre[0] - wheels.FR.centre[0]).toFixed(4),
  trackRear: +(wheels.RL.centre[0] - wheels.RR.centre[0]).toFixed(4),
  wheels: {}, steeringWheel: { centre: swCentre.map((x) => +x.toFixed(4)), axis: swPca.axis.map((x) => +x.toFixed(4)), node: 'steering_wheel' }, parts: {},
};
for (const k of wheelKeys) {
  const w = wheels[k];
  const front = k[0] === 'F';
  const mount = doc.createNode((front ? 'steer_' : 'mount_') + k).setTranslation(w.centre);
  rigRoot.addChild(mount);
  if (parts.has('upright_' + k)) mount.addChild(doc.createNode('upright_' + k).setMesh(buildMesh('upright_' + k, w.centre)));
  mount.addChild(doc.createNode('wheel_' + k).setMesh(buildMesh('wheel_' + k, w.centre)));
  rig.wheels[k] = { centre: w.centre.map((x) => +x.toFixed(4)), radius: +w.radius.toFixed(4), width: +w.width.toFixed(4), steers: front, node: 'wheel_' + k, mountNode: mount.getName() };
}
for (const part of parts.keys()) {
  if (part.startsWith('wheel_') || part.startsWith('upright_')) continue;
  const c = part === 'body' ? [0, 0, 0] : partCentre(part);
  const node = doc.createNode(part).setTranslation(c).setMesh(buildMesh(part, c));
  bodyGroup.addChild(node);
  rig.parts[part] = { centre: c.map((x) => +x.toFixed(4)), triangles: census[part] };
}
srcNode.detach(); srcNode.dispose(); srcMesh.listPrimitives().forEach((p) => p.dispose()); srcMesh.dispose();

await doc.transform(
  prune(),
  dedup(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 92, resize: [4096, 4096] }),
);
fs.mkdirSync('public/models', { recursive: true });
await io.write(OUT, doc);
fs.writeFileSync(OUT_RIG, JSON.stringify(rig, null, 2));
console.log('wrote', OUT, (fs.statSync(OUT).size / 1048576).toFixed(1), 'MB and', OUT_RIG);
