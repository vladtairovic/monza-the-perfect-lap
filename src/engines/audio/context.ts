// Mixer / bus graph. Works with AudioContext (live) and OfflineAudioContext (tests in the demo).
//
//  stage layers ─► musicIn ─► musicTone(LP, slow-mo) ─► musicDuck ─► musicSilence ─► musicBus ─┐
//   └ sends ─► musicVerb (long convolver) ─┘ / musicDelay (ping-pong 3/16) ─┘                    │
//  sfx voices ──────────────────────────────────────────────────────────────► sfxBus ─────────┤
//  engine ─► presence chain ────────────────────────────────────────────────► engineBus ──────┤──► mix ─► glue comp ─► master ─► mute ─► limiter ─► out
//  wind / tyres / kerb ───────────────────────────────► ambienceBus ─► ambienceSilence ───────┤
//  sfx + engine sends ─► fxVerb (short convolver) ────────────────────────────────────────────┘

import { softClipCurve, crushCurve, stepSeconds } from './math';

export class AudioGraph {
  readonly ctx: BaseAudioContext;
  readonly noise: AudioBuffer;
  readonly softClip: Float32Array<ArrayBuffer>;
  readonly hardClip: Float32Array<ArrayBuffer>;
  readonly crush: Float32Array<ArrayBuffer>;

  readonly limiter: DynamicsCompressorNode;
  readonly muteGain: GainNode;
  readonly master: GainNode;
  readonly glue: DynamicsCompressorNode;
  readonly mix: GainNode;

  readonly musicIn: GainNode;
  readonly musicTone: BiquadFilterNode;
  readonly musicDuck: GainNode;
  readonly musicSilence: GainNode;
  readonly musicBus: GainNode;
  readonly musicVerbIn: GainNode;
  readonly musicDelayIn: GainNode;

  readonly sfxBus: GainNode;
  readonly fxVerbIn: GainNode;
  readonly engineBus: GainNode;
  readonly ambienceBus: GainNode;
  readonly ambienceSilence: GainNode;

  private readonly owned: AudioNode[] = [];

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.noise = makeNoise(ctx, 2.5);
    this.softClip = softClipCurve(2048, 1.6);
    this.hardClip = softClipCurve(2048, 4);
    this.crush = crushCurve(6, 1024);

    // ---- master section
    this.limiter = this.compressor(-2, 0, 20, 0.001, 0.09);
    this.limiter.connect(ctx.destination);
    this.muteGain = this.gain(1);
    this.muteGain.connect(this.limiter);
    this.master = this.gain(0.9);
    this.master.connect(this.muteGain);
    this.glue = this.compressor(-16, 8, 2.5, 0.012, 0.22);
    this.glue.connect(this.master);
    this.mix = this.gain(1);
    this.mix.connect(this.glue);

    // ---- music bus
    this.musicIn = this.gain(1);
    this.musicTone = this.filter('lowpass', 20000, 0.5);
    this.musicDuck = this.gain(1);
    this.musicSilence = this.gain(1);
    this.musicBus = this.gain(0.8);
    this.musicIn.connect(this.musicTone);
    this.musicTone.connect(this.musicDuck);
    this.musicDuck.connect(this.musicSilence);
    this.musicSilence.connect(this.musicBus);
    this.musicBus.connect(this.mix);

    // long, dark hall for the score
    this.musicVerbIn = this.gain(1);
    const musicVerb = this.track(ctx.createConvolver());
    musicVerb.buffer = makeImpulse(ctx, 3.4, 0.02, 2.6);
    const musicVerbRet = this.gain(0.5);
    this.musicVerbIn.connect(musicVerb);
    musicVerb.connect(musicVerbRet);
    musicVerbRet.connect(this.musicIn);

    // ping-pong delay, dotted eighth (3 sixteenths) at the score tempo
    this.musicDelayIn = this.gain(1);
    const dt = stepSeconds() * 3;
    const dl = this.track(ctx.createDelay(2));
    const dr = this.track(ctx.createDelay(2));
    dl.delayTime.value = dt;
    dr.delayTime.value = dt;
    const fbL = this.gain(0.42);
    const fbR = this.gain(0.42);
    const tone = this.filter('lowpass', 2600, 0.5);
    const hp = this.filter('highpass', 220, 0.5);
    const merger = this.track(ctx.createChannelMerger(2));
    const delayRet = this.gain(0.33);
    this.musicDelayIn.connect(hp);
    hp.connect(dl);
    dl.connect(merger, 0, 0);
    dl.connect(tone);
    tone.connect(fbL);
    fbL.connect(dr);
    dr.connect(merger, 0, 1);
    dr.connect(fbR);
    fbR.connect(dl);
    merger.connect(delayRet);
    delayRet.connect(this.musicIn);
    const delayToVerb = this.gain(0.25);
    delayRet.connect(delayToVerb);
    delayToVerb.connect(this.musicVerbIn);

    // ---- sfx / engine share a shorter "space"
    this.fxVerbIn = this.gain(1);
    const fxVerb = this.track(ctx.createConvolver());
    fxVerb.buffer = makeImpulse(ctx, 1.9, 0.012, 3.2);
    const fxVerbRet = this.gain(0.45);
    this.fxVerbIn.connect(fxVerb);
    fxVerb.connect(fxVerbRet);
    fxVerbRet.connect(this.mix);

    this.sfxBus = this.gain(0.9);
    this.sfxBus.connect(this.mix);
    this.engineBus = this.gain(0.85);
    this.engineBus.connect(this.mix);
    this.ambienceBus = this.gain(0.8);
    this.ambienceSilence = this.gain(1);
    this.ambienceBus.connect(this.ambienceSilence);
    this.ambienceSilence.connect(this.mix);
  }

  get now(): number {
    return this.ctx.currentTime;
  }

  dispose(): void {
    for (const n of this.owned) {
      try {
        n.disconnect();
      } catch {
        /* already disconnected */
      }
    }
    this.owned.length = 0;
  }

  private track<T extends AudioNode>(n: T): T {
    this.owned.push(n);
    return n;
  }

  private gain(v: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return this.track(g);
  }

  private filter(type: BiquadFilterType, freq: number, q: number): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return this.track(f);
  }

  private compressor(threshold: number, knee: number, ratio: number, attack: number, release: number): DynamicsCompressorNode {
    const c = this.ctx.createDynamicsCompressor();
    c.threshold.value = threshold;
    c.knee.value = knee;
    c.ratio.value = ratio;
    c.attack.value = attack;
    c.release.value = release;
    return this.track(c);
  }
}

/** White noise buffer shared by every noise-based voice (random start offsets decorrelate them). */
export function makeNoise(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/**
 * Procedural stereo impulse response: pre-delay, a few early reflections, then an exponentially
 * decaying noise tail that gets darker over time (frequency-dependent absorption).
 */
export function makeImpulse(ctx: BaseAudioContext, seconds: number, preDelay: number, decay: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.max(1, Math.floor(rate * seconds));
  const pre = Math.floor(rate * preDelay);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const x = (i - pre) / (len - pre);
      const env = Math.pow(1 - x, decay);
      const a = 0.15 + 0.8 * x; // damping grows along the tail
      lp += (1 - a) * (Math.random() * 2 - 1 - lp);
      d[i] = lp * env * (1 + a);
    }
    // early reflections (different per channel for width)
    const taps = ch === 0 ? [0.011, 0.019, 0.029, 0.041] : [0.013, 0.023, 0.031, 0.047];
    taps.forEach((t, k) => {
      const i = pre + Math.floor(t * rate);
      if (i < len) d[i] += (k % 2 === 0 ? 0.5 : -0.4) / (k + 1);
    });
  }
  return buf;
}
