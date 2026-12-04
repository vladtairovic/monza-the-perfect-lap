import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { stage } from '@/core/stage';
import { box, cyl, cylX, cylZ, merge, place, placeIn, rotZAt, torusZ, tube, type Vec3 } from './geo';
import { puMaterials, createHighlightMaterial, type PuMaterials } from './materials';
import { ANCHOR, PU, V6, bankAngle, bankZ, partOffset, pistonOffset, sliderCrank, throwAngle, type PartId } from './layout';

/**
 * GENERIC HYBRID V6 TURBO (schematic, not the car's drawings). Built procedurally from primitives, merged per
 * material, one group per exploded part. Driven by stage.v (scene 07):
 *   explode 0..1 · crank (rad) · hlIce / hlEle / hlOut (analysis highlight 0..1) · heat (loss glow 0..1) ·
 *   cells (battery cells glow) · phase (s, scan animation).
 */
type MatKey = keyof PuMaterials;
type Pieces = Partial<Record<MatKey, THREE.BufferGeometry[]>>;
interface BuiltPart { meshes: [THREE.BufferGeometry, MatKey][]; hull: THREE.BufferGeometry }

const v = (k: string, d = 0) => stage.v[k] ?? d;
const add = (p: Pieces, k: MatKey, g: THREE.BufferGeometry) => { (p[k] ??= []).push(g); };
function finish(p: Pieces): BuiltPart {
  const meshes: [THREE.BufferGeometry, MatKey][] = [];
  const all: THREE.BufferGeometry[] = [];
  for (const k of Object.keys(p) as MatKey[]) {
    const list = p[k]!;
    all.push(...list.map((g) => g.clone()));
    meshes.push([merge(list), k]);
  }
  return { meshes, hull: merge(all) };
}
const bankM = (b: 0 | 1) => rotZAt(bankAngle(b), 0, 0, bankZ(b));
/** outboard side (bank-local x sign) */
const ob = (b: 0 | 1) => (b === 0 ? 1 : -1);
/** counterweight: half disc in the XY plane centred on direction angle `dir` (atan2 convention), extruded along Z */
function halfDisc(r: number, depth: number, dir: number) {
  const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.absarc(0, 0, r, dir - Math.PI / 2, dir + Math.PI / 2, false); sh.lineTo(0, 0);
  return new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 14 }).translate(0, 0, -depth / 2);
}
const flat = (g: THREE.BufferGeometry) => { const n = g.toNonIndexed(); n.computeVertexNormals(); g.dispose(); return n; };

// ------------------------------------------------------------------------------------------------
function buildBlock(): BuiltPart {
  const p: Pieces = {};
  add(p, 'alu', place(box(0.3, 0.2, V6.blockLen), [0, -0.03, 0]));
  add(p, 'alu', place(box(0.25, 0.05, 0.36), [0, -0.155, 0]));
  for (const s of [1, -1]) for (const z of [-0.15, -0.05, 0.05, 0.15]) add(p, 'alu', place(box(0.012, 0.15, 0.014), [s * 0.155, -0.045, z]));
  for (const b of [0, 1] as const) {
    const M = bankM(b);
    add(p, 'alu', placeIn(box(V6.bankW, V6.deck - 0.05, V6.blockLen - 0.02), M, [0, (V6.deck + 0.05) / 2, 0]));
    for (const z of [-0.14, -0.035, 0.07, 0.17]) add(p, 'alu', placeIn(box(0.01, 0.1, 0.012), M, [ob(b) * (V6.bankW / 2 + 0.004), 0.12, z - 0.0175]));
    add(p, 'aluMachined', placeIn(box(V6.bankW + 0.004, 0.006, V6.blockLen - 0.016), M, [0, V6.deck - 0.003, 0])); // machined deck face
  }
  add(p, 'alu', place(cylZ(0.165, 0.03, 40), [0, -0.01, -0.215]));
  add(p, 'alu', place(box(0.26, 0.22, 0.02), [0, -0.02, 0.205]));
  add(p, 'anodised', place(box(0.27, 0.012, 0.37), [0, -0.183, 0])); // sump rail
  for (const x of [-0.1, 0, 0.1]) add(p, 'steel', place(cylZ(0.008, 0.012, 10), [x, 0.07, 0.218])); // cover bolts
  return finish(p);
}
function buildHead(b: 0 | 1): BuiltPart {
  const p: Pieces = {}; const M = bankM(b);
  add(p, 'alu', placeIn(box(0.15, 0.08, 0.38), M, [0, 0.23, 0]));
  for (const z of V6.cylZ) add(p, 'alu', placeIn(cylX(0.022, 0.03, 18), M, [ob(b) * 0.088, 0.215, z]));
  for (const z of [-0.18, 0.18]) add(p, 'aluMachined', placeIn(cylZ(0.028, 0.012, 24), M, [0, 0.245, z + Math.sign(z) * 0.006])); // cam journals
  return finish(p);
}
function buildCover(b: 0 | 1): BuiltPart {
  const p: Pieces = {}; const M = bankM(b);
  add(p, 'carbon', placeIn(new RoundedBoxGeometry(0.135, 0.06, 0.37, 3, 0.02), M, [0, 0.3, 0]));
  for (const z of V6.cylZ) add(p, 'anodised', placeIn(cyl(0.012, 0.03, 14), M, [-ob(b) * 0.02, 0.343, z]));
  add(p, 'gold', placeIn(box(0.14, 0.004, 0.06), M, [0, 0.271, -0.16])); // heat foil at the turbine end
  return finish(p);
}
function buildCrank(): BuiltPart {
  const p: Pieces = {};
  for (const z of [0.16, 0.0525, -0.0525, -0.16]) add(p, 'steel', place(cylZ(0.024, 0.03, 24), [0, 0, z]));
  V6.cylZ.forEach((z, i) => {
    const a = throwAngle(0, i); const px = V6.crankR * Math.sin(a), py = V6.crankR * Math.cos(a);
    add(p, 'aluMachined', place(cylZ(0.019, 0.05, 20), [px, py, z]));
    for (const dz of [-0.031, 0.031]) {
      add(p, 'steel', place(box(0.05, 0.055, 0.012), [px * 0.55, py * 0.55, z + dz], [0, 0, -a]));
      add(p, 'steel', place(halfDisc(0.058, 0.012, Math.atan2(-Math.cos(a), -Math.sin(a))), [0, 0, z + dz]));
    }
  });
  add(p, 'steel', place(cylZ(0.018, 0.06, 18), [0, 0, 0.2]));
  add(p, 'anodised', place(cylZ(0.04, 0.012, 32), [0, 0, 0.226]));
  add(p, 'steel', place(cylZ(0.055, 0.016, 32), [0, 0, -0.19]));
  return finish(p);
}
function buildTurbo(): BuiltPart {
  const p: Pieces = {}; const y = ANCHOR.turbine.y;
  add(p, 'aluMachined', place(torusZ(0.045, 0.022, 36, 12), [0, y, 0.15]));
  add(p, 'aluMachined', place(cylZ(0.05, 0.02, 32), [0, y, 0.15]));
  add(p, 'aluMachined', place(cylZ(0.034, 0.06, 28), [0, y, 0.19]));
  add(p, 'anodised', place(cylZ(0.03, 0.003, 28), [0, y, 0.221]));
  add(p, 'steel', place(cylZ(0.014, 0.26, 16), [0, y, 0]));
  add(p, 'anodised', place(cylZ(0.028, 0.06, 24), [0, y, 0.02]));
  add(p, 'gold', place(cylZ(0.036, 0.07, 28), [0, y, -0.075]));
  add(p, 'inconel', place(torusZ(0.045, 0.024, 36, 12), [0, y, -0.15]));
  add(p, 'inconel', place(cylZ(0.05, 0.026, 32), [0, y, -0.15]));
  add(p, 'exhaust', tube([new THREE.Vector3(0, y + 0.01, -0.17), new THREE.Vector3(0, y + 0.05, -0.25), new THREE.Vector3(0, y + 0.11, -0.31), ANCHOR.tailpipe.clone()], 0.028, 24, 16));
  return finish(p);
}
/** exhaust primary runners of one bank: head ports → collector → turbine inlet */
export function exhaustPath(b: 0 | 1, i: number) {
  const s = ob(b); const z = V6.cylZ[i] + bankZ(b);
  const R = new THREE.Matrix4().makeRotationZ(bankAngle(b));
  const port = new THREE.Vector3(s * 0.103, 0.215, 0).applyMatrix4(R).setZ(z);
  const out = new THREE.Vector3(s * 0.03, 0, 0).applyMatrix4(R).add(port);
  return [port, out, new THREE.Vector3(s * 0.272, 0.06, z - 0.03), new THREE.Vector3(s * 0.282, 0.07, -0.17), new THREE.Vector3(s * 0.17, 0.17, -0.235), new THREE.Vector3(s * 0.07, ANCHOR.turbine.y, -0.175)];
}
function buildExhaust(b: 0 | 1): BuiltPart {
  const p: Pieces = {};
  for (let i = 0; i < 3; i++) add(p, 'exhaust', tube(exhaustPath(b, i), 0.016, 40, 10));
  const c = exhaustPath(b, 0)[3];
  add(p, 'gold', place(cylZ(0.03, 0.08, 20), [c.x, c.y, c.z + 0.02])); // heat-shield sleeve on the collector
  return finish(p);
}
function buildMguk(): BuiltPart {
  const p: Pieces = {}; const a = ANCHOR.mguk; const at = (dz: number): Vec3 => [a.x, a.y, a.z + dz];
  add(p, 'carbon', place(cylZ(0.058, 0.18, 36), at(0)));
  for (const dz of [-0.09, 0.09]) add(p, 'steel', place(cylZ(0.062, 0.02, 36), at(dz)));
  for (let k = 0; k < 5; k++) add(p, 'alu', place(cylZ(0.064, 0.006, 36), at(-0.05 + k * 0.025)));
  add(p, 'anodised', place(cylZ(0.022, 0.03, 18), at(0.112)));
  add(p, 'alu', place(box(0.2, 0.05, 0.025), [0.105, -0.045, 0.3])); // gear-train housing to the crank nose
  add(p, 'hv', tube([new THREE.Vector3(a.x + 0.02, a.y - 0.05, a.z + 0.09), new THREE.Vector3(a.x - 0.02, a.y - 0.085, a.z + 0.15), new THREE.Vector3(0.12, -0.115, 0.36), new THREE.Vector3(0.1, -0.075, 0.4)], 0.009, 24, 8));
  return finish(p);
}
function buildBattery(): { part: BuiltPart; cells: THREE.InstancedMesh } {
  const p: Pieces = {}; const a = ANCHOR.battery;
  add(p, 'carbon', place(new RoundedBoxGeometry(0.4, 0.12, 0.26, 2, 0.012), [a.x, a.y, a.z]));
  add(p, 'anodised', place(box(0.38, 0.008, 0.24), [a.x, a.y + 0.062, a.z]));
  for (const x of [-0.08, 0.08]) add(p, 'hv', place(cyl(0.012, 0.02, 14), [x + 0.02, a.y + 0.07, a.z - 0.09]));
  add(p, 'gold', place(box(0.402, 0.03, 0.262), [a.x, a.y - 0.035, a.z]));
  const part = finish(p);
  const cells = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.008, 0.05), puMaterials().cells, 15);
  const m = new THREE.Matrix4(); let k = 0;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { m.makeTranslation(a.x - 0.144 + i * 0.072, a.y + 0.068, a.z - 0.066 + j * 0.066); cells.setMatrixAt(k++, m); }
  return { part, cells };
}
function buildGearbox(): BuiltPart {
  const p: Pieces = {};
  add(p, 'titanium', place(cylZ(0.15, 0.08, 40, 0.13), [0, -0.02, -0.26]));
  const casing = flat(new THREE.CylinderGeometry(0.09 * Math.SQRT2, 0.13 * Math.SQRT2, 0.42, 4).rotateY(Math.PI / 4).rotateX(-Math.PI / 2));
  add(p, 'carbon', place(casing, [0, -0.02, -0.51]));
  for (const z of [-0.36, -0.46, -0.56]) { const hw = 0.13 - 0.04 * ((-0.3 - z) / 0.42) + 0.006; add(p, 'titanium', place(box(2 * hw, 2 * hw, 0.012), [0, -0.02, z])); }
  add(p, 'titanium', place(box(0.24, 0.16, 0.12), [0, -0.03, -0.68]));
  add(p, 'steel', place(cylX(0.024, 0.44, 20), [0, -0.04, -0.68]));
  for (const s of [1, -1]) add(p, 'rubber', place(cylX(0.034, 0.05, 20), [s * 0.2, -0.04, -0.68]));
  add(p, 'steel', place(cylZ(0.022, 0.16, 20), [0, ANCHOR.output.y, -0.8]));
  add(p, 'steel', place(cylZ(0.045, 0.014, 28), [0, ANCHOR.output.y, ANCHOR.output.z]));
  add(p, 'anodised', place(box(0.1, 0.05, 0.12), [0, 0.105, -0.46]));
  add(p, 'gold', place(box(0.2, 0.004, 0.16), [0, 0.118, -0.3])); // heat foil under the turbine
  return finish(p);
}

// ------------------------------------------------------------------------------------------------
const PARTS: { id: PartId | 'block'; hl: 'ice' | 'ele' | 'out' | null }[] = [
  { id: 'block', hl: 'ice' }, { id: 'headL', hl: 'ice' }, { id: 'headR', hl: 'ice' }, { id: 'coverL', hl: 'ice' }, { id: 'coverR', hl: 'ice' },
  { id: 'crank', hl: 'ice' }, { id: 'turbo', hl: 'ice' }, { id: 'exhaustL', hl: null }, { id: 'exhaustR', hl: null },
  { id: 'mguk', hl: 'ele' }, { id: 'battery', hl: 'ele' }, { id: 'gearbox', hl: 'out' },
];

export function PowerUnit() {
  const mats = puMaterials();
  const built = useMemo(() => {
    const bat = buildBattery();
    const b: Record<string, BuiltPart> = {
      block: buildBlock(), headL: buildHead(0), headR: buildHead(1), coverL: buildCover(0), coverR: buildCover(1),
      crank: buildCrank(), turbo: buildTurbo(), exhaustL: buildExhaust(0), exhaustR: buildExhaust(1),
      mguk: buildMguk(), battery: bat.part, gearbox: buildGearbox(),
    };
    // pistons + rods (instanced, six each)
    const piston = merge([place(cyl(V6.boreR, V6.pistonH, 32), [0, 0.008, 0]), place(cyl(V6.boreR * 0.94, 0.004, 32), [0, 0.022, 0]), place(cylZ(0.009, 0.07, 12), [0, 0, 0])]);
    const rod = merge([place(box(0.014, 0.085, 0.01), [0, V6.rodL / 2, 0]), place(cylZ(0.022, 0.016, 20), [0, 0, 0]), place(cylZ(0.012, 0.014, 16), [0, V6.rodL, 0])]);
    return { parts: b, cells: bat.cells, piston, rod };
  }, []);
  const hl = useMemo(() => ({ ice: createHighlightMaterial('#ff2a1a'), ele: createHighlightMaterial('#e0c27e'), out: createHighlightMaterial('#ffdbcc') }), []);
  useEffect(() => () => {
    Object.values(built.parts).forEach((p) => { p.meshes.forEach(([g]) => g.dispose()); p.hull.dispose(); });
    built.piston.dispose(); built.rod.dispose(); built.cells.geometry.dispose();
    Object.values(hl).forEach((m) => m.dispose());
  }, [built, hl]);

  const groups = useRef<Record<string, THREE.Group | null>>({});
  const crankSpin = useRef<THREE.Group>(null!);
  const pistons = useRef<THREE.InstancedMesh>(null!);
  const rods = useRef<THREE.InstancedMesh>(null!);
  const pistonsHl = useRef<THREE.InstancedMesh>(null!);
  const rodsHl = useRef<THREE.InstancedMesh>(null!);
  const heatLight = useRef<THREE.PointLight>(null!);
  const overlays = useRef({ ice: new Set<THREE.Object3D>(), ele: new Set<THREE.Object3D>(), out: new Set<THREE.Object3D>() });
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), o: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), z: new THREE.Vector3(0, 0, 1) }), []);

  useEffect(() => { // share the instance matrices with the highlight overlays
    pistonsHl.current.instanceMatrix = pistons.current.instanceMatrix;
    rodsHl.current.instanceMatrix = rods.current.instanceMatrix;
  }, []);

  useFrame(() => {
    if (stage.worlds.engine <= 0.001) return;
    const e = v('explode'); const theta = v('crank'); const time = v('phase');
    for (const { id } of PARTS) {
      const g = groups.current[id]; if (!g || id === 'block') continue;
      partOffset(id as PartId, e, g.position);
    }
    crankSpin.current.rotation.z = -theta;
    // slider-crank kinematics (pistons/rods follow their bores when pulled out)
    let k = 0;
    for (const b of [0, 1] as const) {
      const off = pistonOffset(b, e, tmp.o);
      for (let i = 0; i < 3; i++, k++) {
        const z = V6.cylZ[i] + bankZ(b);
        const sc = sliderCrank(throwAngle(theta, i), b);
        tmp.q.setFromAxisAngle(tmp.z, bankAngle(b));
        tmp.m.compose(tmp.p.set(sc.qx, sc.qy, z).add(off), tmp.q, tmp.s); pistons.current.setMatrixAt(k, tmp.m);
        tmp.q.setFromAxisAngle(tmp.z, sc.rodAngle);
        tmp.m.compose(tmp.p.set(sc.px, sc.py, z).add(off), tmp.q, tmp.s); rods.current.setMatrixAt(k, tmp.m);
      }
    }
    pistons.current.instanceMatrix.needsUpdate = true; rods.current.instanceMatrix.needsUpdate = true;
    // highlights
    const pulse = 0.85 + 0.15 * Math.sin(time * 5.0);
    hl.ice.uniforms.uOpacity.value = v('hlIce') * pulse; hl.ele.uniforms.uOpacity.value = v('hlEle') * pulse; hl.out.uniforms.uOpacity.value = v('hlOut') * pulse;
    hl.ice.uniforms.uTime.value = hl.ele.uniforms.uTime.value = hl.out.uniforms.uTime.value = time;
    for (const kind of ['ice', 'ele', 'out'] as const) { const on = hl[kind].uniforms.uOpacity.value > 0.002; overlays.current[kind].forEach((o) => { o.visible = on; }); }
    pistonsHl.current.visible = rodsHl.current.visible = hl.ice.uniforms.uOpacity.value > 0.002;
    // loss as heat: exhaust + turbine glow, warm light on the neighbouring parts
    const heat = v('heat'); const flick = 0.9 + 0.1 * Math.sin(time * 13.0) * Math.sin(time * 7.3);
    mats.exhaust.emissiveIntensity = heat * 1.6 * flick; mats.inconel.emissiveIntensity = heat * 1.1 * flick;
    heatLight.current.intensity = heat * 0.9 * flick;
    mats.cells.emissiveIntensity = v('cells') * (1.4 + 0.6 * Math.sin(time * 4.0));
  });

  const overlayOf = (id: string, kind: 'ice' | 'ele' | 'out' | null) => (kind ? <mesh geometry={built.parts[id].hull} material={hl[kind]} renderOrder={3} visible={false} ref={(m) => { if (m) overlays.current[kind].add(m); }} /> : null);
  const meshesOf = (id: string) => built.parts[id].meshes.map(([g, k], i) => <mesh key={i} geometry={g} material={mats[k]} castShadow receiveShadow />);

  return (
    <group position={PU.pos} scale={PU.scale} name="PowerUnit">
      {PARTS.map(({ id, hl: kind }) => (
        <group key={id} ref={(g) => { groups.current[id] = g; }}>
          {id === 'crank'
            ? <group ref={crankSpin}>{meshesOf(id)}{overlayOf(id, kind)}</group>
            : <>{meshesOf(id)}{overlayOf(id, kind)}</>}
          {id === 'battery' && <primitive object={built.cells} />}
          {id === 'turbo' && <pointLight ref={heatLight} position={[0, ANCHOR.turbine.y + 0.05, -0.25]} color="#ff4a1c" intensity={0} distance={1.2} decay={2} />}
        </group>
      ))}
      <instancedMesh ref={pistons} args={[built.piston, mats.aluMachined, 6]} castShadow frustumCulled={false} />
      <instancedMesh ref={rods} args={[built.rod, mats.titanium, 6]} castShadow frustumCulled={false} />
      <instancedMesh ref={pistonsHl} args={[built.piston, hl.ice, 6]} renderOrder={3} frustumCulled={false} visible={false} />
      <instancedMesh ref={rodsHl} args={[built.rod, hl.ice, 6]} renderOrder={3} frustumCulled={false} visible={false} />
    </group>
  );
}

/** current world position of a PU-local anchor attached to part `id` (labels, flows) */
export function partAnchor(id: PartId | null, local: THREE.Vector3, out = new THREE.Vector3()) {
  out.copy(local);
  if (id) out.add(partOffset(id, v('explode'), new THREE.Vector3()));
  return out;
}
