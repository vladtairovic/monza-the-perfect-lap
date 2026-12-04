import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { usePresentation } from '@/core/store';
import { QUALITY } from '@/core/quality';
import { EMITTERS, TABLE_TOP } from './labLayout';
import { getHoloFrame } from './holoFrame';
import { buildBeamLayout, buildLineTexture, prng } from './holoTrackGeometry';
import { createBeamMaterials } from './holoShaders';

/** height of the emitter apertures above the EMITTERS points (top of the pod lens) */
export const APERTURE_LIFT = 0.0075; // lens top of the 20 mm emitter pods (AnalysisPlatform): TABLE_TOP + 0.0195
/** beams end this far above the racing line (they never touch or cross the hologram) */
const END_LIFT = 0.009;
const BEAMS_PER_EMITTER = 2;
const V_SEG = 24; const A_SEG = 10; const PARTICLES_PER_BEAM = 90;

function buildCones(nb: number) {
  const aBV: number[] = []; const idx: number[] = [];
  for (let b = 0; b < nb; b++) {
    const base = aBV.length / 3;
    for (let i = 0; i <= V_SEG; i++) for (let j = 0; j <= A_SEG; j++) aBV.push(b, i / V_SEG, (j / A_SEG) * Math.PI * 2);
    for (let i = 0; i < V_SEG; i++) for (let j = 0; j < A_SEG; j++) {
      const a = base + i * (A_SEG + 1) + j, c = a + A_SEG + 1;
      idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  // positions are computed in the vertex shader (beam ends follow the circuit); position only feeds three's bookkeeping
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(aBV.length), 3));
  g.setAttribute('aBV', new THREE.Float32BufferAttribute(aBV, 3));
  g.setIndex(idx);
  return g;
}

function buildCores(nb: number) {
  const aBV: number[] = [];
  for (let b = 0; b < nb; b++) for (let i = 0; i < V_SEG; i++) aBV.push(b, i / V_SEG, 0, b, (i + 1) / V_SEG, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(aBV.length), 3));
  g.setAttribute('aBV', new THREE.Float32BufferAttribute(aBV, 3));
  return g;
}

function buildBeamPoints(nb: number, emitterOfBeam: number[], emitters: number) {
  const rnd = prng(77);
  const aP: number[] = []; const kind: number[] = [];
  // one glint per emitter first (uses the first beam of that emitter for its aperture), then the travelling
  // particles, so a draw range can thin the particles on lower quality profiles without losing the glints
  for (let e = 0; e < emitters; e++) { const b = emitterOfBeam.indexOf(e); if (b >= 0) { aP.push(b, 0, 0, 0); kind.push(1); } }
  for (let b = 0; b < nb; b++) for (let k = 0; k < PARTICLES_PER_BEAM; k++) { aP.push(b, rnd(), 0.18 + rnd() * 0.22, rnd()); kind.push(0); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(kind.length * 3), 3));
  g.setAttribute('aP', new THREE.Float32BufferAttribute(aP, 4));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  return g;
}

/**
 * Holographic projection system (intensity ← stage.lab.projector, power-up ← stage.lab.boot).
 * Six emitters in the table top (labLayout EMITTERS) each cast two thin translucent beams at the part of the
 * circuit facing them, at a low angle. Each beam: a slender volumetric cone (view-dependent core, soft edges,
 * energy pulses and scan rings travelling towards the circuit, subtle interference), a 1-px laser core and
 * particles flowing along it; its end slowly sweeps along the racing line, like a raster projector painting the
 * track. Beams end just above the hologram and fade before reaching it (no blobs over the circuit).
 */
export function HoloProjection() {
  const quality = usePresentation((s) => s.quality);
  const parts = useMemo(() => {
    const fr = getHoloFrame();
    const apertures = EMITTERS.map((e) => e.clone().add(new THREE.Vector3(0, APERTURE_LIFT, 0)));
    const layout = buildBeamLayout(fr, apertures, TABLE_TOP + 0.006, BEAMS_PER_EMITTER, END_LIFT);
    const nb = Math.max(1, layout.params.length);
    const uniforms: Record<string, THREE.IUniform> = {
      uTime: { value: 0 }, uProjector: { value: 0 }, uBoot: { value: 1 }, uEndLift: { value: END_LIFT },
      uLineTex: { value: buildLineTexture(fr) }, uLineN: { value: fr.n },
      uBeamA: { value: Array.from({ length: nb }, (_, b) => { const e = layout.emitter[b] ?? 0; const a = apertures[e]; return new THREE.Vector4(a.x, a.y, a.z, e); }) },
      uBeamB: { value: Array.from({ length: nb }, (_, b) => layout.params[b] ?? new THREE.Vector4(0, 0, 0, 0)) },
      uPxScale: { value: 600 }, uDpr: { value: 1 },
    };
    return {
      nb, uniforms,
      cones: buildCones(nb), cores: buildCores(nb), points: buildBeamPoints(nb, layout.emitter, apertures.length),
      mats: createBeamMaterials(uniforms, nb),
    };
  }, []);

  useEffect(() => () => {
    parts.cones.dispose(); parts.cores.dispose(); parts.points.dispose();
    (parts.uniforms.uLineTex.value as THREE.Texture).dispose();
    for (const m of Object.values(parts.mats)) m.dispose();
  }, [parts]);

  useEffect(() => {
    const q = Math.max(0.3, QUALITY[quality].particles);
    const total = parts.points.getAttribute('aKind').count;
    const glints = total - parts.nb * PARTICLES_PER_BEAM;
    parts.points.setDrawRange(0, glints + Math.round(parts.nb * PARTICLES_PER_BEAM * q));
  }, [parts, quality]);

  const root = useRef<THREE.Group>(null!);
  useFrame((state) => {
    const u = parts.uniforms;
    u.uTime.value = state.clock.elapsedTime;
    u.uProjector.value = stage.lab.projector;
    u.uBoot.value = stage.lab.boot;
    const cam = state.camera as THREE.PerspectiveCamera;
    const dpr = state.viewport.dpr;
    u.uDpr.value = dpr;
    u.uPxScale.value = (state.size.height * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad((cam.fov ?? 35) / 2)));
    root.current.visible = stage.lab.projector > 0.002;
  });

  // after the circuit's depth pre-pass (renderOrder 30): beams are hidden where they pass behind the volume
  return (
    <group ref={root} name="HoloProjection">
      <mesh geometry={parts.cones} material={parts.mats.cone} renderOrder={36} frustumCulled={false} />
      <lineSegments geometry={parts.cores} material={parts.mats.core} renderOrder={37} frustumCulled={false} />
      <points geometry={parts.points} material={parts.mats.points} renderOrder={38} frustumCulled={false} />
    </group>
  );
}
