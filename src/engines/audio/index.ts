// MONZA — THE PERFECT LAP · procedural audio engine (public entry point).
// 100% Web Audio synthesis: no audio files, no external URLs, no licensed music. See docs/AUDIO.md.
//
// Safe before init(): every call either stores its state (stage, intensity, engine, ambience, mute,
// volume, playback rate) and applies it on init(), or is a no-op (sfx, silence). Nothing throws.

import { AudioGraph } from './context';
import { Ambience } from './ambience';
import { EngineSynth } from './engine';
import { holdParam } from './instruments';
import { Score } from './score';
import { SfxPlayer } from './sfx';
import {
  clamp,
  duckGain,
  finite,
  parseMuted,
  parseSampleRpm,
  slowMoCutoff,
  slowMoPitch,
  toStage,
} from './math';
import type {
  AudioDebugInfo,
  AudioEngineAPI,
  EngineAPI,
  EngineParams,
  MusicStage,
  SfxName,
  SfxOptions,
} from './types';

export type {
  AudioDebugInfo,
  AudioEngineAPI,
  EngineAPI,
  EngineParams,
  MusicStage,
  SfxName,
  SfxOptions,
} from './types';
export { SFX_NAMES } from './types';

export const MUTE_STORAGE_KEY = 'monza.audio.muted';
const UNLOCK_EVENTS = ['pointerdown', 'keydown', 'touchend'] as const;

function readMuted(): boolean {
  try {
    return parseMuted(globalThis.localStorage?.getItem(MUTE_STORAGE_KEY));
  } catch {
    return false;
  }
}

function writeMuted(m: boolean): void {
  try {
    globalThis.localStorage?.setItem(MUTE_STORAGE_KEY, m ? '1' : '0');
  } catch {
    /* storage unavailable (private mode / file://) */
  }
}

function safe(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.warn('[audio]', err);
  }
}

class AudioEngine implements AudioEngineAPI {
  private ctx: AudioContext | null = null;
  private g: AudioGraph | null = null;
  private score: Score | null = null;
  private eng: EngineSynth | null = null;
  private amb: Ambience | null = null;
  private fx: SfxPlayer | null = null;
  private unlock: (() => void) | null = null;

  private muted: boolean | null = null;
  private volume = 0.9;
  private stage: MusicStage = 0;
  private intensity = 0.5;
  private duckAmt = 0;
  private rate = 1;
  private engineOn = false;
  private engineParams: EngineParams | null = null;
  private presence = 1;
  private windV = 0;
  private slip = 0;
  private kerbOn = false;
  private kerbV = 30;
  private sample: { buffer: AudioBuffer; refRpm: number } | null = null;

  readonly engine: EngineAPI = {
    start: () => {
      this.engineOn = true;
      if (!this.synthMuted) safe(() => this.eng?.start());
    },
    stop: (fadeSeconds = 0.8) => {
      this.engineOn = false;
      safe(() => this.eng?.stop(Math.max(0.01, finite(fadeSeconds, 0.8))));
    },
    set: (p: EngineParams) => {
      if (!p || typeof p !== 'object') return;
      const prev = this.engineParams;
      const next: EngineParams = {
        rpm: finite(p.rpm, prev?.rpm ?? 4000),
        throttle: clamp(finite(p.throttle, prev?.throttle ?? 0)),
        speed: Math.max(0, finite(p.speed, prev?.speed ?? 0)),
        gear: typeof p.gear === 'number' && Number.isFinite(p.gear) ? p.gear : prev?.gear,
        load: typeof p.load === 'number' && Number.isFinite(p.load) ? clamp(p.load) : undefined,
      };
      this.engineParams = next;
      safe(() => this.eng?.set(next));
    },
    setPresence: (x: number) => {
      this.presence = clamp(finite(x, 1));
      safe(() => this.eng?.setPresence(this.presence));
    },
    loadSample: (url: string) => this.loadSample(url),
  };

  // ---------------------------------------------------------------- lifecycle
  async init(): Promise<void> {
    try {
      if (!this.ctx) this.build();
      const ctx = this.ctx;
      if (!ctx) return;
      if (ctx.state !== 'running') {
        await Promise.race([
          ctx.resume().catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
      if (ctx.state === 'running') this.removeUnlock();
    } catch (err) {
      console.warn('[audio] init failed', err);
    }
  }

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  dispose(): void {
    this.removeUnlock();
    safe(() => this.score?.dispose());
    safe(() => this.eng?.dispose());
    safe(() => this.amb?.dispose());
    safe(() => this.fx?.dispose());
    safe(() => this.g?.dispose());
    const ctx = this.ctx;
    this.ctx = null;
    this.g = null;
    this.score = null;
    this.eng = null;
    this.amb = null;
    this.fx = null;
    this.stage = 0;
    this.engineOn = false;
    this.windV = 0;
    this.slip = 0;
    this.kerbOn = false;
    if (ctx) {
      ctx.onstatechange = null;
      ctx.close().catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------- master
  setMuted(m: boolean): void {
    this.muted = !!m;
    writeMuted(this.muted);
    const g = this.g;
    if (!g) return;
    safe(() => {
      const p = g.muteGain.gain;
      const now = g.ctx.currentTime;
      holdParam(p, now);
      p.setTargetAtTime(this.muted ? 0 : 1, now, 0.004);
    });
  }

  toggleMute(): boolean {
    this.setMuted(!this.isMuted());
    return this.isMuted();
  }

  isMuted(): boolean {
    if (this.muted === null) this.muted = readMuted();
    return this.muted;
  }

  setMasterVolume(v: number): void {
    this.volume = clamp(finite(v, this.volume));
    const g = this.g;
    if (g) safe(() => g.master.gain.setTargetAtTime(this.volume, g.ctx.currentTime, 0.03));
  }

  // ---------------------------------------------------------------- music
  setMusicStage(stage: MusicStage, fadeSeconds = 2): void {
    this.stage = toStage(stage);
    const fade = Math.max(0.02, finite(fadeSeconds, 2));
    safe(() => this.score?.setStage(this.stage, fade));
  }

  setMusicIntensity(x: number): void {
    this.intensity = clamp(finite(x, this.intensity));
    safe(() => this.score?.setIntensity(this.intensity));
  }

  duck(amount: number, seconds = 0.6): void {
    this.duckAmt = clamp(finite(amount, 0));
    const g = this.g;
    if (!g) return;
    const tau = Math.max(0.005, finite(seconds, 0.6) / 3);
    safe(() => g.musicDuck.gain.setTargetAtTime(duckGain(this.duckAmt), g.ctx.currentTime, tau));
  }

  silence(seconds: number, fadeOut = 0.08): void {
    const g = this.g;
    if (!g) return;
    safe(() => {
      const now = g.ctx.currentTime;
      const fo = clamp(finite(fadeOut, 0.08), 0.005, 10);
      const tCut = now + fo;
      const tBack = Math.max(tCut, now + Math.max(0, finite(seconds, 0)));
      const lanes: Array<[AudioParam, number]> = [
        [g.musicSilence.gain, 0.12],
        [g.ambienceSilence.gain, 0.5],
      ];
      for (const [p, back] of lanes) {
        holdParam(p, now);
        p.linearRampToValueAtTime(0, tCut);
        p.setValueAtTime(0, tBack);
        p.linearRampToValueAtTime(1, tBack + back);
      }
      this.score?.hold(tBack);
    });
  }

  // ---------------------------------------------------------------- ambience / fx
  wind(speedMs: number): void {
    this.windV = Math.max(0, finite(speedMs, 0));
    safe(() => this.amb?.wind(this.windV));
  }

  tyres(slip: number): void {
    this.slip = clamp(finite(slip, 0));
    safe(() => this.amb?.tyres(this.slip));
  }

  kerb(active: boolean, speedMs?: number): void {
    this.kerbOn = !!active;
    if (speedMs !== undefined) this.kerbV = Math.max(0, finite(speedMs, this.kerbV));
    safe(() => this.amb?.kerb(this.kerbOn, this.kerbV));
  }

  sfx(name: SfxName, opts?: SfxOptions): void {
    if (!this.fx || !this.ready) return; // not queued: a late one-shot would land out of context
    safe(() => {
      this.fx?.play(name, opts ?? {});
    });
  }

  stopAll(fadeSeconds = 0.6): void {
    const f = Math.max(0.01, finite(fadeSeconds, 0.6));
    this.stage = 0;
    this.engineOn = false;
    this.windV = 0;
    this.slip = 0;
    this.kerbOn = false;
    safe(() => this.score?.setStage(0, f));
    safe(() => this.eng?.stop(f));
    safe(() => this.amb?.fadeAll(f));
    safe(() => this.fx?.stopAll(Math.min(f, 0.3)));
  }

  setPlaybackRate(r: number): void {
    this.rate = clamp(finite(r, 1), 0.1, 1);
    safe(() => this.applyRate(false));
  }

  // ---------------------------------------------------------------- diagnostics (not in contract)
  debug(): AudioDebugInfo {
    return {
      ready: this.ready,
      state: this.ctx?.state ?? 'none',
      time: this.ctx?.currentTime ?? 0,
      stage: this.stage,
      playingStages: this.score?.playing ?? [],
      intensity: this.intensity,
      muted: this.isMuted(),
      duck: this.duckAmt,
      rate: this.rate,
      engineRunning: this.eng?.running ?? false,
      engineSample: this.sample !== null,
      activeSfx: this.fx?.count ?? 0,
      notesScheduled: this.score?.notesScheduled ?? 0,
    };
  }

  /** Non-contract accessor used by the sampled engine and the soundtrack player (null before init). */
  getGraph(): { ctx: AudioContext; g: AudioGraph } | null {
    return this.ctx && this.g ? { ctx: this.ctx, g: this.g } : null;
  }

  /** Silences the procedural engine synth once real recordings take over (sampledEngine.ts). */
  muteSynthEngine(m: boolean): void {
    this.synthMuted = m;
    if (m) safe(() => this.eng?.stop(0.2));
    else if (this.engineOn) safe(() => this.eng?.start());
  }
  // The car makes no sound in the presentation (user request): the engine synth never starts.
  private synthMuted = true;

  // ---------------------------------------------------------------- internals
  private build(): void {
    const w = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) return; // no Web Audio: stay silent, everything remains a no-op
    const ctx = new Ctor({ latencyHint: 'interactive' });
    const g = new AudioGraph(ctx);
    this.ctx = ctx;
    this.g = g;
    this.score = new Score(g);
    this.eng = new EngineSynth(g);
    this.amb = new Ambience(g);
    this.fx = new SfxPlayer(g);

    const now = ctx.currentTime;
    g.muteGain.gain.setValueAtTime(this.isMuted() ? 0 : 1, now);
    g.master.gain.setValueAtTime(this.volume, now);
    g.musicDuck.gain.setValueAtTime(duckGain(this.duckAmt), now);
    this.applyRate(true);
    this.score.setIntensity(this.intensity);
    if (this.stage !== 0) this.score.setStage(this.stage, 1.5);
    this.eng.setPresence(this.presence);
    if (this.engineParams) this.eng.set(this.engineParams);
    if (this.sample) this.eng.setSample(this.sample.buffer, this.sample.refRpm);
    if (this.engineOn && !this.synthMuted) this.eng.start();
    if (this.windV > 0) this.amb.wind(this.windV);
    if (this.slip > 0) this.amb.tyres(this.slip);
    if (this.kerbOn) this.amb.kerb(true, this.kerbV);

    this.installUnlock();
    ctx.onstatechange = () => {
      if (ctx.state === 'running') this.removeUnlock();
      else if (ctx.state !== 'closed') this.installUnlock();
    };
  }

  private applyRate(immediate: boolean): void {
    const pitch = slowMoPitch(this.rate);
    this.eng?.setPitch(pitch);
    this.amb?.setPitch(pitch);
    if (this.fx) this.fx.pitch = pitch;
    const g = this.g;
    if (g) g.musicTone.frequency.setTargetAtTime(slowMoCutoff(this.rate), g.ctx.currentTime, immediate ? 0.001 : 0.25);
  }

  private async loadSample(url: string): Promise<boolean> {
    try {
      if (typeof url !== 'string' || url.length === 0 || typeof fetch !== 'function') return false;
      const res = await fetch(url);
      if (!res.ok) return false;
      const data = await res.arrayBuffer();
      if (data.byteLength === 0) return false;
      let decoder: BaseAudioContext | null = this.ctx;
      if (!decoder && typeof OfflineAudioContext === 'function') decoder = new OfflineAudioContext(1, 1, 44100);
      if (!decoder) return false;
      const buffer = await decoder.decodeAudioData(data);
      if (!buffer || buffer.duration < 0.05) return false;
      this.sample = { buffer, refRpm: parseSampleRpm(url) };
      const s = this.sample;
      safe(() => this.eng?.setSample(s.buffer, s.refRpm));
      return true;
    } catch {
      return false; // missing file, HTML fallback, undecodable data …
    }
  }

  private installUnlock(): void {
    if (this.unlock || typeof window === 'undefined') return;
    const fn = (): void => {
      const ctx = this.ctx;
      if (!ctx) return;
      if (ctx.state === 'running') {
        this.removeUnlock();
        return;
      }
      ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') this.removeUnlock();
        })
        .catch(() => undefined);
    };
    this.unlock = fn;
    for (const ev of UNLOCK_EVENTS) window.addEventListener(ev, fn, { capture: true, passive: true });
  }

  private removeUnlock(): void {
    const fn = this.unlock;
    if (!fn || typeof window === 'undefined') return;
    this.unlock = null;
    for (const ev of UNLOCK_EVENTS) window.removeEventListener(ev, fn, { capture: true });
  }
}

export const audio: AudioEngineAPI & { debug(): AudioDebugInfo; getGraph(): { ctx: AudioContext; g: AudioGraph } | null; muteSynthEngine(m: boolean): void } = new AudioEngine();

// Vite HMR: never leave an orphaned AudioContext playing after a hot update.
if (import.meta.hot) {
  import.meta.hot.dispose(() => audio.dispose());
}
