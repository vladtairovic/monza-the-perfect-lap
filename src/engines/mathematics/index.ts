// Mathematics engine: pure functions mirroring science/monza (no Three.js), plus JSON loaders.
export * from './analytic';
export * from './lapSim';
export * from './optimizer';
export * from './params';
export * from './tripleIntegral';
export type * from './types';

import type {
  AnalyticJson,
  Calculations,
  LapJson,
  ModelParamsJson,
  OptimizationJson,
  TripleIntegralJson,
} from './types';

export const CALCULATION_FILES = {
  params: 'model-params.json',
  lapNominal: 'lap-nominal.json',
  lapOptimal: 'lap-optimal.json',
  tripleIntegral: 'triple-integral.json',
  optimization: 'optimization.json',
  analytic: 'analytic-example.json',
} as const;

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null; // offline / missing file: the UI shows the item as pending
  }
}

/**
 * Load every file of public/data/calculations/. Missing files resolve to null (shown as "pending").
 * @param base URL prefix of the data folder (default: Vite BASE_URL + "data/calculations/").
 */
export async function loadCalculations(base?: string): Promise<Calculations> {
  const root = base ?? `${import.meta.env?.BASE_URL ?? '/'}data/calculations/`;
  const [params, lapNominal, lapOptimal, tripleIntegral, optimization, analytic] = await Promise.all([
    fetchJson<ModelParamsJson>(root + CALCULATION_FILES.params),
    fetchJson<LapJson>(root + CALCULATION_FILES.lapNominal),
    fetchJson<LapJson>(root + CALCULATION_FILES.lapOptimal),
    fetchJson<TripleIntegralJson>(root + CALCULATION_FILES.tripleIntegral),
    fetchJson<OptimizationJson>(root + CALCULATION_FILES.optimization),
    fetchJson<AnalyticJson>(root + CALCULATION_FILES.analytic),
  ]);
  return { params, lapNominal, lapOptimal, tripleIntegral, optimization, analytic };
}

/** Linear interpolation of a lap profile at arc length s (periodic, s in [0, L)). */
export function sampleLap(lap: Pick<LapJson, 's' | 'track'>, values: number[], s: number): number {
  const L = lap.track.length;
  const n = lap.s.length;
  const h = L / n;
  const x = ((s % L) + L) % L;
  const i = Math.floor(x / h) % n;
  const f = x / h - Math.floor(x / h);
  return values[i] * (1 - f) + values[(i + 1) % n] * f;
}

/** Car position along the lap at time t (inverts the cumulative time t[] of a lap file). */
export function distanceAtTime(lap: Pick<LapJson, 's' | 't' | 'lapTime' | 'track'>, time: number): number {
  const T = lap.lapTime;
  const L = lap.track.length;
  const tt = ((time % T) + T) % T;
  const t = lap.t;
  let lo = 0;
  let hi = t.length - 1;
  if (tt >= t[hi]) {
    const f = (tt - t[hi]) / (T - t[hi]);
    return lap.s[hi] + f * (L - lap.s[hi]);
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= tt) lo = mid;
    else hi = mid;
  }
  const f = (tt - t[lo]) / (t[hi] - t[lo]);
  return lap.s[lo] + f * (lap.s[hi] - lap.s[lo]);
}
