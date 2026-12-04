import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getAssets } from '@/core/assets';
import { stage } from '@/core/stage';
import { engineWorld } from './layout';
import { ROLLER } from './layout';
import { buildSf26Engine, sf26ExplodeK, sf26PartOffset, type Sf26PartId } from './sf26EngineGeo';

/**
 * The SF-26's own power unit and rear wheel on the engine-bay stand (scene "THE HEART OF POWER"):
 *  - the V6 hybrid engine modelled inside public/models/sf26.glb (cut out by sf26Engine.ts), split into six
 *    parts that fly apart and back together (stage.v.explode), each part tinted when its power term is on screen;
 *  - the SF-26 rear wheel (node wheel_RL of the same model) spinning on the chassis-dyno roller;
 *  - a schematic ERS block (MGU-K + battery: not separated in the car model, so drawn as a hologram);
 *  - power flows as particle streams: combustion (P_m), electric (P_e), wheels (P_w).
 * stage.v keys: explode, hlIce, hlEle, hlOut, heat, flowIce, flowEle, flowOut, ers, wheel, wheelSpin, phase.
 */
const v = (k: string, d = 0) => stage.v[k] ?? d;

/** bay-local placement of the engine (the engine-local frame is the car frame re-centred on the engine) */
export const SF26_ENGINE = { pos: new THREE.Vector3(0, 1.02, 0.15), scale: 1.25 };
/** the SF-26 rear wheel on the roller (bay-local) — radius 0,358 m from public/models/sf26.rig.json */
export const SF26_WHEEL = { center: new THREE.Vector3(0, ROLLER.r + 0.358, -2.0), r: 0.358, halfWidth: 0.17 };
/** schematic ERS block, engine-local */
/** energy store (battery): in an F1 car it sits under the fuel cell, ahead of the engine, low in the chassis —
 *  the SF-26 model has no battery mesh, so the pack is drawn there (engine-local, car metres) */
export const ERS_POS = new THREE.Vector3(0, -0.36, 0.66);
/** MGU-K: bolted to the lower front-left of the block, geared to the crankshaft */
export const MGUK_POS = new THREE.Vector3(0.2, -0.2, 0.4);
/** live (exploded) positions of the battery and the MGU-K, engine-local */
export const ersLive = { battery: ERS_POS.clone(), mguk: MGUK_POS.clone() };

/** current part centroids (engine-local, exploded), written every frame for labels and flows */
export const sf26Live: Record<Sf26PartId, THREE.Vector3> = { core: new THREE.Vector3(), rear: new THREE.Vector3(), top: new THREE.Vector3(), front: new THREE.Vector3(), left: new THREE.Vector3(), right: new THREE.Vector3() };
/** engine-local point → world */
export const sf26World = (p: THREE.Vector3, out = new THREE.Vector3()) =>
  engineWorld(SF26_ENGINE.pos.x + p.x * SF26_ENGINE.scale, SF26_ENGINE.pos.y + p.y * SF26_ENGINE.scale, SF26_ENGINE.pos.z + p.z * SF26_ENGINE.scale, out);
const toEngine = (bay: THREE.Vector3, out = new THREE.Vector3()) => out.copy(bay).sub(SF26_ENGINE.pos).divideScalar(SF26_ENGINE.scale);

const TINT: Record<string, THREE.Color> = { ice: new THREE.Color('#ff2a1a'), ele: new THREE.Color('#e2c486'), out: new THREE.Color('#ffe4d6'), heat: new THREE.Color('#ff5a1a') };
const PART_TINT: Record<Sf26PartId, [string, string][]> = {
  core: [['hlIce', 'ice']], top: [['hlIce', 'ice']], front: [],
  rear: [['hlOut', 'out']], left: [['heat', 'heat']], right: [['heat', 'heat']],
};

function findGenerics(root: THREE.Object3D): THREE.Mesh | null {
  let hit: THREE.Mesh | null = null;
  root.traverse((o) => { const m = o as THREE.Mesh; if (!hit && m.isMesh && (m.material as THREE.Material)?.name === 'sf25_generics' && m.parent?.name === 'body') hit = m; });
  return hit;
}

function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}

/** particle stream along a polyline whose vertices are recomputed every frame (positions = f(phase)) */
function useFlow(n: number, color: string, size: number) {
  return useMemo(() => {
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const mat = new THREE.PointsMaterial({ color, size, map: dotTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false, fog: false });
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 6;
    const lens: number[] = [];
    const update = (path: THREE.Vector3[], phase: number, speed: number, opacity: number) => {
      pts.visible = opacity > 0.01; mat.opacity = opacity; if (!pts.visible) return;
      lens.length = 0; let tot = 0; for (let i = 1; i < path.length; i++) { const l = path[i].distanceTo(path[i - 1]); lens.push(l); tot += l; }
      const a = geo.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < n; k++) {
        let d = (((k / n + phase * speed) % 1) + 1) % 1 * tot; let s = 0;
        while (s < lens.length - 1 && d > lens[s]) { d -= lens[s]; s++; }
        const f = lens[s] > 0 ? Math.min(1, d / lens[s]) : 0; const p0 = path[s], p1 = path[s + 1];
        a.setXYZ(k, p0.x + (p1.x - p0.x) * f, p0.y + (p1.y - p0.y) * f + Math.sin(k * 2.3 + phase * 6) * 0.006, p0.z + (p1.z - p0.z) * f);
      }
      a.needsUpdate = true;
    };
    return { pts, update, dispose: () => { geo.dispose(); mat.map?.dispose(); mat.dispose(); } };
  }, [n, color, size]);
}

export function Sf26Engine() {
  const built = useMemo(() => {
    const { car } = getAssets();
    const src = findGenerics(car.model);
    if (!src) return null;
    const geo = buildSf26Engine(src.geometry);
    const base = src.material as THREE.MeshStandardMaterial;
    const ids = Object.keys(geo.parts) as Sf26PartId[];
    const mats = Object.fromEntries(ids.map((id) => { const m = base.clone(); m.emissive = new THREE.Color(0, 0, 0); m.emissiveIntensity = 1; m.envMapIntensity = 1.1; return [id, m]; })) as Record<Sf26PartId, THREE.MeshStandardMaterial>;
    // the SF-26 rear wheel (tyre, rim, hub, disc) cloned from the car model, without the hologram twins
    const wheelNode = car.model.getObjectByName('wheel_RL');
    const wheel = wheelNode ? wheelNode.clone(true) : new THREE.Group();
    wheel.position.set(0, 0, 0); wheel.quaternion.identity(); wheel.scale.setScalar(1);
    const drop: THREE.Object3D[] = [];
    wheel.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.material === car.holoMaterial) drop.push(m); else if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    drop.forEach((o) => o.removeFromParent());
    return { geo, mats, ids, wheel };
  }, []);
  useEffect(() => () => { if (!built) return; built.ids.forEach((id) => { built.geo.parts[id].geometry.dispose(); built.mats[id].dispose(); }); }, [built]);

  const parts = useRef<Record<string, THREE.Mesh | null>>({});
  const engine = useRef<THREE.Group>(null!);
  const spin = useRef<THREE.Group>(null!);
  const ers = useRef<THREE.Group>(null!);
  const ersMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#e2c486', transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), []);
  const ersEdge = useMemo(() => new THREE.LineBasicMaterial({ color: '#f0d9a2', transparent: true, opacity: 0.9, toneMapped: false }), []);
  const ersGeo = useMemo(() => { const b = new THREE.BoxGeometry(0.52, 0.11, 0.4); return { box: b, edges: new THREE.EdgesGeometry(b), cells: new THREE.EdgesGeometry(new THREE.BoxGeometry(0.52, 0.11, 0.4, 6, 1, 4)) }; }, []);
  // physical ERS: carbon battery casing with a machined lid, MGU-K body with cooling fins, orange HV cable
  const ersPhys = useMemo(() => {
    const carbon = new THREE.MeshPhysicalMaterial({ color: '#1a1d22', roughness: 0.35, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
    const alu = new THREE.MeshPhysicalMaterial({ color: '#9aa0a8', roughness: 0.3, metalness: 1 });
    const hv = new THREE.MeshStandardMaterial({ color: '#ff6a00', roughness: 0.55, metalness: 0 });
    const glow = new THREE.MeshStandardMaterial({ color: '#000000', emissive: new THREE.Color('#e2c486'), emissiveIntensity: 0, roughness: 0.4 });
    const pack = new THREE.BoxGeometry(0.5, 0.1, 0.38); const lid = new THREE.BoxGeometry(0.46, 0.012, 0.34); lid.translate(0, 0.056, 0);
    const mot = new THREE.CylinderGeometry(0.06, 0.06, 0.2, 32); mot.rotateX(Math.PI / 2);
    const fins = new THREE.CylinderGeometry(0.068, 0.068, 0.012, 32); fins.rotateX(Math.PI / 2);
    return { carbon, alu, hv, glow, pack, lid, mot, fins };
  }, []);
  const packRef = useRef<THREE.Group>(null!); const mgukRef = useRef<THREE.Group>(null!); const cableRef = useRef<THREE.Mesh>(null!);
  const heatLight = useRef<THREE.PointLight>(null!);
  const flowIce = useFlow(70, '#ff3a22', 0.05), flowEle = useFlow(50, '#f0d29a', 0.045), flowOut = useFlow(70, '#fff0e6', 0.05);
  useEffect(() => () => { flowIce.dispose(); flowEle.dispose(); flowOut.dispose(); ersMat.dispose(); ersEdge.dispose(); ersGeo.box.dispose(); ersGeo.edges.dispose(); ersGeo.cells.dispose(); }, [flowIce, flowEle, flowOut, ersMat, ersEdge, ersGeo]);

  const tmp = useMemo(() => ({ o: new THREE.Vector3(), hub: new THREE.Vector3(), patch: new THREE.Vector3(), path: [] as THREE.Vector3[], c: new THREE.Color() }), []);
  useFrame(() => {
    if (!built) return;
    const e = v('explode');
    for (const id of built.ids) {
      const m = parts.current[id]; if (!m) continue;
      sf26PartOffset(id, e, tmp.o); m.position.copy(tmp.o);
      sf26Live[id].copy(built.geo.parts[id].centroid).add(tmp.o);
      // tint = strongest active power term of this part
      const mat = built.mats[id]; tmp.c.setRGB(0, 0, 0);
      for (const [k, tint] of PART_TINT[id]) { const w = v(k); if (w > 0.001) tmp.c.lerp(TINT[tint], Math.min(1, w)); }
      const pulse = 0.75 + 0.25 * Math.sin(v('phase') * 5.5);
      mat.emissive.copy(tmp.c).multiplyScalar(0.26 * pulse);
    }
    spin.current.rotation.x = v('wheelSpin');
    // ERS hologram
    const eo = v('ers'); ers.current.visible = eo > 0.01; ersMat.opacity = 0.03 + 0.1 * eo * (0.8 + 0.2 * Math.sin(v('phase') * 4)); ersEdge.opacity = 0.7 * eo;
    // ERS parts follow the exploded view (battery down/forward, MGU-K out to the left)
    const ke = sf26ExplodeK(e, 0.2);
    ersLive.battery.copy(ERS_POS).add(tmp.o.set(0, -0.06 * ke, 0.2 * ke)); ersLive.mguk.copy(MGUK_POS).add(tmp.o.set(0.24 * ke, 0.02 * ke, 0.06 * ke));
    packRef.current.position.copy(ersLive.battery); ers.current.position.copy(ersLive.battery); mgukRef.current.position.copy(ersLive.mguk);
    ersPhys.glow.emissiveIntensity = 1.6 * eo * (0.7 + 0.3 * Math.sin(v('phase') * 4));
    // HV cable: rebuilt only while the parts move
    if (cableRef.current.userData.k !== ke) {
      cableRef.current.userData.k = ke;
      const a = ersLive.battery.clone().add(new THREE.Vector3(0.2, 0.05, -0.12)), b = ersLive.mguk.clone().add(new THREE.Vector3(0, -0.04, 0.1));
      const mid = a.clone().lerp(b, 0.5).add(new THREE.Vector3(0.06, -0.06, 0.04));
      cableRef.current.geometry.dispose();
      cableRef.current.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([a, mid, b]), 24, 0.011, 8, false);
    }
    heatLight.current.intensity = 1.6 * v('heat') * (0.7 + 0.3 * Math.sin(v('phase') * 9));
    // flows (engine-local coordinates, the Points live inside the engine group)
    toEngine(SF26_WHEEL.center, tmp.hub); toEngine(tmp.patch.copy(SF26_WHEEL.center).setY(SF26_WHEEL.center.y - SF26_WHEEL.r + 0.02), tmp.patch);
    const ph = v('phase');
    flowIce.update([sf26Live.top.clone().setY(sf26Live.core.y + 0.1), sf26Live.core, sf26Live.rear], ph, 0.45, v('flowIce'));
    flowEle.update([ersLive.battery, ersLive.mguk, sf26Live.core.clone().setZ(sf26Live.core.z + 0.2), sf26Live.core], ph, 0.5, v('flowEle'));
    flowOut.update([sf26Live.rear, sf26Live.rear.clone().setZ(sf26Live.rear.z - 0.35), tmp.hub.clone().setZ(tmp.hub.z + 0.25), tmp.hub, tmp.patch], ph, 0.5, v('flowOut'));
    engine.current.visible = true;
  });

  if (!built) return null;
  return (
    <>
      <group ref={engine} position={SF26_ENGINE.pos} scale={SF26_ENGINE.scale}>
        {built.ids.map((id) => (
          <mesh key={id} ref={(m) => { parts.current[id] = m; }} geometry={built.geo.parts[id].geometry} material={built.mats[id]} castShadow receiveShadow />
        ))}
        <group ref={packRef} position={ERS_POS}>
          <mesh geometry={ersPhys.pack} material={ersPhys.carbon} castShadow receiveShadow />
          <mesh geometry={ersPhys.lid} material={ersPhys.glow} />
        </group>
        <group ref={mgukRef} position={MGUK_POS}>
          <mesh geometry={ersPhys.mot} material={ersPhys.alu} castShadow />
          {[-0.06, -0.03, 0, 0.03, 0.06].map((z) => <mesh key={z} geometry={ersPhys.fins} material={ersPhys.alu} position={[0, 0, z]} />)}
          <mesh material={ersPhys.glow} position={[0, 0, 0.105]}><cylinderGeometry args={[0.045, 0.045, 0.01, 24]} /></mesh>
        </group>
        <mesh ref={cableRef} material={ersPhys.hv} castShadow><bufferGeometry /></mesh>
        <group ref={ers} position={ERS_POS} visible={false}>
          <mesh geometry={ersGeo.box} material={ersMat} renderOrder={5} />
          <lineSegments geometry={ersGeo.cells} material={ersEdge} renderOrder={5} />
        </group>
        <pointLight ref={heatLight} position={[0, 0.05, -0.2]} color="#ff5a1a" distance={1.6} decay={2} intensity={0} />
        <primitive object={flowIce.pts} />
        <primitive object={flowEle.pts} />
        <primitive object={flowOut.pts} />
      </group>
      <group position={SF26_WHEEL.center}>
        <group ref={spin}>
          <primitive object={built.wheel} />
        </group>
      </group>
    </>
  );
}
