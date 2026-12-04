/**
 * Two-section model of "Monza_Integrais_Triplas_Maxima_Simplificacao.pdf" and Monza_Guia_Visual_dos_Calculos_16x9.pdf (topics 1–6.5), as written by
 * science/monza/pdf_model.py to public/data/calculations/pdf-model.json. Pure (no Three.js).
 * The scenes read every number from this object; the formatting helpers reproduce the PDF's
 * pt-BR notation (decimal comma, thin-space thousands: 585 000, 24 883,20).
 */
export interface PdfModel {
  status: string;
  source: string;
  params: Record<string, number>;
  geometry: { L: number; Lr: number; Lc: number; qr: number; qc: number; qr_frac: number; qc_frac: number; R: number };
  power: { Pm: number; Pe: number; P: number; eta: number; Pw: number; Ploss: number; v_kmh: number; v: number; Ft: number };
  forces: { rho: number; KD: number; KL: number; kD: number; kL: number; FD: number; FL: number; Fg: number; N: number; mu0: number; Fmu: number; Crr: number; Frr: number };
  corner: { num: number; mR: number; aero: number; den: number; Vc2: number; Vc: number; Vc_kmh: number };
  longitudinal: { Vmax3: number; Vmax: number; Vmax_kmh: number; f: number; Vr: number; Vr_kmh: number; a: number; a_mid: number; a_num: number; b: number; b_mid: number; b_num: number };
  single: { Tr: number; Tc: number };
  triple: {
    mu: [number, number]; p: [number, number]; dmu: number; dp: number; K: number;
    /** PDF 6.4: K·Δμ and K·Δp (25 and 10); T̄ = weight_r·Tr·Ip + weight_c·Tc·Iμ. */
    weight_r: number; weight_c: number;
    mu_f: [number, number]; Pw_p: [number, number]; Imu: number; Ip: number; step_mu_r: number; step_mu_c: number;
    coef_p: number; coef_c: number; term_r: number; term_c: number; Tbar: number; Jp: number; Jmu: number; Tbar_J: number; Tbar_num: number;
    /** Legacy equivalent parcels before normalisation; retained for compatibility, not extra steps of PDF 6.5. */
    Ar: number; Ac: number; Tbar_A: number; target: number; diff: number; Tbar_s: number; Tbar_ms: number;
  };
  display: { Tbar: string; target: string };
}

/** number in the PDF's notation: decimal comma, thin space every 3 digits when |x| ≥ 10 000 (or `group`) */
export function fmtBR(x: number, decimals = 2, group: boolean | 'auto' = 'auto'): string {
  const neg = x < 0; const s = Math.abs(x).toFixed(decimals);
  const [int, dec] = s.split('.');
  const useGroup = group === 'auto' ? int.length >= 5 : group;
  const g = useGroup ? int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009') : int;
  return (neg ? '−' : '') + g + (dec !== undefined ? ',' + dec : '');
}

/** same, for KaTeX strings (thin space → \, , decimal comma without extra spacing) */
export function texBR(x: number, decimals = 2, group: boolean | 'auto' = 'auto'): string {
  // decimal comma first, then the thousands thin space (otherwise the comma of "\," would be rewritten)
  return fmtBR(x, decimals, group).replace(/,/g, '{,}').replace(/ /g, '\\,').replace('−', '-');
}

/** lap time as m:ss,mmm */
export function lapBR(t: number): string {
  const m = Math.floor(t / 60);
  return `${m}:${(t - 60 * m).toFixed(3).padStart(6, '0').replace('.', ',')}`;
}
