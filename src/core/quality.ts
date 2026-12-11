import type { Quality } from './store';

export interface QualityProfile {
  label: string;
  dpr: [number, number];
  shadows: boolean;
  shadowMapSize: number;
  anisotropy: number;
}

export const QUALITY: Record<Quality, QualityProfile> = {
  cinematic: { label: 'Cinematic', dpr: [1, 2], shadows: true, shadowMapSize: 4096, anisotropy: 16 },
  high: { label: 'High', dpr: [1, 1.5], shadows: true, shadowMapSize: 2048, anisotropy: 8 },
  balanced: { label: 'Balanced', dpr: [1, 1], shadows: true, shadowMapSize: 1024, anisotropy: 4 },
  performance: { label: 'Performance', dpr: [1, 1], shadows: false, shadowMapSize: 512, anisotropy: 4 },
};
