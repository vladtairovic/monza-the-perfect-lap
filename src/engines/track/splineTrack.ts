/**
 * C²-continuous, arc-length-parametrised closed spline of the racing line (no Three.js imports).
 *
 * The line in monza-line.json is sampled every ≈ 2 m from the rubber groove of the 3D model. Those
 * samples carry centimetre wiggles with 10–20 m wavelength (geometric heading noise up to 0.23 rad
 * between consecutive samples), which became yaw jitter and lateral shake of the car and of every
 * car-mounted camera. Construction:
 *
 *  1. Periodic Whittaker–Henderson smoothing of x, z (and, more strongly, y):
 *       minimise Σ|P_i − X_i|² + λ Σ|Δ³P_i|²   (Δ³ ≈ ds³·dκ/ds: penalises curvature changes,
 *     preserves constant-radius arcs, so apexes do not shrink as with a Gaussian blur).
 *     The system (I + λ DᵀD) P = X is circulant, so it is solved exactly as a convolution with a
 *     precomputed kernel (inverse DFT of 1 / (1 + λ (2 − 2cos ω)³)).
 *  2. The smoothed points are interpolated by a uniform periodic cubic B-spline (C² everywhere):
 *     control points C solve (C_{i−1} + 4 C_i + C_{i+1}) / 6 = P_i, folded into the same kernel.
 *  3. Arc-length re-parametrisation: cumulative length on a dense LUT (4 sub-steps per span, 3-point
 *     Gauss–Legendre per sub-step); u(s) is a cubic Hermite in each LUT cell using du/ds = 1/|P'(u)|,
 *     so u(s) is C¹ and |dP/ds| = 1 to ~1e-7.
 *  4. Arc length is rescaled to the published closed-loop length (s semantics unchanged, s = 0 at the
 *     start/finish line, which is u = 0, the first data sample).
 */

export interface SplineOptions {
  /** smoothing weight for x/z (samples⁶ units, order-3 penalty); 0 = interpolate the samples */
  lambdaXZ?: number;
  /** cap (m) on the distance between the smoothed line and the source samples */
  maxDev?: number;
  /** smoothing weight for elevation */
  lambdaY?: number;
  /** LUT sub-steps per spline span */
  sub?: number;
}

export interface SplineEval {
  x: number; y: number; z: number;
  /** unit tangent (3D) */
  tx: number; ty: number; tz: number;
  /** heading = atan2(dx, dz) (rad) */
  heading: number;
  /** signed horizontal curvature dh/ds (1/m), + = turning left */
  kappa: number;
  /** dy/ds */
  slope: number;
}

/** periodic kernel h with  P = h ⊛ X  solving (I + λ DᵀD) B P = X  (B = B-spline interpolation) */
function periodicKernel(n: number, lambda: number, order: number, bspline: boolean, tol = 1e-12): Float64Array {
  const cosT = new Float64Array(n);
  for (let k = 0; k < n; k++) cosT[k] = Math.cos((2 * Math.PI * k) / n);
  const H = new Float64Array(n);
  for (let m = 0; m < n; m++) {
    const c = cosT[m];
    let eig = 1 + lambda * Math.pow(2 - 2 * c, order);
    if (bspline) eig *= (4 + 2 * c) / 6;
    H[m] = 1 / eig;
  }
  // h_j = (1/n) Σ_m H_m cos(2π m j / n)   (H is even in m, so the transform is real)
  const half = Math.floor(n / 2);
  const h = new Float64Array(half + 1);
  for (let j = 0; j <= half; j++) {
    let acc = 0; let idx = 0;
    for (let m = 0; m < n; m++) { acc += H[m] * cosT[idx]; idx += j; if (idx >= n) idx -= n; }
    h[j] = acc / n;
  }
  let w = half;
  const h0 = Math.abs(h[0]);
  while (w > 1 && Math.abs(h[w]) < tol * h0) w--;
  return h.slice(0, w + 1);
}

/**
 * Weighted periodic Whittaker smoother:  (W + λ DᵀD) P = W X  with the order-3 stencil
 * DᵀD = [−1, 6, −15, 20, −15, 6, −1]. The loop is unrolled with `pad` samples of wrap-around on
 * each side and solved by a banded LDLᵀ (bandwidth 3); the influence of the open ends decays far
 * inside the padding, so the central n values are the periodic solution to round-off.
 */
function weightedWhittaker(x: ArrayLike<number>, w: ArrayLike<number>, lambda: number, pad: number): Float64Array {
  const n = x.length; const N = n + 2 * pad;
  const st = [20, -15, 6, -1];
  const D = new Float64Array(N); const Lb = new Float64Array(N * 4); // Lb[i*4+k] = L(i, i−k)
  const wi = (i: number) => w[(((i - pad) % n) + n) % n];
  const A = (i: number, j: number) => (i === j ? wi(i) : 0) + lambda * st[Math.abs(i - j)];
  for (let i = 0; i < N; i++) {
    for (let k = 3; k >= 1; k--) {
      const j = i - k; if (j < 0) continue;
      let acc = A(i, j);
      for (let m = Math.max(0, i - 3); m < j; m++) acc -= Lb[i * 4 + (i - m)] * Lb[j * 4 + (j - m)] * D[m];
      Lb[i * 4 + k] = acc / D[j];
    }
    let di = A(i, i);
    for (let m = Math.max(0, i - 3); m < i; m++) { const l = Lb[i * 4 + (i - m)]; di -= l * l * D[m]; }
    D[i] = di;
  }
  const y = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const g = (((i - pad) % n) + n) % n;
    let acc = wi(i) * x[g];
    for (let m = Math.max(0, i - 3); m < i; m++) acc -= Lb[i * 4 + (i - m)] * y[m];
    y[i] = acc;
  }
  for (let i = 0; i < N; i++) y[i] /= D[i];
  for (let i = N - 1; i >= 0; i--) {
    let acc = y[i];
    for (let j = i + 1; j <= Math.min(N - 1, i + 3); j++) acc -= Lb[j * 4 + (j - i)] * y[j];
    y[i] = acc;
  }
  return y.slice(pad, pad + n);
}

/**
 * Deviation-capped smoothing of the horizontal line: strong smoothing (λ) everywhere, with the
 * fidelity weight raised locally (iteratively re-weighted) wherever the smoothed line would move
 * more than `maxDev` metres away from the measured groove — tight chicanes keep their geometry,
 * straights and fast bends lose their centimetre wiggles.
 */
export function smoothCapped(x: ArrayLike<number>, z: ArrayLike<number>, lambda: number, maxDev: number, rounds = 16) {
  const n = x.length; const w = new Float64Array(n).fill(1);
  let px: Float64Array = new Float64Array(0), pz: Float64Array = new Float64Array(0); let worst = Infinity;
  for (let r = 0; r < rounds; r++) {
    px = weightedWhittaker(x, w, lambda, 400); pz = weightedWhittaker(z, w, lambda, 400);
    worst = 0; const f = new Float64Array(n);
    for (let i = 0; i < n; i++) { const dev = Math.hypot(px[i] - x[i], pz[i] - z[i]); worst = Math.max(worst, dev); f[i] = dev > maxDev ? (dev / maxDev) ** 2 : 1; }
    if (worst <= maxDev * 1.1) break;
    // spread each increase over ±4 samples so the weights vary smoothly along the line
    for (let i = 0; i < n; i++) { let m = 1; for (let j = -4; j <= 4; j++) m = Math.max(m, f[(i + j + n) % n]); w[i] *= m; }
  }
  return { px, pz, worst };
}

function convolvePeriodic(x: ArrayLike<number>, h: Float64Array): Float64Array {
  const n = x.length; const w = h.length - 1; const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = h[0] * x[i];
    for (let j = 1; j <= w; j++) acc += h[j] * (x[(i - j + n * 8) % n] + x[(i + j) % n]);
    out[i] = acc;
  }
  return out;
}

// 3-point Gauss–Legendre on [0, 1]
const GL_X = [0.5 - Math.sqrt(0.15), 0.5, 0.5 + Math.sqrt(0.15)];
const GL_W = [5 / 18, 8 / 18, 5 / 18];

export class ClosedArcSpline {
  readonly n: number;
  /** control points */
  readonly cx: Float64Array; readonly cy: Float64Array; readonly cz: Float64Array;
  /** smoothed points the spline interpolates at u = i */
  readonly px: Float64Array; readonly py: Float64Array; readonly pz: Float64Array;
  /** largest horizontal distance (m) between a smoothed node and its source sample */
  readonly fitDeviation: number;
  /** natural arc length of the spline */
  readonly naturalLength: number;
  /** published loop length that s is measured in */
  readonly length: number;
  private readonly sub: number;
  private readonly lutA: Float64Array; // natural arc length at LUT node k (u = k / sub)
  private readonly lutD: Float64Array; // du/da at node k
  private readonly scale: number;      // natural / published

  constructor(x: ArrayLike<number>, y: ArrayLike<number>, z: ArrayLike<number>, length: number, opts: SplineOptions = {}) {
    const n = (this.n = x.length);
    const lxz = opts.lambdaXZ ?? 1500; const ly = opts.lambdaY ?? 4000;
    this.sub = opts.sub ?? 4;
    if (lxz > 0) { const r = smoothCapped(x, z, lxz, opts.maxDev ?? 0.3); this.px = r.px; this.pz = r.pz; this.fitDeviation = r.worst; }
    else { this.px = Float64Array.from(x); this.pz = Float64Array.from(z); this.fitDeviation = 0; }
    this.py = convolvePeriodic(y, periodicKernel(n, ly, 3, false));
    const kb = periodicKernel(n, 0, 1, true);
    this.cx = convolvePeriodic(this.px, kb); this.cy = convolvePeriodic(this.py, kb); this.cz = convolvePeriodic(this.pz, kb);

    const M = n * this.sub;
    this.lutA = new Float64Array(M + 1); this.lutD = new Float64Array(M + 1);
    const d = { x: 0, y: 0, z: 0 };
    const speed = (u: number) => { this.deriv1(u, d); return Math.hypot(d.x, d.y, d.z); };
    let acc = 0; const du = 1 / this.sub;
    for (let k = 0; k < M; k++) {
      const u0 = k * du;
      this.lutA[k] = acc; this.lutD[k] = 1 / speed(u0);
      let seg = 0; for (let g = 0; g < 3; g++) seg += GL_W[g] * speed(u0 + GL_X[g] * du);
      acc += seg * du;
    }
    this.lutA[M] = acc; this.lutD[M] = this.lutD[0];
    this.naturalLength = acc;
    this.length = length;
    this.scale = acc / length;
  }

  private basis(u: number): [number, number, number, number, number, number, number] {
    const n = this.n;
    let uu = u % n; if (uu < 0) uu += n;
    const i = Math.floor(uu); const t = uu - i;
    const i0 = (i - 1 + n) % n, i1 = i % n, i2 = (i + 1) % n, i3 = (i + 2) % n;
    return [i0, i1, i2, i3, t, 0, 0];
  }

  /** position at spline parameter u */
  point(u: number, o: { x: number; y: number; z: number }) {
    const [a, b, c, d, t] = this.basis(u);
    const t2 = t * t, t3 = t2 * t, mt = 1 - t;
    const b0 = (mt * mt * mt) / 6, b1 = (3 * t3 - 6 * t2 + 4) / 6, b2 = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, b3 = t3 / 6;
    o.x = b0 * this.cx[a] + b1 * this.cx[b] + b2 * this.cx[c] + b3 * this.cx[d];
    o.y = b0 * this.cy[a] + b1 * this.cy[b] + b2 * this.cy[c] + b3 * this.cy[d];
    o.z = b0 * this.cz[a] + b1 * this.cz[b] + b2 * this.cz[c] + b3 * this.cz[d];
    return o;
  }

  deriv1(u: number, o: { x: number; y: number; z: number }) {
    const [a, b, c, d, t] = this.basis(u);
    const t2 = t * t, mt = 1 - t;
    const b0 = -(mt * mt) / 2, b1 = (3 * t2 - 4 * t) / 2, b2 = (-3 * t2 + 2 * t + 1) / 2, b3 = t2 / 2;
    o.x = b0 * this.cx[a] + b1 * this.cx[b] + b2 * this.cx[c] + b3 * this.cx[d];
    o.y = b0 * this.cy[a] + b1 * this.cy[b] + b2 * this.cy[c] + b3 * this.cy[d];
    o.z = b0 * this.cz[a] + b1 * this.cz[b] + b2 * this.cz[c] + b3 * this.cz[d];
    return o;
  }

  deriv2(u: number, o: { x: number; y: number; z: number }) {
    const [a, b, c, d, t] = this.basis(u);
    const b0 = 1 - t, b1 = 3 * t - 2, b2 = -3 * t + 1, b3 = t;
    o.x = b0 * this.cx[a] + b1 * this.cx[b] + b2 * this.cx[c] + b3 * this.cx[d];
    o.y = b0 * this.cy[a] + b1 * this.cy[b] + b2 * this.cy[c] + b3 * this.cy[d];
    o.z = b0 * this.cz[a] + b1 * this.cz[b] + b2 * this.cz[c] + b3 * this.cz[d];
    return o;
  }

  wrap(s: number) { const L = this.length; return ((s % L) + L) % L; }

  /** spline parameter u ∈ [0, n) at published arc length s (C¹ in s) */
  uAt(s: number): number {
    const a = this.wrap(s) * this.scale;
    const A = this.lutA; const M = A.length - 1;
    let k = Math.min(M - 1, Math.floor((a / this.naturalLength) * M));
    while (k > 0 && A[k] > a) k--;
    while (k < M - 1 && A[k + 1] <= a) k++;
    const h = A[k + 1] - A[k]; const t = h > 0 ? (a - A[k]) / h : 0;
    const du = 1 / this.sub;
    // cubic Hermite for u(a) on the cell: u(0) = k du, u(1) = (k + 1) du, u' = du/da · h
    const m0 = this.lutD[k] * h, m1 = this.lutD[k + 1] * h;
    const t2 = t * t, t3 = t2 * t;
    const uLocal = (-2 * t3 + 3 * t2) * du + (t3 - 2 * t2 + t) * m0 + (t3 - t2) * m1;
    return k * du + uLocal;
  }

  private d1 = { x: 0, y: 0, z: 0 };
  private d2 = { x: 0, y: 0, z: 0 };

  evaluate(s: number, o: SplineEval): SplineEval {
    const u = this.uAt(s);
    this.point(u, o);
    const d1 = this.deriv1(u, this.d1), d2 = this.deriv2(u, this.d2);
    const sp = Math.hypot(d1.x, d1.y, d1.z);
    o.tx = d1.x / sp; o.ty = d1.y / sp; o.tz = d1.z / sp;
    o.heading = Math.atan2(d1.x, d1.z);
    const hz = d1.x * d1.x + d1.z * d1.z;
    const dsdu = sp / this.scale; // published metres per unit u
    o.kappa = hz > 1e-12 ? ((d1.z * d2.x - d1.x * d2.z) / hz) / dsdu : 0;
    o.slope = d1.y / dsdu;
    return o;
  }
}
