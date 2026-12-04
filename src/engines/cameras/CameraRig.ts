import * as THREE from 'three';
import { CameraFollower, FOLLOW, type FollowInput } from './smoothFollow';

/** World-space frame of the car, refreshed every frame by the vehicle rig. */
export interface CarFrame {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  forward: THREE.Vector3;
  up: THREE.Vector3;
  left: THREE.Vector3;
  scale: number;
  speed: number;
  /** arc length on the racing line while the car is in track mode, else null */
  s: number | null;
  /** incremented on every discontinuity of the car pose (seek/scrub, scene reset, mode change) */
  jumps: number;
}

export interface CamPose { position: THREE.Vector3; target: THREE.Vector3; fov: number; roll: number }
/**
 * A shot writes a camera pose for progress u. `follow` (set by the car-frame shot factories) marks
 * how the temporal smoothing layer treats it: 'smooth' = car-following shot filtered on the circuit
 * (chase/heli/carOrbit at > 3.5 m), 'rigid' = on-board camera bolted to the car (cockpit, T-cam,
 * wheel), undefined = world shot (fixed/path/orbit/trackside/dolly…) — rendered exactly as authored.
 */
export type Shot = ((u: number, out: CamPose, time: number) => void) & { follow?: 'smooth' | 'rigid' };

export const carFrame: CarFrame = {
  position: new THREE.Vector3(), quaternion: new THREE.Quaternion(),
  forward: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), left: new THREE.Vector3(1, 0, 0), scale: 1, speed: 0,
  s: null, jumps: 0,
};

const qA = new THREE.Quaternion();
const qI = new THREE.Quaternion();
/**
 * point between a and b on a path around `c`, in cylindrical coordinates about the vertical axis:
 * yaw angle interpolated along the shorter way, horizontal radius and height lerped. A 3-D great-circle
 * swing between near-opposite offsets can go over the car and look straight down (lookAt flip); this
 * one always stays at a sensible height and turns around the car horizontally.
 */
function slerpAround(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, k: number, out: THREE.Vector3) {
  const ax = a.x - c.x, az = a.z - c.z, bx = b.x - c.x, bz = b.z - c.z;
  const ha = Math.hypot(ax, az), hb = Math.hypot(bx, bz);
  if (ha < 1e-6 || hb < 1e-6) return out.lerpVectors(a, b, k);
  const ta = Math.atan2(ax, az); let dt = Math.atan2(bx, bz) - ta;
  dt = Math.atan2(Math.sin(dt), Math.cos(dt));
  const t = ta + dt * k, h = lerp(ha, hb, k);
  return out.set(c.x + Math.sin(t) * h, lerp(a.y - c.y, b.y - c.y, k) + c.y, c.z + Math.cos(t) * h);
}

const dA = new THREE.Vector3();
const dB = new THREE.Vector3();
/** view direction interpolated by rotation (bounded angular rate), target placed along it */
function slerpTarget(posB: THREE.Vector3, tgtB: THREE.Vector3, posA: THREE.Vector3, tgtA: THREE.Vector3, pos: THREE.Vector3, k: number, out: THREE.Vector3) {
  dB.subVectors(tgtB, posB); dA.subVectors(tgtA, posA);
  const lb = dB.length(), la = dA.length();
  if (la < 1e-6 || lb < 1e-6) return out.lerpVectors(tgtB, tgtA, k);
  dB.divideScalar(lb); dA.divideScalar(la);
  if (dB.dot(dA) < -0.999) return out.lerpVectors(tgtB, tgtA, k);
  qA.setFromUnitVectors(dB, dA); qI.identity().slerp(qA, k);
  return out.copy(dB).applyQuaternion(qI).multiplyScalar(lerp(lb, la, k)).add(pos);
}

const RIGID_DIST = 3.5;
const tagShot = (fn: Shot, follow: 'smooth' | 'rigid'): Shot => { fn.follow = follow; return fn; };

const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const smooth = (x: number) => x * x * (3 - 2 * x);
const lerp = THREE.MathUtils.lerp;

/** car-local point (x left, y up, z forward, metres in car scale) → world */
export function carLocal(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const s = carFrame.scale;
  return out.copy(carFrame.position)
    .addScaledVector(carFrame.left, x * s)
    .addScaledVector(carFrame.up, y * s)
    .addScaledVector(carFrame.forward, z * s);
}

type V3 = THREE.Vector3 | (() => THREE.Vector3);
const val = (v: V3) => (typeof v === 'function' ? v() : v);

// ------------------------------------------------------------------------------------------------
// Shot library
export const shots = {
  fixed(position: V3, target: V3, fov = 35, roll = 0): Shot {
    return (_u, o) => { o.position.copy(val(position)); o.target.copy(val(target)); o.fov = fov; o.roll = roll; };
  },

  /** orbit around a (possibly moving) centre; angles in radians, measured around +Y from +Z */
  orbit(opts: { center: V3; radius: number | [number, number]; height: number | [number, number]; from: number; to: number; fov?: number | [number, number]; lookY?: number; roll?: number; ease?: (u: number) => number }): Shot {
    const r = Array.isArray(opts.radius) ? opts.radius : [opts.radius, opts.radius];
    const h = Array.isArray(opts.height) ? opts.height : [opts.height, opts.height];
    const f = Array.isArray(opts.fov) ? opts.fov : [opts.fov ?? 35, opts.fov ?? 35];
    const ease = opts.ease ?? ((u: number) => u);
    return (u, o) => {
      const e = ease(u);
      const c = val(opts.center);
      const a = lerp(opts.from, opts.to, e);
      const rr = lerp(r[0], r[1], e);
      o.position.set(c.x + Math.sin(a) * rr, c.y + lerp(h[0], h[1], e), c.z + Math.cos(a) * rr);
      o.target.set(c.x, c.y + (opts.lookY ?? 0), c.z);
      o.fov = lerp(f[0], f[1], e); o.roll = opts.roll ?? 0;
    };
  },

  /** orbit expressed in the car frame (follows the car's yaw) */
  carOrbit(opts: { radius: number | [number, number]; height: number | [number, number]; from: number; to: number; fov?: number | [number, number]; look?: [number, number, number]; ease?: (u: number) => number }): Shot {
    const r = Array.isArray(opts.radius) ? opts.radius : [opts.radius, opts.radius];
    const h = Array.isArray(opts.height) ? opts.height : [opts.height, opts.height];
    const f = Array.isArray(opts.fov) ? opts.fov : [opts.fov ?? 35, opts.fov ?? 35];
    const look = opts.look ?? [0, 0.5, 0];
    const ease = opts.ease ?? ((u: number) => u);
    return tagShot((u, o) => {
      const e = ease(u);
      const a = lerp(opts.from, opts.to, e), rr = lerp(r[0], r[1], e);
      carLocal(Math.sin(a) * rr, lerp(h[0], h[1], e), Math.cos(a) * rr, o.position);
      carLocal(look[0], look[1], look[2], o.target);
      o.fov = lerp(f[0], f[1], e); o.roll = 0;
    }, Math.min(r[0], r[1]) < RIGID_DIST ? 'rigid' : 'smooth');
  },

  /** Catmull-Rom path; points in world space or car-local space */
  path(opts: { points: THREE.Vector3[]; targets: THREE.Vector3[]; local?: boolean; fov?: number | [number, number]; roll?: number | [number, number]; ease?: (u: number) => number }): Shot {
    const pc = new THREE.CatmullRomCurve3(opts.points, false, 'centripetal');
    const tc = opts.targets.length > 1 ? new THREE.CatmullRomCurve3(opts.targets, false, 'centripetal') : null;
    const f = Array.isArray(opts.fov) ? opts.fov : [opts.fov ?? 35, opts.fov ?? 35];
    const rl = Array.isArray(opts.roll) ? opts.roll : [opts.roll ?? 0, opts.roll ?? 0];
    const ease = opts.ease ?? ((u: number) => u);
    return (u, o) => {
      const e = THREE.MathUtils.clamp(ease(u), 0, 1);
      pc.getPoint(e, tmp);
      if (tc) tc.getPoint(e, tmp2); else tmp2.copy(opts.targets[0]);
      if (opts.local) { carLocal(tmp.x, tmp.y, tmp.z, o.position); carLocal(tmp2.x, tmp2.y, tmp2.z, o.target); }
      else { o.position.copy(tmp); o.target.copy(tmp2); }
      o.fov = lerp(f[0], f[1], e); o.roll = lerp(rl[0], rl[1], e);
    };
  },

  /** rigid chase camera in the car frame */
  chase(offset: [number, number, number], look: [number, number, number] = [0, 0.6, 6], fov = 40, drift: [number, number, number] = [0, 0, 0]): Shot {
    const near = Math.min(Math.hypot(...offset), Math.hypot(offset[0] + drift[0], offset[1] + drift[1], offset[2] + drift[2]));
    return tagShot((u, o) => {
      carLocal(offset[0] + drift[0] * u, offset[1] + drift[1] * u, offset[2] + drift[2] * u, o.position);
      carLocal(look[0], look[1], look[2], o.target);
      o.fov = fov; o.roll = 0;
    }, near < RIGID_DIST ? 'rigid' : 'smooth');
  },

  /** fixed broadcast camera that pans to follow the car */
  trackside(position: V3, fov: number | [number, number] = 28, lookOffset: [number, number, number] = [0, 0.5, 0]): Shot {
    const f = Array.isArray(fov) ? fov : [fov, fov];
    return (u, o) => {
      o.position.copy(val(position));
      carLocal(lookOffset[0], lookOffset[1], lookOffset[2], o.target);
      o.fov = lerp(f[0], f[1], u); o.roll = 0;
    };
  },

  /** dolly zoom (Vertigo): keeps the subject width constant while distance changes */
  dollyZoom(opts: { center: V3; dir: THREE.Vector3; dist: [number, number]; fovStart: number; height?: number }): Shot {
    const k = opts.dist[0] * Math.tan(THREE.MathUtils.degToRad(opts.fovStart) / 2);
    return (u, o) => {
      const e = smooth(u);
      const d = lerp(opts.dist[0], opts.dist[1], e);
      const c = val(opts.center);
      o.position.copy(c).addScaledVector(opts.dir, d); o.position.y += opts.height ?? 0;
      o.target.copy(c);
      o.fov = THREE.MathUtils.radToDeg(2 * Math.atan(k / d)); o.roll = 0;
    };
  },

  cockpit(fov = 62): Shot { return shots.chase([0, 1.0, -0.05], [0, 0.92, 14], fov); },
  tcam(fov = 52): Shot { return shots.chase([0, 1.36, -0.72], [0, 0.9, 16], fov); },
  wheel(which: 'FL' | 'FR' | 'RL' | 'RR', fov = 38): Shot {
    const x = which[1] === 'L' ? 1.55 : -1.55, z = which[0] === 'F' ? 2.6 : -2.4;
    return shots.chase([x, 0.22, z], [x * 0.45, 0.32, which[0] === 'F' ? 1.7 : -1.7], fov);
  },
  heli(height = 38, back = 30, side = 18, fov = 30): Shot { return shots.chase([side, height, -back], [0, 0, 12], fov); },
};

// ------------------------------------------------------------------------------------------------
export class CameraRig {
  current: Shot = shots.fixed(new THREE.Vector3(0, 2, 8), new THREE.Vector3(0, 0.6, 0));
  previous: Shot | null = null;
  /** progress of the current shot (animated by the director) */
  u = 0;
  uPrev = 0;
  /** 0 → previous shot, 1 → current shot */
  blend = 1;
  shake = 0;
  /** subtle hand-held breathing amplitude (m) */
  breathe = 0.0;
  private a: CamPose = { position: new THREE.Vector3(), target: new THREE.Vector3(), fov: 35, roll: 0 };
  private b: CamPose = { position: new THREE.Vector3(), target: new THREE.Vector3(), fov: 35, roll: 0 };
  readonly pose: CamPose = { position: new THREE.Vector3(), target: new THREE.Vector3(), fov: 35, roll: 0 };
  /** incremented on every hard cut and reset: the smoothing layer never filters across it */
  cutVersion = 0;
  readonly follower = new CameraFollower();
  private followIn: FollowInput = { position: this.pose.position, target: this.pose.target, weight: 0, carPos: carFrame.position, carS: null, heading: null, dt: 0, cutVersion: 0, carJumps: 0 };

  cut(shot: Shot) { this.previous = null; this.current = shot; this.u = 0; this.blend = 1; this.cutVersion++; }
  blendTo(shot: Shot) { this.previous = this.current; this.uPrev = this.u; this.current = shot; this.u = 0; this.blend = 0; }
  reset() { this.previous = null; this.u = 0; this.blend = 1; this.shake = 0; this.breathe = 0; this.cutVersion++; }

  /**
   * @param dt timeline-time step (0 when paused) for the temporal smoothing layer
   * @param heading heading of the racing line at s (for corner anticipation); omit off-circuit
   */
  apply(camera: THREE.PerspectiveCamera, time: number, dt = 0, heading: ((s: number) => number) | null = null) {
    this.current(this.u, this.a, time);
    const p = this.pose;
    const sm = (s: Shot | null) => (s?.follow === 'smooth' ? 1 : 0);
    let weight = sm(this.current);
    if (this.previous && this.blend < 1) {
      this.previous(this.uPrev, this.b, time);
      const k = smooth(THREE.MathUtils.clamp(this.blend, 0, 1));
      if (FOLLOW.enabled && this.previous.follow && this.current.follow && carFrame.s !== null) {
        // car-frame → car-frame on the circuit: swing around the car (direction slerp, distance
        // lerp) instead of a straight line that can pass next to the target and whip the view
        slerpAround(this.b.position, this.a.position, carFrame.position, k, p.position);
        p.target.lerpVectors(this.b.target, this.a.target, k);
      } else {
        p.position.lerpVectors(this.b.position, this.a.position, k);
        // interpolate the VIEW DIRECTION (rotation), not the target point: with lerped position and
        // target the camera can pass next to / right above its target mid-blend (car → world shot,
        // aerial → follow shot) and the view whips or flips; a direction slerp has a bounded angular rate
        if (FOLLOW.enabled) slerpTarget(this.b.position, this.b.target, this.a.position, this.a.target, p.position, k, p.target);
        else p.target.lerpVectors(this.b.target, this.a.target, k);
      }
      p.fov = lerp(this.b.fov, this.a.fov, k);
      p.roll = lerp(this.b.roll, this.a.roll, k);
      weight = lerp(sm(this.previous), weight, k);
    } else {
      p.position.copy(this.a.position); p.target.copy(this.a.target); p.fov = this.a.fov; p.roll = this.a.roll;
      if (this.previous && this.blend >= 1) this.previous = null;
    }
    // temporal smoothing of car-following shots on the circuit (no-op for every other shot)
    const f = this.followIn;
    f.weight = weight; f.carS = carFrame.s; f.heading = heading; f.dt = dt; f.cutVersion = this.cutVersion; f.carJumps = carFrame.jumps;
    const smoothing = this.follower.update(f);
    if (smoothing) {
      // orientation: look-at of the smoothed pose, slerped (rotation interpolation); hand-held
      // breathing/shake are then added exactly as before (translation + re-aim at the target)
      camera.position.copy(p.position);
      camera.up.set(0, 1, 0);
      camera.lookAt(p.target);
      if (p.roll) camera.rotateZ(p.roll);
      const q = this.follower.orient(camera.quaternion);
      const d0 = tmp.subVectors(p.target, p.position).normalize();
      this.offsetCamera(camera, time);
      const d1 = tmp2.subVectors(p.target, camera.position).normalize();
      camera.quaternion.setFromUnitVectors(d0, d1).multiply(q);
      if (Math.abs(camera.fov - p.fov) > 1e-3) { camera.fov = p.fov; camera.updateProjectionMatrix(); }
      return;
    }
    camera.position.copy(p.position);
    this.offsetCamera(camera, time);
    camera.up.set(0, 1, 0);
    camera.lookAt(p.target);
    if (p.roll) camera.rotateZ(p.roll);
    if (Math.abs(camera.fov - p.fov) > 1e-3) { camera.fov = p.fov; camera.updateProjectionMatrix(); }
  }

  /** hand-held breathing and shake (translation only; the caller re-aims) */
  private offsetCamera(camera: THREE.PerspectiveCamera, time: number) {
    if (this.breathe > 0) {
      camera.position.x += Math.sin(time * 0.37) * this.breathe;
      camera.position.y += Math.sin(time * 0.53 + 1.3) * this.breathe * 0.6;
    }
    if (this.shake > 0) {
      const s = this.shake;
      camera.position.x += (Math.sin(time * 41.0) + Math.sin(time * 67.3)) * 0.004 * s;
      camera.position.y += (Math.sin(time * 53.1) + Math.sin(time * 91.7)) * 0.004 * s;
    }
  }
}

export const cameraRig = new CameraRig();
