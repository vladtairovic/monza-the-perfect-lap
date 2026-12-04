import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getAssets } from '@/core/assets';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { BAR, BOX, NM, NP, X_BAR, X_SHEET, X_STRIP, Y_MID, barSegments } from './layout';
import { BOX_EDGE_GLSL, GOLD, SCARLET, iv } from './glsl';

/** line outline geometry from a flat list of segments */
function segments(v: number[]) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); return g; }
const ghostMat = (c: THREE.Color) => new THREE.LineBasicMaterial({ color: c.clone(), transparent: true, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending });

/** gold column segment: emissive gold with crisp edges and rising scan bands */
function goldMaterial(base: THREE.Color) {
  return withLogDepth(new THREE.ShaderMaterial({
    uniforms: { uColor: { value: base.clone() }, uTime: { value: 0 }, uScale: { value: new THREE.Vector3(1, 1, 1) } },
    toneMapped: false,
    vertexShader: /* glsl */ `uniform vec3 uScale; varying vec3 vLocal; varying float vY; void main(){ vLocal = position; vec4 wp = modelMatrix * vec4(position, 1.0); vY = wp.y; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `uniform vec3 uColor; uniform float uTime; uniform vec3 uScale; varying vec3 vLocal; varying float vY;
      ${BOX_EDGE_GLSL}
      void main(){
        float edge = boxEdge(vLocal, uScale, 0.014);
        float band = smoothstep(0.85, 1.0, sin(vY * 9.0 - uTime * 2.2) * 0.5 + 0.5);
        float scan = 0.93 + 0.07 * sin(vY * 160.0 - uTime * 5.0);
        gl_FragColor = vec4(uColor * (0.55 + 1.3 * edge + 0.35 * band) * scan, 1.0);
      }`,
  }));
}

/**
 * Targets of the successive integrations: ghost outlines of the (μ, p) sheet, the p strip and the scalar
 * column (shown before each collapse so the reduction of dimension is announced), and the gold column T̄,
 * split into 250A_r (retas, below) and 250A_c (curvas, above) — heights proportional to the two seconds.
 */
export function IntegralTargets() {
  const m = getAssets().pdf;
  const seg = useMemo(() => barSegments(m), [m]);
  const sheet = useMemo(() => {
    const v: number[] = []; const x = X_SHEET;
    const L = (y0: number, z0: number, y1: number, z1: number) => v.push(x, y0, z0, x, y1, z1);
    L(BOX.y0, BOX.zLo, BOX.y1, BOX.zLo); L(BOX.y0, BOX.zHi, BOX.y1, BOX.zHi); L(BOX.y0, BOX.zLo, BOX.y0, BOX.zHi); L(BOX.y1, BOX.zLo, BOX.y1, BOX.zHi);
    for (let i = 1; i < NM; i++) { const y = BOX.y0 + ((BOX.y1 - BOX.y0) * i) / NM; L(y, BOX.zLo, y, BOX.zHi); }
    for (let j = 1; j < NP; j++) { const z = BOX.zLo + ((BOX.zHi - BOX.zLo) * j) / NP; L(BOX.y0, z, BOX.y1, z); }
    return segments(v);
  }, []);
  const strip = useMemo(() => {
    const v: number[] = []; const x = X_STRIP, h = 0.075;
    const L = (y0: number, z0: number, y1: number, z1: number) => v.push(x, y0, z0, x, y1, z1);
    L(Y_MID - h, BOX.zLo, Y_MID - h, BOX.zHi); L(Y_MID + h, BOX.zLo, Y_MID + h, BOX.zHi);
    for (let j = 0; j <= NP; j++) { const z = BOX.zLo + ((BOX.zHi - BOX.zLo) * j) / NP; L(Y_MID - h, z, Y_MID + h, z); }
    return segments(v);
  }, []);
  const barGhost = useMemo(() => {
    const e = new THREE.EdgesGeometry(new THREE.BoxGeometry(BAR.w, BAR.h, BAR.w));
    const pos = Array.from(e.getAttribute('position').array as Float32Array);
    const w = BAR.w / 2 + 0.06, y = seg.hr - BAR.h / 2; // tick at the retas | curvas split
    pos.push(-w, y, w, w, y, w, w, y, w, w, y, -w);
    e.dispose();
    return segments(pos);
  }, [seg]);
  const sheetMat = useMemo(() => ghostMat(SCARLET.clone().multiplyScalar(0.9)), []);
  const stripMat = useMemo(() => ghostMat(SCARLET.clone().multiplyScalar(1.1)), []);
  const barMat = useMemo(() => ghostMat(GOLD.clone().multiplyScalar(1.3)), []);
  const lowMat = useMemo(() => goldMaterial(GOLD.clone().multiplyScalar(0.85)), []);
  const highMat = useMemo(() => goldMaterial(new THREE.Color('#e8d3a0').multiplyScalar(0.95)), []);
  const refs = { sheet: useRef<THREE.LineSegments>(null!), strip: useRef<THREE.LineSegments>(null!), bar: useRef<THREE.LineSegments>(null!), low: useRef<THREE.Mesh>(null!), high: useRef<THREE.Mesh>(null!) };
  useEffect(() => () => { sheet.dispose(); strip.dispose(); barGhost.dispose(); }, [sheet, strip, barGhost]);

  useFrame((s) => {
    const t = s.clock.elapsedTime;
    sheetMat.opacity = iv('ghostSheet') * 0.55; refs.sheet.current.visible = sheetMat.opacity > 0.002;
    stripMat.opacity = iv('ghostStrip') * 0.75; refs.strip.current.visible = stripMat.opacity > 0.002;
    barMat.opacity = iv('ghostBar') * 0.8; refs.bar.current.visible = barMat.opacity > 0.002;
    // gold column grows from the floor: first 250A_r, then 250A_c on top
    const grown = THREE.MathUtils.clamp(iv('gold'), 0, 1) * BAR.h;
    const hl = Math.min(grown, seg.hr), hh = Math.max(0, grown - seg.hr);
    const low = refs.low.current, high = refs.high.current;
    low.visible = hl > 1e-3; high.visible = hh > 1e-3;
    low.scale.set(BAR.w, Math.max(hl, 1e-3), BAR.w); low.position.set(X_BAR, hl / 2, 0);
    high.scale.set(BAR.w * 0.999, Math.max(hh, 1e-3), BAR.w * 0.999); high.position.set(X_BAR, seg.hr + hh / 2, 0);
    lowMat.uniforms.uScale.value.copy(low.scale); highMat.uniforms.uScale.value.copy(high.scale);
    lowMat.uniforms.uTime.value = t; highMat.uniforms.uTime.value = t;
  });

  return (
    <group>
      <lineSegments ref={refs.sheet} geometry={sheet} material={sheetMat} renderOrder={7} />
      <lineSegments ref={refs.strip} geometry={strip} material={stripMat} renderOrder={7} />
      <lineSegments ref={refs.bar} geometry={barGhost} material={barMat} position={[X_BAR, BAR.h / 2, 0]} renderOrder={7} />
      <mesh ref={refs.low} material={lowMat} renderOrder={6}><boxGeometry args={[1, 1, 1]} /></mesh>
      <mesh ref={refs.high} material={highMat} renderOrder={6}><boxGeometry args={[1, 1, 1]} /></mesh>
    </group>
  );
}
