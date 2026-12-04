// Lookahead sequencer (setInterval ~25 ms, schedules ~120 ms ahead, sample-accurate AudioParam
// automation) and the stage manager: bar-quantised, equal-power crossfades, idempotent, layered by
// intensity, never stacks two instances of the same stage.

import type { AudioGraph } from './context';
import { STAGES, type LayerDef, type PlayingStage, type StageDef } from './composition';
import { holdParam, playNote } from './instruments';
import type { MusicStage } from './types';
import {
  BPM,
  STEPS_PER_BAR,
  clamp,
  fadeShape,
  layerAmount,
  mulberry32,
  nextBarStep,
  phrasePosition,
  stepAt,
  stepSeconds,
  stepTime,
} from './math';

export const LOOKAHEAD = 0.12;
export const TICK_MS = 25;
/** Extra life of a faded-out stage so pad / drone releases finish before disconnecting. */
const RELEASE_TAIL = 4.5;

// ------------------------------------------------------------------ sequencer
export class Sequencer {
  readonly stepDur: number;
  nextStep = 0;
  running = false;
  private anchorTime = 0;
  private anchorStep = 0;
  private holdTime = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly onStep: (step: number, time: number, muted: boolean) => void,
    private readonly onReanchor: (step: number) => void,
    private readonly realtime: boolean,
    bpm = BPM,
  ) {
    this.stepDur = stepSeconds(bpm);
  }

  start(at: number): void {
    this.anchorTime = at;
    this.anchorStep = 0;
    this.nextStep = 0;
    this.holdTime = 0;
    this.running = true;
    if (this.realtime && this.timer === null) this.timer = setInterval(() => this.pump(), TICK_MS);
    this.pump();
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  timeOf(step: number): number {
    return stepTime(this.anchorTime, this.anchorStep, step, this.stepDur);
  }

  stepAtTime(time: number): number {
    return stepAt(this.anchorTime, this.anchorStep, time, this.stepDur);
  }

  /** Mute note generation until `time`, then restart the grid on a downbeat exactly at `time`. */
  holdUntil(time: number): void {
    this.holdTime = time;
  }

  pump(horizon = this.ctx.currentTime + LOOKAHEAD): void {
    if (!this.running) return;
    const now = this.ctx.currentTime;
    // Fell behind (background tab, stalled main thread): skip forward instead of bursting notes.
    if (this.realtime && this.timeOf(this.nextStep) < now - 0.2) {
      this.nextStep = this.stepAtTime(now) + 1;
    }
    let guard = 0;
    while (this.running && guard++ < 512) {
      if (this.holdTime > 0 && this.timeOf(this.nextStep) >= this.holdTime) {
        const bar = nextBarStep(this.nextStep);
        this.anchorStep = bar;
        this.anchorTime = this.holdTime;
        this.nextStep = bar;
        this.holdTime = 0;
        this.onReanchor(bar);
      }
      const t = this.timeOf(this.nextStep);
      if (t >= horizon) break;
      const s = this.nextStep++;
      this.onStep(s, t, this.holdTime > 0 && t < this.holdTime);
    }
  }
}

// ------------------------------------------------------------------ fader (tracked automation)
/** Applies identical equal-power fades to several params and remembers the curve so an interrupted
 *  fade restarts from the exact value it had reached (no jumps, no clicks). */
class Fader {
  private from: number;
  private to: number;
  private t0 = 0;
  private t1 = 0;

  constructor(private readonly params: AudioParam[], initial: number) {
    this.from = initial;
    this.to = initial;
    for (const p of params) p.value = initial;
  }

  get target(): number {
    return this.to;
  }

  valueAt(t: number): number {
    if (t <= this.t0) return this.from;
    if (t >= this.t1) return this.to;
    return fadeShape(this.from, this.to, (t - this.t0) / (this.t1 - this.t0));
  }

  fadeTo(target: number, t: number, seconds: number): void {
    const start = this.valueAt(t);
    const dur = Math.max(0.01, seconds);
    const n = 12;
    for (const p of this.params) {
      holdParam(p, t, start);
      for (let k = 1; k <= n; k++) p.linearRampToValueAtTime(fadeShape(start, target, k / n), t + (dur * k) / n);
    }
    this.from = start;
    this.to = target;
    this.t0 = t;
    this.t1 = t + dur;
  }
}

// ------------------------------------------------------------------ one playing stage
interface LayerNodes {
  def: LayerDef;
  gain: GainNode;
  amount: number;
}

class StageVoice {
  readonly def: StageDef;
  readonly layers = new Map<string, LayerNodes>();
  state: 'in' | 'out' = 'in';
  startStep: number;
  stopStep = Infinity;
  disposeAt = Infinity;
  readonly rnd: () => number;
  private readonly dry: GainNode;
  private readonly verb: GainNode;
  private readonly delay: GainNode;
  private readonly fader: Fader;
  private readonly owned: AudioNode[] = [];

  constructor(private readonly g: AudioGraph, def: StageDef, startStep: number, intensity: number) {
    this.def = def;
    this.startStep = startStep;
    this.rnd = mulberry32(def.stage * 7919 + startStep);
    const ctx = g.ctx;
    this.dry = this.own(ctx.createGain());
    this.verb = this.own(ctx.createGain());
    this.delay = this.own(ctx.createGain());
    this.dry.connect(g.musicIn);
    this.verb.connect(g.musicVerbIn);
    this.delay.connect(g.musicDelayIn);
    this.fader = new Fader([this.dry.gain, this.verb.gain, this.delay.gain], 0);
    for (const l of def.layers) {
      const gain = this.own(ctx.createGain());
      const amount = l.gain * layerAmount(intensity, l.threshold);
      gain.gain.value = amount;
      gain.connect(this.dry);
      if (l.verb > 0) {
        const s = this.own(ctx.createGain());
        s.gain.value = l.verb;
        gain.connect(s).connect(this.verb);
      }
      if (l.delay > 0) {
        const s = this.own(ctx.createGain());
        s.gain.value = l.delay;
        gain.connect(s).connect(this.delay);
      }
      this.layers.set(l.id, { def: l, gain, amount });
    }
  }

  fade(target: number, t: number, seconds: number): void {
    this.fader.fadeTo(target * this.def.gain, t, seconds);
  }

  setIntensity(x: number, now: number): void {
    for (const l of this.layers.values()) {
      const amount = l.def.gain * layerAmount(x, l.def.threshold);
      if (Math.abs(amount - l.amount) < 1e-3) continue;
      l.amount = amount;
      l.gain.gain.setTargetAtTime(amount, now, 0.25);
    }
  }

  dispose(): void {
    for (const n of this.owned) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.owned.length = 0;
  }

  private own<T extends AudioNode>(n: T): T {
    this.owned.push(n);
    return n;
  }
}

// ------------------------------------------------------------------ score
export interface ScoreOptions {
  /** false = offline rendering: no timer, drive it with renderUntil(). */
  realtime?: boolean;
}

export class Score {
  private readonly seq: Sequencer;
  private readonly voices = new Map<PlayingStage, StageVoice>();
  private target: MusicStage = 0;
  private pending: { stage: PlayingStage; atStep: number; fade: number } | null = null;
  private intensity = 0.5;
  private lastIntensityApplied = -1;
  notesScheduled = 0;

  constructor(private readonly g: AudioGraph, opts: ScoreOptions = {}) {
    this.seq = new Sequencer(
      g.ctx,
      (step, time, muted) => this.onStep(step, time, muted),
      (step) => this.onReanchor(step),
      opts.realtime !== false,
    );
  }

  get stage(): MusicStage {
    return this.target;
  }

  get playing(): PlayingStage[] {
    return [...this.voices.values()].filter((v) => v.state === 'in').map((v) => v.def.stage);
  }

  get stepDur(): number {
    return this.seq.stepDur;
  }

  setStage(stage: MusicStage, fade = 2): void {
    const f = Math.max(0.02, fade);
    if (stage === this.target) return; // idempotent
    this.target = stage;
    const now = this.g.ctx.currentTime;
    if (stage === 0) {
      this.pending = null;
      for (const v of this.voices.values()) if (v.state === 'in') this.fadeOut(v, now, f);
      return;
    }
    const existing = this.voices.get(stage);
    if (existing && existing.state === 'in') {
      this.pending = null; // was heading elsewhere; stay where we are
      return;
    }
    if (!this.seq.running) {
      const at = now + 0.05;
      const v = new StageVoice(this.g, STAGES[stage], 0, this.intensity);
      v.fade(1, at, f);
      this.voices.set(stage, v);
      this.seq.start(at);
      return;
    }
    this.pending = { stage, atStep: nextBarStep(this.seq.nextStep, STEPS_PER_BAR), fade: f };
  }

  setIntensity(x: number): void {
    this.intensity = clamp(x);
    if (Math.abs(this.intensity - this.lastIntensityApplied) < 0.004) return;
    this.lastIntensityApplied = this.intensity;
    const now = this.g.ctx.currentTime;
    for (const v of this.voices.values()) v.setIntensity(this.intensity, now);
  }

  /** Music silent until `time`; then the current stage drops back in on its first bar. */
  hold(time: number): void {
    if (this.seq.running) this.seq.holdUntil(time);
  }

  /** Offline rendering helper. */
  renderUntil(time: number): void {
    this.seq.pump(time);
  }

  dispose(): void {
    this.seq.stop();
    for (const v of this.voices.values()) v.dispose();
    this.voices.clear();
    this.pending = null;
    this.target = 0;
  }

  private fadeOut(v: StageVoice, time: number, fade: number): void {
    v.state = 'out';
    v.fade(0, time, fade);
    v.stopStep = this.seq.stepAtTime(time + fade) + 1;
    v.disposeAt = time + fade + RELEASE_TAIL;
  }

  private applySwitch(step: number, time: number): void {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    for (const v of this.voices.values()) if (v.def.stage !== p.stage && v.state === 'in') this.fadeOut(v, time, p.fade);
    const v = this.voices.get(p.stage);
    if (v) {
      v.state = 'in';
      v.stopStep = Infinity;
      v.disposeAt = Infinity;
      v.startStep = step;
      v.setIntensity(this.intensity, time);
      v.fade(1, time, p.fade);
    } else {
      const nv = new StageVoice(this.g, STAGES[p.stage], step, this.intensity);
      nv.fade(1, time, p.fade);
      this.voices.set(p.stage, nv);
    }
  }

  private onReanchor(step: number): void {
    for (const v of this.voices.values()) if (v.state === 'in') v.startStep = step;
    if (this.pending && this.pending.atStep < step) this.pending.atStep = step;
  }

  private onStep(step: number, time: number, muted: boolean): void {
    if (this.pending && step >= this.pending.atStep) this.applySwitch(step, time);
    const velScale = 0.8 + 0.2 * this.intensity;
    for (const [key, v] of this.voices) {
      if (v.state === 'out') {
        if (time >= v.disposeAt) {
          v.dispose();
          this.voices.delete(key);
          continue;
        }
        if (step >= v.stopStep) continue;
      }
      if (muted) continue;
      const pos = phrasePosition(step, v.startStep, v.def.bars * STEPS_PER_BAR);
      for (const e of v.def.events(pos, this.intensity, v.rnd)) {
        const layer = v.layers.get(e.layer);
        if (!layer || layer.amount < 0.005) continue;
        playNote(this.g, layer.gain, e, time, this.seq.stepDur, velScale);
        this.notesScheduled++;
      }
    }
    if (this.voices.size === 0 && !this.pending) this.seq.stop();
  }
}
