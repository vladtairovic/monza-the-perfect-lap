// Unit tests for the pure parts of the audio engine (Node env: no AudioContext here).
import { describe, expect, it } from 'vitest';
import {
  BPM,
  STEPS_PER_BAR,
  VoiceLimiter,
  barSeconds,
  beatSeconds,
  clamp,
  crushCurve,
  dbToGain,
  duckGain,
  dueSteps,
  engineCutoff,
  engineHarmonics,
  engineLevel,
  equalPowerGains,
  expMap,
  fadeShape,
  finite,
  firingFrequency,
  freqToMidi,
  gainToDb,
  gearChange,
  harvestAmount,
  kerbRate,
  layerAmount,
  midiToFreq,
  mulberry32,
  nextBarStep,
  parseMuted,
  parseSampleRpm,
  phrasePosition,
  presenceCutoff,
  presenceGain,
  rpmNorm,
  slowMoCutoff,
  slowMoPitch,
  smoothstep,
  softClipCurve,
  spoolTarget,
  squealAmount,
  stepAt,
  stepSeconds,
  stepTime,
  toStage,
  windLevel,
} from './math';
import { STAGES, hasChromaticCell, melodicLine, stageEnergy, type PlayingStage } from './composition';
import { SFX_NAMES } from './types';
import { SFX_RULES } from './sfx';

const STAGE_IDS: PlayingStage[] = [1, 2, 3, 4];

describe('scalar helpers', () => {
  it('clamp handles bounds and NaN', () => {
    expect(clamp(2)).toBe(1);
    expect(clamp(-1)).toBe(0);
    expect(clamp(0.3)).toBe(0.3);
    expect(clamp(Number.NaN)).toBe(0);
    expect(clamp(5, 1, 3)).toBe(3);
  });

  it('finite falls back on non-numbers', () => {
    expect(finite(3, 1)).toBe(3);
    expect(finite(Number.POSITIVE_INFINITY, 1)).toBe(1);
    expect(finite('7', 1)).toBe(1);
    expect(finite(undefined, 2)).toBe(2);
  });

  it('dB conversions round-trip', () => {
    expect(dbToGain(0)).toBeCloseTo(1, 10);
    expect(dbToGain(-6)).toBeCloseTo(0.501187, 5);
    expect(dbToGain(-20)).toBeCloseTo(0.1, 10);
    for (const db of [-60, -24, -3, 0, 6]) expect(gainToDb(dbToGain(db))).toBeCloseTo(db, 9);
    expect(gainToDb(0)).toBe(-120);
    expect(gainToDb(-1, -90)).toBe(-90);
  });

  it('midi <-> frequency', () => {
    expect(midiToFreq(69)).toBeCloseTo(440, 10);
    expect(midiToFreq(62)).toBeCloseTo(293.6648, 3); // D4
    expect(midiToFreq(81)).toBeCloseTo(880, 8);
    expect(freqToMidi(midiToFreq(38))).toBeCloseTo(38, 10);
  });

  it('smoothstep / expMap / fades', () => {
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5, 10);
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 2)).toBe(1);
    expect(expMap(0, 100, 10000)).toBeCloseTo(100, 8);
    expect(expMap(0.5, 100, 10000)).toBeCloseTo(1000, 6);
    expect(expMap(1, 100, 10000)).toBeCloseTo(10000, 6);
    expect(fadeShape(0, 1, 0)).toBe(0);
    expect(fadeShape(0, 1, 1)).toBeCloseTo(1, 10);
    expect(fadeShape(1, 0, 1)).toBeCloseTo(0, 10);
    expect(fadeShape(0.2, 0.8, 0.5)).toBeGreaterThan(0.2);
    for (const x of [0, 0.1, 0.33, 0.5, 0.9, 1]) {
      const { out, in: inn } = equalPowerGains(x);
      expect(out * out + inn * inn).toBeCloseTo(1, 10);
    }
  });

  it('PRNG is deterministic and in [0,1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('shaper curves are bounded and monotonic', () => {
    const c = softClipCurve(513, 2.5);
    expect(c.length).toBe(513);
    expect(c[0]).toBeCloseTo(-1, 6);
    expect(c[512]).toBeCloseTo(1, 6);
    expect(c[256]).toBeCloseTo(0, 6);
    for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1]);
    const k = crushCurve(6, 257);
    for (const v of k) expect(Math.abs(v)).toBeLessThanOrEqual(1);
    expect(new Set(Array.from(k)).size).toBeLessThanOrEqual(7);
  });
});

describe('musical timing', () => {
  it('100 bpm grid', () => {
    expect(BPM).toBe(100);
    expect(beatSeconds()).toBeCloseTo(0.6, 12);
    expect(stepSeconds()).toBeCloseTo(0.15, 12);
    expect(barSeconds()).toBeCloseTo(2.4, 12);
    expect(STEPS_PER_BAR).toBe(16);
  });

  it('stepTime has no drift and stepAt inverts it', () => {
    const dur = stepSeconds();
    expect(stepTime(10, 0, 160000, dur)).toBeCloseTo(10 + 160000 * 0.15, 6);
    expect(stepTime(5, 32, 48, dur)).toBeCloseTo(5 + 16 * 0.15, 10);
    for (const s of [0, 1, 17, 999]) expect(stepAt(3, 0, stepTime(3, 0, s, dur) + 1e-6, dur)).toBe(s);
  });

  it('bar quantisation', () => {
    expect(nextBarStep(0)).toBe(0);
    expect(nextBarStep(1)).toBe(16);
    expect(nextBarStep(16)).toBe(16);
    expect(nextBarStep(17)).toBe(32);
  });

  it('lookahead window returns only due steps', () => {
    const dur = 0.15;
    expect(dueSteps(0, 0, 0, 0.12, dur)).toEqual([0]);
    expect(dueSteps(0, 0, 0, 0.31, dur)).toEqual([0, 1, 2]);
    expect(dueSteps(0, 0, 3, 0.31, dur)).toEqual([]);
    expect(dueSteps(0, 0, 0, 1000, dur, 8)).toHaveLength(8);
  });

  it('phrase position wraps', () => {
    expect(phrasePosition(0, 0, 128)).toBe(0);
    expect(phrasePosition(130, 0, 128)).toBe(2);
    expect(phrasePosition(16, 32, 128)).toBe(112);
  });
});

describe('mix helpers', () => {
  it('duck curve', () => {
    expect(duckGain(0)).toBe(1);
    expect(duckGain(1)).toBe(0);
    expect(gainToDb(duckGain(0.25))).toBeCloseTo(-10, 6);
    expect(gainToDb(duckGain(0.5))).toBeCloseTo(-20, 6);
    expect(duckGain(Number.NaN)).toBe(1);
    expect(duckGain(0.3)).toBeGreaterThan(duckGain(0.6));
  });

  it('slow motion', () => {
    expect(slowMoPitch(1)).toBe(1);
    expect(slowMoPitch(0.25)).toBeCloseTo(0.5, 10);
    expect(slowMoPitch(0)).toBeCloseTo(Math.sqrt(0.1), 10);
    expect(slowMoCutoff(1)).toBeCloseTo(20000, 6);
    expect(slowMoCutoff(0.1)).toBeCloseTo(500, 6);
    expect(slowMoCutoff(0.5)).toBeLessThan(slowMoCutoff(0.8));
  });

  it('layers gate smoothly by intensity', () => {
    expect(layerAmount(0, 0)).toBe(1);
    expect(layerAmount(0.1, 0.5)).toBe(0);
    expect(layerAmount(0.9, 0.5)).toBe(1);
    expect(layerAmount(0.5, 0.5)).toBeCloseTo(0.5, 6);
  });

  it('stage coercion', () => {
    expect(toStage(2)).toBe(2);
    expect(toStage(7)).toBe(4);
    expect(toStage(-3)).toBe(0);
    expect(toStage(2.6)).toBe(3);
    expect(toStage('x')).toBe(0);
  });

  it('persistence and sample parsing', () => {
    expect(parseMuted('1')).toBe(true);
    expect(parseMuted('true')).toBe(true);
    expect(parseMuted('0')).toBe(false);
    expect(parseMuted(null)).toBe(false);
    expect(parseSampleRpm('/media/audio/onboard.ogg#rpm=9800')).toBe(9800);
    expect(parseSampleRpm('/a.wav?x=1&rpm=11000')).toBe(11000);
    expect(parseSampleRpm('/a.wav')).toBe(10500);
  });
});

describe('engine model (2026 V6, four-stroke)', () => {
  it('firing frequency f = rpm/60 × 3', () => {
    expect(firingFrequency(4000)).toBeCloseTo(200, 10);
    expect(firingFrequency(6000)).toBeCloseTo(300, 10);
    expect(firingFrequency(10500)).toBeCloseTo(525, 10);
    expect(firingFrequency(13000)).toBeCloseTo(650, 10);
    expect(firingFrequency(12000, 4, 4)).toBeCloseTo(400, 10); // sanity: inline-4
    expect(firingFrequency(12000, 1, 2)).toBeCloseTo(200, 10); // sanity: 2-stroke single
  });

  it('harmonic series f/2, f, 2f, 3f and cam order', () => {
    const h = engineHarmonics(12000);
    expect(h.fundamental).toBeCloseTo(600, 10);
    expect(h.half).toBeCloseTo(300, 10);
    expect(h.second).toBeCloseTo(1200, 10);
    expect(h.third).toBeCloseTo(1800, 10);
    expect(h.cam).toBeCloseTo(100, 10);
    expect(engineHarmonics(Number.NaN).fundamental).toBeCloseTo(200, 10); // falls back to 4000 rpm
    expect(engineHarmonics(99999).fundamental).toBeCloseTo(750, 10); // safety clamp 15000 rpm
  });

  it('throttle opens the filter and raises the level', () => {
    expect(rpmNorm(4000)).toBe(0);
    expect(rpmNorm(13000)).toBe(1);
    expect(engineCutoff(0, 4000)).toBeCloseTo(800, 6);
    expect(engineCutoff(1, 13000)).toBeCloseTo(9500, 6);
    expect(engineCutoff(1, 8000)).toBeGreaterThan(engineCutoff(0.2, 8000));
    expect(engineLevel(0)).toBeCloseTo(0.38, 10);
    expect(engineLevel(1, 1)).toBeCloseTo(1, 10);
    expect(engineLevel(0.8)).toBeGreaterThan(engineLevel(0.3));
  });

  it('turbo spool and harvesting behave plausibly', () => {
    expect(spoolTarget(13000, 1, 1)).toBeCloseTo(1, 10);
    expect(spoolTarget(4000, 1, 1)).toBe(0);
    expect(spoolTarget(11000, 0)).toBeLessThan(spoolTarget(11000, 1));
    expect(harvestAmount(0, 12000)).toBeGreaterThan(harvestAmount(1, 12000));
  });

  it('gear change detection', () => {
    expect(gearChange(undefined, 3)).toBeNull();
    expect(gearChange(3, 3)).toBeNull();
    expect(gearChange(3, 4)).toBe('up');
    expect(gearChange(5, 2)).toBe('down');
    expect(gearChange(3, Number.NaN)).toBeNull();
    expect(gearChange(3.2, 3.4)).toBeNull();
  });

  it('presence maps far→onboard monotonically', () => {
    expect(presenceCutoff(0)).toBeCloseTo(650, 6);
    expect(presenceCutoff(1)).toBeCloseTo(18000, 6);
    expect(presenceGain(1)).toBeCloseTo(1, 10);
    expect(presenceGain(0)).toBeLessThan(presenceGain(0.5));
  });
});

describe('ambience model', () => {
  it('wind power ∝ v²', () => {
    expect(windLevel(0)).toBe(0);
    expect(windLevel(46) / windLevel(23)).toBeCloseTo(4, 10);
    expect(windLevel(92)).toBeCloseTo(1, 10);
    expect(windLevel(200)).toBe(1);
    expect(windLevel(-5)).toBe(0);
  });

  it('tyre squeal and kerb rate', () => {
    expect(squealAmount(0)).toBe(0);
    expect(squealAmount(1)).toBe(1);
    expect(squealAmount(0.5)).toBeGreaterThan(squealAmount(0.3));
    expect(kerbRate(60)).toBeCloseTo(50, 10);
    expect(kerbRate(0)).toBe(6);
    expect(kerbRate(500)).toBe(75);
  });
});

describe('VoiceLimiter', () => {
  const rules = { tick: { max: 2, minInterval: 0.05 }, boom: { max: 1, minInterval: 0 } };

  it('drops triggers inside the minimum interval (per-frame spam)', () => {
    const l = new VoiceLimiter(rules);
    let granted = 0;
    for (let f = 0; f < 60; f++) if (l.request('tick', f / 60, 0.03).ok) granted++;
    // 1 s of 60 fps calls with 50 ms min interval → at most ~20 voices
    expect(granted).toBeLessThanOrEqual(21);
    expect(granted).toBeGreaterThanOrEqual(15);
  });

  it('steals the oldest voice beyond max', () => {
    const l = new VoiceLimiter(rules);
    const a = l.request('boom', 0, 2);
    const b = l.request('boom', 0.5, 2);
    expect(a.ok && b.ok).toBe(true);
    expect(b.steal).toEqual([a.id]);
    expect(l.count('boom', 0.6)).toBe(1);
  });

  it('expires finished voices and supports release', () => {
    const l = new VoiceLimiter(rules);
    const a = l.request('tick', 0, 0.1);
    l.request('tick', 0.06, 0.1);
    expect(l.count('tick', 0.07)).toBe(2);
    expect(l.count('tick', 0.5)).toBe(0);
    const c = l.request('tick', 0.5, 0.1);
    expect(c.steal).toEqual([]);
    l.release('tick', c.id);
    expect(l.count('tick', 0.55)).toBe(0);
    expect(a.id).not.toBe(c.id);
  });

  it('unknown names use the fallback rule', () => {
    const l = new VoiceLimiter(rules, { max: 1, minInterval: 1 });
    expect(l.request('other', 0, 1).ok).toBe(true);
    expect(l.request('other', 0.5, 1).ok).toBe(false);
  });
});

describe('composition (original score)', () => {
  it('every stage defines its layers and only uses them', () => {
    for (const id of STAGE_IDS) {
      const def = STAGES[id];
      expect(def.stage).toBe(id);
      const layers = new Set(def.layers.map((l) => l.id));
      for (let s = 0; s < def.bars * STEPS_PER_BAR; s++) {
        for (const e of def.events(s, 1, () => 0.5)) {
          expect(layers.has(e.layer)).toBe(true);
          expect(e.vel).toBeGreaterThan(0);
          expect(e.vel).toBeLessThanOrEqual(1.2);
          expect(e.steps).toBeGreaterThan(0);
          for (const m of e.midi) {
            expect(m).toBeGreaterThanOrEqual(20);
            expect(m).toBeLessThanOrEqual(96);
          }
        }
      }
    }
  });

  it('every stage starts with a downbeat event (bar-quantised entries land on the one)', () => {
    for (const id of STAGE_IDS) expect(STAGES[id].events(0, 0.5, () => 0.5).length).toBeGreaterThan(0);
  });

  it('avoids the famous chromatic spy cell x, x+1, x+2, x+1', () => {
    expect(hasChromaticCell([59, 60, 61, 60])).toBe(true); // detector sanity check
    for (const id of STAGE_IDS) expect(hasChromaticCell(melodicLine(id))).toBe(false);
  });

  it('stage 1 motif returns in stage 4 (thematic arc D–A–G)', () => {
    const m1 = melodicLine(1).slice(0, 3).map((n) => n % 12);
    const m4 = melodicLine(4).slice(0, 3).map((n) => n % 12);
    expect(m1).toEqual([2, 9, 7]);
    expect(m4).toEqual(m1);
  });

  it('energy rises across the emotional arc', () => {
    const e = STAGE_IDS.map((id) => stageEnergy(id, 1));
    expect(e[0]).toBeLessThan(e[1]);
    expect(e[1]).toBeLessThan(e[2]);
    expect(e[2]).toBeLessThan(e[3]);
  });

  it('intensity adds layers', () => {
    for (const id of STAGE_IDS) expect(stageEnergy(id, 1)).toBeGreaterThan(stageEnergy(id, 0.05));
  });
});

describe('sfx catalogue', () => {
  it('has exactly the 16 contract names, each with a sane voice rule', () => {
    expect(SFX_NAMES).toHaveLength(16);
    expect(new Set(SFX_NAMES).size).toBe(16);
    expect(Object.keys(SFX_RULES).sort()).toEqual([...SFX_NAMES].sort());
    for (const n of SFX_NAMES) {
      const r = SFX_RULES[n];
      expect(r.max).toBeGreaterThanOrEqual(1);
      expect(r.minInterval).toBeGreaterThan(0);
      expect(r.dur).toBeGreaterThan(0);
      expect(r.dur).toBeLessThanOrEqual(3);
    }
  });
});
