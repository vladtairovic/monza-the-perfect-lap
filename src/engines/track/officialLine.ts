import type { TrackLine } from './TrackLine';

/**
 * The painted start/finish line of the supplied Monza model: the transverse white strip across the main
 * straight (material "whiteline.005", 223 triangles, 19,2 m across the track × 6,8 m along it), centre at
 * world (x, z) = (−169,5; 103,5). It lies ≈ 38 m BEFORE the line's s = 0, which was taken at the start-light
 * gantry (material "lights.005") by tools/assets/extract-racing-line.mjs. Scenes that start or end a lap "at
 * the line" use this arc length.
 */
export const OFFICIAL_LINE_XZ = { x: -169.5, z: 103.5 } as const;

const cache = new WeakMap<TrackLine, number>();

/** arc length (m) of the racing-line point nearest to the painted start/finish line */
export function officialLineS(line: TrackLine): number {
  const hit = cache.get(line); if (hit !== undefined) return hit;
  const { x, z } = line.data; let best = 0, bd = Infinity;
  for (let i = 0; i < x.length; i++) { const d = Math.hypot(x[i] - OFFICIAL_LINE_XZ.x, z[i] - OFFICIAL_LINE_XZ.z); if (d < bd) { bd = d; best = i; } }
  const s = best * line.ds;
  cache.set(line, s);
  return s;
}
