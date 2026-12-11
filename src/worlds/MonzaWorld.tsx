import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getAssets } from '@/core/assets';
import { stage } from '@/core/stage';
import { usePresentation } from '@/core/store';
import { QUALITY } from '@/core/quality';
import { carFrame } from '@/engines/cameras/CameraRig';
import { injectReveal, revealUniforms } from '@/engines/track/reveal';
import { buildBoundary } from '@/engines/track/boundary';
import { MAQUETTE, materialRole } from './monza/monzaStyle';
import { convertMaterial, MAQUETTE_LIGHT } from './monza/maquetteMaterials';
import { MaquettePlinth } from './monza/MaquettePlinth';
import { MaquetteTelemetry } from './monza/MaquetteTelemetry';

/**
 * Monza as a technical scale model ("maquette"): every material of the supplied 1:1 model is converted once
 * (monza/maquetteMaterials.ts), the circuit is cut out of its surroundings and stands on a plinth with the
 * telemetry overlays. No vegetation, no satellite or natural terrain (the old realistic style was removed
 * together with its HD ground textures and vegetation data).
 */

// sun: 48° studio key for the maquette (clean reading, no road glare)
export const SUN_DIR = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 48), THREE.MathUtils.degToRad(-35));
const SUN_RIGHT = new THREE.Vector3(0, 1, 0).cross(SUN_DIR).normalize();
const SUN_UP = SUN_DIR.clone().cross(SUN_RIGHT).normalize();
const snapped = new THREE.Vector3();

export function MonzaWorld() {
  const quality = usePresentation((s) => s.quality);
  const q = QUALITY[quality];
  const group = useRef<THREE.Group>(null!);
  const sun = useRef<THREE.DirectionalLight>(null!);
  const assets = getAssets();

  const track = useMemo(() => {
    const t = assets.track;
    // every original material is converted once (shared materials map to the same result)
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
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material);
    });
    return t;
  }, [assets.track]);

  // geographic cut-out shared by every Monza material: region + MAQUETTE.keep, clean cut (the plinth takes over)
  const boundary = useMemo(() => {
    const b = buildBoundary(track, assets.line.data, { keep: MAQUETTE.keep, band: MAQUETTE.band, shape: MAQUETTE.shape });
    revealUniforms.uBoundTex.value = b.texture;
    revealUniforms.uBoundRect.value.copy(b.rect);
    revealUniforms.uBoundKeep.value = MAQUETTE.keep;
    revealUniforms.uBoundBand.value = MAQUETTE.band;
    revealUniforms.uBoundHolo.value = 0;
    revealUniforms.uBoundOn.value = 1;
    return b;
  }, [track, assets.line.data]);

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
    // sun + shadow frustum follow the action; the frustum centre snaps to whole shadow-map texels in light
    // space, so shadow edges do not shimmer or crawl while the frustum follows the moving car
    const l = sun.current;
    const texel = 150 / q.shadowMapSize;
    const p = carFrame.position;
    const a = Math.round(p.dot(SUN_RIGHT) / texel) * texel, b = Math.round(p.dot(SUN_UP) / texel) * texel, c = p.dot(SUN_DIR);
    snapped.set(0, 0, 0).addScaledVector(SUN_RIGHT, a).addScaledVector(SUN_UP, b).addScaledVector(SUN_DIR, c);
    l.target.position.copy(snapped);
    l.position.copy(snapped).addScaledVector(SUN_DIR, 400);
    l.target.updateMatrixWorld();
  }, -2);

  return (
    <group ref={group} name="MonzaWorld">
      <primitive object={track} />
      <MaquettePlinth boundary={boundary} />
      <MaquetteTelemetry boundary={boundary} />
      <directionalLight
        ref={sun}
        color={MAQUETTE_LIGHT.sunColor}
        intensity={MAQUETTE_LIGHT.sunIntensity}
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
      <hemisphereLight args={[MAQUETTE_LIGHT.hemiSky, MAQUETTE_LIGHT.hemiGround, MAQUETTE_LIGHT.hemiIntensity]} />
    </group>
  );
}
