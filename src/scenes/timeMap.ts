import type { gsap } from 'gsap';

/**
 * Continuous-speed playback of the lap clock.
 *
 * Scenes drive the car by tweening `stage.lapTime` between keyframes (scene time → lap time). With
 * linear tweens the playback rate (and so the car's on-screen speed) jumps at every keyframe — e.g.
 * from a 2× time-lapse straight into a 0.5× slow motion in one frame. `playLapTime` instead uses a
 * piecewise cubic Hermite map whose slope is continuous at the keyframes (C¹): interior slopes are the
 * harmonic mean of the neighbouring secant rates (Fritsch–Carlson, so the map stays monotone — the
 * car never runs backwards), end slopes can be pinned (0 = ease to rest, e.g. before a freeze).
 */

/** cubic Hermite ease on [0, 1]: f(0)=0, f(1)=1, f'(0)=m0, f'(1)=m1 (normalised slopes, clamped to [0, 3] → monotone) */
export function hermiteEase(m0: number, m1: number): (u: number) => number {
  const a = Math.min(3, Math.max(0, m0)), b = Math.min(3, Math.max(0, m1));
  return (u: number) => {
    const u2 = u * u, u3 = u2 * u;
    return (u3 - 2 * u2 + u) * a + (-2 * u3 + 3 * u2) + (u3 - u2) * b;
  };
}

/** slopes (lap seconds per scene second) at each keyframe */
export function knotRates(keys: readonly [number, number][], startRate?: number, endRate?: number): number[] {
  const n = keys.length;
  const d = keys.slice(1).map((k, i) => (k[1] - keys[i][1]) / Math.max(1e-9, k[0] - keys[i][0]));
  const r = new Array<number>(n);
  r[0] = startRate ?? d[0];
  r[n - 1] = endRate ?? d[n - 2];
  for (let i = 1; i < n - 1; i++) r[i] = d[i - 1] > 0 && d[i] > 0 ? 2 / (1 / d[i - 1] + 1 / d[i]) : 0;
  return r;
}

/**
 * Adds the lap-clock tweens for `keys` = [[sceneTime, lapTime], …] (both increasing) to `tl`.
 * @returns the slope at the last keyframe (to continue seamlessly, e.g. into a run-off)
 */
export function playLapTime(
  tl: gsap.core.Timeline,
  target: { lapTime: number },
  keys: readonly [number, number][],
  opts: { startRate?: number; endRate?: number } = {},
): number {
  const r = knotRates(keys, opts.startRate, opts.endRate);
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, T0] = keys[i], [t1, T1] = keys[i + 1];
    const dt = t1 - t0, dT = T1 - T0;
    if (dt <= 0) continue;
    const ease = dT > 1e-9 ? hermiteEase((r[i] * dt) / dT, (r[i + 1] * dt) / dT) : () => 0;
    tl.fromTo(target, { lapTime: T0 }, { lapTime: T1, duration: dt, ease, immediateRender: false }, t0);
  }
  return r[keys.length - 1];
}
