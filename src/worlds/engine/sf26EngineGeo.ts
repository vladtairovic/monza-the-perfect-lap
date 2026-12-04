import * as THREE from 'three';

/**
 * The power unit modelled INSIDE the supplied Ferrari SF-26 model (public/models/sf26.glb): the body primitive
 * with material "sf25_generics" carries, under the engine cover, a V6 hybrid engine ("V6 Hybrid" cover, plenum,
 * exhaust headers, block, rear casing). This module cuts that geometry out of the car (triangles whose centroid
 * lies in the engine-bay box, car-local metres: +Z forward, +Y up, origin on the ground between the axles),
 * splits it into connected pieces and groups the pieces into the parts of the exploded view.
 * Pure geometry (Three.js math only) so it is unit-tested.
 */
export type Sf26PartId = 'core' | 'rear' | 'top' | 'front' | 'left' | 'right';

/** engine-bay box of the SF-26 (car-local metres) — measured on the model: the engine spans z ≈ −1,66 … −0,24 m */
export const ENGINE_BOX = new THREE.Box3(new THREE.Vector3(-0.45, 0.14, -1.8), new THREE.Vector3(0.45, 0.88, -0.22));

/** exploded-view motion of each part (engine-local, metres before the display scale) and its stagger */
export const SF26_EXPLODE: Record<Sf26PartId, { off: THREE.Vector3; delay: number }> = {
  top: { off: new THREE.Vector3(0, 0.42, 0.04), delay: 0.0 },
  left: { off: new THREE.Vector3(0.34, 0.06, 0), delay: 0.1 },
  right: { off: new THREE.Vector3(-0.34, 0.06, 0), delay: 0.1 },
  front: { off: new THREE.Vector3(0, 0.08, 0.36), delay: 0.18 },
  rear: { off: new THREE.Vector3(0, -0.02, -0.42), delay: 0.24 },
  core: { off: new THREE.Vector3(0, -0.06, 0), delay: 0.3 },
};
export const SF26_SPAN = 0.7;
export const sf26ExplodeK = (e: number, delay: number) => { const t = THREE.MathUtils.clamp((e - delay) / SF26_SPAN, 0, 1); return t * t * (3 - 2 * t); };
export const sf26PartOffset = (id: Sf26PartId, e: number, out = new THREE.Vector3()) => out.copy(SF26_EXPLODE[id].off).multiplyScalar(sf26ExplodeK(e, SF26_EXPLODE[id].delay));

export interface PieceInfo { tris: number[]; n: number; centroid: THREE.Vector3; box: THREE.Box3 }

/** triangles (indices into the index buffer / 3) whose centroid lies inside `box` */
export function trianglesInBox(geo: THREE.BufferGeometry, box: THREE.Box3): number[] {
  const p = geo.attributes.position; const idx = geo.index;
  const n = idx ? idx.count / 3 : p.count / 3; const out: number[] = []; const c = new THREE.Vector3();
  for (let t = 0; t < n; t++) {
    c.set(0, 0, 0);
    for (let k = 0; k < 3; k++) { const i = idx ? idx.getX(t * 3 + k) : t * 3 + k; c.x += p.getX(i); c.y += p.getY(i); c.z += p.getZ(i); }
    c.multiplyScalar(1 / 3);
    if (box.containsPoint(c)) out.push(t);
  }
  return out;
}

/** connected pieces of a triangle subset (vertices welded by position, 0,25 mm) */
export function connectedPieces(geo: THREE.BufferGeometry, tris: number[]): PieceInfo[] {
  const p = geo.attributes.position; const idx = geo.index;
  const vi = (t: number, k: number) => (idx ? idx.getX(t * 3 + k) : t * 3 + k);
  const ids = new Map<string, number>(); const parent: number[] = [];
  const find = (a: number) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const weld = (i: number) => {
    const key = `${Math.round(p.getX(i) * 4000)},${Math.round(p.getY(i) * 4000)},${Math.round(p.getZ(i) * 4000)}`;
    let id = ids.get(key); if (id === undefined) { id = parent.length; ids.set(key, id); parent.push(id); } return id;
  };
  const tv = tris.map((t) => [weld(vi(t, 0)), weld(vi(t, 1)), weld(vi(t, 2))]);
  for (const [a, b, c] of tv) { const ra = find(a), rb = find(b), rc = find(c); parent[ra] = rc; parent[rb] = rc; }
  const pieces = new Map<number, PieceInfo>(); const v = new THREE.Vector3();
  tv.forEach((w, j) => {
    const r = find(w[0]); let pc = pieces.get(r);
    if (!pc) { pc = { tris: [], n: 0, centroid: new THREE.Vector3(), box: new THREE.Box3() }; pieces.set(r, pc); }
    const t = tris[j]; pc.tris.push(t); pc.n++;
    for (let k = 0; k < 3; k++) { const i = vi(t, k); v.set(p.getX(i), p.getY(i), p.getZ(i)); pc.box.expandByPoint(v); pc.centroid.addScaledVector(v, 1 / 3); }
  });
  const out = [...pieces.values()]; out.forEach((pc) => pc.centroid.multiplyScalar(1 / pc.n));
  return out.sort((a, b) => b.n - a.n);
}

/**
 * Part of the exploded view a piece belongs to (car-local rules, measured on the model):
 *  rear  — pieces reaching behind z = −1,3 m (rear casing towards the gearbox);
 *  top   — centroid above y = 0,66 m (engine cover "V6 Hybrid", plenum, intake);
 *  front — centroid ahead of z = −0,55 m (front of the engine, towards the fuel cell);
 *  left / right — centroid more than 0,1 m off the centreline (exhaust headers and side ancillaries);
 *  core  — the rest (block and heads).
 */
export function classifyPiece(pc: PieceInfo): Sf26PartId {
  if (pc.box.min.z < -1.3) return 'rear';
  if (pc.centroid.y > 0.66) return 'top';
  if (pc.centroid.z > -0.55) return 'front';
  if (pc.centroid.x > 0.1) return 'left';
  if (pc.centroid.x < -0.1) return 'right';
  return 'core';
}

/** new indexed geometry with only the given triangles (attributes copied, de-interleaved), translated by −origin */
export function subGeometry(geo: THREE.BufferGeometry, tris: number[], origin: THREE.Vector3): THREE.BufferGeometry {
  const idx = geo.index; const names = Object.keys(geo.attributes);
  const remap = new Map<number, number>(); const order: number[] = []; const index: number[] = [];
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const i = idx ? idx.getX(t * 3 + k) : t * 3 + k;
    let j = remap.get(i); if (j === undefined) { j = order.length; remap.set(i, j); order.push(i); }
    index.push(j);
  }
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const a = geo.attributes[name]; const sz = a.itemSize; const arr = new Float32Array(order.length * sz);
    order.forEach((i, j) => { for (let c = 0; c < sz; c++) arr[j * sz + c] = a.getComponent(i, c); });
    if (name === 'position') for (let j = 0; j < order.length; j++) { arr[j * 3] -= origin.x; arr[j * 3 + 1] -= origin.y; arr[j * 3 + 2] -= origin.z; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, sz));
  }
  out.setIndex(index);
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}

export interface Sf26EngineGeo {
  /** engine centre (car-local): every part geometry is expressed relative to it */
  center: THREE.Vector3;
  size: THREE.Vector3;
  parts: Record<Sf26PartId, { geometry: THREE.BufferGeometry; centroid: THREE.Vector3; tris: number }>;
}

/** cut the engine out of the SF-26 "sf25_generics" geometry and build the six exploded-view parts */
export function buildSf26Engine(geo: THREE.BufferGeometry, box = ENGINE_BOX): Sf26EngineGeo {
  const tris = trianglesInBox(geo, box);
  const pieces = connectedPieces(geo, tris);
  const all = new THREE.Box3(); pieces.forEach((pc) => all.union(pc.box));
  const center = all.getCenter(new THREE.Vector3()); const size = all.getSize(new THREE.Vector3());
  const ids: Sf26PartId[] = ['core', 'rear', 'top', 'front', 'left', 'right'];
  const bucket: Record<Sf26PartId, number[]> = { core: [], rear: [], top: [], front: [], left: [], right: [] };
  const cen: Record<Sf26PartId, THREE.Vector3> = Object.fromEntries(ids.map((i) => [i, new THREE.Vector3()])) as Record<Sf26PartId, THREE.Vector3>;
  const cnt: Record<Sf26PartId, number> = { core: 0, rear: 0, top: 0, front: 0, left: 0, right: 0 };
  for (const pc of pieces) { const id = classifyPiece(pc); bucket[id].push(...pc.tris); cen[id].addScaledVector(pc.centroid, pc.n); cnt[id] += pc.n; }
  const parts = {} as Sf26EngineGeo['parts'];
  for (const id of ids) {
    const c = cnt[id] ? cen[id].multiplyScalar(1 / cnt[id]).sub(center) : new THREE.Vector3();
    parts[id] = { geometry: subGeometry(geo, bucket[id], center), centroid: c, tris: cnt[id] };
  }
  return { center, size, parts };
}
