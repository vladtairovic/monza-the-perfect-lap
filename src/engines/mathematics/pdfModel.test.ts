import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fmtBR, texBR, lapBR, type PdfModel } from './pdfModel';

const m = JSON.parse(readFileSync(resolve(__dirname, '../../../public/data/calculations/pdf-model.json'), 'utf8')) as PdfModel;

describe('pdf-model.json (Monza_Integrais_Triplas_Maxima_Simplificacao + guia visual)', () => {
  it('recomputes the average lap time from its own parameters', () => {
    const p = m.params;
    const Pw = p.eta * (p.Pm + p.Pe);
    const kD = 0.5 * p.rho * p.KD, kL = 0.5 * p.rho * p.KL; // 0,84 and 2,16
    const Vr = p.f * Math.cbrt(Pw / kD);
    const Vc = Math.sqrt((p.mu0 * p.m * p.g) / (p.m / p.R - p.mu0 * kL)); // 10594,80 / 3,982930666
    const Tr = p.Lr / Vr, Tc = p.Lc / Vc;
    expect(Tr).toBeCloseTo(49.687478817, 9);
    expect(Tc).toBeCloseTo(32.049986086, 9);
    expect(m.corner.Vc2).toBeCloseTo(2660.051326, 6);
    expect(m.forces.kD).toBeCloseTo(0.84, 12);
    expect(m.forces.kL).toBeCloseTo(2.16, 12);
    const Jp = (1.5 * (p.p_hi ** (2 / 3) - p.p_lo ** (2 / 3))) / (p.p_hi - p.p_lo);
    const Jmu = (2 * (Math.sqrt(p.mu_hi) - Math.sqrt(p.mu_lo))) / (p.mu_hi - p.mu_lo);
    expect(Tr * Jp + Tc * Jmu).toBeCloseTo(81.748964, 6);
    expect(m.triple.Tbar).toBeCloseTo(Tr * Jp + Tc * Jmu, 9);
    // Legacy equivalent parcels before normalisation, target and difference
    const Ip = 1.5 * (p.p_hi ** (2 / 3) - p.p_lo ** (2 / 3)), Imu = 2 * (Math.sqrt(p.mu_hi) - Math.sqrt(p.mu_lo));
    expect(m.triple.Ar).toBeCloseTo(0.10 * Tr * Ip, 12);
    expect(m.triple.Ac).toBeCloseTo(0.04 * Tc * Imu, 12);
    expect(250 * (m.triple.Ar + m.triple.Ac)).toBeCloseTo(m.triple.Tbar, 9);
    expect(m.triple.diff).toBeCloseTo(0.00103605546, 10);
    expect(m.triple.weight_r).toBeCloseTo(1 / (p.p_hi - p.p_lo), 12);
    expect(m.triple.weight_c).toBeCloseTo(1 / (p.mu_hi - p.mu_lo), 12);
    expect(m.triple.weight_r * Tr * Ip + m.triple.weight_c * Tc * Imu).toBeCloseTo(m.triple.Tbar, 9);
    expect(m.triple.term_r).toBeCloseTo(49.68895126739, 10);
    expect(m.triple.term_c).toBeCloseTo(32.06001267715, 10);
    expect(m.source).toContain('Monza_Integrais_Triplas_Maxima_Simplificacao.pdf');
    expect(m.source).toContain('Monza_Guia_Visual_dos_Calculos_16x9.pdf');
    expect(m.display).toEqual({ Tbar: '1:21,749', target: '1:21,750' });
  });
  it('formats numbers like the PDF', () => {
    expect(fmtBR(24883.2, 2)).toBe('24 883,20');
    expect(fmtBR(8357.142857, 2)).toBe('8357,14');
    expect(texBR(585000, 0, true)).toBe('585\\,000');
    expect(texBR(24883.2, 2)).toBe('24\\,883{,}20');
    expect(lapBR(81.748964)).toBe('1:21,749');
  });
});
