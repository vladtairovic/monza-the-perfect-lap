import * as THREE from 'three';
import { withLogDepth } from '@/engines/shaders/logDepth';

/**
 * Backdrop of the Monza world beyond the geographic cut-out (Atmosphere.tsx places both every frame):
 *  - an infinite space sky: deep black, procedural stars in three layers (anti-aliased, twinkling),
 *    discreet red nebulae and a warm sun glow aligned with the scene's real sun direction;
 *  - an infinite red holographic grid under the circuit: a plane that follows the camera while its
 *    lines are computed in world space (no repetition seams, no giant geometry), anti-aliased with
 *    screen-space derivatives and faded with distance so no edge is ever visible.
 * Only the background changes: the circuit keeps the sun, sky-light and environment lighting.
 */
export const spaceUniforms = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uCamH: { value: 0 },
  uCenter: { value: new THREE.Vector2(420, -170) },
};

export function createSpaceSky(radius = 20000) {
  const mat = withLogDepth(new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, toneMapped: false,
    uniforms: spaceUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uSunDir;
      varying vec3 vDir;
      float spH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      vec3 spH3(vec3 p) { return vec3(spH(p), spH(p + 17.31), spH(p + 41.7)); }
      float spN(vec3 x) {
        vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(spH(i), spH(i + vec3(1, 0, 0)), f.x), mix(spH(i + vec3(0, 1, 0)), spH(i + vec3(1, 1, 0)), f.x), f.y),
                   mix(mix(spH(i + vec3(0, 0, 1)), spH(i + vec3(1, 0, 1)), f.x), mix(spH(i + vec3(0, 1, 1)), spH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
      }
      float spF(vec3 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * spN(p); p *= 2.03; a *= 0.5; } return v; }
      vec3 starLayer(vec3 d, float scale, float density, float bright) {
        vec3 p = d * scale; vec3 c = floor(p); vec3 f = fract(p);
        float h = spH(c);
        if (h > density) return vec3(0.0);
        vec3 o = 0.2 + 0.6 * spH3(c);
        float px = max(length(fwidth(p)), 1e-4);
        float r = length(f - o);
        float k = exp(-r * r / (0.0016 + px * px * 0.6));
        float tw = 0.8 + 0.2 * sin(uTime * (1.0 + h * 40.0) + h * 300.0);
        float t = spH(c + 7.7);
        vec3 col = t < 0.15 ? vec3(1.0, 0.72, 0.62) : t < 0.6 ? vec3(1.0, 0.96, 0.92) : vec3(0.88, 0.92, 1.0);
        return col * k * bright * tw * (0.4 + 0.6 * spH(c + 3.1));
      }
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = vec3(0.0);
        // nebulae: large, faint, red
        float n = spF(d * 1.7 + vec3(3.1, 0.0, 1.7));
        float m = spF(d * 3.4 + vec3(n * 1.4, 2.0, -n));
        float neb = smoothstep(0.5, 0.82, n) * (0.55 + 0.45 * m);
        float dust = smoothstep(0.55, 0.75, spF(d * 5.0 + 9.0));
        col += mix(vec3(0.05, 0.004, 0.003), vec3(0.42, 0.05, 0.03), m) * neb * 0.32 * (1.0 - dust * 0.6);
        col += vec3(0.012, 0.004, 0.006) * smoothstep(0.35, 0.9, spF(d * 0.9 - 4.0));
        // stars (three depth layers), dimmed inside dense nebula
        vec3 st = starLayer(d, 140.0, 0.018, 3.0) + starLayer(d, 330.0, 0.03, 1.6) + starLayer(d, 760.0, 0.05, 0.9);
        col += st * (1.0 - neb * 0.4);
        // sun glow along the real light direction
        float sd = max(dot(d, normalize(uSunDir)), 0.0);
        col += vec3(1.0, 0.86, 0.7) * (pow(sd, 3000.0) * 30.0 + pow(sd, 120.0) * 0.25 + pow(sd, 12.0) * 0.02);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  const sky = new THREE.Mesh(new THREE.SphereGeometry(radius, 64, 32), mat);
  sky.frustumCulled = false; sky.renderOrder = -10; sky.name = 'SpaceSky';
  return sky;
}

export function createHoloGrid(size = 80000, y = 170) {
  const mat = withLogDepth(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
    uniforms: spaceUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uCamH; uniform vec2 uCenter;
      varying vec3 vW;
      float gLine(vec2 p, float cell, float wpx) {
        vec2 g = p / cell; vec2 fw = max(fwidth(g), vec2(1e-5));
        vec2 l = abs(fract(g - 0.5) - 0.5) / fw;
        float line = 1.0 - min(min(l.x, l.y) / wpx, 1.0);
        float fade = 1.0 - smoothstep(0.08, 0.45, max(fw.x, fw.y)); // sub-pixel cells fade out (no moiré)
        return line * fade;
      }
      void main() {
        vec2 p = vW.xz;
        float dCam = distance(p, cameraPosition.xz);
        float reach = 2500.0 + uCamH * 1.6;
        float fade = exp(-dCam / reach) * (1.0 - smoothstep(0.55, 0.95, dCam / 40000.0));
        float minor = gLine(p, 40.0, 1.0) * 0.16;
        float major = gLine(p, 200.0, 1.3) * 0.55;
        float dC = distance(p, uCenter);
        float pulse = pow(0.5 + 0.5 * sin(dC * 0.004 - uTime * 0.9), 10.0);
        float glow = exp(-dC / 2200.0);
        vec3 red = vec3(1.0, 0.165, 0.10);
        vec3 col = red * ((minor + major) * (0.55 + 0.9 * pulse) * (0.35 + 0.9 * glow) + glow * 0.025);
        gl_FragColor = vec4(col * fade, 1.0);
      }`,
  }));
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(size, size, 1, 1).rotateX(-Math.PI / 2), mat);
  plane.position.y = y; plane.frustumCulled = false; plane.renderOrder = -5; plane.name = 'HoloGrid';
  return plane;
}
