import * as THREE from 'three';

/**
 * ENGINE BAY layout — shared by the world modules (src/worlds/engine/*) and scene 07 (src/scenes/engine.tsx).
 * Pure geometry/kinematics (Three.js math only, no React), so it is unit-tested.
 *
 * Frames (metres, Y up):
 *  - bay-local: origin on the floor at the centre of the bedplate, ENGINE_ORIGIN in world space.
 *  - PU-local: power-unit frame, origin on the crankshaft axis at mid-block, +Z = front of the engine
 *    (battery side), −Z = gearbox / output, +X = left bank. Placed at PU.pos in the bay, uniform scale PU.scale.
 * The power unit is a GENERIC hybrid V6 turbo (schematic proportions), not a drawing of the real car.
 */
export const ENGINE_ORIGIN = new THREE.Vector3(0, -1500, 0);
export const engineWorld = (x: number, y: number, z: number, out = new THREE.Vector3()) => out.set(ENGINE_ORIGIN.x + x, ENGINE_ORIGIN.y + y, ENGINE_ORIGIN.z + z);

export const PU = { pos: new THREE.Vector3(0, 1.0, 0), scale: 1.3 };
/** PU-local point → world */
export const puWorld = (x: number, y: number, z: number, out = new THREE.Vector3()) =>
  engineWorld(PU.pos.x + x * PU.scale, PU.pos.y + y * PU.scale, PU.pos.z + z * PU.scale, out);
/** PU-local point → bay-local */
export const puBay = (p: THREE.Vector3, out = new THREE.Vector3()) => out.copy(p).multiplyScalar(PU.scale).add(PU.pos);
/** bay-local point → PU-local */
export const bayPu = (p: THREE.Vector3, out = new THREE.Vector3()) => out.copy(p).sub(PU.pos).divideScalar(PU.scale);

// ------------------------------------------------------------------------------------------------
// Generic V6 geometry (PU-local metres)
export const V6 = {
  /** half bank angle (90° vee) */
  bankHalf: Math.PI / 4,
  /** cylinder centres along the crank (+Z front) */
  cylZ: [0.105, 0, -0.105] as const,
  /** the two banks are staggered along Z (side-by-side rods on a shared crank pin) */
  bankStagger: 0.0125,
  boreR: 0.039,
  crankR: 0.03,
  rodL: 0.12,
  pistonH: 0.05,
  /** along the bank axis */
  deck: 0.19,
  headTop: 0.27,
  coverTop: 0.33,
  bankW: 0.13,
  blockLen: 0.4,
};

/** unit vector of bank b's cylinder axis (0 = left bank, +X; 1 = right bank, −X) */
export function bankDir(b: 0 | 1, out = new THREE.Vector3()) {
  const s = b === 0 ? 1 : -1;
  return out.set(s * Math.sin(V6.bankHalf), Math.cos(V6.bankHalf), 0);
}
/** rotation about Z that maps +Y onto the bank axis */
export const bankAngle = (b: 0 | 1) => (b === 0 ? -V6.bankHalf : V6.bankHalf);
export const bankZ = (b: 0 | 1) => (b === 0 ? V6.bankStagger : -V6.bankStagger);

/** throw angle of cylinder i (three throws at 120°) for crank angle θ (rad, about +Z, 0 = pin at top) */
export const throwAngle = (theta: number, i: number) => theta + (i * 2 * Math.PI) / 3;

/**
 * Slider-crank of one cylinder: crank pin at angle φ (about +Z, 0 = top) and the piston pin on the bank axis.
 * Returns the crank-pin position (XY), the piston-pin distance s from the crank axis along the bore, and the
 * rod angle about Z (rotation that maps +Y onto pin → piston-pin).
 */
export function sliderCrank(phi: number, b: 0 | 1) {
  const r = V6.crankR, l = V6.rodL;
  const beta = b === 0 ? V6.bankHalf : -V6.bankHalf; // bank axis = (sin β, cos β)
  const px = r * Math.sin(phi), py = r * Math.cos(phi);
  const rel = phi - beta; // pin angle measured from the bank axis
  const s = r * Math.cos(rel) + Math.sqrt(l * l - r * r * Math.sin(rel) * Math.sin(rel));
  const qx = s * Math.sin(beta), qy = s * Math.cos(beta);
  const rodAngle = Math.atan2(-(qx - px), qy - py);
  return { px, py, s, qx, qy, rodAngle };
}

// ------------------------------------------------------------------------------------------------
// Exploded view: every part moves along a logical axis, with a stagger (e = stage.v.explode ∈ [0, 1])
export type PartId = 'coverL' | 'coverR' | 'headL' | 'headR' | 'turbo' | 'pistons' | 'crank' | 'exhaustL' | 'exhaustR' | 'mguk' | 'battery' | 'gearbox';
const D = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const along = (b: 0 | 1, k: number) => bankDir(b).multiplyScalar(k);
export const EXPLODE: Record<PartId, { off: THREE.Vector3; delay: number }> = {
  coverL: { off: along(0, 0.36), delay: 0.0 },
  coverR: { off: along(1, 0.36), delay: 0.0 },
  turbo: { off: D(0, 0.4, 0.0), delay: 0.06 },
  headL: { off: along(0, 0.22), delay: 0.1 },
  headR: { off: along(1, 0.22), delay: 0.1 },
  exhaustL: { off: D(0.24, -0.05, 0), delay: 0.12 },
  exhaustR: { off: D(-0.24, -0.05, 0), delay: 0.12 },
  pistons: { off: D(0, 0, 0), delay: 0.2 }, // along each bank (pistonOffset)
  gearbox: { off: D(0, 0, -0.42), delay: 0.16 },
  mguk: { off: D(0.3, -0.02, 0.06), delay: 0.24 },
  battery: { off: D(0, -0.04, 0.18), delay: 0.28 },
  crank: { off: D(0, -0.26, 0), delay: 0.3 },
};
/** stagger window: each part moves during [delay, delay + SPAN] of the explode parameter */
export const SPAN = 0.7;
export const explodeK = (e: number, delay: number) => {
  const t = THREE.MathUtils.clamp((e - delay) / SPAN, 0, 1);
  return t * t * (3 - 2 * t);
};
/** current offset (PU-local) of a part for explode parameter e */
export const partOffset = (id: PartId, e: number, out = new THREE.Vector3()) => out.copy(EXPLODE[id].off).multiplyScalar(explodeK(e, EXPLODE[id].delay));
/** pistons + rods slide out of the bores along their bank axis */
export const PISTON_OUT = 0.15;
export const pistonOffset = (b: 0 | 1, e: number, out = new THREE.Vector3()) => bankDir(b, out).multiplyScalar(PISTON_OUT * explodeK(e, EXPLODE.pistons.delay));

// ------------------------------------------------------------------------------------------------
// Fixed anchors (PU-local, assembled) used by labels and energy-flow paths
export const ANCHOR = {
  mguk: D(0.215, -0.075, 0.19),
  battery: D(0, -0.14, 0.47),
  gearbox: D(0, -0.02, -0.5),
  output: D(0, -0.02, -0.86),
  turbine: D(0, 0.2, -0.16),
  tailpipe: D(0, 0.37, -0.36),
  crankFront: D(0, 0, 0.22),
};
/** holographic drive wheel (bay-local): wheel centre and radius, rolls about X on the chassis-dyno roller */
export const WHEEL = { center: new THREE.Vector3(0, 0.48, -2.0), r: 0.33, halfWidth: 0.15 };
export const ROLLER = { center: new THREE.Vector3(0, 0.0, -2.0), r: 0.15, len: 0.7 };
