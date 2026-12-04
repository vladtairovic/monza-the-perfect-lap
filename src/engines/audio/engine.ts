// 2026 F1 power-unit synthesiser: 1.6 L V6 four-stroke turbo + MGU-K (no MGU-H in 2026 rules).
//
//  harmonics f/2, f, f(+7c), 2f, 3f  (f = rpm/60 × 3)          ┐
//  intake/exhaust band-noise (tracks 2.2 f)                     ├─► cam-order AM ─► drive ─► tanh shaper ─► exhaust body ─► throttle LP ─► level ─► ignition cut ─┐
//  optional recorded loop (playbackRate = rpm / refRpm)  ───────────────────────────────────────────────────► throttle LP  │
//  turbo whistle (lags rpm/load), MGU-K whine, road rumble, transmission whine ──────────────────────────────────────────────┴► out ─► presence chain ─► engineBus
//
//  A shared ConstantSource drives every harmonic's detune: gear shifts are transient pitch dips /
//  blips layered on top of the rpm tracking, so per-frame set() calls never fight the transient.

import type { AudioGraph } from './context';
import type { EngineParams } from './types';
import { Voice, glide, holdParam, perc } from './instruments';
import {
  clamp,
  clampRpm,
  engineCutoff,
  engineDrive,
  engineHarmonics,
  engineLevel,
  finite,
  gearChange,
  harmonicMix,
  harvestAmount,
  mguKFrequency,
  presenceCutoff,
  presenceGain,
  presenceVerb,
  smoothstep,
  softClipCurve,
  spoolTarget,
  turboFrequency,
} from './math';

interface EngineNodes {
  half: OscillatorNode;
  fund: OscillatorNode;
  fundB: OscillatorNode;
  second: OscillatorNode;
  third: OscillatorNode;
  gHalf: GainNode;
  gFund: GainNode;
  gFundB: GainNode;
  gSecond: GainNode;
  gThird: GainNode;
  am: OscillatorNode;
  shift: ConstantSourceNode;
  drive: GainNode;
  tone: BiquadFilterNode;
  level: GainNode;
  cut: GainNode;
  out: GainNode;
  noiseBP: BiquadFilterNode;
  noiseGain: GainNode;
  turbo: OscillatorNode;
  turboB: OscillatorNode;
  turboGain: GainNode;
  mguk: OscillatorNode;
  mgukGain: GainNode;
  roadLP: BiquadFilterNode;
  roadGain: GainNode;
  whine: OscillatorNode;
  whineGain: GainNode;
  sampleGain: GainNode;
  sample: AudioBufferSourceNode | null;
  sources: AudioScheduledSourceNode[];
  all: AudioNode[];
}

/** Calibrated with the demo's offline test: full throttle onboard ≈ -15 dBFS RMS pre-limiter. */
const ENGINE_MASTER = 0.22;

export class EngineSynth {
  private readonly g: AudioGraph;
  private readonly curve: Float32Array<ArrayBuffer>;
  private readonly input: GainNode;
  private readonly pLP: BiquadFilterNode;
  private readonly pShelfHi: BiquadFilterNode;
  private readonly pShelfLo: BiquadFilterNode;
  private readonly pGain: GainNode;
  private readonly pVerb: GainNode;
  private n: EngineNodes | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private params: EngineParams = { rpm: 6000, throttle: 0, speed: 0 };
  private lastGear: number | undefined;
  private lastThrottle = 0;
  private lastLiftPops = -10;
  private lastApply = -1;
  private presence = 1;
  private pitch = 1;
  private sampleData: { buffer: AudioBuffer; refRpm: number } | null = null;
  private readonly sent = new Map<AudioParam, number>();
  running = false;

  constructor(g: AudioGraph) {
    this.g = g;
    this.curve = softClipCurve(2048, 2.5);
    const ctx = g.ctx;
    this.input = ctx.createGain();
    this.pLP = ctx.createBiquadFilter();
    this.pLP.type = 'lowpass';
    this.pLP.Q.value = 0.7;
    this.pShelfHi = ctx.createBiquadFilter();
    this.pShelfHi.type = 'highshelf';
    this.pShelfHi.frequency.value = 3500;
    this.pShelfLo = ctx.createBiquadFilter();
    this.pShelfLo.type = 'lowshelf';
    this.pShelfLo.frequency.value = 140;
    this.pGain = ctx.createGain();
    this.pVerb = ctx.createGain();
    this.input.connect(this.pLP);
    this.pLP.connect(this.pShelfHi);
    this.pShelfHi.connect(this.pShelfLo);
    this.pShelfLo.connect(this.pGain);
    this.pGain.connect(g.engineBus);
    this.pGain.connect(this.pVerb);
    this.pVerb.connect(g.fxVerbIn);
    this.applyPresence(true);
  }

  get hasSample(): boolean {
    return this.sampleData !== null;
  }

  start(): void {
    const now = this.g.ctx.currentTime;
    if (this.stopTimer !== null) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    this.running = true;
    if (this.n) {
      const p = this.n.out.gain;
      holdParam(p, now);
      p.setTargetAtTime(1, now, 0.08);
      return;
    }
    this.build(now);
  }

  stop(fadeSeconds = 0.8): void {
    this.running = false;
    const n = this.n;
    if (!n) return;
    const now = this.g.ctx.currentTime;
    const f = Math.max(0.01, fadeSeconds);
    holdParam(n.out.gain, now);
    n.out.gain.linearRampToValueAtTime(0, now + f);
    if (this.stopTimer !== null) clearTimeout(this.stopTimer);
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null;
      if (!this.running) this.teardown();
    }, (f + 0.15) * 1000);
  }

  set(p: EngineParams): void {
    this.params = p;
    const n = this.n;
    const now = this.g.ctx.currentTime;
    const shift = gearChange(this.lastGear, p.gear);
    if (typeof p.gear === 'number') this.lastGear = p.gear;
    const th = clamp(p.throttle);
    const lift = this.lastThrottle - th;
    this.lastThrottle = th;
    if (!n || !this.running) return;
    if (shift) this.shift(shift, now);
    else if (lift > 0.45 && clampRpm(p.rpm) > 7000 && now - this.lastLiftPops > 0.6) {
      this.lastLiftPops = now;
      this.pops(now + 0.03, 4 + Math.floor(Math.random() * 4), 0.22);
    }
    // ~60 Hz is plenty; smoothing does the rest. Shifts and lifts always re-apply.
    if (!shift && lift <= 0.2 && now - this.lastApply < 0.012) return;
    this.apply(now, false);
  }

  setPresence(x: number): void {
    this.presence = clamp(x);
    this.applyPresence(false);
    if (this.n) this.apply(this.g.ctx.currentTime, false, true);
  }

  /** Slow-motion pitch factor (1 = normal). */
  setPitch(f: number): void {
    this.pitch = clamp(f, 0.2, 2);
    if (this.n) this.apply(this.g.ctx.currentTime, false, true);
  }

  setSample(buffer: AudioBuffer, refRpm: number): void {
    this.sampleData = { buffer, refRpm };
    const n = this.n;
    if (!n) return;
    const now = this.g.ctx.currentTime;
    this.attachSample(n, now);
    this.apply(now, false, true);
  }

  dispose(): void {
    if (this.stopTimer !== null) clearTimeout(this.stopTimer);
    this.stopTimer = null;
    this.running = false;
    this.teardown();
    for (const node of [this.input, this.pLP, this.pShelfHi, this.pShelfLo, this.pGain, this.pVerb]) {
      try {
        node.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  // ---------------------------------------------------------------- internals
  private build(now: number): void {
    const ctx = this.g.ctx;
    const all: AudioNode[] = [];
    const sources: AudioScheduledSourceNode[] = [];
    const mk = <T extends AudioNode>(node: T): T => {
      all.push(node);
      return node;
    };
    const gain = (v: number): GainNode => {
      const x = mk(ctx.createGain());
      x.gain.value = v;
      return x;
    };
    const filter = (type: BiquadFilterType, f: number, q: number): BiquadFilterNode => {
      const x = mk(ctx.createBiquadFilter());
      x.type = type;
      x.frequency.value = f;
      x.Q.value = q;
      return x;
    };
    const osc = (type: OscillatorType, f: number, detune = 0): OscillatorNode => {
      const o = mk(ctx.createOscillator());
      o.type = type;
      o.frequency.value = f;
      o.detune.value = detune;
      sources.push(o);
      return o;
    };
    const noise = (rate: number): AudioBufferSourceNode => {
      const s = mk(ctx.createBufferSource());
      s.buffer = this.g.noise;
      s.loop = true;
      s.playbackRate.value = rate;
      sources.push(s);
      return s;
    };

    const h = engineHarmonics(this.params.rpm);
    const out = gain(0);
    out.connect(this.input);
    const cut = gain(1);
    cut.connect(out);
    const level = gain(0.2);
    level.connect(cut);
    const tone = filter('lowpass', 2000, 0.9);
    tone.connect(level);
    const body = filter('peaking', 190, 1.1);
    body.gain.value = 4;
    body.connect(tone);
    const shaper = mk(ctx.createWaveShaper());
    shaper.curve = this.curve;
    shaper.oversample = '4x';
    shaper.connect(body);
    const drive = gain(1);
    drive.connect(shaper);
    const amNode = gain(1);
    amNode.connect(drive);
    const am = osc('sine', h.cam);
    const amDepth = gain(0.16);
    am.connect(amDepth).connect(amNode.gain);

    const shift = mk(ctx.createConstantSource());
    shift.offset.value = 0;
    sources.push(shift);

    const half = osc('triangle', h.half);
    const fund = osc('sawtooth', h.fundamental);
    const fundB = osc('sawtooth', h.fundamental, 7);
    const second = osc('square', h.second);
    const third = osc('sawtooth', h.third);
    const gHalf = gain(0);
    const gFund = gain(0);
    const gFundB = gain(0);
    const gSecond = gain(0);
    const gThird = gain(0);
    const pairs: Array<[OscillatorNode, GainNode]> = [
      [half, gHalf],
      [fund, gFund],
      [fundB, gFundB],
      [second, gSecond],
      [third, gThird],
    ];
    for (const [o, g] of pairs) {
      o.connect(g).connect(amNode);
      shift.connect(o.detune);
    }

    const nsrc = noise(1);
    const noiseBP = filter('bandpass', 1200, 1.1);
    const noiseGain = gain(0);
    nsrc.connect(noiseBP).connect(noiseGain).connect(drive);

    const turbo = osc('sine', 3000);
    const turboB = osc('sine', 3018);
    const turboGain = gain(0);
    turbo.connect(turboGain);
    turboB.connect(turboGain);
    turboGain.connect(out);

    const mguk = osc('sine', mguKFrequency(this.params.rpm));
    const mgukGain = gain(0);
    mguk.connect(mgukGain).connect(out);

    const road = noise(0.6);
    const roadLP = filter('lowpass', 140, 0.7);
    const roadGain = gain(0);
    road.connect(roadLP).connect(roadGain).connect(out);

    const whine = osc('sine', 1000);
    const whineGain = gain(0);
    whine.connect(whineGain).connect(out);

    const sampleGain = gain(0);
    sampleGain.connect(tone);

    for (const s of sources) {
      if (s instanceof AudioBufferSourceNode) s.start(now, Math.random() * (this.g.noise.duration - 0.1));
      else s.start(now);
    }

    this.n = {
      half, fund, fundB, second, third, gHalf, gFund, gFundB, gSecond, gThird, am, shift, drive, tone, level, cut, out,
      noiseBP, noiseGain, turbo, turboB, turboGain, mguk, mgukGain, roadLP, roadGain, whine, whineGain, sampleGain,
      sample: null, sources, all,
    };
    if (this.sampleData) this.attachSample(this.n, now);
    this.sent.clear();
    this.apply(now, true, true);
    out.gain.setValueAtTime(0, now);
    out.gain.setTargetAtTime(1, now, 0.08);
  }

  private attachSample(n: EngineNodes, now: number): void {
    if (!this.sampleData) return;
    if (n.sample) {
      try {
        n.sample.stop(now + 0.05);
      } catch {
        /* ignore */
      }
    }
    const s = this.g.ctx.createBufferSource();
    s.buffer = this.sampleData.buffer;
    s.loop = true;
    s.connect(n.sampleGain);
    s.start(now);
    n.sample = s;
    n.sources.push(s);
    n.all.push(s);
  }

  private teardown(): void {
    const n = this.n;
    if (!n) return;
    this.n = null;
    for (const s of n.sources) {
      try {
        s.stop();
      } catch {
        /* ignore */
      }
    }
    for (const node of n.all) {
      try {
        node.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.sent.clear();
  }

  /** setTargetAtTime only when the value moved noticeably (keeps the automation timeline small). */
  private to(p: AudioParam, v: number, now: number, tau: number, force: boolean): void {
    const last = this.sent.get(p);
    if (!force && last !== undefined && Math.abs(v - last) <= Math.max(1e-4, Math.abs(last) * 0.002)) return;
    this.sent.set(p, v);
    glide(p, v, now, tau);
  }

  private apply(now: number, immediate: boolean, force = false): void {
    const n = this.n;
    if (!n) return;
    this.lastApply = now;
    const p = this.params;
    const rpm = clampRpm(p.rpm);
    const th = clamp(p.throttle);
    const ld = clamp(finite(p.load, th));
    const sp = Math.max(0, finite(p.speed, 0));
    const k = this.pitch;
    const h = engineHarmonics(rpm);
    const mix = harmonicMix(th, rpm);
    const synth = this.sampleData ? 0.35 : 1;
    const tf = immediate ? 0.002 : 0.03;
    const tg = immediate ? 0.002 : 0.05;
    const onboard = this.presence * this.presence;

    this.to(n.half.frequency, h.half * k, now, tf, force);
    this.to(n.fund.frequency, h.fundamental * k, now, tf, force);
    this.to(n.fundB.frequency, h.fundamental * k, now, tf, force);
    this.to(n.second.frequency, h.second * k, now, tf, force);
    this.to(n.third.frequency, h.third * k, now, tf, force);
    this.to(n.am.frequency, h.cam * k, now, tf, force);
    this.to(n.gHalf.gain, mix.half * synth, now, tg, force);
    this.to(n.gFund.gain, mix.fundamental * synth, now, tg, force);
    this.to(n.gFundB.gain, mix.fundamentalB * synth, now, tg, force);
    this.to(n.gSecond.gain, mix.second * synth, now, tg, force);
    this.to(n.gThird.gain, mix.third * synth, now, tg, force);
    this.to(n.drive.gain, engineDrive(th, ld), now, tg, force);
    this.to(n.tone.frequency, engineCutoff(th, rpm) * Math.min(1, k * 1.05), now, tg, force);
    this.to(n.level.gain, engineLevel(th, ld) * ENGINE_MASTER, now, tg, force);
    this.to(n.noiseBP.frequency, clamp(h.fundamental * 2.2 * k, 300, 6000), now, tf, force);
    this.to(n.noiseGain.gain, (0.05 + 0.1 * th) * synth, now, tg, force);

    const spool = spoolTarget(rpm, th, ld);
    this.to(n.turbo.frequency, turboFrequency(spool) * k, now, immediate ? 0.002 : 0.6, force);
    this.to(n.turboB.frequency, turboFrequency(spool) * 1.006 * k, now, immediate ? 0.002 : 0.6, force);
    this.to(n.turboGain.gain, 0.008 + 0.028 * spool * th, now, immediate ? 0.002 : 0.3, force);
    this.to(n.mguk.frequency, mguKFrequency(rpm) * k, now, tf, force);
    this.to(n.mgukGain.gain, 0.005 + 0.02 * harvestAmount(th, rpm), now, immediate ? 0.002 : 0.15, force);
    const v = clamp(sp / 90);
    this.to(n.roadLP.frequency, 110 + sp * 1.6, now, tg, force);
    this.to(n.roadGain.gain, 0.07 * v * onboard, now, tg, force);
    this.to(n.whine.frequency, clamp(sp * 38, 150, 5000) * k, now, tf, force);
    this.to(n.whineGain.gain, 0.006 * v * onboard, now, tg, force);
    if (n.sample && this.sampleData) {
      this.to(n.sample.playbackRate, clamp(rpm / this.sampleData.refRpm, 0.25, 4) * k, now, tf, force);
      this.to(n.sampleGain.gain, 0.9, now, tg, force);
    }
  }

  private applyPresence(immediate: boolean): void {
    const x = this.presence;
    const now = this.g.ctx.currentTime;
    const tau = immediate ? 0.001 : 0.12;
    glide(this.pLP.frequency, presenceCutoff(x), now, tau);
    glide(this.pShelfHi.gain, -14 * (1 - x), now, tau);
    glide(this.pShelfLo.gain, 5 * smoothstep(0.7, 1, x), now, tau);
    glide(this.pGain.gain, presenceGain(x), now, tau);
    glide(this.pVerb.gain, presenceVerb(x), now, tau);
  }

  private shift(dir: 'up' | 'down', now: number): void {
    const n = this.n;
    if (!n) return;
    const sh = n.shift.offset;
    holdParam(sh, now);
    if (dir === 'up') {
      // ignition cut + rpm dip (seamless-shift gearbox: ~40 ms)
      sh.setTargetAtTime(-170, now, 0.006);
      sh.setTargetAtTime(0, now + 0.045, 0.035);
      const c = n.cut.gain;
      holdParam(c, now);
      c.setTargetAtTime(0.18, now, 0.004);
      c.setTargetAtTime(1, now + 0.035, 0.025);
      this.click(now, 2600, 2900);
      this.pops(now + 0.012, 1, 0.18);
    } else {
      // throttle blip on downshift + overrun crackle
      sh.setTargetAtTime(240, now, 0.012);
      sh.setTargetAtTime(0, now + 0.09, 0.05);
      this.click(now, 1900, 2200);
      this.pops(now + 0.05, 2 + Math.floor(Math.random() * 3), 0.2);
    }
  }

  private click(t: number, hp: number, ping: number): void {
    const v = new Voice(this.g, this.input);
    const ns = v.noise(t, t + 0.03);
    const e = v.gain(0);
    ns.connect(v.filter('highpass', hp, 0.8)).connect(e).connect(v.out);
    perc(e.gain, t, 0.12, 0.0005, 0.01);
    const o = v.osc('sine', ping * this.pitch, t, t + 0.06);
    const oe = v.gain(0);
    o.connect(oe).connect(v.out);
    perc(oe.gain, t, 0.03, 0.001, 0.04);
  }

  private pops(t: number, count: number, level: number): void {
    const v = new Voice(this.g, this.input);
    let ti = t;
    for (let i = 0; i < count; i++) {
      const dur = 0.02 + Math.random() * 0.03;
      const s = v.noise(ti, ti + dur + 0.02);
      const bp = v.filter('bandpass', (600 + Math.random() * 1000) * this.pitch, 1.4);
      const e = v.gain(0);
      s.connect(bp).connect(e).connect(v.out);
      perc(e.gain, ti, level * (0.5 + Math.random() * 0.5), 0.001, dur);
      ti += 0.04 + Math.random() * 0.07;
    }
  }
}
