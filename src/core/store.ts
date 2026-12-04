import { create } from 'zustand';
import { SCENES } from './sceneRegistry';

export type Quality = 'cinematic' | 'high' | 'balanced' | 'performance';

export interface PresentationState {
  /** current scene index (0..15) */
  scene: number;
  /** current step (beat) inside the scene */
  step: number;
  /** increments whenever a scene must be rebuilt from scratch (restart / navigation) */
  epoch: number;
  started: boolean;
  loaded: boolean;
  loadProgress: number;
  loadLabel: string;
  paused: boolean;
  auto: boolean;
  speed: number;
  quality: Quality;
  muted: boolean;
  /** background-music volume 0..1 (persisted); muting keeps it so it can be restored */
  musicVolume: number;
  musicMuted: boolean;
  menu: boolean;
  notes: boolean;
  hud: boolean;
  /** true while the scene timeline is playing a beat */
  busy: boolean;

  start(): void;
  setLoad(progress: number, label?: string): void;
  setLoaded(): void;
  goto(scene: number): void;
  next(): void;
  prev(): void;
  restart(): void;
  advance(): void;
  setStep(step: number): void;
  setBusy(b: boolean): void;
  togglePause(): void;
  setPaused(p: boolean): void;
  toggleAuto(): void;
  setSpeed(s: number): void;
  setQuality(q: Quality): void;
  setMuted(m: boolean): void;
  setMusicVolume(v: number): void;
  toggleMusicMute(): void;
  toggleMenu(): void;
  toggleNotes(): void;
  toggleHud(): void;
}

function readNum(key: string, d: number) {
  try { const v = Number(localStorage.getItem(key)); return localStorage.getItem(key) !== null && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d; } catch { return d; }
}
const savedQuality = (typeof localStorage !== 'undefined' && (localStorage.getItem('monza.quality') as Quality)) || 'performance';
const initialScene = (() => {
  if (typeof location === 'undefined') return 0;
  const m = /scene=(\d+)/.exec(location.search);
  return m ? Math.max(0, Math.min(SCENES.length - 1, Number(m[1]) - 1)) : 0;
})();

/** Requests from the store to the director (advance a beat) are delivered through this hook. */
export const directorBus = { onAdvance: () => {} };

export const usePresentation = create<PresentationState>((set, get) => ({
  scene: initialScene,
  step: 0,
  epoch: 0,
  started: false,
  loaded: false,
  loadProgress: 0,
  loadLabel: 'Inicializando',
  paused: false,
  auto: false,
  speed: 1,
  quality: savedQuality,
  muted: typeof localStorage !== 'undefined' && localStorage.getItem('monza.audio.muted') === '1',
  musicVolume: readNum('monza.music.volume', 0.8),
  musicMuted: typeof localStorage !== 'undefined' && localStorage.getItem('monza.music.muted') === '1',
  menu: false,
  notes: false,
  hud: true,
  busy: false,

  start: () => set({ started: true, epoch: get().epoch + 1 }),
  setLoad: (loadProgress, loadLabel) => set((s) => ({ loadProgress, loadLabel: loadLabel ?? s.loadLabel })),
  setLoaded: () => set({ loaded: true, loadProgress: 1 }),
  goto: (scene) => {
    const i = Math.max(0, Math.min(SCENES.length - 1, scene));
    set({ scene: i, step: 0, epoch: get().epoch + 1, paused: false, menu: false });
  },
  next: () => { const { scene } = get(); if (scene < SCENES.length - 1) get().goto(scene + 1); },
  prev: () => { const { scene } = get(); if (scene > 0) get().goto(scene - 1); },
  restart: () => set({ step: 0, epoch: get().epoch + 1, paused: false }),
  advance: () => directorBus.onAdvance(),
  setStep: (step) => set({ step }),
  setBusy: (busy) => set({ busy }),
  togglePause: () => set({ paused: !get().paused }),
  setPaused: (paused) => set({ paused }),
  toggleAuto: () => set({ auto: !get().auto }),
  setSpeed: (speed) => set({ speed: Math.max(0.25, Math.min(3, speed)) }),
  setQuality: (quality) => { localStorage.setItem('monza.quality', quality); set({ quality }); },
  setMuted: (muted) => set({ muted }),
  setMusicVolume: (v) => {
    const musicVolume = Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
    try { localStorage.setItem('monza.music.volume', String(musicVolume)); localStorage.setItem('monza.music.muted', '0'); } catch { /* storage unavailable */ }
    set({ musicVolume, musicMuted: false });
  },
  toggleMusicMute: () => {
    const musicMuted = !get().musicMuted;
    try { localStorage.setItem('monza.music.muted', musicMuted ? '1' : '0'); } catch { /* storage unavailable */ }
    set({ musicMuted });
  },
  toggleMenu: () => set({ menu: !get().menu }),
  toggleNotes: () => set({ notes: !get().notes }),
  toggleHud: () => set({ hud: !get().hud }),
}));
