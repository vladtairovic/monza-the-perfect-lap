import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { dataTexture, normalFromHeight, hash2, vnoise } from '@/worlds/lab/platformKit';
import { box, cyl, cylX, merge, place, torusZ } from './geo';
import { puMaterials } from './materials';
import { PU, ROLLER, puBay, engineWorld } from './layout';

/**
 * THE ENGINE BAY — a dark precision build / dyno cell (bay-local frame, see layout.ts):
 * epoxy floor with a cast-iron T-slot bedplate, central engine stand, chassis-dyno roller, perforated acoustic
 * walls with vertical light slots, a control-room window with test-bench monitors, overhead linear lights and a
 * halo frame over the stand, gantry crane, tool cabinets and a laser-tracker calibration rig aimed at the block.
 * stage.v.bay (0..1) powers the fixtures up in sequence; stage.v.laser shows the tracker beam.
 */
const v = (k: string, d = 0) => stage.v[k] ?? d;

// ------------------------------------------------------------------------------------------------
// textures
function floorRough() {
  const N = 256; const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const n = vnoise(x / 18, y / 18, N / 18, N / 18) * 0.6 + vnoise(x / 4, y / 4, N / 4, N / 4) * 0.4;
    const o = (y * N + x) * 4; d[o] = 255; d[o + 1] = Math.round((0.22 + n * 0.3) * 255); d[o + 2] = 255; d[o + 3] = 255;
  }
  const t = dataTexture(d, N, N, { wrapS: true, wrapT: true }); t.repeat.set(10, 10); return t;
}
/** T-slot bedplate: one texture tile = 0.4 m with two slots running along Z (v) */
function bedplateTextures() {
  const N = 256; const hf = new Float32Array(N * N); const col = new Uint8Array(N * N * 4); const r = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const sx = (x % (N / 2)) / (N / 2); // 0..1 across one 0.2 m slot pitch
    const slot = Math.abs(sx - 0.5) < 0.07; const lip = Math.abs(Math.abs(sx - 0.5) - 0.07) < 0.012;
    const n = vnoise(x / 7, y / 7, N / 7, N / 7);
    hf[y * N + x] = slot ? -1 : lip ? -0.3 : n * 0.04;
    const c = slot ? 10 : Math.round(52 + n * 14 + (hash2(x, y) - 0.5) * 6);
    const o = (y * N + x) * 4; col[o] = c; col[o + 1] = c; col[o + 2] = Math.round(c * 1.03); col[o + 3] = 255;
    r[o] = 255; r[o + 1] = Math.round((slot ? 0.8 : 0.42 + n * 0.12 + (Math.sin(y * 0.9) * 0.02)) * 255); r[o + 2] = 255; r[o + 3] = 255;
  }
  const map = dataTexture(col, N, N, { wrapS: true, wrapT: true, srgb: true });
  const rough = dataTexture(r, N, N, { wrapS: true, wrapT: true });
  const normal = dataTexture(normalFromHeight(hf, N, N, 2.5, true, true), N, N, { wrapS: true, wrapT: true });
  for (const t of [map, rough, normal]) t.repeat.set(2.6 / 0.4, 3.7 / 0.4);
  return { map, rough, normal };
}
/** perforated acoustic panel (dots) */
function perforated() {
  const N = 64; const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (x % 16) - 8, dy = (y % 16) - 8; const hole = dx * dx + dy * dy < 9;
    const c = hole ? 6 : 34; const o = (y * N + x) * 4; d[o] = c; d[o + 1] = c; d[o + 2] = Math.round(c * 1.05); d[o + 3] = 255;
  }
  const t = dataTexture(d, N, N, { wrapS: true, wrapT: true, srgb: true }); t.repeat.set(10, 36); return t;
}
/** test-bench monitor UI (abstract traces, no numbers) */
function monitorTexture(seed: number) {
  const c = document.createElement('canvas'); c.width = 384; c.height = 224;
  const g = c.getContext('2d')!;
  g.fillStyle = '#05080b'; g.fillRect(0, 0, 384, 224);
  g.strokeStyle = 'rgba(234,244,255,0.10)'; g.lineWidth = 1;
  for (let x = 16; x < 384; x += 32) { g.beginPath(); g.moveTo(x, 16); g.lineTo(x, 208); g.stroke(); }
  for (let y = 16; y < 224; y += 32) { g.beginPath(); g.moveTo(16, y); g.lineTo(368, y); g.stroke(); }
  const trace = (color: string, f: (u: number) => number, w = 2) => { g.strokeStyle = color; g.lineWidth = w; g.beginPath(); for (let i = 0; i <= 120; i++) { const u = i / 120; const y = 200 - f(u) * 170; if (i) g.lineTo(16 + u * 352, y); else g.moveTo(16, y); } g.stroke(); };
  trace('rgba(255,42,26,0.95)', (u) => Math.sin(Math.min(1, u * 1.15) * Math.PI * 0.5) * (0.85 - 0.25 * Math.max(0, u - 0.8)) + 0.02 * Math.sin(u * 60 + seed));
  trace('rgba(198,167,106,0.9)', (u) => 0.25 + 0.5 * u * Math.exp(-u * 1.2) + 0.015 * Math.sin(u * 47 + seed * 3));
  trace('rgba(234,244,255,0.5)', (u) => 0.12 + 0.05 * Math.sin(u * 9 + seed), 1);
  g.fillStyle = 'rgba(255,42,26,0.8)'; g.fillRect(16, 8, 60 + seed * 20, 3);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// ------------------------------------------------------------------------------------------------
const ROOM = { x0: -6.2, x1: 7, z0: -7, z1: 6, h: 6 };
const BARS_X = [-3.6, -1.8, 1.8, 3.6];
const HALO = { y: 3.3, w: 2.0, d: 3.6, z: -0.45 };

export function EngineBay() {
  const mats = puMaterials();
  const res = useMemo(() => {
    const bed = bedplateTextures();
    const m = {
      floor: new THREE.MeshPhysicalMaterial({ color: '#0b0d10', metalness: 0.0, roughness: 1, roughnessMap: floorRough(), clearcoat: 0.6, clearcoatRoughness: 0.18 }),
      bed: new THREE.MeshStandardMaterial({ color: '#ffffff', map: bed.map, metalness: 0.75, roughness: 1, roughnessMap: bed.rough, normalMap: bed.normal, normalScale: new THREE.Vector2(0.8, 0.8) }),
      wall: new THREE.MeshStandardMaterial({ color: '#ffffff', map: perforated(), metalness: 0.35, roughness: 0.72 }),
      graphite: new THREE.MeshStandardMaterial({ color: '#16191d', metalness: 0.6, roughness: 0.48 }),
      paint: new THREE.MeshStandardMaterial({ color: '#23272c', metalness: 0.45, roughness: 0.4 }),
      line: new THREE.MeshStandardMaterial({ color: '#8d7748', metalness: 0.2, roughness: 0.65 }),
      glass: new THREE.MeshPhysicalMaterial({ color: '#06090c', metalness: 0.1, roughness: 0.04, clearcoat: 1, transparent: true, opacity: 0.55 }),
      lamp: new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }),
      slot: new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }),
      beam: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a1a').multiplyScalar(3), toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }),
      monitors: [0, 1, 2].map((i) => new THREE.MeshBasicMaterial({ map: monitorTexture(i), toneMapped: false, color: new THREE.Color(0, 0, 0) })),
    };
    // --- static geometry, merged per material -------------------------------------------------------
    const W = ROOM;
    const wallPanels: THREE.BufferGeometry[] = [];
    for (let z = W.z0 + 0.7; z < W.z1 - 0.5; z += 1.25) wallPanels.push(place(box(0.06, 4.2, 1.15), [W.x0 + 0.03, 2.35, z]));
    for (let x = W.x0 + 1.0; x < W.x1 - 0.5; x += 1.25) {
      if (x > -2.2 && x < 2.6) continue; // control-room window on the gauge wall
      wallPanels.push(place(box(1.15, 4.2, 0.06), [x, 2.35, W.z0 + 0.03]));
    }
    for (let x = W.x0 + 1.0; x < W.x1 - 0.5; x += 1.25) wallPanels.push(place(box(1.15, 4.2, 0.06), [x, 2.35, W.z1 - 0.03]));
    const graphite: THREE.BufferGeometry[] = [
      place(box(0.3, 6, 13.2), [W.x0 - 0.15, 3, -0.5]), place(box(13.6, 6, 0.3), [0.4, 3, W.z1 + 0.15]),
      // gauge wall around the control-room window opening (x −2.3…2.7, y 1.8…3.05)
      place(box(4.1, 6, 0.3), [-4.35, 3, W.z0 - 0.15]), place(box(4.5, 6, 0.3), [4.95, 3, W.z0 - 0.15]),
      place(box(5.0, 1.8, 0.3), [0.2, 0.9, W.z0 - 0.15]), place(box(5.0, 2.95, 0.3), [0.2, 4.525, W.z0 - 0.15]),
      // control room shell
      place(box(5.0, 3.2, 0.1), [0.2, 2.4, W.z0 - 2.4]), place(box(0.1, 3.2, 2.4), [-2.3, 2.4, W.z0 - 1.2]), place(box(0.1, 3.2, 2.4), [2.7, 2.4, W.z0 - 1.2]),
      place(box(5.0, 0.1, 2.4), [0.2, 3.6, W.z0 - 1.2]),
      place(box(13.6, 0.2, 13.6), [0.4, W.h, -0.5]),
      // window frame (gauge wall)
      place(box(4.9, 1.9, 0.06), [0.2, 0.85 + 0.0, W.z0 + 0.03]), place(box(4.9, 1.75, 0.06), [0.2, 3.95 + 0.0, W.z0 + 0.03]),
      place(box(0.12, 1.2, 0.14), [-2.25, 2.4, W.z0 + 0.07]), place(box(0.12, 1.2, 0.14), [2.65, 2.4, W.z0 + 0.07]),
      // skirting
      place(box(0.12, 0.26, 13.2), [W.x0 + 0.06, 0.13, -0.5]), place(box(13.2, 0.26, 0.12), [0.4, 0.13, W.z0 + 0.06]), place(box(13.2, 0.26, 0.12), [0.4, 0.13, W.z1 - 0.06]),
      // control room interior (behind the glass)
      place(box(5.2, 0.12, 2.2), [0.2, 1.05, W.z0 - 1.25]), place(box(4.6, 0.8, 0.6), [0.2, 1.4, W.z0 - 1.0]),
    ];
    // gantry crane (rails along Z, bridge along X over the stand, hoist)
    const iBeam = (len: number, axis: 'x' | 'z', x: number, y: number, z: number) => {
      const L = axis === 'x' ? [len, 0, 0] : [0, 0, len];
      const g = (w: number, h: number, dy: number) => place(box(axis === 'x' ? L[0] : w, h, axis === 'z' ? L[2] : w), [x, y + dy, z]);
      return [g(0.22, 0.02, 0.15), g(0.02, 0.28, 0), g(0.22, 0.02, -0.15)];
    };
    const gantry = [...iBeam(12, 'z', -2.6, 4.75, -0.5), ...iBeam(12, 'z', 2.6, 4.75, -0.5), ...iBeam(5.6, 'x', 0, 4.42, HALO.z)];
    for (const x of [-2.6, 2.6]) for (const z of [-5.8, 4.8]) gantry.push(place(box(0.05, 1.3, 0.05), [x, 5.45, z]));
    const hoist = [place(box(0.34, 0.36, 0.3), [0, 4.06, HALO.z]), place(cyl(0.09, 0.3, 20), [0, 3.86, HALO.z]).rotateX(0), place(box(0.06, 0.1, 0.06), [0, 2.82, HALO.z])];
    const hoistGold = [place(box(0.345, 0.05, 0.305), [0, 4.12, HALO.z]), place(box(5.6, 0.04, 0.005), [0, 4.36, HALO.z + 0.112])];
    const cable = [place(cyl(0.007, 1.0, 8), [0, 3.25, HALO.z]), place(torusZ(0.045, 0.01, 20, 8), [0, 2.72, HALO.z])];
    // halo light frame over the stand + hangers
    const halo = [
      place(box(HALO.w, 0.05, 0.07), [0, HALO.y, HALO.z - HALO.d / 2]), place(box(HALO.w, 0.05, 0.07), [0, HALO.y, HALO.z + HALO.d / 2]),
      place(box(0.07, 0.05, HALO.d), [-HALO.w / 2, HALO.y, HALO.z]), place(box(0.07, 0.05, HALO.d), [HALO.w / 2, HALO.y, HALO.z]),
    ];
    const haloHousing = halo.map((g) => g.clone().translate(0, 0.045, 0));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) haloHousing.push(place(cyl(0.004, W.h - HALO.y - 0.1, 6), [sx * HALO.w / 2, (W.h + HALO.y) / 2, HALO.z + sz * HALO.d / 2]));
    // engine stand (bay-local, holds the block's crankcase sides)
    const yokeZ = -0.13;
    const blockSideY = PU.pos.y - 0.09 * PU.scale;
    const stand = [
      place(box(0.56, 0.03, 0.56), [0, 0.065, yokeZ]), place(cyl(0.065, 0.36, 28), [0, 0.26, yokeZ]),
      place(box(0.52, 0.05, 0.1), [0, 0.455, yokeZ]),
      place(box(0.03, blockSideY - 0.455, 0.08), [0.215, (blockSideY + 0.455) / 2, yokeZ]), place(box(0.03, blockSideY - 0.455, 0.08), [-0.215, (blockSideY + 0.455) / 2, yokeZ]),
      place(box(0.03, 0.06, 0.1), [0.2, blockSideY, yokeZ]), place(box(0.03, 0.06, 0.1), [-0.2, blockSideY, yokeZ]),
    ];
    const standGold = [place(cyl(0.068, 0.025, 28), [0, 0.4, yokeZ])];
    // dyno roller pit
    const pit = [
      place(box(0.9, 0.02, 0.06), [0, 0.01, ROLLER.center.z - 0.3]), place(box(0.9, 0.02, 0.06), [0, 0.01, ROLLER.center.z + 0.3]),
      place(box(0.06, 0.02, 0.66), [-0.45, 0.01, ROLLER.center.z]), place(box(0.06, 0.02, 0.66), [0.45, 0.01, ROLLER.center.z]),
      place(box(0.08, 0.16, 0.2), [-0.39, 0.08, ROLLER.center.z]), place(box(0.08, 0.16, 0.2), [0.39, 0.08, ROLLER.center.z]),
    ];
    // safety line around the test area (painted, not emissive)
    const lines = [
      place(box(3.6, 0.002, 0.05), [0, 0.001, -2.85]), place(box(3.6, 0.002, 0.05), [0, 0.001, 2.0]),
      place(box(0.05, 0.002, 4.85), [-1.8, 0.001, -0.425]), place(box(0.05, 0.002, 4.85), [1.8, 0.001, -0.425]),
    ];
    // tool cabinets on the +Z wall (bodies, drawer fronts, gold handles)
    const cab: THREE.BufferGeometry[] = []; const drawers: THREE.BufferGeometry[] = []; const handles: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      const x = -3.4 + i * 0.95; const z = W.z1 - 0.34;
      cab.push(place(box(0.9, 1.0, 0.56), [x, 0.5, z]), place(box(0.92, 0.03, 0.58), [x, 1.015, z]));
      for (let j = 0; j < 5; j++) {
        const h = j < 3 ? 0.14 : 0.2; const y = 0.13 + [0, 0.155, 0.31, 0.5, 0.715][j];
        drawers.push(place(box(0.84, h - 0.012, 0.012), [x, y + h / 2, z - 0.286]));
        handles.push(place(box(0.5, 0.012, 0.018), [x, y + h - 0.025, z - 0.3]));
      }
    }
    // tall tool board above the cabinets
    cab.push(place(box(3.7, 1.5, 0.04), [-1.98, 2.0, W.z1 - 0.1]));
    // laser tracker on a tripod (calibration rig)
    const TR = new THREE.Vector3(-1.55, 0, 1.75);
    const head = new THREE.Vector3(TR.x, 1.32, TR.z);
    const tripod: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.4; const foot = new THREE.Vector3(TR.x + Math.sin(a) * 0.42, 0, TR.z + Math.cos(a) * 0.42);
      const top = new THREE.Vector3(TR.x, 1.12, TR.z); const mid = foot.clone().add(top).multiplyScalar(0.5); const len = foot.distanceTo(top);
      const g = cyl(0.012, len, 8); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().sub(foot).normalize())); g.translate(mid.x, mid.y, mid.z);
      tripod.push(g);
    }
    tripod.push(place(cyl(0.05, 0.08, 20), [TR.x, 1.15, TR.z]), place(box(0.14, 0.18, 0.12), [head.x, head.y, head.z]));
    const lens = [place(cylX(0.045, 0.04, 24), [head.x + 0.08, head.y + 0.02, head.z])];
    const target = puBay(new THREE.Vector3(0.11, 0.06, 0.216));
    const beamStart = new THREE.Vector3(head.x + 0.1, head.y + 0.02, head.z);
    const beamLen = beamStart.distanceTo(target);
    const beamGeo = cyl(0.0014, beamLen, 6); beamGeo.translate(0, beamLen / 2, 0);
    const beamQ = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), target.clone().sub(beamStart).normalize());
    // fixtures: ceiling bars (instanced, per-bar power-up), wall light slots, window monitors
    const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 0.03, 9), m.lamp, BARS_X.length);
    BARS_X.forEach((x, i) => bars.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 5.55, -0.5)));
    const slotsList: [number, number, number][] = [];
    for (const z of [-4.9, -2.4, 0.1, 2.6]) slotsList.push([ROOM.x0 + 0.07, 2.35, z]);
    for (const x of [3.95, 5.2]) slotsList.push([x, 2.35, ROOM.z0 + 0.07]);
    const slots = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 3.9, 0.04), m.slot, slotsList.length);
    slotsList.forEach((p, i) => slots.setMatrixAt(i, new THREE.Matrix4().makeTranslation(...p)));
    return {
      m, bars, slots, haloGeo: merge(halo), beamGeo, beamStart, beamQ, target,
      geos: {
        wall: merge(wallPanels), graphite: merge(graphite), gantry: merge(gantry), hoist: merge(hoist), hoistGold: merge(hoistGold), cable: merge(cable),
        haloHousing: merge(haloHousing), stand: merge(stand), standGold: merge(standGold), pit: merge(pit), lines: merge(lines),
        cab: merge(cab), drawers: merge(drawers), handles: merge(handles), tripod: merge(tripod), lens: merge(lens),
        roller: cylX(ROLLER.r, ROLLER.len, 48),
      },
    };
  }, []);
  useEffect(() => () => {
    Object.values(res.geos).forEach((g) => g.dispose()); res.haloGeo.dispose(); res.beamGeo.dispose(); res.bars.geometry.dispose(); res.slots.geometry.dispose();
    res.m.monitors.forEach((mm) => { mm.map?.dispose(); mm.dispose(); });
  }, [res]);

  const key = useRef<THREE.SpotLight>(null!);
  const halo = useRef<THREE.RectAreaLight>(null!);
  const rimA = useRef<THREE.RectAreaLight>(null!);
  const rimB = useRef<THREE.RectAreaLight>(null!);
  const fill = useRef<THREE.HemisphereLight>(null!);
  const roller = useRef<THREE.Mesh>(null!);
  const beam = useRef<THREE.Mesh>(null!);
  const colTmp = useMemo(() => new THREE.Color(), []);
  const puCenter = useMemo(() => engineWorld(PU.pos.x, PU.pos.y, PU.pos.z), []);
  const haloMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), []);

  useFrame(() => {
    if (stage.worlds.engine <= 0.001) return;
    const bay = v('bay', 1);
    const on = (t0: number) => THREE.MathUtils.clamp((bay - t0) / 0.25, 0, 1);
    // fixtures ignite in sequence: halo → key → ceiling bars → wall slots
    const kOn = on(0.15);
    key.current.intensity = 60 * kOn; key.current.target.position.copy(puCenter); key.current.target.updateMatrixWorld();
    halo.current.intensity = 2.2 * on(0.0);
    rimA.current.intensity = 6 * on(0.35); rimB.current.intensity = 3 * on(0.35);
    fill.current.intensity = 0.25 * on(0.2);
    BARS_X.forEach((_, i) => res.bars.setColorAt(i, colTmp.setScalar(2.4 * on(0.3 + i * 0.1))));
    if (res.bars.instanceColor) res.bars.instanceColor.needsUpdate = true;
    res.m.slot.color.setRGB(1.0, 0.93, 0.86).multiplyScalar(0.55 * on(0.6));
    res.m.monitors.forEach((mm, i) => mm.color.setScalar(0.85 * on(0.5 + i * 0.08)));
    haloMat.color.setRGB(1, 0.96, 0.9).multiplyScalar(3.2 * on(0.0));
    roller.current.rotation.x = -v('wheelSpin') * 2.2;
    res.m.beam.opacity = v('laser') * 0.45 * (0.85 + 0.15 * Math.sin(v('phase') * 31));
    beam.current.visible = res.m.beam.opacity > 0.002;
  });
  const g = res.geos; const m = res.m;

  return (
    <group name="EngineBay">
      {/* lights */}
      <spotLight ref={key} position={[2.7, 4.7, 2.3]} angle={0.42} penumbra={0.75} decay={2} color="#fff1e4" intensity={0} castShadow shadow-mapSize={[1024, 1024]} shadow-bias={-0.0004} shadow-normalBias={0.02} shadow-radius={4} shadow-camera-near={2} shadow-camera-far={12} />
      <rectAreaLight ref={halo} position={[0, HALO.y - 0.03, HALO.z]} rotation={[-Math.PI / 2, 0, 0]} width={HALO.w} height={HALO.d} color="#fff3e8" intensity={0} />
      <rectAreaLight ref={rimA} position={[-2.3, 1.3, -1.9]} width={0.4} height={2.2} color="#ff3a22" intensity={0} onUpdate={(l) => l.lookAt(puCenter)} />
      <rectAreaLight ref={rimB} position={[-1.9, 1.7, 2.5]} width={0.4} height={2.0} color="#ffd6a8" intensity={0} onUpdate={(l) => l.lookAt(puCenter)} />
      <hemisphereLight ref={fill} args={['#fff4ee', '#120806', 0]} />
      {/* floor + bedplate */}
      <mesh rotation-x={-Math.PI / 2} position={[0.4, 0, -0.5]} material={m.floor} receiveShadow><planeGeometry args={[13.6, 13.6]} /></mesh>
      <mesh position={[0, 0.025, -0.1]} material={m.bed} receiveShadow castShadow><boxGeometry args={[2.6, 0.05, 3.7]} /></mesh>
      <mesh geometry={g.lines} material={m.line} receiveShadow />
      {/* room */}
      <mesh geometry={g.wall} material={m.wall} receiveShadow />
      <mesh geometry={g.graphite} material={m.graphite} />
      <primitive object={res.slots} />
      <mesh position={[0.2, 2.42, ROOM.z0 + 0.02]} material={m.glass}><planeGeometry args={[4.8, 1.2]} /></mesh>
      {m.monitors.map((mm, i) => <mesh key={i} position={[-1.2 + i * 1.4, 2.25, ROOM.z0 - 0.75]} rotation-x={-0.12} material={mm}><planeGeometry args={[1.1, 0.64]} /></mesh>)}
      {/* ceiling fixtures + crane */}
      <primitive object={res.bars} />
      <mesh geometry={res.haloGeo} material={haloMat} />
      <mesh geometry={g.haloHousing} material={m.graphite} />
      <mesh geometry={g.gantry} material={m.paint} />
      <mesh geometry={g.hoist} material={m.paint} castShadow />
      <mesh geometry={g.hoistGold} material={mats.gold} />
      <mesh geometry={g.cable} material={mats.steel} />
      {/* engine stand, dyno roller */}
      <mesh geometry={g.stand} material={m.paint} castShadow receiveShadow />
      <mesh geometry={g.standGold} material={mats.gold} />
      <mesh geometry={g.pit} material={m.graphite} receiveShadow />
      <mesh ref={roller} position={ROLLER.center} geometry={g.roller} material={mats.steel} receiveShadow />
      {/* cabinets */}
      <mesh geometry={g.cab} material={m.graphite} receiveShadow />
      <mesh geometry={g.drawers} material={m.paint} />
      <mesh geometry={g.handles} material={mats.gold} />
      {/* laser tracker */}
      <mesh geometry={g.tripod} material={mats.anodised} castShadow />
      <mesh geometry={g.lens} material={mats.gold} />
      <mesh ref={beam} geometry={res.beamGeo} material={m.beam} position={res.beamStart} quaternion={res.beamQ} visible={false} renderOrder={6} />
    </group>
  );
}
