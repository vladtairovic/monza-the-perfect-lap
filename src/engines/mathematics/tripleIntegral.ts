// Normalised triple integral (mirror of science/monza/integrals.py):
//   Tbar(a) = 1/(dmu dp) * iiint_D 1/v(s, mu, p; a) ds dmu dp,  D = [0, L] x [mu1, mu2] x [p1, p2]
// s: periodic trapezoid (inside the lap simulator); mu, p: Gauss-Legendre.
import { lapTime, makeCase } from './lapSim';
import type { Setup, Track, TripleIntegralResult, Vehicle } from './types';

/** Legendre polynomial P_n(x) and its derivative (three-term recurrence). */
function legendre(n: number, x: number): [number, number] {
  let p0 = 1;
  let p1 = x;
  if (n === 0) return [1, 0];
  for (let k = 2; k <= n; k++) {
    const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
    p0 = p1;
    p1 = p2;
  }
  const dp = (n * (x * p1 - p0)) / (x * x - 1);
  return [p1, dp];
}

/** Gauss-Legendre nodes and weights on [a, b] (Newton iteration on P_n; weights sum to b - a). */
export function gaussLegendre(n: number, a: number, b: number): { nodes: number[]; weights: number[] } {
  const xs: number[] = [];
  const ws: number[] = [];
  for (let i = 1; i <= n; i++) {
    let x = Math.cos((Math.PI * (i - 0.25)) / (n + 0.5));
    for (let it = 0; it < 100; it++) {
      const [pn, dpn] = legendre(n, x);
      const dx = pn / dpn;
      x -= dx;
      if (Math.abs(dx) < 1e-16) break;
    }
    const [, dpn] = legendre(n, x);
    xs.push(x);
    ws.push(2 / ((1 - x * x) * dpn * dpn));
  }
  // ascending order, mapped to [a, b]
  const idx = xs.map((_, k) => k).sort((p, q) => xs[p] - xs[q]);
  return {
    nodes: idx.map((k) => 0.5 * (a + b) + 0.5 * (b - a) * xs[k]),
    weights: idx.map((k) => 0.5 * (b - a) * ws[k]),
  };
}

/** Composite Simpson nodes and weights on [a, b] (n odd). */
export function simpsonNodes(n: number, a: number, b: number): { nodes: number[]; weights: number[] } {
  if (n % 2 === 0) throw new Error('Simpson composta exige número ímpar de nós');
  const hh = (b - a) / (n - 1);
  const nodes = Array.from({ length: n }, (_, k) => a + k * hh);
  const weights = nodes.map((_, k) => ((k === 0 || k === n - 1 ? 1 : k % 2 === 1 ? 4 : 2) * hh) / 3);
  return { nodes, weights };
}

/** Iterated integration of the node matrix T[i][j]: mu first (Tmu), p first (Tp), mean and std. */
export function iterate(
  T: number[][],
  wmu: number[],
  wp: number[],
  dmu: number,
  dp: number,
): { Tmu: number[]; Tp: number[]; Tbar: number; TbarPFirst: number; std: number } {
  const nm = wmu.length;
  const np = wp.length;
  const Tmu = Array.from({ length: np }, (_, j) => {
    let s = 0;
    for (let i = 0; i < nm; i++) s += wmu[i] * T[i][j];
    return s / dmu;
  });
  const Tp = Array.from({ length: nm }, (_, i) => {
    let s = 0;
    for (let j = 0; j < np; j++) s += wp[j] * T[i][j];
    return s / dp;
  });
  let tbar = 0;
  for (let j = 0; j < np; j++) tbar += wp[j] * Tmu[j];
  tbar /= dp;
  let tbarP = 0;
  for (let i = 0; i < nm; i++) tbarP += wmu[i] * Tp[i];
  tbarP /= dmu;
  let second = 0;
  for (let i = 0; i < nm; i++) for (let j = 0; j < np; j++) second += wmu[i] * wp[j] * T[i][j] * T[i][j];
  second /= dmu * dp;
  return { Tmu, Tp, Tbar: tbar, TbarPFirst: tbarP, std: Math.sqrt(Math.max(second - tbar * tbar, 0)) };
}

/** T[i][j] = lap time at (mu_i, p_j) for the setup a. */
export function lapTimeMatrix(track: Track, veh: Vehicle, a: Setup, mu: number[], p: number[]): number[][] {
  return mu.map((m) => p.map((pp) => lapTime(track, makeCase(a.wf, a.wr, m, pp, veh), veh)));
}

export function tripleIntegral(
  track: Track,
  veh: Vehicle,
  a: Setup,
  muRange: [number, number],
  pRange: [number, number],
  nMu = 8,
  nP = 8,
): TripleIntegralResult {
  const gm = gaussLegendre(nMu, muRange[0], muRange[1]);
  const gp = gaussLegendre(nP, pRange[0], pRange[1]);
  const T = lapTimeMatrix(track, veh, a, gm.nodes, gp.nodes);
  const it = iterate(T, gm.weights, gp.weights, muRange[1] - muRange[0], pRange[1] - pRange[0]);
  return {
    muNodes: gm.nodes,
    muWeights: gm.weights,
    pNodes: gp.nodes,
    pWeights: gp.weights,
    T,
    Tmu: it.Tmu,
    Tp: it.Tp,
    Tbar: it.Tbar,
    std: it.std,
  };
}

/** Reconstruct T[i][j] from the 3D domain grid (sum over s-bins of binLength * mean(1/v)). */
export function reconstructFromDomainGrid(binLength: number[], invV: number[][][]): number[][] {
  const ni = invV[0].length;
  const nj = invV[0][0].length;
  const T = Array.from({ length: ni }, () => new Array<number>(nj).fill(0));
  for (let b = 0; b < binLength.length; b++)
    for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) T[i][j] += binLength[b] * invV[b][i][j];
  return T;
}
