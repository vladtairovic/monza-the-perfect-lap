import { SCENES } from './sceneRegistry';
import type { Quality } from './store';

export interface QualityProfile {
  label: string;
  dpr: [number, number];
  shadows: boolean;
  shadowMapSize: number;
  bloom: boolean;
  dof: boolean;
  grain: boolean;
  smaa: boolean;
  reflectiveFloor: boolean;
  /** fraction of vegetation instances planted */
  vegetationDensity: number;
  /** distance (m) inside which trees are full 3D; beyond it they use impostor cards */
  treeNearRadius: number;
  /** maximum number of full 3D trees at once */
  treeNearMax: number;
  anisotropy: number;
  particles: number;
}

export const QUALITY: Record<Quality, QualityProfile> = {
  cinematic: { label: 'Cinematic', dpr: [1, 2], shadows: true, shadowMapSize: 4096, bloom: true, dof: true, grain: true, smaa: true, reflectiveFloor: true, vegetationDensity: 1, treeNearRadius: 420, treeNearMax: 420, anisotropy: 16, particles: 1 },
  high: { label: 'High', dpr: [1, 1.5], shadows: true, shadowMapSize: 2048, bloom: true, dof: false, grain: true, smaa: true, reflectiveFloor: true, vegetationDensity: 1, treeNearRadius: 280, treeNearMax: 300, anisotropy: 8, particles: 0.8 },
  balanced: { label: 'Balanced', dpr: [1, 1], shadows: true, shadowMapSize: 1024, bloom: true, dof: false, grain: false, smaa: true, reflectiveFloor: false, vegetationDensity: 0.65, treeNearRadius: 170, treeNearMax: 160, anisotropy: 4, particles: 0.5 },
  performance: { label: 'Performance', dpr: [1, 1], shadows: false, shadowMapSize: 512, bloom: false, dof: false, grain: false, smaa: false, reflectiveFloor: false, vegetationDensity: 0.35, treeNearRadius: 90, treeNearMax: 70, anisotropy: 4, particles: 0.25 },
};

/** Studio scenes use direct rendering; scientific worlds retain their visual encodings. */
export function usesPostProcessing(quality: Quality, scene: number) {
  return QUALITY[quality].bloom && SCENES[scene]?.world !== 'studio';
}
