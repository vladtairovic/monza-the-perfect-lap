import type { Quality } from './store';

export interface QualityProfile {
  label: string;
  dpr: [number, number];
  shadows: boolean;
  shadowMapSize: number;
  /** fraction of vegetation instances planted */
  vegetationDensity: number;
  /** distance (m) inside which trees are full 3D; beyond it they use impostor cards */
  treeNearRadius: number;
  /** maximum number of full 3D trees at once */
  treeNearMax: number;
  anisotropy: number;
}

export const QUALITY: Record<Quality, QualityProfile> = {
  cinematic: { label: 'Cinematic', dpr: [1, 2], shadows: true, shadowMapSize: 4096, vegetationDensity: 1, treeNearRadius: 420, treeNearMax: 420, anisotropy: 16 },
  high: { label: 'High', dpr: [1, 1.5], shadows: true, shadowMapSize: 2048, vegetationDensity: 1, treeNearRadius: 280, treeNearMax: 300, anisotropy: 8 },
  balanced: { label: 'Balanced', dpr: [1, 1], shadows: true, shadowMapSize: 1024, vegetationDensity: 0.65, treeNearRadius: 170, treeNearMax: 160, anisotropy: 4 },
  performance: { label: 'Performance', dpr: [1, 1], shadows: false, shadowMapSize: 512, vegetationDensity: 0.35, treeNearRadius: 90, treeNearMax: 70, anisotropy: 4 },
};
