import * as THREE from 'three';

/**
 * Small geometry / texture toolkit for THE ANALYSIS ROOM (platform + room). Everything is generated
 * procedurally at start-up (no image files): lathe profiles with crisp machined edges, data textures for
 * roughness / metalness / normal / emissive detail.
 */

/** 2-D profile point (radius, height) in metres */
export type ProfilePoint = [number, number];

/**
 * Lathe (surface of revolution) with a flat-shaded profile: every profile segment gets its own normal,
 * except where two consecutive segments meet at less than `smoothDeg` (curves stay smooth, machined
 * chamfers stay crisp and catch their own highlight). Trace the profile so the outside is on the right
 * (bottom → top along an outer wall, inward along a top face, outward along an underside).
 * UV: u = angle (0..1 around, x = r·sin φ, z = r·cos φ, like THREE.LatheGeometry), v = arc length along the
 * profile (0..1). `vAt[i]` is the v of profile point i, so data textures can place bands exactly.
 * `segColors` (optional, linear RGB per segment) becomes a vertex colour attribute.
 */
export function buildLathe(profile: ProfilePoint[], segments: number, smoothDeg = 28, segColors?: [number, number, number][]) {
  const nSeg = profile.length - 1;
  const sn: [number, number][] = []; const len: number[] = [];
  for (let s = 0; s < nSeg; s++) {
    const [r0, y0] = profile[s]; const [r1, y1] = profile[s + 1];
    const dr = r1 - r0, dy = y1 - y0; const l = Math.hypot(dr, dy) || 1e-9;
    len.push(l); sn.push([dy / l, -dr / l]);
  }
  const total = len.reduce((a, b) => a + b, 0);
  const vAt: number[] = [0];
  for (let s = 0; s < nSeg; s++) vAt.push(vAt[s] + len[s] / total);
  const cosT = Math.cos((smoothDeg * Math.PI) / 180);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  let rows = 0;
  for (let s = 0; s < nSeg; s++) {
    if (len[s] < 1e-7) continue;
    for (let end = 0; end < 2; end++) {
      const p = profile[s + end];
      let nx = sn[s][0], ny = sn[s][1];
      const nb = end === 0 ? (s > 0 ? sn[s - 1] : null) : (s < nSeg - 1 ? sn[s + 1] : null);
      if (nb && nx * nb[0] + ny * nb[1] > cosT) { const ax = nx + nb[0], ay = ny + nb[1]; const l = Math.hypot(ax, ay); nx = ax / l; ny = ay / l; }
      for (let i = 0; i <= segments; i++) {
        const phi = (i / segments) * Math.PI * 2; const si = Math.sin(phi), co = Math.cos(phi);
        pos.push(p[0] * si, p[1], p[0] * co); nor.push(nx * si, ny, nx * co); uv.push(i / segments, vAt[s + end]);
        if (segColors) col.push(...segColors[s]);
      }
      rows++;
    }
    const k0 = (rows - 2) * (segments + 1), k1 = (rows - 1) * (segments + 1);
    for (let i = 0; i < segments; i++) { const a = k0 + i, b = k0 + i + 1, c = k1 + i + 1, d = k1 + i; idx.push(a, b, d, c, d, b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (segColors) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return { geometry: g, vAt };
}

// ---------------------------------------------------------------------------------------------------
// deterministic noise (no Math.random: identical textures on every load)
export function hash1(n: number) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s); }
export function hash2(x: number, y: number) { const s = Math.sin(x * 127.1 + y * 311.7 + 74.7) * 43758.5453123; return s - Math.floor(s); }
/** bilinear value noise, periodic with period (px, py) cells */
export function vnoise(x: number, y: number, px = 1e9, py = 1e9) {
  const xi = Math.floor(x), yi = Math.floor(y); const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const m = (a: number, p: number) => ((a % p) + p) % p;
  const x0 = m(xi, px), x1 = m(xi + 1, px), y0 = m(yi, py), y1 = m(yi + 1, py);
  const a = hash2(x0, y0), b = hash2(x1, y0), c = hash2(x0, y1), d = hash2(x1, y1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** RGBA8 data texture with mipmaps (linear data unless srgb) */
export function dataTexture(data: Uint8Array, w: number, h: number, opts: { wrapS?: boolean; wrapT?: boolean; srgb?: boolean; anisotropy?: number } = {}) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = opts.wrapS ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.wrapT = opts.wrapT ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = opts.anisotropy ?? 8;
  t.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** tangent-space normal map (OpenGL convention, +v up) from a height field; rows are v = 0 → 1 */
export function normalFromHeight(hf: Float32Array, w: number, h: number, strength: number, wrapX = true, wrapY = false) {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const yd = wrapY ? (y - 1 + h) % h : Math.max(y - 1, 0), yu = wrapY ? (y + 1) % h : Math.min(y + 1, h - 1);
    for (let x = 0; x < w; x++) {
      const xl = wrapX ? (x - 1 + w) % w : Math.max(x - 1, 0), xr = wrapX ? (x + 1) % w : Math.min(x + 1, w - 1);
      const dx = (hf[y * w + xr] - hf[y * w + xl]) * strength;
      const dy = (hf[yu * w + x] - hf[yd * w + x]) * strength;
      const il = 1 / Math.hypot(dx, dy, 1);
      const o = (y * w + x) * 4;
      out[o] = Math.round((-dx * il * 0.5 + 0.5) * 255); out[o + 1] = Math.round((-dy * il * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((il * 0.5 + 0.5) * 255); out[o + 3] = 255;
    }
  }
  return out;
}

/** v-coordinate band test helper: fraction of the way between profile points a and b (0..1, clamped) */
export function bandT(v: number, v0: number, v1: number) { return Math.min(1, Math.max(0, (v - v0) / (v1 - v0))); }

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smooth = (e0: number, e1: number, x: number) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

/** GLSL helpers shared by the procedural engravings / overlays (anti-aliased with the pixel footprint) */
export const GLSL_LINES = /* glsl */ `
  float aaLine(float d, float w, float px){ return 1.0 - smoothstep(w - px, w + px, abs(d)); }
  float aaBand(float x, float a, float b, float px){ return smoothstep(a - px, a + px, x) * (1.0 - smoothstep(b - px, b + px, x)); }
  float angTicks(float a, float r, float stepA, float w, float px){ float d = (fract(a / stepA + 0.5) - 0.5) * stepA * r; return aaLine(d, w, px); }
  float repLine(float x, float period, float w, float px){ float d = (fract(x / period + 0.5) - 0.5) * period; return aaLine(d, w, px); }
`;
