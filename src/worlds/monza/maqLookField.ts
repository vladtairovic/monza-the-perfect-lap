import * as THREE from 'three';
import { revealUniforms } from '@/engines/track/reveal';
import { assetsReady, getAssets } from '@/core/assets';
import { materialRole, type MaterialRole } from './monzaStyle';

/**
 * Distance fields for the maquette light lines (built lazily on the first frame that uploads them).
 *
 * 1. Fine paved field (`maqPavedUniform`, R16F, 1.25 m cells): distance (m) to the paved surface — the actual
 *    asphalt, kerb and pit-lane triangles of the supplied model — computed with an exact 2-D EDT and smoothed (σ ≈ 3 m:
 *    a clean offset of the circuit, not of every kerb notch). The reveal's own field (`uBoundTex`, G channel) is rasterised on 4 m cells and is too coarse
 *    near the track (lines a few metres off the edge wobbled by metres along the main straight).
 * 2. Smoothed region field (`maqFieldUniform`): the reveal's RG field blurred (σ ≈ 6 m), used for the frame
 *    lines outside the circuit region (R channel).
 * Both rebuild automatically if their source changes (new boundary texture / new track object).
 */
const PAVED: ReadonlySet<MaterialRole> = new Set(['asphalt', 'pitlane', 'kerb']);
const CELL = 1.25, PAD = 90;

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

/** separable gaussian blur of an interleaved float field (nc channels) */
function blur(a: Float32Array, W: number, H: number, nc: number, sigma: number): Float32Array {
  const R = Math.ceil(sigma * 2.7);
  const w: number[] = []; let ws = 0;
  for (let i = -R; i <= R; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); w.push(v); ws += v; }
  for (let i = 0; i < w.length; i++) w[i] /= ws;
  const b = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) for (let c = 0; c < nc; c++) {
    let s = 0; for (let t = -R; t <= R; t++) s += a[(j * W + Math.min(W - 1, Math.max(0, i + t))) * nc + c] * w[t + R];
    b[(j * W + i) * nc + c] = s;
  }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) for (let c = 0; c < nc; c++) {
    let s = 0; for (let t = -R; t <= R; t++) s += b[(Math.min(H - 1, Math.max(0, j + t)) * W + i) * nc + c] * w[t + R];
    o[(j * W + i) * nc + c] = s;
  }
  return o;
}

function halfTexture(data: Float32Array, W: number, H: number, format: THREE.PixelFormat): THREE.DataTexture {
  const h = new Uint16Array(data.length);
  for (let k = 0; k < data.length; k++) h[k] = THREE.DataUtils.toHalfFloat(Math.min(data[k], 60000));
  const t = new THREE.DataTexture(h, W, H, format, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

// ---------- fine paved field ----------
let pavedSrc: THREE.Object3D | null = null;
let pavedTex: THREE.DataTexture | null = null;
const pavedRect = new THREE.Vector4(0, 0, 1, 1);
const zero = new THREE.DataTexture(new Uint16Array([THREE.DataUtils.toHalfFloat(60000)]), 1, 1, THREE.RedFormat, THREE.HalfFloatType);
zero.needsUpdate = true;

function buildPaved(track: THREE.Object3D) {
  track.updateMatrixWorld(true);
  const tris: number[] = [];
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  const v = new THREE.Vector3();
  track.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    if (!PAVED.has(materialRole((mesh.material as THREE.Material).name || ''))) return;
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const idx = mesh.geometry.index;
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      tris.push(v.x, v.z);
      if (v.x < minX) minX = v.x; if (v.x > maxX) maxX = v.x; if (v.z < minZ) minZ = v.z; if (v.z > maxZ) maxZ = v.z;
    }
  });
  if (!tris.length) return;
  minX -= PAD; minZ -= PAD; maxX += PAD; maxZ += PAD;
  const W = Math.ceil((maxX - minX) / CELL), H = Math.ceil((maxZ - minZ) / CELL);
  const g = new Float32Array(W * H).fill(1e20);
  // rasterise (cell centres inside the triangle)
  for (let t = 0; t + 5 < tris.length; t += 6) {
    const ax = tris[t], az = tris[t + 1], bx = tris[t + 2], bz = tris[t + 3], qx = tris[t + 4], qz = tris[t + 5];
    const den = (bz - qz) * (ax - qx) + (qx - bx) * (az - qz);
    if (Math.abs(den) < 1e-9) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, qx) - minX) / CELL)), i1 = Math.min(W - 1, Math.ceil((Math.max(ax, bx, qx) - minX) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, qz) - minZ) / CELL)), j1 = Math.min(H - 1, Math.ceil((Math.max(az, bz, qz) - minZ) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = minX + (i + 0.5) * CELL, pz = minZ + (j + 0.5) * CELL;
      const l1 = ((bz - qz) * (px - qx) + (qx - bx) * (pz - qz)) / den;
      const l2 = ((qz - az) * (px - qx) + (ax - qx) * (pz - qz)) / den;
      if (l1 >= -1e-4 && l2 >= -1e-4 && 1 - l1 - l2 >= -1e-4) g[j * W + i] = 0;
    }
  }
  // exact squared EDT (rows then columns)
  const N = Math.max(W, H);
  const f = new Float32Array(N), dd = new Float32Array(N), vv = new Int32Array(N), zz = new Float32Array(N + 1);
  for (let j = 0; j < H; j++) { for (let i = 0; i < W; i++) f[i] = g[j * W + i]; edt1d(f, W, dd, vv, zz); for (let i = 0; i < W; i++) g[j * W + i] = dd[i]; }
  for (let i = 0; i < W; i++) { for (let j = 0; j < H; j++) f[j] = g[j * W + i]; edt1d(f, H, dd, vv, zz); for (let j = 0; j < H; j++) g[j * W + i] = dd[j]; }
  // distance measured from the cell edge (half a cell less than from its centre), then one-cell smoothing
  for (let k = 0; k < W * H; k++) g[k] = Math.max(0, Math.sqrt(g[k]) * CELL - CELL * 0.5);
  pavedTex = halfTexture(blur(g, W, H, 1, 2.5), W, H, THREE.RedFormat);
  pavedRect.set(minX, minZ, 1 / (W * CELL), 1 / (H * CELL));
}

function ensurePaved() {
  if (!assetsReady()) return;
  const track = getAssets().track;
  if (track === pavedSrc) return;
  pavedSrc = track;
  pavedTex?.dispose(); pavedTex = null;
  buildPaved(track);
}

/** fine distance (m) to the paved surface, R16F; sampled at (xz - rect.xy) * rect.zw */
export const maqPavedUniform = { get value(): THREE.Texture { ensurePaved(); return pavedTex ?? zero; } };
export const maqPavedRectUniform = { get value(): THREE.Vector4 { ensurePaved(); return pavedRect; } };

// ---------- smoothed region field ----------
let src: THREE.Texture | null = null;
let out: THREE.DataTexture | null = null;

function blurField(tex: THREE.DataTexture): THREE.DataTexture | null {
  const img = tex.image as { data?: ArrayLike<number>; width: number; height: number };
  const W = img.width, H = img.height, d = img.data;
  if (!d || W < 4 || H < 4 || d.length < W * H * 2) return null;
  const half = tex.type === THREE.HalfFloatType;
  const a = new Float32Array(W * H * 2);
  for (let k = 0; k < W * H * 2; k++) a[k] = half ? THREE.DataUtils.fromHalfFloat(d[k]) : d[k];
  return halfTexture(blur(a, W, H, 2, 1.5), W, H, THREE.RGFormat);
}

/** the reveal's RG boundary field (R = distance to the circuit region) blurred ≈ 6 m; same layout as uBoundRect */
export const maqFieldUniform = {
  get value(): THREE.Texture {
    const s = revealUniforms.uBoundTex.value;
    if (s !== src) {
      src = s;
      out?.dispose();
      out = (s as THREE.DataTexture).isDataTexture ? blurField(s as THREE.DataTexture) : null;
    }
    return out ?? s;
  },
};
