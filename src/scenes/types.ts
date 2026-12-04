import type { FC } from 'react';
import type { gsap } from 'gsap';
import type { Stage } from '@/core/stage';
import type { CameraRig, Shot } from '@/engines/cameras/CameraRig';
import type { Assets } from '@/core/assets';
import type { SceneMeta } from '@/core/sceneRegistry';

export interface ShotOptions {
  duration: number;
  /** seconds of blend from the previous shot (0 = hard cut) */
  blend?: number;
  ease?: string;
  /** timeline position (defaults to current end) */
  at?: number | string;
}

export interface SceneContext {
  meta: SceneMeta;
  tl: gsap.core.Timeline;
  stage: Stage;
  cam: CameraRig;
  assets: Assets;
  /** marks the start of beat i at the current end of the timeline (or at `at`) */
  beat(i: number, at?: number | string): void;
  /** schedules a camera shot */
  shot(shot: Shot, opts: ShotOptions): void;
  /** fire-and-forget callback at a timeline position */
  call(fn: () => void, at?: number | string): void;
}

export interface SceneImpl {
  build(ctx: SceneContext): void;
  /** scene-specific 3D content, mounted while the scene is active */
  Content3D?: FC;
  /** HTML overlay (equations, captions) */
  Overlay?: FC;
  /** idle per-frame update (runs while not paused) */
  update?(dt: number, time: number): void;
  /** scene-specific keys (e.g. 1/2/3 to isolate integration axes) */
  onKey?(key: string): boolean;
  /** 'fade' (default) fades in from black; 'none' keeps continuity with the previous scene */
  intro?: 'fade' | 'none';
}
