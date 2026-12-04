// Continuous ambience layers: aerodynamic wind (power ∝ v²), tyre squeal, kerb rumble.
// Nodes are created lazily on the first non-zero request and then idle at zero gain (cheap).

import type { AudioGraph } from './context';
import { glide } from './instruments';
import { clamp, finite, kerbRate, squealAmount, windCutoff, windLevel } from './math';

interface AmbNodes {
  windLP: BiquadFilterNode;
  windBP: BiquadFilterNode;
  windGain: GainNode;
  sq1: OscillatorNode;
  sq2: OscillatorNode;
  scrubBP: BiquadFilterNode;
  tyreGain: GainNode;
  kerbLfo: OscillatorNode;
  kerbLP: BiquadFilterNode;
  kerbGain: GainNode;
  sources: AudioScheduledSourceNode[];
  all: AudioNode[];
}

export class Ambience {
  private n: AmbNodes | null = null;
  private windV = 0;
  private slip = 0;
  private kerbOn = false;
  private kerbV = 30;
  private pitch = 1;
  private last = { wind: -1, tyre: -1, kerb: -1 };

  constructor(private readonly g: AudioGraph) {}

  wind(speedMs: number): void {
    this.windV = Math.max(0, finite(speedMs, 0));
    if (this.windV <= 0 && !this.n) return;
    this.ensure();
    this.applyWind(false);
  }

  tyres(slip: number): void {
    this.slip = clamp(finite(slip, 0));
    if (this.slip <= 0 && !this.n) return;
    this.ensure();
    this.applyTyres(false);
  }

  kerb(active: boolean, speedMs?: number): void {
    this.kerbOn = !!active;
    if (speedMs !== undefined) this.kerbV = Math.max(0, finite(speedMs, this.kerbV));
    if (!this.kerbOn && !this.n) return;
    this.ensure();
    this.applyKerb(false);
  }

  setPitch(f: number): void {
    this.pitch = clamp(f, 0.2, 2);
    if (!this.n) return;
    this.applyWind(true);
    this.applyTyres(true);
    this.applyKerb(true);
  }

  fadeAll(seconds: number): void {
    this.windV = 0;
    this.slip = 0;
    this.kerbOn = false;
    const n = this.n;
    if (!n) return;
    const now = this.g.ctx.currentTime;
    const tau = Math.max(0.01, seconds / 3);
    glide(n.windGain.gain, 0, now, tau);
    glide(n.tyreGain.gain, 0, now, tau);
    glide(n.kerbGain.gain, 0, now, tau);
    this.last = { wind: 0, tyre: 0, kerb: 0 };
  }

  dispose(): void {
    const n = this.n;
    this.n = null;
    if (!n) return;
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
  }

  private ensure(): void {
    if (this.n) return;
    const ctx = this.g.ctx;
    const now = ctx.currentTime;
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
    const osc = (type: OscillatorType, f: number): OscillatorNode => {
      const o = mk(ctx.createOscillator());
      o.type = type;
      o.frequency.value = f;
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
    const out = this.g.ambienceBus;

    // wind: low rumble + bright band, with slow gusts (multiplicative, never audible at zero level)
    const wsrc = noise(1);
    const windLP = filter('lowpass', 400, 0.6);
    const windBP = filter('bandpass', 2000, 0.5);
    const wSum = gain(1);
    wsrc.connect(windLP).connect(gain(0.8)).connect(wSum);
    wsrc.connect(windBP).connect(gain(0.35)).connect(wSum);
    const gust = gain(1);
    const g1 = osc('sine', 0.21);
    const g2 = osc('sine', 0.53);
    g1.connect(gain(0.2)).connect(gust.gain);
    g2.connect(gain(0.08)).connect(gust.gain);
    const windGain = gain(0);
    wSum.connect(gust).connect(windGain).connect(out);

    // tyres: two wobbling partials (squeal) + narrow band noise (scrub)
    const sq1 = osc('sine', 1080);
    const sq2 = osc('sine', 1560);
    const v1 = osc('sine', 6.3);
    const v2 = osc('sine', 9.1);
    v1.connect(gain(22)).connect(sq1.frequency);
    v2.connect(gain(30)).connect(sq2.frequency);
    const tyreGain = gain(0);
    sq1.connect(gain(0.5)).connect(tyreGain);
    sq2.connect(gain(0.3)).connect(tyreGain);
    const tsrc = noise(1);
    const scrubBP = filter('bandpass', 2300, 4);
    tsrc.connect(scrubBP).connect(gain(0.9)).connect(tyreGain);
    tyreGain.connect(out);

    // kerb: amplitude-modulated low noise + thump partial; AM rate = speed / stripe spacing
    const ksrc = noise(0.8);
    const kerbLP = filter('lowpass', 500, 0.8);
    const kerbAM = gain(0.5);
    ksrc.connect(kerbLP).connect(kerbAM);
    osc('sine', 48).connect(gain(0.5)).connect(kerbAM);
    const kerbLfo = osc('square', 25);
    kerbLfo.connect(gain(0.5)).connect(kerbAM.gain);
    const kerbGain = gain(0);
    kerbAM.connect(kerbGain).connect(out);

    for (const s of sources) {
      if (s instanceof AudioBufferSourceNode) s.start(now, Math.random() * (this.g.noise.duration - 0.1));
      else s.start(now);
    }
    this.n = { windLP, windBP, windGain, sq1, sq2, scrubBP, tyreGain, kerbLfo, kerbLP, kerbGain, sources, all };
  }

  private applyWind(force: boolean): void {
    const n = this.n;
    if (!n) return;
    const lvl = windLevel(this.windV) * 0.3;
    if (!force && Math.abs(lvl - this.last.wind) < 1e-4) return;
    this.last.wind = lvl;
    const now = this.g.ctx.currentTime;
    const c = windCutoff(this.windV) * this.pitch;
    glide(n.windGain.gain, lvl, now, 0.12);
    glide(n.windBP.frequency, c, now, 0.12);
    glide(n.windLP.frequency, 180 + c * 0.12, now, 0.12);
  }

  private applyTyres(force: boolean): void {
    const n = this.n;
    if (!n) return;
    const a = squealAmount(this.slip);
    const lvl = a * 0.12;
    if (!force && Math.abs(lvl - this.last.tyre) < 1e-4) return;
    this.last.tyre = lvl;
    const now = this.g.ctx.currentTime;
    glide(n.tyreGain.gain, lvl, now, 0.06);
    glide(n.sq1.frequency, (1000 + 160 * a) * this.pitch, now, 0.08);
    glide(n.sq2.frequency, (1480 + 220 * a) * this.pitch, now, 0.08);
    glide(n.scrubBP.frequency, 2300 * this.pitch, now, 0.08);
  }

  private applyKerb(force: boolean): void {
    const n = this.n;
    if (!n) return;
    const lvl = this.kerbOn ? 0.35 * (0.4 + 0.6 * clamp(this.kerbV / 70)) : 0;
    const key = lvl * 1000 + this.kerbV; // level and rate both matter
    if (!force && Math.abs(key - this.last.kerb) < 1e-3) return;
    this.last.kerb = key;
    const now = this.g.ctx.currentTime;
    glide(n.kerbGain.gain, lvl, now, this.kerbOn ? 0.015 : 0.05);
    glide(n.kerbLfo.frequency, kerbRate(this.kerbV) * this.pitch, now, 0.03);
    glide(n.kerbLP.frequency, (300 + this.kerbV * 6) * this.pitch, now, 0.05);
  }
}
