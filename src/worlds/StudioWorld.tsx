import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { GatedReflectorMaterial, GatedContactShadows } from '@/engines/shaders/gated';
import * as THREE from 'three';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { stage } from '@/core/stage';
import { usePresentation } from '@/core/store';
import { QUALITY } from '@/core/quality';
import { carFrame, carLocal } from '@/engines/cameras/CameraRig';
import { studioMarble } from './marble';

RectAreaLightUniformsLib.init();

export const STUDIO_ORIGIN = new THREE.Vector3(0, -1000, 0);

/** additive light-shaft material (fake volumetrics) */
export function beamMaterial(color = '#fff4ec') {
  return withLogDepth(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 0 }, uTime: { value: 0 } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position,1.0); vN = normalize(mat3(modelMatrix)*normal); vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uOpacity; uniform float uTime; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      void main(){ float edge = pow(abs(dot(normalize(vN), vV)), 1.6); float fall = pow(vUv.y, 1.4);
        float dust = 0.85 + 0.15 * h(floor(vUv * vec2(40.0, 120.0) + uTime * 0.2));
        gl_FragColor = vec4(uColor * edge * fall * uOpacity * 0.22 * dust, 1.0); }`,
  }));
}

function radialAlpha() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!; const grd = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  grd.addColorStop(0, '#fff'); grd.addColorStop(0.55, '#888'); grd.addColorStop(1, '#000');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); return t;
}

/**
 * Dust motes in the studio air: a GPU particle field with real depth. Soft round sprites (gaussian falloff,
 * never squares), sizes varied per particle and scaled by perspective, brighter inside the key light's cone
 * (motes catch the light), faded near the lens and in the far dark. Motion = pure function of time (drift up,
 * slow lateral sway), so it is frame-rate independent and deterministic. Seeded distribution, denser near the car.
 */
function mulberry32(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function Dust({ count }: { count: number }) {
  const geo = useMemo(() => {
    const rnd = mulberry32(1922);
    const g = new THREE.BufferGeometry(); const p = new Float32Array(count * 3); const size = new Float32Array(count); const ph = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const near = rnd() < 0.7; const r = (near ? 3.6 : 8) * Math.sqrt(rnd()); const a = rnd() * Math.PI * 2;
      p[i * 3] = Math.cos(a) * r; p[i * 3 + 1] = rnd() * 6; p[i * 3 + 2] = Math.sin(a) * r;
      size[i] = 0.006 + 0.016 * Math.pow(rnd(), 2.2); ph[i] = rnd();
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aSize', new THREE.BufferAttribute(size, 1)); g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, 0), 12);
    return g;
  }, [count]);
  const mat = useMemo(() => withLogDepth(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uOpacity: { value: 0 }, uColor: { value: new THREE.Color('#ffe9df') } },
    vertexShader: `attribute float aSize; attribute float aPhase; uniform float uTime; uniform float uScale; varying float vAlpha; varying float vLit;
      void main(){
        vec3 p = position; float t = uTime;
        p.y = mod(position.y + t * (0.03 + 0.03 * fract(aPhase * 7.13)), 6.0);
        p.x += sin(t * 0.21 + aPhase * 6.2832) * 0.32 + sin(t * 0.73 + aPhase * 3.1) * 0.05;
        p.z += cos(t * 0.17 + aPhase * 5.1) * 0.32;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = max(0.05, -mv.z);
        gl_PointSize = clamp(aSize * uScale / dist, 0.0, 22.0);
        vec2 d = p.xz - vec2(0.5, 1.5); float rc = 2.6 * (1.0 - p.y / 9.0);
        vLit = smoothstep(rc, rc * 0.5, length(d));
        vAlpha = smoothstep(0.35, 1.5, dist) * (1.0 - smoothstep(13.0, 22.0, dist)) * smoothstep(0.0, 0.6, p.y) * (1.0 - smoothstep(5.0, 6.0, p.y));
      }`,
    fragmentShader: `uniform float uOpacity; uniform vec3 uColor; varying float vAlpha; varying float vLit;
      void main(){ vec2 c = gl_PointCoord - 0.5; float r2 = dot(c, c) * 4.0; if (r2 > 1.0) discard;
        float a = exp(-r2 * 3.0) * (1.0 - r2);
        gl_FragColor = vec4(uColor * a * (0.16 + 0.84 * vLit) * vAlpha * uOpacity, 1.0); }`,
  })), []);
  useFrame((state) => {
    const cam = state.camera as THREE.PerspectiveCamera;
    mat.uniforms.uTime.value = state.clock.elapsedTime;
    mat.uniforms.uScale.value = (state.size.height * state.viewport.dpr * 0.5) / Math.tan(THREE.MathUtils.degToRad((cam.fov ?? 35) / 2));
    mat.uniforms.uOpacity.value = 1.1 * Math.max(stage.studio.beams, 0.45 * stage.studio.key);
  });
  return <points geometry={geo} material={mat} frustumCulled={false} renderOrder={3} />;
}

/** subtle volumetric ground fog: soft drifting sprites, additive, driven by stage.studio.fog */
function GroundFog() {
  const tex = useMemo(() => {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(64, 64, 4, 64, 64, 64); grd.addColorStop(0, 'rgba(255,255,255,0.55)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
  }, []);
  const puffs = useMemo(() => Array.from({ length: 18 }, (_, i) => ({ x: Math.sin(i * 2.3) * 7.5, z: Math.cos(i * 1.7) * 7.5, s: 5 + (i % 4) * 2.2, ph: i * 0.9, h: 0.04 + (i % 3) * 0.11 })), []);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color('#d9d4d0'), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }), [tex]);
  const g = useRef<THREE.Group>(null!);
  useFrame((st) => {
    mat.opacity = 0.045 * stage.studio.fog;
    // horizontal layers just above the floor (not camera-facing cards): low cameras see them as soft depth bands
    g.current.children.forEach((m, i) => { const p = puffs[i]; m.position.set(p.x + Math.sin(st.clock.elapsedTime * 0.05 + p.ph) * 1.5, p.h, p.z + Math.cos(st.clock.elapsedTime * 0.04 + p.ph) * 1.5); m.rotation.set(-Math.PI / 2, 0, st.clock.elapsedTime * 0.01 + p.ph); });
  });
  return <group ref={g}>{puffs.map((p, i) => <mesh key={i} material={mat} scale={p.s}><planeGeometry args={[1, 1]} /></mesh>)}</group>;
}

/** contact shadow (ambient occlusion under the car), only rendered while the studio is on screen */
function StudioContactShadow() {
  // stays mounted (no shader recompile when the studio returns); its depth pass only runs while visible
  return <GatedContactShadows position={[0, 0.004, 0]} scale={9} resolution={1024} blur={2.2} far={1.4} opacity={0.9} color="#000000" />;
}

export function StudioWorld() {
  const quality = usePresentation((s) => s.quality);
  const q = QUALITY[quality];
  const group = useRef<THREE.Group>(null!);
  const key = useRef<THREE.SpotLight>(null!);
  const rimL = useRef<THREE.RectAreaLight>(null!);
  const rimR = useRef<THREE.RectAreaLight>(null!);
  const rimBack = useRef<THREE.RectAreaLight>(null!);
  const strip = useRef<THREE.RectAreaLight>(null!);
  const stripBar = useRef<THREE.Mesh>(null!);
  const laser = useRef<THREE.Mesh>(null!);
  const beams = useMemo(() => [beamMaterial('#fff4ec'), beamMaterial('#fff1e6'), beamMaterial('#ffe9cf')], []); // no red cone: it read as a red object popping up behind the car
  const alpha = useMemo(radialAlpha, []);
  // polished black marble slabs with relief (1 texture tile = 2 x 2 slabs of 1.6 m; the floor UV spans 60 m)
  const marble = useMemo(() => { const m = studioMarble(); for (const t of [m.map, m.normalMap, m.roughnessMap, m.heightMap]) { t.repeat.set(60 / 3.2, 60 / 3.2); t.anisotropy = 16; } return m; }, []);
  const normalScale = useMemo(() => new THREE.Vector2(0.9, 0.9), []);
  const laserMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a1a').multiplyScalar(2.5), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), []);
  const tmp = useMemo(() => new THREE.Vector3(), []);

  useFrame((state) => {
    const on = stage.worlds.studio > 0.001;
    group.current.visible = on;
    if (!on) return;
    const st = stage.studio;
    key.current.intensity = 430 * st.key;
    rimBack.current.intensity = 10 * st.rim;
    rimBack.current.lookAt(STUDIO_ORIGIN.x, STUDIO_ORIGIN.y + 0.7, STUDIO_ORIGIN.z - 1.5);
    rimL.current.intensity = 16 * st.rim; rimR.current.intensity = 13 * st.rim;
    strip.current.intensity = 26 * st.strip;
    strip.current.position.set(0, 2.3, st.stripPos);
    // lookAt works in world space: the studio lives at STUDIO_ORIGIN
    strip.current.lookAt(STUDIO_ORIGIN.x, STUDIO_ORIGIN.y, STUDIO_ORIGIN.z + st.stripPos);
    rimL.current.lookAt(STUDIO_ORIGIN.x, STUDIO_ORIGIN.y + 0.6, STUDIO_ORIGIN.z);
    rimR.current.lookAt(STUDIO_ORIGIN.x, STUDIO_ORIGIN.y + 0.6, STUDIO_ORIGIN.z);
    key.current.target.position.set(STUDIO_ORIGIN.x, STUDIO_ORIGIN.y, STUDIO_ORIGIN.z);
    key.current.target.updateMatrixWorld();
    stripBar.current.position.set(0, 2.32, st.stripPos);
    stripBar.current.visible = false; // only its light reaches the paint; the emitter stays off-camera
    for (const b of beams) { b.uniforms.uOpacity.value = st.beams * 0.55; b.uniforms.uTime.value = state.clock.elapsedTime; }
    // laser scan sheet at the car's scan plane
    const sc = stage.car.scan;
    laserMat.opacity = Number.isFinite(sc) ? 0.22 * st.scan : 0;
    if (Number.isFinite(sc)) {
      carLocal(0, 0.6, sc, tmp);
      laser.current.position.copy(tmp).sub(STUDIO_ORIGIN);
      laser.current.quaternion.copy(carFrame.quaternion);
    }
  }, -2);

  return (
    <group ref={group} position={STUDIO_ORIGIN} name="StudioWorld">
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <circleGeometry args={[30, 96]} />
        {q.reflectiveFloor ? (
          <GatedReflectorMaterial resolution={1024} blur={[300, 90]} mixBlur={0.6} mixStrength={1.3} mirror={0.45} depthScale={0} distortion={0.03} distortionMap={marble.heightMap} map={marble.map} normalMap={marble.normalMap} normalScale={normalScale} roughnessMap={marble.roughnessMap} roughness={1} metalness={0} color="#ffffff" envMapIntensity={0.6} alphaMap={alpha} transparent />
        ) : (
          <meshPhysicalMaterial map={marble.map} normalMap={marble.normalMap} normalScale={normalScale} roughnessMap={marble.roughnessMap} roughness={1} metalness={0} alphaMap={alpha} transparent clearcoat={1} clearcoatRoughness={0.06} />
        )}
      </mesh>
      <spotLight ref={key} position={[0.5, 9, 1.5]} angle={0.42} penumbra={0.85} decay={2} intensity={0} color="#f4f8ff" castShadow={q.shadows} shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.02} shadow-radius={5} shadow-camera-near={4} shadow-camera-far={18} />
      <rectAreaLight ref={rimBack} position={[0, 2.2, -6.5]} width={3.2} height={0.6} intensity={0} color="#fff1e6" />
      <rectAreaLight ref={rimL} position={[4.2, 1.6, -3.6]} width={0.5} height={3} intensity={0} color="#ff3a26" rotation={[0, Math.PI * 0.78, 0]} />
      <rectAreaLight ref={rimR} position={[-4.2, 1.6, -3.6]} width={0.5} height={3} intensity={0} color="#fff1e6" rotation={[0, -Math.PI * 0.78, 0]} />
      <rectAreaLight ref={strip} position={[0, 2.3, -4]} width={3.4} height={0.12} intensity={0} color="#ffffff" />
      <mesh ref={stripBar}>
        <boxGeometry args={[3.4, 0.02, 0.05]} />
        <meshBasicMaterial color="#000000" toneMapped={false} />
      </mesh>
      <mesh position={[0.5, 4.5, 1.5]} material={beams[0]}>
        <coneGeometry args={[2.1, 9, 48, 1, true]} />
      </mesh>
      <mesh position={[4.2, 3, -3.6]} rotation={[0, 0, 0.35]} material={beams[1]}>
        <cylinderGeometry args={[0.15, 0.9, 6, 32, 1, true]} />
      </mesh>
      <mesh position={[-4.2, 3, -3.6]} rotation={[0, 0, -0.35]} material={beams[2]}>
        <cylinderGeometry args={[0.15, 0.9, 6, 32, 1, true]} />
      </mesh>
      <mesh ref={laser} material={laserMat}>
        <planeGeometry args={[3.2, 1.6]} />
      </mesh>
      <Dust count={Math.round(1800 * q.particles)} />
      <GroundFog />
      <StudioContactShadow />
    </group>
  );
}
