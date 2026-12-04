// Analytic example (mirror of science/monza/analytic.py): separable simplified model
//   straights v = p V_R, corner k v = sqrt(mu mu0 g R_k)  =>
//   Tbar = (L_R / V_R) ln(p2/p1)/dp + sum_k L_k / sqrt(mu0 g R_k) * 2 (sqrt(mu2) - sqrt(mu1)) / dmu

export interface SimpleCorner {
  L: number;
  R: number;
}

export interface ClosedForm {
  Tbar: number;
  straightTerm: number;
  cornerTerms: number[];
  factorP: number;
  factorMu: number;
  Tnominal: number;
}

/** (1/dmu) * integral mu^(-1/2) dmu over [mu1, mu2]. */
export const meanInvSqrt = (m1: number, m2: number): number => (2 * (Math.sqrt(m2) - Math.sqrt(m1))) / (m2 - m1);

/** (1/dp) * integral dp / p over [p1, p2]. */
export const meanInv = (p1: number, p2: number): number => Math.log(p2 / p1) / (p2 - p1);

/** (1/dp) * integral p^(-1/3) dp over [p1, p2] (variant B: power-limited straight, v ~ p^(1/3)). */
export const meanInvCbrt = (p1: number, p2: number): number => (1.5 * (p2 ** (2 / 3) - p1 ** (2 / 3))) / (p2 - p1);

export function closedForm(
  LR: number,
  VR: number,
  corners: SimpleCorner[],
  mu0: number,
  g: number,
  muRange: [number, number],
  pRange: [number, number],
): ClosedForm {
  const factorP = meanInv(pRange[0], pRange[1]);
  const factorMu = meanInvSqrt(muRange[0], muRange[1]);
  const straightTerm = (LR / VR) * factorP;
  const cornerTerms = corners.map((c) => (c.L / Math.sqrt(mu0 * g * c.R)) * factorMu);
  const Tnominal = LR / VR + corners.reduce((s, c) => s + c.L / Math.sqrt(mu0 * g * c.R), 0);
  return { Tbar: straightTerm + cornerTerms.reduce((s, x) => s + x, 0), straightTerm, cornerTerms, factorP, factorMu, Tnominal };
}
