import * as THREE from 'three';
import type { TrackLineData } from '@/engines/track/TrackLine';

/**
 * Geometry of the maquette telemetry layer. Every element is a thin strip whose width is expanded in the vertex
 * shader to a minimum on-screen size (so it reads from 2.6 km up without being wide at low altitude):
 *   position = anchor (world, m)
 *   aOff     = lateral direction of a flat strip (unit, horizontal) or sprite corner (xy)
 *   aGeo     = (side ±1, half-width m, min half-width px, mode)  mode 0 flat on the ground · 1 vertical billboard
 *              strip · 2 static (no expansion) · 3 camera-facing sprite
 *   aDat     = (lap time at the anchor (s), along 0..1, intensity, pulse amount)
 *   aFx      = (fade toward along = 1, arc length m for the slow shimmer)
 */
export const MODE = { flat: 0, bill: 1, fixed: 2, sprite: 3 } as const;

export class StripAcc {
  pos: number[] = []; off: number[] = []; geo: number[] = []; dat: number[] = []; fx: number[] = []; idx: number[] = [];
  get count() { return this.pos.length / 3; }
  vert(p: [number, number, number], off: [number, number, number], geo: [number, number, number, number], dat: [number, number, number, number], fx: [number, number] = [0, 0]) {
    this.pos.push(...p); this.off.push(...off); this.geo.push(...geo); this.dat.push(...dat); this.fx.push(...fx);
    return this.count - 1;
  }
  quad(a: number, b: number, c: number, d: number) { this.idx.push(a, b, c, c, b, d); }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aOff', new THREE.Float32BufferAttribute(this.off, 3));
    g.setAttribute('aGeo', new THREE.Float32BufferAttribute(this.geo, 4));
    g.setAttribute('aDat', new THREE.Float32BufferAttribute(this.dat, 4));
    g.setAttribute('aFx', new THREE.Float32BufferAttribute(this.fx, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const left = (h: number): [number, number, number] => [Math.cos(h), 0, -Math.sin(h)];
const fwd = (h: number): [number, number, number] => [Math.sin(h), 0, Math.cos(h)];

export interface TelemetryInput {
  line: TrackLineData;
  /** lap time (s) at arc length s (model profile) */
  timeAtS: (s: number) => number;
  lapTime: number;
}

/** racing line: one strip, closed (the last ring repeats s = 0 with t = lapTime so the flow wraps seamlessly) */
export function buildRacingLine({ line, timeAtS, lapTime }: TelemetryInput): THREE.BufferGeometry {
  const a = new StripAcc(); const n = line.s.length; const ds = line.length / n;
  for (let i = 0; i <= n; i++) {
    const k = i % n; const t = i === n ? lapTime : timeAtS(i * ds);
    const l = left(line.heading[k]);
    for (const side of [-1, 1]) a.vert([line.x[k], line.y[k], line.z[k]], l, [side, 0.32, 0.9, MODE.flat], [t, i / n, 1, 1]);
  }
  for (let i = 0; i < n; i++) { const A = i * 2; a.quad(A, A + 1, A + 2, A + 3); }
  return a.build();
}

function frameAt(line: TrackLineData, s: number) {
  const n = line.s.length; const ds = line.length / n;
  const u = (((s % line.length) + line.length) % line.length) / ds; const i = Math.floor(u) % n, j = (i + 1) % n, f = u - Math.floor(u);
  let dh = line.heading[j] - line.heading[i]; if (dh > Math.PI) dh -= 2 * Math.PI; if (dh < -Math.PI) dh += 2 * Math.PI;
  const lerp = (arr: number[]) => arr[i] + (arr[j] - arr[i]) * f;
  return { x: lerp(line.x), y: lerp(line.y), z: lerp(line.z), h: line.heading[i] + dh * f, eL: lerp(line.edgeLeft), eR: lerp(line.edgeRight) };
}

/**
 * Sector gates at each sector start: a luminous bar across the paved width (double at the start/finish line),
 * two slim posts and a faint light curtain between them. Edge distances are clamped (the line data reports the
 * pit lane / run-off as up to 25 m).
 */
export function buildSectorGates({ line, timeAtS }: TelemetryInput): THREE.BufferGeometry {
  const a = new StripAcc();
  const POST = 7.5;
  for (const sec of line.sectors) {
    const s = sec.sStart; const fr = frameAt(line, s); const l = left(fr.h), f = fwd(fr.h);
    const eL = Math.min(fr.eL, 11.5) + 0.6, eR = Math.min(fr.eR, 11.5) + 0.6;
    const t = timeAtS(s);
    const P = (lat: number, along = 0, up = 0): [number, number, number] => [fr.x + l[0] * lat + f[0] * along, fr.y + up, fr.z + l[2] * lat + f[2] * along];
    const bars = sec.sStart === 0 ? [-0.9, 0.9] : [0];
    for (const off of bars) {
      // a flat bar across the track: the strip runs laterally, its width goes along the track
      const segs = 8;
      const base = a.count;
      for (let k = 0; k <= segs; k++) {
        const lat = -eR + (eL + eR) * (k / segs);
        for (const side of [-1, 1]) a.vert(P(lat, off), f, [side, 0.35, 1.0, MODE.flat], [t, k / segs, 1.15, 0]);
      }
      for (let k = 0; k < segs; k++) { const A = base + k * 2; a.quad(A, A + 1, A + 2, A + 3); }
    }
    // posts (vertical billboard strips) at both paved edges
    for (const lat of [eL, -eR]) {
      const segs = 4; const base = a.count;
      for (let k = 0; k <= segs; k++) for (const side of [-1, 1]) a.vert(P(lat, 0, (POST * k) / segs), [0, 0, 0], [side, 0.13, 0.75, MODE.bill], [t, k / segs, 1.1, 0], [0.75, 0]);
      for (let k = 0; k < segs; k++) { const A = base + k * 2; a.quad(A, A + 1, A + 2, A + 3); }
      // small light head on top of each post
      const c = P(lat, 0, POST);
      const hb = a.count;
      for (const [qx, qy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) a.vert(c, [qx, qy, 0], [1, 0.5, 2.2, MODE.sprite], [t, 1, 1.2, 0]);
      a.quad(hb, hb + 1, hb + 2, hb + 3);
    }
    // light curtain (static vertical plane across the track, fading upward)
    const segs = 8; const base = a.count;
    for (let k = 0; k <= segs; k++) {
      const lat = -eR + (eL + eR) * (k / segs);
      a.vert(P(lat, 0, 0.1), [0, 0, 0], [0, 0, 0, MODE.fixed], [t, 0, 0.11, 0], [1, 0]);
      a.vert(P(lat, 0, POST * 0.85), [0, 0, 0], [0, 0, 0, MODE.fixed], [t, 1, 0.11, 0], [1, 0]);
    }
    for (let k = 0; k < segs; k++) { const A = base + k * 2; a.quad(A, A + 1, A + 2, A + 3); }
  }
  return a.build();
}

/** corner reference markers: a ring around the apex on the ground, a slim pin and a light head (no text) */
export function buildCornerMarkers({ line, timeAtS }: TelemetryInput, pinHeight = 11): THREE.BufferGeometry {
  const a = new StripAcc();
  for (const c of line.corners) {
    const fr = frameAt(line, c.sApex); const t = timeAtS(c.sApex);
    const R = 4.2, segs = 40; const base = a.count;
    for (let k = 0; k <= segs; k++) {
      const th = (k / segs) * Math.PI * 2; const dx = Math.cos(th), dz = Math.sin(th);
      for (const side of [-1, 1]) a.vert([fr.x + dx * R, fr.y, fr.z + dz * R], [dx, 0, dz], [side, 0.16, 0.8, MODE.flat], [t, k / segs, 1.0, 0]);
    }
    for (let k = 0; k < segs; k++) { const A = base + k * 2; a.quad(A, A + 1, A + 2, A + 3); }
    // pin
    const pb = a.count; const ps = 4;
    for (let k = 0; k <= ps; k++) for (const side of [-1, 1]) a.vert([fr.x, fr.y + 0.15 + (pinHeight * k) / ps, fr.z], [0, 0, 0], [side, 0.09, 0.7, MODE.bill], [t, k / ps, 1.25, 0], [0.55, 0]);
    for (let k = 0; k < ps; k++) { const A = pb + k * 2; a.quad(A, A + 1, A + 2, A + 3); }
    // head
    const hb = a.count;
    for (const [qx, qy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) a.vert([fr.x, fr.y + pinHeight, fr.z], [qx, qy, 0], [1, 0.55, 2.4, MODE.sprite], [t, 1, 1.4, 0]);
    a.quad(hb, hb + 1, hb + 2, hb + 3);
  }
  return a.build();
}

/**
 * Direction chevrons on the straights (|κ| small over ±60 m), every ~240 m, centred on the racing line.
 * They flash when a flow pulse of the racing line passes (same lap-time phase).
 */
export function buildChevrons({ line, timeAtS }: TelemetryInput): THREE.BufferGeometry {
  const a = new StripAcc(); const n = line.s.length; const ds = line.length / n;
  const straight = (i: number) => { for (let k = -30; k <= 30; k++) if (Math.abs(line.kappa[(i + k + n) % n]) > 1 / 900) return false; return true; };
  let last = -1e9;
  for (let i = 0; i < n; i++) {
    const s = i * ds;
    if (s - last < 240 || !straight(i)) continue;
    // keep clear of the sector gates
    if (line.sectors.some((sec) => Math.abs(s - sec.sStart) < 60 || Math.abs(s - sec.sStart - line.length) < 60)) continue;
    last = s;
    const fr = frameAt(line, s); const l = left(fr.h), f = fwd(fr.h); const t = timeAtS(s);
    // a "V" pointing forward: two strokes from the tip back to the wings
    const tip: [number, number, number] = [fr.x + f[0] * 1.2, fr.y, fr.z + f[2] * 1.2];
    for (const side of [-1, 1]) {
      const wing: [number, number, number] = [fr.x - f[0] * 1.2 + l[0] * side * 1.9, fr.y, fr.z - f[2] * 1.2 + l[2] * side * 1.9];
      const dx = wing[0] - tip[0], dz = wing[2] - tip[2]; const dl = Math.hypot(dx, dz);
      const nrm: [number, number, number] = [-dz / dl, 0, dx / dl];
      const b = a.count;
      for (const p of [tip, wing]) for (const sd of [-1, 1]) a.vert(p, nrm, [sd, 0.2, 0.7, MODE.flat], [t, 0, 0.75, 1.6]);
      a.quad(b, b + 1, b + 2, b + 3);
    }
  }
  return a.build();
}
