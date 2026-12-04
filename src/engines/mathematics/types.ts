// Types of the mathematics engine (pure TypeScript, no Three.js). Mirrors science/monza (Python).
// SI units everywhere (m, s, kg, N, m/s, W). Contract: AGENTS.md section 4.2.

export type DataStatus =
  | 'constant'
  | 'regulation'
  | 'hypothesis'
  | 'derived'
  | 'numerical'
  | 'calibrated'
  | 'measured'
  | 'model'
  | 'pending';

export interface ParamEntry {
  value: number;
  unit: string;
  status: DataStatus;
  symbol?: string;
  note?: string;
  source?: string;
}

export type ParamTable = Record<string, ParamEntry>;

/** Numeric parameter set used by the simulator (same fields as monza.params.Vehicle). */
export interface Vehicle {
  g: number;
  rho: number;
  mass: number;
  mu0: number;
  beta0: number;
  kBalance: number;
  Crr: number;
  PICE: number;
  PK: number;
  vTaperStart: number;
  vTaperEnd: number;
  phiDeploy: number;
  etaDrive: number;
  CLA0: number;
  frontShare0: number;
  lambdaF: number;
  lambdaR: number;
  CDA0: number;
  dragQuadF: number;
  dragQuadR: number;
  wMinDragF: number;
  wMinDragR: number;
  vCap: number;
  dCLA: number;
  dCDA: number;
}

/** Normalised setup coordinates of the MODEL (not F1 26 game values). */
export interface Setup {
  wf: number;
  wr: number;
}

export interface AeroState {
  CLA: number;
  CDA: number;
  beta: number;
  balanceFactor: number;
}

/** One simulation case: setup already mapped to coefficients, plus the conditions (mu, p). */
export interface LapCase {
  muEff: number;
  cla: number;
  cda: number;
  beta: number;
  pfac: number;
}

export interface Range {
  0: number;
  1: number;
  length: 2;
}

export interface Corner {
  id: string;
  name?: string;
  sStart: number;
  sEnd: number;
  sApex?: number;
  minRadius?: number;
  direction?: string;
  turnDeg?: number;
}

/** Subset of public/data/track/monza-line.json used by the model. */
export interface RacingLine {
  status?: DataStatus;
  length: number;
  ds?: number;
  s?: number[];
  kappa: number[];
  y: number[];
  corners?: Corner[];
}

/** Periodic track grid (node N coincides with node 0). */
export interface Track {
  n: number;
  h: number;
  length: number;
  s: Float64Array;
  kappa: Float64Array;
  absKappa: Float64Array;
  sinTheta: Float64Array;
  cosTheta: Float64Array;
  sigmaKappa: number;
}

export interface LapResult {
  v: Float64Array;
  vCorner: Float64Array;
  vForward: Float64Array;
  vBackward: Float64Array;
  invV: Float64Array;
  /** cumulative time at node i (t[0] = 0); the lap closes at lapTime */
  t: Float64Array;
  lapTime: number;
  iterations: { forward: number; backward: number };
}

export interface TripleIntegralResult {
  muNodes: number[];
  muWeights: number[];
  pNodes: number[];
  pWeights: number[];
  /** T[i][j] = lap time at (mu_i, p_j) */
  T: number[][];
  /** mean over mu at each p_j */
  Tmu: number[];
  /** mean over p at each mu_i */
  Tp: number[];
  Tbar: number;
  std: number;
}

// ---------------------------------------------------------------------------------------------
// JSON contracts written by science/monza/run_all.py (public/data/calculations/*.json)
// ---------------------------------------------------------------------------------------------

export interface JsonHeader {
  status: DataStatus;
  generatedAt: string;
  description?: string;
}

export interface ModelParamsJson extends JsonHeader {
  m: ParamEntry;
  params: ParamTable;
  derived: Record<string, ParamEntry | { value: number; unit: string; status: DataStatus; note?: string }>;
  calibration: { used: boolean; replaced: string[]; file?: string; reason?: string };
}

export interface LapJson extends JsonHeader {
  label: string;
  setup: Setup & AeroState & { muEff: number; mu: number; p: number };
  lapTime: number;
  lapTimeSimpson: number;
  vMax: number;
  vMin: number;
  vTerminal: number;
  energyDeployedMJ: number;
  vCornerCap: number;
  phaseLegend: Record<string, string>;
  timeFractionByPhase: Record<string, number>;
  track: { length: number; n: number; h: number; sigmaKappa: number; source: string };
  s: number[];
  v: number[];
  invV: number[];
  t: number[];
  vCorner: number[];
  vForward: number[];
  vBackward: number[];
  ax: number[];
  ay: number[];
  phase: number[];
  kappaModel: number[];
  grade: number[];
}

export interface IteratedStep {
  id: string;
  title: string;
  latex: string;
  field: string;
}

export interface SetupIntegralBlock {
  label: string;
  setup: Setup & AeroState & { LD: number };
  muNodes: number[];
  muWeights: number[];
  pNodes: number[];
  pWeights: number[];
  T: number[][];
  Tmu: number[];
  Tp: number[];
  Tbar: number;
  stdT: number;
  Tnominal: number;
  Tmin: number;
  Tmax: number;
  iteratedSteps: IteratedStep[];
  domainGrid: {
    sBinEdges: number[];
    binLength: number[];
    mu: number[];
    p: number[];
    /** invV[bin][i][j] (s/m) */
    invV: number[][][];
    invVRange: [number, number];
  };
}

export interface TripleIntegralJson extends JsonHeader {
  latex: string;
  domain: { L: number; mu: [number, number]; p: [number, number]; dmu: number; dp: number; volume: number };
  reference: SetupIntegralBlock;
  optimal: SetupIntegralBlock;
  convergence: {
    gauss: { n: number; nodes: number; Tbar: number; absErr: number }[];
    s: { n: number; h: number; Tbar: number[]; difference: number; TbarSimpson?: number[]; observedOrder?: number }[];
  };
  fubini: {
    discreteOrders: { order: string; value: number }[];
    maxDiscreteDiff: number;
    independentRules: { order: string; rules: string; value: number; diffVsGauss: number }[];
  };
}

export interface Candidate extends Setup, AeroState {
  id: string;
  label: string;
  LD: number;
  Tbar: number;
  Tnominal: number;
  deltaVsRef: number;
  deltaVsRefPct: number;
  vTerminal: number;
  rank: number;
}

export interface OptimizationJson extends JsonHeader {
  wf: number[];
  wr: number[];
  /** Tbar[i][j] = Tbar(wf[i], wr[j]) */
  Tbar: number[][];
  TnominalSurface: number[][];
  TbarRange: [number, number];
  aStar: Setup;
  TbarStar: number;
  aRef: Setup & { label: string };
  TbarRef: number;
  improvementVsRefS: number;
  improvementVsRefPct: number;
  nelderMead: { iterations: number; evaluations: number; path: number[][] };
  candidates: Candidate[];
  balancedLine: { wr: number[]; wf: number[] };
}

export interface AnalyticStep {
  id: string;
  title: string;
  latex: string;
  value?: number;
  unit?: string;
  note?: string;
}

export interface AnalyticCorner {
  id: string;
  name: string;
  sStart: number;
  sEnd: number;
  L: number;
  turnDeg: number;
  R: number;
  vNominal: number;
  tNominal: number;
  tAveraged: number;
}

export interface AnalyticJson extends JsonHeader {
  segments: { LR: number; L: number; cornerLengthTotal: number; corners: AnalyticCorner[] };
  VR: number;
  mu0: number;
  g: number;
  muRange: [number, number];
  pRange: [number, number];
  closedForm: { Tbar: number; straightTerm: number; cornerTerms: number[]; factorP: number; factorMu: number; Tnominal: number };
  sympy: { value: number };
  numericSimplified: number;
  variantB: { factorP: number; Tbar: number };
  comparison: { TbarAnalytic: number; TbarFullModel: number; difference: number };
  steps: AnalyticStep[];
}

export interface Calculations {
  params: ModelParamsJson | null;
  lapNominal: LapJson | null;
  lapOptimal: LapJson | null;
  tripleIntegral: TripleIntegralJson | null;
  optimization: OptimizationJson | null;
  analytic: AnalyticJson | null;
}
