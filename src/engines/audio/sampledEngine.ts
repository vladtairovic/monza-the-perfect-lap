import { audio } from './index';
import type { EngineParams } from './types';

/**
 * Engine sound from real recordings (RSS Formula Hybrid 2024 FMOD bank, extracted by
 * tools/audio/extract_fmod_bank.py → tools/audio/build_engine_sounds.py).
 * Constant-rpm loops are crossfaded by rpm band and throttle (on/off) and pitch-shifted
 * (playbackRate = rpm / refRpm). Exterior and onboard recordings are blended by "presence".
 * Gear changes and lift-offs trigger the recorded one-shots. Replaces the procedural synth once loaded.
 */
interface LayerDef { file: string; role: 'on' | 'off' | 'idle'; view: 'ext' | 'int' | 'both'; refRpm: number; band: [number, number, number, number] }
interface Manifest { status: string; layers: LayerDef[]; loops: Record<string, { file: string; refRpm: number }>; oneshots: Record<string, string> }
interface Layer { def: LayerDef; src: AudioBufferSourceNode; gain: GainNode }

const BASE = '/media/audio/engine/';
const smooth = (x: number) => x * x * (3 - 2 * x);
const bandW = (r: number, b: [number, number, number, number]) => {
  if (r <= b[0] || r >= b[3]) return b[0] === 0 && r <= b[0] ? 1 : 0;
  if (r < b[1]) return smooth((r - b[0]) / (b[1] - b[0]));
  if (r <= b[2]) return 1;
  return smooth(1 - (r - b[2]) / (b[3] - b[2]));
};

class SampledEngine {
  private manifest: Manifest | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loading: Promise<boolean> | null = null;
  private layers: Layer[] = [];
  private turbo: { src: AudioBufferSourceNode; gain: GainNode; ref: number } | null = null;
  private rolling: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private bus: GainNode | null = null;
  private tone: BiquadFilterNode | null = null;
  private running = false;
  private wantRun = false;
  private params: EngineParams = { rpm: 4300, throttle: 0, speed: 0, gear: 1 };
  private presence = 0.6;
  private pitch = 1;
  private lastGear = 1;
  private lastThrottle = 0;
  private lastBackfire = 0;
  private paused = false;

  get ready() { return this.manifest !== null; }

  load(): Promise<boolean> {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const graph = audio.getGraph();
      if (!graph) { this.loading = null; return false; }
      const m = (await fetch(BASE + 'manifest.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)) as Manifest | null;
      if (!m || m.status !== 'ready') return false;
      const files = [...m.layers.map((l) => l.file), ...Object.values(m.loops).map((l) => l.file), ...Object.values(m.oneshots)];
      await Promise.all(files.map(async (f) => {
        const data = await fetch(BASE + f).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
        if (data) this.buffers.set(f, await graph.ctx.decodeAudioData(data));
      }));
      if (!m.layers.every((l) => this.buffers.has(l.file))) return false;
      this.manifest = m;
      const ctx = graph.ctx;
      this.tone = ctx.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 18000; this.tone.Q.value = 0.5;
      this.bus = ctx.createGain(); this.bus.gain.value = 0;
      this.bus.connect(this.tone); this.tone.connect(graph.g.engineBus);
      audio.muteSynthEngine(true);
      if (this.wantRun) this.start();
      return true;
    })();
    return this.loading;
  }

  start() {
    this.wantRun = true;
    if (!this.manifest) { void this.load(); return; }
    if (this.running) return;
    const graph = audio.getGraph(); if (!graph || !this.bus) return;
    const ctx = graph.ctx; const now = ctx.currentTime;
    const loop = (file: string) => { const s = ctx.createBufferSource(); s.buffer = this.buffers.get(file)!; s.loop = true; const g = ctx.createGain(); g.gain.value = 0; s.connect(g); g.connect(this.bus!); s.start(now, Math.random() * (s.buffer!.duration * 0.8)); return { src: s, gain: g }; };
    this.layers = this.manifest.layers.map((def) => ({ def, ...loop(def.file) }));
    const t = this.manifest.loops.turbo; if (t && this.buffers.has(t.file)) this.turbo = { ...loop(t.file), ref: t.refRpm };
    const r = this.manifest.loops.tyre_rolling; if (r && this.buffers.has(r.file)) this.rolling = loop(r.file);
    this.bus.gain.cancelScheduledValues(now); this.bus.gain.setTargetAtTime(this.paused ? 0 : 1, now, 0.25);
    this.running = true;
    this.apply(true);
  }

  stop(fade = 0.6) {
    this.wantRun = false;
    const graph = audio.getGraph(); if (!graph || !this.running || !this.bus) return;
    const now = graph.ctx.currentTime;
    this.bus.gain.cancelScheduledValues(now); this.bus.gain.setTargetAtTime(0, now, Math.max(0.02, fade / 3));
    const olds = [...this.layers.map((l) => l.src), this.turbo?.src, this.rolling?.src].filter(Boolean) as AudioBufferSourceNode[];
    for (const s of olds) { try { s.stop(now + fade + 0.1); } catch { /* */ } s.onended = () => { try { s.disconnect(); } catch { /* */ } }; }
    this.layers = []; this.turbo = null; this.rolling = null; this.running = false;
  }

  setPaused(p: boolean) {
    this.paused = p;
    const graph = audio.getGraph(); if (!graph || !this.bus) return;
    this.bus.gain.setTargetAtTime(p || !this.running ? 0 : 1, graph.ctx.currentTime, 0.08);
  }

  setPresence(x: number) { this.presence = Math.max(0, Math.min(1, x)); }
  setPitch(p: number) { this.pitch = p; }

  set(p: EngineParams) {
    this.params = { ...this.params, ...p };
    if (!this.running) return;
    const graph = audio.getGraph(); if (!graph) return;
    const ctx = graph.ctx;
    // recorded gear change / lift-off backfire one-shots
    const gear = p.gear ?? this.lastGear;
    if (gear !== this.lastGear) {
      this.oneshot(gear > this.lastGear ? 'gearupEXT' : 'geardnEXT', 0.55);
      this.lastGear = gear;
    }
    if (this.lastThrottle > 0.6 && p.throttle < 0.2 && p.rpm > 9000 && ctx.currentTime - this.lastBackfire > 1.2 && Math.random() < 0.45) {
      this.oneshot(['500_backfire3', '500_backfire4', '500_backfire5'][Math.floor(Math.random() * 3)], 0.35);
      this.lastBackfire = ctx.currentTime;
    }
    this.lastThrottle = p.throttle;
    this.apply(false);
  }

  private oneshot(name: string, gain: number) {
    const graph = audio.getGraph(); const file = this.manifest?.oneshots[name]; if (!graph || !file || !this.bus) return;
    const buf = this.buffers.get(file); if (!buf) return;
    const ctx = graph.ctx; const s = ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = this.pitch;
    const g = ctx.createGain(); g.gain.value = gain; s.connect(g); g.connect(this.bus); s.start();
    s.onended = () => { try { s.disconnect(); g.disconnect(); } catch { /* */ } };
  }

  private apply(immediate: boolean) {
    const graph = audio.getGraph(); if (!graph || !this.tone) return;
    const now = graph.ctx.currentTime; const tau = immediate ? 0.005 : 0.05;
    const { rpm, throttle, speed } = this.params;
    const on = smooth(Math.max(0, Math.min(1, throttle)));
    const idleW = speed < 4 ? 1 : 0;
    const wInt = smooth(Math.max(0, Math.min(1, (this.presence - 0.72) / 0.22)));
    for (const l of this.layers) {
      const d = l.def;
      const viewW = d.view === 'both' ? 1 : d.view === 'int' ? wInt : 1 - wInt;
      let w = 0;
      if (d.role === 'idle') w = idleW * bandW(rpm, d.band);
      else w = (1 - idleW * 0.7) * bandW(rpm, d.band) * (d.role === 'on' ? on : 1 - on * 0.92);
      l.gain.gain.setTargetAtTime(w * viewW * 0.9, now, tau);
      l.src.playbackRate.setTargetAtTime(Math.max(0.5, Math.min(1.6, (rpm / d.refRpm) * this.pitch)), now, tau);
    }
    if (this.turbo) {
      this.turbo.gain.gain.setTargetAtTime(0.28 * on * Math.max(0, Math.min(1, (rpm - 7000) / 5000)), now, tau);
      this.turbo.src.playbackRate.setTargetAtTime(Math.max(0.5, Math.min(1.5, (rpm / this.turbo.ref) * this.pitch)), now, tau);
    }
    if (this.rolling) {
      this.rolling.gain.gain.setTargetAtTime(Math.min(0.45, speed / 160) * (1 - wInt * 0.5), now, tau);
      this.rolling.src.playbackRate.setTargetAtTime(Math.max(0.6, Math.min(1.4, 0.7 + speed / 160)) * this.pitch, now, tau);
    }
    // distance: far → darker and quieter; onboard → full band
    const p = this.presence;
    this.tone.frequency.setTargetAtTime(900 + p * p * 17000, now, 0.1);
  }
}

export const sampledEngine = new SampledEngine();

// slow motion lowers the recordings' pitch like the rest of the mix (√r, as the procedural engine)
const origRate = audio.setPlaybackRate.bind(audio);
audio.setPlaybackRate = (r: number) => { origRate(r); sampledEngine.setPitch(Math.sqrt(Math.max(0.1, Math.min(1, r)))); };
