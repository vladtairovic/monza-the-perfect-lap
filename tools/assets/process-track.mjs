// Monza asset pipeline.
//
// 1. Bakes the original node matrix into the vertices (world frame of AGENTS.md §3).
// 2. Splits the single 61-primitive mesh into layers that the runtime can control independently:
//    surface (asphalt, kerbs, lines, rubber), terrain, structures, hedges, fences, flags.
// 3. Extracts every original vegetation element (crossed billboards, 3D trunks + branch cards,
//    tree-line cards) as instance data → public/data/track/vegetation.json, then REMOVES the
//    original low-quality vegetation from the runtime model (the untouched original stays in
//    assets/originals/). The new vegetation engine plants procedural 3D trees at these positions.
// 4. Re-encodes textures as WebP. Geometry is not quantised (centimetre precision is kept).
//
// Usage: node --max-old-space-size=12000 tools/assets/process-track.mjs
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, textureCompress } from '@gltf-transform/functions';
import sharp from 'sharp';

const SRC = 'assets/originals/monza/source/untitled.glb';
const OUT = 'public/models/monza.glb';
const OUT_VEG = 'public/data/track/vegetation.json';

const LAYERS = [
  ['vegetation', /^(trees|tree8|branch5|Bark|treesline|bushes|tree_shadow)\b/i],
  ['surface', /^(apsh-shader|asph-pitlane|curb-|whiteline|groove)/i],
  ['terrain', /^(grass-shader|top_B|top_new|sand|grs_brd|brd2|shadow_serraglio)/i],
  ['hedges', /^hedge/i],
  ['fences', /^(fences1|fences2|grille|metals-alpha|gstand-alpha|misc_alpha|misc_alphatest|antennas)/i],
  ['flags', /^(flag\d)/i],
  ['hidden', /^physics/i],
  ['structures', /.*/],
];
const layerOf = (name) => LAYERS.find(([, re]) => re.test(name))[0];

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(SRC);
const root = doc.getRoot();
const scene = root.listScenes()[0];
const srcNode = root.listNodes().find((n) => n.getMesh());
const srcMesh = srcNode.getMesh();
const M = srcNode.getWorldMatrix();
const xf = (p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]];
const rot = (n) => { const r = [M[0] * n[0] + M[4] * n[1] + M[8] * n[2], M[1] * n[0] + M[5] * n[1] + M[9] * n[2], M[2] * n[0] + M[6] * n[1] + M[10] * n[2]]; const l = Math.hypot(...r) || 1; return r.map((x) => x / l); };

// ---- bake transform into every primitive (in place)
for (const prim of srcMesh.listPrimitives()) {
  for (const sem of prim.listSemantics()) {
    if (sem !== 'POSITION' && sem !== 'NORMAL' && sem !== 'TANGENT') continue;
    const acc = prim.getAttribute(sem);
    const el = new Array(acc.getElementSize()).fill(0);
    const arr = new Float32Array(acc.getCount() * el.length);
    for (let i = 0; i < acc.getCount(); i++) {
      acc.getElement(i, el);
      const r = sem === 'POSITION' ? xf(el) : rot(el);
      for (let a = 0; a < 3; a++) el[a] = r[a];
      arr.set(el, i * el.length);
    }
    // shared accessors would be transformed twice: give each primitive its own copy
    prim.setAttribute(sem, doc.createAccessor().setType(acc.getType()).setArray(arr).setBuffer(root.listBuffers()[0]));
  }
}

// ---- vegetation instance extraction
function islands(prim) {
  const pos = prim.getAttribute('POSITION').getArray();
  const idx = prim.getIndices()?.getArray();
  const n = pos.length / 3;
  const key = new Map(); const rep = new Int32Array(n);
  for (let i = 0; i < n; i++) { const k = Math.round(pos[i * 3] * 1e3) + ',' + Math.round(pos[i * 3 + 1] * 1e3) + ',' + Math.round(pos[i * 3 + 2] * 1e3); let r = key.get(k); if (r === undefined) { r = i; key.set(k, i); } rep[i] = r; }
  const parent = new Int32Array(n); for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const tc = idx ? idx.length / 3 : n / 3;
  const V = (t, j) => (idx ? idx[t * 3 + j] : t * 3 + j);
  for (let t = 0; t < tc; t++) { const a = find(rep[V(t, 0)]); for (let j = 1; j < 3; j++) { const b = find(rep[V(t, j)]); if (a !== b) parent[b] = a; } }
  const boxes = new Map();
  for (let t = 0; t < tc; t++) for (let j = 0; j < 3; j++) {
    const v = V(t, j); const r = find(rep[v]);
    let b = boxes.get(r); if (!b) { b = { mn: [Infinity, Infinity, Infinity], mx: [-Infinity, -Infinity, -Infinity], tris: 0 }; boxes.set(r, b); }
    for (let a = 0; a < 3; a++) { b.mn[a] = Math.min(b.mn[a], pos[v * 3 + a]); b.mx[a] = Math.max(b.mx[a], pos[v * 3 + a]); }
    if (j === 0) b.tris++;
  }
  return [...boxes.values()];
}
// merge islands whose footprints overlap (crossed billboards = several islands per tree)
function clusterTrees(boxes, radius) {
  const cell = new Map(); const out = [];
  for (const b of boxes) {
    const cx = (b.mn[0] + b.mx[0]) / 2, cz = (b.mn[2] + b.mx[2]) / 2;
    const gx = Math.floor(cx / radius), gz = Math.floor(cz / radius);
    let hit = null;
    for (let dx = -1; dx <= 1 && !hit; dx++) for (let dz = -1; dz <= 1 && !hit; dz++) {
      for (const t of cell.get(gx + dx + ',' + (gz + dz)) || []) if (Math.hypot(t.cx - cx, t.cz - cz) < radius) { hit = t; break; }
    }
    if (hit) { for (let a = 0; a < 3; a++) { hit.mn[a] = Math.min(hit.mn[a], b.mn[a]); hit.mx[a] = Math.max(hit.mx[a], b.mx[a]); } hit.parts++; }
    else { const t = { cx, cz, mn: [...b.mn], mx: [...b.mx], parts: 1 }; out.push(t); const k = gx + ',' + gz; if (!cell.has(k)) cell.set(k, []); cell.get(k).push(t); }
  }
  return out;
}

const veg = { status: 'model', source: 'posições/dimensões da vegetação original do modelo de Monza fornecido', classes: {} };
const vegPrims = srcMesh.listPrimitives().filter((p) => layerOf(p.getMaterial()?.getName() ?? '') === 'vegetation');
const byMat = (re) => vegPrims.filter((p) => re.test(p.getMaterial().getName()));
const r2 = (x) => +x.toFixed(2);

// forest billboards (trees.005) and single tree cards (tree8.005)
for (const [cls, re, rad] of [['forest', /^trees\./i, 1.2], ['poplar', /^tree8/i, 1.2]]) {
  const boxes = byMat(re).flatMap(islands);
  const trees = clusterTrees(boxes, rad);
  veg.classes[cls] = trees.map((t) => ({ x: r2(t.cx), y: r2(t.mn[1]), z: r2(t.cz), h: r2(t.mx[1] - t.mn[1]), w: r2(Math.max(t.mx[0] - t.mn[0], t.mx[2] - t.mn[2])) }));
  console.log(cls, 'islands', boxes.length, '→ trees', trees.length);
}
// 3D trees near the circuit: trunks (Bark) define position; canopy height from branch cards nearby
{
  const trunks = clusterTrees(byMat(/^Bark/i).flatMap(islands), 1.5);
  const cards = byMat(/^branch5/i).flatMap(islands);
  const grid = new Map(); for (const c of cards) { const k = Math.floor((c.mn[0] + c.mx[0]) / 2 / 10) + ',' + Math.floor((c.mn[2] + c.mx[2]) / 2 / 10); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(c); }
  veg.classes.broadleaf = trunks.map((t) => {
    let top = t.mx[1], spread = Math.max(t.mx[0] - t.mn[0], t.mx[2] - t.mn[2]);
    const gx = Math.floor(t.cx / 10), gz = Math.floor(t.cz / 10);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const c of grid.get(gx + dx + ',' + (gz + dz)) || []) {
      const cx = (c.mn[0] + c.mx[0]) / 2, cz = (c.mn[2] + c.mx[2]) / 2;
      if (Math.hypot(cx - t.cx, cz - t.cz) < 7) { top = Math.max(top, c.mx[1]); spread = Math.max(spread, 2 * Math.hypot(cx - t.cx, cz - t.cz) + 2); }
    }
    return { x: r2(t.cx), y: r2(t.mn[1]), z: r2(t.cz), h: r2(top - t.mn[1]), w: r2(spread) };
  });
  console.log('broadleaf trunks', trunks.length, 'branch cards', cards.length);
}
// tree-line cards: sample a tree every ~7 m along each card
{
  const lines = byMat(/^treesline/i).flatMap(islands);
  const out = [];
  for (const b of lines) {
    const dx = b.mx[0] - b.mn[0], dz = b.mx[2] - b.mn[2]; const len = Math.hypot(dx, dz); const n = Math.max(1, Math.round(len / 7));
    for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; out.push({ x: r2(b.mn[0] + dx * t), y: r2(b.mn[1]), z: r2(b.mn[2] + dz * t), h: r2(b.mx[1] - b.mn[1]), w: 7, line: 1 }); }
  }
  veg.classes.treeline = out;
  console.log('treeline cards', lines.length, '→ trees', out.length);
}
for (const [k, arr] of Object.entries(veg.classes)) {
  const hs = arr.map((t) => t.h).sort((a, b) => a - b);
  console.log('  ', k, 'n', arr.length, 'h median', hs[Math.floor(hs.length / 2)], 'p10', hs[Math.floor(hs.length * 0.1)], 'p90', hs[Math.floor(hs.length * 0.9)]);
}
fs.writeFileSync(OUT_VEG, JSON.stringify(veg));

// ---- split into layer nodes (vegetation and hidden layers are dropped)
const layerNodes = {};
for (const prim of srcMesh.listPrimitives()) {
  const name = prim.getMaterial()?.getName() ?? '';
  const layer = layerOf(name);
  if (layer === 'vegetation' || layer === 'hidden') { prim.dispose(); continue; }
  if (!layerNodes[layer]) { const mesh = doc.createMesh(layer); const node = doc.createNode(layer).setMesh(mesh); layerNodes[layer] = { node, mesh }; }
  layerNodes[layer].mesh.addPrimitive(prim);
}
const trackRoot = doc.createNode('Monza');
scene.addChild(trackRoot);
for (const { node } of Object.values(layerNodes)) trackRoot.addChild(node);
srcNode.detach(); srcNode.dispose(); srcMesh.dispose();

await doc.transform(prune(), dedup(), textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 90 }));
await io.write(OUT, doc);
console.log('layers', Object.keys(layerNodes).map((k) => `${k}:${layerNodes[k].mesh.listPrimitives().length}`).join(' '));
console.log('wrote', OUT, (fs.statSync(OUT).size / 1048576).toFixed(1), 'MB;', OUT_VEG, (fs.statSync(OUT_VEG).size / 1024).toFixed(0), 'KB');
