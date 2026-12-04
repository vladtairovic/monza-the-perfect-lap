import { audio } from './index';

/**
 * Soundtrack player driven by public/data/soundtrack.json.
 * - Each scene maps to one pattern of the song (A intro … F outro).
 * - While a scene lasts, its pattern loops sample-accurately (AudioBufferSourceNode loop points).
 * - Moving to a scene with a later pattern switches on the next bar line (beat-synchronous).
 * - The song never goes back and never skips (except a full restart from scene 01).
 * Output goes into the music bus, so ducking, slow-motion filtering and silence() still apply.
 */
interface Pattern { id: string; name: string; t0: number; loopStart: number; t1: number; loop: boolean }
interface Arrangement { status: string; file: string; bpm: number; barDuration: number; firstDownbeat: number; patterns: Pattern[]; scenes: number[] }

class Soundtrack {
  private arr: Arrangement | null = null;
  private buffer: AudioBuffer | null = null;
  private out: GainNode | null = null;
  private loading: Promise<void> | null = null;
  private cur = -1;
  private src: AudioBufferSourceNode | null = null;
  private srcGain: GainNode | null = null;
  private startCtx = 0;
  private startOffset = 0;
  private pendingScene = -1;
  private pausedAt: number | null = null;
  private scheduled: { when: number; src: AudioBufferSourceNode; gain: GainNode; pattern: number } | null = null;
  volume = 0.62;
  /** listener's music volume (0..1, already 0 when the music is muted) applied on top of the mix level */
  private userVol = 1;
  /** scene gate (0..1): a scene can silence the music (e.g. while its videos play) without touching the listener's setting */
  private gate = 1;

  private applyGain(tau: number) {
    const g = audio.getGraph();
    if (this.out && g) { const p = this.out.gain; p.cancelScheduledValues(g.ctx.currentTime); p.setTargetAtTime(this.volume * this.userVol * this.gate, g.ctx.currentTime, tau); }
  }

  /** global music volume control: smooth, independent of the master mute, kept across scenes (same gain node) */
  setUserVolume(v: number) {
    this.userVol = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));
    this.applyGain(0.06);
  }

  /** scene gate: 0 silences the music (the song keeps its position), 1 brings it back; reset to 1 at every scene */
  setSceneGate(g: number, fadeSeconds = 0.6) {
    const v = g > 0.5 ? 1 : 0;
    if (v === this.gate) return;
    this.gate = v;
    this.applyGain(Math.max(0.01, fadeSeconds / 3));
  }

  private ensure() {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const graph = audio.getGraph();
      if (!graph) { this.loading = null; return; }
      const arr = (await fetch('/data/soundtrack.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)) as Arrangement | null;
      if (!arr || arr.status !== 'ready') return;
      const data = await fetch(arr.file).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
      if (!data) return;
      this.buffer = await graph.ctx.decodeAudioData(data);
      this.arr = arr;
      this.out = graph.ctx.createGain();
      this.out.gain.value = this.volume * this.userVol * this.gate;
      this.out.connect(graph.g.musicIn);
      if (this.pendingScene >= 0) { const s = this.pendingScene; this.pendingScene = -1; this.enterScene(s); }
    })();
    return this.loading;
  }

  /** preload as soon as the audio context exists */
  preload() { void this.ensure(); }

  enterScene(scene: number) {
    if (!this.arr || !this.buffer) { this.pendingScene = scene; void this.ensure(); return; }
    const ctx = audio.getGraph()!.ctx;
    const target = this.arr.scenes[Math.max(0, Math.min(this.arr.scenes.length - 1, scene))];
    if (this.pausedAt !== null) this.pausedAt = null;
    if (this.cur < 0) { this.play(target, ctx.currentTime + 0.05, target === 0 ? 0 : this.arr.patterns[target].t0); return; }
    if (scene === 0 && target < this.cur) { this.fadeOutCurrent(ctx.currentTime, 0.6); this.play(0, ctx.currentTime + 0.65, 0); return; }
    if (!this.src) { this.play(this.cur, ctx.currentTime + 0.05, this.arr.patterns[this.cur].t0); }
    const pendingTarget = this.scheduled?.pattern ?? this.cur;
    if (target > pendingTarget) this.switchAtNextBar(target);
  }

  private play(p: number, when: number, offset: number) {
    const pat = this.arr!.patterns[p];
    const { src, gain } = this.makeSource(pat);
    gain.gain.setValueAtTime(0, when); gain.gain.linearRampToValueAtTime(1, when + 0.03);
    src.start(when, offset);
    this.src = src; this.srcGain = gain; this.cur = p; this.startCtx = when; this.startOffset = offset;
  }

  private makeSource(pat: Pattern) {
    const ctx = audio.getGraph()!.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.buffer;
    src.loop = pat.loop; src.loopStart = pat.loopStart; src.loopEnd = pat.t1;
    const gain = ctx.createGain(); src.connect(gain); gain.connect(this.out!);
    src.onended = () => { try { src.disconnect(); gain.disconnect(); } catch { /* already gone */ } };
    return { src, gain };
  }

  /** current song position (s) of the playing source */
  position(now = audio.getGraph()?.ctx.currentTime ?? 0) {
    if (!this.arr || this.cur < 0) return 0;
    const pat = this.arr.patterns[this.cur];
    let pos = this.startOffset + Math.max(0, now - this.startCtx);
    if (pat.loop && pos > pat.t1) pos = pat.loopStart + ((pos - pat.loopStart) % (pat.t1 - pat.loopStart));
    return pos;
  }

  private switchAtNextBar(target: number) {
    const ctx = audio.getGraph()!.ctx; const arr = this.arr!;
    if (this.scheduled) { try { this.scheduled.src.stop(); } catch { /* not started */ } this.scheduled = null; }
    const now = ctx.currentTime + 0.03;
    const pos = this.position(now);
    const pat = arr.patterns[this.cur];
    const k = Math.ceil((pos - arr.firstDownbeat) / arr.barDuration + 1e-4);
    let tb = arr.firstDownbeat + k * arr.barDuration;
    if (tb > pat.t1) tb = pat.t1;
    const when = now + Math.max(0, tb - pos);
    const next = arr.patterns[target];
    const { src, gain } = this.makeSource(next);
    gain.gain.setValueAtTime(0, when); gain.gain.linearRampToValueAtTime(1, when + 0.02);
    src.start(when, next.t0);
    this.fadeOutCurrent(when, 0.03);
    const sched = { when, src, gain, pattern: target };
    this.scheduled = sched;
    window.setTimeout(() => {
      if (this.scheduled !== sched) return;
      this.src = src; this.srcGain = gain; this.cur = target; this.startCtx = when; this.startOffset = next.t0; this.scheduled = null;
    }, Math.max(0, (when - ctx.currentTime) * 1000));
  }

  private fadeOutCurrent(when: number, dur: number) {
    const g = this.srcGain, s = this.src; if (!g || !s) return;
    g.gain.cancelScheduledValues(when);
    g.gain.setValueAtTime(g.gain.value, when); g.gain.linearRampToValueAtTime(0, when + dur);
    try { s.stop(when + dur + 0.01); } catch { /* stopped */ }
  }

  /** presentation pause: fade out and remember the position; resume restarts there */
  setPaused(p: boolean) {
    const graph = audio.getGraph(); if (!graph || !this.arr || this.cur < 0) return;
    const now = graph.ctx.currentTime;
    if (p && this.pausedAt === null) {
      if (this.scheduled) { try { this.scheduled.src.stop(); } catch { /* */ } this.cur = this.scheduled.pattern; this.scheduled = null; }
      this.pausedAt = this.position(now); this.fadeOutCurrent(now, 0.25); this.src = null; this.srcGain = null;
    } else if (!p && this.pausedAt !== null) { const at = this.pausedAt; this.pausedAt = null; this.play(this.cur, now + 0.02, at); }
  }

  get currentPattern() { return this.cur >= 0 && this.arr ? this.arr.patterns[this.cur].id : null; }
}

export const soundtrack = new Soundtrack();
