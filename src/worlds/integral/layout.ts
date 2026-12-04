import type { PdfModel } from '@/engines/mathematics/pdfModel';

/**
 * INTEGRAL SPACE — layout of the triple-integral domain (integral-world local coordinates, metres).
 * Pure module (no Three.js): positions, the cell grid of D = [0; L] × [μ] × [p] and its colour fields,
 * all derived from pdf-model.json. Axes are deliberately OUT OF SCALE (as in the PDF figure):
 *   s (distância) → +x · μ (aderência) → +y · p (potência) → −z (recedes from the front face).
 *
 * Integration pipeline (successive collapses, left → right along +x):
 *   box D (3-D) —∫ds→ sheet (μ, p) at X_SHEET —∫dμ→ strip (p) at X_STRIP —∫dp→ scalar T̄ (gold column at X_BAR).
 *
 * stage.v keys read by the world (all default 0, reset every scene):
 *   axes · build · field · split · dV · cS · cM · cP · absorb · front · ghostSheet · ghostStrip · ghostBar · gold · boxDim
 */
export const BOX = { x0: -1.7, x1: 1.7, y0: 1.0, y1: 2.6, zLo: 0.8, zHi: -0.8 } as const;
export const X_SHEET = 2.5;
export const X_STRIP = 3.3;
export const X_BAR = 4.1;
export const Y_MID = 1.8;
/** gold column: total height (illustrative scale) — the split retas | curvas is proportional to 250A_r : 250A_c */
export const BAR = { w: 0.3, h: 3.0 } as const;
/** cell grid: 14 straight bins + 6 corner bins along s, 8 × 8 over (μ, p) */
export const NS_R = 14, NS_C = 6, NM = 8, NP = 8;
export const NS = NS_R + NS_C;
export const CELL_H = (BOX.y1 - BOX.y0) / NM;
export const CELL_D = Math.abs(BOX.zHi - BOX.zLo) / NP;
/** id of the highlighted dV cell (bin, μ index, p index) */
export const HL = { b: 3, i: 6, j: 1 } as const;
export const HL_ID = HL.b * NM * NP + HL.i * NP + HL.j;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const sToX = (s: number, L: number) => lerp(BOX.x0, BOX.x1, s / L);
export const muToY = (mu: number, m: PdfModel) => lerp(BOX.y0, BOX.y1, (mu - m.triple.mu[0]) / (m.triple.mu[1] - m.triple.mu[0]));
export const pToZ = (p: number, m: PdfModel) => lerp(BOX.zLo, BOX.zHi, (p - m.triple.p[0]) / (m.triple.p[1] - m.triple.p[0]));

/** single-hue scale of the design system: deep crimson #6B0D0A (fast / low) → scarlet #FF2A1A → warm white #FFDBCC (slow / high) */
export function scaleColor(x: number, out: number[] = [0, 0, 0]): number[] {
  const t = Math.min(1, Math.max(0, x));
  const a = [0.42, 0.05, 0.04], b = [1.0, 0.165, 0.1], c = [1.0, 0.86, 0.8];
  if (t < 0.5) { const k = t * 2; for (let n = 0; n < 3; n++) out[n] = lerp(a[n], b[n], k); }
  else { const k = (t - 0.5) * 2; for (let n = 0; n < 3; n++) out[n] = lerp(b[n], c[n], k); }
  return out;
}

export interface CellGrid {
  count: number;
  /** cell centre in the box (x, y, z) */
  p0: Float32Array;
  /** cell size along x (bin length scaled) */
  w: Float32Array;
  /** colours: c0 = integrand 1/v (scale per section), c1 = T(μ,p) after ∫ds, c2 = G(p) after ∫dμ */
  c0: Float32Array; c1: Float32Array; c2: Float32Array;
  /** normalised indices (b, i, j) ∈ [0,1] and cell id */
  k: Float32Array; id: Float32Array;
  /** bin edges along s (m) and the straight/corner split */
  edges: number[];
  /** midpoint-rule estimate K·Σ len·(1/v)·(Δμ/NM)(Δp/NP) — reproduces T̄ (check only) */
  tbarMidpoint: number;
}

/** builds the cell grid from the PDF model (every value from pdf-model.json) */
export function buildCellGrid(m: PdfModel): CellGrid {
  const T = m.triple, G = m.geometry, S = m.single;
  const Vr = m.longitudinal.Vr, Vc = m.corner.Vc;
  const edges: number[] = [];
  for (let b = 0; b <= NS_R; b++) edges.push((G.Lr * b) / NS_R);
  for (let b = 1; b <= NS_C; b++) edges.push(G.Lr + (G.Lc * b) / NS_C);
  const mu = Array.from({ length: NM }, (_, i) => T.mu[0] + (T.dmu * (i + 0.5)) / NM);
  const p = Array.from({ length: NP }, (_, j) => T.p[0] + (T.dp * (j + 0.5)) / NP);
  const invR = (pj: number) => 1 / (Vr * Math.cbrt(pj));
  const invC = (mi: number) => 1 / (Vc * Math.sqrt(mi));
  const rR = [invR(p[NP - 1]), invR(p[0])], rC = [invC(mu[NM - 1]), invC(mu[0])];
  // after ∫ds: T(μ,p) = T_r p^{-1/3} + T_c μ^{-1/2}; after ∫dμ: G(p) = Δμ T_r p^{-1/3} + T_c I_μ
  const Tmp = (i: number, j: number) => S.Tr / Math.cbrt(p[j]) + S.Tc / Math.sqrt(mu[i]);
  const Gp = (j: number) => T.dmu * S.Tr / Math.cbrt(p[j]) + S.Tc * T.Imu;
  const tLo = Tmp(NM - 1, NP - 1), tHi = Tmp(0, 0), gLo = Gp(NP - 1), gHi = Gp(0);
  const count = NS * NM * NP;
  const p0 = new Float32Array(count * 3), w = new Float32Array(count), c0 = new Float32Array(count * 3), c1 = new Float32Array(count * 3), c2 = new Float32Array(count * 3);
  const k = new Float32Array(count * 3), id = new Float32Array(count);
  const col = [0, 0, 0];
  let sum = 0;
  for (let b = 0; b < NS; b++) for (let i = 0; i < NM; i++) for (let j = 0; j < NP; j++) {
    const n = b * NM * NP + i * NP + j;
    const sMid = (edges[b] + edges[b + 1]) / 2, len = edges[b + 1] - edges[b];
    p0[n * 3] = sToX(sMid, G.L); p0[n * 3 + 1] = muToY(mu[i], m); p0[n * 3 + 2] = pToZ(p[j], m);
    w[n] = (len / G.L) * (BOX.x1 - BOX.x0);
    const straight = b < NS_R;
    const inv = straight ? invR(p[j]) : invC(mu[i]);
    sum += len * inv * (T.dmu / NM) * (T.dp / NP);
    // integrand colour: straights darker band varying only with p, corners light band varying only with μ
    const x = straight ? 0.06 + 0.32 * (inv - rR[0]) / (rR[1] - rR[0]) : 0.6 + 0.4 * (inv - rC[0]) / (rC[1] - rC[0]);
    scaleColor(x, col); c0.set(col, n * 3);
    scaleColor(0.12 + 0.86 * (Tmp(i, j) - tLo) / (tHi - tLo), col); c1.set(col, n * 3);
    scaleColor(0.25 + 0.7 * (Gp(j) - gLo) / (gHi - gLo), col); c2.set(col, n * 3);
    k[n * 3] = b / (NS - 1); k[n * 3 + 1] = i / (NM - 1); k[n * 3 + 2] = j / (NP - 1);
    id[n] = n;
  }
  return { count, p0, w, c0, c1, c2, k, id, edges, tbarMidpoint: T.K * sum };
}

/** heights of the gold column segments (m): proportional to 250A_r (retas) and 250A_c (curvas) */
export function barSegments(m: PdfModel) {
  const T = m.triple; const k = BAR.h / T.Tbar;
  return { hr: k * T.term_r, hc: k * T.term_c, k };
}
