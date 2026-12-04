import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { PU, V6, WHEEL, ROLLER, ANCHOR, bankAngle } from './layout';

/**
 * Holographic layer of the engine bay:
 *  - Blueprint: a large technical projection above/behind the stand (front section of the generic V6 + side
 *    elevation of the drivetrain), drawn from the same layout constants as the 3-D model. No dimensions/values:
 *    it is a drawing, not data. stage.v.blue (0..1).
 *  - Drive wheel: holographic wheel on the chassis-dyno roller where the wheel power becomes traction
 *    (stage.v.wheel opacity, stage.v.wheelSpin angle).
 */
const v = (k: string, d = 0) => stage.v[k] ?? d;
type Seg = [number, number, number, number];

function blueprintSegments(): Seg[] {
  const s: Seg[] = [];
  const line = (a: [number, number], b: [number, number]) => s.push([a[0], a[1], b[0], b[1]]);
  const poly = (pts: [number, number][], close = true) => { for (let i = 0; i < pts.length - (close ? 0 : 1); i++) line(pts[i], pts[(i + 1) % pts.length]); };
  const circle = (cx: number, cy: number, r: number, n = 48, dash = false) => { for (let i = 0; i < n; i++) { if (dash && i % 2) continue; const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2; line([cx + Math.cos(a0) * r, cy + Math.sin(a0) * r], [cx + Math.cos(a1) * r, cy + Math.sin(a1) * r]); } };
  const W = 1.8, H = 0.8;
  // sheet border + title block
  poly([[-W + 0.04, -H + 0.04], [W - 0.04, -H + 0.04], [W - 0.04, H - 0.04], [-W + 0.04, H - 0.04]]);
  poly([[W - 0.8, -H + 0.04], [W - 0.04, -H + 0.04], [W - 0.04, -H + 0.24], [W - 0.8, -H + 0.24]]);
  line([W - 0.8, -H + 0.14], [W - 0.04, -H + 0.14]); line([W - 0.45, -H + 0.04], [W - 0.45, -H + 0.24]);
  // --- front section of the V6 (left) -----------------------------------------------------------
  const k = 2.1, cx = -1.12, cy = -0.18;
  const P = (x: number, y: number): [number, number] => [cx + x * k, cy + y * k];
  poly([P(-0.15, -0.13), P(0.15, -0.13), P(0.15, 0.07), P(-0.15, 0.07)]);
  poly([P(-0.125, -0.18), P(0.125, -0.18), P(0.125, -0.13), P(-0.125, -0.13)]);
  circle(cx, cy, 0.024 * k, 24); circle(cx, cy, (V6.crankR + 0.019) * k, 32, true);
  for (const b of [0, 1] as const) {
    const a = bankAngle(b); const c = Math.cos(a), sn = Math.sin(a);
    const R = (x: number, y: number): [number, number] => P(x * c - y * sn, x * sn + y * c);
    const rect = (w: number, y0: number, y1: number) => poly([R(-w / 2, y0), R(w / 2, y0), R(w / 2, y1), R(-w / 2, y1)]);
    rect(V6.bankW, 0.05, V6.deck); rect(0.15, V6.deck, V6.headTop); rect(0.135, V6.headTop, V6.coverTop);
    rect(V6.boreR * 2, 0.135, 0.185); // piston at TDC
    line(R(0, V6.crankR), R(0, 0.15)); // rod
    for (let t = 0; t < 0.44; t += 0.05) line(R(0, t), R(0, Math.min(t + 0.03, 0.44))); // centreline (dash)
  }
  for (let i = 0; i < 18; i++) { // 90° vee arc
    const a0 = -Math.PI / 4 + (i / 18) * (Math.PI / 2), a1 = -Math.PI / 4 + ((i + 1) / 18) * (Math.PI / 2);
    line(P(Math.sin(a0) * 0.4, Math.cos(a0) * 0.4), P(Math.sin(a1) * 0.4, Math.cos(a1) * 0.4));
  }
  circle(cx, cy + ANCHOR.turbine.y * k, 0.07 * k, 32);
  // --- side elevation of the drivetrain (right): screen x = −z (seen from +X) --------------------
  const k2 = 0.7, ox = 0.12, oy = -0.08;
  const S = (z: number, y: number): [number, number] => [ox - z * k2, oy + y * k2];
  poly([S(0.6, -0.2), S(0.34, -0.2), S(0.34, -0.08), S(0.6, -0.08)]); // battery
  poly([S(0.2, -0.18), S(-0.2, -0.18), S(-0.2, 0.07), S(0.2, 0.07)]); // block
  poly([S(0.19, 0.07), S(-0.19, 0.07), S(-0.19, 0.33), S(0.19, 0.33)]); // banks (projected)
  circle(...S(ANCHOR.mguk.z, ANCHOR.mguk.y), 0.06 * k2, 24); // MGU-K end
  poly([S(-0.3, -0.15), S(-0.72, -0.11), S(-0.72, 0.07), S(-0.3, 0.11)]); // gearbox
  line(S(-0.72, ANCHOR.output.y), S(-0.88, ANCHOR.output.y));
  const wz = (WHEEL.center.z - PU.pos.z) / PU.scale, wy = (WHEEL.center.y - PU.pos.y) / PU.scale, wr = WHEEL.r / PU.scale;
  circle(...S(wz, wy), wr * k2, 48); circle(...S(wz, wy), wr * 0.7 * k2, 40, true);
  const gy = (0 - PU.pos.y) / PU.scale;
  line(S(0.75, gy), S(wz - wr - 0.15, gy)); // ground line
  // dimension line (no value: drawing only)
  const dy = gy - 0.08;
  line(S(0.6, dy), S(wz, dy)); line(S(0.6, dy - 0.03), S(0.6, dy + 0.03)); line(S(wz, dy - 0.03), S(wz, dy + 0.03));
  return s;
}

export function HoloDisplays() {
  const bp = useMemo(() => {
    const segs = blueprintSegments();
    const pos = new Float32Array(segs.length * 6);
    segs.forEach((q, i) => { pos.set([q[0], q[1], 0.002, q[2], q[3], 0.002], i * 6); });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const lineMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#ffb3a8').multiplyScalar(1.3), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const gridMat = withLogDepth(new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0 }, uTime: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uOpacity; uniform float uTime; varying vec2 vUv;
        float gridLine(float x, float n){ float f = abs(fract(x * n) - 0.5); float w = fwidth(x * n); return 1.0 - smoothstep(0.0, w * 1.2, 0.5 - f); }
        void main(){
          vec2 p = vUv * vec2(3.6, 1.6);
          float g = max(gridLine(p.x, 10.0), gridLine(p.y, 10.0)) * 0.35 + max(gridLine(p.x, 2.0), gridLine(p.y, 2.0)) * 0.4;
          float edge = smoothstep(0.0, 0.04, vUv.x) * smoothstep(0.0, 0.04, 1.0 - vUv.x) * smoothstep(0.0, 0.06, vUv.y) * smoothstep(0.0, 0.06, 1.0 - vUv.y);
          float sweep = exp(-pow((vUv.x - fract(uTime * 0.12)) * 18.0, 2.0));
          vec3 c = vec3(1.0, 0.36, 0.28);
          gl_FragColor = vec4(c * (0.025 + g * 0.08 + sweep * 0.06) * edge * uOpacity, 1.0);
        }`,
    }));
    return { g, lineMat, gridMat };
  }, []);

  const wheel = useMemo(() => {
    const s: number[] = [];
    const R = WHEEL.r, hw = WHEEL.halfWidth;
    const ring = (x: number, r: number, n = 64) => { for (let i = 0; i < n; i++) { const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2; s.push(x, Math.cos(a0) * r, Math.sin(a0) * r, x, Math.cos(a1) * r, Math.sin(a1) * r); } };
    ring(hw, R - 0.015); ring(-hw, R - 0.015); ring(hw * 0.92, R); ring(-hw * 0.92, R); ring(hw * 0.7, 0.23); ring(-hw * 0.7, 0.23); ring(0, 0.05, 24);
    for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; s.push(-hw * 0.92, Math.cos(a) * R, Math.sin(a) * R, hw * 0.92, Math.cos(a) * R, Math.sin(a) * R); }
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; s.push(0, Math.cos(a) * 0.05, Math.sin(a) * 0.05, (i % 2 ? 1 : -1) * hw * 0.7, Math.cos(a + 0.12) * 0.23, Math.sin(a + 0.12) * 0.23); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(s, 3));
    const mat = new THREE.LineBasicMaterial({ color: new THREE.Color('#ffdbcc').multiplyScalar(1.4), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const disc = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a1a'), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const patch = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a1a').multiplyScalar(2), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    return { g, mat, disc, patch };
  }, []);
  useEffect(() => () => { bp.g.dispose(); bp.lineMat.dispose(); bp.gridMat.dispose(); wheel.g.dispose(); wheel.mat.dispose(); wheel.disc.dispose(); wheel.patch.dispose(); }, [bp, wheel]);

  const bpGroup = useRef<THREE.Group>(null!);
  const wGroup = useRef<THREE.Group>(null!);
  const spin = useRef<THREE.Group>(null!);
  useFrame(() => {
    if (stage.worlds.engine <= 0.001) return;
    const b = v('blue'); const time = v('phase');
    bpGroup.current.visible = b > 0.002;
    bp.lineMat.opacity = b * 0.32 * (0.94 + 0.06 * Math.sin(time * 23.0));
    bp.gridMat.uniforms.uOpacity.value = b; bp.gridMat.uniforms.uTime.value = time;
    const w = v('wheel');
    wGroup.current.visible = w > 0.002;
    wheel.mat.opacity = w * 0.9; wheel.disc.opacity = w * 0.06; wheel.patch.opacity = w * 0.8;
    spin.current.rotation.x = v('wheelSpin');
  });

  return (
    <>
      <group ref={bpGroup} position={[-2.6, 2.45, -0.55]} rotation-y={Math.PI / 2} visible={false}>
        <mesh material={bp.gridMat} renderOrder={2}><planeGeometry args={[3.6, 1.6]} /></mesh>
        <lineSegments geometry={bp.g} material={bp.lineMat} renderOrder={2} />
      </group>
      <group ref={wGroup} position={WHEEL.center} visible={false}>
        <group ref={spin}>
          <lineSegments geometry={wheel.g} material={wheel.mat} renderOrder={7} />
          <mesh material={wheel.disc} rotation-y={Math.PI / 2} renderOrder={7}><circleGeometry args={[WHEEL.r, 48]} /></mesh>
        </group>
        <mesh material={wheel.patch} position={[0, -WHEEL.r + 0.004, 0]} rotation-x={-Math.PI / 2} renderOrder={7}><ringGeometry args={[0.03, 0.045, 32]} /></mesh>
      </group>
      {/* roller-top contact line */}
      <mesh material={wheel.patch} position={[0, ROLLER.center.y + ROLLER.r + 0.002, ROLLER.center.z]} rotation-x={-Math.PI / 2} renderOrder={7}><planeGeometry args={[WHEEL.halfWidth * 2, 0.006]} /></mesh>
    </>
  );
}
