import * as THREE from 'three';

/**
 * Shared, mutable animation state ("the stage"). GSAP timelines animate these plain values;
 * per-frame systems (vehicle rig, worlds, camera, post-processing, DOM read-outs) read them.
 * Nothing here triggers React renders. `resetStage()` restores a deterministic baseline and is
 * called before every scene build, which is what makes restart/back-navigation reliable.
 */
export interface CarState {
  visible: boolean;
  /** 'track': follows the racing line at arc length s · 'free': uses pose · 'table': lab table */
  mode: 'track' | 'free';
  s: number;
  lateral: number;
  speed: number;
  ax: number;
  ay: number;
  /** road-wheel steer angle (rad, + = left) used in free mode */
  steer: number;
  position: THREE.Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  scale: number;
  /** 0 = solid, 1 = hologram */
  holo: number;
  /** opacity of the hologram (fade-in of a pure hologram) */
  holoOpacity: number;
  /** scan sweep position along the car's Z axis (m, car frame). +Infinity = none */
  scan: number;
  /** 0..1 exploded view */
  explode: number;
  /** extra emissive accent on the solid car (lights powering up) */
  glow: number;
  /** wheel spin angle offset (rad) used in free mode */
  spin: number;
  /** body heave (m) added to suspension model, free mode */
  heave: number;
  /** freeze dynamic suspension (photo mode) */
  freeze: boolean;
}

export interface Stage {
  /** engine = engineering bay of the power-unit scene; integral = holographic space of the triple-integral domain */
  worlds: { studio: number; monza: number; lab: number; engine: number; integral: number };
  car: CarState;
  /** Monza materials reveal: fragments beyond `radius` from `center` are hidden or holographic */
  reveal: { radius: number; band: number; holo: number; center: THREE.Vector3; mode: 0 | 1 };
  fx: {
    exposure: number; bloom: number; aberration: number; vignette: number; grain: number;
    dof: number; focusDistance: number; fade: number; flash: number; letterbox: number; blur: number;
  };
  studio: { strip: number; stripPos: number; key: number; rim: number; beams: number; floor: number; scan: number; fog: number };
  /**
   * lab = THE ANALYSIS ROOM. Activation sequence (scene 04): boot (platform power-up, ring pulses), scan (energy
   * sweep over the glass, 0→1 = one pass), build (hologram construction: 0 lines only → 1 volume + surface),
   * analysis (sector gates, corner markers, racing line), particles (reconstruction particles). Defaults keep the
   * other lab scenes unchanged: powered, built, no scan, no analysis layer, no reconstruction particles.
   */
  lab: { table: number; panels: number; room: number; trackHolo: number; projector: number; dive: number; boot: number; scan: number; build: number; analysis: number; particles: number };
  /** generic per-scene animated values (scenes read their own keys) */
  v: Record<string, number>;
  /** lap clock (s) used by track-mode motion profiles */
  lapTime: number;
}

const makeStage = (): Stage => ({
  worlds: { studio: 0, monza: 0, lab: 0, engine: 0, integral: 0 },
  car: {
    visible: true, mode: 'free', s: 0, lateral: 0, speed: 0, ax: 0, ay: 0, steer: 0,
    position: new THREE.Vector3(), yaw: 0, pitch: 0, roll: 0, scale: 1,
    holo: 0, holoOpacity: 1, scan: Infinity, explode: 0, glow: 0, spin: 0, heave: 0, freeze: false,
  },
  reveal: { radius: 1e6, band: 8, holo: 0, center: new THREE.Vector3(), mode: 0 },
  fx: { exposure: 1, bloom: 1, aberration: 0, vignette: 0.55, grain: 0.045, dof: 0, focusDistance: 8, fade: 1, flash: 0, letterbox: 0, blur: 0 },
  studio: { strip: 0, stripPos: -4, key: 0, rim: 0, beams: 0, floor: 1, scan: 0, fog: 0 },
  lab: { table: 0, panels: 0, room: 0, trackHolo: 0, projector: 0, dive: 0, boot: 1, scan: 0, build: 1, analysis: 0, particles: 0 },
  v: {},
  lapTime: 0,
});

export const stage: Stage = makeStage();

export function resetStage(): void {
  const fresh = makeStage();
  stage.worlds = fresh.worlds;
  Object.assign(stage.car, { ...fresh.car, position: stage.car.position.set(0, 0, 0) });
  stage.reveal.radius = fresh.reveal.radius; stage.reveal.band = fresh.reveal.band; stage.reveal.holo = 0; stage.reveal.mode = 0; stage.reveal.center.set(0, 0, 0);
  stage.fx = { ...fresh.fx, fade: stage.fx.fade }; // keep the current fade so cuts stay black
  stage.studio = fresh.studio;
  stage.lab = fresh.lab;
  stage.v = {};
  stage.lapTime = 0;
}
