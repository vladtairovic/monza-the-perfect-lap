import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getAssets, type GroundHD } from '@/core/assets';
import { stage } from '@/core/stage';
import { usePresentation } from '@/core/store';
import { QUALITY } from '@/core/quality';
import { carFrame } from '@/engines/cameras/CameraRig';
import { injectReveal, revealUniforms } from '@/engines/track/reveal';
import { Vegetation } from '@/engines/vegetation/Vegetation';
import { buildBoundary, BOUNDARY_KEEP, BOUNDARY_BAND } from '@/engines/track/boundary';
import { MonzaFrontier } from './MonzaFrontier';
import { injectGround, type GroundKind } from '@/engines/track/groundMaterial';
import { MONZA_STYLE, MAQUETTE, materialRole } from './monza/monzaStyle';
import { convertMaterial, MAQUETTE_LIGHT } from './monza/maquetteMaterials';
import { MaquettePlinth } from './monza/MaquettePlinth';
import { MaquetteTelemetry } from './monza/MaquetteTelemetry';

const MAQ = MONZA_STYLE === 'maquette';

// sun elevation: 24° for the realistic late-afternoon look, 48° studio key for the maquette (cleaner, no road glare)
export const SUN_DIR = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - (MAQ ? 48 : 24)), THREE.MathUtils.degToRad(-35));
const SUN_RIGHT = new THREE.Vector3(0, 1, 0).cross(SUN_DIR).normalize();
const SUN_UP = SUN_DIR.clone().cross(SUN_RIGHT).normalize();
const snapped = new THREE.Vector3();

const CUTOUT = /^(fences1|fences2|grille|metals-alpha|gstand-alpha|misc_alpha|misc_alphatest|antennas|hedge|flag)/i;
const DECAL = /^(groove|grs_brd|brd2|shadow_serraglio|whiteline)/i;
// ground (not the paved track): procedural multi-scale detail over the original textures
const GROUND: [RegExp, GroundKind, number][] = [[/^grass-shader/i, 'grass', 1], [/^grs_brd/i, 'grass', 0.8], [/^brd2/i, 'grass', 0.6], [/^sand/i, 'sand', 0.85], [/^top_B/i, 'satellite', 0.9], [/^top_new/i, 'satellite', 0.9]];

/** Material repair for the supplied track (all materials were exported OPAQUE, specular > 1). */
function repairMaterial(m: THREE.MeshStandardMaterial, hd: GroundHD | null) {
  const name = m.name || '';
  const p = m as THREE.MeshPhysicalMaterial;
  if (p.isMeshPhysicalMaterial) {
    p.specularIntensity = Math.min(p.specularIntensity ?? 1, 0.5);
    if (p.specularColor) { const c = p.specularColor; const mx = Math.max(c.r, c.g, c.b); if (mx > 1) c.multiplyScalar(1 / mx); }
  }
  m.envMapIntensity = 0.55;
  if (/^glass/i.test(name)) { m.roughness = 0.08; m.metalness = 0.6; m.envMapIntensity = 1; }
  else m.roughness = Math.max(m.roughness, 0.55);
  if (CUTOUT.test(name)) { m.alphaTest = 0.5; m.transparent = false; m.side = THREE.DoubleSide; }
  else if (DECAL.test(name)) {
    m.transparent = true; m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4;
    if (/^groove/i.test(name)) m.opacity = 0.85;
  }
  if (/^apsh|^asph|^curb/i.test(name)) { m.roughness = 0.82; m.envMapIntensity = 0.35; }
  if (/^curb/i.test(name)) { m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; }
  // maximum anisotropic filtering: texture detail holds at grazing angles and distance (renderer clamps to the GPU limit)
  if (m.map) m.map.anisotropy = 16;
  if (m.normalMap) m.normalMap.anisotropy = 16;
  // HD ground textures (originals at full resolution, upscaled): same UV layout, optional crop transform
  const hdEntry = hd?.materials[name];
  if (hdEntry && m.map) {
    const t = hdEntry.texture;
    const wrap = hdEntry.wrap === 'clamp' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    t.wrapS = t.wrapT = wrap;
    t.repeat.set(hdEntry.repeat[0], hdEntry.repeat[1]);
    t.offset.set(hdEntry.offset[0], hdEntry.offset[1]);
    t.channel = m.map.channel;
    t.needsUpdate = true;
    m.map = t;
  }
  const ground = GROUND.find(([re]) => re.test(name));
  if (ground) injectGround(m, ground[1], ground[2], /^grass-shader/i.test(name) ? hd?.photo ?? null : null);
  injectReveal(m);
  m.needsUpdate = true;
}

export function MonzaWorld() {
  const quality = usePresentation((s) => s.quality);
  const q = QUALITY[quality];
  const group = useRef<THREE.Group>(null!);
  const sun = useRef<THREE.DirectionalLight>(null!);
  const assets = getAssets();

  const track = useMemo(() => {
    const t = assets.track;
    const seen = new Set<THREE.Material>();
    // maquette: every original material is converted once (shared materials map to the same result)
    const converted = new Map<THREE.Material, THREE.Material>();
    const convert = (mm: THREE.Material) => {
      let out = converted.get(mm);
      if (!out) {
        out = convertMaterial(mm as THREE.MeshStandardMaterial, materialRole(mm.name || ''));
        injectReveal(out);
        out.needsUpdate = true;
        converted.set(mm, out);
      }
      return out;
    };
    t.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const layer = `${mesh.parent?.name ?? ''} ${mesh.name}`;
      mesh.receiveShadow = /surface|terrain|structures|hedges/.test(layer);
      mesh.castShadow = false;
      if (MAQ) {
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material);
        return;
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mm of mats) if (!seen.has(mm)) { seen.add(mm); repairMaterial(mm as THREE.MeshStandardMaterial, assets.ground); }
    });
    return t;
  }, [assets.track]);

  // geographic cut-out (shared by every Monza material). realistic: region + 200 m, then a 40 m holographic band;
  // maquette: region + MAQUETTE.keep, clean cut (the plinth takes over)
  const boundary = useMemo(() => {
    const b = buildBoundary(track, assets.line.data, MAQ ? { keep: MAQUETTE.keep, band: MAQUETTE.band, shape: MAQUETTE.shape } : {});
    revealUniforms.uBoundTex.value = b.texture;
    revealUniforms.uBoundRect.value.copy(b.rect);
    revealUniforms.uBoundKeep.value = MAQ ? MAQUETTE.keep : BOUNDARY_KEEP;
    revealUniforms.uBoundBand.value = MAQ ? MAQUETTE.band : BOUNDARY_BAND;
    revealUniforms.uBoundHolo.value = MAQ ? 0 : 1;
    revealUniforms.uBoundOn.value = 1;
    return b;
  }, [track, assets.line.data]);

  const vegetation = useMemo(() => {
    if (MAQ) return null; // the maquette has no vegetation
    // clearance: no tree on the circuit — grid of racing-line samples with the paved half-width
    const d = assets.line.data; const cell = 20; const grid = new Map<string, number[]>();
    for (let i = 0; i < d.x.length; i++) { const k = Math.floor(d.x[i] / cell) + ',' + Math.floor(d.z[i] / cell); const g = grid.get(k); if (g) g.push(i); else grid.set(k, [i]); }
    const clearance = (x: number, z: number, crown: number) => {
      const gx = Math.floor(x / cell), gz = Math.floor(z / cell);
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const i of grid.get((gx + a) + ',' + (gz + b)) ?? []) {
        const half = Math.max(d.edgeLeft[i], d.edgeRight[i], 7) + 4 + crown;
        if ((d.x[i] - x) ** 2 + (d.z[i] - z) ** 2 < half * half) return true;
      }
      return false;
    };
    const v = new Vegetation(assets.vegetation, assets.vegTextures, { density: q.vegetationDensity, nearRadius: q.treeNearRadius, nearMax: q.treeNearMax, shadows: q.shadows, clearance,
      // trees beyond the holographic band are cut anyway: not planted at all
      keep: (x: number, z: number) => boundary.distanceAt(x, z) < BOUNDARY_KEEP + BOUNDARY_BAND });
    v.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) injectReveal(m);
      const im = o as THREE.InstancedMesh;
      if (im.customDepthMaterial) injectReveal(im.customDepthMaterial);
    });
    return v;
  }, [assets.vegetation, assets.vegTextures, q.vegetationDensity, q.treeNearRadius, q.treeNearMax, boundary]);

  useEffect(() => { vegetation?.setShadows(q.shadows); }, [q.shadows, vegetation]);

  useEffect(() => {
    const l = sun.current; if (!l) return;
    l.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    if (l.shadow.map) { l.shadow.map.dispose(); (l.shadow as { map: THREE.WebGLRenderTarget | null }).map = null; }
    l.castShadow = q.shadows;
  }, [q.shadowMapSize, q.shadows]);

  useFrame((state) => {
    const on = stage.worlds.monza > 0.001;
    group.current.visible = on;
    if (!on) return;
    revealUniforms.uRevealCenter.value.copy(stage.reveal.center);
    revealUniforms.uRevealRadius.value = stage.reveal.radius;
    revealUniforms.uRevealBand.value = stage.reveal.band;
    revealUniforms.uRevealMode.value = stage.reveal.mode;
    revealUniforms.uRevealTime.value = state.clock.elapsedTime;
    // sun + shadow frustum follow the action
    const l = sun.current;
    // snap the frustum centre to whole shadow-map texels in light space, so shadow edges do not
    // shimmer or crawl while the frustum follows the moving car
    const texel = 150 / q.shadowMapSize;
    const p = carFrame.position;
    const a = Math.round(p.dot(SUN_RIGHT) / texel) * texel, b = Math.round(p.dot(SUN_UP) / texel) * texel, c = p.dot(SUN_DIR);
    snapped.set(0, 0, 0).addScaledVector(SUN_RIGHT, a).addScaledVector(SUN_UP, b).addScaledVector(SUN_DIR, c);
    l.target.position.copy(snapped);
    l.position.copy(snapped).addScaledVector(SUN_DIR, 400);
    l.target.updateMatrixWorld();
    vegetation?.update(state.camera, state.clock.elapsedTime, SUN_DIR);
  }, -2);

  return (
    <group ref={group} name="MonzaWorld">
      <primitive object={track} />
      {vegetation ? <primitive object={vegetation.group} /> : null}
      {MAQ ? <><MaquettePlinth boundary={boundary} /><MaquetteTelemetry boundary={boundary} /></> : <MonzaFrontier boundary={boundary} />}
      <directionalLight
        ref={sun}
        color={MAQ ? MAQUETTE_LIGHT.sunColor : '#fff1dc'}
        intensity={MAQ ? MAQUETTE_LIGHT.sunIntensity : 3.4}
        castShadow={q.shadows}
        shadow-bias={-0.0003}
        shadow-normalBias={0.05}
        shadow-camera-left={-75}
        shadow-camera-right={75}
        shadow-camera-top={75}
        shadow-camera-bottom={-75}
        shadow-camera-near={50}
        shadow-camera-far={900}
      />
      <hemisphereLight args={MAQ ? [MAQUETTE_LIGHT.hemiSky, MAQUETTE_LIGHT.hemiGround, MAQUETTE_LIGHT.hemiIntensity] : ['#e6e6ea', '#4d5a3c', 0.75]} />
    </group>
  );
}
