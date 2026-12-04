// Quasi-steady-state point-mass lap simulator (mirror of science/monza/lapsim.py, same arithmetic).
//   v_c^2 = mu_eff g cos(theta) / (|kappa| - mu_eff rho C_LA / (2m))  if the denominator > 0, else +inf (vCap)
//   forward pass:  du/ds = 2 [min(p P(v)/v, traction) - D - R]/m - 2 g sin(theta)    (Heun, u = v^2)
//   backward pass: -du/ds = 2 [braking + D + R]/m + 2 g sin(theta)                   (Heun, u = v^2)
//   v = min(forward, backward);  T = h * sum(1/v)  (periodic trapezoid rule)
import { aero } from './params';
import type { LapCase, LapResult, RacingLine, Track, Vehicle } from './types';

const V_MIN = 1.0;

export function gaussianKernel(sigma: number, h: number): Float64Array {
  if (sigma <= 0) return Float64Array.of(1);
  const m = Math.ceil((4.0 * sigma) / h);
  const w = new Float64Array(2 * m + 1);
  let sum = 0;
  for (let j = -m; j <= m; j++) {
    const x = (j * h) / sigma;
    w[j + m] = Math.exp(-0.5 * x * x);
    sum += w[j + m];
  }
  for (let k = 0; k < w.length; k++) w[k] /= sum;
  return w;
}

/** Periodic convolution with a unit-mass Gaussian kernel (preserves integral of kappa ds). */
export function periodicSmooth(x: ArrayLike<number>, sigma: number, h: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n);
  const w = gaussianKernel(sigma, h);
  if (w.length === 1) {
    for (let i = 0; i < n; i++) out[i] = x[i];
    return out;
  }
  const m = (w.length - 1) / 2;
  for (let t = 0; t < w.length; t++) {
    const shift = t - m;
    const wt = w[t];
    for (let i = 0; i < n; i++) out[i] += wt * x[(((i + shift) % n) + n) % n];
  }
  return out;
}

/** Build the periodic model track from the racing line (filtered curvature, grade from elevation). */
export function prepareTrack(line: RacingLine, sigmaKappa: number): Track {
  const n = line.kappa.length;
  const h = line.length / n;
  const kappa = periodicSmooth(line.kappa, sigmaKappa, h);
  const absKappa = new Float64Array(n);
  const sinTheta = new Float64Array(n);
  const cosTheta = new Float64Array(n);
  const s = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    absKappa[i] = Math.abs(kappa[i]);
    sinTheta[i] = (line.y[(i + 1) % n] - line.y[(i - 1 + n) % n]) / (2.0 * h);
    cosTheta[i] = Math.sqrt(1.0 - sinTheta[i] * sinTheta[i]);
    s[i] = i * h;
  }
  return { n, h, length: line.length, s, kappa, absKappa, sinTheta, cosTheta, sigmaKappa };
}

/** Flat periodic track with constant curvature (tests and didactic examples). */
export function syntheticTrack(length: number, n: number, kappa = 0, grade = 0): Track {
  const k = new Float64Array(n).fill(kappa);
  return {
    n,
    h: length / n,
    length,
    s: Float64Array.from({ length: n }, (_, i) => (i * length) / n),
    kappa: k,
    absKappa: k.map(Math.abs),
    sinTheta: new Float64Array(n).fill(grade),
    cosTheta: new Float64Array(n).fill(Math.sqrt(1 - grade * grade)),
    sigmaKappa: 0,
  };
}

/** mu_eff = mu * mu0 * (1 - k_b (beta - beta0)^2); coefficients from the setup map. */
export function makeCase(wf: number, wr: number, mu: number, p: number, veh: Vehicle): LapCase {
  const a = aero(wf, wr, veh);
  return { muEff: mu * veh.mu0 * a.balanceFactor, cla: a.CLA, cda: a.CDA, beta: a.beta, pfac: p };
}

export function powerAvailable(v: number, pfac: number, veh: Vehicle): number {
  const frac = Math.min(Math.max((veh.vTaperEnd - v) / (veh.vTaperEnd - veh.vTaperStart), 0), 1);
  return pfac * veh.etaDrive * (veh.PICE + veh.phiDeploy * veh.PK * frac);
}

export function cornerSpeed(absKappa: number, cosTheta: number, muEff: number, cla: number, veh: Vehicle): number {
  const den = absKappa - (muEff * veh.rho * cla) / (2.0 * veh.mass);
  if (!(den > 0)) return veh.vCap;
  return Math.min(Math.sqrt((muEff * veh.g * cosTheta) / den), veh.vCap);
}

/** Straight-line terminal speed (bisection, same as the Python reference). */
export function terminalSpeed(cla: number, cda: number, pfac: number, veh: Vehicle, grade = 0): number {
  const resid = (v: number): number => {
    const n = veh.mass * veh.g * Math.sqrt(1 - grade * grade) + 0.5 * veh.rho * cla * v * v;
    return (
      powerAvailable(v, pfac, veh) -
      (0.5 * veh.rho * cda * v ** 3 + veh.Crr * n * v + veh.mass * veh.g * grade * v)
    );
  };
  let lo = 1.0;
  let hi = veh.vCap;
  for (let k = 0; k < 200; k++) {
    const mid = 0.5 * (lo + hi);
    if (resid(mid) > 0) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Full simulation of one case (flying lap: passes repeated until the start speed converges). */
export function simulateLap(track: Track, c: LapCase, veh: Vehicle, maxIter = 30, tol = 1e-10): LapResult {
  const { n, h } = track;
  const m = veh.mass;
  const g = veh.g;
  const q = 0.5 * veh.rho;
  const crr = veh.Crr;
  const mu = c.muEff;
  const qcla = q * c.cla;
  const qclar = q * c.cla * (1.0 - c.beta);
  const qcda = q * c.cda;
  const twoH = 2.0 * h;
  const vmin2 = V_MIN * V_MIN;
  const pkSlope = (veh.etaDrive * veh.phiDeploy * veh.PK) / (veh.vTaperEnd - veh.vTaperStart);
  const pIce = veh.etaDrive * veh.PICE;
  const pK = veh.etaDrive * veh.phiDeploy * veh.PK;
  const v2e = veh.vTaperEnd;

  const ak = track.absKappa;
  const W = new Float64Array(n);
  const Wr = new Float64Array(n);
  const Gs = new Float64Array(n);
  const vc = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    W[i] = m * g * track.cosTheta[i];
    Wr[i] = (1.0 - veh.beta0) * m * g * track.cosTheta[i];
    Gs[i] = g * track.sinTheta[i];
    vc[i] = cornerSpeed(ak[i], track.cosTheta[i], mu, c.cla, veh);
  }

  const pOverV = (v: number): number => {
    const pk = Math.min(Math.max((v2e - v) * pkSlope, 0.0), pK);
    return (c.pfac * (pIce + pk)) / Math.max(v, V_MIN);
  };
  const acc = (v: number, k: number): number => {
    const v2 = v * v;
    const nl = W[k] + qcla * v2;
    const r = Math.min((m * v2 * ak[k]) / (mu * nl), 1.0);
    const lon = Math.sqrt(1.0 - r * r);
    const ftr = mu * (Wr[k] + qclar * v2) * lon;
    const fd = Math.min(ftr, pOverV(v));
    return (fd - qcda * v2 - crr * nl) / m - Gs[k];
  };
  const dec = (v: number, k: number): number => {
    const v2 = v * v;
    const nl = W[k] + qcla * v2;
    const fmax = mu * nl;
    const r = Math.min((m * v2 * ak[k]) / fmax, 1.0);
    const lon = Math.sqrt(1.0 - r * r);
    return (fmax * lon + qcda * v2 + crr * nl) / m + Gs[k];
  };

  // forward pass
  const vf = new Float64Array(n);
  let v0 = vc[0];
  let itF = 0;
  for (itF = 1; itF <= maxIter; itF++) {
    let v = v0;
    vf[0] = v;
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : 0;
      const u0 = v * v;
      const a1 = acc(v, i);
      const vp = Math.min(Math.sqrt(Math.max(u0 + twoH * a1, vmin2)), vc[j]);
      const a2 = acc(vp, j);
      v = Math.min(Math.sqrt(Math.max(u0 + h * (a1 + a2), vmin2)), vc[j]);
      if (j) vf[j] = v;
    }
    const done = Math.abs(v - v0) < tol;
    v0 = v;
    if (done) break;
  }
  if (itF > maxIter) itF = maxIter;

  // backward pass
  const vb = new Float64Array(n);
  let vn = vc[0];
  let itB = 0;
  for (itB = 1; itB <= maxIter; itB++) {
    let v = vn;
    for (let i = n - 1; i >= 0; i--) {
      const j = i + 1 < n ? i + 1 : 0;
      const u0 = v * v;
      const d1 = dec(v, j);
      const vp = Math.min(Math.sqrt(Math.max(u0 + twoH * d1, vmin2)), vc[i]);
      const d2 = dec(vp, i);
      v = Math.min(Math.sqrt(Math.max(u0 + h * (d1 + d2), vmin2)), vc[i]);
      vb[i] = v;
    }
    const done = Math.abs(v - vn) < tol;
    vn = v;
    if (done) break;
  }
  if (itB > maxIter) itB = maxIter;

  const v = new Float64Array(n);
  const invV = new Float64Array(n);
  const t = new Float64Array(n);
  let lap = 0;
  for (let i = 0; i < n; i++) {
    v[i] = Math.min(vf[i], vb[i]);
    invV[i] = 1.0 / v[i];
    lap += invV[i];
  }
  for (let i = 1; i < n; i++) t[i] = t[i - 1] + 0.5 * h * (invV[i - 1] + invV[i]);
  return {
    v,
    vCorner: vc,
    vForward: vf,
    vBackward: vb,
    invV,
    t,
    lapTime: h * lap,
    iterations: { forward: itF, backward: itB },
  };
}

/** Lap time T = integral_0^L ds / v for one case. */
export function lapTime(track: Track, c: LapCase, veh: Vehicle): number {
  return simulateLap(track, c, veh).lapTime;
}
