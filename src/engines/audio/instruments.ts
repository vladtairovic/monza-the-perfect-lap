// Synth voices for the score (drone, pad, pluck, bass, brass-stab, lead, bell, kick, snare, tom, hat,
// tick, sub, riser) plus the `Voice` node-bag used by every one-shot (automatic cleanup on `ended`).

import type { AudioGraph } from './context';
import type { NoteEvent } from './composition';
import { midiToFreq } from './math';

// ------------------------------------------------------------------ AudioParam helpers
/** Freezes a param at time t, keeping any ramp in progress up to t (cancelAndHold with fallback). */
export function holdParam(p: AudioParam, t: number, fallbackValue?: number): void {
  if (typeof p.cancelAndHoldAtTime === 'function') {
    try {
      p.cancelAndHoldAtTime(t);
      return;
    } catch {
      /* fall through */
    }
  }
  const v = fallbackValue ?? p.value;
  p.cancelScheduledValues(t);
  p.setValueAtTime(v, t);
}

/** Smoothly moves a param towards `value` (no zipper noise); safe to call every frame. */
export function glide(p: AudioParam, value: number, now: number, tau: number): void {
  p.setTargetAtTime(value, now, Math.max(0.001, tau));
}

/** Linear attack then exponential decay to silence. Returns the end time. */
export function perc(p: AudioParam, t: number, peak: number, attack: number, decay: number): number {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(Math.max(1e-4, peak), t + attack);
  p.exponentialRampToValueAtTime(1e-4, t + attack + decay);
  return t + attack + decay;
}

/** Attack, decay to sustain, hold until `t + hold`, then release (time-constant). Returns end time. */
export function adsr(
  p: AudioParam,
  t: number,
  peak: number,
  attack: number,
  decay: number,
  sustain: number,
  hold: number,
  release: number,
): number {
  const tr = t + Math.max(hold, attack);
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + attack);
  p.setTargetAtTime(peak * sustain, t + attack, Math.max(0.001, decay / 3));
  p.setTargetAtTime(0, tr, Math.max(0.001, release / 4));
  return tr + release;
}

/** Exponential sweep between two positive values. */
export function sweep(p: AudioParam, t0: number, from: number, t1: number, to: number): void {
  p.setValueAtTime(Math.max(1e-4, from), t0);
  p.exponentialRampToValueAtTime(Math.max(1e-4, to), Math.max(t0 + 1e-3, t1));
}

// ------------------------------------------------------------------ Voice (node bag)
/**
 * Owns every node of a one-shot voice. All sources are started/stopped on creation; when the last
 * one fires `ended`, every node is disconnected (no leaks, no manual bookkeeping).
 */
export class Voice {
  readonly g: AudioGraph;
  readonly ctx: BaseAudioContext;
  readonly out: GainNode;
  endTime = 0;
  onDone: (() => void) | null = null;
  private readonly nodes: AudioNode[] = [];
  private readonly sources: AudioScheduledSourceNode[] = [];
  private live = 0;
  private done = false;

  constructor(g: AudioGraph, dest: AudioNode | null, level = 1) {
    this.g = g;
    this.ctx = g.ctx;
    this.out = this.gain(level);
    if (dest) this.out.connect(dest);
  }

  get finished(): boolean {
    return this.done;
  }

  gain(value = 1): GainNode {
    const n = this.ctx.createGain();
    n.gain.value = value;
    return this.track(n);
  }

  filter(type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return this.track(f);
  }

  pan(x: number): StereoPannerNode {
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, x));
    return this.track(p);
  }

  shaper(curve: Float32Array<ArrayBuffer>, oversample: OverSampleType = '2x'): WaveShaperNode {
    const s = this.ctx.createWaveShaper();
    s.curve = curve;
    s.oversample = oversample;
    return this.track(s);
  }

  osc(type: OscillatorType, freq: number, t0: number, t1: number, detune = 0): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.frequency.setValueAtTime(freq, t0);
    o.detune.value = detune;
    this.addSource(o, t0, t1);
    return o;
  }

  noise(t0: number, t1: number, rate = 1): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = this.g.noise;
    s.loop = true;
    s.playbackRate.value = rate;
    this.addSource(s, t0, t1, Math.random() * (this.g.noise.duration - 0.1));
    return s;
  }

  buffer(buf: AudioBuffer, t0: number, t1: number, loop = false): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = loop;
    this.addSource(s, t0, t1);
    return s;
  }

  /** Quick fade + stop (voice stealing, stopAll). */
  kill(at: number, fade = 0.02): void {
    if (this.done) return;
    const g = this.out.gain;
    holdParam(g, at);
    g.linearRampToValueAtTime(0, at + Math.max(0.005, fade));
    const stopAt = at + Math.max(0.005, fade) + 0.01;
    for (const s of this.sources) {
      try {
        s.stop(stopAt);
      } catch {
        /* not started or already stopped */
      }
    }
  }

  dispose(): void {
    if (this.done) return;
    this.done = true;
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.nodes.length = 0;
    this.sources.length = 0;
    const cb = this.onDone;
    this.onDone = null;
    cb?.();
  }

  private track<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  private addSource(s: AudioScheduledSourceNode, t0: number, t1: number, offset?: number): void {
    this.track(s);
    this.sources.push(s);
    this.live++;
    s.onended = () => {
      this.live--;
      if (this.live <= 0) this.dispose();
    };
    if (offset !== undefined && s instanceof AudioBufferSourceNode) s.start(t0, Math.max(0, offset));
    else s.start(t0);
    s.stop(Math.max(t0 + 0.001, t1));
    this.endTime = Math.max(this.endTime, t1);
  }
}

// ------------------------------------------------------------------ music instruments
const rand = (a: number): number => (Math.random() * 2 - 1) * a;

export function drone(g: AudioGraph, out: AudioNode, t: number, freqs: readonly number[], dur: number, vel: number, bright = 0.2): void {
  const v = new Voice(g, out);
  const a = 1.6;
  const r = 2.2;
  const end = t + dur + r + 0.1;
  const lp = v.filter('lowpass', 180 + bright * 700, 1.8);
  const lfo = v.osc('sine', 0.09 + Math.random() * 0.05, t, end);
  const lfoAmt = v.gain(60 + bright * 160);
  lfo.connect(lfoAmt).connect(lp.frequency);
  const env = v.gain(0);
  lp.connect(env).connect(v.out);
  freqs.forEach((f, i) => {
    const lvl = (i === 0 ? 0.5 : 0.32) / freqs.length;
    for (const d of [-7, 6]) {
      const o = v.osc('sawtooth', f, t, end, d + rand(2));
      o.connect(v.gain(lvl)).connect(lp);
    }
    if (i === 0) v.osc('sine', f, t, end).connect(v.gain(0.3)).connect(env);
  });
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(vel * 0.5, t + a);
  env.gain.setValueAtTime(vel * 0.5, t + Math.max(a, dur));
  env.gain.setTargetAtTime(0, t + Math.max(a, dur), r / 4);
}

export function pad(g: AudioGraph, out: AudioNode, t: number, freqs: readonly number[], dur: number, vel: number, bright = 0.3): void {
  const v = new Voice(g, out);
  const a = 0.9;
  const r = 1.6;
  const end = t + dur + r + 0.1;
  const lp = v.filter('lowpass', 300, 0.9);
  lp.frequency.setValueAtTime(300, t);
  lp.frequency.exponentialRampToValueAtTime(400 + bright * 2600, t + a * 1.5);
  lp.frequency.setTargetAtTime(350 + bright * 1200, t + a * 1.5, Math.max(0.2, dur * 0.5));
  const env = v.gain(0);
  lp.connect(env).connect(v.out);
  const n = freqs.length;
  freqs.forEach((f, i) => {
    const pan = v.pan(n > 1 ? (i / (n - 1)) * 0.7 - 0.35 : 0);
    pan.connect(lp);
    for (const d of [-8, 8]) v.osc('sawtooth', f, t, end, d + rand(3)).connect(v.gain(0.5 / n)).connect(pan);
  });
  adsr(env.gain, t, vel * 0.32, a, 0.6, 0.85, dur, r);
}

export interface PluckOpts {
  decay?: number;
  bright?: number;
  q?: number;
}

export function pluck(g: AudioGraph, out: AudioNode, t: number, freq: number, vel: number, o: PluckOpts = {}): void {
  const v = new Voice(g, out);
  const decay = o.decay ?? 0.6;
  const bright = o.bright ?? 0.3;
  const end = t + 0.004 + decay + 0.05;
  const saw = v.osc('sawtooth', freq, t, end);
  saw.detune.setValueAtTime(18, t);
  saw.detune.setTargetAtTime(0, t, 0.015);
  const sq = v.osc('square', freq, t, end, -5);
  const lp = v.filter('lowpass', 300, o.q ?? 3 + bright * 4);
  lp.frequency.setValueAtTime(250 + bright * 5000 + vel * 1500, t);
  lp.frequency.setTargetAtTime(220 + bright * 400, t + 0.003, decay * 0.18);
  saw.connect(v.gain(0.5)).connect(lp);
  sq.connect(v.gain(0.25)).connect(lp);
  const env = v.gain(0);
  lp.connect(env).connect(v.out);
  perc(env.gain, t, vel * 0.32, 0.003, decay);
}

export function bass(g: AudioGraph, out: AudioNode, t: number, freq: number, dur: number, vel: number, bright = 0.3): void {
  const v = new Voice(g, out);
  const end = t + dur + 0.12;
  const lp = v.filter('lowpass', 200, 5);
  lp.frequency.setValueAtTime(140 + bright * 900 + vel * 700, t);
  lp.frequency.setTargetAtTime(110 + bright * 300, t + 0.005, 0.07);
  v.osc('sawtooth', freq, t, end).connect(v.gain(0.5)).connect(lp);
  v.osc('square', freq, t, end, -4).connect(v.gain(0.25)).connect(lp);
  const drive = v.gain(1.6);
  const sh = v.shaper(g.softClip);
  const env = v.gain(0);
  lp.connect(drive).connect(sh).connect(env).connect(v.out);
  v.osc('sine', freq / 2, t, end).connect(v.gain(0.45)).connect(env);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(vel * 0.42, t + 0.004);
  env.gain.setTargetAtTime(vel * 0.3, t + 0.004, 0.08);
  env.gain.setTargetAtTime(0, t + Math.max(0.01, dur), 0.02);
}

export function stab(g: AudioGraph, out: AudioNode, t: number, freqs: readonly number[], dur: number, vel: number): void {
  const v = new Voice(g, out);
  const end = t + dur + 0.4;
  const lp = v.filter('lowpass', 500, 1.2);
  lp.frequency.setValueAtTime(500, t);
  lp.frequency.exponentialRampToValueAtTime(1800 + vel * 3200, t + 0.035);
  lp.frequency.setTargetAtTime(1100 + vel * 600, t + 0.035, 0.12);
  const n = Math.max(1, freqs.length);
  for (const f of freqs) {
    for (const d of [-7, 7]) {
      const o = v.osc('sawtooth', f, t, end, d);
      o.detune.setValueAtTime(d - 45, t); // brass "scoop" into the note
      o.detune.setTargetAtTime(d, t, 0.02);
      o.connect(v.gain(0.55 / n)).connect(lp);
    }
  }
  if (freqs.length > 0) v.osc('square', freqs[0] / 2, t, end).connect(v.gain(0.18)).connect(lp);
  const env = v.gain(0);
  lp.connect(env).connect(v.out);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(vel * 0.36, t + 0.012);
  env.gain.setTargetAtTime(vel * 0.26, t + 0.012, 0.09);
  env.gain.setTargetAtTime(0, t + Math.max(0.03, dur), 0.07);
}

export function lead(g: AudioGraph, out: AudioNode, t: number, freq: number, dur: number, vel: number): void {
  const v = new Voice(g, out);
  const end = t + dur + 0.45;
  const o1 = v.osc('sawtooth', freq, t, end);
  const o2 = v.osc('sawtooth', freq, t, end, 9);
  const o3 = v.osc('triangle', freq * 2, t, end);
  const vib = v.osc('sine', 5.4, t, end);
  const vibAmt = v.gain(0);
  vibAmt.gain.setValueAtTime(0, t);
  vibAmt.gain.linearRampToValueAtTime(0, t + 0.18);
  vibAmt.gain.linearRampToValueAtTime(14, t + 0.6);
  vib.connect(vibAmt);
  vibAmt.connect(o1.detune);
  vibAmt.connect(o2.detune);
  const lp = v.filter('lowpass', 900, 1.6);
  lp.frequency.setValueAtTime(900, t);
  lp.frequency.exponentialRampToValueAtTime(2600 + vel * 1800, t + 0.06);
  lp.frequency.setTargetAtTime(2000, t + 0.06, 0.3);
  o1.connect(v.gain(0.5)).connect(lp);
  o2.connect(v.gain(0.3)).connect(lp);
  o3.connect(v.gain(0.06)).connect(lp);
  const env = v.gain(0);
  lp.connect(env).connect(v.out);
  adsr(env.gain, t, vel * 0.2, 0.02, 0.2, 0.8, dur, 0.32);
}

export function bell(g: AudioGraph, out: AudioNode, t: number, freq: number, vel: number): void {
  const v = new Voice(g, out);
  const end = t + 3.3;
  const car = v.osc('sine', freq, t, end);
  const mod = v.osc('sine', freq * 3.5, t, end);
  const idx = v.gain(0);
  idx.gain.setValueAtTime(freq * 2.2, t);
  idx.gain.exponentialRampToValueAtTime(freq * 0.05, t + 1.6);
  mod.connect(idx).connect(car.frequency);
  const env = v.gain(0);
  car.connect(env).connect(v.out);
  perc(env.gain, t, vel * 0.14, 0.004, 3.0);
  const part = v.osc('sine', freq * 2.76, t, t + 1.3);
  const pe = v.gain(0);
  part.connect(pe).connect(v.out);
  perc(pe.gain, t, vel * 0.05, 0.002, 1.2);
}

export function kick(g: AudioGraph, out: AudioNode, t: number, vel: number): void {
  const v = new Voice(g, out);
  const end = t + 0.55;
  const o = v.osc('sine', 150, t, end);
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(46, t + 0.11);
  const drive = v.gain(1.4);
  const sh = v.shaper(g.softClip);
  const env = v.gain(0);
  o.connect(drive).connect(sh).connect(env).connect(v.out);
  env.gain.setValueAtTime(vel * 0.95, t);
  env.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
  const n = v.noise(t, t + 0.02);
  const ce = v.gain(0);
  n.connect(v.filter('highpass', 1500, 0.7)).connect(ce).connect(v.out);
  perc(ce.gain, t, vel * 0.25, 0.0005, 0.008);
}

export function snare(g: AudioGraph, out: AudioNode, t: number, vel: number): void {
  const v = new Voice(g, out);
  const end = t + 0.3;
  const n = v.noise(t, end);
  const ne = v.gain(0);
  n.connect(v.filter('highpass', 1400, 0.7)).connect(ne).connect(v.out);
  perc(ne.gain, t, vel * 0.5, 0.001, 0.2);
  const body = v.osc('triangle', 200, t, t + 0.15);
  body.frequency.exponentialRampToValueAtTime(160, t + 0.05);
  const be = v.gain(0);
  body.connect(be).connect(v.out);
  perc(be.gain, t, vel * 0.35, 0.001, 0.09);
}

export function tom(g: AudioGraph, out: AudioNode, t: number, freq: number, vel: number): void {
  const v = new Voice(g, out);
  const end = t + 0.5;
  const o = v.osc('sine', freq * 1.35, t, end);
  o.frequency.exponentialRampToValueAtTime(freq, t + 0.06);
  o.frequency.exponentialRampToValueAtTime(freq * 0.8, t + 0.45);
  const env = v.gain(0);
  o.connect(env).connect(v.out);
  perc(env.gain, t, vel * 0.6, 0.002, 0.42);
  const n = v.noise(t, t + 0.08);
  const ne = v.gain(0);
  n.connect(v.filter('lowpass', 900, 0.7)).connect(ne).connect(v.out);
  perc(ne.gain, t, vel * 0.12, 0.001, 0.05);
}

export function hat(g: AudioGraph, out: AudioNode, t: number, vel: number, open = false): void {
  const v = new Voice(g, out);
  const decay = open ? 0.28 : 0.045;
  const n = v.noise(t, t + decay + 0.03);
  const env = v.gain(0);
  n.connect(v.filter('highpass', 7000, 0.7)).connect(v.filter('bandpass', 10500, 0.8)).connect(env).connect(v.out);
  perc(env.gain, t, vel * 0.22, 0.001, decay);
}

export function tick(g: AudioGraph, out: AudioNode, t: number, vel: number, bright = 0.4): void {
  const v = new Voice(g, out);
  const f = 1700 + bright * 1500;
  const o = v.osc('sine', f, t, t + 0.05);
  const env = v.gain(0);
  o.connect(env).connect(v.out);
  perc(env.gain, t, vel * 0.16, 0.001, 0.03);
  const n = v.noise(t, t + 0.03);
  const ne = v.gain(0);
  n.connect(v.filter('bandpass', 4200, 4)).connect(ne).connect(v.out);
  perc(ne.gain, t, vel * 0.08, 0.0005, 0.012);
}

export function sub(g: AudioGraph, out: AudioNode, t: number, freq: number, vel: number): void {
  const v = new Voice(g, out);
  const end = t + 0.95;
  const o = v.osc('sine', freq * 1.6, t, end);
  o.frequency.exponentialRampToValueAtTime(freq, t + 0.05);
  const h = v.osc('triangle', freq * 2, t, end);
  const lp = v.filter('lowpass', 260, 0.7);
  o.connect(lp);
  h.connect(v.gain(0.15)).connect(lp);
  const env = v.gain(0);
  lp.connect(env).connect(v.out);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(vel * 0.55, t + 0.012);
  env.gain.exponentialRampToValueAtTime(5e-4, t + 0.9);
}

export function riser(g: AudioGraph, out: AudioNode, t: number, dur: number, vel: number, pitch = 1): void {
  const v = new Voice(g, out);
  const d = Math.max(0.2, dur);
  const end = t + d + 0.05;
  const n = v.noise(t, end);
  const bp = v.filter('bandpass', 250, 2.5);
  sweep(bp.frequency, t, 250 * pitch, t + d, 7000 * pitch);
  const ne = v.gain(0);
  n.connect(bp).connect(ne).connect(v.out);
  ne.gain.setValueAtTime(1e-4, t);
  ne.gain.exponentialRampToValueAtTime(vel * 0.22, t + d * 0.97);
  ne.gain.linearRampToValueAtTime(0, t + d);
  const saw = v.osc('sawtooth', midiToFreq(45) * pitch, t, end);
  sweep(saw.frequency, t, midiToFreq(45) * pitch, t + d, midiToFreq(69) * pitch);
  const lp = v.filter('lowpass', 300, 1.5);
  sweep(lp.frequency, t, 300, t + d, 3500);
  const se = v.gain(0);
  saw.connect(lp).connect(se).connect(v.out);
  se.gain.setValueAtTime(0, t);
  se.gain.linearRampToValueAtTime(vel * 0.09, t + d * 0.97);
  se.gain.linearRampToValueAtTime(0, t + d);
}

// ------------------------------------------------------------------ dispatcher
/** Renders one composition event at time t on the given output (a stage layer). */
export function playNote(g: AudioGraph, out: AudioNode, e: NoteEvent, t: number, stepDur: number, velScale = 1): void {
  const dur = e.steps * stepDur;
  const vel = Math.max(0, Math.min(1.2, e.vel * velScale));
  const f = e.midi.map(midiToFreq);
  const b = e.bright ?? 0.3;
  switch (e.inst) {
    case 'drone':
      drone(g, out, t, f, dur, vel, b);
      break;
    case 'pad':
      pad(g, out, t, f, dur, vel, b);
      break;
    case 'pluck':
      if (f.length) pluck(g, out, t, f[0], vel, { decay: 0.35 + Math.min(1.2, dur * 0.6), bright: b });
      break;
    case 'pulse':
      if (f.length) pluck(g, out, t, f[0], vel, { decay: 0.11 + 0.05 * b, bright: 0.05 + 0.25 * b, q: 6 });
      break;
    case 'arp':
      if (f.length) pluck(g, out, t, f[0], vel, { decay: 0.22, bright: b, q: 2 + 3 * b });
      break;
    case 'bass':
      if (f.length) bass(g, out, t, f[0], dur, vel, b);
      break;
    case 'stab':
      stab(g, out, t, f, dur, vel);
      break;
    case 'lead':
      if (f.length) lead(g, out, t, f[0], dur, vel);
      break;
    case 'bell':
      if (f.length) bell(g, out, t, f[0], vel);
      break;
    case 'kick':
      kick(g, out, t, vel);
      break;
    case 'snare':
      snare(g, out, t, vel);
      break;
    case 'tom':
      tom(g, out, t, f.length ? f[0] : 110, vel);
      break;
    case 'hat':
      hat(g, out, t, vel, e.open === true);
      break;
    case 'tick':
      tick(g, out, t, vel, b);
      break;
    case 'sub':
      if (f.length) sub(g, out, t, f[0], vel);
      break;
    case 'riser':
      riser(g, out, t, dur, vel);
      break;
  }
}
