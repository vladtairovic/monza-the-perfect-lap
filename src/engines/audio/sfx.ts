// Procedural one-shot effects: FM sweeps, filtered noise bursts, sub thumps. Short, layered, tasteful.
// Each name has a voice rule (max concurrent + min interval) so per-frame calls never pile up;
// every voice disconnects itself when its last source ends.

import type { AudioGraph } from './context';
import type { SfxName, SfxOptions } from './types';
import { Voice, perc, sweep } from './instruments';
import { VoiceLimiter, clamp, finite, type VoiceRule } from './math';

export interface SfxRule extends VoiceRule {
  /** Nominal length (s) used for voice bookkeeping. */
  dur: number;
  /** Send to the shared fx reverb. */
  verb: number;
}

export const SFX_RULES: Readonly<Record<SfxName, SfxRule>> = {
  'holo-on': { max: 2, minInterval: 0.08, dur: 0.75, verb: 0.35 },
  'holo-off': { max: 2, minInterval: 0.08, dur: 0.55, verb: 0.3 },
  scan: { max: 1, minInterval: 0.3, dur: 1.4, verb: 0.25 },
  'data-tick': { max: 4, minInterval: 0.03, dur: 0.06, verb: 0.1 },
  impact: { max: 2, minInterval: 0.15, dur: 2.4, verb: 0.45 },
  whoosh: { max: 3, minInterval: 0.08, dur: 0.95, verb: 0.3 },
  'gear-up': { max: 2, minInterval: 0.05, dur: 0.12, verb: 0.1 },
  'gear-down': { max: 2, minInterval: 0.05, dur: 0.35, verb: 0.12 },
  brake: { max: 1, minInterval: 0.3, dur: 1.0, verb: 0.2 },
  kerb: { max: 2, minInterval: 0.1, dur: 0.42, verb: 0.1 },
  'ui-click': { max: 3, minInterval: 0.03, dur: 0.05, verb: 0.08 },
  reveal: { max: 1, minInterval: 0.5, dur: 2.5, verb: 0.6 },
  heartbeat: { max: 1, minInterval: 0.35, dur: 0.7, verb: 0.15 },
  riser: { max: 1, minInterval: 0.5, dur: 2.9, verb: 0.3 },
  glitch: { max: 2, minInterval: 0.06, dur: 0.4, verb: 0.15 },
  'lock-on': { max: 1, minInterval: 0.3, dur: 0.75, verb: 0.2 },
};

type Builder = (v: Voice, t: number, p: number) => void;

// ------------------------------------------------------------------ building blocks
function beep(v: Voice, t: number, f: number, dur: number, level: number, dest: AudioNode, type: OscillatorType = 'sine'): void {
  const o = v.osc(type, f, t, t + dur + 0.02);
  const e = v.gain(0);
  e.gain.setValueAtTime(0, t);
  e.gain.linearRampToValueAtTime(level, t + 0.002);
  e.gain.setValueAtTime(level, t + Math.max(0.003, dur - 0.01));
  e.gain.linearRampToValueAtTime(0, t + dur);
  o.connect(e).connect(dest);
}

function click(v: Voice, t: number, hp: number, level: number): void {
  const n = v.noise(t, t + 0.03);
  const e = v.gain(0);
  n.connect(v.filter('highpass', hp, 0.8)).connect(e).connect(v.out);
  perc(e.gain, t, level, 0.0005, 0.012);
}

function thunk(v: Voice, t: number, f0: number, f1: number, level: number, dur: number): void {
  const o = v.osc('sine', f0, t, t + dur + 0.03);
  sweep(o.frequency, t, f0, t + dur, f1);
  const e = v.gain(0);
  o.connect(e).connect(v.out);
  perc(e.gain, t, level, 0.002, dur);
}

function pop(v: Voice, t: number, f: number, level: number, dur: number): void {
  const n = v.noise(t, t + dur + 0.02);
  const e = v.gain(0);
  n.connect(v.filter('bandpass', f, 1.5)).connect(e).connect(v.out);
  perc(e.gain, t, level, 0.001, dur);
}

// ------------------------------------------------------------------ the 16 effects
const BUILDERS: Readonly<Record<SfxName, Builder>> = {
  'holo-on': (v, t, p) => {
    const end = t + 0.75;
    const car = v.osc('sine', 300 * p, t, end);
    sweep(car.frequency, t, 300 * p, t + 0.32, 1400 * p);
    const mod = v.osc('sine', 600 * p, t, end);
    sweep(mod.frequency, t, 600 * p, t + 0.32, 2800 * p);
    const idx = v.gain(0);
    idx.gain.setValueAtTime(500 * p, t);
    idx.gain.exponentialRampToValueAtTime(40 * p, t + 0.5);
    mod.connect(idx).connect(car.frequency);
    const env = v.gain(0);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.2, t + 0.03);
    env.gain.setTargetAtTime(0.09, t + 0.03, 0.12);
    env.gain.setTargetAtTime(0, t + 0.4, 0.07);
    car.connect(env).connect(v.out);
    [1760, 2637, 3520].forEach((f, i) => {
      const t0 = t + 0.1 + i * 0.07;
      const o = v.osc('sine', f * p, t0, t0 + 0.3);
      const e = v.gain(0);
      perc(e.gain, t0, 0.05, 0.004, 0.25);
      o.connect(e).connect(v.out);
    });
    const n = v.noise(t, t + 0.55);
    const ne = v.gain(0);
    ne.gain.setValueAtTime(0, t);
    ne.gain.linearRampToValueAtTime(0.06, t + 0.15);
    ne.gain.linearRampToValueAtTime(0, t + 0.5);
    n.connect(v.filter('bandpass', 3000 * p, 1.5)).connect(ne).connect(v.out);
  },

  'holo-off': (v, t, p) => {
    const end = t + 0.5;
    const car = v.osc('sine', 1400 * p, t, end);
    sweep(car.frequency, t, 1400 * p, t + 0.35, 180 * p);
    const mod = v.osc('sine', 2100 * p, t, end);
    sweep(mod.frequency, t, 2100 * p, t + 0.35, 270 * p);
    const idx = v.gain(0);
    idx.gain.setValueAtTime(300 * p, t);
    idx.gain.linearRampToValueAtTime(0, t + 0.35);
    mod.connect(idx).connect(car.frequency);
    const env = v.gain(0);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.26, t + 0.01);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    car.connect(env).connect(v.out);
    const n = v.noise(t, t + 0.35);
    const bp = v.filter('bandpass', 4000 * p, 2);
    sweep(bp.frequency, t, 4000 * p, t + 0.3, 400 * p);
    const ne = v.gain(0);
    perc(ne.gain, t, 0.07, 0.005, 0.3);
    n.connect(bp).connect(ne).connect(v.out);
    thunk(v, t + 0.3, 180 * p, 120 * p, 0.12, 0.06);
  },

  scan: (v, t, p) => {
    const d = 1.3;
    const end = t + d + 0.05;
    const sp = v.pan(-0.7);
    sp.pan.setValueAtTime(-0.7, t);
    sp.pan.linearRampToValueAtTime(0.7, t + d);
    sp.connect(v.out);
    const n = v.noise(t, end);
    const bp = v.filter('bandpass', 600 * p, 8);
    bp.frequency.setValueAtTime(600 * p, t);
    bp.frequency.exponentialRampToValueAtTime(5000 * p, t + d * 0.55);
    bp.frequency.exponentialRampToValueAtTime(900 * p, t + d);
    const stutter = v.gain(0.6);
    v.osc('square', 14, t, end).connect(v.gain(0.4)).connect(stutter.gain);
    const env = v.gain(0);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.3, t + 0.15);
    env.gain.setValueAtTime(0.3, t + d - 0.25);
    env.gain.linearRampToValueAtTime(0, t + d);
    n.connect(bp).connect(stutter).connect(env).connect(sp);
    beep(v, t, 1800 * p, 0.06, 0.05, sp);
    beep(v, t + d - 0.08, 2400 * p, 0.06, 0.05, sp);
  },

  'data-tick': (v, t, p) => {
    const f = (2200 + Math.random() * 800) * p;
    beep(v, t, f, 0.035, 0.08, v.out);
    beep(v, t, f * 2, 0.02, 0.015, v.out, 'square');
  },

  impact: (v, t, p) => {
    const pre = v.gain(1.3);
    const post = v.gain(0.7);
    pre.connect(v.shaper(v.g.softClip)).connect(post).connect(v.out);
    const s = v.osc('sine', 70 * p, t, t + 2.3);
    sweep(s.frequency, t, 70 * p, t + 0.8, 28 * p);
    const se = v.gain(0);
    se.gain.setValueAtTime(0.9, t);
    se.gain.exponentialRampToValueAtTime(0.001, t + 2.2);
    s.connect(se).connect(pre);
    const body = v.osc('triangle', 110 * p, t, t + 0.7);
    sweep(body.frequency, t, 110 * p, t + 0.5, 55 * p);
    const be = v.gain(0);
    perc(be.gain, t, 0.35, 0.002, 0.6);
    body.connect(be).connect(pre);
    const n = v.noise(t, t + 0.35);
    const lp = v.filter('lowpass', 4000 * p, 0.8);
    sweep(lp.frequency, t, 4000 * p, t + 0.25, 400 * p);
    const ne = v.gain(0);
    perc(ne.gain, t, 0.5, 0.001, 0.25);
    n.connect(lp).connect(ne).connect(pre);
  },

  whoosh: (v, t, p) => {
    const d = 0.9;
    const end = t + d + 0.02;
    const sp = v.pan(-0.8);
    sp.pan.setValueAtTime(-0.8, t);
    sp.pan.linearRampToValueAtTime(0.8, t + d);
    sp.connect(v.out);
    const n = v.noise(t, end);
    const bp = v.filter('bandpass', 250 * p, 1.2);
    bp.frequency.setValueAtTime(250 * p, t);
    bp.frequency.exponentialRampToValueAtTime(2800 * p, t + d * 0.5);
    bp.frequency.exponentialRampToValueAtTime(500 * p, t + d);
    const env = v.gain(0);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.4, t + d * 0.5);
    env.gain.linearRampToValueAtTime(0, t + d);
    n.connect(bp).connect(env).connect(sp);
    const n2 = v.noise(t, end, 0.5);
    const e2 = v.gain(0);
    e2.gain.setValueAtTime(0, t);
    e2.gain.linearRampToValueAtTime(0.25, t + d * 0.5);
    e2.gain.linearRampToValueAtTime(0, t + d);
    n2.connect(v.filter('lowpass', 300 * p, 0.7)).connect(e2).connect(sp);
  },

  'gear-up': (v, t, p) => {
    click(v, t, 3000 * p, 0.35);
    beep(v, t, 3100 * p, 0.06, 0.06, v.out);
    thunk(v, t, 140 * p, 90 * p, 0.25, 0.07);
  },

  'gear-down': (v, t, p) => {
    click(v, t, 2000 * p, 0.3);
    beep(v, t, 2300 * p, 0.06, 0.05, v.out);
    thunk(v, t, 110 * p, 70 * p, 0.28, 0.09);
    pop(v, t + 0.06, 900 * p, 0.4, 0.05);
    pop(v, t + 0.17, 700 * p, 0.25, 0.04);
  },

  brake: (v, t, p) => {
    const d = 0.95;
    const n = v.noise(t, t + d + 0.05);
    const bp = v.filter('bandpass', 1200 * p, 1);
    sweep(bp.frequency, t, 1200 * p, t + d, 500 * p);
    const ne = v.gain(0);
    ne.gain.setValueAtTime(0, t);
    ne.gain.linearRampToValueAtTime(0.38, t + 0.05);
    ne.gain.exponentialRampToValueAtTime(0.001, t + d);
    n.connect(bp).connect(ne).connect(v.out);
    const w = v.osc('sine', 2900 * p, t, t + d);
    sweep(w.frequency, t, 2900 * p, t + d, 1700 * p);
    const we = v.gain(0);
    we.gain.setValueAtTime(0, t);
    we.gain.linearRampToValueAtTime(0.04, t + 0.08);
    we.gain.exponentialRampToValueAtTime(0.001, t + d);
    w.connect(we).connect(v.out);
    const chirp = v.osc('sine', 1150 * p, t, t + 0.18);
    v.osc('sine', 31, t, t + 0.18).connect(v.gain(40 * p)).connect(chirp.frequency);
    const ce = v.gain(0);
    perc(ce.gain, t, 0.05, 0.01, 0.15);
    chirp.connect(ce).connect(v.out);
    thunk(v, t, 75 * p, 50 * p, 0.25, 0.3);
  },

  kerb: (v, t, p) => {
    const d = 0.4;
    const am = v.gain(0.5);
    v.osc('square', 38 * p, t, t + d).connect(v.gain(0.5)).connect(am.gain);
    v.noise(t, t + d).connect(v.filter('lowpass', 700 * p, 0.8)).connect(am);
    v.osc('sine', 52 * p, t, t + d).connect(v.gain(0.6)).connect(am);
    const env = v.gain(0);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.4, t + 0.02);
    env.gain.setValueAtTime(0.4, t + d - 0.12);
    env.gain.linearRampToValueAtTime(0, t + d);
    am.connect(env).connect(v.out);
  },

  'ui-click': (v, t, p) => {
    beep(v, t, 1300 * p, 0.015, 0.1, v.out);
    click(v, t, 5000 * p, 0.05);
  },

  reveal: (v, t, p) => {
    const d = 2.4;
    [587.33, 880, 1318.5].forEach((f, i) => {
      const t0 = t + i * 0.06;
      const o = v.osc('triangle', f * p, t0, t + d);
      const o2 = v.osc('sine', f * p * 2, t0, t + d, 4);
      const lp = v.filter('lowpass', 800, 0.8);
      lp.frequency.setValueAtTime(800, t0);
      lp.frequency.exponentialRampToValueAtTime(6000, t0 + 0.6);
      lp.frequency.exponentialRampToValueAtTime(1500, t + d);
      const e = v.gain(0);
      e.gain.setValueAtTime(0, t0);
      e.gain.linearRampToValueAtTime(0.07, t0 + 0.5);
      e.gain.exponentialRampToValueAtTime(0.001, t + d);
      o.connect(lp);
      o2.connect(v.gain(0.3)).connect(lp);
      lp.connect(e).connect(v.out);
    });
    const s = v.osc('sine', 73.42 * p, t, t + 2.1);
    const se = v.gain(0);
    se.gain.setValueAtTime(0, t);
    se.gain.linearRampToValueAtTime(0.3, t + 0.4);
    se.gain.exponentialRampToValueAtTime(0.001, t + 2.0);
    s.connect(se).connect(v.out);
    const n = v.noise(t, t + 1.2);
    const ne = v.gain(0);
    ne.gain.setValueAtTime(0, t);
    ne.gain.linearRampToValueAtTime(0.03, t + 0.5);
    ne.gain.linearRampToValueAtTime(0, t + 1.2);
    n.connect(v.filter('highpass', 5000, 0.7)).connect(ne).connect(v.out);
  },

  heartbeat: (v, t, p) => {
    const lp = v.filter('lowpass', 260, 0.7);
    lp.connect(v.out);
    const beat = (t0: number, f0: number, f1: number, level: number, dur: number): void => {
      const o = v.osc('sine', f0, t0, t0 + dur + 0.05);
      sweep(o.frequency, t0, f0, t0 + dur * 0.6, f1);
      const h = v.osc('triangle', f0 * 2, t0, t0 + dur + 0.05);
      const e = v.gain(0);
      perc(e.gain, t0, level, 0.006, dur);
      o.connect(e);
      h.connect(v.gain(0.2)).connect(e);
      e.connect(lp);
    };
    beat(t, 62 * p, 42 * p, 0.8, 0.18);
    beat(t + 0.26, 55 * p, 38 * p, 0.55, 0.16);
  },

  riser: (v, t, p) => {
    const d = 2.7;
    const end = t + d + 0.05;
    const n = v.noise(t, end);
    const bp = v.filter('bandpass', 300 * p, 4);
    sweep(bp.frequency, t, 300 * p, t + d, 7000 * p);
    const ne = v.gain(0);
    ne.gain.setValueAtTime(1e-4, t);
    ne.gain.exponentialRampToValueAtTime(0.25, t + d * 0.97);
    ne.gain.linearRampToValueAtTime(0, t + d);
    n.connect(bp).connect(ne).connect(v.out);
    const saw = v.osc('sawtooth', 98 * p, t, end);
    sweep(saw.frequency, t, 98 * p, t + d, 392 * p);
    const lp = v.filter('lowpass', 400, 1.2);
    sweep(lp.frequency, t, 400, t + d, 4000);
    const se = v.gain(0);
    se.gain.setValueAtTime(0, t);
    se.gain.linearRampToValueAtTime(0.1, t + d * 0.97);
    se.gain.linearRampToValueAtTime(0, t + d);
    saw.connect(lp).connect(se).connect(v.out);
  },

  glitch: (v, t, p) => {
    const crush = v.shaper(v.g.crush, 'none');
    crush.connect(v.out);
    const count = 6 + Math.floor(Math.random() * 5);
    for (let i = 0; i < count; i++) {
      const t0 = t + Math.random() * 0.3;
      const dur = 0.015 + Math.random() * 0.03;
      const f = (200 + Math.random() * 2800) * p;
      const o = v.osc(Math.random() < 0.5 ? 'square' : 'sawtooth', f, t0, t0 + dur + 0.005);
      const e = v.gain(0);
      e.gain.setValueAtTime(0.06 + Math.random() * 0.05, t0);
      e.gain.setValueAtTime(0, t0 + dur);
      o.connect(e).connect(crush);
    }
    for (let i = 0; i < 2; i++) {
      const t0 = t + Math.random() * 0.25;
      const n = v.noise(t0, t0 + 0.05);
      const e = v.gain(0);
      e.gain.setValueAtTime(0.08, t0);
      e.gain.setValueAtTime(0, t0 + 0.03);
      n.connect(v.filter('highpass', 2000, 0.7)).connect(e).connect(crush);
    }
  },

  'lock-on': (v, t, p) => {
    const lp = v.filter('lowpass', 3200, 0.7);
    lp.connect(v.out);
    beep(v, t, 1200 * p, 0.06, 0.1, lp, 'square');
    beep(v, t + 0.12, 1600 * p, 0.06, 0.1, lp, 'square');
    const o = v.osc('square', 2400 * p, t + 0.24, t + 0.62);
    v.osc('sine', 18, t + 0.24, t + 0.62).connect(v.gain(12 * p)).connect(o.frequency);
    const e = v.gain(0);
    e.gain.setValueAtTime(0, t + 0.24);
    e.gain.linearRampToValueAtTime(0.1, t + 0.25);
    e.gain.setValueAtTime(0.1, t + 0.55);
    e.gain.linearRampToValueAtTime(0, t + 0.6);
    o.connect(e).connect(lp);
  },
};

// ------------------------------------------------------------------ player
export class SfxPlayer {
  /** Slow-motion pitch factor applied to every new voice. */
  pitch = 1;
  private readonly limiter = new VoiceLimiter(SFX_RULES);
  private readonly active = new Map<number, Voice>();

  constructor(private readonly g: AudioGraph) {}

  get count(): number {
    return this.active.size;
  }

  play(name: SfxName, opts: SfxOptions = {}): boolean {
    const build = BUILDERS[name];
    const rule = SFX_RULES[name];
    if (!build || !rule) return false;
    const ctx = this.g.ctx;
    const now = ctx.currentTime;
    const t = now + 0.005 + Math.max(0, finite(opts.when, 0));
    const p = clamp(finite(opts.pitch, 1), 0.25, 4) * this.pitch;
    const grant = this.limiter.request(name, t, rule.dur / Math.min(1, p));
    if (!grant.ok) return false;
    for (const id of grant.steal) this.active.get(id)?.kill(now, 0.03);
    const v = new Voice(this.g, null, clamp(finite(opts.gain, 1), 0, 2));
    v.out.connect(v.pan(clamp(finite(opts.pan, 0), -1, 1))).connect(this.g.sfxBus);
    if (rule.verb > 0) v.out.connect(v.gain(rule.verb)).connect(this.g.fxVerbIn);
    v.onDone = () => {
      this.active.delete(grant.id);
      this.limiter.release(name, grant.id);
    };
    try {
      build(v, t, p);
    } catch (err) {
      v.dispose();
      console.warn(`[audio] sfx "${name}" failed`, err);
      return false;
    }
    this.active.set(grant.id, v);
    return true;
  }

  stopAll(fade = 0.1): void {
    const now = this.g.ctx.currentTime;
    for (const v of this.active.values()) v.kill(now, fade);
  }

  dispose(): void {
    this.stopAll(0.01);
    this.active.clear();
    this.limiter.clear();
  }
}
