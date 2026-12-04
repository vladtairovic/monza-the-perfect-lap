import * as THREE from 'three';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { dataTexture, normalFromHeight, hash1, hash2, vnoise } from '@/worlds/lab/platformKit';

/**
 * ENGINE BAY materials — realistic PBR metals (cast / machined aluminium, steel, titanium, Inconel, gold heat
 * foil, clear-coated carbon) from small procedural textures (no image files), plus the two custom shaders of the
 * scene: the analysis highlight overlay (fresnel + scan bands) and the energy-flow particles. Emissive is used
 * only for energy (heat, battery cells, holograms, light fixtures).
 */

// ------------------------------------------------------------------------------------------------
// textures
function castTexture() {
  const N = 256; const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const n = vnoise(x / 6, y / 6, N / 6, N / 6) * 0.6 + vnoise(x / 1.7, y / 1.7, N / 1.7, N / 1.7) * 0.4;
    const pit = hash2(x, y) > 0.985 ? 0.25 : 0;
    const o = (y * N + x) * 4;
    d[o] = 255; d[o + 1] = Math.round(THREE.MathUtils.clamp(0.3 + n * 0.28 + pit, 0, 1) * 255); d[o + 2] = 255; d[o + 3] = 255;
  }
  return dataTexture(d, N, N, { wrapS: true, wrapT: true });
}
/** 2×2 twill carbon weave: colour (sRGB) + roughness + normal */
function carbonTextures() {
  const N = 256; const T = 32; // 8 tows across
  const col = new Uint8Array(N * N * 4); const rough = new Uint8Array(N * N * 4); const hf = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const cx = Math.floor(x / T), cy = Math.floor(y / T);
    const warp = ((cx + cy) >> 1) % 2 === 0; // twill: diagonal shift
    const fx = (x % T) / T, fy = (y % T) / T;
    const along = warp ? fy : fx, across = warp ? fx : fy;
    const crown = Math.sin(across * Math.PI); // tow cross-section
    const fib = (hash1((warp ? x : y) * 1.3) - 0.5) * 0.08;
    const sheen = 0.5 + 0.5 * Math.cos(along * Math.PI * 2) * 0.2;
    const v = 0.07 + crown * 0.07 * sheen + fib * 0.4;
    const o = (y * N + x) * 4;
    const c = Math.round(THREE.MathUtils.clamp(v, 0, 1) * 255);
    col[o] = c; col[o + 1] = c; col[o + 2] = Math.round(c * 1.04); col[o + 3] = 255;
    rough[o] = 255; rough[o + 1] = Math.round((0.32 + (1 - crown) * 0.22) * 255); rough[o + 2] = 255; rough[o + 3] = 255;
    hf[y * N + x] = crown * 0.6 + fib;
  }
  return {
    map: dataTexture(col, N, N, { wrapS: true, wrapT: true, srgb: true }),
    rough: dataTexture(rough, N, N, { wrapS: true, wrapT: true }),
    normal: dataTexture(normalFromHeight(hf, N, N, 1.4, true, true), N, N, { wrapS: true, wrapT: true }),
  };
}
/** crinkled gold heat-shield foil (normal map) */
function foilNormal() {
  const N = 128; const hf = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) hf[y * N + x] = Math.abs(vnoise(x / 5, y / 5, N / 5, N / 5) - 0.5) * 2 + vnoise(x / 2, y / 2, N / 2, N / 2) * 0.3;
  return dataTexture(normalFromHeight(hf, N, N, 3.2, true, true), N, N, { wrapS: true, wrapT: true });
}

let cache: ReturnType<typeof build> | null = null;
function build() {
  const cast = castTexture();
  const carbon = carbonTextures();
  const foil = foilNormal();
  for (const t of [carbon.map, carbon.rough, carbon.normal]) t.repeat.set(3, 3);
  cast.repeat.set(2, 2); foil.repeat.set(3, 3);
  const phys = (p: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial({ envMapIntensity: 1, ...p });
  return {
    alu: phys({ color: '#a9aeb3', metalness: 1, roughness: 1, roughnessMap: cast }),
    aluMachined: phys({ color: '#cfd2d5', metalness: 1, roughness: 0.17 }),
    steel: phys({ color: '#b6babf', metalness: 1, roughness: 0.24 }),
    titanium: phys({ color: '#8e8983', metalness: 1, roughness: 0.3 }),
    inconel: phys({ color: '#56514d', metalness: 1, roughness: 0.46, emissive: new THREE.Color('#ff3a12'), emissiveIntensity: 0 }),
    exhaust: phys({ color: '#7a716a', metalness: 1, roughness: 0.34, emissive: new THREE.Color('#ff3a12'), emissiveIntensity: 0 }),
    gold: phys({ color: '#c9a464', metalness: 1, roughness: 0.3, normalMap: foil, normalScale: new THREE.Vector2(0.6, 0.6) }),
    carbon: phys({ color: '#ffffff', map: carbon.map, metalness: 0.15, roughness: 1, roughnessMap: carbon.rough, normalMap: carbon.normal, normalScale: new THREE.Vector2(0.35, 0.35), clearcoat: 1, clearcoatRoughness: 0.07 }),
    anodised: phys({ color: '#1c1e21', metalness: 0.7, roughness: 0.42 }),
    rubber: phys({ color: '#0d0e10', metalness: 0, roughness: 0.75 }),
    hv: phys({ color: '#8a1a10', metalness: 0, roughness: 0.55, clearcoat: 0.4 }),
    cells: new THREE.MeshStandardMaterial({ color: '#1a1712', metalness: 0.4, roughness: 0.35, emissive: new THREE.Color('#c6a76a'), emissiveIntensity: 0 }),
  };
}
export type PuMaterials = ReturnType<typeof build>;
export const puMaterials = (): PuMaterials => (cache ??= build());

// ------------------------------------------------------------------------------------------------
// analysis highlight: additive fresnel + world-space scan bands over a part (same geometry, slightly inflated)
export function createHighlightMaterial(color: string) {
  return withLogDepth(new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 0 }, uTime: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main(){
        vec3 p = position + normal * 0.0015;
        vec4 w = vec4(p, 1.0);
        vec3 n = normal;
        #ifdef USE_INSTANCING
          w = instanceMatrix * w; n = mat3(instanceMatrix) * n;
        #endif
        w = modelMatrix * w;
        vW = w.xyz; vN = normalize(mat3(modelMatrix) * n); vV = cameraPosition - w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uOpacity; uniform float uTime;
      varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main(){
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.4);
        float scan = smoothstep(0.92, 1.0, fract(vW.y * 6.0 - uTime * 0.7));
        float lines = 0.5 + 0.5 * sin(vW.y * 900.0);
        gl_FragColor = vec4(uColor * (0.03 + f * 0.7 + scan * 0.3 + lines * 0.02) * uOpacity, 1.0);
      }`,
  }));
}

// ------------------------------------------------------------------------------------------------
// energy-flow particles: soft round additive points (positions/colours/alpha/size written on the CPU)
export function createFlowMaterial() {
  return withLogDepth(new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 500 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: /* glsl */ `
      attribute vec3 aColor; attribute float aAlpha; attribute float aSize; uniform float uScale;
      varying vec3 vC; varying float vA;
      void main(){
        vC = aColor; vA = aAlpha;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aAlpha > 0.001 ? clamp(uScale * aSize / max(0.05, -mv.z), 1.0, 64.0) : 0.0;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC; varying float vA;
      void main(){
        vec2 c = gl_PointCoord - 0.5; float d = length(c);
        float core = smoothstep(0.5, 0.0, d); core *= core;
        gl_FragColor = vec4(vC * core * vA, 1.0);
      }`,
  }));
}
