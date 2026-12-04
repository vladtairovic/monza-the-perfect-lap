import { useEffect, useState } from 'react';

/** Loads JSON produced by the scientific layer; missing files resolve to null (shown as pending). */
const cache = new Map<string, Promise<unknown>>();
export function loadJson<T>(url: string): Promise<T | null> {
  if (!cache.has(url)) cache.set(url, fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return cache.get(url) as Promise<T | null>;
}
export function useJson<T>(url: string): T | null {
  const [v, setV] = useState<T | null>(null);
  useEffect(() => { let on = true; loadJson<T>(url).then((d) => { if (on) setV(d); }); return () => { on = false; }; }, [url]);
  return v;
}

// ---- shapes of the files written by science/monza/run_all.py (only the fields used here)
export interface SetupInfo { wf: number; wr: number; CLA: number; CDA: number; LD: number; beta: number; balanceFactor: number }
export interface DomainGrid { sBinEdges: number[]; binLength: number[]; mu: number[]; p: number[]; invV: number[][][]; invVRange: [number, number] }
export interface IntegralSetup {
  label: string; setup: SetupInfo; muNodes: number[]; muWeights: number[]; pNodes: number[]; pWeights: number[];
  T: number[][]; Tmu: number[]; Tp: number[]; Tbar: number; stdT: number; Tnominal: number; Tmin: number; Tmax: number;
  iteratedSteps: { id: string; title: string; latex: string; field: string }[]; domainGrid: DomainGrid;
}
export interface TripleIntegral {
  status: string; latex: string;
  domain: { L: number; mu: [number, number]; p: [number, number]; dmu: number; dp: number; volume: number };
  quadrature: { s: string; mu: string; p: string };
  reference: IntegralSetup; optimal: IntegralSetup;
  fubini: { maxDiscreteDiff: number; maxIndependentDiff: number };
  convergence: { gauss: { n: number; Tbar: number; err?: number }[] };
}
export interface Candidate extends SetupInfo { id: string; label: string; Tbar: number; Tnominal: number; deltaVsRef: number; deltaVsRefPct: number; vTerminal: number; rank: number }
export interface Optimization {
  status: string; description: string; method: { grid: string; local: string };
  wf: number[]; wr: number[]; Tbar: number[][]; TbarRange: [number, number];
  aStar: { wf: number; wr: number }; TbarStar: number; aRef: { wf: number; wr: number }; TbarRef: number;
  improvementVsRefS: number; improvementVsRefPct: number; aStarSetup: SetupInfo;
  nelderMead: { path: [number, number][]; iterations: number; evaluations: number };
  hessian: { eigenvalues: number[]; positiveDefinite: boolean };
  candidates: Candidate[];
}
export interface AnalyticExample {
  status: string; steps: { id: string; title: string; latex: string; note?: string; value?: number; unit?: string }[];
  closedForm: { Tbar: number; straightTerm: number; factorP: number; factorMu: number; Tnominal: number };
  comparison: { TbarAnalytic: number; TbarFullModel: number; difference: number };
  segments: { LR: number; L: number; corners: { id: string; name: string; L: number; R: number }[] };
  VR: number; mu0: number;
}
export interface Param { value: number; unit: string; status: string; note?: string; source?: string }
export interface ModelParams { status: string; params: Record<string, Param>; derived?: Record<string, Param>; m?: Param }
export interface LapProfile { status: string; lapTime: number; vMax: number; vMin: number; s: number[]; v: number[]; invV: number[]; t: number[]; ax: number[]; ay: number[]; phase: number[] }
export interface Experiments {
  status: string;
  conditions: Record<string, unknown>;
  setups: Record<string, { label: string; params: Record<string, unknown>; laps: { lapTimeMs: number; sectorsMs: number[]; valid: boolean; telemetry?: string }[]; stats?: { bestMs?: number; meanMs?: number; stdMs?: number; n?: number } }>;
  results?: { improvementPct?: number | null; errorPct?: number | null };
  /** single lap recorded and reported by the author (no telemetry, no setup attribution) */
  authorLap?: { status: string; lapTimeMs: number; laps: number; display: string; game?: string; mode?: string; source: string };
}

export const URLS = {
  integral: '/data/calculations/triple-integral.json',
  optimization: '/data/calculations/optimization.json',
  analytic: '/data/calculations/analytic-example.json',
  params: '/data/calculations/model-params.json',
  nominal: '/data/calculations/lap-nominal.json',
  optimal: '/data/calculations/lap-optimal.json',
  experiments: '/data/experiments/experiments.json',
};

export const pv = (p: ModelParams | null, k: string, fallback = NaN) => p?.params?.[k]?.value ?? p?.derived?.[k]?.value ?? fallback;
