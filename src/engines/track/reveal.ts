import * as THREE from 'three';

/**
 * World-space radial reveal shared by every Monza material (track, structures, vegetation).
 *  mode 0: fragments farther than `radius` from `center` are discarded (materialisation from darkness)
 *  mode 1: fragments farther than `radius` are drawn as hologram lines (real ↔ hologram metamorphosis)
 * A glowing band marks the reconstruction front. radius ≥ 1e5 disables the effect.
 *
 * Geographic boundary (boundary.ts), always on once built: fragments up to uBoundKeep metres outside
 * the circuit region are untouched; the next uBoundBand metres become a red hologram (polygon lines,
 * pulses, noise dissolution with glowing edges) and everything beyond is discarded.
 */
export const revealUniforms = {
  uRevealCenter: { value: new THREE.Vector3() },
  uRevealRadius: { value: 1e6 },
  uRevealBand: { value: 8 },
  uRevealMode: { value: 0 },
  uRevealTime: { value: 0 },
  uBoundTex: { value: new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1) as THREE.Texture },
  uBoundRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  uBoundOn: { value: 0 },
  uBoundKeep: { value: 200 },
  uBoundBand: { value: 40 },
  /** 1 = holographic band beyond uBoundKeep (realistic style) · 0 = clean cut (maquette style: the plinth edge takes over) */
  uBoundHolo: { value: 1 },
};

export function injectReveal(mat: THREE.Material) {
  if (mat.userData.reveal) return;
  mat.userData.reveal = true;
  const prev = mat.onBeforeCompile?.bind(mat);
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.(shader, renderer);
    Object.assign(shader.uniforms, revealUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRevealWorld;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          vRevealWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vRevealWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vRevealWorld; uniform vec3 uRevealCenter; uniform float uRevealRadius; uniform float uRevealBand; uniform float uRevealMode; uniform float uRevealTime;
        uniform sampler2D uBoundTex; uniform vec4 uBoundRect; uniform float uBoundOn; uniform float uBoundKeep; uniform float uBoundBand; uniform float uBoundHolo;
        float bndHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float bndNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(bndHash(i), bndHash(i + vec2(1.0, 0.0)), f.x), mix(bndHash(i + vec2(0.0, 1.0)), bndHash(i + vec2(1.0, 1.0)), f.x), f.y); }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float rvD = distance(vRevealWorld.xz, uRevealCenter.xz) - uRevealRadius;
        float rvHolo = 0.0;
        // geographic boundary: keep / holographic band / cut
        float bndT = 0.0, bndEdge = 0.0;
        if (uBoundOn > 0.5) {
          float bndD = texture2D(uBoundTex, (vRevealWorld.xz - uBoundRect.xy) * uBoundRect.zw).r;
          if (bndD > uBoundKeep) {
            if (uBoundHolo < 0.5) discard;
            bndT = clamp((bndD - uBoundKeep) / uBoundBand, 0.0, 1.0);
            // fragments: coarse cells drop out first, fine noise frays their edges
            float bndN = bndNoise(vRevealWorld.xz * 0.09) * 0.65 + bndNoise(vRevealWorld.xz * 0.6 + vRevealWorld.y * 0.3) * 0.35;
            float bndCut = bndT * 1.12 - 0.08;
            if (bndN < bndCut) discard;
            bndEdge = 1.0 - smoothstep(0.0, 0.07, bndN - bndCut);
          }
        }
        if (uRevealRadius < 1e5) {
          if (rvD > 0.0) {
            if (uRevealMode < 0.5) discard;
            rvHolo = 1.0;
          }
        }`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        if (bndT > 0.0) {
          vec3 bndCol = vec3(1.0, 0.165, 0.10);
          // polygon lines: triangular lattice on the ground + horizontal layers on vertical faces
          vec2 q = vRevealWorld.xz / 7.0;
          vec3 fam = vec3(q.x, dot(q, vec2(0.5, 0.8660254)), dot(q, vec2(-0.5, 0.8660254)));
          vec3 dl = abs(fract(fam) - 0.5); vec3 fw = max(fwidth(fam), vec3(1e-4));
          vec3 ln3 = 1.0 - smoothstep(fw * 0.6, fw * 1.6, 0.5 - dl);
          float ly = 1.0 - smoothstep(0.0, max(fwidth(vRevealWorld.y / 3.0), 1e-4) * 1.6, 0.5 - abs(fract(vRevealWorld.y / 3.0) - 0.5));
          float wire = max(max(ln3.x, ln3.y), max(ln3.z, ly * 0.6)) * smoothstep(0.0, 0.3, bndT);
          float pulse = pow(0.5 + 0.5 * sin(bndT * 9.0 - uRevealTime * 2.4), 6.0);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * 0.18 + bndCol * 0.06, smoothstep(0.0, 0.55, bndT));
          gl_FragColor.rgb += bndCol * (wire * (1.3 + 2.2 * pulse) + bndEdge * 3.5 + pulse * 0.25 * bndT);
        }
        if (uRevealRadius < 1e5) {
          float rvEdge = exp(-abs(rvD) / max(uRevealBand, 0.001));
          if (rvHolo > 0.5) {
            // anti-aliased ground grid (20 m minor / 100 m major) + slow travelling scan: the old height-based
            // lines became jagged blobs on flat surfaces seen from above
            vec2 rvG1 = vRevealWorld.xz / 20.0, rvG2 = vRevealWorld.xz / 100.0;
            vec2 rvW1 = max(fwidth(rvG1), vec2(1e-4)), rvW2 = max(fwidth(rvG2), vec2(1e-4));
            vec2 rvL1 = 1.0 - smoothstep(rvW1 * 0.5, rvW1 * 1.5, abs(fract(rvG1 - 0.5) - 0.5));
            vec2 rvL2 = 1.0 - smoothstep(rvW2 * 0.6, rvW2 * 1.8, abs(fract(rvG2 - 0.5) - 0.5));
            float grid = max(rvL1.x, rvL1.y) * 0.35 * (1.0 - smoothstep(0.25, 0.6, max(rvW1.x, rvW1.y))) + max(rvL2.x, rvL2.y);
            float lines = smoothstep(0.9, 1.0, sin((vRevealWorld.x + vRevealWorld.z) * 0.02 - uRevealTime * 1.5) * 0.5 + 0.5) * 0.25;
            vec3 holo = vec3(1.0, 0.165, 0.10);
            gl_FragColor.rgb = holo * (0.08 + lines + grid * 0.55) + holo * rvEdge * 1.6;
          } else {
            // materialisation front: a soft scarlet edge (the pale white band washed out the dark maquette)
            gl_FragColor.rgb += vec3(1.0, 0.32, 0.24) * rvEdge * 1.5;
          }
        }`);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '|reveal';
  mat.needsUpdate = true;
}
