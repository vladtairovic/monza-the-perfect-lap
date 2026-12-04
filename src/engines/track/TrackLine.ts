import * as THREE from 'three';
import { ClosedArcSpline, type SplineEval } from './splineTrack';

export interface Corner { id: string; name: string; sStart: number; sApex: number; sEnd: number; minRadius: number; direction: 'left' | 'right'; turnDeg: number }
export interface Sector { id: number; sStart: number; sEnd: number; status: string }
export interface TrackLineData {
  status: string; ds: number; length: number; officialLength: number; lengthDifferencePct: number;
  s: number[]; x: number[]; y: number[]; z: number[]; heading: number[]; kappa: number[];
  edgeLeft: number[]; edgeRight: number[]; corners: Corner[]; sectors: Sector[];
}

export interface TrackSample {
  position: THREE.Vector3;
  forward: THREE.Vector3;
  left: THREE.Vector3;
  kappa: number;
  slope: number;
  edgeLeft: number;
  edgeRight: number;
}

/**
 * Racing line of Monza extracted from the supplied model (public/data/track/monza-line.json).
 *
 * Every query goes through a C²-continuous closed spline parametrised by arc length
 * (see splineTrack.ts): position, heading, curvature and slope are smooth functions of s, so the car
 * and the car-mounted cameras no longer pick up the centimetre wiggles of the 2 m source samples.
 * `data` exposes the same arrays as the JSON, resampled from the spline at the original s nodes
 * (ribbons, maps and boundaries drawn from it coincide with the car's path); `raw` keeps the file
 * untouched. Loop length and s = 0 (start/finish) are unchanged.
 */
export class TrackLine {
  /** QA A/B switch: true = previous behaviour (linear interpolation of the raw 2 m samples) */
  static legacy = false;
  readonly n: number;
  readonly length: number;
  readonly ds: number;
  readonly spline: ClosedArcSpline;
  readonly data: TrackLineData;
  private ev: SplineEval = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 1, heading: 0, kappa: 0, slope: 0 };

  constructor(readonly raw: TrackLineData) {
    this.n = raw.s.length;
    this.length = raw.length;
    this.ds = raw.length / this.n;
    this.spline = new ClosedArcSpline(raw.x, raw.y, raw.z, raw.length);
    // resampled copy: same nodes, smooth values; kerb distances corrected by the lateral shift
    const n = this.n; const e = this.ev;
    const x: number[] = new Array(n), y: number[] = new Array(n), z: number[] = new Array(n), heading: number[] = new Array(n), kappa: number[] = new Array(n);
    const edgeLeft: number[] = new Array(n), edgeRight: number[] = new Array(n);
    for (let i = 0; i < n; i++) {
      this.spline.evaluate(i * this.ds, e);
      x[i] = e.x; y[i] = e.y; z[i] = e.z; heading[i] = e.heading; kappa[i] = e.kappa;
      // signed lateral offset of the source sample from the spline (+ = left)
      const d = (raw.x[i] - e.x) * Math.cos(e.heading) - (raw.z[i] - e.z) * Math.sin(e.heading);
      edgeLeft[i] = raw.edgeLeft[i] + d; edgeRight[i] = raw.edgeRight[i] - d;
    }
    this.data = { ...raw, x, y, z, heading, kappa, edgeLeft, edgeRight };
  }

  wrap(s: number) { const L = this.length; return ((s % L) + L) % L; }

  private idx(s: number): [number, number, number] {
    const u = this.wrap(s) / this.ds;
    const i0 = Math.floor(u) % this.n;
    return [i0, (i0 + 1) % this.n, u - Math.floor(u)];
  }

  private lerpArr(a: number[], s: number) { const [i, j, t] = this.idx(s); return a[i] + (a[j] - a[i]) * t; }

  /** full spline evaluation (position, unit tangent, heading, curvature, slope) at arc length s */
  evaluate(s: number, out: SplineEval = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 1, heading: 0, kappa: 0, slope: 0 }) {
    return this.ev3(s, out);
  }

  private legacyEval(s: number, e: SplineEval) {
    const [i, j, t] = this.idx(s); const d = this.raw;
    e.x = d.x[i] + (d.x[j] - d.x[i]) * t; e.y = d.y[i] + (d.y[j] - d.y[i]) * t; e.z = d.z[i] + (d.z[j] - d.z[i]) * t;
    let dh = d.heading[j] - d.heading[i]; if (dh > Math.PI) dh -= 2 * Math.PI; if (dh < -Math.PI) dh += 2 * Math.PI;
    e.heading = d.heading[i] + dh * t; e.kappa = d.kappa[i] + (d.kappa[j] - d.kappa[i]) * t;
    const ya = this.lerpRaw(d.y, s - 4), yb = this.lerpRaw(d.y, s + 4); e.slope = (yb - ya) / 8;
    e.tx = Math.sin(e.heading); e.ty = 0; e.tz = Math.cos(e.heading);
    return e;
  }
  private lerpRaw(a: number[], s: number) { const [i, j, t] = this.idx(s); return a[i] + (a[j] - a[i]) * t; }
  private ev3(s: number, e: SplineEval) { return TrackLine.legacy ? this.legacyEval(s, e) : this.spline.evaluate(s, e); }

  position(s: number, out = new THREE.Vector3()) {
    const e = this.ev3(s, this.ev);
    return out.set(e.x, e.y, e.z);
  }

  /** signed curvature (1/m, + = left), C¹ in s */
  kappa(s: number) { return this.ev3(s, this.ev).kappa; }

  /** heading atan2(dx, dz) of the spline tangent (rad), C² in s */
  heading(s: number) { return this.ev3(s, this.ev).heading; }

  /** full frame at arc length s; lateral offset (m, + = left) applied to the position */
  sample(s: number, lateral = 0, out?: TrackSample): TrackSample {
    const o = out ?? { position: new THREE.Vector3(), forward: new THREE.Vector3(), left: new THREE.Vector3(), kappa: 0, slope: 0, edgeLeft: 0, edgeRight: 0 };
    const e = this.ev3(s, this.ev);
    const h = e.heading;
    o.forward.set(Math.sin(h), 0, Math.cos(h));
    o.left.set(Math.cos(h), 0, -Math.sin(h));
    o.position.set(e.x, e.y, e.z).addScaledVector(o.left, lateral);
    o.slope = e.slope;
    o.kappa = e.kappa;
    o.edgeLeft = this.lerpArr(this.data.edgeLeft, s);
    o.edgeRight = this.lerpArr(this.data.edgeRight, s);
    return o;
  }

  cornerAt(s: number): Corner | undefined {
    const w = this.wrap(s);
    return this.data.corners.find((c) => w >= c.sStart - 60 && w <= c.sEnd + 30);
  }

  bounds() {
    const d = this.data; const b = new THREE.Box3();
    for (let i = 0; i < this.n; i++) b.expandByPoint(new THREE.Vector3(d.x[i], d.y[i], d.z[i]));
    return b;
  }
}

let cached: Promise<TrackLine> | null = null;
export function loadTrackLine(): Promise<TrackLine> {
  if (!cached) cached = fetch('/data/track/monza-line.json').then((r) => { if (!r.ok) throw new Error('monza-line.json missing'); return r.json(); }).then((d) => new TrackLine(d));
  return cached;
}
