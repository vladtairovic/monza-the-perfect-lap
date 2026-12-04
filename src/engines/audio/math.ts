// Pure, dependency-free helpers for the procedural audio engine.
// No Web Audio objects are touched here, so everything is unit-tested in Node (audio.test.ts).

import type { MusicStage } from './types';

// ---------------------------------------------------------------- musical clock
export const BPM = 100;
export const STEPS_PER_BEAT = 4; // 16th notes
export const BEATS_PER_BAR = 4;
export const STEPS_PER_BAR = STEPS_PER_BEAT * BEATS_PER_BAR;

// ---------------------------------------------------------------- engine constants
/** 2026 F1 power unit: 1.6 L V6, four-stroke, single turbo, MGU-K only (no MGU-H). */
export const ENGINE_CYLINDERS = 6;
export const ENGINE_STROKES = 4;
export const ENGINE_RPM_MIN = 4000;
export const ENGINE_RPM_MAX = 13000;
/** Hard safety clamp applied to incoming rpm values. */
export const ENGINE_RPM_SAFE_MIN = 1500;
export const ENGINE_RPM_SAFE_MAX = 15000;
/** Reference rpm assumed for an optional engine recording (override with `#rpm=` in the URL). */
export const SAMPLE_DEFAULT_RPM = 10500;

// ---------------------------------------------------------------- scalar helpers
/** Clamp with NaN safety: NaN maps to `lo`. */
export function clamp(x: number, lo = 0, hi = 1): number {
  if (!(x >= lo)) return lo;
  return x > hi ? hi : x;
}

/** Returns `x` when finite, otherwise `fallback`. */
export function finite(x: unknown, fallback: number): number {
  return typeof x === 'number' && Number.isFinite(x) ? x : fallback;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Exponential interpolation between two positive values (t in 0..1). */
export function expMap(t: number, lo: number, hi: number): number {
  return lo * Math.pow(hi / lo, clamp(t));
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number, floor = -120): number {
  if (!(gain > 0)) return floor;
  return Math.max(floor, 20 * Math.log10(gain));
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

/** Equal-power shaped value between `from` and `to` at progress x (0..1). */
export function fadeShape(from: number, to: number, x: number): number {
  const t = clamp(x);
  if (to >= from) return from + (to - from) * Math.sin((t * Math.PI) / 2);
  return to + (from - to) * Math.cos((t * Math.PI) / 2);
}

/** Equal-power crossfade gains; out² + in² = 1 for every x. */
export function equalPowerGains(x: number): { out: number; in: number } {
  const t = clamp(x);
  return { out: Math.cos((t * Math.PI) / 2), in: Math.sin((t * Math.PI) / 2) };
}

/** Small deterministic PRNG (mulberry32) so compositions are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** tanh soft-clip transfer curve for WaveShaperNode, normalised to ±1. */
export function softClipCurve(samples = 2048, drive = 2): Float32Array<ArrayBuffer> {
  const n = Math.max(3, Math.floor(samples));
  const curve = new Float32Array(n);
  const k = Math.max(0.01, drive);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

/** Staircase curve (bit-crush look-alike) used by the glitch effect. */
export function crushCurve(levels = 8, samples = 1024): Float32Array<ArrayBuffer> {
  const n = Math.max(3, Math.floor(samples));
  const q = Math.max(2, Math.floor(levels));
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.round(x * (q / 2)) / (q / 2);
  }
  return curve;
}

// ---------------------------------------------------------------- musical timing
export function beatSeconds(bpm = BPM): number {
  return 60 / bpm;
}

export function stepSeconds(bpm = BPM, stepsPerBeat = STEPS_PER_BEAT): number {
  return 60 / bpm / stepsPerBeat;
}

export function barSeconds(bpm = BPM, beatsPerBar = BEATS_PER_BAR): number {
  return (60 / bpm) * beatsPerBar;
}

/** Absolute time of `step` on a grid anchored at (anchorStep, anchorTime). No drift accumulation. */
export function stepTime(anchorTime: number, anchorStep: number, step: number, stepDur: number): number {
  return anchorTime + (step - anchorStep) * stepDur;
}

/** First bar-aligned step >= step. */
export function nextBarStep(step: number, stepsPerBar = STEPS_PER_BAR): number {
  return Math.ceil(step / stepsPerBar) * stepsPerBar;
}

/** Step index (floored) that sounds at `time` on the given grid. */
export function stepAt(anchorTime: number, anchorStep: number, time: number, stepDur: number): number {
  return anchorStep + Math.floor((time - anchorTime) / stepDur + 1e-9);
}

/**
 * Steps from `fromStep` whose start time is before `horizon` (lookahead scheduling window).
 * `max` protects against bursts after a long stall.
 */
export function dueSteps(
  anchorTime: number,
  anchorStep: number,
  fromStep: number,
  horizon: number,
  stepDur: number,
  max = 64,
): number[] {
  const out: number[] = [];
  for (let s = fromStep; out.length < max; s++) {
    if (stepTime(anchorTime, anchorStep, s, stepDur) >= horizon) break;
    out.push(s);
  }
  return out;
}

/** Position of a global step inside a phrase that started at `startStep` (always 0..len-1). */
export function phrasePosition(step: number, startStep: number, phraseSteps: number): number {
  const p = (step - startStep) % phraseSteps;
  return p < 0 ? p + phraseSteps : p;
}

/** Layer audibility for a given intensity (smooth gate around the threshold). */
export function layerAmount(intensity: number, threshold: number): number {
  if (threshold <= 0) return 1;
  return smoothstep(threshold - 0.06, threshold + 0.06, clamp(intensity));
}

/** Coerces any input to a valid MusicStage (rounded, clamped 0..4). */
export function toStage(x: unknown): MusicStage {
  const n = Math.round(clamp(finite(x, 0), 0, 4));
  return n as MusicStage;
}

// ---------------------------------------------------------------- mix helpers
/**
 * Music ducking: 0 → unity, 1 → silence, in between a dB curve (-40 dB per unit),
 * e.g. duck(0.25) ≈ -10 dB, duck(0.5) ≈ -20 dB.
 */
export function duckGain(amount: number): number {
  const a = clamp(finite(amount, 0));
  if (a <= 0) return 1;
  if (a >= 1) return 0;
  return dbToGain(-40 * a);
}

/** Slow motion pitch factor (softened tape effect): sqrt(rate), rate clamped to 0.1..1. */
export function slowMoPitch(rate: number): number {
  return Math.sqrt(clamp(finite(rate, 1), 0.1, 1));
}

/** Music "darkening" lowpass cutoff for a playback rate (1 → open, 0.1 → ~500 Hz). */
export function slowMoCutoff(rate: number): number {
  const r = clamp(finite(rate, 1), 0.1, 1);
  return expMap((r - 0.1) / 0.9, 500, 20000);
}

export function parseMuted(raw: string | null | undefined): boolean {
  return raw === '1' || raw === 'true';
}

export function parseSampleRpm(url: string, fallback = SAMPLE_DEFAULT_RPM): number {
  const m = /[#?&]rpm=(\d+(?:\.\d+)?)/.exec(url);
  const v = m ? Number(m[1]) : NaN;
  return Number.isFinite(v) && v > 500 ? v : fallback;
}

// ---------------------------------------------------------------- engine model
/** Firing frequency (Hz) of a four-stroke engine: rpm/60 × cylinders/2. V6 → rpm/60 × 3. */
export function firingFrequency(rpm: number, cylinders = ENGINE_CYLINDERS, strokes = ENGINE_STROKES): number {
  return (rpm / 60) * (cylinders / (strokes / 2));
}

export interface EngineHarmonics {
  /** Half order (f/2) */
  half: number;
  /** Firing frequency f */
  fundamental: number;
  second: number;
  third: number;
  /** Camshaft order (once per cycle): cylinder-to-cylinder roughness */
  cam: number;
}

export function clampRpm(rpm: number): number {
  return clamp(finite(rpm, ENGINE_RPM_MIN), ENGINE_RPM_SAFE_MIN, ENGINE_RPM_SAFE_MAX);
}

export function engineHarmonics(rpm: number): EngineHarmonics {
  const r = clampRpm(rpm);
  const f = firingFrequency(r);
  return { half: f / 2, fundamental: f, second: 2 * f, third: 3 * f, cam: r / 120 };
}

/** 0 at 4000 rpm, 1 at 13000 rpm. */
export function rpmNorm(rpm: number): number {
  return clamp((finite(rpm, ENGINE_RPM_MIN) - ENGINE_RPM_MIN) / (ENGINE_RPM_MAX - ENGINE_RPM_MIN));
}

/** Throttle/rpm dependent lowpass: ~800 Hz on overrun at low rpm, ~9.5 kHz flat out. */
export function engineCutoff(throttle: number, rpm: number): number {
  return expMap(0.65 * clamp(throttle) + 0.35 * rpmNorm(rpm), 800, 9500);
}

/** Engine loudness 0.38 (overrun) .. 1 (full load). */
export function engineLevel(throttle: number, load = throttle): number {
  return 0.38 + 0.62 * Math.pow(clamp(throttle), 0.8) * (0.7 + 0.3 * clamp(load));
}

/** Pre-saturation drive: more throttle → more harmonics. */
export function engineDrive(throttle: number, load = throttle): number {
  return 0.5 + 1.6 * clamp(throttle) * (0.6 + 0.4 * clamp(load));
}

export interface HarmonicMix {
  half: number;
  fundamental: number;
  fundamentalB: number;
  second: number;
  third: number;
}

/** Per-harmonic gains; upper orders grow with throttle (and rpm for the 3rd). */
export function harmonicMix(throttle: number, rpm: number): HarmonicMix {
  const th = clamp(throttle);
  const r = rpmNorm(rpm);
  return {
    half: 0.2 - 0.05 * r,
    fundamental: 0.42,
    fundamentalB: 0.12 + 0.06 * th,
    second: 0.09 + 0.12 * th,
    third: 0.03 + 0.07 * th * r,
  };
}

/** MGU-K whine (geared to the crankshaft): tracks rpm. */
export function mguKFrequency(rpm: number): number {
  return clampRpm(rpm) * 0.36;
}

/** Turbo compressor whistle for a spool state 0..1 (spool lags rpm/load in the engine). */
export function turboFrequency(spool: number): number {
  return 2200 + 6800 * clamp(spool);
}

/** Target spool: rpm and load both needed for boost. */
export function spoolTarget(rpm: number, throttle: number, load = throttle): number {
  return rpmNorm(rpm) * (0.3 + 0.7 * clamp(throttle) * clamp(load));
}

/** Energy harvesting amount 0..1: lift-off at high rpm makes the MGU-K whine louder. */
export function harvestAmount(throttle: number, rpm: number): number {
  const th = clamp(throttle);
  const r = rpmNorm(rpm);
  return th < 0.3 ? (1 - th / 0.3) * (0.3 + 0.7 * r) : 0.15 * th;
}

export type GearShift = 'up' | 'down' | null;

export function gearChange(prev: number | undefined, next: number | undefined): GearShift {
  if (typeof prev !== 'number' || typeof next !== 'number') return null;
  if (!Number.isFinite(prev) || !Number.isFinite(next)) return null;
  const a = Math.round(prev);
  const b = Math.round(next);
  if (b > a) return 'up';
  if (b < a) return 'down';
  return null;
}

/** Distance / occlusion lowpass (0 far → 650 Hz, 1 onboard → 18 kHz). */
export function presenceCutoff(x: number): number {
  return expMap(clamp(x), 650, 18000);
}

export function presenceGain(x: number): number {
  return 0.28 + 0.72 * clamp(x);
}

/** Reverb send: distant cars excite the "grandstand" space more. */
export function presenceVerb(x: number): number {
  return 0.55 * Math.pow(1 - clamp(x), 1.5);
}

// ---------------------------------------------------------------- ambience model
/** Aerodynamic noise power ∝ v²; 1.0 at vRef (≈ 331 km/h by default). */
export function windLevel(speedMs: number, vRef = 92): number {
  const v = Math.max(0, finite(speedMs, 0));
  return clamp((v / vRef) * (v / vRef));
}

/** Wind spectrum brightens with speed. */
export function windCutoff(speedMs: number): number {
  return clamp(250 + 55 * Math.max(0, finite(speedMs, 0)), 250, 8000);
}

export function squealAmount(slip: number): number {
  return smoothstep(0.12, 0.85, clamp(finite(slip, 0)));
}

/** Kerb rumble rate (Hz) = speed / stripe spacing, clamped to a musical-ish range. */
export function kerbRate(speedMs: number, spacing = 1.2): number {
  return clamp(Math.max(0, finite(speedMs, 0)) / spacing, 6, 75);
}

// ---------------------------------------------------------------- voice limiting
export interface VoiceRule {
  /** Maximum simultaneous voices for this name (oldest is stolen). */
  max: number;
  /** Minimum seconds between two triggers (extra triggers are dropped). */
  minInterval: number;
}

export interface VoiceGrant {
  ok: boolean;
  id: number;
  /** Ids of voices that must be stopped to make room. */
  steal: number[];
}

/**
 * Time-injected voice limiter: pure bookkeeping, no audio.
 * Prevents pile-ups when an effect is requested every frame.
 */
export class VoiceLimiter {
  private readonly active = new Map<string, Array<{ id: number; end: number }>>();
  private readonly last = new Map<string, number>();
  private nextId = 1;

  constructor(
    private readonly rules: Readonly<Record<string, VoiceRule>>,
    private readonly fallback: VoiceRule = { max: 4, minInterval: 0.02 },
  ) {}

  request(name: string, now: number, duration: number): VoiceGrant {
    const rule = this.rules[name] ?? this.fallback;
    const list = (this.active.get(name) ?? []).filter((v) => v.end > now);
    const last = this.last.get(name);
    if (last !== undefined && now >= last && now - last < rule.minInterval) {
      this.active.set(name, list);
      return { ok: false, id: 0, steal: [] };
    }
    const steal: number[] = [];
    const max = Math.max(1, Math.floor(rule.max));
    while (list.length >= max) {
      const v = list.shift();
      if (v) steal.push(v.id);
    }
    const id = this.nextId++;
    list.push({ id, end: now + Math.max(0, duration) });
    this.active.set(name, list);
    this.last.set(name, now);
    return { ok: true, id, steal };
  }

  release(name: string, id: number): void {
    const list = this.active.get(name);
    if (!list) return;
    const i = list.findIndex((v) => v.id === id);
    if (i >= 0) list.splice(i, 1);
  }

  count(name: string, now: number): number {
    return (this.active.get(name) ?? []).filter((v) => v.end > now).length;
  }

  clear(): void {
    this.active.clear();
    this.last.clear();
  }
}
