import * as THREE from 'three';
import { once } from '@/core/prewarm';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { TABLE_TOP } from './labLayout';
import { buildLathe, dataTexture, normalFromHeight, hash1, vnoise, bandT, GLSL_LINES, type ProfilePoint } from './platformKit';

/**
 * Geometry, PBR materials and light shaders of the holographic engineering table (AnalysisPlatform).
 * Lab-local frame, metres. Glass top upper face exactly at TABLE_TOP; nothing above TABLE_TOP + 0.003
 * inside r = 1.5 (the hologram starts at TABLE_TOP + 0.004).
 */

// ----------------------------------------------------------------------------------------------------
// key dimensions (shared with the room's analytic floor reflections)
export const GLASS_R = 1.8465;
export const SUBSTRATE_Y = TABLE_TOP - 0.0135;
export const UNDERGLASS_Y = TABLE_TOP - 0.0127;
/** downward-facing red LED strip hidden in a groove under the bezel (floor reflection + floor wash) */
export const LIP = { y: 0.8796, r0: 1.759, r1: 1.799 };
/** the three concentric light rings: bezel channel, under-glass analysis ring, under-glass inner ring */
export const RINGS = { r1: [1.8805, 1.8945] as const, r1y: TABLE_TOP + 0.0016, r2: 1.5, r3: 1.12 };
export const POD_R = 1.64;

// linear base colours for the vertex-coloured lathes
const TI_BLACK: [number, number, number] = [0.05, 0.052, 0.058]; // black brushed titanium (F0)
const TI_POLISH: [number, number, number] = [0.11, 0.112, 0.12]; // polished chamfers
const CERAMIC: [number, number, number] = [0.012, 0.012, 0.013]; // matte black ceramic insert
const GAP: [number, number, number] = [0.004, 0.004, 0.004]; // shadow gaps
const TI_NAT: [number, number, number] = [0.145, 0.148, 0.156]; // machined natural titanium (bezel)
const TI_SATIN: [number, number, number] = [0.085, 0.087, 0.093];

type Band = 'brushed' | 'polish' | 'ceramic' | 'gap' | 'machined' | 'satin' | 'black';
const BAND_COLOR: Record<Band, [number, number, number]> = { brushed: TI_BLACK, polish: TI_POLISH, ceramic: CERAMIC, gap: GAP, machined: TI_NAT, satin: TI_SATIN, black: GAP };
/** roughness, metalness per band */
const BAND_RM: Record<Band, [number, number]> = { brushed: [0.42, 1], polish: [0.4, 1], ceramic: [0.74, 0], gap: [0.9, 0], machined: [0.38, 1], satin: [0.5, 1], black: [0.78, 0.2] };

// ----------------------------------------------------------------------------------------------------
// PEDESTAL: foot ring, shadow gap, conical brushed body, waist insert, flared head underside
const PEDESTAL: [ProfilePoint, Band][] = [
  [[1.3, 0.0], 'ceramic'], // 0 foot face
  [[1.3, 0.04], 'polish'], // 1 chamfer
  [[1.288, 0.052], 'brushed'], // 2 foot top (bolts)
  [[1.175, 0.052], 'polish'], // 3
  [[1.165, 0.058], 'brushed'], // 4 step
  [[1.12, 0.058], 'gap'], // 5 recess wall
  [[1.12, 0.074], 'gap'], // 6 underside of body start
  [[1.14, 0.08], 'brushed'], // 7 base band
  [[1.14, 0.095], 'polish'], // 8 chamfer
  [[1.12, 0.11], 'brushed'], // 9 cone body (grooves)
  [[0.975, 0.56], 'brushed'], // 10 fillet
  [[0.955, 0.6], 'ceramic'], // 11 waist insert (slots)
  [[0.955, 0.64], 'brushed'], // 12 fillet
  [[0.98, 0.68], 'brushed'], // 13 flare
  [[1.08, 0.745], 'satin'], // 14
  [[1.26, 0.805], 'satin'], // 15
  [[1.46, 0.843], 'satin'], // 16
  [[1.64, 0.864], 'satin'], // 17
  [[1.722, 0.8725], 'satin'],
];

// BEZEL: machined edge ring holding the glass (channel for ring 1, groove for the lip LED strip)
const BEZEL: [ProfilePoint, Band][] = [
  [[1.7, 0.874], 'satin'], // 0 underside inner
  [[1.755, 0.874], 'black'], // 1 groove wall
  [[1.757, 0.8802], 'black'], // 2 groove ceiling (LED strip)
  [[1.8, 0.8802], 'black'], // 3 groove wall
  [[1.802, 0.874], 'satin'], // 4 underside outer
  [[1.905, 0.874], 'polish'], // 5 chamfer
  [[1.94, 0.88], 'polish'], // 6
  [[1.962, 0.892], 'machined'], // 7
  [[1.968, 0.902], 'machined'], // 8 outer face (notches, LEDs)
  [[1.968, 0.94], 'polish'], // 9 top chamfer
  [[1.963, 0.951], 'polish'], // 10
  [[1.952, 0.96], 'machined'], // 11 top flat (scale ticks, bolts)
  [[1.9, 0.96], 'polish'], // 12 channel chamfer
  [[1.897, 0.957], 'black'], // 13 channel wall
  [[1.896, 0.9515], 'black'], // 14 channel floor (ring 1)
  [[1.879, 0.9515], 'black'], // 15 channel inner wall
  [[1.878, 0.957], 'polish'], // 16
  [[1.875, 0.96], 'machined'], // 17 inner top flat
  [[1.858, 0.96], 'polish'], // 18 chamfer to glass
  [[1.851, 0.955], 'polish'], // 19
  [[1.847, 0.95], 'satin'], // 20 inner wall (below glass)
  [[1.847, 0.934], 'satin'],
];

// emitter pod (local: base on the glass, 20 mm tall): flange, machined body, raised lens collar; the lens disc
// (drawn by the light-ring shader) sits at POD_LENS_Y = TABLE_TOP + 0.0195 = EMITTERS.y + 0.0075
const POD: ProfilePoint[] = [
  [0.05, 0], [0.05, 0.0018], [0.047, 0.003], [0.042, 0.003], [0.042, 0.012], [0.039, 0.0155], [0.031, 0.0155],
  [0.0305, 0.0185], [0.0285, 0.02], [0.0255, 0.02], [0.0245, 0.0188], [0.0, 0.0188],
];
export const POD_LENS_Y = 0.0195;
export const POD_LENS_R = 0.0245;

function lathe(def: [ProfilePoint, Band][], segments: number) {
  const pts = def.map((d) => d[0]);
  const bands = def.slice(0, -1).map((d) => d[1]);
  const { geometry, vAt } = buildLathe(pts, segments, 28, bands.map((b) => BAND_COLOR[b]));
  return { geometry, vAt, bands };
}

/** per-row band lookup for a lathe data texture */
function rowBands(vAt: number[], H: number) {
  const seg = new Int32Array(H); const t = new Float32Array(H);
  let s = 0;
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    while (s < vAt.length - 2 && v > vAt[s + 1]) s++;
    seg[y] = s; t[y] = bandT(v, vAt[s], vAt[s + 1]);
  }
  return { seg, t };
}

// ----------------------------------------------------------------------------------------------------
/** generated once (prewarmed by App.tsx while the models download) */
export const createPedestal = once(buildPedestal);

function buildPedestal() {
  const { geometry, vAt, bands } = lathe(PEDESTAL, 160);
  const W = 1024, H = 512;
  const { seg, t } = rowBands(vAt, H);
  const orm = new Uint8Array(W * H * 4);
  const hf = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const s = seg[y]; const band = bands[s]; const [r0, m0] = BAND_RM[band]; const tt = t[y];
    const streak = hash1(y * 7.31) - 0.5; const streak2 = hash1(y * 3.17 + 9.1) - 0.5;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      let rough = r0; let h = 0;
      if (band === 'brushed' || band === 'satin') {
        rough += streak * 0.07 + (vnoise(x / 37, y / 2.5, W / 37) - 0.5) * 0.08 + streak2 * 0.03;
        h += streak * 0.12; // circumferential brushing (micro relief across the streaks)
      } else if (band === 'ceramic') {
        rough += (vnoise(x / 5, y / 5, W / 5) - 0.5) * 0.06;
      }
      if (s === 9) {
        // cone body: 16 vertical service grooves + two engraved bands near the top
        const du = Math.abs(((u * 16 + 0.5) % 1) - 0.5) * (W / 16);
        if (tt > 0.04 && tt < 0.97) { const g = Math.max(0, 1 - du / 2.6); h -= g * g * 1.6; if (g > 0) rough = Math.max(rough, 0.55); }
        const ring = (c: number) => Math.max(0, 1 - Math.abs(tt - c) * H * (vAt[10] - vAt[9]) / 1.3);
        h -= (ring(0.86) + ring(0.9)) * 0.7;
      } else if (s === 11) {
        // waist insert: 48 short machined slots (mechanical divisions)
        const fu = (u * 48) % 1;
        if (fu > 0.28 && fu < 0.72 && tt > 0.22 && tt < 0.78) { h -= 1.0; rough = 0.35; }
      } else if (s >= 13 && s <= 16) {
        // flared underside: fine turned steps
        h += ((tt * 9) % 1) * 0.35;
      }
      const o = (y * W + x) * 4;
      orm[o] = 255; orm[o + 1] = Math.round(Math.min(1, Math.max(0.04, rough)) * 255); orm[o + 2] = Math.round(m0 * 255); orm[o + 3] = 255;
      hf[y * W + x] = h;
    }
  }
  const ormTex = dataTexture(orm, W, H, { wrapS: true });
  const nrmTex = dataTexture(normalFromHeight(hf, W, H, 0.9, true, false), W, H, { wrapS: true });
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, vertexColors: true, metalness: 1, roughness: 1, roughnessMap: ormTex, metalnessMap: ormTex,
    normalMap: nrmTex, normalScale: new THREE.Vector2(0.7, 0.7), anisotropy: 0.55, envMapIntensity: 1,
  });
  return { geometry, material, textures: [ormTex, nrmTex] };
}

// ----------------------------------------------------------------------------------------------------
export function createBezel() {
  const { geometry, vAt, bands } = lathe(BEZEL, 360);
  const W = 2048, H = 256;
  const { seg, t } = rowBands(vAt, H);
  const orm = new Uint8Array(W * H * 4); // R = emissive mask (engraved scale lit from below), G rough, B metal
  const hf = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const s = seg[y]; const band = bands[s]; const [r0, m0] = BAND_RM[band]; const tt = t[y];
    const turn = hash1(y * 5.73) - 0.5; // lathe turning marks (concentric)
    for (let x = 0; x < W; x++) {
      const u = x / W; const deg = u * 360;
      let rough = r0 + (band === 'machined' || band === 'satin' ? turn * 0.06 : 0);
      let h = band === 'machined' ? turn * 0.1 : 0;
      let e = 0;
      if (s === 11) {
        // top flat, r from 1.952 (t=0) to 1.900 (t=1): engraved angular scale (no numbers)
        const r = 1.952 - 0.052 * tt;
        const d1 = Math.abs(((deg + 0.5) % 1) - 0.5); // distance to nearest whole degree (deg)
        const d5 = Math.abs(((deg / 5 + 0.5) % 1) - 0.5) * 5;
        const d15 = Math.abs(((deg / 15 + 0.5) % 1) - 0.5) * 15;
        const pxDeg = 360 / W; // degrees per texel
        const tick = (d: number, w: number) => Math.max(0, 1 - d / (w * pxDeg));
        if (r > 1.9385 && r < 1.9465) e = Math.max(e, tick(d1, 0.7) * 0.45);
        if (r > 1.933 && r < 1.948) e = Math.max(e, tick(d5, 0.9) * 0.75);
        if (r > 1.9318 && r < 1.9495) e = Math.max(e, tick(d15, 1.1));
        if (Math.abs(r - 1.9105) < 0.0008) e = Math.max(e, 0.22);
        if (e > 0) { h -= e * 0.8; rough = 0.62; }
      } else if (s === 8) {
        // outer face: machined notches every 7.5°, tiny status LEDs every 30°
        const d75 = Math.abs(((deg / 7.5 + 0.5) % 1) - 0.5) * 7.5;
        if (d75 < 0.22 && tt > 0.18 && tt < 0.82) { h -= 1.0; rough = 0.55; }
        const d30 = Math.abs((((deg + 3.75) / 30 + 0.5) % 1) - 0.5) * 30;
        const dl = Math.hypot(d30 / 0.1, (tt - 0.5) / 0.14);
        if (dl < 1) e = Math.max(e, (1 - dl * dl) * 1.0);
      } else if (s === 17) {
        // inner top flat: fine 0.5° hairline scale
        const d05 = Math.abs(((deg / 0.5 + 0.5) % 1) - 0.5) * 0.5;
        if (d05 < 0.06 && tt > 0.3 && tt < 0.7) { e = 0.18; h -= 0.3; }
      }
      const o = (y * W + x) * 4;
      orm[o] = Math.round(Math.min(1, e) * 255); orm[o + 1] = Math.round(Math.min(1, Math.max(0.04, rough)) * 255); orm[o + 2] = Math.round(m0 * 255); orm[o + 3] = 255;
      hf[y * W + x] = h;
    }
  }
  const ormTex = dataTexture(orm, W, H, { wrapS: true, anisotropy: 12 });
  const nrmTex = dataTexture(normalFromHeight(hf, W, H, 0.8, true, false), W, H, { wrapS: true, anisotropy: 12 });
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, vertexColors: true, metalness: 1, roughness: 1, roughnessMap: ormTex, metalnessMap: ormTex,
    normalMap: nrmTex, normalScale: new THREE.Vector2(0.6, 0.6), anisotropy: 0.25, envMapIntensity: 0.7,
    emissive: new THREE.Color(1.0, 0.13, 0.07), emissiveIntensity: 0,
  });
  // the engraved scale glows through its R channel (no extra emissive texture); punctual-light glints on the
  // curved chamfers are scaled down so the machined edge reads as a bright line, never a blown white flare
  material.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= texture2D( roughnessMap, vRoughnessMapUv ).r;')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular *= 0.3;')
      // roughness floor: the environment's bright strip spreads into a soft sheen, no hot spot or rim aliasing
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, 0.34);');
  };
  material.customProgramCacheKey = () => 'lab-bezel-v3';
  return { geometry, material, textures: [ormTex, nrmTex] };
}

// ----------------------------------------------------------------------------------------------------
export function createPods() {
  const { geometry } = buildLathe(POD, 40, 28);
  const material = new THREE.MeshPhysicalMaterial({ color: '#7d8087', metalness: 1, roughness: 0.3, anisotropy: 0.5, envMapIntensity: 1.1 });
  return { geometry, material };
}

export function createBolts() {
  const geometry = new THREE.CylinderGeometry(0.0062, 0.0068, 0.0036, 6);
  geometry.translate(0, 0.0018, 0);
  const material = new THREE.MeshStandardMaterial({ color: '#9a9da3', metalness: 1, roughness: 0.24, flatShading: true });
  return { geometry, material };
}

// ----------------------------------------------------------------------------------------------------
/** shared uniforms of every animated platform element */
export const platformUniforms = {
  uTime: { value: 0 },
  uTable: { value: 0 },
  uBoot: { value: 1 },
  uScan: { value: 0 },
};

/** boot level (synchronised small pulses while 0 < boot < 1) — GLSL, mirrors the platform power-up */
const GLSL_BOOT = /* glsl */ `
  float bootLevel(float b){
    if (b >= 0.999) return 1.0;
    float f = fract(b * 3.0);
    float pulse = smoothstep(0.0, 0.06, f) * exp(-f * 5.0);
    float lvl = (0.35 + 0.65 * b) * pulse + b * 0.45;
    return mix(lvl, 1.0, smoothstep(0.88, 1.0, b));
  }
  float scanFront(float r, float s){ float on = step(0.0005, s) * step(s, 0.9995); return on * exp(-pow((r - s * 2.05) / 0.09, 2.0)); }
`;

/** engraved substrate under the smoked glass: dark anodised plate, procedural micro-engravings */
export function createSubstrate() {
  const geometry = new THREE.CircleGeometry(GLASS_R + 0.0005, 160);
  const material = new THREE.MeshStandardMaterial({ color: '#050506', metalness: 0.15, roughness: 0.55, emissive: new THREE.Color(1.0, 0.13, 0.07), emissiveIntensity: 1, envMapIntensity: 0.35 });
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, platformUniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vEngP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEngP = vec2(transformed.x, -transformed.y);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vEngP; uniform float uTime; uniform float uTable; uniform float uBoot; uniform float uScan;
        ${GLSL_LINES}
        ${GLSL_BOOT}
        float engrave(vec2 p, float px){
          float r = length(p); float a = atan(p.y, p.x);
          float w = 0.00045;
          float e = 0.0;
          // centre reticle + faint polar grid under the hologram
          e += 0.5 * (aaLine(p.x, w, px) * aaBand(abs(p.y), 0.0, 0.035, px) + aaLine(p.y, w, px) * aaBand(abs(p.x), 0.0, 0.035, px));
          e += 0.5 * aaLine(r - 0.022, w, px);
          e += 0.10 * repLine(r, 0.15, w, px) * aaBand(r, 0.1, 0.92, px);
          e += 0.07 * angTicks(a, r, 6.2831853 / 24.0, w, px) * aaBand(r, 0.15, 0.92, px);
          // dashed circle r = 1.0
          e += 0.35 * aaLine(r - 1.0, w, px) * step(0.45, fract(a / (6.2831853 / 120.0)));
          // ring-3 scale (2° / 10°)
          e += 0.45 * angTicks(a, r, 6.2831853 / 180.0, w, px) * aaBand(r, 1.148, 1.158, px);
          e += 0.7 * angTicks(a, r, 6.2831853 / 36.0, w * 1.4, px) * aaBand(r, 1.148, 1.172, px);
          // hatched gauge sectors 1.22 - 1.42 (6 sectors, gaps at the emitter bearings)
          float sec = abs(fract((a - 0.5235988) / 1.0471976 + 0.5) - 0.5) * 1.0471976;
          float secMask = smoothstep(0.035, 0.05, sec);
          e += 0.22 * angTicks(a, r, 6.2831853 / 360.0, w * 0.8, px) * aaBand(r, 1.23, 1.41, px) * secMask;
          e += 0.5 * (aaLine(r - 1.22, w, px) + aaLine(r - 1.42, w, px)) * secMask;
          // ring-2 scale (1° / 5° / 15°)
          e += 0.4 * angTicks(a, r, 6.2831853 / 360.0, w, px) * aaBand(r, 1.522, 1.532, px);
          e += 0.65 * angTicks(a, r, 6.2831853 / 72.0, w * 1.3, px) * aaBand(r, 1.522, 1.546, px);
          e += 0.9 * angTicks(a, r, 6.2831853 / 24.0, w * 1.6, px) * aaBand(r, 1.522, 1.565, px);
          // emitter seats (r = 1.64, every 60°, first at 30°)
          float ak = floor((a - 0.5235988) / 1.0471976 + 0.5) * 1.0471976 + 0.5235988;
          vec2 q = p - 1.64 * vec2(cos(ak), sin(ak)); float dq = length(q);
          e += 0.7 * aaLine(dq - 0.066, w, px) + 0.35 * aaLine(dq - 0.08, w, px);
          e += 0.35 * aaLine(r - 1.64, w, px) * step(0.12, dq) * step(0.5, fract(a / (6.2831853 / 240.0)));
          // outer hairline scale (0.5°)
          e += 0.3 * angTicks(a, r, 6.2831853 / 720.0, w * 0.8, px) * aaBand(r, 1.79, 1.8, px);
          e += 0.4 * aaLine(r - 1.775, w, px);
          return min(e, 1.0);
        }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float engPx = length(fwidth(vEngP)) * 0.75;
        float eng = engrave(vEngP, engPx);
        float engR = length(vEngP);`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06), eng * 0.7);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.3, eng);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float engGlow = eng * 0.3 * uTable * (0.55 + 0.45 * bootLevel(uBoot)) + eng * 5.0 * scanFront(engR, uScan) * uTable;
        totalEmissiveRadiance *= engGlow;`);
  };
  material.customProgramCacheKey = () => 'lab-substrate-v1';
  return { geometry, material };
}

/**
 * smoked glass top: transparent, satin (rough 0.26), no clearcoat lobe, no transmission pass. Reflections come
 * from the (soft, blurred) environment only: direct-light specular is removed, so no punctual / area light
 * (overhead key, presentation-stage rect rims) can ever mirror as a hot spot or streak over the circuit,
 * whatever the camera (top-down at 1.86 m, pull-back, orbits).
 */
export function createGlass() {
  const geometry = new THREE.CircleGeometry(GLASS_R, 160);
  const material = new THREE.MeshPhysicalMaterial({
    color: '#1a0c0a', metalness: 0, roughness: 0.26, transparent: true, opacity: 0.6, ior: 1.5,
    specularIntensity: 0.6, envMapIntensity: 0.8,
  });
  material.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular = vec3( 0.0 );');
  };
  material.customProgramCacheKey = () => 'lab-glass-v1';
  return { geometry, material };
}

// ----------------------------------------------------------------------------------------------------
/** one merged mesh for every emissive element: 3 rings, lip LED strip, emitter lenses (aRing ids 0..4) */
function annulus(r0: number, r1: number, y: number, seg: number, id: number, out: { p: number[]; uv: number[]; ring: number[]; rad: number[]; idx: number[] }) {
  const base = out.p.length / 3;
  for (let i = 0; i <= seg; i++) {
    const phi = (i / seg) * Math.PI * 2; const s = Math.sin(phi), c = Math.cos(phi);
    for (const [k, r] of [[0, r0], [1, r1]] as const) { out.p.push(r * s, y, r * c); out.uv.push(i / seg, k); out.ring.push(id); out.rad.push(r); }
  }
  for (let i = 0; i < seg; i++) { const a = base + i * 2; out.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
}
function disc(cx: number, cz: number, r: number, y: number, seg: number, id: number, tag: number, out: { p: number[]; uv: number[]; ring: number[]; rad: number[]; idx: number[] }) {
  const base = out.p.length / 3;
  out.p.push(cx, y, cz); out.uv.push(tag, 0); out.ring.push(id); out.rad.push(Math.hypot(cx, cz));
  for (let i = 0; i <= seg; i++) { const phi = (i / seg) * Math.PI * 2; out.p.push(cx + r * Math.sin(phi), y, cz + r * Math.cos(phi)); out.uv.push(tag, 1); out.ring.push(id); out.rad.push(Math.hypot(cx, cz)); }
  for (let i = 0; i < seg; i++) out.idx.push(base, base + 1 + i, base + 2 + i);
}

export function createLightRings(emitters: THREE.Vector3[]) {
  const o = { p: [] as number[], uv: [] as number[], ring: [] as number[], rad: [] as number[], idx: [] as number[] };
  annulus(RINGS.r1[0], RINGS.r1[1], RINGS.r1y, 480, 0, o);
  annulus(RINGS.r2 - 0.03, RINGS.r2 + 0.03, UNDERGLASS_Y, 480, 1, o);
  annulus(RINGS.r3 - 0.025, RINGS.r3 + 0.025, UNDERGLASS_Y, 400, 2, o);
  annulus(LIP.r0, LIP.r1, LIP.y, 360, 3, o);
  emitters.forEach((e, i) => disc(e.x, e.z, POD_LENS_R, TABLE_TOP + POD_LENS_Y, 28, 4, i / 6, o));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(o.uv, 2));
  g.setAttribute('aRing', new THREE.Float32BufferAttribute(o.ring, 1));
  g.setAttribute('aRad', new THREE.Float32BufferAttribute(o.rad, 1));
  g.setIndex(o.idx);
  g.computeBoundingSphere();
  const material = withLogDepth(new THREE.ShaderMaterial({
    uniforms: platformUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    vertexShader: /* glsl */ `attribute float aRing; attribute float aRad; varying float vRing; varying float vRad; varying vec2 vUv;
      void main(){ vRing = aRing; vRad = aRad; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform float uTime; uniform float uTable; uniform float uBoot; uniform float uScan;
      varying float vRing; varying float vRad; varying vec2 vUv;
      ${GLSL_BOOT}
      void main(){
        float u = vUv.x, v = vUv.y; float I = 0.0;
        if (vRing < 0.5) {
          // ring 1 (bezel channel): soft strip, 24 mechanical breaks aligned with the bolts, slow travelling swell
          float strip = smoothstep(0.0, 0.32, v) * smoothstep(1.0, 0.68, v);
          float brk = smoothstep(0.0012, 0.002, abs(fract(u * 24.0 + 0.5) - 0.5) / 24.0);
          float swell = 0.5 + 0.5 * sin(u * 6.2831853 * 3.0 - uTime * 0.45);
          I = strip * brk * (2.1 + 0.6 * swell);
        } else if (vRing < 1.5) {
          // ring 2 (under glass): thin core + diffusion halo in the glass, 6 arcs broken at the emitter bearings, orbiting energy packet
          float d = abs(v - 0.5) * 0.06;
          float core = exp(-pow(d / 0.0017, 2.0)); float halo = exp(-d / 0.0055) * 0.22;
          float gap = smoothstep(0.0035, 0.0065, abs(fract(u * 6.0 + 0.5) - 0.5) / 6.0);
          float head = fract(uTime * 0.035); float x = fract(head - u);
          float packet = exp(-x / 0.045) * 2.2 + exp(-pow(min(x, 1.0 - x) / 0.004, 2.0)) * 2.0;
          I = (core * (3.2 + packet * 2.2) + halo * (1.0 + packet)) * gap;
        } else if (vRing < 2.5) {
          // ring 3 (under glass, inner): dashed, counter-rotating slowly
          float d = abs(v - 0.5) * 0.05;
          float core = exp(-pow(d / 0.0013, 2.0)); float halo = exp(-d / 0.0045) * 0.16;
          float dash = smoothstep(0.32, 0.26, abs(fract(u * 90.0 + uTime * 0.12) - 0.5));
          I = core * (1.2 + 2.0 * dash) + halo * (0.6 + 0.6 * dash);
        } else if (vRing < 3.5) {
          // lip LED strip (faces the floor)
          float strip = smoothstep(0.0, 0.4, v) * smoothstep(1.0, 0.6, v);
          I = strip * 2.4;
        } else {
          // emitter lenses
          float rr = v; float lens = (1.0 - rr * rr);
          I = (0.9 + 1.6 * lens) * (0.85 + 0.15 * sin(uTime * 2.1 + u * 37.0));
        }
        float breathe = 0.92 + 0.08 * sin(uTime * 1.15 + vRing * 1.7);
        float scan = scanFront(vRad, uScan) * 2.2 * step(vRing, 2.5);
        float level = I * breathe * bootLevel(uBoot) * (1.0 + scan) * uTable;
        gl_FragColor = vec4(vec3(1.0, 0.13, 0.07) * level, 1.0);
      }`,
  }));
  return { geometry: g, material };
}

/** additive energy layer on the glass: the scan sweep (stage.lab.scan 0→1) and boot ripples */
export function createSurfaceFx() {
  const geometry = new THREE.CircleGeometry(GLASS_R - 0.002, 128);
  const material = withLogDepth(new THREE.ShaderMaterial({
    uniforms: platformUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: /* glsl */ `varying vec2 vP; void main(){ vP = vec2(position.x, -position.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform float uTime; uniform float uTable; uniform float uBoot; uniform float uScan; varying vec2 vP;
      ${GLSL_LINES}
      void main(){
        float r = length(vP); float a = atan(vP.y, vP.x); float px = length(fwidth(vP));
        float rs = uScan * 2.05;
        float on = step(0.0005, uScan) * step(uScan, 0.9995);
        float front = exp(-pow((r - rs) / 0.006, 2.0)) * 1.4 + exp(-pow((r - rs) / 0.05, 2.0)) * 0.3;
        // trailing wake: a fine polar lattice that lights up behind the front and fades
        float wake = smoothstep(rs - 0.45, rs, r) * step(r, rs);
        float lattice = max(angTicks(a, r, 6.2831853 / 180.0, 0.0006, px), repLine(r, 0.05, 0.0006, px));
        float sweep = (front + wake * (0.02 + lattice * 0.3)) * on;
        // boot ripples, synchronised with the ring pulses
        float f = fract(uBoot * 3.0); float bootOn = step(0.001, uBoot) * step(uBoot, 0.999);
        float ripple = exp(-pow((r - f * 1.9) / 0.015, 2.0)) * (1.0 - f) * 0.7 * bootOn;
        float edge = smoothstep(1.845, 1.82, r);
        gl_FragColor = vec4(vec3(1.0, 0.16, 0.09) * (sweep + ripple) * edge * max(uTable, 0.35), 1.0);
      }`,
  }));
  return { geometry, material };
}

// ----------------------------------------------------------------------------------------------------
/** baked contact shadow / AO decal under the pedestal (multiplied black, radial alpha) */
export function createContactShadow() {
  const N = 256; const data = new Uint8Array(N * N * 4); const R = 2.6;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const px = ((x + 0.5) / N - 0.5) * 2 * R, pz = ((y + 0.5) / N - 0.5) * 2 * R; const r = Math.hypot(px, pz);
    let a = r < 1.3 ? 0.92 : 0.8 * Math.exp(-Math.pow((r - 1.3) / 0.42, 2)) + 0.12 * Math.exp(-Math.pow((r - 1.3) / 1.0, 2));
    a += 0.1 * Math.exp(-Math.pow((r - 1.31) / 0.025, 2));
    a *= 1 - Math.max(0, Math.min(1, (r - 2.4) / 0.2));
    const o = (y * N + x) * 4; const v = Math.round(Math.min(1, a) * 255);
    data[o] = v; data[o + 1] = v; data[o + 2] = v; data[o + 3] = 255;
  }
  const tex = dataTexture(data, N, N);
  const geometry = new THREE.PlaneGeometry(2 * R, 2 * R);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: tex, transparent: true, depthWrite: false });
  return { geometry, material, textures: [tex] };
}
