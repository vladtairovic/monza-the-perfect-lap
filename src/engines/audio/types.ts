// Public contract of the procedural audio engine. See docs/AUDIO.md.
// Everything here is type-only except the SFX_NAMES list (used by the demo and tests).

/** 0 silence, 1 mystery/discovery, 2 scientific investigation, 3 building the solution, 4 climax/proof. */
export type MusicStage = 0 | 1 | 2 | 3 | 4;

export type SfxName =
  | 'holo-on'
  | 'holo-off'
  | 'scan'
  | 'data-tick'
  | 'impact'
  | 'whoosh'
  | 'gear-up'
  | 'gear-down'
  | 'brake'
  | 'kerb'
  | 'ui-click'
  | 'reveal'
  | 'heartbeat'
  | 'riser'
  | 'glitch'
  | 'lock-on';

export const SFX_NAMES: readonly SfxName[] = [
  'holo-on',
  'holo-off',
  'scan',
  'data-tick',
  'impact',
  'whoosh',
  'gear-up',
  'gear-down',
  'brake',
  'kerb',
  'ui-click',
  'reveal',
  'heartbeat',
  'riser',
  'glitch',
  'lock-on',
];

export interface EngineParams {
  /** Crankshaft speed (rev/min). Tuned for 4000–13000. */
  rpm: number;
  /** Pedal 0..1. */
  throttle: number;
  /** Vehicle speed (m/s). Drives road rumble and transmission whine. */
  speed: number;
  /** Current gear. A change between two calls triggers the shift transient. */
  gear?: number;
  /** Engine load 0..1 (defaults to throttle). Shapes turbo whistle and saturation. */
  load?: number;
}

export interface SfxOptions {
  /** Linear gain multiplier (default 1, max 2). */
  gain?: number;
  /** Stereo position -1 (left) .. 1 (right). */
  pan?: number;
  /** Pitch multiplier (default 1). Combined with the slow-motion pitch. */
  pitch?: number;
  /** Delay in seconds from now (relative, >= 0). */
  when?: number;
}

export interface EngineAPI {
  start(): void;
  stop(fadeSeconds?: number): void;
  set(p: EngineParams): void;
  /** 0 far / occluded .. 1 onboard. */
  setPresence(x: number): void;
  /** Optional real recording; returns false if missing or undecodable. Never throws. */
  loadSample(url: string): Promise<boolean>;
}

export interface AudioEngineAPI {
  init(): Promise<void>;
  readonly ready: boolean;
  setMuted(m: boolean): void;
  toggleMute(): boolean;
  isMuted(): boolean;
  setMasterVolume(v: number): void;
  setMusicStage(stage: MusicStage, fadeSeconds?: number): void;
  setMusicIntensity(x: number): void;
  duck(amount: number, seconds?: number): void;
  engine: EngineAPI;
  wind(speedMs: number): void;
  tyres(slip: number): void;
  kerb(active: boolean, speedMs?: number): void;
  sfx(name: SfxName, opts?: SfxOptions): void;
  silence(seconds: number, fadeOut?: number): void;
  stopAll(fadeSeconds?: number): void;
  setPlaybackRate(r: number): void;
  dispose(): void;
}

/** Extra, non-contract diagnostics used by the demo page. */
export interface AudioDebugInfo {
  ready: boolean;
  state: string;
  time: number;
  stage: MusicStage;
  playingStages: number[];
  intensity: number;
  muted: boolean;
  duck: number;
  rate: number;
  engineRunning: boolean;
  engineSample: boolean;
  activeSfx: number;
  notesScheduled: number;
}
