import * as THREE from 'three';
import { getAssets } from '@/core/assets';

/**
 * Shared layout of THE ANALYSIS ROOM (LabWorld). Lab-local frame: origin on the floor at the centre of the
 * holographic table, Y up, metres. LabWorld re-exports these, so scenes keep importing from '@/worlds/LabWorld'.
 */
export const LAB_ORIGIN = new THREE.Vector3(0, -500, 0);
/** height of the table's glass top (lab-local) */
export const TABLE_TOP = 0.95;
/** radius of the table's glass top (the composition of every existing shot depends on it) */
export const TABLE_RADIUS = 1.85;
/** scale of the holographic circuit on the table (1 : 1400) */
export const HOLO_SCALE = 1 / 1400;
/** vertical exaggeration of the circuit's real elevation on the table */
export const ELEV_EXAG = 6;
/** width exaggeration of the paved track on the table (a true 1:1400 track would be under 1 cm wide) */
export const WIDTH_EXAG = 3.2;
/** half-width (m, Monza frame) used for the holographic track surface */
export const HOLO_HALF_WIDTH = 6 * WIDTH_EXAG;

/** holographic emitter pods built into the table top (lab-local positions) */
export const EMITTERS: THREE.Vector3[] = Array.from({ length: 6 }, (_, i) => {
  const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
  return new THREE.Vector3(Math.cos(a) * 1.64, TABLE_TOP + 0.012, Math.sin(a) * 1.64);
});

/** lab-local → world */
export const labWorld = (x: number, y: number, z: number, out = new THREE.Vector3()) => out.set(LAB_ORIGIN.x + x, LAB_ORIGIN.y + y, LAB_ORIGIN.z + z);

let centreCache: THREE.Vector3 | null = null;
/** Monza-frame anchor of the holographic circuit (bounds centre in XZ, lowest point in Y) */
export function holoCentre() {
  if (!centreCache) { const b = getAssets().line.bounds(); centreCache = b.getCenter(new THREE.Vector3()); centreCache.y = b.min.y; }
  return centreCache;
}

/** Monza world coordinates → holographic table (world) coordinates */
export function trackToTable(p: THREE.Vector3, out = new THREE.Vector3()) {
  const c = holoCentre();
  return out.set(
    LAB_ORIGIN.x + (p.x - c.x) * HOLO_SCALE,
    LAB_ORIGIN.y + TABLE_TOP + 0.05 + (p.y - c.y) * HOLO_SCALE * ELEV_EXAG,
    LAB_ORIGIN.z + (p.z - c.z) * HOLO_SCALE,
  );
}
