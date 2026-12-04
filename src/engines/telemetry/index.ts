/**
 * Telemetry engine: loaders and interpolators for the recorded-lap JSON (AGENTS.md 4.3).
 * Pure TypeScript, no Three.js. Every number comes from public/data; nothing is synthesised here.
 */
import type {
  DeltaTrace,
  ExperimentsFile,
  ExperimentsSummary,
  LapEntry,
  ModelFrameTrack,
  SetupKey,
  SetupSummary,
  TelemetryLap,
  TelemetrySample,
  TelemetrySamples,
} from './types';

export type * from './types';

export const CONTRACT_CHANNELS = [
  't', 'lapDistance', 'speedKmh', 'throttle', 'brake', 'steer', 'gear', 'rpm',
  'x', 'y', 'z', 'yaw', 'pitch', 'roll', 'gLat', 'gLon',
] as const;

/** Channels that are held (previous value), never blended. */
export const DISCRETE_CHANNELS = new Set(['gear', 'drs', 'ersDeployMode', 'activeAeroMode', 'overtakeActive']);
/** Angular channels (rad): interpolated on the unwrapped signal, result wrapped to (−π, π]. */
export const ANGLE_CHANNELS = new Set(['yaw', 'pitch', 'roll']);

const SETUP_KEYS: SetupKey[] = ['default', 'optimized'];
const TWO_PI = Math.PI * 2;

export interface LoadOptions {
  /** Base URL of the data folder (default `${BASE_URL}data/`). */
  baseUrl?: string;
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
  signal?: AbortSignal;
}

function defaultBase(): string {
  const env = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env;
  const base = env?.BASE_URL ?? '/';
  return `${base.endsWith('/') ? base : `${base}/`}data/`;
}

function resolveUrl(path: string, baseUrl?: string): string {
  if (/^[a-z]+:\/\//i.test(path) || path.startsWith('/')) return path;
  const base = baseUrl ?? defaultBase();
  return `${base.endsWith('/') ? base : `${base}/`}${path.replace(/^\.?\//, '')}`;
}

async function getJson(url: string, opts: LoadOptions): Promise<{ ok: boolean; status: number; data?: unknown }> {
  const f = opts.fetchFn ?? ((u: string, i?: RequestInit) => fetch(u, i));
  const res = await f(url, { signal: opts.signal });
  if (!res.ok) return { ok: false, status: res.status };
  return { ok: true, status: res.status, data: await res.json() };
}

/** The exact pending document of the contract. */
export function pendingExperiments(): ExperimentsFile {
  return {
    status: 'pending',
    conditions: { game: 'F1 26', packetFormat: null, mode: null, weather: null, assists: null, driver: null, date: null },
    setups: {
      default: { label: 'Setup padrão', params: {}, laps: [] },
      optimized: { label: 'Setup calculado', params: {}, laps: [] },
    },
  };
}

/** Validate the shape of experiments.json; throws with a precise message on contract violations. */
export function validateExperiments(data: unknown): ExperimentsFile {
  const d = data as Partial<ExperimentsFile> | null;
  if (!d || typeof d !== 'object') throw new Error('experiments.json: not an object');
  if (typeof d.status !== 'string') throw new Error('experiments.json: missing status');
  if (!d.setups || typeof d.setups !== 'object') throw new Error('experiments.json: missing setups');
  for (const k of SETUP_KEYS) {
    const s = d.setups[k];
    if (!s || !Array.isArray(s.laps)) throw new Error(`experiments.json: setups.${k}.laps missing`);
    for (const lap of s.laps as LapEntry[]) {
      if (typeof lap.lapTimeMs !== 'number' || typeof lap.valid !== 'boolean' || typeof lap.telemetry !== 'string') {
        throw new Error(`experiments.json: malformed lap entry in setups.${k}`);
      }
    }
  }
  if (d.status !== 'pending' && !SETUP_KEYS.some((k) => d.setups![k].laps.length > 0)) {
    throw new Error(`experiments.json: status "${d.status}" but no laps`);
  }
  return d as ExperimentsFile;
}

/** Load experiments.json. A missing file (404) yields the pending contract, never invented data. */
export async function loadExperiments(opts: LoadOptions = {}): Promise<ExperimentsFile> {
  const r = await getJson(resolveUrl('experiments/experiments.json', opts.baseUrl), opts);
  if (!r.ok) {
    if (r.status === 404) return { ...pendingExperiments(), warnings: ['experiments.json não encontrado'] };
    throw new Error(`experiments.json: HTTP ${r.status}`);
  }
  return validateExperiments(r.data);
}

/** Validate a lap replay file (all channel arrays equal length, required channels present). */
export function validateLap(data: unknown, label = 'lap'): TelemetryLap {
  const d = data as Partial<TelemetryLap> | null;
  if (!d || typeof d !== 'object' || !d.samples) throw new Error(`${label}: missing samples`);
  const n = d.samples.t?.length ?? 0;
  if (n < 2) throw new Error(`${label}: fewer than 2 samples`);
  for (const c of CONTRACT_CHANNELS) {
    if (!Array.isArray(d.samples[c])) throw new Error(`${label}: missing channel "${c}"`);
  }
  for (const [c, arr] of Object.entries(d.samples)) {
    if (!Array.isArray(arr) || arr.length !== n) throw new Error(`${label}: channel "${c}" has ${arr?.length} values, expected ${n}`);
  }
  for (let i = 1; i < n; i++) {
    if (!(d.samples.t[i] > d.samples.t[i - 1])) throw new Error(`${label}: t not strictly increasing at ${i}`);
  }
  if (typeof d.lapTimeMs !== 'number' || typeof d.sampleRateHz !== 'number') {
    throw new Error(`${label}: lapTimeMs / sampleRateHz missing`);
  }
  if (d.alignment && (!Array.isArray(d.alignment.toModel) || d.alignment.toModel.length !== 16)) {
    throw new Error(`${label}: alignment.toModel must have 16 numbers`);
  }
  return { ...d, alignment: d.alignment ?? null } as TelemetryLap;
}

/** Load one lap, e.g. `loadLap(entry.telemetry)` with entry from experiments.json. */
export async function loadLap(path: string, opts: LoadOptions = {}): Promise<TelemetryLap> {
  const url = resolveUrl(path, opts.baseUrl);
  const r = await getJson(url, opts);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return validateLap(r.data, path);
}

// ---------------------------------------------------------------------------------------
// interpolation
// ---------------------------------------------------------------------------------------
const unwrapCache = new WeakMap<number[], number[]>();
const monotoneCache = new WeakMap<number[], number[]>();

export function wrapAngle(a: number): number {
  const w = a - TWO_PI * Math.floor((a + Math.PI) / TWO_PI);
  return w === -Math.PI ? Math.PI : w;
}

/** Unwrap a sampled angle (rad) so consecutive differences lie in (−π, π]. Cached per array. */
export function unwrap(a: number[]): number[] {
  let u = unwrapCache.get(a);
  if (u) return u;
  u = new Array<number>(a.length);
  if (a.length) u[0] = a[0];
  for (let i = 1; i < a.length; i++) u[i] = u[i - 1] + wrapAngle(a[i] - a[i - 1]);
  unwrapCache.set(a, u);
  return u;
}

function monotone(a: number[]): number[] {
  let m = monotoneCache.get(a);
  if (m) return m;
  m = new Array<number>(a.length);
  let best = -Infinity;
  for (let i = 0; i < a.length; i++) {
    best = Math.max(best, a[i]);
    m[i] = best;
  }
  monotoneCache.set(a, m);
  return m;
}

/** Index i and fraction f with key[i] + f·(key[i+1] − key[i]) = v, clamped to the array. */
export function locate(key: number[], v: number): { i: number; f: number } {
  const n = key.length;
  if (n === 0) throw new Error('locate: empty key');
  if (n === 1 || v <= key[0]) return { i: 0, f: 0 };
  if (v >= key[n - 1]) return { i: n - 2, f: 1 };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (key[mid] <= v) lo = mid;
    else hi = mid;
  }
  const span = key[hi] - key[lo];
  return { i: lo, f: span > 0 ? (v - key[lo]) / span : 0 };
}

function sampleChannels(samples: TelemetrySamples, i: number, f: number): TelemetrySample {
  const out: Record<string, number> = {};
  for (const [name, arr] of Object.entries(samples)) {
    if (arr.length === 0) continue;
    const j = Math.min(i + 1, arr.length - 1);
    if (DISCRETE_CHANNELS.has(name)) {
      out[name] = f >= 1 ? arr[j] : arr[i];
    } else if (ANGLE_CHANNELS.has(name)) {
      const u = unwrap(arr);
      out[name] = wrapAngle(u[i] + (u[j] - u[i]) * f);
    } else {
      out[name] = arr[i] + (arr[j] - arr[i]) * f;
    }
  }
  return out as TelemetrySample;
}

/** Interpolated state at lap time t (s), clamped to the recorded range. */
export function sampleAtTime(lap: TelemetryLap, t: number): TelemetrySample {
  const { i, f } = locate(lap.samples.t, t);
  return sampleChannels(lap.samples, i, f);
}

/** Interpolated state at lap distance s (m), clamped to the recorded range. */
export function sampleAtDistance(lap: TelemetryLap, s: number): TelemetrySample {
  const key = monotone(lap.samples.lapDistance);
  const { i, f } = locate(key, s);
  return sampleChannels(lap.samples, i, f);
}

/** Lap time (s) at which the lap reached distance s. */
export function timeAtDistance(lap: TelemetryLap, s: number): number {
  const key = monotone(lap.samples.lapDistance);
  const { i, f } = locate(key, s);
  const t = lap.samples.t;
  return t[i] + (t[Math.min(i + 1, t.length - 1)] - t[i]) * f;
}

/** Time delta t_B(s) − t_A(s) on a common distance grid with step ds (m). */
export function deltaTimeByDistance(lapA: TelemetryLap, lapB: TelemetryLap, ds = 5): DeltaTrace {
  if (!(ds > 0)) throw new Error('deltaTimeByDistance: ds must be > 0');
  const a = monotone(lapA.samples.lapDistance);
  const b = monotone(lapB.samples.lapDistance);
  const s0 = Math.max(a[0], b[0]);
  const s1 = Math.min(a[a.length - 1], b[b.length - 1]);
  const s: number[] = [];
  const delta: number[] = [];
  if (s1 < s0) return { s, delta, final: null };
  const n = Math.floor((s1 - s0) / ds + 1e-9);
  for (let k = 0; k <= n; k++) {
    const si = s0 + k * ds;
    s.push(si);
    delta.push(timeAtDistance(lapB, si) - timeAtDistance(lapA, si));
  }
  return { s, delta, final: delta.length ? delta[delta.length - 1] : null };
}

// ---------------------------------------------------------------------------------------
// frames
// ---------------------------------------------------------------------------------------
/** Apply a column-major 4×4 matrix to a point. */
export function transformPoint(m: number[], x: number, y: number, z: number): [number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

/**
 * Positions and heading of a lap in the model (Three.js) world using `alignment.toModel`.
 * Heading uses the recorded forward vector (fwdX/fwdZ) when present, otherwise the direction
 * of travel; both are transformed by the matrix, so handedness (reflection) is respected.
 */
export function applyAlignment(lap: TelemetryLap): ModelFrameTrack {
  if (!lap.alignment) throw new Error('applyAlignment: lap has no alignment (run science/telemetry/align.py)');
  const m = lap.alignment.toModel;
  const { x, y, z } = lap.samples;
  const n = x.length;
  const out: ModelFrameTrack = { x: new Array(n), y: new Array(n), z: new Array(n), heading: new Array(n) };
  for (let i = 0; i < n; i++) {
    const p = transformPoint(m, x[i], y[i], z[i]);
    out.x[i] = p[0];
    out.y[i] = p[1];
    out.z[i] = p[2];
  }
  const fx = lap.samples.fwdX;
  const fz = lap.samples.fwdZ;
  for (let i = 0; i < n; i++) {
    let dx: number;
    let dz: number;
    if (fx && fz) {
      dx = m[0] * fx[i] + m[8] * fz[i];
      dz = m[2] * fx[i] + m[10] * fz[i];
    } else {
      const j0 = Math.max(0, i - 1);
      const j1 = Math.min(n - 1, i + 1);
      dx = out.x[j1] - out.x[j0];
      dz = out.z[j1] - out.z[j0];
    }
    out.heading[i] = Math.atan2(dx, dz);
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// summaries
// ---------------------------------------------------------------------------------------
function mean(x: number[]): number | null {
  return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null;
}

function sampleStd(x: number[]): number | null {
  if (x.length < 2) return null;
  const m = mean(x)!;
  return Math.sqrt(x.reduce((a, v) => a + (v - m) ** 2, 0) / (x.length - 1));
}

function summariseSetup(key: SetupKey, exp: ExperimentsFile): SetupSummary {
  const s = exp.setups[key];
  const valid = s.laps.filter((l) => l.valid);
  const times = valid.map((l) => l.lapTimeMs);
  const withSec = valid.map((l) => l.sectorsMs).filter((v): v is number[] => Array.isArray(v) && v.length === 3);
  return {
    key,
    label: s.label,
    nLaps: s.laps.length,
    nValid: valid.length,
    bestMs: times.length ? Math.min(...times) : null,
    meanMs: mean(times),
    stdMs: sampleStd(times),
    sectorMeansMs: withSec.length ? [0, 1, 2].map((i) => mean(withSec.map((v) => v[i]))!) : null,
    params: s.params,
  };
}

/** Headline numbers for the UI; computed from the lap list (valid laps only). */
export function summary(exp: ExperimentsFile): ExperimentsSummary {
  const setups = {
    default: summariseSetup('default', exp),
    optimized: summariseSetup('optimized', exp),
  };
  const d = setups.default;
  const o = setups.optimized;
  const improvementPct = d.meanMs && o.meanMs ? ((d.meanMs - o.meanMs) / d.meanMs) * 100 : null;
  const improvementBestPct = d.bestMs && o.bestMs ? ((d.bestMs - o.bestMs) / d.bestMs) * 100 : null;
  return {
    status: exp.status,
    isPending: exp.status === 'pending',
    setups,
    improvementPct,
    improvementBestPct,
    errorPct: exp.results?.errorPct?.optimized ?? null,
    theoryNote: exp.results?.theory?.note ?? null,
    warnings: exp.warnings ?? [],
  };
}

/** 81046 → "1:21.046". */
export function formatLapTime(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const total = Math.round(ms);
  const min = Math.floor(total / 60000);
  const rest = total - min * 60000;
  const sec = Math.floor(rest / 1000);
  const milli = rest - sec * 1000;
  return `${min}:${String(sec).padStart(2, '0')}.${String(milli).padStart(3, '0')}`;
}

/** Channel arrays as a typed view (helper for charts). */
export function channel(lap: TelemetryLap, name: keyof TelemetrySamples | string): number[] | undefined {
  return (lap.samples as Record<string, number[]>)[name as string];
}
