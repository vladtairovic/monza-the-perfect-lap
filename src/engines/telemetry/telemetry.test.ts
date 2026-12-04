// Tests use SYNTHETIC in-memory laps only; nothing is written to public/data.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyAlignment,
  deltaTimeByDistance,
  formatLapTime,
  loadExperiments,
  loadLap,
  pendingExperiments,
  sampleAtDistance,
  sampleAtTime,
  summary,
  unwrap,
  validateLap,
  wrapAngle,
} from './index';
import type { ExperimentsFile, TelemetryLap } from './types';

function synthLap(scale = 1, n = 101): TelemetryLap {
  const t = Array.from({ length: n }, (_, i) => (i / 10) * scale);
  const s = t.map((ti) => (ti / scale) * 50);
  const yaw = t.map((_, i) => wrapAngle(3.0 + i * 0.02)); // crosses +π → −π around i = 7
  const z = (v: number) => t.map(() => v);
  return {
    lapTimeMs: Math.round(t[n - 1] * 1000),
    sampleRateHz: 10 / scale,
    samples: {
      t,
      lapDistance: s,
      speedKmh: s.map((v) => 180 + v / 10),
      throttle: z(1),
      brake: z(0),
      steer: z(0),
      gear: t.map((_, i) => (i < 50 ? 6 : 7)),
      rpm: z(11000),
      x: s.map((v) => v),
      y: z(2),
      z: z(0),
      yaw,
      pitch: z(0),
      roll: z(0),
      gLat: z(0.5),
      gLon: z(0),
    },
    alignment: null,
  };
}

describe('interpolation', () => {
  it('interpolates linearly in time and holds discrete channels', () => {
    const lap = synthLap();
    const p = sampleAtTime(lap, 2.55);
    expect(p.lapDistance).toBeCloseTo(127.5, 9);
    expect(p.speedKmh).toBeCloseTo(192.75, 9);
    expect(sampleAtTime(lap, 4.95).gear).toBe(6);
    expect(sampleAtTime(lap, 5.0).gear).toBe(7);
  });

  it('unwraps yaw across ±π instead of averaging through zero', () => {
    const lap = synthLap();
    const i = lap.samples.yaw.findIndex((v, k) => k > 0 && Math.abs(v - lap.samples.yaw[k - 1]) > Math.PI);
    expect(i).toBeGreaterThan(0);
    const mid = sampleAtTime(lap, (lap.samples.t[i - 1] + lap.samples.t[i]) / 2).yaw;
    expect(Math.abs(Math.abs(mid) - Math.PI)).toBeLessThan(0.02);
    const u = unwrap(lap.samples.yaw);
    expect(u[u.length - 1] - u[0]).toBeCloseTo(2.0, 9);
  });

  it('samples by distance consistently with time and clamps out of range', () => {
    const lap = synthLap();
    expect(sampleAtDistance(lap, 250).t).toBeCloseTo(5.0, 9);
    expect(sampleAtDistance(lap, -10).t).toBe(0);
    expect(sampleAtDistance(lap, 1e6).t).toBeCloseTo(10, 9);
    expect(sampleAtTime(lap, 99).lapDistance).toBeCloseTo(500, 9);
  });

  it('computes the distance-based delta of a 2 % slower lap', () => {
    const a = synthLap(1);
    const b = synthLap(1.02);
    const d = deltaTimeByDistance(a, b, 10);
    expect(d.s[0]).toBe(0);
    expect(d.s[d.s.length - 1]).toBeCloseTo(500, 9);
    d.s.forEach((s, k) => expect(d.delta[k]).toBeCloseTo((s / 50) * 0.02, 9));
    expect(d.final).toBeCloseTo(0.2, 9);
  });
});

describe('alignment', () => {
  it('applies a column-major matrix and keeps heading consistent with reflection', () => {
    const lap = synthLap();
    // reflection z → −z then translation (+10, +1, −5)
    lap.alignment = { toModel: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 10, 1, -5, 1], rmsError: 0.4 };
    lap.samples.z = lap.samples.x.map((v) => v * 0.5);
    const m = applyAlignment(lap);
    expect(m.x[10]).toBeCloseTo(lap.samples.x[10] + 10, 9);
    expect(m.y[10]).toBeCloseTo(3, 9);
    expect(m.z[10]).toBeCloseTo(-lap.samples.z[10] - 5, 9);
    expect(m.heading[10]).toBeCloseTo(Math.atan2(1, -0.5), 9);
  });

  it('refuses a lap without alignment', () => {
    expect(() => applyAlignment(synthLap())).toThrow(/alignment/);
  });
});

describe('summary and loaders', () => {
  const measured: ExperimentsFile = {
    ...pendingExperiments(),
    status: 'measured',
    setups: {
      default: {
        label: 'Setup padrão', params: { frontWing: 20 },
        laps: [
          { lapTimeMs: 81000, sectorsMs: [27000, 27000, 27000], valid: true, telemetry: 'telemetry/a.json' },
          { lapTimeMs: 81200, sectorsMs: [27100, 27000, 27100], valid: true, telemetry: 'telemetry/b.json' },
          { lapTimeMs: 79000, sectorsMs: null, valid: false, telemetry: 'telemetry/c.json' },
        ],
      },
      optimized: {
        label: 'Setup calculado', params: { frontWing: 14 },
        laps: [
          { lapTimeMs: 80500, sectorsMs: null, valid: true, telemetry: 'telemetry/d.json' },
          { lapTimeMs: 80700, sectorsMs: null, valid: true, telemetry: 'telemetry/e.json' },
        ],
      },
    },
  };

  it('uses valid laps only and computes M', () => {
    const s = summary(measured);
    expect(s.isPending).toBe(false);
    expect(s.setups.default.nValid).toBe(2);
    expect(s.setups.default.bestMs).toBe(81000);
    expect(s.setups.default.meanMs).toBe(81100);
    expect(s.setups.default.stdMs).toBeCloseTo(Math.sqrt(20000), 9);
    expect(s.setups.default.sectorMeansMs).toEqual([27050, 27000, 27050]);
    expect(s.improvementPct).toBeCloseTo(((81100 - 80600) / 81100) * 100, 9);
  });

  it('reports pending with null figures', () => {
    const s = summary(pendingExperiments());
    expect(s.isPending).toBe(true);
    expect(s.improvementPct).toBeNull();
    expect(s.setups.optimized.meanMs).toBeNull();
  });

  it('loads the real experiments.json shipped in public/data', async () => {
    const file = fileURLToPath(new URL('../../../public/data/experiments/experiments.json', import.meta.url));
    const text = readFileSync(file, 'utf-8');
    const exp = await loadExperiments({
      baseUrl: '/data/',
      fetchFn: async (u) => {
        expect(u).toBe('/data/experiments/experiments.json');
        return new Response(text, { status: 200 });
      },
    });
    expect(exp.status).toBe('pending');
    expect(exp.setups.default.label).toBe('Setup padrão');
    expect(exp.conditions.game).toBe('F1 26');
  });

  it('falls back to pending on 404 and validates lap files', async () => {
    const exp = await loadExperiments({ fetchFn: async () => new Response('nope', { status: 404 }) });
    expect(exp.status).toBe('pending');
    const good = synthLap();
    const lap = await loadLap('telemetry/x.json', {
      baseUrl: 'data',
      fetchFn: async (u) => {
        expect(u).toBe('data/telemetry/x.json');
        return new Response(JSON.stringify(good), { status: 200 });
      },
    });
    expect(lap.samples.t.length).toBe(101);
    const bad = synthLap();
    bad.samples.gear = bad.samples.gear.slice(1);
    expect(() => validateLap(bad)).toThrow(/gear/);
  });

  it('formats lap times', () => {
    expect(formatLapTime(81046)).toBe('1:21.046');
    expect(formatLapTime(59999.6)).toBe('1:00.000');
    expect(formatLapTime(null)).toBe('—');
  });
});
