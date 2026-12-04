/**
 * Iso-contours of a scalar field sampled on a regular grid (the 4 m distance fields of boundary.ts).
 * Pure functions, no Three.js: used by the maquette plinth (outline of the terrain cut, dist = keep) and the
 * telemetry layer (outline of the paved surface), and unit-tested in maqGeoContour.test.ts.
 *
 * Grid convention (same as BoundaryField): value k = j*W + i sits at the cell centre
 * x = minX + (i + 0.5) * cell, z = minZ + (j + 0.5) * cell.
 */
export interface ScalarGrid {
  W: number; H: number; minX: number; minZ: number; cell: number;
  values: ArrayLike<number>;
}

/** closed polyline in the XZ plane (last point is NOT repeated) */
export interface Loop { x: number[]; z: number[] }

/** bilinear sample, identical to boundary.ts `sample()` (and to the GPU LinearFilter of the field texture) */
export function sampleGrid(g: ScalarGrid, x: number, z: number): number {
  const fx = Math.min(Math.max((x - g.minX) / g.cell - 0.5, 0), g.W - 1.001);
  const fz = Math.min(Math.max((z - g.minZ) / g.cell - 0.5, 0), g.H - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, w = fz - j;
  const v = g.values, W = g.W;
  const a = v[j * W + i], b = v[j * W + i + 1], c = v[(j + 1) * W + i], d = v[(j + 1) * W + i + 1];
  return a * (1 - u) * (1 - w) + b * u * (1 - w) + c * (1 - u) * w + d * u * w;
}

/** central-difference gradient of the bilinear field (h in metres) */
export function gradGrid(g: ScalarGrid, x: number, z: number, h = 1): [number, number] {
  return [(sampleGrid(g, x + h, z) - sampleGrid(g, x - h, z)) / (2 * h), (sampleGrid(g, x, z + h) - sampleGrid(g, x, z - h)) / (2 * h)];
}

/**
 * Marching squares with linear interpolation on the cell edges. Returns every closed iso-line
 * (value = iso) as a loop. Saddles are resolved with the cell-centre average. Segments are linked
 * through the shared crossing edges, so each loop is exactly closed.
 */
export function marchingSquares(g: ScalarGrid, iso: number): Loop[] {
  const { W, H, minX, minZ, cell } = g; const v = g.values;
  const px = (i: number) => minX + (i + 0.5) * cell, pz = (j: number) => minZ + (j + 0.5) * cell;
  // crossing point of an edge: key = 2*(j*W+i) (+0 horizontal (i,j)-(i+1,j), +1 vertical (i,j)-(i,j+1))
  const pts = new Map<number, [number, number]>();
  const point = (key: number): [number, number] => {
    let p = pts.get(key);
    if (p) return p;
    const k = key >> 1, i = k % W, j = (k - i) / W;
    const a = v[k];
    if ((key & 1) === 0) { const b = v[k + 1]; const t = (iso - a) / (b - a); p = [px(i) + t * cell, pz(j)]; }
    else { const b = v[k + W]; const t = (iso - a) / (b - a); p = [px(i), pz(j) + t * cell]; }
    pts.set(key, p);
    return p;
  };
  const adj = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    const la = adj.get(a); if (la) la.push(b); else adj.set(a, [b]);
    const lb = adj.get(b); if (lb) lb.push(a); else adj.set(b, [a]);
  };
  for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
    const k = j * W + i;
    const a = v[k], b = v[k + 1], c = v[k + W + 1], d = v[k + W];   // corners: (i,j) (i+1,j) (i+1,j+1) (i,j+1)
    const code = (a >= iso ? 1 : 0) | (b >= iso ? 2 : 0) | (c >= iso ? 4 : 0) | (d >= iso ? 8 : 0);
    if (code === 0 || code === 15) continue;
    const eB = 2 * k, eR = 2 * (k + 1) + 1, eT = 2 * (k + W), eL = 2 * k + 1;   // bottom, right, top, left edges
    switch (code) {
      case 1: case 14: link(eL, eB); break;
      case 2: case 13: link(eB, eR); break;
      case 3: case 12: link(eL, eR); break;
      case 4: case 11: link(eR, eT); break;
      case 6: case 9: link(eB, eT); break;
      case 7: case 8: link(eL, eT); break;
      case 5: case 10: {
        const centre = (a + b + c + d) / 4 >= iso;
        // code 5 = a,c high; code 10 = b,d high
        if ((code === 5) === centre) { link(eL, eT); link(eB, eR); } else { link(eL, eB); link(eR, eT); }
        break;
      }
    }
  }
  const loops: Loop[] = [];
  const seen = new Set<number>();
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop: Loop = { x: [], z: [] };
    let prev = -1, cur = start;
    for (let guard = 0; guard < 4 * adj.size + 4; guard++) {
      seen.add(cur);
      const p = point(cur); loop.x.push(p[0]); loop.z.push(p[1]);
      const nb = adj.get(cur)!;
      const next = nb[0] !== prev ? nb[0] : nb[1];
      prev = cur; cur = next;
      if (cur === start || cur === undefined) break;
    }
    if (loop.x.length >= 3) loops.push(loop);
  }
  return loops;
}

export function loopLength(l: Loop): number {
  let s = 0; const n = l.x.length;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; s += Math.hypot(l.x[j] - l.x[i], l.z[j] - l.z[i]); }
  return s;
}

/** shoelace area in the XZ plane (sign depends on winding) */
export function signedArea(l: Loop): number {
  let a = 0; const n = l.x.length;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += l.x[i] * l.z[j] - l.x[j] * l.z[i]; }
  return a / 2;
}

/** uniform arc-length resampling of a closed loop (step ≈ requested, adjusted to close exactly) */
export function resampleLoop(l: Loop, step: number): Loop {
  const n = l.x.length; const L = loopLength(l);
  const m = Math.max(8, Math.round(L / step)); const ds = L / m;
  const out: Loop = { x: [], z: [] };
  let seg = 0, segStart = 0;
  let segLen = Math.hypot(l.x[1 % n] - l.x[0], l.z[1 % n] - l.z[0]);
  for (let k = 0; k < m; k++) {
    const s = k * ds;
    while (segStart + segLen < s && seg < n - 1) { segStart += segLen; seg++; const a = seg, b = (seg + 1) % n; segLen = Math.hypot(l.x[b] - l.x[a], l.z[b] - l.z[a]); }
    const a = seg, b = (seg + 1) % n; const t = segLen > 1e-9 ? (s - segStart) / segLen : 0;
    out.x.push(l.x[a] + (l.x[b] - l.x[a]) * t); out.z.push(l.z[a] + (l.z[b] - l.z[a]) * t);
  }
  return out;
}

/** Taubin λ|μ smoothing (no shrinkage) of a closed loop */
export function smoothLoop(l: Loop, iterations: number, lambda = 0.5, mu = -0.53): Loop {
  let x = l.x.slice(), z = l.z.slice(); const n = x.length;
  const pass = (f: number) => {
    const nx = new Array<number>(n), nz = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      nx[i] = x[i] + f * ((x[a] + x[b]) / 2 - x[i]);
      nz[i] = z[i] + f * ((z[a] + z[b]) / 2 - z[i]);
    }
    x = nx; z = nz;
  };
  for (let it = 0; it < iterations; it++) { pass(lambda); pass(mu); }
  return { x, z };
}

/** Newton steps that move each vertex back onto the iso-line of the bilinear field */
export function projectToIso(l: Loop, g: ScalarGrid, iso: number, steps = 2): Loop {
  const x = l.x.slice(), z = l.z.slice();
  for (let i = 0; i < x.length; i++) {
    for (let s = 0; s < steps; s++) {
      const f = sampleGrid(g, x[i], z[i]) - iso;
      const [gx, gz] = gradGrid(g, x[i], z[i]);
      const g2 = gx * gx + gz * gz;
      if (g2 < 1e-6) break;
      const k = Math.max(-2, Math.min(2, f / g2));   // clamp: never jump more than ~2 m
      x[i] -= k * gx; z[i] -= k * gz;
    }
  }
  return { x, z };
}

/**
 * Orients the loop so that, walking along it, the field INCREASES to the right-hand normal
 * n = (t.z, −t.x) (t = unit tangent). Returns the loop (possibly reversed).
 */
export function orientIncreasingRight(l: Loop, g: ScalarGrid): Loop {
  const n = l.x.length; let vote = 0;
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 64))) {
    const j = (i + 1) % n; const tx = l.x[j] - l.x[i], tz = l.z[j] - l.z[i]; const tl = Math.hypot(tx, tz) || 1;
    const nx = tz / tl, nz = -tx / tl;
    const mx = (l.x[i] + l.x[j]) / 2, mz = (l.z[i] + l.z[j]) / 2;
    vote += sampleGrid(g, mx + nx * 2, mz + nz * 2) - sampleGrid(g, mx - nx * 2, mz - nz * 2);
  }
  if (vote >= 0) return l;
  return { x: l.x.slice().reverse(), z: l.z.slice().reverse() };
}

/** local radius of curvature (m) at each vertex, from the turning angle */
export function curvatureRadii(l: Loop): Float64Array {
  const n = l.x.length; const r = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const ax = l.x[i] - l.x[a], az = l.z[i] - l.z[a], bx = l.x[b] - l.x[i], bz = l.z[b] - l.z[i];
    const ang = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
    r[i] = ang < 1e-9 ? Infinity : (Math.hypot(ax, az) + Math.hypot(bx, bz)) / 2 / ang;
  }
  return r;
}

/**
 * Rounds the corners tighter than `rMin` (cusps of the distance iso-line between two bulges) with local
 * Laplacian passes, so profiles swept along the loop with offsets up to ~rMin never fold.
 */
export function limitCurvature(l: Loop, rMin: number, maxIter = 80): Loop {
  const x = l.x.slice(), z = l.z.slice(); const n = x.length;
  for (let it = 0; it < maxIter; it++) {
    const r = curvatureRadii({ x, z });
    const mark = new Uint8Array(n); let any = false;
    for (let i = 0; i < n; i++) if (r[i] < rMin) { any = true; for (let k = -3; k <= 3; k++) mark[(i + k + n) % n] = 1; }
    if (!any) break;
    const nx = x.slice(), nz = z.slice();
    for (let i = 0; i < n; i++) if (mark[i]) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      nx[i] = x[i] + 0.5 * ((x[a] + x[b]) / 2 - x[i]); nz[i] = z[i] + 0.5 * ((z[a] + z[b]) / 2 - z[i]);
    }
    for (let i = 0; i < n; i++) { x[i] = nx[i]; z[i] = nz[i]; }
  }
  return { x, z };
}

export interface OutlineOptions {
  /** loops shorter than this are dropped (m) */
  minLength?: number;
  /** resampling step (m) */
  step?: number;
  /** Taubin iterations */
  smooth?: number;
  /** minimum radius of curvature of the result (m); 0 = keep the cusps of the iso-line */
  minRadius?: number;
}

/**
 * Clean outline of an iso-level: marching squares → drop short loops → resample → smooth → project back
 * onto the iso-line → light smoothing → final resample → orientation (field increases to the right).
 */
export function isoOutline(g: ScalarGrid, iso: number, opts: OutlineOptions = {}): Loop[] {
  const minLength = opts.minLength ?? 80, step = opts.step ?? 3, smooth = opts.smooth ?? 6, minRadius = opts.minRadius ?? 0;
  return marchingSquares(g, iso)
    .filter((l) => loopLength(l) >= minLength)
    .map((l) => {
      let o = resampleLoop(l, step);
      o = smoothLoop(o, smooth);
      o = projectToIso(o, g, iso, 2);
      o = smoothLoop(o, 2);
      if (minRadius > 0) { o = limitCurvature(o, minRadius); o = resampleLoop(o, step); o = limitCurvature(o, minRadius * 0.8, 20); }
      o = resampleLoop(o, step);
      return orientIncreasingRight(o, g);
    });
}

/** max |field − iso| over the vertices of a loop (quality check) */
export function isoResidual(l: Loop, g: ScalarGrid, iso: number): number {
  let r = 0;
  for (let i = 0; i < l.x.length; i++) r = Math.max(r, Math.abs(sampleGrid(g, l.x[i], l.z[i]) - iso));
  return r;
}
