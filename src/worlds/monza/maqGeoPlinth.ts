import * as THREE from 'three';
import type { Loop } from './maqGeoContour';

/**
 * Geometry of the maquette plinth: a profile swept along the outline of the terrain cut.
 *
 * Profile coordinates: u = horizontal offset (m) along the outward normal of the outline (u > 0 away from the
 * circuit, where the terrain is discarded), y = world height (m). `H` = height of the bezel at that outline
 * vertex (terrain + clearance), `lipIn` = inner edge of the bezel (wider where the smoothed outline sits
 * outside the true cut). Each profile segment belongs to one material slot.
 */
export type PlinthSlot = 'metal' | 'light' | 'glass';

export const PLINTH = {
  /** bottom of the plinth (m); the holographic backdrop grid lies at y = 170 */
  base: 176,
  /** top of the recessed light gap (m) */
  gapTop: 181.8,
  /** clearance of the bezel above the highest terrain under it (m) */
  clearance: 0.22,
};

type PY = { abs: number } | { rel: number };   // absolute height or relative to the bezel height H
interface Seg { slot: PlinthSlot; a: [number | 'in', PY]; b: [number | 'in', PY]; band?: [number, number] }

const P = PLINTH;
/** the profile, from the hidden inner face of the bezel down to the foot */
const PROFILE: Seg[] = [
  { slot: 'metal', a: ['in', { rel: -1.4 }], b: ['in', { rel: 0 }] },            // inner face of the bezel (hides the terrain cut)
  { slot: 'metal', a: ['in', { rel: 0 }], b: [0.95, { rel: 0 }] },              // bezel top (satin)
  { slot: 'metal', a: [0.95, { rel: 0 }], b: [1.35, { rel: -0.4 }] },           // 45° chamfer: catches the light, reads as a contour line
  { slot: 'metal', a: [1.35, { rel: -0.4 }], b: [1.35, { abs: P.gapTop }] },     // upper band: brushed dark metal
  { slot: 'metal', a: [1.35, { abs: P.gapTop }], b: [0.7, { abs: P.gapTop }] },  // shadow-gap ceiling
  { slot: 'metal', a: [0.7, { abs: P.gapTop }], b: [0.7, { abs: 181.45 }] },
  { slot: 'light', a: [0.7, { abs: 181.45 }], b: [0.7, { abs: 181.05 }] },      // embedded light strip (back of the gap)
  { slot: 'metal', a: [0.7, { abs: 181.05 }], b: [0.7, { abs: 180.8 }] },
  { slot: 'glass', a: [0.7, { abs: 180.8 }], b: [1.45, { abs: 180.8 }], band: [1, 1] },   // step / ledge
  { slot: 'light', a: [1.45, { abs: 180.8 }], b: [1.75, { abs: 180.8 }] },      // light inlay on the ledge (reads from above)
  { slot: 'glass', a: [1.75, { abs: 180.8 }], b: [2.5, { abs: 180.8 }], band: [1, 1] },
  { slot: 'glass', a: [2.5, { abs: 180.8 }], b: [2.5, { abs: 177.0 }], band: [1, 0] },    // lower band: smoked glass
  { slot: 'glass', a: [2.5, { abs: 177.0 }], b: [2.2, { abs: 176.7 }], band: [0, 0] },
  { slot: 'metal', a: [2.2, { abs: 176.7 }], b: [1.6, { abs: 176.7 }] },        // recessed foot (graphite)
  { slot: 'metal', a: [1.6, { abs: 176.7 }], b: [1.6, { abs: P.base }] },
];
/** offset of the foot face: the bottom plate is the outline pushed out by this much */
const FOOT_U = 1.6;

class GeoAcc {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; tan: number[] = []; par: number[] = []; idx: number[] = [];
  get count() { return this.pos.length / 3; }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('tangent', new THREE.Float32BufferAttribute(this.tan, 4));
    g.setAttribute('aParam', new THREE.Float32BufferAttribute(this.par, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

export interface PlinthGeometries { metal: THREE.BufferGeometry; light: THREE.BufferGeometry; glass: THREE.BufferGeometry; glow: THREE.BufferGeometry; stats: { loops: number; vertices: number; minH: number; maxH: number; maxDelta: number } }

/** unit outward normals (right-hand normal of the oriented loop) with a clamped miter factor */
function outwardNormals(l: Loop) {
  const n = l.x.length; const nx = new Float64Array(n), nz = new Float64Array(n), tx = new Float64Array(n), tz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    let ax = l.x[i] - l.x[a], az = l.z[i] - l.z[a]; const al = Math.hypot(ax, az) || 1; ax /= al; az /= al;
    let bx = l.x[b] - l.x[i], bz = l.z[b] - l.z[i]; const bl = Math.hypot(bx, bz) || 1; bx /= bl; bz /= bl;
    let mx = ax + bx, mz = az + bz; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    tx[i] = mx; tz[i] = mz;
    // right normal of the mean tangent, scaled by the miter factor 1 / cos(θ/2) (clamped)
    const cosHalf = Math.max(0.66, mx * bx + mz * bz);
    nx[i] = mz / cosHalf; nz[i] = -mx / cosHalf;
  }
  return { nx, nz, tx, tz };
}

export function buildPlinthGeometry(
  loops: Loop[],
  heightAt: (x: number, z: number) => number,
  cutDelta: (x: number, z: number) => number,
): PlinthGeometries {
  const acc: Record<PlinthSlot, GeoAcc> = { metal: new GeoAcc(), light: new GeoAcc(), glass: new GeoAcc() };
  const glow = new GeoAcc();
  let minH = Infinity, maxH = -Infinity, maxDelta = 0;
  for (const l of loops) {
    const n = l.x.length;
    const { nx, nz, tx, tz } = outwardNormals(l);
    // arc length
    const arc = new Float64Array(n + 1);
    for (let i = 1; i <= n; i++) arc[i] = arc[i - 1] + Math.hypot(l.x[i % n] - l.x[i - 1], l.z[i % n] - l.z[i - 1]);
    const L = arc[n];
    // bezel inner edge: 2.6 m inside the outline, more where the smoothed outline lies outside the true cut
    const lipIn = new Float64Array(n);
    for (let i = 0; i < n; i++) { const d = cutDelta(l.x[i], l.z[i]); maxDelta = Math.max(maxDelta, Math.abs(d)); lipIn[i] = -(2.6 + Math.max(0, d)); }
    // bezel height: highest terrain under the footprint + clearance; running max then box average (stays ≥ raw)
    const raw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let h = -Infinity;
      for (let u = lipIn[i] - 0.5; u <= FOOT_U + 0.01; u += 0.7) h = Math.max(h, heightAt(l.x[i] + nx[i] * u, l.z[i] + nz[i] * u));
      raw[i] = h + P.clearance;
    }
    const W = 3; const mx = new Float64Array(n), H = new Float64Array(n);
    for (let i = 0; i < n; i++) { let m = -Infinity; for (let k = -W; k <= W; k++) m = Math.max(m, raw[(i + k + n) % n]); mx[i] = m; }
    for (let i = 0; i < n; i++) { let s = 0; for (let k = -W; k <= W; k++) s += mx[(i + k + n) % n]; H[i] = Math.max(s / (2 * W + 1), P.gapTop + 1.6); minH = Math.min(minH, H[i]); maxH = Math.max(maxH, H[i]); }

    const yOf = (py: PY, i: number) => ('abs' in py ? py.abs : H[i % n] + py.rel);
    const uOf = (u: number | 'in', i: number) => (u === 'in' ? lipIn[i % n] : u);
    let vAcc = 0;
    for (const seg of PROFILE) {
      const g = acc[seg.slot];
      const base = g.count;
      // profile direction at vertex 0 → face normal in (u, y): (−dy, du)
      const segLen = Math.hypot(uOf(seg.b[0], 0) - uOf(seg.a[0], 0), yOf(seg.b[1], 0) - yOf(seg.a[1], 0));
      for (let i = 0; i <= n; i++) {
        const k = i % n;
        const ua = uOf(seg.a[0], k), ub = uOf(seg.b[0], k), ya = yOf(seg.a[1], k), yb = yOf(seg.b[1], k);
        let du = ub - ua, dy = yb - ya; const dl = Math.hypot(du, dy) || 1; du /= dl; dy /= dl;
        const fu = -dy, fy = du;   // outward face normal in profile coordinates
        for (const [u, y, side] of [[ua, ya, 0], [ub, yb, 1]] as const) {
          g.pos.push(l.x[k] + nx[k] * u, y, l.z[k] + nz[k] * u);
          const nl = Math.hypot(nx[k], nz[k]) || 1;
          g.nor.push(nx[k] / nl * fu, fy, nz[k] / nl * fu);
          g.uv.push(arc[i], vAcc + side * segLen);
          g.tan.push(tx[k], 0, tz[k], 1);
          g.par.push(arc[i] / L, seg.band ? seg.band[side] : 0);
        }
      }
      vAcc += segLen;
      // winding: compare the geometric normal of the first quad with the intended normal
      const p = g.pos, b0 = base * 3, a0 = b0, a1 = b0 + 6, bb0 = b0 + 3;
      const e1 = [p[bb0] - p[a0], p[bb0 + 1] - p[a0 + 1], p[bb0 + 2] - p[a0 + 2]];
      const e2 = [p[a1] - p[a0], p[a1 + 1] - p[a0 + 1], p[a1 + 2] - p[a0 + 2]];
      const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const nn = g.nor; const flip = cr[0] * nn[b0] + cr[1] * nn[b0 + 1] + cr[2] * nn[b0 + 2] < 0;
      for (let i = 0; i < n; i++) {
        const A = base + i * 2, B = A + 1, A1 = A + 2, B1 = A + 3;
        if (!flip) g.idx.push(A, B, A1, A1, B, B1); else g.idx.push(A, A1, B, A1, B1, B);
      }
    }

    // bottom plate (outline pushed out to the foot), facing down and up (terrain gaps never show the void)
    const contour: THREE.Vector2[] = [];
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(l.x[i] + nx[i] * FOOT_U, l.z[i] + nz[i] * FOOT_U));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const m = acc.metal; const cb = m.count;
    for (const face of [-1, 1]) {
      const off = m.count;
      for (let i = 0; i < n; i++) {
        m.pos.push(contour[i].x, P.base + (face > 0 ? 0.02 : 0), contour[i].y); m.nor.push(0, face, 0);
        m.uv.push(contour[i].x, contour[i].y); m.tan.push(1, 0, 0, 1); m.par.push(0, 0);
      }
      for (const t of tris) {
        // pick the winding whose geometric normal matches the face direction
        const [a, b, c] = t; const A = contour[a], B = contour[b], C = contour[c];
        const ny = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y);   // y component of (B−A)×(C−A)
        if ((ny > 0) === (face > 0)) m.idx.push(off + a, off + b, off + c); else m.idx.push(off + a, off + c, off + b);
      }
    }
    void cb;

    // soft light spill on the floor plane around the foot (additive, its own material)
    const g0 = glow.count;
    for (let i = 0; i <= n; i++) {
      const k = i % n;
      for (const [u, f] of [[2.2, 0], [34, 1]] as const) {
        glow.pos.push(l.x[k] + nx[k] * u, P.base - 0.03, l.z[k] + nz[k] * u); glow.nor.push(0, 1, 0);
        glow.uv.push(arc[i], f); glow.tan.push(tx[k], 0, tz[k], 1); glow.par.push(arc[i] / L, f);
      }
    }
    for (let i = 0; i < n; i++) { const A = g0 + i * 2; glow.idx.push(A, A + 1, A + 2, A + 2, A + 1, A + 3); }
  }
  const vertices = acc.metal.count + acc.light.count + acc.glass.count + glow.count;
  return { metal: acc.metal.build(), light: acc.light.build(), glass: acc.glass.build(), glow: glow.build(), stats: { loops: loops.length, vertices, minH, maxH, maxDelta } };
}
