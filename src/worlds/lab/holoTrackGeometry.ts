import * as THREE from 'three';
import type { TrackLineData } from '@/engines/track/TrackLine';

/**
 * Pure geometry of the holographic Monza (no React, no asset access: unit-testable).
 *
 * Everything is derived from the racing line of the supplied 3-D model (`monza-line.json`): positions and
 * elevation (through the caller's `toTable` mapping, i.e. `trackToTable` minus LAB_ORIGIN), heading, the
 * measured distances from the line to the end of the paved surface (`edgeLeft` / `edgeRight`), curvature,
 * corners and sectors. Nothing is invented: the only free choices are display ones (width exaggeration,
 * smoothing of the edge distances, line spacing) and they are named constants below.
 */

/** clamp of the measured edge distances (m): >8.5 m is pit lane / paved run-off, <2.5 m is extraction noise */
export const EDGE_CLAMP: [number, number] = [2.5, 8.5];
/** inner edge never closer to the centre of curvature than this fraction of the local radius (no folds) */
export const INNER_RADIUS_FRACTION = 0.8;
/** lateral rows of the paved surface (signed: − = right edge, + = left edge, 0 = racing line) */
export const SURFACE_ROWS = [-1, -0.86, -0.5, 0, 0.5, 0.86, 1];

export interface HoloFrameOptions {
  /** Monza metres → lab-local metres (horizontal) */
  scale: number;
  /** width exaggeration applied to the measured edge distances */
  widthExag: number;
  /** fallback half-width (Monza metres, already exaggerated) when the edge arrays are missing */
  fallbackHalfWidth: number;
  /** Monza world (x, y, z) → lab-local table coordinates */
  toTable: (x: number, y: number, z: number, out: THREE.Vector3) => THREE.Vector3;
  speedAtS?: (s: number) => number;
  timeAtS?: (s: number) => number;
  lapTime?: number;
}

/** One cross-section per racing-line sample; arrays hold n + 1 entries (entry n repeats entry 0 with s = 1). */
export interface HoloFrame {
  n: number;
  length: number;
  cx: Float32Array; cy: Float32Array; cz: Float32Array;
  /** unit left vector (table frame keeps the Monza orientation) */
  lx: Float32Array; lz: Float32Array;
  /** half-widths (lab-local metres) to the left / right of the racing line */
  wl: Float32Array; wr: Float32Array;
  /** normalised arc length i / n */
  s: Float32Array;
  /** 1/v normalised to 0..1 over the lap (model profile; 0.5 when absent) */
  inv: Float32Array;
  /** cumulative lap time normalised to 0..1 (model profile; = s when absent) */
  tn: Float32Array;
  /** signed curvature of the line (1/m, + = left), as stored in the data */
  kappa: Float32Array;
  /** 1 where a kerb (zebra) band is drawn on that side */
  kerbL: Float32Array; kerbR: Float32Array;
  /** lab-local bounds of the paved surface */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number };
}

function gaussianPeriodic(a: ArrayLike<number>, sigma: number): Float64Array {
  const n = a.length; const r = Math.ceil(sigma * 3);
  const w: number[] = []; let ws = 0;
  for (let k = -r; k <= r; k++) { const x = Math.exp(-(k * k) / (2 * sigma * sigma)); w.push(x); ws += x; }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = -r; k <= r; k++) s += a[(((i + k) % n) + n) % n] * w[k + r]; out[i] = s / ws; }
  return out;
}

/** heading-derived curvature (1/m), central difference, lightly smoothed */
function headingCurvature(d: TrackLineData, ds: number): Float64Array {
  const n = d.heading.length; const k = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let dh = d.heading[(i + 1) % n] - d.heading[(i - 1 + n) % n];
    if (dh > Math.PI) dh -= 2 * Math.PI; if (dh < -Math.PI) dh += 2 * Math.PI;
    k[i] = dh / (2 * ds);
  }
  return gaussianPeriodic(k, 2);
}

/** half-widths (Monza metres, exaggerated) for both sides, with the no-fold limit on the inner side */
export function holoHalfWidths(d: TrackLineData, widthExag: number, fallbackHalfWidth: number): { wl: Float64Array; wr: Float64Array; kh: Float64Array } {
  const n = d.s.length; const ds = d.length / n;
  const kh = headingCurvature(d, ds);
  const has = Array.isArray(d.edgeLeft) && Array.isArray(d.edgeRight) && d.edgeLeft.length === n && d.edgeRight.length === n;
  const clampE = (x: number) => Math.min(EDGE_CLAMP[1], Math.max(EDGE_CLAMP[0], x));
  let wl: Float64Array; let wr: Float64Array;
  if (has) {
    wl = gaussianPeriodic(d.edgeLeft.map(clampE), 6).map((x) => x * widthExag);
    wr = gaussianPeriodic(d.edgeRight.map(clampE), 6).map((x) => x * widthExag);
  } else {
    wl = new Float64Array(n).fill(fallbackHalfWidth); wr = new Float64Array(n).fill(fallbackHalfWidth);
  }
  // in tight chicanes the exaggerated OUTER edge of one bend overlaps the next bend (additive "knot" in the
  // line-only stage): both sides are also capped by the tightest radius within ±30 m
  const W = Math.max(1, Math.round(30 / ds));
  const kWin = new Float64Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (let j = -W; j <= W; j++) m = Math.max(m, Math.abs(kh[((i + j) % n + n) % n])); kWin[i] = m; }
  const limit = (w: Float64Array, side: 1 | -1) => w.map((x, i) => {
    const k = kh[i];
    const inner = (k > 0 && side === 1) || (k < 0 && side === -1);
    const capped = inner ? Math.min(x, INNER_RADIUS_FRACTION / Math.max(Math.abs(k), 1e-6)) : x;
    return Math.min(capped, (INNER_RADIUS_FRACTION * 1.25) / Math.max(kWin[i], 1e-6));
  });
  wl = limit(gaussianPeriodic(limit(wl, 1), 3), 1);
  wr = limit(gaussianPeriodic(limit(wr, -1), 3), -1);
  return { wl, wr, kh };
}

export function buildHoloFrame(d: TrackLineData, o: HoloFrameOptions): HoloFrame {
  const n = d.s.length; const N = n + 1;
  const f32 = () => new Float32Array(N);
  const fr: HoloFrame = {
    n, length: d.length,
    cx: f32(), cy: f32(), cz: f32(), lx: f32(), lz: f32(), wl: f32(), wr: f32(), s: f32(), inv: f32(), tn: f32(), kappa: f32(), kerbL: f32(), kerbR: f32(),
    bounds: { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, minY: Infinity, maxY: -Infinity },
  };
  const { wl, wr } = holoHalfWidths(d, o.widthExag, o.fallbackHalfWidth);
  // 1/v and lap time from the model profile
  const inv = new Float64Array(n); let iMin = Infinity, iMax = -Infinity;
  for (let i = 0; i < n; i++) { const v = o.speedAtS ? o.speedAtS(d.s[i]) : 50; inv[i] = 1 / Math.max(v, 1e-3); iMin = Math.min(iMin, inv[i]); iMax = Math.max(iMax, inv[i]); }
  const T = o.lapTime && o.timeAtS ? o.lapTime : 0;
  // kerbs: inner side over each corner, outer side from apex to exit (corners T1..T11 of the data)
  const kerbL = new Float64Array(n); const kerbR = new Float64Array(n); const ds = d.length / n;
  for (const c of d.corners) {
    if (!c.id.startsWith('T')) continue;
    const innerL = c.direction === 'left';
    const mark = (arr: Float64Array, s0: number, s1: number) => { for (let s = s0; s <= s1; s += ds) arr[((Math.round(s / ds) % n) + n) % n] = 1; };
    mark(innerL ? kerbL : kerbR, c.sStart - 6, c.sEnd + 6);
    mark(innerL ? kerbR : kerbL, c.sApex, c.sEnd + 10);
  }
  const tmp = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    const k = i % n;
    o.toTable(d.x[k], d.y[k], d.z[k], tmp);
    const h = d.heading[k];
    fr.cx[i] = tmp.x; fr.cy[i] = tmp.y; fr.cz[i] = tmp.z;
    fr.lx[i] = Math.cos(h); fr.lz[i] = -Math.sin(h);
    fr.wl[i] = wl[k] * o.scale; fr.wr[i] = wr[k] * o.scale;
    fr.s[i] = i / n;
    fr.inv[i] = iMax > iMin ? (inv[k] - iMin) / (iMax - iMin) : 0.5;
    fr.tn[i] = i === n ? 1 : T > 0 ? Math.min(1, o.timeAtS!(d.s[k]) / T) : i / n;
    fr.kappa[i] = d.kappa[k];
    fr.kerbL[i] = kerbL[k]; fr.kerbR[i] = kerbR[k];
    const b = fr.bounds;
    for (const side of [1, -1]) {
      const w = side > 0 ? fr.wl[i] : fr.wr[i];
      const x = tmp.x + fr.lx[i] * w * side, z = tmp.z + fr.lz[i] * w * side;
      b.minX = Math.min(b.minX, x); b.maxX = Math.max(b.maxX, x); b.minZ = Math.min(b.minZ, z); b.maxZ = Math.max(b.maxZ, z);
    }
    b.minY = Math.min(b.minY, tmp.y); b.maxY = Math.max(b.maxY, tmp.y);
  }
  return fr;
}

/** lab-local point at lateral offset u (signed, − = right edge, + = left edge) of section i */
export function framePoint(fr: HoloFrame, i: number, u: number, lift = 0, out = new THREE.Vector3()) {
  const w = u >= 0 ? fr.wl[i] * u : fr.wr[i] * u;
  return out.set(fr.cx[i] + fr.lx[i] * w, fr.cy[i] + lift, fr.cz[i] + fr.lz[i] * w);
}

/** section index (0..n-1) nearest to arc length s (m) */
export const sectionAt = (fr: HoloFrame, s: number) => ((Math.round((s / fr.length) * fr.n) % fr.n) + fr.n) % fr.n;

// -------------------------------------------------------------------------------------------------
// Layers 1–3: paved surface (top) + side walls down to the glass, one indexed geometry

/**
 * Attributes: aSI = (s normalised, 1/v normalised) · aT = normalised lap time · aUB = (signed lateral u, row index)
 * aH = −1 on the paved surface, 0..1 bottom→top on the walls (wall bottom is placed by the vertex shader)
 * aKerb = kerb flag of that side · normal = up (surface) / outward (walls).
 */
export function buildVolumeGeometry(fr: HoloFrame): THREE.BufferGeometry {
  const N = fr.n + 1; const R = SURFACE_ROWS.length;
  const vTop = N * R; const vWall = N * 4; const V = vTop + vWall;
  const pos = new Float32Array(V * 3); const nor = new Float32Array(V * 3);
  const aSI = new Float32Array(V * 2); const aT = new Float32Array(V); const aUB = new Float32Array(V * 2);
  const aH = new Float32Array(V); const aKerb = new Float32Array(V);
  const p = new THREE.Vector3();
  let v = 0;
  for (let i = 0; i < N; i++) {
    for (let r = 0; r < R; r++, v++) {
      const u = SURFACE_ROWS[r];
      framePoint(fr, i, u, 0, p);
      pos.set([p.x, p.y, p.z], v * 3); nor.set([0, 1, 0], v * 3);
      aSI[v * 2] = fr.s[i]; aSI[v * 2 + 1] = fr.inv[i]; aT[v] = fr.tn[i];
      aUB[v * 2] = u; aUB[v * 2 + 1] = r; aH[v] = -1;
      aKerb[v] = u > 0 ? fr.kerbL[i] : u < 0 ? fr.kerbR[i] : 0;
    }
  }
  for (const side of [1, -1]) {
    for (let i = 0; i < N; i++) {
      framePoint(fr, i, side, 0, p);
      for (const h of [1, 0]) {
        pos.set([p.x, p.y, p.z], v * 3); nor.set([fr.lx[i] * side, 0, fr.lz[i] * side], v * 3);
        aSI[v * 2] = fr.s[i]; aSI[v * 2 + 1] = fr.inv[i]; aT[v] = fr.tn[i];
        aUB[v * 2] = side; aUB[v * 2 + 1] = side > 0 ? R - 1 : 0; aH[v] = h; aKerb[v] = 0;
        v++;
      }
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < fr.n; i++) {
    for (let r = 0; r < R - 1; r++) {
      const a = i * R + r, b = a + 1, c = a + R, e = c + 1;
      idx.push(a, c, b, b, c, e);
    }
  }
  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const base = vTop + sIdx * N * 2;
    for (let i = 0; i < fr.n; i++) {
      const t0 = base + i * 2, b0 = t0 + 1, t1 = t0 + 2, b1 = t0 + 3;
      idx.push(t0, b0, t1, t1, b0, b1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aSI', new THREE.BufferAttribute(aSI, 2));
  g.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
  g.setAttribute('aUB', new THREE.BufferAttribute(aUB, 2));
  g.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
  g.setAttribute('aKerb', new THREE.BufferAttribute(aKerb, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// -------------------------------------------------------------------------------------------------
// Layer 4: analysis lines (curvature fence, corner extents, pins, start/finish frame, measurement lines)

export const LINE_KIND = { fence: 0, envelope: 1, extent: 2, pin: 3, drop: 4, axisF: 5, axisL: 6, axisU: 7, bracket: 8, dimension: 9 } as const;
/** height (m) of the curvature fence at the largest |κ| of the data */
export const FENCE_HEIGHT = 0.032;
export const PIN_HEIGHT = 0.045;

export interface AnalysisLineOptions { tableY: number; corners: TrackLineData['corners']; /** Monza metres → table metres */ scale: number }

/** attributes: position, aS (normalised arc length of the element, for the staged reveal), aKind, aV (0..1 along the element) */
export function buildAnalysisLines(fr: HoloFrame, o: AnalysisLineOptions): THREE.BufferGeometry {
  const P: number[] = []; const S: number[] = []; const K: number[] = []; const Vv: number[] = [];
  const seg = (a: THREE.Vector3, b: THREE.Vector3, s: number, kind: number, va = 0, vb = 1) => {
    P.push(a.x, a.y, a.z, b.x, b.y, b.z); S.push(s, s); K.push(kind, kind); Vv.push(va, vb);
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  let kMax = 0; for (let i = 0; i < fr.n; i++) kMax = Math.max(kMax, Math.abs(fr.kappa[i]));
  const hk = (i: number) => FENCE_HEIGHT * Math.abs(fr.kappa[i]) / Math.max(kMax, 1e-6);
  const KMIN = 0.0025;
  // curvature fence: vertical "vectors" on the racing line, height ∝ |κ(s)| (data), plus the envelope of the tips
  for (let i = 0; i < fr.n; i += 3) {
    if (Math.abs(fr.kappa[i]) < KMIN) continue;
    framePoint(fr, i, 0, 0.0012, a); b.copy(a); b.y += hk(i);
    seg(a, b, fr.s[i], LINE_KIND.fence);
  }
  for (let i = 0; i < fr.n; i++) {
    const j = i + 1;
    if (Math.abs(fr.kappa[i]) < KMIN || Math.abs(fr.kappa[j % fr.n]) < KMIN) continue;
    framePoint(fr, i, 0, 0.0012 + hk(i), a); framePoint(fr, j, 0, 0.0012 + hk(j % fr.n), b);
    seg(a, b, fr.s[i], LINE_KIND.envelope, fr.s[i], fr.s[j]);
  }
  // corners: extent along the inner edge (sStart → sEnd), apex pin, dotted drop line to the glass
  for (const c of o.corners) {
    const i0 = sectionAt(fr, c.sStart), i1 = sectionAt(fr, c.sEnd), ia = sectionAt(fr, c.sApex);
    const side = c.direction === 'left' ? 0.93 : -0.93;
    const cnt = (i1 - i0 + fr.n) % fr.n;
    for (let k = 0; k < cnt; k++) {
      const i = (i0 + k) % fr.n, j = (i + 1) % fr.n;
      framePoint(fr, i, side, 0.0016, a); framePoint(fr, j, side, 0.0016, b);
      seg(a, b, fr.s[ia], LINE_KIND.extent, k / cnt, (k + 1) / cnt);
    }
    const ph = c.id.startsWith('T') ? PIN_HEIGHT : PIN_HEIGHT * 0.6;
    framePoint(fr, ia, 0, 0.001, a); b.copy(a); b.y += ph;
    seg(a, b, fr.s[ia], LINE_KIND.pin);
    b.copy(a); b.y = o.tableY;
    seg(a, b, fr.s[ia], LINE_KIND.drop, 0, 1);
  }
  // start / finish: local frame of the line (forward, left, up) — 3-D coordinates without numbers
  {
    framePoint(fr, 0, 0, 0.0015, a);
    const L = 0.026;
    const fwd = new THREE.Vector3(-fr.lz[0], 0, fr.lx[0]); // forward = left × up ... (sin h, 0, cos h)
    b.copy(a).addScaledVector(fwd, L); seg(a, b, 0, LINE_KIND.axisF);
    b.set(a.x + fr.lx[0] * L, a.y, a.z + fr.lz[0] * L); seg(a, b, 0, LINE_KIND.axisL);
    b.copy(a); b.y += L; seg(a, b, 0, LINE_KIND.axisU);
    // arrow ticks at the end of each axis
    const t = 0.004;
    const ends: [THREE.Vector3, THREE.Vector3, number][] = [
      [a.clone().addScaledVector(fwd, L), new THREE.Vector3(fr.lx[0], 0, fr.lz[0]), LINE_KIND.axisF],
      [new THREE.Vector3(a.x + fr.lx[0] * L, a.y, a.z + fr.lz[0] * L), fwd, LINE_KIND.axisL],
    ];
    for (const [e, side, kind] of ends) {
      const dir = e.clone().sub(a).normalize();
      for (const sgn of [1, -1]) { b.copy(e).addScaledVector(dir, -t).addScaledVector(side, t * 0.6 * sgn); seg(e, b, 0, kind, 1, 1); }
    }
  }
  // measurement lines around the real extent of the circuit, on the glass (no values printed)
  {
    const B = fr.bounds; const y = o.tableY; const m = 0.035; const br = 0.05;
    const x0 = B.minX - m, x1 = B.maxX + m, z0 = B.minZ - m, z1 = B.maxZ + m;
    const corners: [number, number, number, number][] = [[x0, z0, 1, 1], [x1, z0, -1, 1], [x0, z1, 1, -1], [x1, z1, -1, -1]];
    for (const [x, z, sx, sz] of corners) {
      a.set(x, y, z); b.set(x + br * sx, y, z); seg(a, b, 0, LINE_KIND.bracket, 0, 1);
      b.set(x, y, z + br * sz); seg(a, b, 0, LINE_KIND.bracket, 0, 1);
    }
    // dimension line along Z (beside +X) and along X (beside +Z), with end ticks and extension lines
    const dx = x1 + 0.05, dz = z1 + 0.05, tk = 0.012;
    a.set(dx, y, B.minZ); b.set(dx, y, B.maxZ); seg(a, b, 0, LINE_KIND.dimension, 0, 1);
    for (const z of [B.minZ, B.maxZ]) { a.set(dx - tk, y, z); b.set(dx + tk, y, z); seg(a, b, 0, LINE_KIND.dimension, 0.5, 0.5); a.set(B.maxX + 0.01, y, z); b.set(dx + tk * 0.5, y, z); seg(a, b, 0, LINE_KIND.bracket, 0, 1); }
    a.set(B.minX, y, dz); b.set(B.maxX, y, dz); seg(a, b, 0, LINE_KIND.dimension, 0, 1);
    for (const x of [B.minX, B.maxX]) { a.set(x, y, dz - tk); b.set(x, y, dz + tk); seg(a, b, 0, LINE_KIND.dimension, 0.5, 0.5); a.set(x, y, B.maxZ + 0.01); b.set(x, y, dz + tk * 0.5); seg(a, b, 0, LINE_KIND.bracket, 0, 1); }
    // scale marks: every 100 m of real distance (longer every 500 m), along both dimension lines
    const step = 100 * o.scale;
    for (let k = 1; B.minZ + k * step < B.maxZ - step * 0.3; k++) { const L = k % 5 === 0 ? 0.008 : 0.004; a.set(dx - L, y, B.minZ + k * step); b.set(dx, y, B.minZ + k * step); seg(a, b, 0, LINE_KIND.dimension, 0.5, 0.5); }
    for (let k = 1; B.minX + k * step < B.maxX - step * 0.3; k++) { const L = k % 5 === 0 ? 0.008 : 0.004; a.set(B.minX + k * step, y, dz - L); b.set(B.minX + k * step, y, dz); seg(a, b, 0, LINE_KIND.dimension, 0.5, 0.5); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('aS', new THREE.Float32BufferAttribute(S, 1));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(K, 1));
  g.setAttribute('aV', new THREE.Float32BufferAttribute(Vv, 1));
  g.computeBoundingSphere();
  return g;
}

// -------------------------------------------------------------------------------------------------
// Layer 4: sector gates (one translucent frame across the track at the start of each sector)

export const GATE_HEIGHT = 0.03;

/** attributes: position, uv (across, up), aId (sector id), aS */
export function buildGateGeometry(fr: HoloFrame, sectors: TrackLineData['sectors']): THREE.BufferGeometry {
  const P: number[] = []; const UV: number[] = []; const ID: number[] = []; const S: number[] = []; const idx: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  sectors.forEach((sec) => {
    const i = sectionAt(fr, sec.sStart);
    framePoint(fr, i, -1.2, 0.001, a); framePoint(fr, i, 1.2, 0.001, b);
    const base = P.length / 3;
    P.push(a.x, a.y, a.z, b.x, b.y, b.z, a.x, a.y + GATE_HEIGHT, a.z, b.x, b.y + GATE_HEIGHT, b.z);
    UV.push(0, 0, 1, 0, 0, 1, 1, 1);
    for (let k = 0; k < 4; k++) { ID.push(sec.id); S.push(fr.s[i]); }
    idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setAttribute('aId', new THREE.Float32BufferAttribute(ID, 1));
  g.setAttribute('aS', new THREE.Float32BufferAttribute(S, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// -------------------------------------------------------------------------------------------------
// Layer 4: corner reference markers (floating octahedron above each apex + analysis ring on the surface)

/** attributes: position (local offset), normal, aCenter, aPart (0 octahedron, 1 ring), aS, aSeed, aAng */
export function buildMarkerGeometry(fr: HoloFrame, corners: TrackLineData['corners']): THREE.BufferGeometry {
  const P: number[] = []; const Nn: number[] = []; const C: number[] = []; const PT: number[] = []; const S: number[] = []; const SD: number[] = []; const AG: number[] = [];
  const c0 = new THREE.Vector3();
  const octa = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const faces = [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5]];
  const tri = new THREE.Triangle(); const nrm = new THREE.Vector3();
  corners.forEach((c, ci) => {
    const ia = sectionAt(fr, c.sApex); const major = c.id.startsWith('T');
    const ph = major ? PIN_HEIGHT : PIN_HEIGHT * 0.6;
    const r = major ? 0.0065 : 0.0045;
    framePoint(fr, ia, 0, ph + r * 1.3, c0);
    const seed = (ci * 0.618) % 1;
    for (const f of faces) {
      const v = f.map((k) => new THREE.Vector3(octa[k][0] * r, octa[k][1] * r * 1.5, octa[k][2] * r));
      tri.set(v[0], v[1], v[2]); tri.getNormal(nrm);
      for (const q of v) { P.push(q.x, q.y, q.z); Nn.push(nrm.x, nrm.y, nrm.z); C.push(c0.x, c0.y, c0.z); PT.push(0); S.push(fr.s[ia]); SD.push(seed); AG.push(0); }
    }
    // ring on the surface around the apex point of the racing line
    framePoint(fr, ia, 0, 0.0018, c0);
    const r0 = major ? 0.0105 : 0.007, r1 = r0 + 0.0016, M = 48;
    for (let k = 0; k < M; k++) {
      const t0 = (k / M) * Math.PI * 2, t1 = ((k + 1) / M) * Math.PI * 2;
      const q = [[Math.cos(t0) * r0, Math.sin(t0) * r0, k / M], [Math.cos(t0) * r1, Math.sin(t0) * r1, k / M], [Math.cos(t1) * r0, Math.sin(t1) * r0, (k + 1) / M], [Math.cos(t1) * r1, Math.sin(t1) * r1, (k + 1) / M]];
      for (const id of [0, 1, 2, 2, 1, 3]) { P.push(q[id][0], 0, q[id][1]); Nn.push(0, 1, 0); C.push(c0.x, c0.y, c0.z); PT.push(1); S.push(fr.s[ia]); SD.push(seed); AG.push(q[id][2]); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
  g.setAttribute('aCenter', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(PT, 1));
  g.setAttribute('aS', new THREE.Float32BufferAttribute(S, 1));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(SD, 1));
  g.setAttribute('aAng', new THREE.Float32BufferAttribute(AG, 1));
  g.computeBoundingSphere();
  return g;
}
