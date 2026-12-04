import * as THREE from 'three';
import { CritSpring3, smoothFactor } from './smoothSpring';

/**
 * Temporal smoothing layer for car-following camera shots (chase, carOrbit, heli…) on the circuit.
 *
 * The rig's pose is split into the car position C (passed through exactly — no translation lag)
 * and the camera / look-target offsets from it. Those offsets are
 *  1. pre-rotated about +Y by the heading change of the racing line over a look-ahead distance
 *     proportional to the car's actual progress rate (anticipation of the corner); the lead time
 *     equals the lag of the filters below plus ANTICIPATE seconds, so in a steady corner the camera
 *     is slightly ahead of the car instead of behind it;
 *  2. filtered by critically damped springs (exact closed form → frame-rate independent);
 *  3. the resulting view orientation is carried by the look-at's own rotation (predictor, no lag)
 *     and slerped toward the look-at orientation (ω = OMEGA_ROT) — removes residual vibration.
 * The layer is weighted by how much of the blended pose comes from smoothed car shots (0 → the rig's
 * pose is used untouched: fixed/path/orbit/trackside shots and every studio/lab shot are unchanged).
 * It SNAPS (no smoothing across) on hard cuts, scene builds, car discontinuities (seek/scrub, mode
 * change), long frame gaps and whenever its weight is 0.
 */
export const FOLLOW = {
  /** QA A/B switch (false = rig pose untouched, as before this layer existed) */
  enabled: true,
  OMEGA_POS: 8,
  OMEGA_TGT: 8,
  OMEGA_ROT: 30,
  ANTICIPATE: 0.1,
  MAX_LEAD: 40,
  MAX_TURN: 0.6,
  /** progress rate (m/s of timeline) where anticipation starts to fade / is fully off */
  ANTICIPATE_FADE: [110, 180] as [number, number],
  MAX_DT: 0.25,
};

const Y = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3();
const qd = new THREE.Quaternion();
/** frames kept for the progress-rate estimate (≥ RATE_WINDOW at 240 fps) */
const HIST = 64;
const RATE_WINDOW = 0.1;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface FollowInput {
  /** blended rig pose (modified in place when smoothing is active) */
  position: THREE.Vector3;
  target: THREE.Vector3;
  /** 0..1 share of smoothed car shots in the blended pose */
  weight: number;
  carPos: THREE.Vector3;
  /** car arc length on the circuit (null when the car is not on the racing line) */
  carS: number | null;
  /** heading of the racing line at arc length s */
  heading: ((s: number) => number) | null;
  /** timeline-time step (s) */
  dt: number;
  /** changes on every hard cut / scene build */
  cutVersion: number;
  /** changes on every car discontinuity */
  carJumps: number;
}

export class CameraFollower {
  private pos = new CritSpring3(FOLLOW.OMEGA_POS);
  private tgt = new CritSpring3(FOLLOW.OMEGA_TGT);
  private q = new THREE.Quaternion();
  private qValid = false;
  private lastCut = -1;
  private lastJumps = -1;
  private sRate = 0;
  private clock = 0;
  private histT = new Float64Array(HIST); private histS = new Float64Array(HIST); private histN = 0; private histHead = 0;
  private pushHist(t: number, s: number) {
    this.histHead = (this.histHead + 1) % HIST; this.histT[this.histHead] = t; this.histS[this.histHead] = s;
    this.histN = Math.min(HIST, this.histN + 1);
  }
  /** (s(now) − s(now − win)) / win, with s linearly interpolated between recorded frames */
  private rateOverWindow(win: number) {
    if (this.histN < 2) return 0;
    const h = this.histHead; const tNow = this.histT[h], sNow = this.histS[h]; const tA = tNow - win;
    for (let k = 1; k < this.histN; k++) {
      const i = (h - k + HIST) % HIST, j = (i + 1) % HIST;
      if (this.histT[i] <= tA) {
        const f = (tA - this.histT[i]) / Math.max(1e-9, this.histT[j] - this.histT[i]);
        return (sNow - (this.histS[i] + (this.histS[j] - this.histS[i]) * f)) / win;
      }
    }
    // history shorter than the window: average over what exists
    const o = (h - this.histN + 1 + HIST) % HIST; const span = tNow - this.histT[o];
    return span > 1e-6 ? (sNow - this.histS[o]) / span : 0;
  }
  private prevRelP = new THREE.Vector3();
  private prevRelT = new THREE.Vector3();
  private havePrev = false;
  private relP = new THREE.Vector3();
  private relT = new THREE.Vector3();
  /** active weight of the last update (read by orient) */
  weight = 0;
  private snapped = true;
  private cutFollowUp = false;
  private dt = 0;

  /** smooths `inp.position/target` in place; returns true when the layer is active */
  update(inp: FollowInput): boolean {
    const { dt } = inp; this.dt = dt;
    const carJump = inp.carJumps !== this.lastJumps || dt > FOLLOW.MAX_DT;
    const hardCut = inp.cutVersion !== this.lastCut || carJump;
    this.lastCut = inp.cutVersion; this.lastJumps = inp.carJumps;
    // progress rate along the line (m per timeline second) = Δs over a FIXED trailing window of
    // timeline time (not per frame), so the look-ahead is the same at any frame rate; it follows
    // time-lapse and slow-motion playback, not just the profile speed. A camera cut does not change
    // the car's progress, so only a car discontinuity clears the history (otherwise the anticipation
    // turn would ramp in over the first frames after every cut — a visible post-cut swing).
    if (carJump || inp.carS === null) { this.histN = 0; this.clock = 0; }
    if (inp.carS !== null && (dt > 0 || this.histN === 0)) {
      this.clock += dt; this.pushHist(this.clock, inp.carS);
    }
    this.sRate = this.rateOverWindow(RATE_WINDOW);

    const w = !FOLLOW.enabled || inp.carS === null || !inp.heading ? 0 : THREE.MathUtils.clamp(inp.weight, 0, 1);
    this.weight = w;
    this.relP.subVectors(inp.position, inp.carPos);
    this.relT.subVectors(inp.target, inp.carPos);
    if (w > 0 && inp.carS !== null && inp.heading) {
      const lag = 2 / FOLLOW.OMEGA_POS + FOLLOW.ANTICIPATE;
      const lead = THREE.MathUtils.clamp(this.sRate * lag, 0, FOLLOW.MAX_LEAD);
      // faded out above real racing speeds: in a 10× time-lapse the look-ahead sweeps through a
      // chicane in a few frames and the pre-rotation would swing the camera back and forth
      const fade = THREE.MathUtils.clamp((FOLLOW.ANTICIPATE_FADE[1] - Math.abs(this.sRate)) / (FOLLOW.ANTICIPATE_FADE[1] - FOLLOW.ANTICIPATE_FADE[0]), 0, 1);
      const dh = fade * THREE.MathUtils.clamp(wrapAngle(inp.heading(inp.carS + lead) - inp.heading(inp.carS)), -FOLLOW.MAX_TURN, FOLLOW.MAX_TURN);
      if (dh !== 0) { this.relP.applyAxisAngle(Y, dh); this.relT.applyAxisAngle(Y, dh); }
    }

    // a hard cut snaps; the frame after it snaps again carrying the new shot's own velocity, so the
    // filters start in step with the shot instead of easing out of rest (no post-cut drift)
    const reset = hardCut || w === 0 || this.cutFollowUp;
    this.cutFollowUp = hardCut;
    if (reset) {
      // keep the filters on the raw offsets; carry their velocity unless this is a real cut
      const keepVel = !hardCut && this.havePrev && dt > 0;
      const vP = keepVel ? tmp.subVectors(this.relP, this.prevRelP).divideScalar(dt) : tmp.set(0, 0, 0);
      this.pos.snap(this.relP.x, this.relP.y, this.relP.z, vP.x, vP.y, vP.z);
      const vT = keepVel ? tmp.subVectors(this.relT, this.prevRelT).divideScalar(dt) : tmp.set(0, 0, 0);
      this.tgt.snap(this.relT.x, this.relT.y, this.relT.z, vT.x, vT.y, vT.z);
    } else {
      this.pos.step(this.relP.x, this.relP.y, this.relP.z, dt);
      this.tgt.step(this.relT.x, this.relT.y, this.relT.z, dt);
    }
    this.prevRelP.copy(this.relP); this.prevRelT.copy(this.relT); this.havePrev = true;
    this.snapped = reset || hardCut;
    if (hardCut) this.qValid = false;
    if (w === 0) { this.qValid = false; return false; }
    const p = this.pos.x, t = this.tgt.x;
    inp.position.lerp(tmp.set(inp.carPos.x + p[0], inp.carPos.y + p[1], inp.carPos.z + p[2]), w);
    inp.target.lerp(tmp.set(inp.carPos.x + t[0], inp.carPos.y + t[1], inp.carPos.z + t[2]), w);
    return true;
  }

  /**
   * Rotation interpolation of the final view: `look` is the look-at orientation computed from the
   * smoothed pose (before hand-held shake); it is slerped from the previous orientation with a
   * frame-rate-independent factor. Returns the orientation to use.
   */
  orient(look: THREE.Quaternion): THREE.Quaternion {
    if (this.weight === 0 || this.snapped || !this.qValid || this.dt <= 0) {
      this.q.copy(look); this.lookPrev.copy(look); this.qValid = this.weight > 0; return this.q;
    }
    // predictor: carry the previous orientation by the look-at's own rotation since last frame
    // (no lag in steady turns), then slerp the residual away at a frame-rate-independent rate
    qd.copy(this.lookPrev).invert().premultiply(look); // look · lookPrev⁻¹ (world-frame increment)
    this.q.premultiply(qd).normalize();
    const a = 1 - this.weight * (1 - smoothFactor(FOLLOW.OMEGA_ROT, this.dt));
    this.q.slerp(look, a);
    this.lookPrev.copy(look);
    return this.q;
  }
  private lookPrev = new THREE.Quaternion();
}
