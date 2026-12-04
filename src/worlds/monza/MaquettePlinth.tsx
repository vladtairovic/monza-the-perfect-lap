import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Boundary } from '@/engines/track/boundary';
import { injectReveal, revealUniforms } from '@/engines/track/reveal';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { MAQUETTE } from './monzaStyle';
import { isoOutline, sampleGrid } from './maqGeoContour';
import { buildPlinthGeometry } from './maqGeoPlinth';

/**
 * Display plinth of the Monza maquette.
 *
 * The outline is the iso-line dist = MAQUETTE.keep of the boundary distance field (the exact place where every
 * Monza material discards the terrain), extracted with marching squares, smoothed, projected back onto the
 * iso-line and rounded at the cusps. A profile is swept along it (maqGeoPlinth.ts):
 *   bezel (satin dark metal, covers the cut seam, follows the terrain) → 45° chamfer → upper band of brushed
 *   dark metal with panel joints → recessed shadow gap with an embedded scarlet light strip (+ a light inlay on
 *   the step, visible from above) → step → lower band of smoked glass lit from the strip → recessed graphite
 *   foot → bottom plate. A faint additive light spill surrounds the foot.
 * 4 draw calls. Built-in PBR materials follow the reveal transitions (injectReveal) but ignore the geographic
 * cut (the plinth lives exactly on it); the additive spill is hidden while a reveal runs.
 */
const SCARLET = new THREE.Color('#ff2a1a');
const plinthUniforms = { uPlinthTime: { value: 0 } };
/** per-material override: the plinth is not clipped by the geographic cut it is built on */
const BOUND_OFF = { value: 0 };

function revealNoCut(mat: THREE.Material) {
  injectReveal(mat);
  const inner = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    inner.call(mat, shader, renderer);
    shader.uniforms.uBoundOn = BOUND_OFF;
  };
}

function seeded(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/** brushed-metal roughness: streaks along the outline (u), noise across it (v) */
function brushedRoughness() {
  const W = 64, H = 256; const r = seeded(77); const data = new Uint8Array(W * H * 4);
  const rows = Array.from({ length: H }, () => r());
  for (let j = 0; j < H; j++) {
    const base = 0.36 + 0.12 * rows[j] + 0.05 * (rows[(j + 1) % H] - 0.5);
    for (let i = 0; i < W; i++) {
      const v = Math.min(1, Math.max(0, base + 0.03 * Math.sin((i / W) * Math.PI * 2 * 3 + rows[j] * 6)));
      const k = (j * W + i) * 4; data[k] = data[k + 1] = data[k + 2] = Math.round(v * 255); data[k + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.repeat.set(1 / 6, 1 / 1.2); t.needsUpdate = true;
  return t;
}

/** panel joints every 48 m along the outline (thin dark groove with a lit lip) */
function panelJoints() {
  const W = 256; const data = new Uint8Array(W * 4);
  for (let i = 0; i < W; i++) {
    const v = i === 0 ? 70 : i === 1 ? 255 : 236;
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, W, 1, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.repeat.set(1 / 48, 1); t.needsUpdate = true;
  return t;
}

function makeMaterials() {
  const joints = panelJoints();
  const metal = new THREE.MeshPhysicalMaterial({
    name: 'maq-plinth-metal', color: '#383c42', metalness: 0.9, roughness: 1, roughnessMap: brushedRoughness(), map: joints,
    anisotropy: 0.5, clearcoat: 0.12, clearcoatRoughness: 0.35, envMapIntensity: 1.2,
  });
  revealNoCut(metal);

  const glass = new THREE.MeshPhysicalMaterial({
    name: 'maq-plinth-glass', color: '#06080b', metalness: 0, roughness: 0.14, map: joints.clone(),
    clearcoat: 0.6, clearcoatRoughness: 0.05, ior: 1.5, specularIntensity: 0.7, envMapIntensity: 0.55,
  });
  glass.map!.repeat.set(1 / 48, 1);
  glass.onBeforeCompile = (shader) => {
    shader.uniforms.uPlinthTime = plinthUniforms.uPlinthTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aParam; varying vec2 vParam;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvParam = aParam;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vParam; uniform float uPlinthTime;')
      // light of the strip bleeding into the smoked glass from its top edge, plus a faint inner line near the foot
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float gTop = pow(clamp(vParam.y, 0.0, 1.0), 5.0);
        float gLine = exp(-pow((vParam.y - 0.12) / 0.018, 2.0));
        totalEmissiveRadiance += vec3(1.0, 0.165, 0.10) * (gTop * 0.55 + gLine * 0.10) * (0.92 + 0.08 * sin(uPlinthTime * 0.9));`);
  };
  glass.customProgramCacheKey = () => 'maq-plinth-glass';
  revealNoCut(glass);

  const light = new THREE.MeshBasicMaterial({ name: 'maq-plinth-light', color: SCARLET.clone().multiplyScalar(3.4), toneMapped: false });
  light.onBeforeCompile = (shader) => {
    shader.uniforms.uPlinthTime = plinthUniforms.uPlinthTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aParam; varying vec2 vParam;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvParam = aParam;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vParam; uniform float uPlinthTime;')
      // gentle breathing + one slow light sweep travelling around the plinth (≈ 90 s per turn)
      .replace('#include <opaque_fragment>', `
        float ph = fract(vParam.x - uPlinthTime / 90.0);
        float sweep = exp(-pow((ph - 0.5) / 0.035, 2.0));
        outgoingLight *= (0.9 + 0.1 * sin(uPlinthTime * 0.9)) + 0.7 * sweep;
        #include <opaque_fragment>`);
  };
  light.customProgramCacheKey = () => 'maq-plinth-light';
  revealNoCut(light);

  const glow = withLogDepth(new THREE.ShaderMaterial({
    name: 'maq-plinth-glow', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: plinthUniforms,
    vertexShader: /* glsl */ `
      attribute vec2 aParam; varying vec2 vParam;
      void main() { vParam = aParam; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uPlinthTime; varying vec2 vParam;
      void main() {
        float f = vParam.y;
        float a = exp(-f * 7.0) * smoothstep(0.0, 0.015, f) + 0.25 * exp(-f * 2.2);
        a *= 0.92 + 0.08 * sin(uPlinthTime * 0.9);
        gl_FragColor = vec4(vec3(1.0, 0.165, 0.10) * a * 0.13, 1.0);
      }`,
  }));
  return { metal, glass, light, glow };
}

export function MaquettePlinth({ boundary }: { boundary: Boundary }) {
  const geo = useMemo(() => {
    const f = boundary.field; const keep = MAQUETTE.keep;
    const grid = { W: f.W, H: f.H, minX: f.minX, minZ: f.minZ, cell: f.cell, values: f.dist };
    const loops = isoOutline(grid, keep, { minLength: 80, step: 3, minRadius: 8 });
    const g = buildPlinthGeometry(loops, (x, z) => boundary.heightAt(x, z), (x, z) => sampleGrid(grid, x, z) - keep);
    if (import.meta.env.DEV) console.info('[maquette] plinth', { ...g.stats });
    return g;
  }, [boundary]);
  const mats = useMemo(makeMaterials, []);
  useEffect(() => () => { geo.metal.dispose(); geo.light.dispose(); geo.glass.dispose(); geo.glow.dispose(); }, [geo]);

  const glowMesh = useMemo(() => { const m = new THREE.Mesh(geo.glow, mats.glow); m.renderOrder = 2; m.frustumCulled = false; return m; }, [geo, mats]);
  useFrame((state) => {
    plinthUniforms.uPlinthTime.value = state.clock.elapsedTime;
    glowMesh.visible = revealUniforms.uRevealRadius.value > 1e5;
  });

  return (
    <group name="MaquettePlinth">
      <mesh geometry={geo.metal} material={mats.metal} />
      <mesh geometry={geo.glass} material={mats.glass} />
      <mesh geometry={geo.light} material={mats.light} />
      <primitive object={glowMesh} />
    </group>
  );
}
