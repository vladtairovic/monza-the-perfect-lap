/**
 * Types for the telemetry data contract (AGENTS.md section 4.3).
 * Producer: science/telemetry (Python). Consumer: scenes via src/engines/telemetry.
 */

export type DataStatus = 'pending' | 'hypothesis' | 'model' | 'calibrated' | 'measured';
export type SetupKey = 'default' | 'optimized';

export interface ExperimentConditions {
  game: string;
  packetFormat: number | null;
  mode: string | null;
  weather: string | null;
  assists: Record<string, number | null> | string | null;
  driver: string | string[] | null;
  date: string | null;
  [extra: string]: unknown;
}

/** One lap in experiments.json. `telemetry` is relative to the data root, e.g. "telemetry/<id>.json". */
export interface LapEntry {
  lapTimeMs: number;
  sectorsMs: [number, number, number] | number[] | null;
  valid: boolean;
  telemetry: string;
  id?: string | null;
  session?: string;
  lapNumber?: number;
}

export interface SectorStats {
  bestMs: number;
  meanMs: number;
  stdMs: number | null;
  n: number;
}

export interface SetupStats {
  nLaps: number;
  nValid: number;
  bestMs: number | null;
  meanMs: number | null;
  stdMs: number | null;
  semMs: number | null;
  medianMs: number | null;
  sectors: SectorStats[] | null;
  theoreticalBestMs: number | null;
  /** ERS store (J) at the start of the valid laps — energy-condition check. */
  ersStartJ?: { mean: number; min: number; max: number; n: number } | null;
}

export interface SetupEntry {
  label: string;
  params: Record<string, number | string | boolean | null>;
  laps: LapEntry[];
  stats?: SetupStats;
}

export interface TheoryReference {
  source: string;
  TbarOptimized_s: number | null;
  TbarDefault_s: number | null;
  status: string | null;
  note: string | null;
}

export interface ExperimentResults {
  basis: string;
  Tdefault_s: number | null;
  Toptimized_s: number | null;
  /** M = (T_default − T_opt) / T_default × 100, on means of valid laps. */
  improvementPct: number | null;
  improvementUncertaintyPct: number | null;
  improvementBestPct: number | null;
  welchTest: { t: number; df: number; pTwoSided: number } | null;
  theory: TheoryReference;
  /** E = |T_exp − T_theory| / T_exp × 100. */
  errorPct: { optimized: number | null; default: number | null };
  formulae?: Record<string, string>;
}

export interface ExperimentsFile {
  status: DataStatus;
  conditions: ExperimentConditions;
  setups: Record<SetupKey, SetupEntry>;
  results?: ExperimentResults;
  warnings?: string[];
  generatedAt?: string;
  [extra: string]: unknown;
}

/** Column-oriented samples on a uniform time grid (all arrays have the same length). */
export interface TelemetrySamples {
  t: number[];
  lapDistance: number[];
  speedKmh: number[];
  throttle: number[];
  brake: number[];
  steer: number[];
  gear: number[];
  rpm: number[];
  x: number[];
  y: number[];
  z: number[];
  yaw: number[];
  pitch: number[];
  roll: number[];
  gLat: number[];
  gLon: number[];
  /** Optional extra channels (vWorld, ersStoreJ, yawRate, fwdX, …). */
  [channel: string]: number[];
}

export interface Alignment {
  /** 4×4 column-major matrix, game world → model world (Three.js Matrix4.fromArray order). */
  toModel: number[];
  /** RMS of horizontal residuals (m). */
  rmsError: number;
  method?: 'rigid' | 'similarity';
  reflected?: boolean;
  scale?: number;
  p95Error?: number;
  [extra: string]: unknown;
}

export interface TelemetryLap {
  id?: string;
  status?: DataStatus;
  source?: string;
  setup?: SetupKey | null;
  purpose?: 'validation' | 'calibration';
  lapNumber?: number;
  lapTimeMs: number;
  sectorsMs?: number[] | null;
  valid?: boolean;
  sampleRateHz: number;
  samples: TelemetrySamples;
  alignment: Alignment | null;
  extra?: Record<string, unknown>;
  provenance?: Record<string, unknown>;
}

/** One interpolated instant of a lap. */
export interface TelemetrySample {
  t: number;
  lapDistance: number;
  speedKmh: number;
  throttle: number;
  brake: number;
  steer: number;
  gear: number;
  rpm: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  gLat: number;
  gLon: number;
  [channel: string]: number;
}

export interface DeltaTrace {
  /** Lap distance grid (m). */
  s: number[];
  /** t_B(s) − t_A(s) in seconds; positive = lap B behind lap A. */
  delta: number[];
  /** Delta at the last common distance. */
  final: number | null;
}

export interface SetupSummary {
  key: SetupKey;
  label: string;
  nLaps: number;
  nValid: number;
  bestMs: number | null;
  meanMs: number | null;
  stdMs: number | null;
  sectorMeansMs: number[] | null;
  params: SetupEntry['params'];
}

export interface ExperimentsSummary {
  status: DataStatus;
  isPending: boolean;
  setups: Record<SetupKey, SetupSummary>;
  improvementPct: number | null;
  improvementBestPct: number | null;
  errorPct: number | null;
  theoryNote: string | null;
  warnings: string[];
}

export interface ModelFrameTrack {
  x: number[];
  y: number[];
  z: number[];
  /** Heading in the model frame, atan2(dx, dz) like monza-line.json `heading`. */
  heading: number[];
}
