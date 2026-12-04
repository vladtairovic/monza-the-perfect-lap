import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getAssets } from '@/core/assets';
import { stage } from '@/core/stage';
import { usePresentation } from '@/core/store';
import { QUALITY } from '@/core/quality';
import { TABLE_TOP, HOLO_SCALE } from './labLayout';
import { getHoloFrame } from './holoFrame';
import { buildVolumeGeometry, buildAnalysisLines, buildGateGeometry, buildMarkerGeometry, buildParticleGeometry } from './holoTrackGeometry';
import { createVolumeMaterials, createLinesMaterial, createGateMaterial, createMarkerMaterial, createParticleMaterial } from './holoShaders';

/**
 * Holographic Monza circuit on the analysis table.
 * PUBLIC CONTRACT (used by scenes 05, 13, 15 through `holoTrackUniforms`, keep the semantics):
 *  uOpacity  ← stage.lab.trackHolo (set here every frame)
 *  uDraw     fraction of the lap drawn (0..1)
 *  uColorMode 0 holo scarlet · 1 coloured by 1/v (single-hue scale)
 *  uPulse    normalised arc length of a moving marker (−1 = off)
 *  uSegments number of visible ds segments (0 = continuous)
 *  uHighlight (s0, s1) normalised arc-length interval to highlight (−1, −1 = off)
 *
 * Layers (all from the racing line of the supplied model, see holoTrackGeometry.ts):
 *  1 volume: translucent walls from the paved edges down to the glass (Fresnel, contour lines, scan, contact line)
 *  2 technical mesh: cross ribs, surface rows and alternating diagonals (anti-aliased, faded when sub-pixel)
 *  3 paved surface: measured width × WIDTH_EXAG, elevation × ELEV_EXAG, kerbs on the corners, holographic asphalt
 *  4 analysis (stage.lab.analysis): racing line dashed in model lap time, chevrons, sector lines + gates,
 *    corner pins / rings / floating markers, curvature fence (|κ| of the data), start/finish frame, measurement lines
 * stage.lab.build: 0 = contour + ribs only → triangles → surfaces → walls/volume (sweeps along the lap).
 * stage.lab.particles: reconstruction particles that condense onto the circuit ahead of the construction front.
 * Self-occlusion: depth-only pre-pass of the materialised volume, colour passes depth-tested against it.
 */
export const holoTrackUniforms = {
  uTime: { value: 0 },
  uOpacity: { value: 0 },
  uDraw: { value: 1 },
  uColorMode: { value: 0 },
  uPulse: { value: -1 },
  uSegments: { value: 0 },
  uHighlight: { value: new THREE.Vector2(-1, -1) },
};

/** internal uniforms (shared by every layer; the public ones are the same objects) */
const circuitUniforms = {
  ...holoTrackUniforms,
  uBuild: { value: 1 },
  uAnalysis: { value: 0 },
  uParticles: { value: 0 },
  uLength: { value: 5780 },
  uTableY: { value: TABLE_TOP + 0.006 },
  uFlow: { value: 0 },
  uSectors: { value: new THREE.Vector3(-1e5, -1e5, -1e5) },
  uLightDir: { value: new THREE.Vector3(0.35, 0.8, -0.5).normalize() },
  uDepthBias: { value: 1.5e-6 },
  uPxScale: { value: 600 },
  uDpr: { value: 1 },
};

const PARTICLES = 3000;
// drawn after every other transparent object of the lab (car hologram, scene overlays), so the depth pre-pass
// can only occlude the hologram itself and the projection beams
const RO = { prepass: 30, volume: 31, gates: 32, lines: 33, markers: 34, particles: 35 };

export function HoloCircuit() {
  const quality = usePresentation((s) => s.quality);
  const parts = useMemo(() => {
    const { line } = getAssets();
    const fr = getHoloFrame();
    circuitUniforms.uLength.value = line.length;
    const sec = line.data.sectors.map((s) => s.sStart);
    circuitUniforms.uSectors.value.set(sec[0] ?? -1e5, sec[1] ?? -1e5, sec[2] ?? -1e5);
    const u = circuitUniforms as unknown as Record<string, THREE.IUniform>;
    const tableY = TABLE_TOP + 0.006;
    return {
      volume: buildVolumeGeometry(fr),
      lines: buildAnalysisLines(fr, { tableY, corners: line.data.corners, scale: HOLO_SCALE }),
      gates: buildGateGeometry(fr, line.data.sectors),
      markers: buildMarkerGeometry(fr, line.data.corners),
      particles: buildParticleGeometry(fr, PARTICLES, tableY),
      mats: { ...createVolumeMaterials(u), lines: createLinesMaterial(u), gates: createGateMaterial(u), markers: createMarkerMaterial(u), particles: createParticleMaterial(u) },
    };
  }, []);

  useEffect(() => () => {
    for (const g of [parts.volume, parts.lines, parts.gates, parts.markers, parts.particles]) g.dispose();
    for (const m of Object.values(parts.mats)) m.dispose();
  }, [parts]);

  useEffect(() => {
    parts.particles.setDrawRange(0, Math.round(PARTICLES * Math.max(0.3, QUALITY[quality].particles)));
  }, [parts, quality]);

  const root = useRef<THREE.Group>(null!);
  const analysisGroup = useRef<THREE.Group>(null!);
  const particles = useRef<THREE.Points>(null!);
  useFrame((state) => {
    const L = stage.lab;
    const t = state.clock.elapsedTime;
    const u = circuitUniforms;
    u.uTime.value = t;
    // while a scene statement sits over the table (scene 04 objective), the hologram steps back ~40 % for legibility
    const statement = Math.min(1, Math.max(0, Number(stage.v.objective) || 0));
    u.uOpacity.value = L.trackHolo * (1 - 0.4 * statement);
    u.uBuild.value = L.build;
    u.uAnalysis.value = L.analysis;
    u.uParticles.value = L.particles;
    const lap = getAssets().profile?.lapTime ?? 90;
    u.uFlow.value = (t / lap) % 1;
    const cam = state.camera as THREE.PerspectiveCamera;
    const dpr = state.viewport.dpr;
    u.uDpr.value = dpr;
    u.uPxScale.value = (state.size.height * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad((cam.fov ?? 35) / 2)));
    root.current.visible = L.trackHolo > 0.002;
    analysisGroup.current.visible = L.analysis > 0.002;
    particles.current.visible = L.particles > 0.002;
  });

  return (
    <group ref={root} name="HoloCircuit">
      <mesh geometry={parts.volume} material={parts.mats.prepass} renderOrder={RO.prepass} frustumCulled={false} />
      <mesh geometry={parts.volume} material={parts.mats.color} renderOrder={RO.volume} frustumCulled={false} />
      <group ref={analysisGroup}>
        <mesh geometry={parts.gates} material={parts.mats.gates} renderOrder={RO.gates} frustumCulled={false} />
        <lineSegments geometry={parts.lines} material={parts.mats.lines} renderOrder={RO.lines} frustumCulled={false} />
        <mesh geometry={parts.markers} material={parts.mats.markers} renderOrder={RO.markers} frustumCulled={false} />
      </group>
      <points ref={particles} geometry={parts.particles} material={parts.mats.particles} renderOrder={RO.particles} frustumCulled={false} />
    </group>
  );
}
