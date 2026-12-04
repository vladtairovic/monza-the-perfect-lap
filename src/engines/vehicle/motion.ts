/**
 * Motion profile: arc length / speed / accelerations as functions of lap time, built from the
 * model's lap simulation (public/data/calculations/lap-nominal.json) or, when available, from
 * real telemetry. The animation clock τ is independent of the experimental lap time.
 */
export interface MotionSample { s: number; v: number; ax: number; ay: number }

export interface ProfileSource { s: number[]; v: number[]; t: number[]; ax?: number[]; ay?: number[]; lapTime: number; status: string; label: string }

export class MotionProfile {
  /** QA A/B switch: true = previous linear s(τ) interpolation */
  static legacy = false;
  readonly lapTime: number;
  readonly length: number;
  private axS: Float64Array;
  private ayS: Float64Array;
  constructor(readonly src: ProfileSource) {
    this.lapTime = src.lapTime;
    this.length = src.s[src.s.length - 1] + (src.s[1] - src.s[0]);
    const n = src.s.length;
    const ax = src.ax ?? src.v.map((v, i) => { const j = (i + 1) % n; const ds = src.s[1] - src.s[0]; return (src.v[j] ** 2 - v ** 2) / (2 * ds); });
    const ay = src.ay ?? new Array(n).fill(0);
    // light smoothing so suspension motion is not jittery
    const sm = (a: number[]) => { const o = new Float64Array(n); const r = 4; for (let i = 0; i < n; i++) { let acc = 0; for (let k = -r; k <= r; k++) acc += a[(i + k + n) % n]; o[i] = acc / (2 * r + 1); } return o; };
    this.axS = sm(ax); this.ayS = sm(ay);
    // Hermite s(τ) only when the node speeds are consistent with Δs/Δt (same units, same model)
    let worst = 0;
    for (let i = 0; i + 1 < n; i++) {
      const dt = src.t[i + 1] - src.t[i]; if (dt <= 0) continue;
      const hm = 2 / (1 / Math.max(1e-6, src.v[i]) + 1 / Math.max(1e-6, src.v[i + 1]));
      worst = Math.max(worst, Math.abs((src.s[i + 1] - src.s[i]) / dt - hm) / hm);
    }
    this.hermite = worst < 0.2;
  }
  private readonly hermite: boolean;

  /** sample at lap clock τ (seconds since crossing s = 0); wraps around laps */
  atTime(tau: number, out: MotionSample = { s: 0, v: 0, ax: 0, ay: 0 }): MotionSample {
    const T = this.lapTime; const t = this.src.t;
    const laps = Math.floor(tau / T); const tt = tau - laps * T;
    let lo = 0, hi = t.length - 1;
    if (tt >= t[hi]) { lo = hi; }
    else { while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= tt) lo = m; else hi = m; } }
    const n = t.length; const j = (lo + 1) % n;
    const t1 = j === 0 ? T : t[j];
    const h = t1 - t[lo];
    const f = h > 0 ? (tt - t[lo]) / h : 0;
    const s0 = this.src.s[lo], s1 = j === 0 ? this.length : this.src.s[j];
    // cubic Hermite in time with ds/dt = v at the nodes: s(τ) is C¹ (speed continuous, no velocity
    // steps every 2 m as with linear interpolation) and still passes exactly through (t_i, s_i)
    let sh = s0 + (s1 - s0) * f;
    if (this.hermite && !MotionProfile.legacy) {
      const f2 = f * f, f3 = f2 * f;
      sh = Math.min(s1, Math.max(s0, (2 * f3 - 3 * f2 + 1) * s0 + (f3 - 2 * f2 + f) * h * this.src.v[lo] + (-2 * f3 + 3 * f2) * s1 + (f3 - f2) * h * this.src.v[j]));
    }
    out.s = sh + laps * this.length;
    out.v = this.src.v[lo] + (this.src.v[j] - this.src.v[lo]) * f;
    out.ax = this.axS[lo] + (this.axS[j] - this.axS[lo]) * f;
    out.ay = this.ayS[lo] + (this.ayS[j] - this.ayS[lo]) * f;
    return out;
  }

  /** lap clock at which arc length s is reached */
  timeAtS(s: number): number {
    const L = this.length; const laps = Math.floor(s / L); const ss = s - laps * L;
    const sArr = this.src.s; const ds = sArr[1] - sArr[0];
    const i = Math.min(sArr.length - 1, Math.floor(ss / ds)); const f = (ss - sArr[i]) / ds;
    const j = (i + 1) % sArr.length; const t1 = j === 0 ? this.lapTime : this.src.t[j];
    return this.src.t[i] + (t1 - this.src.t[i]) * f + laps * this.lapTime;
  }

  speedAtS(s: number): number {
    const L = this.length; const ss = ((s % L) + L) % L; const sArr = this.src.s; const ds = sArr[1] - sArr[0];
    const i = Math.min(sArr.length - 1, Math.floor(ss / ds)); const f = (ss - sArr[i]) / ds; const j = (i + 1) % sArr.length;
    return this.src.v[i] + (this.src.v[j] - this.src.v[i]) * f;
  }
}

let cached: Promise<MotionProfile | null> | null = null;
export function loadNominalProfile(): Promise<MotionProfile | null> {
  if (!cached) {
    cached = fetch('/data/calculations/lap-nominal.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && d.s && d.v && d.t ? new MotionProfile({ s: d.s, v: d.v, t: d.t, ax: d.ax, ay: d.ay, lapTime: d.lapTime, status: d.status ?? 'model', label: 'Simulação do modelo' }) : null))
      .catch(() => null);
  }
  return cached;
}

/** Optional override used by a scene (e.g. the optimal-setup lap); reset by the director on every build. */
let active: MotionProfile | null = null;
export const setActiveProfile = (p: MotionProfile | null) => { active = p; };
export const getActiveProfile = () => active;

let cachedOptimal: Promise<MotionProfile | null> | null = null;
export function loadOptimalProfile(): Promise<MotionProfile | null> {
  if (!cachedOptimal) {
    cachedOptimal = fetch('/data/calculations/lap-optimal.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && d.s && d.v && d.t ? new MotionProfile({ s: d.s, v: d.v, t: d.t, ax: d.ax, ay: d.ay, lapTime: d.lapTime, status: d.status ?? 'model', label: 'Simulação do modelo — setup calculado' }) : null))
      .catch(() => null);
  }
  return cachedOptimal;
}
