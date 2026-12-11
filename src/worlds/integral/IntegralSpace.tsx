import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { withLogDepth } from '@/engines/shaders/logDepth';

/**
 * The holographic mathematical space around the domain: an infinite-looking measurement floor (cartesian +
 * polar grid, static), a faint horizon band, data pillars on the periphery and two dashed calibration rings
 * around the domain. Purely emissive / additive (no lights), 5 draw calls. No particles, no light pulses.
 * Centred on SPACE_C (middle of the integration pipeline).
 */
export const SPACE_C = new THREE.Vector3(1.2, 0, 0);
const uTime = { value: 0 };

const floorMat = () => withLogDepth(new THREE.ShaderMaterial({
  uniforms: { uTime },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  vertexShader: /* glsl */ `varying vec2 vP; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vP = position.xy; gl_Position = projectionMatrix * viewMatrix * wp; }`,
  fragmentShader: /* glsl */ `uniform float uTime; varying vec2 vP;
    float grid(vec2 p, float stepv){ vec2 q = p / stepv; vec2 g = abs(fract(q - 0.5) - 0.5) / fwidth(q); return 1.0 - min(min(g.x, g.y), 1.0); }
    void main(){
      float r = length(vP);
      float fine = grid(vP, 0.5), coarse = grid(vP, 2.5);
      float rq = r / 2.5; float ring = 1.0 - min(abs(fract(rq - 0.5) - 0.5) / fwidth(rq), 1.0);
      float fade = exp(-r * 0.075);
      vec3 sc = vec3(1.0, 0.165, 0.10);
      vec3 c = sc * (fine * 0.022 + coarse * 0.075 + ring * 0.03) * fade + vec3(1.0, 0.45, 0.35) * exp(-r * r * 0.03) * 0.035;
      gl_FragColor = vec4(c, 1.0);
    }`,
}));

const horizonMat = () => withLogDepth(new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending, toneMapped: false,
  vertexShader: /* glsl */ `varying float vH; void main(){ vH = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `varying float vH; void main(){
      float band = exp(-abs(vH + 2.0) / 5.0);
      gl_FragColor = vec4(vec3(1.0, 0.2, 0.12) * band * 0.035 + vec3(0.6, 0.12, 0.08) * exp(-abs(vH - 1.0) / 1.2) * 0.03, 1.0);
    }`,
}));

const ringMat = (dashes: number, speed: number, gain: number) => withLogDepth(new THREE.ShaderMaterial({
  uniforms: { uTime },
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false,
  vertexShader: /* glsl */ `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `uniform float uTime; varying vec2 vP; void main(){
      float a = atan(vP.y, vP.x) / 6.2831853 + 0.5;
      float d = step(0.45, fract(a * ${dashes.toFixed(1)} + uTime * ${speed.toFixed(3)}));
      gl_FragColor = vec4(vec3(1.0, 0.25, 0.16) * (0.25 + 0.75 * d) * ${gain.toFixed(3)}, 1.0);
    }`,
}));

export function IntegralSpace() {
  const floor = useMemo(floorMat, []);
  const horizon = useMemo(horizonMat, []);
  const ringA = useMemo(() => ringMat(96, 0.01, 0.55), []);
  const ringB = useMemo(() => ringMat(24, -0.006, 0.35), []);
  const pillars = useMemo(() => {
    const n = 64; const pos: number[] = []; const col: number[] = [];
    const rnd = (k: number) => { const x = Math.sin(k * 91.7 + 17.3) * 43758.5453; return x - Math.floor(x); };
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(i) * 0.08, r = 15 + rnd(i + 50) * 16, h = 3 + rnd(i + 99) * 14, k = 0.06 + rnd(i + 7) * 0.14;
      pos.push(Math.cos(a) * r, 0, Math.sin(a) * r, Math.cos(a) * r, h, Math.sin(a) * r);
      col.push(k, k * 0.17, k * 0.1, 0, 0, 0);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  }, []);
  const pillarMat = useMemo(() => new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), []);
  useEffect(() => () => { pillars.dispose(); }, [pillars]);
  useFrame((s) => { uTime.value = s.clock.elapsedTime; });
  return (
    <group position={SPACE_C}>
      <mesh material={floor} rotation-x={-Math.PI / 2} position-y={-0.002} renderOrder={1} frustumCulled={false}><circleGeometry args={[70, 96]} /></mesh>
      <mesh material={horizon} renderOrder={0} frustumCulled={false}><cylinderGeometry args={[80, 80, 60, 64, 1, true]} /></mesh>
      <lineSegments geometry={pillars} material={pillarMat} renderOrder={1} frustumCulled={false} />
      <mesh material={ringA} rotation-x={-Math.PI / 2} position-y={0.004} renderOrder={2}><ringGeometry args={[5.6, 5.64, 192]} /></mesh>
      <mesh material={ringB} rotation-x={-Math.PI / 2} position-y={0.004} renderOrder={2}><ringGeometry args={[6.4, 6.5, 192]} /></mesh>
    </group>
  );
}
