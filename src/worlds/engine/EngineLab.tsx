import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { GatedContactShadows, GatedReflectorMaterial } from '@/engines/shaders/gated';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { usePresentation } from '@/core/store';
import { QUALITY } from '@/core/quality';
import { ROLLER, engineWorld } from './layout';
import { SF26_ENGINE } from './Sf26Engine';

/**
 * THE ENGINE LAB — futuristic Formula 1 engineering lab for the power-unit scene (replaces the earlier dyno
 * cell). Infinite dark void (the floor fades out radially; no walls, no hanging cables or fixtures in view), a
 * brushed-steel platform with carbon-fibre inlays, machined bolts and a red light groove, a titanium cradle
 * bolted under the engine, braided hoses from a service column, the chassis-dyno module for the SF-26 wheel.
 * Light comes from hidden sources (overhead soft box, key with soft shadows, red indirect uplights, cool rim);
 * contact shadows and a baked occlusion map ground every part, and only the emissive strips bloom.
 * stage.v.bay (0..1) powers the lab up in sequence.
 */
const v = (k: string, d = 0) => stage.v[k] ?? d;
const PLAT = { x: 3.2, z0: -1.5, z1: 1.75, h: 0.14, r: 0.28 };

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** 2×2 twill carbon weave: colour + roughness */
function carbonTextures() {
  const N = 256, cell = 32;
  const weave = (g: CanvasRenderingContext2D, light: string, dark: string) => {
    for (let y = 0; y < N; y += cell) for (let x = 0; x < N; x += cell) {
      const k = ((x / cell + Math.floor(y / cell)) % 4) < 2;
      const grd = k ? g.createLinearGradient(x, y, x + cell, y) : g.createLinearGradient(x, y, x, y + cell);
      grd.addColorStop(0, dark); grd.addColorStop(0.5, light); grd.addColorStop(1, dark);
      g.fillStyle = grd; g.fillRect(x, y, cell, cell);
    }
  };
  return { map: canvasTex(N, N, (g) => weave(g, '#2c3036', '#0c0e11')), rough: canvasTex(N, N, (g) => weave(g, '#5a5a5a', '#8a8a8a'), false) };
}
/** brushed metal: fine streaks (roughness variation) */
function brushedRough(seed = 7) {
  let s = seed; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return canvasTex(512, 64, (g) => {
    g.fillStyle = '#6e6e6e'; g.fillRect(0, 0, 512, 64);
    for (let i = 0; i < 900; i++) { const y = rnd() * 64; const a = 0.05 + rnd() * 0.12; g.fillStyle = rnd() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`; g.fillRect(0, y, 512, 0.6 + rnd()); }
  }, false);
}
/** baked contact occlusion on the platform top (darker under the engine) */
function occlusionMap() {
  return canvasTex(256, 256, (g) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
    const grd = g.createRadialGradient(128, 112, 0, 128, 112, 96); grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  }, false);
}
let alphaCache: THREE.Texture | null = null;
function floorAlpha() {
  if (alphaCache) return alphaCache;
  alphaCache = canvasTex(256, 256, (g) => {
    const grd = g.createRadialGradient(128, 128, 8, 128, 128, 128);
    grd.addColorStop(0, '#fff'); grd.addColorStop(0.35, '#bbb'); grd.addColorStop(0.75, '#222'); grd.addColorStop(1, '#000');
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  }, false);
  alphaCache.wrapS = alphaCache.wrapT = THREE.ClampToEdgeWrapping;
  return alphaCache;
}
function roundedRect(w: number, d: number, r: number) {
  const s = new THREE.Shape(); const x = -w / 2, y = -d / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + d - r);
  s.quadraticCurveTo(x + w, y + d, x + w - r, y + d); s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
/** merge geometries with position / normal / uv into one non-indexed geometry */
function mergeGeos(list: THREE.BufferGeometry[]) {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0; parts.forEach((g) => { n += g.attributes.position.count; });
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const sz = name === 'uv' ? 2 : 3; const arr = new Float32Array(n * sz); let o = 0;
    for (const g of parts) { const a = g.attributes[name]; if (a) arr.set(a.array as Float32Array, o); o += g.attributes.position.count * sz; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, sz));
  }
  parts.forEach((g, i) => { if (g !== list[i]) g.dispose(); }); list.forEach((g) => g.dispose());
  out.computeBoundingSphere();
  return out;
}

export function EngineLab() {
  const quality = usePresentation((s) => s.quality);
  const q = QUALITY[quality];
  const res = useMemo(() => {
    const carbon = carbonTextures(); carbon.map.repeat.set(3, 3); carbon.rough.repeat.set(3, 3);
    const brushed = brushedRough(); brushed.repeat.set(2, 6);
    const m = {
      steel: new THREE.MeshPhysicalMaterial({ color: '#8b9097', metalness: 1, roughness: 0.32, roughnessMap: brushed, clearcoat: 0.25, clearcoatRoughness: 0.3, envMapIntensity: 0.9 }),
      steelTop: new THREE.MeshPhysicalMaterial({ color: '#5d6168', metalness: 1, roughness: 0.38, roughnessMap: brushed, aoMap: occlusionMap(), aoMapIntensity: 1, envMapIntensity: 0.7 }),
      titanium: new THREE.MeshPhysicalMaterial({ color: '#7e848e', metalness: 1, roughness: 0.28, iridescence: 0.15, iridescenceIOR: 1.6, envMapIntensity: 1 }),
      carbon: new THREE.MeshPhysicalMaterial({ color: '#ffffff', map: carbon.map, roughnessMap: carbon.rough, roughness: 1, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.9 }),
      braid: new THREE.MeshPhysicalMaterial({ color: '#3a3d42', metalness: 0.85, roughness: 0.45, envMapIntensity: 0.8 }),
      dark: new THREE.MeshStandardMaterial({ color: '#0b0c0e', roughness: 0.55, metalness: 0.4 }),
      glowRed: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a1a'), toneMapped: false }),
      glowWhite: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff'), toneMapped: false }),
    };
    const w = PLAT.x, d = PLAT.z1 - PLAT.z0, zc = (PLAT.z0 + PLAT.z1) / 2;
    const slab = new THREE.ExtrudeGeometry(roundedRect(w, d, PLAT.r), { depth: PLAT.h - 0.03, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 3, curveSegments: 24 });
    slab.rotateX(-Math.PI / 2); slab.translate(0, 0.015, zc);
    const top = new THREE.ShapeGeometry(roundedRect(w - 0.12, d - 0.12, PLAT.r - 0.06), 24);
    { const uv = top.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / w + 0.5, uv.getY(i) / d + 0.5); }
    top.rotateX(-Math.PI / 2); top.translate(0, PLAT.h + 0.001, zc);
    top.setAttribute('uv2', top.attributes.uv.clone());
    const inlays = mergeGeos([-1, 1].map((sx) => { const g = new THREE.BoxGeometry(0.62, 0.004, 2.2); g.translate(sx * 1.08, PLAT.h + 0.003, zc + 0.05); return g; }));
    const groove = new THREE.ExtrudeGeometry(roundedRect(w + 0.05, d + 0.05, PLAT.r + 0.02), { depth: 0.012, bevelEnabled: false, curveSegments: 24 });
    groove.rotateX(-Math.PI / 2); groove.translate(0, 0.02, zc);
    // machined bolts on a ring inside the edge
    const pts = roundedRect(w - 0.16, d - 0.16, PLAT.r - 0.08).getSpacedPoints(Math.round((2 * (w + d)) / 0.22));
    const bolts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.014, 0.014, 0.008, 6), m.titanium, pts.length);
    pts.forEach((p, i) => bolts.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, PLAT.h + 0.005, -p.y + zc)));
    // titanium cradle under the engine
    const under = SF26_ENGINE.pos.y - 0.36 * SF26_ENGINE.scale; const ez = SF26_ENGINE.pos.z - 0.05; const H = under - PLAT.h;
    const cradleList: THREE.BufferGeometry[] = [];
    const bx = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => { const g = new THREE.BoxGeometry(sx, sy, sz); g.translate(x, y, z); cradleList.push(g); };
    bx(0.92, 0.035, 0.78, 0, PLAT.h + 0.018, ez);
    for (const sx of [-1, 1]) {
      bx(0.07, H - 0.02, 0.14, sx * 0.34, PLAT.h + H / 2, ez - 0.18); bx(0.07, H - 0.02, 0.14, sx * 0.34, PLAT.h + H / 2, ez + 0.2);
      bx(0.1, 0.03, 0.5, sx * 0.34, under - 0.015, ez + 0.01);
      const g = new THREE.BoxGeometry(0.035, Math.hypot(H, 0.38), 0.035); g.rotateX(Math.atan2(0.38, H)); g.translate(sx * 0.34, PLAT.h + H / 2, ez + 0.01); cradleList.push(g);
    }
    bx(0.68, 0.05, 0.06, 0, PLAT.h + H * 0.42, ez + 0.01);
    const cradle = mergeGeos(cradleList);
    const cradleBolts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.011, 0.011, 0.012, 6), m.steel, 12);
    let bi = 0;
    for (const sx of [-0.4, -0.13, 0.13, 0.4]) for (const sz of [-0.32, 0.34]) cradleBolts.setMatrixAt(bi++, new THREE.Matrix4().makeTranslation(sx, PLAT.h + 0.04, ez + sz));
    for (const sx of [-1, 1]) for (const sz of [-0.2, 0.22]) cradleBolts.setMatrixAt(bi++, new THREE.Matrix4().makeTranslation(sx * 0.34, under + 0.004, ez + sz));
    // service column (behind the engine, −X) and braided hoses with steel ferrules
    const col = new THREE.CylinderGeometry(0.07, 0.085, 0.92, 24); col.translate(-1.15, PLAT.h + 0.46, 0.55);
    const colCap = new THREE.CylinderGeometry(0.09, 0.09, 0.05, 24); colCap.translate(-1.15, PLAT.h + 0.93, 0.55);
    const ends: [THREE.Vector3, THREE.Vector3][] = [
      [new THREE.Vector3(-1.1, PLAT.h + 0.86, 0.6), new THREE.Vector3(-0.36, 0.74, 0.32)],
      [new THREE.Vector3(-1.12, PLAT.h + 0.72, 0.5), new THREE.Vector3(-0.38, 0.66, 0.05)],
      [new THREE.Vector3(-1.1, PLAT.h + 0.58, 0.62), new THREE.Vector3(-0.34, 0.62, 0.52)],
    ];
    const hoseList: THREE.BufferGeometry[] = []; const ferruleList: THREE.BufferGeometry[] = [];
    for (const [a, b] of ends) {
      const mid = a.clone().lerp(b, 0.5); mid.y -= 0.16; mid.z += 0.06;
      const curve = new THREE.CatmullRomCurve3([a, a.clone().lerp(mid, 0.5).add(new THREE.Vector3(0.05, -0.05, 0)), mid, b.clone().lerp(mid, 0.4), b]);
      hoseList.push(new THREE.TubeGeometry(curve, 48, 0.016, 10, false));
      for (const [p, tn] of [[a, curve.getTangent(0)], [b, curve.getTangent(1)]] as const) {
        const f = new THREE.CylinderGeometry(0.022, 0.022, 0.05, 12); f.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tn)); f.translate(p.x, p.y, p.z); ferruleList.push(f);
      }
    }
    // dyno module
    const dz = ROLLER.center.z; const dynoList: THREE.BufferGeometry[] = [];
    const dbx = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => { const g = new THREE.BoxGeometry(sx, sy, sz); g.translate(x, y, z); dynoList.push(g); };
    dbx(1.1, 0.06, 0.95, 0, 0.03, dz); dbx(0.06, 0.2, 0.7, -0.5, 0.1, dz); dbx(0.06, 0.2, 0.7, 0.5, 0.1, dz);
    const covers = mergeGeos([-1, 1].map((sx) => { const g = new THREE.BoxGeometry(0.16, 0.16, 0.86); g.translate(sx * 0.42, 0.14, dz); return g; }));
    const roller = new THREE.CylinderGeometry(ROLLER.r, ROLLER.r, ROLLER.len, 48); roller.rotateZ(Math.PI / 2);
    return { m, bolts, cradleBolts, geos: { slab, top, inlays, groove, cradle, col: mergeGeos([col, colCap]), hoses: mergeGeos(hoseList), ferrules: mergeGeos(ferruleList), dyno: mergeGeos(dynoList), covers, roller } };
  }, []);
  useEffect(() => () => { Object.values(res.geos).forEach((g) => g.dispose()); res.bolts.geometry.dispose(); res.cradleBolts.geometry.dispose(); }, [res]);

  const key = useRef<THREE.SpotLight>(null!);
  const soft = useRef<THREE.RectAreaLight>(null!);
  const redA = useRef<THREE.RectAreaLight>(null!);
  const redB = useRef<THREE.RectAreaLight>(null!);
  const rim = useRef<THREE.RectAreaLight>(null!);
  const roller = useRef<THREE.Mesh>(null!);
  const target = useMemo(() => engineWorld(SF26_ENGINE.pos.x, SF26_ENGINE.pos.y - 0.2, SF26_ENGINE.pos.z - 0.6), []);
  useFrame(() => {
    if (stage.worlds.engine <= 0.001) return;
    const bay = v('bay', 1);
    const on = (t0: number) => THREE.MathUtils.clamp((bay - t0) / 0.3, 0, 1);
    soft.current.intensity = 3.2 * on(0.0);
    key.current.intensity = 55 * on(0.15); key.current.target.position.copy(target); key.current.target.updateMatrixWorld();
    redA.current.intensity = 9 * on(0.3); redB.current.intensity = 7 * on(0.4); rim.current.intensity = 5 * on(0.25);
    res.m.glowRed.color.setRGB(1, 0.16, 0.1).multiplyScalar(2.6 * on(0.45));
    res.m.glowWhite.color.setScalar(1.6 * on(0.55));
    roller.current.rotation.x = -v('wheelSpin') * 2.39; // wheel radius / roller radius: rolling without slip
  });
  const g = res.geos; const m = res.m;
  return (
    <group name="EngineLab">
      <rectAreaLight ref={soft} position={[0, 3.6, 0]} rotation={[-Math.PI / 2, 0, 0]} width={2.8} height={3.6} color="#f3f5ff" intensity={0} />
      <spotLight ref={key} position={[3.2, 4.2, 2.6]} angle={0.5} penumbra={0.9} decay={2} color="#fff1e6" intensity={0} castShadow={q.shadows} shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.02} shadow-radius={6} shadow-camera-near={2} shadow-camera-far={12} />
      <rectAreaLight ref={redA} position={[-2.2, 0.25, -0.6]} width={0.25} height={3.6} color="#ff2412" intensity={0} onUpdate={(l) => l.lookAt(engineWorld(0, 1.6, -0.4))} />
      <rectAreaLight ref={redB} position={[0.6, 0.2, -3.2]} width={2.6} height={0.25} color="#ff3a1a" intensity={0} onUpdate={(l) => l.lookAt(engineWorld(0, 1.4, 0))} />
      <rectAreaLight ref={rim} position={[-2.6, 2.2, 2.4]} width={0.4} height={2.4} color="#d8e6ff" intensity={0} onUpdate={(l) => l.lookAt(engineWorld(0, 0.9, 0))} />
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, -0.3]} receiveShadow>
        <circleGeometry args={[16, 96]} />
        {q.reflectiveFloor ? (
          <GatedReflectorMaterial resolution={1024} blur={[420, 140]} mixBlur={0.8} mixStrength={0.55} mirror={0.28} depthScale={0} color="#07080a" metalness={0.6} roughness={0.6} transparent alphaMap={floorAlpha()} />
        ) : (
          <meshPhysicalMaterial color="#07080a" metalness={0.5} roughness={0.55} clearcoat={0.4} clearcoatRoughness={0.25} transparent alphaMap={floorAlpha()} />
        )}
      </mesh>
      <mesh geometry={g.slab} material={m.dark} castShadow receiveShadow />
      <mesh geometry={g.top} material={m.steelTop} receiveShadow />
      <mesh geometry={g.inlays} material={m.carbon} receiveShadow />
      <mesh geometry={g.groove} material={m.glowRed} />
      <primitive object={res.bolts} />
      <mesh geometry={g.cradle} material={m.titanium} castShadow receiveShadow />
      <primitive object={res.cradleBolts} />
      <mesh geometry={g.col} material={m.titanium} castShadow />
      <mesh position={[-1.15, PLAT.h + 0.8, 0.55]} rotation-x={Math.PI / 2} material={m.glowWhite}><torusGeometry args={[0.073, 0.004, 8, 40]} /></mesh>
      <mesh geometry={g.hoses} material={m.braid} castShadow />
      <mesh geometry={g.ferrules} material={m.steel} />
      <mesh geometry={g.dyno} material={m.steel} castShadow receiveShadow />
      <mesh geometry={g.covers} material={m.carbon} castShadow />
      <mesh ref={roller} position={ROLLER.center} geometry={g.roller} material={m.steel} receiveShadow />
      <GatedContactShadows position={[0, PLAT.h + 0.004, (PLAT.z0 + PLAT.z1) / 2]} scale={[PLAT.x, PLAT.z1 - PLAT.z0]} resolution={1024} blur={2.6} far={1.6} opacity={0.85} color="#000000" />
      <GatedContactShadows position={[0, 0.004, ROLLER.center.z]} scale={[1.6, 1.4]} resolution={512} blur={2} far={0.8} opacity={0.8} color="#000000" />
    </group>
  );
}
