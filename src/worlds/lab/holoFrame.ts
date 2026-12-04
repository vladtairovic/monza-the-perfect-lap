import * as THREE from 'three';
import { getAssets } from '@/core/assets';
import { LAB_ORIGIN, HOLO_SCALE, HOLO_HALF_WIDTH, WIDTH_EXAG, trackToTable } from './labLayout';
import { buildHoloFrame, type HoloFrame } from './holoTrackGeometry';

let cache: { key: unknown; frame: HoloFrame } | null = null;

/**
 * Cross-sections of the holographic circuit in the lab-local frame (shared by HoloCircuit and HoloProjection).
 * Positions come from `trackToTable` (HOLO_SCALE, ELEV_EXAG, TABLE_TOP + 0.05) minus LAB_ORIGIN, exactly like
 * the previous ribbon; half-widths are the measured paved-surface distances × WIDTH_EXAG.
 */
export function getHoloFrame(): HoloFrame {
  const { line, profile } = getAssets();
  if (cache && cache.key === line) return cache.frame;
  const v = new THREE.Vector3();
  const frame = buildHoloFrame(line.data, {
    scale: HOLO_SCALE,
    widthExag: WIDTH_EXAG,
    fallbackHalfWidth: HOLO_HALF_WIDTH,
    toTable: (x, y, z, out) => trackToTable(v.set(x, y, z), out).sub(LAB_ORIGIN),
    speedAtS: profile ? (s) => profile.speedAtS(s) : undefined,
    timeAtS: profile ? (s) => profile.timeAtS(s) : undefined,
    lapTime: profile?.lapTime,
  });
  cache = { key: line, frame };
  return frame;
}
