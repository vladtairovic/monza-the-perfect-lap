/**
 * Frame-rate-independent critically damped followers (exact closed-form step, no Three.js).
 *
 * x'' = ω²(g(t) − x) − 2ω x', with the target g taken as varying LINEARLY over the step from the
 * previous frame's target g₀ to the new one g₁ (first-order hold, r = (g₁ − g₀)/dt). Exact solution:
 *   z = x − g₀ + 2r/ω,  z' = v − r,  e = exp(−ω dt),  k = (z' + ω z) dt
 *   x(dt) = g₁ − 2r/ω + (z + k) e
 *   v(dt) = r + (z' − ω k) e
 * Because a piecewise-linear target is integrated exactly, N steps of dt/N land on the same state as
 * one step of dt whenever the target moves linearly in between: motion is the same at 30, 60 or
 * 144 fps. Critically damped (never overshoots a step); `snap` jumps straight to a value.
 */
function stepAxis(x: number, v: number, g0: number, g1: number, w: number, dt: number, out: [number, number]) {
  const r = (g1 - g0) / dt; const e = Math.exp(-w * dt);
  const z = x - g0 + (2 * r) / w; const zp = v - r; const k = (zp + w * z) * dt;
  out[0] = g1 - (2 * r) / w + (z + k) * e;
  out[1] = r + (zp - w * k) * e;
}
const tmp: [number, number] = [0, 0];

export class CritSpring {
  x = 0; v = 0; private g = 0;
  constructor(public omega: number) {}
  step(target: number, dt: number) {
    if (dt <= 0) { this.g = target; return this.x; }
    stepAxis(this.x, this.v, this.g, target, this.omega, dt, tmp);
    this.x = tmp[0]; this.v = tmp[1]; this.g = target;
    return this.x;
  }
  snap(x: number, v = 0) { this.x = x; this.v = v; this.g = x; return x; }
}

/** three independent critically damped components (positions, offsets, targets) */
export class CritSpring3 {
  readonly x = [0, 0, 0];
  readonly v = [0, 0, 0];
  private readonly g = [0, 0, 0];
  constructor(public omega: number) {}
  step(tx: number, ty: number, tz: number, dt: number) {
    const t = [tx, ty, tz];
    if (dt <= 0) { this.g[0] = tx; this.g[1] = ty; this.g[2] = tz; return this.x; }
    for (let a = 0; a < 3; a++) {
      stepAxis(this.x[a], this.v[a], this.g[a], t[a], this.omega, dt, tmp);
      this.x[a] = tmp[0]; this.v[a] = tmp[1]; this.g[a] = t[a];
    }
    return this.x;
  }
  /** jump to (x, y, z) with velocity v; the hold restarts from this value */
  snap(x: number, y: number, z: number, vx = 0, vy = 0, vz = 0) {
    this.x[0] = x; this.x[1] = y; this.x[2] = z; this.v[0] = vx; this.v[1] = vy; this.v[2] = vz;
    this.g[0] = x; this.g[1] = y; this.g[2] = z;
    return this.x;
  }
}

/** exponential smoothing factor for a time constant 1/ω over dt (frame-rate independent) */
export const smoothFactor = (omega: number, dt: number) => (dt <= 0 ? 0 : 1 - Math.exp(-omega * dt));
