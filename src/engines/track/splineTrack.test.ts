import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ClosedArcSpline } from './splineTrack';
import { CritSpring } from '@/engines/cameras/smoothSpring';
import { MotionProfile } from '@/engines/vehicle/motion';

const line = JSON.parse(readFileSync(resolve(__dirname, '../../../public/data/track/monza-line.json'), 'utf8'));
const lap = JSON.parse(readFileSync(resolve(__dirname, '../../../public/data/calculations/lap-nominal.json'), 'utf8'));
const L: number = line.length; const n: number = line.s.length;
const sp = new ClosedArcSpline(line.x, line.y, line.z, L);
const ev = () => ({ x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 1, heading: 0, kappa: 0, slope: 0 });
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

describe('closed arc-length spline of the racing line', () => {
  it('keeps the loop length and closes (C⁰/C¹/C² across s = L)', () => {
    expect(Math.abs(sp.naturalLength - L) / L).toBeLessThan(0.005);
    const a = sp.evaluate(L - 1e-6, ev()), b = sp.evaluate(0, ev());
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-4);
    expect(Math.abs(wrap(a.heading - b.heading))).toBeLessThan(1e-5);
    expect(Math.abs(a.kappa - b.kappa)).toBeLessThan(1e-4);
  });

  it('s = 0 stays at the start/finish sample', () => {
    const e = sp.evaluate(0, ev());
    expect(Math.hypot(e.x - line.x[0], e.z - line.z[0])).toBeLessThan(0.35);
  });

  it('is parametrised by arc length (|dP/ds| = scale, chord ≈ Δs)', () => {
    const k = sp.naturalLength / L; let worst = 0;
    const a = ev(), b = ev();
    for (let s = 0; s < L; s += 7.3) {
      sp.evaluate(s, a); sp.evaluate(s + 0.05, b);
      const chord = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      worst = Math.max(worst, Math.abs(chord / (0.05 * k) - 1));
    }
    expect(worst).toBeLessThan(1e-3);
  });

  it('heading is C¹ and curvature continuous (no steps at knots or LUT cells)', () => {
    const a = ev(), b = ev();
    const scan = (h: number) => {
      let maxDh = 0, maxDk = 0;
      for (let s = 0; s < L; s += 0.37) {
        sp.evaluate(s, a); sp.evaluate(s + h, b);
        maxDh = Math.max(maxDh, Math.abs(wrap(b.heading - a.heading) / h - (a.kappa + b.kappa) / 2));
        maxDk = Math.max(maxDk, Math.abs(b.kappa - a.kappa));
      }
      return { maxDh, maxDk };
    };
    const c = scan(0.01), f = scan(0.001);
    expect(c.maxDh).toBeLessThan(2e-3); // dh/ds = κ
    // a step in κ would not shrink with the probe distance; a continuous κ shrinks ∝ h
    expect(f.maxDk).toBeLessThan(0.15 * c.maxDk);
  });

  it('stays within 0.35 m of the source line (car on the asphalt)', () => {
    let worst = 0; const e = ev();
    for (let i = 0; i < n; i += 1) {
      let best = Infinity;
      for (let s = (i * L) / n - 1; s <= (i * L) / n + 1; s += 0.05) { sp.evaluate(s, e); best = Math.min(best, Math.hypot(line.x[i] - e.x, line.z[i] - e.z)); }
      worst = Math.max(worst, best);
    }
    expect(worst).toBeLessThan(0.35);
    expect(sp.fitDeviation).toBeLessThan(0.35);
  });

  it('removes the sample noise: yaw jerk at race speed drops ≥ 5×', () => {
    const prof = new MotionProfile({ ...lap, status: 'model', label: 't' });
    const ds = L / n; const raw = (s: number) => { const u = (((s % L) + L) % L) / ds; const i = Math.floor(u) % n, j = (i + 1) % n; return line.heading[i] + wrap(line.heading[j] - line.heading[i]) * (u - Math.floor(u)); };
    const e = ev(); const rms = (f: (s: number) => number) => {
      const H: number[] = []; for (let t = 0; t < prof.lapTime - 0.1; t += 1 / 60) H.push(f(prof.atTime(t).s));
      let a = 0; for (let k = 1; k < H.length - 1; k++) { const d = wrap(H[k + 1] - H[k]) - wrap(H[k] - H[k - 1]); a += d * d; } return Math.sqrt(a / H.length);
    };
    const before = rms(raw), after = rms((s) => sp.evaluate(s, e).heading);
    expect(after * 5).toBeLessThan(before);
  });

  it('corner apexes keep their s (curvature sign agrees with the published corners)', () => {
    const e = ev();
    for (const c of line.corners as { id: string; sApex: number; direction: string }[]) {
      sp.evaluate(c.sApex, e);
      expect(Math.sign(e.kappa), c.id).toBe(c.direction === 'left' ? 1 : -1);
    }
  });
});

describe('frame-rate independence', () => {
  it('critically damped spring lands on the same state at 30, 60 and 144 Hz', () => {
    const run = (hz: number) => { const s = new CritSpring(8); s.step(1, 0); for (let k = 0; k < hz; k++) s.step(1, 1 / hz); return s.x; };
    expect(Math.abs(run(30) - run(144))).toBeLessThan(1e-12);
    expect(Math.abs(run(60) - run(144))).toBeLessThan(1e-12);
    // moving target (piecewise linear between frames): still identical at every frame rate
    const ramp = (hz: number) => { const s = new CritSpring(8); for (let k = 1; k <= hz; k++) s.step(k / hz < 0.5 ? 10 * (k / hz) : 5, 1 / hz); return s.x; };
    expect(Math.abs(ramp(30) - ramp(150))).toBeLessThan(1e-9);
  });

  it('lap motion s(τ) is C¹ (Hermite) and exact at the nodes', () => {
    const prof = new MotionProfile({ ...lap, status: 'model', label: 't' });
    for (const i of [10, 500, 1400, 2800]) expect(Math.abs(prof.atTime(lap.t[i]).s - lap.s[i])).toBeLessThan(1e-6);
    let worst = 0; const dt = 1e-4;
    for (let t = 0.5; t < prof.lapTime - 0.5; t += 0.0371) {
      const vNum = (prof.atTime(t + dt).s - prof.atTime(t - dt).s) / (2 * dt);
      worst = Math.max(worst, Math.abs(vNum - prof.atTime(t).v) / prof.atTime(t).v);
    }
    expect(worst).toBeLessThan(0.01);
  });
});
