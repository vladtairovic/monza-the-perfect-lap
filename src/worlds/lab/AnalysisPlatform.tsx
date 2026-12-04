import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { TABLE_TOP, EMITTERS } from './labLayout';
import {
  createPedestal, createBezel, createPods, createBolts, createSubstrate, createGlass, createLightRings, createSurfaceFx,
  createContactShadow, platformUniforms, SUBSTRATE_Y,
} from './platformMaterials';

/** only the platform is drawn into the key light's (static) shadow map */
export const PLATFORM_SHADOW_LAYER = 7;

/**
 * THE ANALYSIS ROOM — holographic engineering table.
 *  · black brushed-titanium pedestal (foot ring, shadow gap, grooved cone, slotted waist, turned flare)
 *  · machined natural-titanium bezel (engraved angular scale, notches, status LEDs, ring-1 channel, LED groove)
 *  · engraved anodised substrate under a smoked-glass top (upper face exactly at TABLE_TOP)
 *  · three concentric light rings (bezel channel, two under the glass), lip LED strip, 6 emitter pods with lenses
 *  · soft overhead key (static, platform-only shadow), two red rims, baked contact shadow
 * Driven by stage.lab: table (power), room (key/rims), boot (synchronised ring pulses), scan (sweep over the glass).
 */
export function AnalysisPlatform() {
  const parts = useMemo(() => {
    const pedestal = createPedestal();
    const bezel = createBezel();
    const pods = createPods();
    const bolts = createBolts();
    const substrate = createSubstrate();
    const glass = createGlass();
    const rings = createLightRings(EMITTERS);
    const fx = createSurfaceFx();
    const contact = createContactShadow();
    return { pedestal, bezel, pods, bolts, substrate, glass, rings, fx, contact };
  }, []);

  const boltMesh = useRef<THREE.InstancedMesh>(null!);
  const podMesh = useRef<THREE.InstancedMesh>(null!);
  const pedestalMesh = useRef<THREE.Mesh>(null!);
  const bezelMesh = useRef<THREE.Mesh>(null!);
  const substrateMesh = useRef<THREE.Mesh>(null!);
  const fxMesh = useRef<THREE.Mesh>(null!);
  const key = useRef<THREE.SpotLight>(null!);
  const rimA = useRef<THREE.SpotLight>(null!);
  const rimB = useRef<THREE.SpotLight>(null!);
  const keyTarget = useMemo(() => new THREE.Object3D(), []);
  const wasVisible = useRef(false);

  useLayoutEffect(() => {
    // bolts: 24 on the bezel top (every 15°, aligned with the ring-1 breaks), 16 on the foot ring
    const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const p = new THREE.Vector3(); const s = new THREE.Vector3(1, 1, 1); const up = new THREE.Vector3(0, 1, 0);
    let i = 0;
    const put = (r: number, phi: number, y: number) => { p.set(r * Math.sin(phi), y, r * Math.cos(phi)); q.setFromAxisAngle(up, phi); boltMesh.current.setMatrixAt(i++, m.compose(p, q, s)); };
    for (let k = 0; k < 24; k++) put(1.925, (k / 24) * Math.PI * 2, 0.96);
    for (let k = 0; k < 16; k++) put(1.232, ((k + 0.5) / 16) * Math.PI * 2, 0.052);
    boltMesh.current.instanceMatrix.needsUpdate = true;
    boltMesh.current.computeBoundingSphere();
    EMITTERS.forEach((e, k) => { p.set(e.x, TABLE_TOP, e.z); q.setFromAxisAngle(up, Math.atan2(e.x, e.z)); podMesh.current.setMatrixAt(k, m.compose(p, q, s)); });
    podMesh.current.instanceMatrix.needsUpdate = true;
    podMesh.current.computeBoundingSphere();
    // static, platform-only shadow map for the overhead key
    for (const o of [pedestalMesh.current, bezelMesh.current, substrateMesh.current]) o.layers.enable(PLATFORM_SHADOW_LAYER);
    const k = key.current;
    k.target = keyTarget;
    k.shadow.camera.layers.set(PLATFORM_SHADOW_LAYER);
    k.shadow.autoUpdate = false; k.shadow.needsUpdate = true;
    for (const r of [rimA.current, rimB.current]) r.target = keyTarget;
  }, [keyTarget]);

  useEffect(() => () => {
    const P = parts;
    for (const x of [P.pedestal, P.bezel, P.contact]) x.textures.forEach((t) => t.dispose());
    for (const x of [P.pedestal, P.bezel, P.pods, P.bolts, P.substrate, P.glass, P.rings, P.fx, P.contact]) { x.geometry.dispose(); x.material.dispose(); }
  }, [parts]);

  useFrame((state) => {
    const L = stage.lab;
    const U = platformUniforms;
    U.uTime.value = state.clock.elapsedTime;
    U.uTable.value = L.table; U.uBoot.value = L.boot; U.uScan.value = L.scan;
    parts.bezel.material.emissiveIntensity = 1.5 * L.table;
    fxMesh.current.visible = (L.scan > 0.0005 && L.scan < 0.9995) || (L.boot > 0.001 && L.boot < 0.999);
    key.current.intensity = 170 * L.room;
    rimA.current.intensity = 24 * L.room;
    rimB.current.intensity = 15 * L.room;
    // re-render the static shadow whenever the lab becomes visible (cheap, platform only). The casters only
    // cast while that update is pending, so other shadow-casting lights (stage key) never re-draw the platform
    const vis = stage.worlds.lab > 0.001;
    if (vis && !wasVisible.current) key.current.shadow.needsUpdate = true;
    wasVisible.current = vis;
    const casting = key.current.shadow.needsUpdate;
    if (pedestalMesh.current.castShadow !== casting) for (const o of [pedestalMesh.current, bezelMesh.current, substrateMesh.current]) o.castShadow = casting;
  });

  const P = parts;
  return (
    <group name="AnalysisPlatform">
      <mesh ref={pedestalMesh} geometry={P.pedestal.geometry} material={P.pedestal.material} castShadow receiveShadow />
      <mesh ref={bezelMesh} geometry={P.bezel.geometry} material={P.bezel.material} castShadow receiveShadow />
      <mesh ref={substrateMesh} geometry={P.substrate.geometry} material={P.substrate.material} position-y={SUBSTRATE_Y} rotation-x={-Math.PI / 2} castShadow />
      <mesh geometry={P.rings.geometry} material={P.rings.material} renderOrder={1} />
      <mesh geometry={P.glass.geometry} material={P.glass.material} position-y={TABLE_TOP} rotation-x={-Math.PI / 2} renderOrder={2} />
      <mesh ref={fxMesh} geometry={P.fx.geometry} material={P.fx.material} position-y={TABLE_TOP + 0.0006} rotation-x={-Math.PI / 2} renderOrder={2} visible={false} />
      <instancedMesh ref={podMesh} args={[P.pods.geometry, P.pods.material, EMITTERS.length]} castShadow={false} receiveShadow />
      <instancedMesh ref={boltMesh} args={[P.bolts.geometry, P.bolts.material, 40]} />
      <mesh geometry={P.contact.geometry} material={P.contact.material} position-y={0.0025} renderOrder={0} />

      <primitive object={keyTarget} position={[0, 0.85, 0]} />
      {/* soft overhead key: high, wide penumbra, offset toward the camera arcs so its mirror point stays off the glass
          for the scene-04 pull-back / orbits and the scene-05 / 15 orbits (no specular hot spot on the top) */}
      <spotLight ref={key} position={[1.0, 6.8, 2.4]} angle={0.31} penumbra={0.95} decay={2} color="#fff0ea" intensity={0}
        castShadow shadow-mapSize={[1024, 1024]} shadow-bias={-0.0004} shadow-normalBias={0.03} shadow-radius={7} shadow-blurSamples={16}
        shadow-camera-near={3.5} shadow-camera-far={9.5} />
      {/* red contour lights, below the glass plane (they can never mirror in the top) and behind the usual camera arcs */}
      <spotLight ref={rimA} position={[-2.6, 0.55, -3.4]} angle={0.3} penumbra={1} decay={2} color="#ff2a1a" intensity={0} />
      <spotLight ref={rimB} position={[-3.9, 0.6, 1.2]} angle={0.3} penumbra={1} decay={2} color="#ff3a22" intensity={0} />
    </group>
  );
}
