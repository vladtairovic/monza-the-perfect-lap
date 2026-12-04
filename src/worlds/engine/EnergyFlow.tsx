import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { createFlowMaterial } from './materials';
import { ANCHOR, PU, V6, WHEEL, bankDir, bayPu, partOffset, pistonOffset, type PartId } from './layout';
import { exhaustPath } from './PowerUnit';

/**
 * Energy flow through the power unit (PU-local, follows the exploded parts every frame). One Points draw call:
 *   flowIce  — combustion: cylinders → crankshaft → gearbox (scarlet)
 *   flowEle  — electric: battery → MGU-K → crank nose (gold)
 *   flowOut  — wheel power Pw: gearbox → output → holographic wheel contact patch (warm white)
 *   heat     — loss Pperda: exhaust runners → turbine → tailpipe → rising plume (red, fading)
 * Particle positions are a pure function of stage.v.phase (timeline seconds): frame-rate independent.
 */
type Path = { key: string; n: number; color: THREE.Color; size: number; speed: number; pts: THREE.Vector3[]; plume?: boolean };
const v = (k: string, d = 0) => stage.v[k] ?? d;
const V = () => new THREE.Vector3();

function sampleAt(pts: THREE.Vector3[], lens: number[], total: number, u: number, out: THREE.Vector3) {
  let d = u * total;
  for (let i = 0; i < lens.length; i++) {
    if (d <= lens[i] || i === lens.length - 1) return out.lerpVectors(pts[i], pts[i + 1], lens[i] > 1e-9 ? Math.min(1, d / lens[i]) : 0);
    d -= lens[i];
  }
  return out.copy(pts[pts.length - 1]);
}

export function EnergyFlow() {
  const paths = useMemo<Path[]>(() => {
    const ice = new THREE.Color(1.0, 0.2, 0.1).multiplyScalar(1.7);
    const ele = new THREE.Color(0.85, 0.68, 0.38).multiplyScalar(1.9);
    const out = new THREE.Color(1.0, 0.86, 0.8).multiplyScalar(1.5);
    const heat = new THREE.Color(1.0, 0.16, 0.12).multiplyScalar(1.6);
    const mk = (key: string, n: number, color: THREE.Color, size: number, speed: number, np: number, plume = false): Path => ({ key, n, color, size, speed, pts: Array.from({ length: np }, V), plume });
    return [
      mk('flowIce', 34, ice, 0.022, 0.32, 5), mk('flowIce', 34, ice, 0.022, 0.32, 5),
      mk('flowEle', 40, ele, 0.022, 0.3, 4),
      mk('flowOut', 56, out, 0.026, 0.42, 4),
      mk('heat', 30, heat, 0.024, 0.28, 5, true), mk('heat', 30, heat, 0.024, 0.28, 5, true),
    ];
  }, []);
  const total = paths.reduce((a, p) => a + p.n, 0);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(total), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(total), 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [total]);
  const mat = useMemo(() => createFlowMaterial(), []);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  const pts = useRef<THREE.Points>(null!);
  const t = useMemo(() => ({ a: V(), b: V(), c: V(), o: V(), hub: bayPu(WHEEL.center), patch: bayPu(WHEEL.center.clone().setY(WHEEL.center.y - WHEEL.r)), lens: [] as number[] }), []);

  useFrame((state) => {
    if (stage.worlds.engine <= 0.001) return;
    const vis = v('flowIce') + v('flowEle') + v('flowOut') + v('heat');
    pts.current.visible = vis > 0.002;
    if (!pts.current.visible) return;
    const cam = state.camera as THREE.PerspectiveCamera;
    mat.uniforms.uScale.value = state.size.height * state.viewport.dpr / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
    const e = v('explode'); const phase = v('phase');
    const off = (id: PartId) => partOffset(id, e, t.o);
    // --- path control points (PU-local) ---------------------------------------------------------
    const crank = off('crank').clone(), gb = off('gearbox').clone(), mg = off('mguk').clone(), bt = off('battery').clone(), tb = off('turbo').clone();
    for (const b of [0, 1] as const) {
      const P = paths[b].pts;
      P[0].copy(bankDir(b)).multiplyScalar(V6.deck - 0.02).add(pistonOffset(b, e, t.a)).setZ(0);
      P[1].copy(crank).add(t.b.set(0, 0, 0));
      P[2].copy(crank).add(t.b.set(0, 0, -0.19));
      P[3].copy(gb).add(t.b.set(0, -0.02, -0.28));
      P[4].copy(gb).add(ANCHOR.gearbox);
    }
    const E = paths[2].pts;
    E[0].copy(bt).add(ANCHOR.battery).add(t.b.set(0, 0.07, 0));
    E[1].copy(mg).add(ANCHOR.mguk).add(t.b.set(0, 0, 0.1));
    E[2].copy(crank).add(ANCHOR.crankFront);
    E[3].copy(crank);
    const O = paths[3].pts;
    O[0].copy(gb).add(ANCHOR.gearbox); O[1].copy(gb).add(ANCHOR.output); O[2].copy(t.hub); O[3].copy(t.patch);
    for (const b of [0, 1] as const) {
      const H = paths[4 + b].pts; const ex = partOffset(b === 0 ? 'exhaustL' : 'exhaustR', e, t.a).clone();
      const run = exhaustPath(b, 1);
      H[0].copy(run[1]).add(ex); H[1].copy(run[3]).add(ex); H[2].copy(run[5]).add(ex);
      H[3].copy(tb).add(ANCHOR.turbine).add(t.b.set(0, 0.02, -0.18)); H[4].copy(tb).add(ANCHOR.tailpipe);
    }
    // --- particles --------------------------------------------------------------------------------
    const pos = geo.attributes.position.array as Float32Array, col = geo.attributes.aColor.array as Float32Array;
    const alp = geo.attributes.aAlpha.array as Float32Array, siz = geo.attributes.aSize.array as Float32Array;
    let k = 0;
    for (const p of paths) {
      const val = v(p.key);
      const lens = t.lens; lens.length = 0; let L = 0;
      for (let i = 0; i < p.pts.length - 1; i++) { const l = p.pts[i].distanceTo(p.pts[i + 1]); lens.push(l); L += l; }
      const extra = p.plume ? 0.45 : 0; // rising plume beyond the tailpipe (PU-local metres)
      const LT = L + extra;
      for (let j = 0; j < p.n; j++, k++) {
        const u = (((j / p.n) + (phase * p.speed / PU.scale) / Math.max(LT, 1e-3)) % 1 + 1) % 1;
        const d = u * LT;
        if (d <= L) sampleAt(p.pts, lens, L, d / L, t.c);
        else {
          const h = d - L; const end = p.pts[p.pts.length - 1];
          t.c.set(end.x + Math.sin(phase * 2.1 + j * 1.7) * h * 0.25, end.y + h, end.z - h * 0.35 + Math.cos(phase * 1.7 + j) * h * 0.12);
        }
        pos[k * 3] = t.c.x; pos[k * 3 + 1] = t.c.y; pos[k * 3 + 2] = t.c.z;
        const fadeIn = Math.min(1, u / 0.08), fadeOut = Math.min(1, (1 - u) / (p.plume ? 0.4 : 0.1));
        const flick = 0.75 + 0.25 * Math.sin(j * 12.9898 + phase * 9.0);
        alp[k] = val * fadeIn * fadeOut * flick;
        siz[k] = p.size * (p.plume && d > L ? 1 + (d - L) * 3 : 1);
        col[k * 3] = p.color.r; col[k * 3 + 1] = p.color.g; col[k * 3 + 2] = p.color.b;
      }
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.aColor.needsUpdate = true; geo.attributes.aAlpha.needsUpdate = true; geo.attributes.aSize.needsUpdate = true;
  });

  return (
    <group position={PU.pos} scale={PU.scale}>
      <points ref={pts} geometry={geo} material={mat} frustumCulled={false} renderOrder={8} visible={false} />
    </group>
  );
}
