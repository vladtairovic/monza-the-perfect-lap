import * as THREE from 'three';
import { stage } from '@/core/stage';

/** reads a per-scene animated value of the integral world (stage.v is reset to {} before every scene) */
export const iv = (k: string, d = 0) => stage.v[k] ?? d;

export const SCARLET = new THREE.Color('#ff2a1a');
export const GOLD = new THREE.Color('#c6a76a');
export const WARM = new THREE.Color('#ffdbcc');

/**
 * Box-edge term for unit boxes ([-0.5, 0.5]³ positions) drawn with a per-instance scale: distance to the
 * nearest edge in world units = the middle value of the three face distances. Gives every cell a crisp
 * holographic outline of constant width whatever its proportions.
 */
export const BOX_EDGE_GLSL = /* glsl */ `
float boxEdge(vec3 local, vec3 scale, float width){
  vec3 d = (0.5 - abs(local)) * scale;
  float mn = min(d.x, min(d.y, d.z));
  float mx = max(d.x, max(d.y, d.z));
  float mid = d.x + d.y + d.z - mn - mx;
  return 1.0 - smoothstep(0.0, width, mid);
}`;
