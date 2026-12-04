// The TypeScript mirror must reproduce the Python reference (public/data/calculations/*.json) within
// 1e-6 relative. Run: npx vitest run src/engines/mathematics
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PARAMS,
  aero,
  balancedWf,
  closedForm,
  cornerSpeed,
  distanceAtTime,
  gaussLegendre,
  goldenSection,
  gridSearch,
  hessianFD,
  makeCase,
  nelderMead,
  prepareTrack,
  reconstructFromDomainGrid,
  simulateLap,
  syntheticTrack,
  terminalSpeed,
  tripleIntegral,
  vehicleFrom,
} from './index';
import type { AnalyticJson, LapJson, ModelParamsJson, OptimizationJson, RacingLine, TripleIntegralJson } from './types';

const ROOT = resolve(__dirname, '../../..');
const read = <T>(rel: string): T => JSON.parse(readFileSync(resolve(ROOT, rel), 'utf-8')) as T;
const calc = (f: string) => `public/data/calculations/${f}`;
const haveData = existsSync(resolve(ROOT, calc('triple-integral.json')));
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe.runIf(haveData)('mirror of the Python model', () => {
  const line = read<RacingLine>('public/data/track/monza-line.json');
  const mp = read<ModelParamsJson>(calc('model-params.json'));
  const nominal = read<LapJson>(calc('lap-nominal.json'));
  const optimal = read<LapJson>(calc('lap-optimal.json'));
  const ti = read<TripleIntegralJson>(calc('triple-integral.json'));
  const opt = read<OptimizationJson>(calc('optimization.json'));
  const veh = vehicleFrom(mp.params);
  const track = prepareTrack(line, mp.params.sigmaKappa.value);
  const muR: [number, number] = [mp.params.muMin.value, mp.params.muMax.value];
  const pR: [number, number] = [mp.params.pMin.value, mp.params.pMax.value];

  it('default TS parameters equal model-params.json (uncalibrated values)', () => {
    if (mp.calibration.used) return;
    for (const [k, e] of Object.entries(DEFAULT_PARAMS)) {
      expect(mp.params[k], k).toBeDefined();
      expect(Math.abs(mp.params[k].value - e.value), k).toBeLessThan(1e-12 * Math.max(1, Math.abs(e.value)));
    }
    expect(mp.m.value).toBeCloseTo(798, 10);
  });

  it('filtered curvature and grade match the Python preprocessing', () => {
    expect(track.n).toBe(nominal.s.length);
    let maxK = 0;
    let maxG = 0;
    for (let i = 0; i < track.n; i++) {
      maxK = Math.max(maxK, Math.abs(track.kappa[i] - nominal.kappaModel[i]));
      maxG = Math.max(maxG, Math.abs(track.sinTheta[i] - nominal.grade[i]));
    }
    expect(maxK).toBeLessThan(1e-8); // JSON rounded to 8 decimals
    expect(maxG).toBeLessThan(1e-8);
  });

  it('nominal and optimal lap times match within 1e-6 relative', () => {
    for (const lap of [nominal, optimal]) {
      const r = simulateLap(track, makeCase(lap.setup.wf, lap.setup.wr, 1, 1, veh), veh);
      expect(rel(r.lapTime, lap.lapTime)).toBeLessThan(1e-6);
      let maxDv = 0;
      for (let i = 0; i < track.n; i++) maxDv = Math.max(maxDv, Math.abs(r.v[i] - lap.v[i]));
      expect(maxDv).toBeLessThan(1e-5);
      expect(Math.abs(r.t[track.n - 1] - lap.t[track.n - 1])).toBeLessThan(1e-5);
    }
  });

  it('Gauss-Legendre nodes and weights match numpy', () => {
    const g = gaussLegendre(8, muR[0], muR[1]);
    g.nodes.forEach((x, k) => expect(Math.abs(x - ti.reference.muNodes[k])).toBeLessThan(1e-14));
    g.weights.forEach((w, k) => expect(Math.abs(w - ti.reference.muWeights[k])).toBeLessThan(1e-14));
  });

  it('triple integral Tbar (reference and optimum) matches within 1e-6 relative', () => {
    for (const block of [ti.reference, ti.optimal]) {
      const r = tripleIntegral(track, veh, block.setup, muR, pR, 8, 8);
      expect(rel(r.Tbar, block.Tbar)).toBeLessThan(1e-6);
      r.Tmu.forEach((x, j) => expect(rel(x, block.Tmu[j])).toBeLessThan(1e-6));
    }
    expect(rel(ti.optimal.Tbar, opt.TbarStar)).toBeLessThan(1e-12);
    expect(opt.TbarStar).toBeLessThan(opt.TbarRef);
  });

  it('3D domain grid reconstructs T[i][j]', () => {
    const T = reconstructFromDomainGrid(ti.reference.domainGrid.binLength, ti.reference.domainGrid.invV);
    T.forEach((row, i) => row.forEach((x, j) => expect(rel(x, ti.reference.T[i][j])).toBeLessThan(1e-9)));
  });

  it('analytic closed form matches analytic-example.json', () => {
    const an = read<AnalyticJson>(calc('analytic-example.json'));
    const cf = closedForm(an.segments.LR, an.VR, an.segments.corners, an.mu0, an.g, an.muRange, an.pRange);
    expect(rel(cf.Tbar, an.closedForm.Tbar)).toBeLessThan(1e-12);
    expect(rel(cf.Tbar, an.sympy.value)).toBeLessThan(1e-10);
  });

  it('distanceAtTime inverts the cumulative time', () => {
    const k = 1234;
    expect(Math.abs(distanceAtTime(nominal, nominal.t[k]) - nominal.s[k])).toBeLessThan(1e-6);
  });
});

describe('closed-form sanity (independent of the JSON)', () => {
  const veh = vehicleFrom(DEFAULT_PARAMS);

  it('constant-radius corner without resistances is driven at v_c', () => {
    const R = 100;
    const track = syntheticTrack(2 * Math.PI * R, 1000, -1 / R);
    const v0 = { ...veh, Crr: 0 };
    const c = { muEff: 1.75, cla: 3.65, cda: 0, beta: 0.45, pfac: 1 };
    const vc = Math.sqrt((1.75 * veh.g) / (1 / R - (1.75 * veh.rho * 3.65) / (2 * veh.mass)));
    expect(Math.abs(cornerSpeed(1 / R, 1, 1.75, 3.65, veh) - vc)).toBeLessThan(1e-12);
    const r = simulateLap(track, c, v0);
    expect(Math.max(...Array.from(r.v, (x) => Math.abs(x - vc)))).toBeLessThan(1e-9);
  });

  it('straight-line terminal speed equals the power balance', () => {
    const a = aero(0.5, 0.5, veh);
    const track = syntheticTrack(20000, 4000);
    const r = simulateLap(track, makeCase(0.5, 0.5, 1, 1, veh), veh);
    const vt = terminalSpeed(a.CLA, a.CDA, 1, veh);
    expect(rel(r.v[track.n - 1], vt)).toBeLessThan(1e-9);
  });

  it('balanced line gives beta = beta0 inside the box', () => {
    for (const wr of [0, 0.5, 1]) {
      const wf = balancedWf(wr, veh);
      expect(wf).toBeGreaterThanOrEqual(0);
      expect(wf).toBeLessThanOrEqual(1);
      expect(Math.abs(aero(wf, wr, veh).beta - veh.beta0)).toBeLessThan(1e-12);
    }
  });

  it('optimiser finds a known minimum', () => {
    const f = (x: [number, number]) => 2 * (x[0] - 0.3) ** 2 + (x[1] - 0.7) ** 2 + 0.5 * (x[0] - 0.3) * (x[1] - 0.7) + 88;
    const g = gridSearch(f, 21);
    expect(g.best.x[0]).toBeCloseTo(0.3, 10);
    const nm = nelderMead(f, [0.8, 0.2], { xatol: 1e-6, fatol: 1e-12 });
    expect(Math.abs(nm.x[0] - 0.3)).toBeLessThan(1e-4);
    expect(Math.abs(nm.x[1] - 0.7)).toBeLessThan(1e-4);
    const box = nelderMead((x) => (x[0] - 1.3) ** 2 + (x[1] - 0.5) ** 2, [0.5, 0.5], { xatol: 1e-7, fatol: 1e-12 });
    expect(Math.abs(box.x[0] - 1)).toBeLessThan(1e-4);
    const gs = goldenSection((x) => (x - 0.37) ** 2, 0, 1, 1e-9);
    expect(Math.abs(gs.x - 0.37)).toBeLessThan(1e-6);
    const h = hessianFD(f, [0.3, 0.7], 0.05);
    expect(h.H[0][0]).toBeCloseTo(4, 8);
    expect(h.eigenvalues[0]).toBeGreaterThan(0);
  });
});
