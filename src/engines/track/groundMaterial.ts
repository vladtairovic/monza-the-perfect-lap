import * as THREE from 'three';

/**
 * Ground upgrade for the Monza terrain (inner grass, verges, sand traps, outer satellite terrain).
 * The paved track (asphalt, kerbs, lines, grooves) is NOT touched.
 *
 * Why: the supplied ground textures are tiny for their footprint: the infield grass is one 512 px
 * image over 1.2 km (≈ 2.3 m per texel), the outer terrain 512 px over 6 km (≈ 12 m per texel), and
 * the sand detail tiles every 2.6 m, so it averages to a flat colour from afar. Real detail therefore
 * only showed up close, and the macro maps looked blocky/blurred everywhere.
 *
 * What (all in the existing material, original textures kept as the colour base):
 *  - bicubic (B-spline) sampling of the low-res macro maps: no texel blocks, smooth gradients;
 *  - luminance-neutral procedural detail in WORLD space at five scales (1.7 m, 6.3 m, 47 m, 310 m,
 *    1.9 km): grass/gravel grain up close, clumps and patches at mid range, large meadow/field
 *    variation for aerial shots, so there is real detail at every camera distance;
 *  - subtle dry/fresh hue drift on grass and satellite ground;
 *  - derivative-based micro-relief (bump) near the camera, faded out with distance;
 *  - roughness variation from the same detail.
 */
export type GroundKind = 'grass' | 'sand' | 'satellite';
const KIND: Record<GroundKind, number> = { grass: 0, sand: 1, satellite: 2 };

let detailTex: THREE.DataTexture | null = null;

function makeNoise(seed: number) {
  const tables = new Map<number, Float32Array>();
  const table = (period: number) => {
    let t = tables.get(period);
    if (!t) {
      t = new Float32Array(period * period);
      let s = (seed * 9301 + period * 49297) >>> 0;
      for (let i = 0; i < t.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; t[i] = s / 4294967296; }
      tables.set(period, t);
    }
    return t;
  };
  const noise = (x: number, y: number, period: number) => {
    const t = table(period);
    const fx = x * period, fy = y * period;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const ux = fx - ix, uy = fy - iy;
    const sx = ux * ux * (3 - 2 * ux), sy = uy * uy * (3 - 2 * uy);
    const x0 = ((ix % period) + period) % period, y0 = ((iy % period) + period) % period;
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const a = t[y0 * period + x0], b = t[y0 * period + x1], c = t[y1 * period + x0], d = t[y1 * period + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const fbm = (x: number, y: number, base: number, oct: number) => {
    let v = 0, amp = 0.5, p = base, norm = 0;
    for (let o = 0; o < oct; o++) { v += amp * noise(x, y, p); norm += amp; amp *= 0.5; p *= 2; }
    return v / norm;
  };
  return { noise, fbm };
}

/** Tileable 512² detail texture: R grass grain, G gravel/soil grain, B mid patches, A large patches. */
export function groundDetailTexture(): THREE.DataTexture {
  if (detailTex) return detailTex;
  const N = 512;
  const a = makeNoise(11), b = makeNoise(29), c = makeNoise(47), d = makeNoise(83);
  const ch = [new Float32Array(N * N), new Float32Array(N * N), new Float32Array(N * N), new Float32Array(N * N)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, k = y * N + x;
    // grass: fine grain + small clumps + rare dark specks (soil, clover)
    const g = a.fbm(u, v, 64, 3) * 0.65 + a.fbm(u, v, 16, 2) * 0.35;
    const speck = a.noise(u, v, 256) > 0.93 ? -0.25 : 0;
    ch[0][k] = g + speck;
    // gravel / soil: pebbles (thresholded cells) over grain
    const peb = b.noise(u, v, 96);
    ch[1][k] = b.fbm(u, v, 48, 3) * 0.5 + (peb > 0.62 ? 0.35 + (peb - 0.62) : 0) + (peb < 0.18 ? -0.2 : 0);
    // patches
    ch[2][k] = c.fbm(u, v, 4, 5);
    ch[3][k] = d.fbm(u, v, 2, 5);
  }
  // normalise each channel to mean 0.5 and a fixed spread, so the modulation is luminance neutral
  const data = new Uint8Array(N * N * 4);
  ch.forEach((arr, ci) => {
    let m = 0; for (const x of arr) m += x; m /= arr.length;
    let s = 0; for (const x of arr) s += (x - m) * (x - m); s = Math.sqrt(s / arr.length) || 1;
    for (let k = 0; k < arr.length; k++) data[k * 4 + ci] = Math.max(0, Math.min(255, (0.5 + (arr[k] - m) / s * 0.16) * 255));
  });
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 16; t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  detailTex = t;
  return t;
}

const COMMON = /* glsl */ `
uniform sampler2D uGDetail; uniform float uGKind; uniform float uGStrength;
uniform sampler2D uGPhoto; uniform float uGHasPhoto;
varying vec3 vGroundW;
vec4 gCubic(float v) { vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v; vec4 s = n * n * n;
  float x = s.x, y = s.y - 4.0 * s.x, z = s.z - 4.0 * s.y + 6.0 * s.x; return vec4(x, y, z, 6.0 - x - y - z) * (1.0 / 6.0); }
vec4 gBicubic(sampler2D t, vec2 uv) {
  vec2 ts = vec2(textureSize(t, 0)); vec2 inv = 1.0 / ts;
  uv = uv * ts - 0.5; vec2 f = fract(uv); uv -= f;
  vec4 xc = gCubic(f.x), yc = gCubic(f.y);
  vec4 c = uv.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 o = (c + vec4(xc.yw, yc.yw) / s) * inv.xxyy;
  vec4 s0 = texture2D(t, o.xz), s1 = texture2D(t, o.yz), s2 = texture2D(t, o.xw), s3 = texture2D(t, o.yw);
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}`;

const DETAIL = /* glsl */ `
  vec2 gP = vGroundW.xz;
  float gDist = distance(cameraPosition, vGroundW);
  vec4 gA = texture2D(uGDetail, gP / 1.7);
  vec4 gB = texture2D(uGDetail, gP.yx / 6.3 + 0.37);
  vec4 gB2 = texture2D(uGDetail, gP / 17.0 + 0.53);
  vec4 gC = texture2D(uGDetail, gP / 47.0 + 0.11);
  vec4 gD = texture2D(uGDetail, gP.yx / 310.0 + 0.71);
  vec4 gE = texture2D(uGDetail, gP / 1900.0 + 0.29);
  bool gSand = uGKind > 0.5 && uGKind < 1.5;
  // ORIGINAL photographic grass detail (grass-detail19.png): the supplied grass material is a near-white strip
  // mask that the original game shader multiplies with this photo. White strips = grass; grey strips (paved
  // run-off, verges) keep their own colour. Two scales, the second rotated, hide the tiling.
  float gPhotoW = 0.0, gPhotoL = 0.5;
  if (uGHasPhoto > 0.5) {
    float gMaskL = dot(gMacro.rgb, vec3(0.2126, 0.7152, 0.0722));
    gPhotoW = smoothstep(0.5, 0.78, gMaskL);
    vec3 gPh1 = texture2D(uGPhoto, gP / 3.1).rgb;
    vec3 gPh2 = texture2D(uGPhoto, mat2(0.799, -0.602, 0.602, 0.799) * gP / 11.7 + 0.43).rgb;
    vec3 gPh = mix(gPh1, gPh2, 0.35);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * gPh * 1.12, gPhotoW);
    gPhotoL = clamp(dot(gPh, vec3(0.2126, 0.7152, 0.0722)) / 0.124 * 0.5, 0.0, 1.0);
  }
  // the macro maps also paint paved run-offs, paths and roofs (grey): grass grain and grass tints only
  // where the original colour is green; grey areas get a fine gravel / concrete grain instead
  float gGreen = gSand ? 0.0 : max(clamp((gMacro.g - max(gMacro.r, gMacro.b)) * 14.0, 0.0, 1.0), gPhotoW);
  float gGrass = gA.r * 0.6 + gB.r * 0.4, gGravel = gA.g * 0.6 + gB.g * 0.4;
  float gFine = gSand ? gGravel : mix(mix(0.5, gGravel, 0.55), gGrass, gGreen);
  float gFineAmt = uGStrength * (uGKind > 1.5 ? 0.6 : 1.0) * (1.0 - 0.75 * gPhotoW); // the photo already carries the fine grain
  float gRelief = mix(gFine, gPhotoL, gPhotoW);                                        // micro relief / roughness source
  float gK = (1.0 + (gFine - 0.5) * 2.0 * gFineAmt)
           * (1.0 + (gB2.b - 0.5) * 0.7 * uGStrength)
           * (1.0 + (gC.b - 0.5) * 0.9 * uGStrength)
           * (1.0 + (gD.b - 0.5) * 0.75 * uGStrength)
           * (1.0 + (gE.a - 0.5) * 0.55 * uGStrength);
  diffuseColor.rgb *= gK;
  if (!gSand) {
    // dry (warm) and fresh (cool) patches, kept subtle
    vec3 gDry = vec3(1.07, 1.02, 0.82), gFresh = vec3(0.93, 1.04, 0.97);
    diffuseColor.rgb *= mix(vec3(1.0), mix(gDry, gFresh, clamp((gD.a - 0.5) * 3.0 + 0.5, 0.0, 1.0)), 0.55 * uGStrength * gGreen);
  }
`;

const ROUGH = /* glsl */ `
  roughnessFactor = clamp(roughnessFactor + (0.5 - gRelief) * 0.18, 0.05, 1.0);
`;

const BUMP = /* glsl */ `
  {
    float gBf = 1.0 - smoothstep(50.0, 200.0, gDist);
    if (gBf > 0.001) {
      float gH = ((gRelief - 0.5) * (gSand ? 0.03 : 0.028) + ((gB.b - 0.5) * 0.06 + (gC.b - 0.5) * 0.35) * (gSand ? 1.0 : 0.25 + 0.75 * gGreen)) * gBf * uGStrength;
      vec3 gDpdx = dFdx(-vViewPosition), gDpdy = dFdy(-vViewPosition);
      float gHx = dFdx(gH), gHy = dFdy(gH);
      vec3 gR1 = cross(gDpdy, normal), gR2 = cross(normal, gDpdx);
      float gDet = dot(gDpdx, gR1);
      vec3 gGrad = sign(gDet) * (gHx * gR1 + gHy * gR2);
      normal = normalize(abs(gDet) * normal - gGrad);
    }
  }
`;

let white: THREE.DataTexture | null = null;
const whiteTex = () => { if (!white) { white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true; } return white; };

/** photo: optional original photographic detail texture multiplied over the near-white grass mask */
export function injectGround(mat: THREE.MeshStandardMaterial, kind: GroundKind, strength = 1, photo: THREE.Texture | null = null) {
  if (mat.userData.ground) return;
  mat.userData.ground = true;
  const tex = groundDetailTexture();
  if (mat.map) mat.map.anisotropy = 16;
  if (mat.normalMap) mat.normalMap.anisotropy = 16;
  const prev = mat.onBeforeCompile?.bind(mat);
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  if (photo) { photo.wrapS = photo.wrapT = THREE.RepeatWrapping; photo.anisotropy = 16; photo.colorSpace = THREE.SRGBColorSpace; }
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.(shader, renderer);
    shader.uniforms.uGDetail = { value: tex };
    shader.uniforms.uGKind = { value: KIND[kind] };
    shader.uniforms.uGStrength = { value: strength };
    shader.uniforms.uGPhoto = { value: photo ?? whiteTex() };
    shader.uniforms.uGHasPhoto = { value: photo ? 1 : 0 };
    // bicubic only helps low-resolution macro maps; the upscaled HD maps are sampled directly
    const mapW = (mat.map?.image as { width?: number } | undefined)?.width ?? 0;
    const bicubic = kind !== 'sand' && mapW > 0 && mapW < 1024;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGroundW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n  vGroundW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace('#include <map_fragment>', `
        vec4 gMacro = vec4(0.3, 0.4, 0.2, 1.0);
        #ifdef USE_MAP
          vec4 sampledDiffuseColor = ${bicubic ? 'gBicubic(map, vMapUv)' : 'texture2D(map, vMapUv)'};
          diffuseColor *= sampledDiffuseColor;
          gMacro = sampledDiffuseColor;
        #endif
        ${DETAIL}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${ROUGH}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${BUMP}`);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey() : '') + `|ground-${kind}${photo ? '-photo' : ''}-${((mat.map?.image as { width?: number } | undefined)?.width ?? 0) < 1024 ? 'bic' : 'hd'}`;
  mat.needsUpdate = true;
}
