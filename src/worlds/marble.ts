import * as THREE from 'three';
import { once } from '@/core/prewarm';

/**
 * Procedural polished black marble (Nero Marquina style) for the studio floor of scene 01.
 * Generated once on a canvas, seamlessly tileable. One tile = 2 × 2 slabs separated by grout grooves.
 *  - map: near-black stone with cloudy depth, sharp warm-white veins and a faint hairline network
 *  - normalMap: relief from slab bevels, grout grooves, slightly etched veins and micro-pitting
 *  - roughnessMap (green channel): polished stone, rougher veins, matte grout
 */
export interface MarbleMaps { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture; heightMap: THREE.CanvasTexture }

const TAU = Math.PI * 2;

function makeNoise(seed: number) {
  // periodic value noise: lattice of size `period` wraps, so the texture tiles seamlessly
  const tables = new Map<number, Float32Array>();
  const table = (period: number) => {
    let t = tables.get(period);
    if (!t) {
      t = new Float32Array(period * period);
      let s = (seed * 9301 + period * 49297) >>> 0;
      for (let i = 0; i < t.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; t[i] = s / 4294967296; }
      tables.set(period, t);
    }
    return t;
  };
  const noise = (x: number, y: number, period: number) => {
    const t = table(period);
    const fx = x * period, fy = y * period;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const ux = fx - ix, uy = fy - iy;
    const sx = ux * ux * (3 - 2 * ux), sy = uy * uy * (3 - 2 * uy);
    const x0 = ((ix % period) + period) % period, y0 = ((iy % period) + period) % period;
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const a = t[y0 * period + x0], b = t[y0 * period + x1], c = t[y1 * period + x0], d = t[y1 * period + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const fbm = (x: number, y: number, base: number, oct: number) => {
    let v = 0, amp = 0.5, p = base, norm = 0;
    for (let o = 0; o < oct; o++) { v += amp * noise(x, y, p); norm += amp; amp *= 0.5; p *= 2; }
    return v / norm;
  };
  return { noise, fbm };
}

/** the studio floor's maps, generated once (prewarmed by App.tsx while the models download) */
export const studioMarble = once(() => createMarble(1024));

export function createMarble(size = 1024, seed = 7): MarbleMaps {
  const { fbm } = makeNoise(seed);
  const N = size, slabs = 2, slabPx = N / slabs;
  const groutHalf = Math.max(1.5, N / 900);    // grout groove half-width (px)
  const bevel = N / 160;                        // bevel width at slab edges (px)
  const height = new Float32Array(N * N);
  const color = new Uint8ClampedArray(N * N * 4);
  const rough = new Uint8ClampedArray(N * N * 4);
  // per-slab offsets so neighbouring slabs do not repeat the same veining
  const offs = Array.from({ length: slabs * slabs }, (_, i) => [((i * 0.6180339) % 1), ((i * 0.4142136 + 0.3) % 1)]);

  for (let py = 0; py < N; py++) {
    for (let px = 0; px < N; px++) {
      const i = py * N + px;
      const sx = Math.floor(px / slabPx), sy = Math.floor(py / slabPx);
      const [ox, oy] = offs[sy * slabs + sx];
      const u = px / N + ox, v = py / N + oy;
      // domain-warped veining
      const qx = fbm(u, v, 4, 5), qy = fbm(u + 0.37, v + 0.71, 4, 5);
      const f = fbm(u + 0.55 * qx, v + 0.55 * qy, 3, 6);
      const main = Math.abs(Math.sin(TAU * (1 * u + 2 * v) + f * 13.0));
      const vein = Math.pow(1 - main, 26) * (0.55 + 0.45 * fbm(u, v, 8, 3));
      const hair = Math.pow(1 - Math.abs(Math.sin(TAU * (3 * u - 2 * v) + f * 21.0 + qx * 6.0)), 60) * 0.55;
      const cloud = fbm(u + 0.2, v + 0.9, 6, 5);
      // slab edge distance (px) for grout + bevel
      const lx = px - sx * slabPx, ly = py - sy * slabPx;
      const edge = Math.min(lx, ly, slabPx - 1 - lx, slabPx - 1 - ly);
      const grout = edge < groutHalf ? 1 : 0;
      const bev = Math.min(1, Math.max(0, (edge - groutHalf) / bevel));
      const bevS = bev * bev * (3 - 2 * bev);
      const micro = fbm(u, v, 128, 2);
      // colour (linear-ish values, written as sRGB bytes)
      const base = 6 + cloud * 13;
      let r = base * 0.98 + vein * 205 + hair * 70, g = base * 0.97 + vein * 198 + hair * 66, b = base + vein * 186 + hair * 62;
      if (grout) { r = g = b = 3; }
      else { const k = 0.55 + 0.45 * bevS; r *= k; g *= k; b *= k; }
      color[i * 4] = r; color[i * 4 + 1] = g; color[i * 4 + 2] = b; color[i * 4 + 3] = 255;
      // height: slabs raised, bevelled, grout recessed, veins slightly etched, micro pitting
      height[i] = grout ? 0 : 0.35 + 0.65 * bevS - vein * 0.05 - hair * 0.02 + (micro - 0.5) * 0.02;
      // roughness in G (three reads roughness from green)
      const ro = grout ? 0.9 : 0.12 + vein * 0.22 + hair * 0.08 + cloud * 0.06 + (1 - bevS) * 0.12;
      rough[i * 4] = 0; rough[i * 4 + 1] = Math.min(255, ro * 255); rough[i * 4 + 2] = 0; rough[i * 4 + 3] = 255;
    }
  }

  // normal map from height (central differences, wrapped)
  const normal = new Uint8ClampedArray(N * N * 4);
  const hgt = new Uint8ClampedArray(N * N * 4);
  const strength = N / 64;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const l = height[y * N + ((x - 1 + N) % N)], r = height[y * N + ((x + 1) % N)];
      const d = height[((y - 1 + N) % N) * N + x], u = height[((y + 1) % N) * N + x];
      let nx = (l - r) * strength, ny = (d - u) * strength; const nz = 1;
      const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len;
      const i = (y * N + x) * 4;
      normal[i] = (nx * 0.5 + 0.5) * 255; normal[i + 1] = (ny * 0.5 + 0.5) * 255; normal[i + 2] = (nz / len * 0.5 + 0.5) * 255; normal[i + 3] = 255;
      const hv = height[y * N + x] * 255; hgt[i] = hgt[i + 1] = hgt[i + 2] = hv; hgt[i + 3] = 255;
    }
  }

  const tex = (data: Uint8ClampedArray<ArrayBuffer>, srgb: boolean) => {
    const c = document.createElement('canvas'); c.width = c.height = N;
    c.getContext('2d')!.putImageData(new ImageData(data, N, N), 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  };
  return { map: tex(color, true), normalMap: tex(normal, false), roughnessMap: tex(rough, false), heightMap: tex(hgt, false) };
}
