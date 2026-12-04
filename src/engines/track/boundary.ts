import * as THREE from 'three';
import type { TrackLineData } from './TrackLine';

/**
 * Geographic cut-out of the Monza world.
 *
 * The circuit REGION is taken from the supplied model itself, no new outline is invented:
 *   - the modeller's detailed inner terrain (grass, sand, verges: `terrain_1/2/6`),
 *   - the paved surface layer (asphalt, kerbs, pit lane),
 *   - the interior of the closed racing line,
 *   - every pocket fully enclosed by the above (flood fill from outside).
 * A 2-D Euclidean distance field to that region is computed on a 4 m grid (Felzenszwalb EDT) and
 * uploaded as a half-float texture. Shaders (reveal.ts) keep everything with d ≤ KEEP (200 m of
 * outer terrain), turn the next BAND (40 m) into a red hologram that dissolves, and discard the rest.
 * The test is done per fragment in world XZ, so it follows the relief and never leaves floating
 * cut geometry: whatever survives is the original surface.
 */
export const BOUNDARY_KEEP = 200;
export const BOUNDARY_BAND = 40;
const CELL = 4;
const PAD = 320;

/** raw 4 m grid of the fields, for geometry builders (plinth walls, contours) */
export interface BoundaryField {
  W: number; H: number; minX: number; minZ: number; cell: number;
  /** distance (m) to the circuit region (0 inside) */
  dist: Float32Array;
  /** distance (m) to the paved surface layer (asphalt, kerbs, pit lane; 0 on it) */
  pavedDist: Float32Array;
  /** terrain height (m) */
  height: Float32Array;
}

export interface Boundary {
  /** RG half-float: R = distance to the circuit region, G = distance to the paved surface (metres) */
  texture: THREE.DataTexture;
  /** (minX, minZ, 1/sizeX, 1/sizeZ) of the field in world metres */
  rect: THREE.Vector4;
  /** outside distance (m) to the circuit region at a world position (0 inside) */
  distanceAt(x: number, z: number): number;
  /** terrain height (m) at a world position, from the supplied terrain meshes */
  heightAt(x: number, z: number): number;
  /** world points along the middle of the holographic band (for particles and fragments) */
  ring: THREE.Vector3[];
  field: BoundaryField;
  /** distance (m) to the paved surface at a world position */
  pavedDistanceAt(x: number, z: number): number;
}

const REGION_TERRAIN = /^terrain_(1|2|6)$/;

function edt1d(f: Float32Array, n: number, d: Float32Array, v: Int32Array, z: Float32Array) {
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
}

function edt2d(mask: Uint8Array, W: number, H: number, cell: number): Float32Array {
  const INF = 1e20; const N = Math.max(W, H);
  const f = new Float32Array(N), dd = new Float32Array(N), vv = new Int32Array(N), zz = new Float32Array(N + 1);
  const g = new Float32Array(W * H);
  for (let k = 0; k < W * H; k++) g[k] = mask[k] ? 0 : INF;
  for (let j = 0; j < H; j++) { for (let i = 0; i < W; i++) f[i] = g[j * W + i]; edt1d(f, W, dd, vv, zz); for (let i = 0; i < W; i++) g[j * W + i] = dd[i]; }
  for (let i = 0; i < W; i++) { for (let j = 0; j < H; j++) f[j] = g[j * W + i]; edt1d(f, H, dd, vv, zz); for (let j = 0; j < H; j++) g[j * W + i] = dd[j]; }
  const out = new Float32Array(W * H);
  for (let k = 0; k < W * H; k++) out[k] = Math.sqrt(g[k]) * cell;
  return out;
}

export interface BoundaryShape {
  /** structures (buildings, stands, bridges) whose centroid lies within keep + this many metres join the region */
  structures: number;
  /** morphological closing radius (m) of the kept area: fills notches / inward bays */
  close: number;
  /** morphological opening radius (m) after the closing: removes small outward bumps */
  open: number;
}

export function buildBoundary(track: THREE.Object3D, line: TrackLineData, opts: { keep?: number; band?: number; shape?: BoundaryShape } = {}): Boundary {
  const structTris: number[] = [];  // x0,z0,x1,z1,x2,z2 of the structures layer (shape option only)
  const KEEP = opts.keep ?? BOUNDARY_KEEP, BAND = opts.band ?? BOUNDARY_BAND;
  const pavedTris: number[] = [];   // x0,z0,x1,z1,x2,z2 of the paved surface layer
  track.updateMatrixWorld(true);
  const regionTris: number[] = [];   // x0,z0,x1,z1,x2,z2
  const heightTris: number[] = [];   // x,y,z ×3
  const v = new THREE.Vector3();
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  track.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const layer = mesh.parent?.name ?? '';
    const isTerrain = layer === 'terrain';
    const inRegion = (isTerrain && REGION_TERRAIN.test(mesh.name)) || layer === 'surface';
    const isStruct = !!opts.shape && opts.shape.structures > 0 && layer === 'structures';
    if (!isTerrain && !inRegion && !isStruct) return;
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const idx = mesh.geometry.index;
    const n = idx ? idx.count : pos.count;
    const w: number[] = [];
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      w.push(v.x, v.y, v.z);
    }
    for (let i = 0; i + 8 < w.length; i += 9) {
      if (isTerrain) for (let k = 0; k < 9; k++) heightTris.push(w[i + k]);
      if (isStruct) structTris.push(w[i], w[i + 2], w[i + 3], w[i + 5], w[i + 6], w[i + 8]);
      if (inRegion) {
        regionTris.push(w[i], w[i + 2], w[i + 3], w[i + 5], w[i + 6], w[i + 8]);
        if (layer === 'surface') pavedTris.push(w[i], w[i + 2], w[i + 3], w[i + 5], w[i + 6], w[i + 8]);
        minX = Math.min(minX, w[i], w[i + 3], w[i + 6]); maxX = Math.max(maxX, w[i], w[i + 3], w[i + 6]);
        minZ = Math.min(minZ, w[i + 2], w[i + 5], w[i + 8]); maxZ = Math.max(maxZ, w[i + 2], w[i + 5], w[i + 8]);
      }
    }
  });
  for (let i = 0; i < line.x.length; i++) { minX = Math.min(minX, line.x[i]); maxX = Math.max(maxX, line.x[i]); minZ = Math.min(minZ, line.z[i]); maxZ = Math.max(maxZ, line.z[i]); }
  minX -= PAD; minZ -= PAD; maxX += PAD; maxZ += PAD;
  const W = Math.ceil((maxX - minX) / CELL), H = Math.ceil((maxZ - minZ) / CELL);
  const cx = (i: number) => minX + (i + 0.5) * CELL, cz = (j: number) => minZ + (j + 0.5) * CELL;
  const mask = new Uint8Array(W * H);
  const height = new Float32Array(W * H).fill(NaN);

  // rasterise triangles (cell centres inside the triangle)
  const raster = (ax: number, az: number, bx: number, bz: number, qx: number, qz: number, cb: (k: number, l1: number, l2: number) => void) => {
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, qx) - minX) / CELL)), i1 = Math.min(W - 1, Math.ceil((Math.max(ax, bx, qx) - minX) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, qz) - minZ) / CELL)), j1 = Math.min(H - 1, Math.ceil((Math.max(az, bz, qz) - minZ) / CELL));
    const den = (bz - qz) * (ax - qx) + (qx - bx) * (az - qz);
    if (Math.abs(den) < 1e-9) return;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = cx(i), pz = cz(j);
      const l1 = ((bz - qz) * (px - qx) + (qx - bx) * (pz - qz)) / den;
      const l2 = ((qz - az) * (px - qx) + (ax - qx) * (pz - qz)) / den;
      const l3 = 1 - l1 - l2;
      if (l1 >= -1e-4 && l2 >= -1e-4 && l3 >= -1e-4) cb(j * W + i, l1, l2);
    }
  };
  for (let t = 0; t < regionTris.length; t += 6) {
    const r = regionTris;
    raster(r[t], r[t + 1], r[t + 2], r[t + 3], r[t + 4], r[t + 5], (k) => { mask[k] = 1; });
  }
  const paved = new Uint8Array(W * H);
  for (let t = 0; t < pavedTris.length; t += 6) {
    const r = pavedTris;
    raster(r[t], r[t + 1], r[t + 2], r[t + 3], r[t + 4], r[t + 5], (k) => { paved[k] = 1; });
  }
  for (let t = 0; t < heightTris.length; t += 9) {
    const h = heightTris;
    raster(h[t], h[t + 2], h[t + 3], h[t + 5], h[t + 6], h[t + 8], (k, l1, l2) => {
      const y = l1 * h[t + 1] + l2 * h[t + 4] + (1 - l1 - l2) * h[t + 7];
      if (!(height[k] >= y)) height[k] = y;
    });
  }
  // racing-line interior (even-odd scanline per grid row)
  const n = line.x.length;
  for (let j = 0; j < H; j++) {
    const pz = cz(j); const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = i, b = (i + 1) % n;
      const za = line.z[a], zb = line.z[b];
      if ((za <= pz) !== (zb <= pz)) xs.push(line.x[a] + (pz - za) / (zb - za) * (line.x[b] - line.x[a]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - minX) / CELL - 0.5)), i1 = Math.min(W - 1, Math.floor((xs[k + 1] - minX) / CELL - 0.5));
      for (let i = i0; i <= i1; i++) mask[j * W + i] = 1;
    }
  }
  // fill enclosed pockets: flood the outside from the border; whatever is not reached is region
  const outside = new Uint8Array(W * H); const stack: number[] = [];
  const push = (k: number) => { if (!mask[k] && !outside[k]) { outside[k] = 1; stack.push(k); } };
  for (let i = 0; i < W; i++) { push(i); push((H - 1) * W + i); }
  for (let j = 0; j < H; j++) { push(j * W); push(j * W + W - 1); }
  while (stack.length) {
    const k = stack.pop()!; const i = k % W, j = (k - i) / W;
    if (i > 0) push(k - 1);
    if (i < W - 1) push(k + 1);
    if (j > 0) push(k - W);
    if (j < H - 1) push(k + W);
  }
  for (let k = 0; k < W * H; k++) if (!outside[k]) mask[k] = 1;

  let dist = edt2d(mask, W, H, CELL);
  if (opts.shape) {
    const sh = opts.shape;
    // (a) structures near the circuit join the region: the cut never runs through a grandstand (no sky seen through it)
    if (sh.structures > 0 && structTris.length) {
      const sampleD = (x: number, z: number) => {
        const i = THREE.MathUtils.clamp(Math.floor((x - minX) / CELL), 0, W - 1), j = THREE.MathUtils.clamp(Math.floor((z - minZ) / CELL), 0, H - 1);
        return dist[j * W + i];
      };
      const m2 = mask.slice();
      for (let t = 0; t < structTris.length; t += 6) {
        const r = structTris;
        const cx = (r[t] + r[t + 2] + r[t + 4]) / 3, cz = (r[t + 1] + r[t + 3] + r[t + 5]) / 3;
        if (sampleD(cx, cz) > KEEP + sh.structures) continue;
        raster(r[t], r[t + 1], r[t + 2], r[t + 3], r[t + 4], r[t + 5], (k) => { m2[k] = 1; });
      }
      dist = edt2d(m2, W, H, CELL);
    }
    // (b) closing then opening of the kept set S = { dist <= KEEP }: a designed, calm outline
    const not = (m: Uint8Array) => { const o = new Uint8Array(m.length); for (let k = 0; k < m.length; k++) o[k] = m[k] ? 0 : 1; return o; };
    const where = (a: Float32Array, pred: (x: number) => boolean) => { const o = new Uint8Array(a.length); for (let k = 0; k < a.length; k++) o[k] = pred(a[k]) ? 1 : 0; return o; };
    const S = where(dist, (x) => x <= KEEP);
    const S1 = where(edt2d(S, W, H, CELL), (x) => x <= sh.close);            // dilate
    const S2 = where(edt2d(not(S1), W, H, CELL), (x) => x > sh.close);       // erode → closing
    const E = where(edt2d(not(S2), W, H, CELL), (x) => x > sh.open);         // erode
    const S3 = where(edt2d(E, W, H, CELL), (x) => x <= sh.open);             // dilate → opening
    // continuous field anchored at KEEP on the new outline (≈ distance to the region in calm areas)
    const dIn = edt2d(not(S3), W, H, CELL), dOut = edt2d(S3, W, H, CELL);
    for (let k = 0; k < W * H; k++) dist[k] = S3[k] ? Math.max(0, KEEP - dIn[k]) : KEEP + dOut[k];
  }
  const pavedDist = edt2d(paved, W, H, CELL);
  const half = new Uint16Array(W * H * 2);
  for (let k = 0; k < W * H; k++) {
    half[k * 2] = THREE.DataUtils.toHalfFloat(Math.min(dist[k], 60000));
    half[k * 2 + 1] = THREE.DataUtils.toHalfFloat(Math.min(pavedDist[k], 60000));
  }

  // height holes (cells without terrain) take the last known value along the row
  let last = 195;
  for (let k = 0; k < W * H; k++) { if (Number.isNaN(height[k])) height[k] = last; else last = height[k]; }

  const texture = new THREE.DataTexture(half, W, H, THREE.RGFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  const sample = (arr: Float32Array, x: number, z: number) => {
    const fx = THREE.MathUtils.clamp((x - minX) / CELL - 0.5, 0, W - 1.001), fz = THREE.MathUtils.clamp((z - minZ) / CELL - 0.5, 0, H - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, w = fz - j;
    const a = arr[j * W + i], b = arr[j * W + i + 1], c = arr[(j + 1) * W + i], d = arr[(j + 1) * W + i + 1];
    return a * (1 - u) * (1 - w) + b * u * (1 - w) + c * (1 - u) * w + d * u * w;
  };
  const distanceAt = (x: number, z: number) => sample(dist, x, z);
  const heightAt = (x: number, z: number) => sample(height, x, z);
  const pavedDistanceAt = (x: number, z: number) => sample(pavedDist, x, z);

  // ring through the middle of the band (cells that straddle the mid-distance iso-line)
  const mid = KEEP + BAND * 0.5;
  const ring: THREE.Vector3[] = [];
  for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) {
    const k = j * W + i;
    if (dist[k] > mid) continue;
    if (dist[k + 1] > mid || dist[k - 1] > mid || dist[k + W] > mid || dist[k - W] > mid) ring.push(new THREE.Vector3(cx(i), height[k], cz(j)));
  }

  return {
    texture, rect: new THREE.Vector4(minX, minZ, 1 / (W * CELL), 1 / (H * CELL)), distanceAt, heightAt, ring, pavedDistanceAt,
    field: { W, H, minX, minZ, cell: CELL, dist, pavedDist, height },
  };
}
