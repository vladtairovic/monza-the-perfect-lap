import * as THREE from 'three';
import { withLogDepth } from '@/engines/shaders/logDepth';

/**
 * Backdrop of the Monza world beyond the geographic cut-out (Atmosphere.tsx places both every frame):
 *  - an infinite space sky: deep black with discreet red nebulae and a warm sun glow aligned with the
 *    scene's real sun direction (no stars). The nebulae are fractal noise (20 noise evaluations per pixel),
 *    so they are rendered ONCE into a cube map when the world mounts; on screen the sky is one cube-map
 *    read per pixel plus the analytic sun glow;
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

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

/** the nebula layer, unchanged from the original live shader (only the star layers were removed) */
const NEBULA_FRAG = /* glsl */ `
  varying vec3 vDir;
  float spH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float spN(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(spH(i), spH(i + vec3(1, 0, 0)), f.x), mix(spH(i + vec3(0, 1, 0)), spH(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(spH(i + vec3(0, 0, 1)), spH(i + vec3(1, 0, 1)), f.x), mix(spH(i + vec3(0, 1, 1)), spH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float spF(vec3 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * spN(p); p *= 2.03; a *= 0.5; } return v; }
  void main() {
    vec3 d = normalize(vDir);
    vec3 col = vec3(0.0);
    float n = spF(d * 1.7 + vec3(3.1, 0.0, 1.7));
    float m = spF(d * 3.4 + vec3(n * 1.4, 2.0, -n));
    float neb = smoothstep(0.5, 0.82, n) * (0.55 + 0.45 * m);
    float dust = smoothstep(0.55, 0.75, spF(d * 5.0 + 9.0));
    col += mix(vec3(0.05, 0.004, 0.003), vec3(0.42, 0.05, 0.03), m) * neb * 0.32 * (1.0 - dust * 0.6);
    col += vec3(0.012, 0.004, 0.006) * smoothstep(0.35, 0.9, spF(d * 0.9 - 4.0));
    gl_FragColor = vec4(col, 1.0);
  }`;

/** Renders the nebula layer once into a half-float cube map (512² per face: the nebulae are low-frequency). */
function bakeNebula(renderer: THREE.WebGLRenderer, size = 512): THREE.Texture {
  const rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const mat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthTest: false, depthWrite: false, vertexShader: SKY_VERT, fragmentShader: NEBULA_FRAG });
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
  const scene = new THREE.Scene(); scene.add(box);
  const prev = renderer.getRenderTarget();
  new THREE.CubeCamera(0.1, 10, rt).update(renderer, scene);
  renderer.setRenderTarget(prev);
  mat.dispose(); box.geometry.dispose();
  return rt.texture;
}

export function createSpaceSky(renderer: THREE.WebGLRenderer, radius = 20000) {
  const mat = withLogDepth(new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, toneMapped: false,
    uniforms: { uSunDir: spaceUniforms.uSunDir, uNebula: { value: bakeNebula(renderer) } },
    vertexShader: SKY_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir; uniform samplerCube uNebula;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = textureCube(uNebula, d).rgb;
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
