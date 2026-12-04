import * as THREE from 'three';
import { withLogDepth } from '@/engines/shaders/logDepth';

/**
 * Holographic material: volumetric-looking hologram for real 3D geometry.
 * Fresnel rim, world-space scanlines, interference bands, procedural noise flicker,
 * reconstruction (scan plane / dissolve) shared with the solid materials through `HoloUniforms`.
 */
export const NOISE_GLSL = /* glsl */ `
float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(h31(i+vec3(0,0,0)),h31(i+vec3(1,0,0)),f.x), mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x), mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y), f.z);
}
`;

export interface HoloUniforms {
  uTime: { value: number };
  uColor: { value: THREE.Color };
  uOpacity: { value: number };
  uScanPlane: { value: THREE.Vector4 };
  uScanOn: { value: number };
  uDissolve: { value: number };
  uNoiseScale: { value: number };
  uFresnelPow: { value: number };
  uLineDensity: { value: number };
}

export function createHoloUniforms(color = new THREE.Color('#ff2a1a')): HoloUniforms {
  return {
    uTime: { value: 0 },
    uColor: { value: color },
    uOpacity: { value: 1 },
    uScanPlane: { value: new THREE.Vector4(0, 0, 1, -1e6) },
    uScanOn: { value: 0 },
    uDissolve: { value: 1 },
    uNoiseScale: { value: 7 },
    uFresnelPow: { value: 2.2 },
    uLineDensity: { value: 90 },
  };
}

export function createHoloMaterial(u: HoloUniforms, opts: { wire?: boolean } = {}): THREE.ShaderMaterial {
  return withLogDepth(new THREE.ShaderMaterial({
    uniforms: u as unknown as Record<string, THREE.IUniform>,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    wireframe: !!opts.wire,
    toneMapped: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorld; varying vec3 vNormalW; varying vec3 vView;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float g = step(0.985, fract(sin(floor(uTime * 9.0) * 12.9898) * 43758.5453));
        wp.x += g * 0.012 * sin(wp.y * 60.0 + uTime * 40.0);
        vWorld = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vView = cameraPosition - wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uColor; uniform float uOpacity; uniform vec4 uScanPlane; uniform float uScanOn;
      uniform float uDissolve; uniform float uNoiseScale; uniform float uFresnelPow; uniform float uLineDensity;
      varying vec3 vWorld; varying vec3 vNormalW; varying vec3 vView;
      ${NOISE_GLSL}
      void main(){
        float side = dot(uScanPlane.xyz, vWorld) + uScanPlane.w;
        float nz = vnoise(vWorld * uNoiseScale);
        float edge = 0.0;
        if (uScanOn > 0.5) { if (side <= 0.0) discard; edge = exp(-side * 22.0); }
        else { if (nz >= uDissolve) discard; edge = smoothstep(0.06, 0.0, abs(nz - uDissolve)) * step(uDissolve, 0.999); }
        vec3 V = normalize(vView); vec3 N = normalize(vNormalW);
        float fres = pow(1.0 - abs(dot(N, V)), uFresnelPow);
        float lines = smoothstep(0.55, 1.0, sin((vWorld.y * uLineDensity) - uTime * 3.0) * 0.5 + 0.5);
        float band = smoothstep(0.92, 1.0, sin(vWorld.y * 3.0 + uTime * 1.7) * 0.5 + 0.5);
        float flicker = 0.92 + 0.08 * sin(uTime * 23.0 + vWorld.x * 3.0);
        float a = (0.035 + fres * 0.55 + lines * 0.05 + band * 0.12) * flicker;
        vec3 col = uColor * (0.6 + fres * 1.6) + vec3(1.0, 0.70, 0.66) * edge * 3.0;
        gl_FragColor = vec4(col * (a + edge * 1.5) * uOpacity, 1.0);
      }`,
  }));
}

/**
 * Injects scan-plane / dissolve clipping into a standard (PBR) material so the solid car and the
 * hologram are exact complements during "reconstruction" transitions.
 */
export function injectReconstruction(mat: THREE.Material, u: HoloUniforms) {
  const m = mat as THREE.MeshStandardMaterial;
  if (m.userData.reconstruction) return;
  m.userData.reconstruction = true;
  const prev = m.onBeforeCompile?.bind(m);
  m.onBeforeCompile = (shader, renderer) => {
    prev?.(shader, renderer);
    shader.uniforms.uScanPlane = u.uScanPlane;
    shader.uniforms.uScanOn = u.uScanOn;
    shader.uniforms.uDissolve = u.uDissolve;
    shader.uniforms.uNoiseScale = u.uNoiseScale;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vReconWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvReconWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vReconWorld; uniform vec4 uScanPlane; uniform float uScanOn; uniform float uDissolve; uniform float uNoiseScale;\n${NOISE_GLSL}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (uScanOn > 0.5) { if (dot(uScanPlane.xyz, vReconWorld) + uScanPlane.w > 0.0) discard; }
        else if (uDissolve > 0.0) { if (vnoise(vReconWorld * uNoiseScale) < uDissolve) discard; }`);
  };
  m.customProgramCacheKey = () => 'recon';
  m.needsUpdate = true;
}
