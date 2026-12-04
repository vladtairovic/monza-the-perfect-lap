// Model parameters (mirror of science/monza/params.py). Values only: notes and sources live in
// public/data/calculations/model-params.json and docs/PHYSICS_MODEL.md.
import type { AeroState, ParamEntry, ParamTable, Vehicle } from './types';

const KMH = 1.0 / 3.6;

const p = (value: number, unit: string, status: ParamEntry['status']): ParamEntry => ({ value, unit, status });

export const DEFAULT_PARAMS: ParamTable = {
  g: p(9.80665, 'm/s^2', 'constant'),
  rho: p(1.16, 'kg/m^3', 'hypothesis'),
  massMin: p(768.0, 'kg', 'regulation'),
  fuelMass: p(30.0, 'kg', 'hypothesis'),
  mu0: p(1.75, '-', 'hypothesis'),
  beta0: p(0.45, '-', 'hypothesis'),
  kBalance: p(1.0 / (2.0 * 0.55 * 0.1), '-', 'hypothesis'),
  Crr: p(0.012, '-', 'hypothesis'),
  PICE: p(400e3, 'W', 'regulation'),
  PK: p(350e3, 'W', 'regulation'),
  vTaperStart: p(290.0 * KMH, 'm/s', 'regulation'),
  vTaperEnd: p(355.0 * KMH, 'm/s', 'regulation'),
  phiDeploy: p(0.5, '-', 'hypothesis'),
  etaDrive: p(0.93, '-', 'hypothesis'),
  energyRecoveryMax: p(8.5e6, 'J', 'regulation'),
  CLA0: p(2.9, 'm^2', 'hypothesis'),
  frontShare0: p(0.43, '-', 'hypothesis'),
  lambdaF: p(0.8, 'm^2', 'hypothesis'),
  lambdaR: p(0.7, 'm^2', 'hypothesis'),
  CDA0: p(0.69, 'm^2', 'hypothesis'),
  dragQuadF: p(0.8 / 12.0, 'm^2', 'hypothesis'),
  dragQuadR: p(0.7 / 6.0, 'm^2', 'hypothesis'),
  wMinDragF: p(-0.5, '-', 'hypothesis'),
  wMinDragR: p(-0.5, '-', 'hypothesis'),
  muMin: p(0.9, '-', 'hypothesis'),
  muMax: p(1.1, '-', 'hypothesis'),
  pMin: p(0.92, '-', 'hypothesis'),
  pMax: p(1.04, '-', 'hypothesis'),
  sigmaKappa: p(8.0, 'm', 'numerical'),
  vCap: p(150.0, 'm/s', 'numerical'),
  nMu: p(8, '-', 'numerical'),
  nP: p(8, '-', 'numerical'),
  gridN: p(21, '-', 'numerical'),
  wfRef: p(0.5, '-', 'hypothesis'),
  wrRef: p(0.5, '-', 'hypothesis'),
};

const val = (t: ParamTable, k: string, fallback?: number): number => {
  const e = t[k];
  if (e === undefined) {
    if (fallback !== undefined) return fallback;
    throw new Error(`parâmetro ausente: ${k}`);
  }
  return e.value;
};

/** Numeric vehicle from a parameter table (e.g. model-params.json "params", possibly calibrated). */
export function vehicleFrom(t: ParamTable = DEFAULT_PARAMS): Vehicle {
  return {
    g: val(t, 'g'),
    rho: val(t, 'rho'),
    mass: val(t, 'massMin') + val(t, 'fuelMass'),
    mu0: val(t, 'mu0'),
    beta0: val(t, 'beta0'),
    kBalance: val(t, 'kBalance'),
    Crr: val(t, 'Crr'),
    PICE: val(t, 'PICE'),
    PK: val(t, 'PK'),
    vTaperStart: val(t, 'vTaperStart'),
    vTaperEnd: val(t, 'vTaperEnd'),
    phiDeploy: val(t, 'phiDeploy'),
    etaDrive: val(t, 'etaDrive'),
    CLA0: val(t, 'CLA0'),
    frontShare0: val(t, 'frontShare0'),
    lambdaF: val(t, 'lambdaF'),
    lambdaR: val(t, 'lambdaR'),
    CDA0: val(t, 'CDA0'),
    dragQuadF: val(t, 'dragQuadF'),
    dragQuadR: val(t, 'dragQuadR'),
    wMinDragF: val(t, 'wMinDragF'),
    wMinDragR: val(t, 'wMinDragR'),
    vCap: val(t, 'vCap'),
    dCLA: val(t, 'dCLA', 0),
    dCDA: val(t, 'dCDA', 0),
  };
}

/**
 * Setup map a = (w_f, w_r) -> (C_L A, C_D A, beta, balance factor):
 *   C_L A = C_LA0 + lambda_f w_f + lambda_r w_r
 *   C_D A = C_DA0 + D_f (w_f - m_f)^2 + D_r (w_r - m_r)^2
 *   beta  = (b_0 C_LA0 + lambda_f w_f) / C_L A,   f_b = 1 - k_b (beta - beta_0)^2
 */
export function aero(wf: number, wr: number, veh: Vehicle): AeroState {
  const CLA = veh.CLA0 + veh.lambdaF * wf + veh.lambdaR * wr + veh.dCLA;
  const CDA =
    veh.CDA0 + veh.dragQuadF * (wf - veh.wMinDragF) ** 2 + veh.dragQuadR * (wr - veh.wMinDragR) ** 2 + veh.dCDA;
  const beta = (veh.frontShare0 * veh.CLA0 + veh.lambdaF * wf) / CLA;
  const balanceFactor = 1.0 - veh.kBalance * (beta - veh.beta0) ** 2;
  return { CLA, CDA, beta, balanceFactor };
}

/** Integration domain [mu1, mu2] x [p1, p2]. */
export function domainOf(t: ParamTable = DEFAULT_PARAMS): { mu: [number, number]; p: [number, number] } {
  return { mu: [val(t, 'muMin'), val(t, 'muMax')], p: [val(t, 'pMin'), val(t, 'pMax')] };
}

/** w_f that makes beta = beta_0 for a given w_r. */
export function balancedWf(wr: number, veh: Vehicle): number {
  const num = (veh.beta0 - veh.frontShare0) * veh.CLA0 + veh.beta0 * (veh.lambdaR * wr + veh.dCLA);
  return num / (veh.lambdaF * (1.0 - veh.beta0));
}
