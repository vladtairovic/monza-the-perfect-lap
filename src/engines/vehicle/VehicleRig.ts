import * as THREE from 'three';
import type { CarState } from '@/core/stage';
import { carFrame } from '@/engines/cameras/CameraRig';
import { CritSpring } from '@/engines/cameras/smoothSpring';
import type { TrackLine, TrackSample } from '@/engines/track/TrackLine';
import { createHoloMaterial, createHoloUniforms, injectReconstruction, type HoloUniforms } from '@/engines/holograms/holoMaterial';

/** Rig description written by tools/assets/process-car.mjs (public/models/sf26.rig.json). */
export interface RigJson {
  wheelbase: number; trackFront: number; trackRear: number;
  wheels: Record<'FL' | 'FR' | 'RL' | 'RR', { centre: number[]; radius: number; width: number; steers: boolean; node: string; mountNode: string }>;
  steeringWheel: { centre: number[]; axis: number[]; node: string };
  parts: Record<string, { centre: number[]; triangles: number }>;
}

type WheelKey = 'FL' | 'FR' | 'RL' | 'RR';
const WHEELS: WheelKey[] = ['FL', 'FR', 'RL', 'RR'];

/** Exploded-view displacement per part (car frame, metres at explode = 1). */
const EXPLODE: Record<string, [number, number, number]> = {
  front_wing: [0, -0.05, 1.25], nose: [0, 0.12, 0.7], rear_wing: [0, 0.75, -1.0], floor: [0, -0.55, 0],
  halo: [0, 0.8, 0.1], steering_wheel: [0, 1.05, 0.55], suspension_front: [0, 0.32, 0.35], suspension_rear: [0, 0.32, -0.35], body: [0, 0, 0],
};

/** Second-order critically damped follower (smooth, no overshoot). */
class Spring {
  x = 0; v = 0;
  constructor(public omega: number) {}
  step(target: number, dt: number) {
    const w = this.omega; const f = 1 + 2 * dt * w; const oo = w * w; const hoo = dt * oo; const hhoo = dt * hoo;
    const det = 1 / (f + hhoo);
    const dx = (f * this.x + dt * this.v + hhoo * target) * det;
    this.v = (this.v + hoo * (target - this.x)) * det;
    this.x = dx;
    return this.x;
  }
  reset(x = 0) { this.x = x; this.v = 0; }
}

export class VehicleRig {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly holo: HoloUniforms = createHoloUniforms();
  readonly holoMaterial: THREE.ShaderMaterial;
  private body: THREE.Object3D;
  private bodyHome = new THREE.Vector3();
  private steer: Partial<Record<WheelKey, THREE.Object3D>> = {};
  private mounts: Partial<Record<WheelKey, THREE.Object3D>> = {};
  private mountHome: Partial<Record<WheelKey, THREE.Vector3>> = {};
  private wheel: Partial<Record<WheelKey, THREE.Object3D>> = {};
  private steeringWheel?: THREE.Object3D;
  private swAxis = new THREE.Vector3(0, 0, 1);
  private parts: Record<string, { node: THREE.Object3D; home: THREE.Vector3 }> = {};
  private solidMeshes: THREE.Mesh[] = [];
  private holoMeshes: THREE.Mesh[] = [];
  private discMats: THREE.MeshStandardMaterial[] = [];
  private rearLightMats: THREE.MeshStandardMaterial[] = [];
  private glowMats: THREE.MeshStandardMaterial[] = [];
  private springs = { pitch: new Spring(9), roll: new Spring(9), heave: new Spring(7), steerL: new Spring(8), steerR: new Spring(8) };
  /** whole-car attitude in track mode (frame-rate independent, see smoothSpring.ts) */
  private attitude = { pitch: new CritSpring(7), roll: new CritSpring(7) };
  private spinAngle = 0;
  private sample: TrackSample = { position: new THREE.Vector3(), forward: new THREE.Vector3(), left: new THREE.Vector3(), kappa: 0, slope: 0, edgeLeft: 0, edgeRight: 0 };
  private euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private tmpN = new THREE.Vector3();
  private tmpP = new THREE.Vector3();
  readonly wheelRadius: number;
  /** true while the line is within kerb range at an apex (read by audio) */
  onKerb = false;
  steerAngle = 0;

  constructor(gltfScene: THREE.Object3D, readonly rig: RigJson) {
    this.model = gltfScene;
    this.root.name = 'VehicleRig';
    this.root.add(this.model);
    this.wheelRadius = rig.wheels.FL.radius;
    this.holoMaterial = createHoloMaterial(this.holo);

    const find = (name: string) => this.model.getObjectByName(name);
    this.body = find('body_sprung') ?? this.model;
    this.bodyHome.copy(this.body.position);
    for (const k of WHEELS) {
      const m = find(rig.wheels[k].mountNode);
      const w = find(rig.wheels[k].node);
      if (m) { this.mounts[k] = m; this.mountHome[k] = m.position.clone(); if (rig.wheels[k].steers) this.steer[k] = m; }
      if (w) { this.wheel[k] = w; this.setupAxle(k, w); }
    }
    this.steeringWheel = find(rig.steeringWheel.node);
    this.swAxis.fromArray(rig.steeringWheel.axis).normalize();
    for (const name of Object.keys(rig.parts)) {
      const n = find(name);
      if (n) this.parts[name] = { node: n, home: n.position.clone() };
    }

    // materials + hologram twins
    const seen = new Set<THREE.Material>();
    const meshes: THREE.Mesh[] = [];
    this.model.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    for (const mesh of meshes) {
      mesh.castShadow = true; mesh.receiveShadow = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) if (!seen.has(mat)) { seen.add(mat); this.upgradeMaterial(mat as THREE.MeshStandardMaterial); injectReconstruction(mat, this.holo); }
      this.solidMeshes.push(mesh);
      const twin = new THREE.Mesh(mesh.geometry, this.holoMaterial);
      twin.name = mesh.name + '_holo'; twin.renderOrder = 2; twin.frustumCulled = mesh.frustumCulled; twin.visible = false;
      twin.castShadow = false; twin.receiveShadow = false;
      mesh.add(twin);
      this.holoMeshes.push(twin);
    }
    this.buildClearance();
  }

  /** PBR upgrades by material name (the supplied GLB uses specular-only materials). */
  private upgradeMaterial(m: THREE.MeshStandardMaterial) {
    const name = (m.name || '').toLowerCase();
    const p = m as THREE.MeshPhysicalMaterial;
    m.envMapIntensity = 1.0;
    if (name.includes('paints')) {
      if (p.isMeshPhysicalMaterial) { p.clearcoat = 1; p.clearcoatRoughness = 0.06; }
      m.roughness = 0.36; m.metalness = 0.0; m.envMapIntensity = 1.25;
    } else if (name.includes('carbon')) {
      if (p.isMeshPhysicalMaterial) { p.clearcoat = 0.75; p.clearcoatRoughness = 0.12; }
      m.roughness = 0.42; m.metalness = 0.15; m.envMapIntensity = 1.1;
    } else if (name.includes('decal') || name.includes('numbers') || name.includes('cinture')) {
      m.alphaTest = 0.4; m.transparent = false; m.roughness = 0.4;
      m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
      if (p.isMeshPhysicalMaterial) { p.clearcoat = 0.8; p.clearcoatRoughness = 0.08; }
    } else if (name.includes('glass')) {
      m.transparent = true; m.opacity = 0.35; m.roughness = 0.04; m.depthWrite = false;
    } else if (name.includes('tyre')) {
      m.roughness = 0.88; m.metalness = 0; m.envMapIntensity = 0.45;
      if (p.isMeshPhysicalMaterial) p.specularIntensity = 0.25;
    } else if (name.includes('wheel_hub')) {
      m.roughness = 0.32; m.metalness = 0.75;
    } else if (name.includes('chrome')) {
      m.roughness = 0.14; m.metalness = 1;
    } else if (name.includes('disc')) {
      m.roughness = 0.55; m.metalness = 0.4; m.emissive = new THREE.Color('#ff4a12'); m.emissiveIntensity = 0;
      this.discMats.push(m);
    } else if (name.includes('rear_light')) {
      m.emissive = new THREE.Color('#ff1a2e'); m.emissiveIntensity = 0.0;
      this.rearLightMats.push(m);
    } else if (/clearled|clared|kers_|lcd|mirrorlight/.test(name)) {
      m.emissive = new THREE.Color(name.includes('red') || name.includes('clared') ? '#ff3344' : name.includes('blue') ? '#ff2a1a' : name.includes('green') ? '#33ff88' : '#ffffff');
      m.emissiveMap = m.map; m.emissiveIntensity = 0.0;
      this.glowMats.push(m);
    } else {
      m.roughness = Math.min(m.roughness, 0.55);
    }
    m.needsUpdate = true;
  }

  private lastS: number | null = null;

  /**
   * Centres every spinning part (tyre, sidewalls, rim, disc) exactly on the axle. In the supplied
   * model the rim and the inner sidewall sit a few millimetres off the tread's axis; spun about the
   * common pivot they shift against the tyre ("the tyre comes off the rim"). Each mesh is translated
   * in its own wheel plane (y, z) so the centre of its outer ring lies on the spin axis.
   */
  private axle: Partial<Record<WheelKey, THREE.Vector3>> = {};

  /**
   * Real axle of a wheel = smallest-variance axis (PCA) of its tyre vertices, through their centroid.
   * The model's front wheels carry 2° of camber: spinning them about the car's X axis made the tyre
   * sway ±12 mm every revolution (the "loose wheel" effect). The geometry is re-centred on the true
   * centre and the node spins about the true axle, so the wheel turns without any wobble.
   */
  private setupAxle(k: WheelKey, wheel: THREE.Object3D) {
    const meshes: THREE.Mesh[] = [];
    wheel.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !m.name.endsWith('_holo')) meshes.push(m); });
    const P: number[] = [];
    for (const m of meshes) {
      const pos = m.geometry.attributes.position as THREE.BufferAttribute;
      let rmax = 0; for (let i = 0; i < pos.count; i++) rmax = Math.max(rmax, Math.hypot(pos.getY(i), pos.getZ(i)));
      if (rmax < this.rig.wheels[k].radius * 0.97) continue; // tyre (tread + outer sidewall) only
      for (let i = 0; i < pos.count; i++) P.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    const n = P.length / 3; if (n < 50) { this.axle[k] = new THREE.Vector3(1, 0, 0); return; }
    const c = [0, 0, 0]; for (let i = 0; i < P.length; i += 3) for (let a = 0; a < 3; a++) c[a] += P[i + a] / n;
    const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < P.length; i += 3) { const d = [P[i] - c[0], P[i + 1] - c[1], P[i + 2] - c[2]]; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += (d[a] * d[b]) / n; }
    const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], A = C.map((r) => [...r]);
    for (let sw = 0; sw < 60; sw++) for (let p = 0; p < 2; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(A[p][q]) < 1e-15) continue;
      const th = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]); const cs = Math.cos(th), sn = Math.sin(th);
      for (let r = 0; r < 3; r++) { const x = A[r][p], y = A[r][q]; A[r][p] = cs * x - sn * y; A[r][q] = sn * x + cs * y; }
      for (let r = 0; r < 3; r++) { const x = A[p][r], y = A[q][r]; A[p][r] = cs * x - sn * y; A[q][r] = sn * x + cs * y; }
      for (let r = 0; r < 3; r++) { const x = V[r][p], y = V[r][q]; V[r][p] = cs * x - sn * y; V[r][q] = sn * x + cs * y; }
    }
    const ev = [A[0][0], A[1][1], A[2][2]]; const i = ev.indexOf(Math.min(...ev));
    const axis = new THREE.Vector3(V[0][i], V[1][i], V[2][i]).normalize(); if (axis.x < 0) axis.negate();
    for (const m of meshes) m.geometry.translate(-c[0], -c[1], -c[2]);
    wheel.position.set(c[0], c[1], c[2]);
    this.axle[k] = axis;
  }

  /** inboard intrusion (m) of each front wheel assembly vs steering angle, precomputed from its vertices */
  private clearanceTable: Partial<Record<WheelKey, Float32Array>> = {};
  private static readonly CLR_MIN = -0.5;
  private static readonly CLR_STEP = 0.005;

  /**
   * For each front wheel, sample the vertices of the whole assembly (tyre, rim, hub, disc, upright)
   * in the steering-mount frame and tabulate, for δ ∈ [−0.5, 0.5] rad, how far its innermost point
   * moves inboard compared with δ = 0. Pushing the wheel out by that amount keeps it outside the
   * space it occupied when straight — where, by construction of the model, it does not touch the
   * suspension.
   */
  private buildClearance() {
    // chassis points (bodywork + suspension arms) in the rig frame, near the front wheels only
    this.root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const chassis: number[] = [];
    const v = new THREE.Vector3();
    this.body.traverse((o) => {
      const mesh = o as THREE.Mesh; if (!mesh.isMesh || mesh.name.endsWith('_holo')) return;
      const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
      const mtx = new THREE.Matrix4().multiplyMatrices(rootInv, mesh.matrixWorld);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mtx);
        for (const k of ['FL', 'FR'] as WheelKey[]) {
          const h = this.mountHome[k]; if (h && Math.hypot(v.x - h.x, v.y - h.y, v.z - h.z) < 0.62) { chassis.push(v.x, v.y, v.z); break; }
        }
      }
    });
    const n = Math.round((2 * -VehicleRig.CLR_MIN) / VehicleRig.CLR_STEP) + 1;
    for (const k of ['FL', 'FR'] as WheelKey[]) {
      const h = this.mountHome[k]; if (!h) continue;
      const side = Math.sign(h.x);
      const R = this.rig.wheels[k].radius, HW = this.rig.wheels[k].width / 2;
      const kp = -side * (HW + 0.03);
      // Only points that can ever fall inside the wheel cylinder matter: for |δ| ≤ 0.5 and s ≤ 0.15 the
      // cylinder centre stays within `reach` of the mount (xz), and a point inside it is closer than
      // √(HW² + R²) to that centre (and |py| < R). Every other point always contributes 0 to `worst`,
      // so dropping it up front leaves the table bit-for-bit identical (startup: ~3 s → a few ms).
      const reach = Math.hypot(Math.abs(kp) * (1 - Math.cos(0.5)) + 0.152, Math.abs(kp) * Math.sin(0.5)) + Math.hypot(HW, R) + 1e-3;
      const near: number[] = [];
      for (let i = 0; i < chassis.length; i += 3) {
        if (Math.abs(chassis[i + 1] - h.y) < R && Math.hypot(chassis[i] - h.x, chassis[i + 2] - h.z) < reach) near.push(chassis[i], chassis[i + 1], chassis[i + 2]);
      }
      const pts = Float64Array.from(near);
      // deepest penetration of chassis points into the wheel cylinder for steer δ and outward shift s
      // `stopAbove`: the search below only asks whether the depth exceeds `allowed`, so the scan can stop at
      // the first point that does (same answer, far fewer points visited)
      const depth = (d: number, s: number, stopAbove = Infinity) => {
        const cx = h.x + (kp - kp * Math.cos(d)) + side * s, cz = h.z + kp * Math.sin(d);
        const c = Math.cos(d), sn = Math.sin(d);
        let worst = 0;
        for (let i = 0; i < pts.length; i += 3) {
          const px = pts[i] - cx, py = pts[i + 1] - h.y, pz = pts[i + 2] - cz;
          const qx = px * c - pz * sn, qz = px * sn + pz * c; // R_y(−δ)
          const ax = HW - Math.abs(qx), ar = R - Math.hypot(py, qz);
          if (ax > 0 && ar > 0) { worst = Math.max(worst, Math.min(ax, ar)); if (worst > stopAbove) return worst; }
        }
        return worst;
      };
      const allowed = depth(0, 0) + 0.0005; // the model's own straight-ahead contact is the reference
      const tab = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const d = VehicleRig.CLR_MIN + i * VehicleRig.CLR_STEP;
        let s = 0; while (s < 0.15 && depth(d, s, allowed) > allowed) s += 0.001;
        tab[i] = s;
      }
      // monotone away from δ = 0 and lightly smoothed: the shift varies continuously with the angle
      const c0 = Math.round(-VehicleRig.CLR_MIN / VehicleRig.CLR_STEP);
      for (let i = c0 + 1; i < n; i++) tab[i] = Math.max(tab[i], tab[i - 1]);
      for (let i = c0 - 1; i >= 0; i--) tab[i] = Math.max(tab[i], tab[i + 1]);
      const sm = Float32Array.from(tab);
      for (let i = 1; i < n - 1; i++) sm[i] = Math.max(tab[i], (tab[i - 1] + tab[i] + tab[i + 1]) / 3);
      this.clearanceTable[k] = sm;
    }
  }

  private steerClearance(k: WheelKey, delta: number) {
    const tab = this.clearanceTable[k]; if (!tab) return 0;
    const f = (THREE.MathUtils.clamp(delta, VehicleRig.CLR_MIN, -VehicleRig.CLR_MIN) - VehicleRig.CLR_MIN) / VehicleRig.CLR_STEP;
    const i = Math.min(tab.length - 2, Math.floor(f)); const t = f - i;
    return tab[i] + (tab[i + 1] - tab[i]) * t;
  }

  /**
   * Anti-strobe wheel spin. Real ω = v/r reaches ~230 rad/s (≈ 4 rad per frame at 60 fps): the
   * spokes/lettering then jump to arbitrary positions every frame (wagon-wheel effect) and the wheel
   * seems to tremble or turn backwards. Like film, rotation is shown exactly while the eye can follow
   * it and capped at ~0.42 rad/frame beyond that, always in the true direction.
   */
  private visualSpinStep(dphi: number, dt: number) {
    // 0.17 rad ≈ 10°/frame: far below half the spoke spacing (~36°/2), so spokes and lettering are
    // always seen turning forward with the tyre — never slipping or turning backwards
    const cap = 0.17 * Math.max(0.25, Math.min(2, dt * 60));
    return Math.abs(dphi) <= cap ? dphi : Math.sign(dphi) * cap;
  }

  /**
   * Discontinuity of the lap position (seek/scrub, scene reset, timeline jump). The progress per
   * frame is compared with the previous frame's, scaled by the frame time, so time-lapse playback
   * (10+ m per frame), slow motion and rate changes up to 4× between frames are continuous, while a
   * seek of a fraction of a second is not.
   */
  private lastDs = NaN;
  private lastDt = 0;
  private isJump(s: number, speed: number, dt: number) {
    if (this.lastS === null) { this.lastDs = NaN; this.lastDt = dt; return true; }
    const ds = s - this.lastS;
    const pred = Number.isFinite(this.lastDs) && this.lastDt > 0 ? (this.lastDs * dt) / this.lastDt : NaN;
    const jump = Number.isFinite(pred)
      ? Math.abs(ds - pred) > Math.max(8, 3 * Math.abs(pred))
      : Math.abs(ds) > Math.max(25, 6 * Math.abs(speed) * dt);
    this.lastDs = jump ? NaN : ds; this.lastDt = dt;
    return jump;
  }

  resetDynamics() {
    this.lastS = null;
    this.attitude.pitch.snap(0); this.attitude.roll.snap(0);
    Object.values(this.springs).forEach((s) => s.reset());
    this.spinAngle = 0;
  }

  /**
   * Per-frame update.
   * Visual physics only (not the scientific model): pose follows the racing line and the motion
   * profile; steering = kinematic bicycle + Ackermann; spin ω = v / r; pitch/roll/heave from
   * accelerations through stiff critically damped springs (F1-like small travel).
   */
  update(dt: number, time: number, car: CarState, track: TrackLine | null) {
    const dtReal = dt;
    dt = Math.min(dt, 1 / 20);
    this.root.visible = car.visible;
    const L = this.rig.wheelbase;
    let kappaAhead = 0;

    if (car.mode === 'track' && track) {
      // Pose = pure function of s on the C² arc-length spline (TrackLine): position, yaw from the
      // unit tangent, pitch from the smoothed elevation slope — no per-frame state, so deterministic
      // stepping, seeks and any frame rate land on the exact same pose.
      const sm = track.sample(car.s, car.lateral, this.sample);
      this.root.position.copy(sm.position);
      const yaw = Math.atan2(sm.forward.x, sm.forward.z);
      const pitchRoad = -Math.atan(sm.slope);
      // small whole-car attitude from the accelerations (≤ 0.35°), exact critically damped springs;
      // snapped on any discontinuity of s (scene change, seek/scrub, lap wrap by more than a frame)
      const jump = this.isJump(car.s, car.speed, dtReal);
      const pitchT = THREE.MathUtils.clamp(-car.ax * 1.6e-4, -0.006, 0.006);
      const rollT = THREE.MathUtils.clamp(car.speed * car.speed * sm.kappa * 1.6e-4, -0.006, 0.006);
      let pDyn: number, rDyn: number;
      if (jump) { pDyn = this.attitude.pitch.snap(pitchT); rDyn = this.attitude.roll.snap(rollT); carFrame.jumps++; }
      else if (car.freeze) { pDyn = this.attitude.pitch.x; rDyn = this.attitude.roll.x; }
      else { pDyn = this.attitude.pitch.step(pitchT, dt); rDyn = this.attitude.roll.step(rollT, dt); }
      this.euler.set(pitchRoad + pDyn, yaw, rDyn, 'YXZ');
      this.root.quaternion.setFromEuler(this.euler);
      // curvature averaged over a 10 m look-ahead window: the 2 m line data is noisy and made the
      // steered wheels rock left/right on straights and long bends
      let ks = 0; for (let k = 0; k < 6; k++) ks += track.kappa(car.s + 1 + k * 2); kappaAhead = ks / 6;
      // understeer: at speed the tyres run a slip angle, so the driver steers more than the
      // geometric angle (≈ 1.2° per g of lateral acceleration) — this is what makes the lock visible
      // dead zone on straights (R > 1.5 km): no steering, no sign noise
      if (Math.abs(kappaAhead) < 1 / 1500) kappaAhead = 0;
      const ayG = Math.min(5, (car.speed * car.speed * Math.abs(kappaAhead)) / 9.81);
      if (Math.abs(kappaAhead) > 1e-4) kappaAhead = Math.sign(kappaAhead) * Math.tan(Math.atan(L * Math.abs(kappaAhead)) + THREE.MathUtils.degToRad(1.2) * ayG) / L;
      // rolling without slip: Δφ = Δs / r (wrapped lap distance handled by the delta)
      const ds = this.lastS === null ? 0 : car.s - this.lastS;
      this.lastS = car.s;
      this.spinAngle += this.visualSpinStep(Math.abs(ds) < 50 ? ds / this.wheelRadius : 0, dt);
      const nearEdge = Math.min(sm.edgeLeft, sm.edgeRight) < 1.4;
      this.onKerb = nearEdge && Math.abs(sm.kappa) > 1 / 90 && car.speed > 15;
    } else {
      this.root.position.copy(car.position);
      this.euler.set(car.pitch, car.yaw, car.roll, 'YXZ');
      this.root.quaternion.setFromEuler(this.euler);
      if (this.lastS !== null) carFrame.jumps++; // leaving track mode: the camera must not smooth across it
      this.lastS = null;
      this.spinAngle += this.visualSpinStep((car.speed * dt) / this.wheelRadius, dt);
      this.onKerb = false;
    }
    this.root.scale.setScalar(car.scale);

    // steering (Ackermann): inner wheel steers more than the outer one
    let dL = 0, dR = 0;
    const ack = (R: number, sgn: number) => {
      const t = this.rig.trackFront;
      const inner = Math.atan(L / Math.max(R - t / 2, L * 0.6)), outer = Math.atan(L / (R + t / 2));
      dL = sgn > 0 ? inner : -outer; dR = sgn > 0 ? outer : -inner;
    };
    if (car.mode === 'track' && Math.abs(kappaAhead) > 1e-5) ack(1 / Math.abs(kappaAhead), Math.sign(kappaAhead));
    else if (car.mode !== 'track' && Math.abs(car.steer) > 1e-5) ack(L / Math.tan(Math.abs(car.steer)), Math.sign(car.steer));
    const clampS = (x: number) => THREE.MathUtils.clamp(x, -0.42, 0.42);
    const sl = car.freeze ? this.springs.steerL.x : this.springs.steerL.step(clampS(dL), dt);
    const sr = car.freeze ? this.springs.steerR.x : this.springs.steerR.step(clampS(dR), dt);
    if (this.steer.FL) this.steer.FL.rotation.y = sl;
    if (this.steer.FR) this.steer.FR.rotation.y = sr;
    this.steerAngle = (sl + sr) / 2;
    if (this.steeringWheel) {
      // steering ratio ≈ 11:1, rotation about the column axis
      this.steeringWheel.quaternion.setFromAxisAngle(this.swAxis, THREE.MathUtils.clamp(-this.steerAngle * 11, -2.4, 2.4));
    }

    // wheel spin about the axle (+X): forward rolling is positive rotation about +X
    const phi = this.spinAngle + car.spin;
    // each wheel spins about its own real axle (front wheels have 2° camber in the model)
    for (const k of WHEELS) { const w = this.wheel[k], a = this.axle[k]; if (w && a) w.quaternion.setFromAxisAngle(a, phi); }

    // suspension (sprung mass relative to the wheels)
    if (!car.freeze) {
      // chassis (sprung mass) physics — independent from the wheels
      const pitchT = THREE.MathUtils.clamp(-car.ax * 2.0e-4, -0.012, 0.012);   // braking → nose dives (≤ 0.7°)
      const rollT = THREE.MathUtils.clamp(car.ay * 1.8e-4, -0.008, 0.008);     // lateral accel → body rolls outward (≤ 0.45°)
      const heaveT = -Math.min(0.012, car.speed * car.speed * 1.4e-6) + car.heave; // downforce compression (≤ 12 mm)
      this.springs.pitch.step(pitchT, dt); this.springs.roll.step(rollT, dt); this.springs.heave.step(heaveT, dt);
    }
    // kerb vibration limited to 12 Hz: anything faster aliases at 60 fps into random jumps of the
    // bodywork against the wheels (perceived as the wheels trembling)
    const kerb = this.onKerb ? Math.sin(time * 2 * Math.PI * 12) * 0.0015 : 0;
    // Wheels stay rigidly attached to the car: the suspension arms are part of the body mesh, so any
    // body motion relative to the wheels reads as loose wheels. The whole car (body + wheels) gets a
    // small, realistic attitude change instead (F1 travel is a few millimetres; ≤ ~0.35°).
    // The chassis moves on its springs; the wheels do not follow it (unsprung, on the ground).
    // Rigid car: bodywork, suspension arms and wheels never move relative to each other
    // (any relative motion is perceived as loose / wobbling wheels).
    void kerb;
    this.body.position.copy(this.bodyHome);
    this.body.rotation.set(0, 0, 0);

    // exploded view
    const e = car.explode;
    for (const [name, { node, home }] of Object.entries(this.parts)) {
      const d = EXPLODE[name] ?? [0, 0, 0];
      node.position.set(home.x + d[0] * e, home.y + d[1] * e, home.z + d[2] * e);
    }
    for (const k of WHEELS) {
      const m = this.mounts[k]; const h = this.mountHome[k]; if (!m || !h) continue;
      const side = Math.sign(h.x);
      // steering clearance: the steered wheel is pushed outward by exactly the amount its inner face
      // would move inboard, so tyre and rim never enter the suspension (a small gap is acceptable)
      // Steering about the kingpin axis (vertical, at the inner face of the wheel where the upright
      // meets the suspension arms) instead of the wheel centre: the inner face stays in place, so the
      // wheel never enters the suspension and nothing slides sideways. Wheel centre = K + R(δ)(C − K).
      let ox = 0, oz = 0;
      if (k[0] === 'F') {
        const d = this.steer[k]?.rotation.y ?? 0;
        const kp = -side * (this.rig.wheels[k].width / 2 + 0.03); // kingpin x offset from the wheel centre
        ox = -kp * Math.cos(d) + kp + side * this.steerClearance(k, d); // R(δ)·(−kp, 0) + kp + collision clearance
        oz = kp * Math.sin(d);
      }
      m.position.set(h.x + side * 0.95 * e + ox, h.y + 0.05 * e, h.z + (k[0] === 'F' ? 0.15 : -0.15) * e + oz);
    }

    // emissive behaviour: brake discs glow under heavy braking; rear light flashes while harvesting
    const brakeHeat = THREE.MathUtils.clamp((-car.ax - 18) / 25, 0, 1);
    const k = 1 - Math.exp(-dt * (brakeHeat * 2.2 > (this.discMats[0]?.emissiveIntensity ?? 0) ? 6 : 1.2));
    for (const m of this.discMats) m.emissiveIntensity += (brakeHeat * 2.2 - m.emissiveIntensity) * k;
    const harvesting = car.ax < -4 && car.speed > 10;
    const blink = harvesting ? (Math.sin(time * Math.PI * 8) > 0 ? 1 : 0.15) : 0;
    for (const m of this.rearLightMats) m.emissiveIntensity = blink * 4 + car.glow * 1.5;
    for (const m of this.glowMats) m.emissiveIntensity = 0.4 + car.glow * 2.5;

    // hologram / reconstruction
    this.holo.uTime.value = time;
    this.holo.uOpacity.value = car.holoOpacity;
    const scanOn = Number.isFinite(car.scan);
    const holoAmount = THREE.MathUtils.clamp(car.holo, 0, 1);
    this.holo.uScanOn.value = scanOn ? 1 : 0;
    this.holo.uDissolve.value = scanOn ? 0 : holoAmount;
    this.root.updateMatrixWorld();
    if (scanOn) {
      // plane normal = car forward; fragments ahead of the plane (z_local > scan) are holographic
      const n = this.tmpN.set(0, 0, 1).applyQuaternion(this.root.quaternion).normalize();
      const p = this.tmpP.set(0, 0, car.scan).applyMatrix4(this.root.matrixWorld);
      this.holo.uScanPlane.value.set(n.x, n.y, n.z, -n.dot(p));
    }
    const showSolid = scanOn || holoAmount < 0.999;
    const showHolo = scanOn || holoAmount > 0.001;
    for (const m of this.solidMeshes) (m.material as THREE.Material).visible = showSolid;
    for (const h of this.holoMeshes) h.visible = showHolo;

    // publish the car frame for cameras
    carFrame.position.setFromMatrixPosition(this.root.matrixWorld);
    carFrame.quaternion.copy(this.root.quaternion);
    carFrame.forward.set(0, 0, 1).applyQuaternion(this.root.quaternion);
    carFrame.up.set(0, 1, 0).applyQuaternion(this.root.quaternion);
    carFrame.left.set(1, 0, 0).applyQuaternion(this.root.quaternion);
    carFrame.scale = car.scale;
    carFrame.speed = car.speed;
    carFrame.s = car.mode === 'track' && track ? car.s : null;
  }

  /** world position of a named part (for 3D-anchored labels) */
  partWorld(name: string, out = new THREE.Vector3()) {
    const n = this.parts[name]?.node ?? this.mounts[name as WheelKey];
    if (!n) return out.copy(this.root.position);
    return n.getWorldPosition(out);
  }
}
