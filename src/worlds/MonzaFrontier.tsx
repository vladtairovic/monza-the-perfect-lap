import { useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { revealUniforms } from '@/engines/track/reveal';
import type { Boundary } from '@/engines/track/boundary';

/**
 * Energy particles and small geometric fragments drifting up from the holographic band that ends
 * the cut-out Monza terrain (boundary.ts). Both are animated entirely on the GPU (no per-frame CPU
 * work), additive red, depth-tested, and keep a minimum on-screen size so the frontier still reads
 * in extreme aerial shots. They are hidden while a reveal transition is running.
 */
function seeded(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

const shared = { uTime: { value: 0 }, uPx: { value: 1 } };

function particlesMaterial() {
  return withLogDepth(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: shared,
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uPx;
      attribute vec4 aSeed;            // phase, speed, size, drift
      varying float vA;
      void main() {
        float life = fract(uTime * aSeed.y + aSeed.x);
        vec3 p = position;
        p.y += life * 16.0;
        p.x += sin(uTime * 0.6 + aSeed.x * 40.0) * aSeed.w;
        p.z += cos(uTime * 0.5 + aSeed.x * 31.0) * aSeed.w;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        vA = smoothstep(0.0, 0.15, life) * (1.0 - smoothstep(0.55, 1.0, life));
        gl_PointSize = clamp(aSeed.z * 900.0 / max(-mv.z, 1.0), 1.6, 7.0) * uPx;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        vec2 c = gl_PointCoord - 0.5; float r = dot(c, c) * 4.0;
        float a = exp(-r * 3.0) * vA;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vec3(1.0, 0.2, 0.12) * a * 2.4, 1.0);
      }`,
  }));
}

function fragmentsMaterial() {
  return withLogDepth(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
    uniforms: shared,
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute vec4 aSeed;            // phase, speed, size, spin
      varying float vA; varying vec3 vN;
      mat3 frRot(vec3 a) {
        float cx = cos(a.x), sx = sin(a.x), cy = cos(a.y), sy = sin(a.y), cz = cos(a.z), sz = sin(a.z);
        return mat3(cy * cz, cy * sz, -sy, sx * sy * cz - cx * sz, sx * sy * sz + cx * cz, sx * cy, cx * sy * cz + sx * sz, cx * sy * sz - sx * cz, cx * cy);
      }
      void main() {
        float life = fract(uTime * aSeed.y + aSeed.x);
        mat3 R = frRot(vec3(uTime * aSeed.w, uTime * aSeed.w * 0.7 + aSeed.x * 6.0, aSeed.x * 12.0));
        float s = aSeed.z * (1.0 - smoothstep(0.6, 1.0, life));
        vec3 base = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        vec3 p = base + R * position * s + vec3(0.0, 1.0 + life * 22.0, 0.0);
        vN = normalize(R * normal);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0);
        vA = smoothstep(0.0, 0.1, life) * (1.0 - smoothstep(0.5, 1.0, life));
      }`,
    fragmentShader: /* glsl */ `
      varying float vA; varying vec3 vN;
      void main() {
        float rim = 0.45 + 0.55 * abs(vN.y);
        gl_FragColor = vec4(vec3(1.0, 0.22, 0.13) * vA * rim * 1.8, 1.0);
      }`,
  }));
}

export function MonzaFrontier({ boundary }: { boundary: Boundary }) {
  const gl = useThree((s) => s.gl);
  const { points, fragments } = useMemo(() => {
    const r = seeded(4242);
    const ring = boundary.ring;
    const nP = Math.min(2600, ring.length * 2), nF = Math.min(700, ring.length);
    // particles
    const pos = new Float32Array(nP * 3), seed = new Float32Array(nP * 4);
    for (let i = 0; i < nP; i++) {
      const c = ring[Math.floor(r() * ring.length)];
      const x = c.x + (r() - 0.5) * 16, z = c.z + (r() - 0.5) * 16;
      pos.set([x, boundary.heightAt(x, z) + 0.3, z], i * 3);
      seed.set([r(), 0.025 + r() * 0.05, 0.35 + r() * 0.65, 0.4 + r() * 1.6], i * 4);
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    const pts = new THREE.Points(pg, particlesMaterial());
    pts.frustumCulled = false; pts.renderOrder = 3;
    // fragments (small tetrahedra)
    const fg = new THREE.TetrahedronGeometry(1, 0);
    const im = new THREE.InstancedMesh(fg, fragmentsMaterial(), nF);
    const fseed = new Float32Array(nF * 4); const m = new THREE.Matrix4();
    for (let i = 0; i < nF; i++) {
      const c = ring[Math.floor(r() * ring.length)];
      const x = c.x + (r() - 0.5) * 22, z = c.z + (r() - 0.5) * 22;
      im.setMatrixAt(i, m.makeTranslation(x, boundary.heightAt(x, z), z));
      fseed.set([r(), 0.02 + r() * 0.035, 0.25 + r() * 0.9, 0.3 + r() * 1.2], i * 4);
    }
    fg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(fseed, 4));
    im.frustumCulled = false; im.renderOrder = 3;
    return { points: pts, fragments: im };
  }, [boundary]);

  useFrame((state) => {
    shared.uTime.value = state.clock.elapsedTime;
    shared.uPx.value = gl.getPixelRatio();
    // the frontier belongs to the finished world: hidden while a reveal transition rebuilds it
    const on = revealUniforms.uRevealRadius.value > 1e5;
    points.visible = on; fragments.visible = on;
  });

  return (
    <group name="MonzaFrontier">
      <primitive object={points} />
      <primitive object={fragments} />
    </group>
  );
}
