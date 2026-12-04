import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getAssets } from '@/core/assets';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { BOX, CELL_D, CELL_H, X_SHEET, X_STRIP, Y_MID, sToX } from './layout';
import { GOLD, SCARLET, WARM, iv } from './glsl';

/** additive holographic plane: faint fill + bright border + travelling scan stripes */
export function holoPlaneMaterial(color: THREE.Color, fill = 0.07) {
  return withLogDepth(new THREE.ShaderMaterial({
    uniforms: { uColor: { value: color.clone() }, uOpacity: { value: 0 }, uTime: { value: 0 }, uFill: { value: fill }, uAspect: { value: new THREE.Vector2(1, 1) } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform vec3 uColor; uniform float uOpacity; uniform float uTime; uniform float uFill; uniform vec2 uAspect; varying vec2 vUv;
      void main(){
        vec2 d = min(vUv, 1.0 - vUv) * uAspect;
        float border = 1.0 - smoothstep(0.0, 0.018, min(d.x, d.y));
        float stripes = smoothstep(0.7, 1.0, sin((vUv.x + vUv.y) * 60.0 - uTime * 3.0) * 0.5 + 0.5);
        gl_FragColor = vec4(uColor * (uFill + stripes * uFill * 0.8 + border * 1.4) * uOpacity, 1.0);
      }`,
  }));
}

const ORIGIN = new THREE.Vector3(BOX.x0, BOX.y0, BOX.zLo);
const AXES: { dir: THREE.Vector3; len: number }[] = [
  { dir: new THREE.Vector3(1, 0, 0), len: BOX.x1 - BOX.x0 + 0.65 }, // s
  { dir: new THREE.Vector3(0, 1, 0), len: BOX.y1 - BOX.y0 + 0.55 }, // μ
  { dir: new THREE.Vector3(0, 0, -1), len: BOX.zLo - BOX.zHi + 0.55 }, // p
];
/** world-local tip of axis n (for labels) */
export const axisTip = (n: number, extra = 0.12) => ORIGIN.clone().addScaledVector(AXES[n].dir, AXES[n].len + extra);

function Axis({ dir, len, mat }: { dir: THREE.Vector3; len: number; mat: THREE.Material }) {
  const g = useRef<THREE.Group>(null!);
  const q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir), [dir]);
  useFrame(() => { const a = iv('axes'); g.current.visible = a > 0.001; g.current.scale.set(1, Math.max(1e-3, THREE.MathUtils.smootherstep(a, 0, 1)), 1); });
  return (
    <group ref={g} position={ORIGIN} quaternion={q}>
      <mesh material={mat} position={[0, (len - 0.12) / 2, 0]}><cylinderGeometry args={[0.011, 0.011, len - 0.12, 8]} /></mesh>
      <mesh material={mat} position={[0, len - 0.06, 0]}><coneGeometry args={[0.035, 0.12, 14]} /></mesh>
    </group>
  );
}

/**
 * Frame of the domain: box edges, the three axes s / μ / p, ticks, the straights | corners boundary at
 * s = L_r, and the integration front (a plane travelling along the axis being integrated).
 */
export function DomainFrame() {
  const m = getAssets().pdf;
  const xSplit = sToX(m.geometry.Lr, m.geometry.L);
  const W = BOX.x1 - BOX.x0, H = BOX.y1 - BOX.y0, D = BOX.zLo - BOX.zHi;
  const centre = useMemo(() => new THREE.Vector3((BOX.x0 + BOX.x1) / 2, (BOX.y0 + BOX.y1) / 2, (BOX.zLo + BOX.zHi) / 2), []);
  const boxGeo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(W, H, D)), [W, H, D]);
  const boxMat = useMemo(() => new THREE.LineBasicMaterial({ color: SCARLET.clone().multiplyScalar(1.6), transparent: true, toneMapped: false, depthWrite: false }), []);
  const axisMat = useMemo(() => new THREE.MeshBasicMaterial({ color: WARM.clone().multiplyScalar(1.25), transparent: true, toneMapped: false }), []);
  const tickGeo = useMemo(() => {
    const v: number[] = []; const t = 0.09;
    const seg = (a: number[], b: number[]) => v.push(...a, ...b);
    // s: 0, L_r, L ; μ: limits ; p: limits
    for (const x of [BOX.x0, xSplit, BOX.x1]) seg([x, BOX.y0 - t, BOX.zLo], [x, BOX.y0 + t * 0.3, BOX.zLo]);
    for (const y of [BOX.y0, BOX.y1]) seg([BOX.x0 - t, y, BOX.zLo], [BOX.x0, y, BOX.zLo]);
    for (const z of [BOX.zLo, BOX.zHi]) seg([BOX.x0 - t, BOX.y0, z], [BOX.x0, BOX.y0, z]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); return g;
  }, [xSplit]);
  const tickMat = useMemo(() => new THREE.LineBasicMaterial({ color: WARM.clone().multiplyScalar(1.4), transparent: true, toneMapped: false }), []);
  const splitMat = useMemo(() => holoPlaneMaterial(GOLD.clone().multiplyScalar(1.2), 0.06), []);
  const frontMat = useMemo(() => holoPlaneMaterial(SCARLET.clone().multiplyScalar(1.4), 0.12), []);
  const box = useRef<THREE.LineSegments>(null!);
  const ticks = useRef<THREE.LineSegments>(null!);
  const split = useRef<THREE.Mesh>(null!);
  const front = useRef<THREE.Mesh>(null!);
  useEffect(() => () => { boxGeo.dispose(); tickGeo.dispose(); }, [boxGeo, tickGeo]);

  useFrame((s) => {
    const a = iv('axes');
    boxMat.opacity = a * (1 - 0.65 * iv('boxDim')) * 0.85; box.current.visible = boxMat.opacity > 0.002;
    axisMat.opacity = Math.min(1, a * 1.2);
    tickMat.opacity = a; ticks.current.visible = a > 0.002;
    const cS = iv('cS'), cM = iv('cM'), cP = iv('cP');
    splitMat.uniforms.uOpacity.value = iv('split') * (1 - THREE.MathUtils.smoothstep(cS, 0.0, 0.25));
    splitMat.uniforms.uTime.value = s.clock.elapsedTime;
    split.current.visible = splitMat.uniforms.uOpacity.value > 0.002;
    // integration front: same law as the cell shader (front from lower − h to upper + h during c ∈ [0, 0.72])
    const fr = front.current; const u = frontMat.uniforms;
    const win = (c: number) => { const k = THREE.MathUtils.clamp(c / 0.72, 0, 1); return c > 0 && c < 0.999 ? THREE.MathUtils.smoothstep(k, 0, 0.06) * (1 - THREE.MathUtils.smoothstep(k, 0.92, 1)) : 0; };
    const at = (h: number, lo: number, hi: number, c: number) => { const d = Math.sign(hi - lo); return THREE.MathUtils.lerp(lo - d * h, hi + d * h, THREE.MathUtils.clamp(c / 0.72, 0, 1)); };
    let op = 0;
    if (cS > 0 && cS < 0.999 && cM === 0) {
      op = win(cS); fr.position.set(at(0.09, BOX.x0, BOX.x1, cS), centre.y, centre.z); fr.rotation.set(0, Math.PI / 2, 0); fr.scale.set(D + 0.25, H + 0.25, 1); u.uAspect.value.set(D + 0.25, H + 0.25);
    } else if (cM > 0 && cM < 0.999 && cP === 0) {
      op = win(cM); fr.position.set(X_SHEET, at(CELL_H / 2, BOX.y0, BOX.y1, cM), centre.z); fr.rotation.set(-Math.PI / 2, 0, 0); fr.scale.set(0.5, D + 0.25, 1); u.uAspect.value.set(0.5, D + 0.25);
    } else if (cP > 0 && cP < 0.999) {
      op = win(cP); fr.position.set(X_STRIP, Y_MID, at(CELL_D / 2, BOX.zLo, BOX.zHi, cP)); fr.rotation.set(0, 0, 0); fr.scale.set(0.5, 0.5, 1); u.uAspect.value.set(0.5, 0.5);
    }
    u.uOpacity.value = op; u.uTime.value = s.clock.elapsedTime; fr.visible = op > 0.002;
  });

  return (
    <group>
      <lineSegments ref={box} geometry={boxGeo} material={boxMat} position={centre} renderOrder={7} />
      <lineSegments ref={ticks} geometry={tickGeo} material={tickMat} renderOrder={7} />
      {AXES.map((ax, i) => <Axis key={i} dir={ax.dir} len={ax.len} mat={axisMat} />)}
      <mesh ref={split} material={splitMat} position={[xSplit, centre.y, centre.z]} rotation={[0, Math.PI / 2, 0]} scale={[D + 0.2, H + 0.2, 1]} renderOrder={8} onUpdate={() => splitMat.uniforms.uAspect.value.set(D + 0.2, H + 0.2)}>
        <planeGeometry args={[1, 1]} />
      </mesh>
      <mesh ref={front} material={frontMat} renderOrder={8} visible={false}><planeGeometry args={[1, 1]} /></mesh>
    </group>
  );
}
