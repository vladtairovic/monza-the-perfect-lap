import * as THREE from 'three';
import { maqFieldUniform, maqPavedUniform, maqPavedRectUniform } from './maqLookField';

/**
 * GLSL look-development of the Monza maquette (used by maquetteMaterials.ts).
 *
 * Every converted material is a built-in MeshStandard/MeshPhysical material patched through onBeforeCompile
 * (chaining-friendly: the previous hook runs first, the cache key is prefixed), so injectReveal() can still be
 * applied on top. The code relies on injectReveal's declarations (`vRevealWorld`, `uBoundTex`, `uBoundRect`)
 * and only uses them inside main(), after `#include <clipping_planes_fragment>`.
 *
 * Skeleton (all kinds):
 *  - <map_fragment> is replaced by the kind body, which fills maqCol / maqRough / maqMetal / maqAlpha / maqEm / maqH;
 *  - roughness / metalness / emissive / alpha are overridden from those values;
 *  - MAQ_BUMP: derivative bump from the procedural height maqH (engraved seams, steps, brushed grain);
 *  - uMaqEnv scales the image-based light per material (scene.environmentIntensity overrides envMapIntensity)
 *    and the direct specular (sun glints on the large satin ground);
 *  - MAQ_DEPTH_BIAS: decals pull their logarithmic depth towards the camera (polygonOffset has no effect on
 *    gl_FragDepth), a relative offset that grows with distance like the z-fighting it prevents.
 * Fine detail fades with the pixel footprint (fwidth), so it is crisp up close and never aliases from the air.
 */
export type MaqKind = 'ground' | 'asphalt' | 'pitlane' | 'kerb' | 'line' | 'groove' | 'solid' | 'fence' | 'glass';

export interface MaqUniforms {
  uMaqA: { value: THREE.Color };
  uMaqB: { value: THREE.Color };
  uMaqC: { value: THREE.Color };
  /** x metalness, y roughness, z kind-specific, w kind-specific */
  uMaqP: { value: THREE.Vector4 };
  uMaqQ: { value: THREE.Vector4 };
  /** emissive accent (linear colour × intensity) */
  uMaqGlow: { value: THREE.Color };
  /** x specular IBL, y diffuse IBL, z direct specular (sun glints) multipliers */
  uMaqEnv: { value: THREE.Vector3 };
  /** distance (m) to the circuit region where the terrain is cut (plinth lip) */
  uMaqKeep: { value: number };
}

export function maqUniforms(): MaqUniforms {
  return {
    uMaqA: { value: new THREE.Color(0.05, 0.05, 0.05) },
    uMaqB: { value: new THREE.Color(0.05, 0.05, 0.05) },
    uMaqC: { value: new THREE.Color(0.05, 0.05, 0.05) },
    uMaqP: { value: new THREE.Vector4(0, 0.5, 0, 0) },
    uMaqQ: { value: new THREE.Vector4(0, 0, 0, 0) },
    uMaqGlow: { value: new THREE.Color(0, 0, 0) },
    uMaqEnv: { value: new THREE.Vector3(1, 1, 1) },
    uMaqKeep: { value: 70 },
  };
}

const COMMON = /* glsl */ `
uniform vec3 uMaqA; uniform vec3 uMaqB; uniform vec3 uMaqC;
uniform vec4 uMaqP; uniform vec4 uMaqQ; uniform vec3 uMaqGlow; uniform vec3 uMaqEnv; uniform float uMaqKeep;
uniform sampler2D uMaqField; uniform sampler2D uMaqPaved; uniform vec4 uMaqPavedRect;
float maqHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float maqNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(maqHash(i), maqHash(i + vec2(1.0, 0.0)), f.x), mix(maqHash(i + vec2(0.0, 1.0)), maqHash(i + vec2(1.0, 1.0)), f.x), f.y); }
float maqLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// anti-aliased line of half-width hw at distance d (fw = footprint of d over one pixel). Thinner than ~1.4 px it
// keeps that width and fades (energy preserving) down to floorK instead of aliasing.
float maqLine(float d, float hw, float fw, float floorK) {
  fw = max(fw, 1e-5);
  float w = max(hw, fw * 0.7);
  float a = 1.0 - smoothstep(w - fw * 0.5, w + fw * 0.5, abs(d));
  return a * max(clamp(hw / w, 0.0, 1.0), floorK);
}
float maqRep(float x, float period) { return (fract(x / period + 0.5) - 0.5) * period; }
// crisp but anti-aliased threshold of a texture-filtered mask
float maqSharp(float raw) { float fw = max(fwidth(raw), 1e-3); return smoothstep(0.5 - fw, 0.5 + fw, raw); }
vec4 maqCubic(float v) { vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v; vec4 s = n * n * n;
  float x = s.x, y = s.y - 4.0 * s.x, z = s.z - 4.0 * s.y + 6.0 * s.x; return vec4(x, y, z, 6.0 - x - y - z) * (1.0 / 6.0); }
// B-spline bicubic sample of the boundary distance field: smooth iso-lines (the field is a 4 m grid)
vec2 maqBound(sampler2D t, vec4 rect, vec2 xz) {
  vec2 ts = vec2(textureSize(t, 0)); vec2 inv = 1.0 / ts;
  vec2 uv = (xz - rect.xy) * rect.zw * ts - 0.5; vec2 f = fract(uv); uv -= f;
  vec4 xc = maqCubic(f.x), yc = maqCubic(f.y);
  vec4 c = uv.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 o = (c + vec4(xc.yw, yc.yw) / s) * inv.xxyy;
  vec2 s0 = texture2D(t, o.xz).rg, s1 = texture2D(t, o.yz).rg, s2 = texture2D(t, o.xw).rg, s3 = texture2D(t, o.yw).rg;
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}
`;

/** shared head of every body: world position, pixel footprints, outputs with defaults */
const HEAD = /* glsl */ `
  vec3 maqW = vRevealWorld;
  vec2 maqXZ = maqW.xz;
  float maqPx = max(length(fwidth(maqXZ)), 1e-4);     // ground footprint of one pixel (m)
  float maqPx3 = max(length(fwidth(maqW)), 1e-4);     // 3-D footprint (vertical faces)
  float maqFine = 1.0 - smoothstep(0.012, 0.05, maqPx); // micro detail: only close up
  float maqMid = 1.0 - smoothstep(0.2, 0.9, maqPx);     // seams / hatching: low and mid altitude
  vec3 maqCol = uMaqA;
  float maqRough = uMaqP.y, maqMetal = uMaqP.x, maqAlpha = 1.0, maqH = 0.0;
  vec3 maqEm = vec3(0.0);
`;

/** ground: base field (MAQ_FIELD), terrain around/inside the circuit (MAQ_OUTER), gravel traps (MAQ_GRAVEL) */
const GROUND = /* glsl */ `
  // fine distance to the paved surface + smoothed region distance (maqLookField.ts); raw region field for the
  // cut margin (it must match the plinth)
  float maqR = maqBound(uMaqField, uBoundRect, maqXZ).x;
  float maqG = maqBound(uMaqPaved, uMaqPavedRect, maqXZ).x;
  float maqRraw = texture2D(uBoundTex, (maqXZ - uBoundRect.xy) * uBoundRect.zw).r;
  float maqFwG = max(fwidth(maqG), 1e-4), maqFwR = max(fwidth(maqR), 1e-4);
  float maqKeepK = 1.0 - smoothstep(uMaqKeep - 5.0, uMaqKeep - 2.5, maqRraw);   // plain finish before the plinth lip
  float maqFineG = 1.0 - smoothstep(0.01, 0.04, maqFwG);
  // plates: large machined panels with engraved seams and a faint tone jitter (divisões limpas)
  vec2 maqFwXZ = max(fwidth(maqXZ), vec2(1e-4));
  float maqSeam = max(maqLine(maqRep(maqXZ.x, 60.0), 0.035, maqFwXZ.x, 0.0), maqLine(maqRep(maqXZ.y, 60.0), 0.035, maqFwXZ.y, 0.0)) * maqMid * maqKeepK;
  float maqPlate = maqHash(floor(maqXZ / 60.0) + 17.0) - 0.5;
  // topographic contours from the real elevation (every 2 m), constant width in metres
  float maqSlope = length(vec2(dFdx(maqW.y), dFdy(maqW.y))) / max(length(vec2(length(dFdx(maqXZ)), length(dFdy(maqXZ)))), 1e-4);
  float maqTopoD = maqRep(maqW.y - 0.5, 2.0) / max(maqSlope, 0.004);
  float maqTopo = maqLine(maqTopoD, 0.05, maqPx, 0.0) * smoothstep(0.004, 0.012, maqSlope) * maqKeepK;
#if defined(MAQ_OUTER)
  float maqFrame = smoothstep(0.5, 4.0, maqR);   // outside the circuit region: frame of the plinth
#else
  float maqFrame = 0.0;
#endif
  // brushed finish along the circuit (iso-lines of the paved distance) or along the cut in the frame
  float maqBr = maqNoise(vec2(mix(maqG, maqR, maqFrame) * 22.0, dot(maqXZ, vec2(0.031, 0.017))));
  maqCol = uMaqA * (1.0 + maqPlate * 0.05);
#if defined(MAQ_FIELD) || defined(MAQ_OUTER)
  // terraces offset from the paved edge: apron (0–10 m) a touch lighter, crisp step with a bevel
  float maqStep = smoothstep(10.0 - maqFwG, 10.0 + maqFwG, maqG);
  maqCol *= mix(1.22, 1.0, maqStep);
  maqH += maqStep * 0.03 * (1.0 - maqFrame);
  float maqHair = mix(maqLine(maqG - 24.0, 0.04, maqFwG, 0.18) + maqLine(maqG - 48.0, 0.04, maqFwG, 0.18),
                      maqLine(maqR - 14.0, 0.05, maqFwR, 0.18) + maqLine(maqR - 42.0, 0.05, maqFwR, 0.18), maqFrame) * maqKeepK;
#endif
#if defined(MAQ_OUTER)
  maqCol = mix(maqCol, uMaqB * (1.0 + maqPlate * 0.05), maqFrame);
  maqRough = mix(maqRough, uMaqP.w, maqFrame);
#endif
#if defined(MAQ_FIELD)
  // zones of the original strip mask: near-white = verge/infield, grey = paved run-off
  float maqRun = 0.0;
  #ifdef USE_MAP
    maqRun = maqSharp(1.0 - smoothstep(0.36, 0.6, maqLum(texture2D(map, vMapUv).rgb)));
  #endif
  // paved run-off: smoked graphite, smoother, fine diagonal hatching (technical drawing), slightly recessed
  float maqHx = dot(maqXZ, vec2(0.70710678));
  float maqHatch = maqLine(maqRep(maqHx, 1.2), 0.03, max(fwidth(maqHx), 1e-4), 0.0) * maqMid;
  vec3 maqRunCol = uMaqB * (1.0 + maqHatch * 1.4);
  maqCol = mix(maqCol, maqRunCol, maqRun);
  maqRough = mix(maqRough, uMaqP.w, maqRun);
  maqH -= maqRun * 0.02;
#endif
#if defined(MAQ_FIELD) || defined(MAQ_OUTER)
  maqCol += uMaqC * maqHair;
  maqH -= maqHair * 0.008;
#endif
#if defined(MAQ_GRAVEL)
  // gravel traps: stippled plate (staggered dimples), averaging to its mean tone from afar
  vec2 maqQ = maqXZ / 0.42; maqQ.x += 0.5 * mod(floor(maqQ.y), 2.0);
  float maqDotD = length((fract(maqQ) - 0.5) * 0.42);
  float maqDot = 1.0 - smoothstep(0.07 - maqPx * 0.5, 0.07 + maqPx * 0.5, maqDotD);
  float maqDotVis = 1.0 - smoothstep(0.04, 0.14, maqPx);
  float maqDots = mix(0.087, maqDot, maqDotVis);
  maqCol = mix(uMaqA, uMaqB, maqDots) * (1.0 + maqPlate * 0.04);
  maqH -= maqDot * maqDotVis * 0.012;
#endif
  maqCol *= 1.0 - 0.45 * maqSeam;
  maqCol += uMaqC * 0.6 * maqTopo;
  maqH -= maqSeam * 0.015;
  maqRough += (maqBr - 0.5) * 0.16 * maqFineG;
  maqH += (maqBr - 0.5) * 0.0012 * maqFineG;
  // integrated light line following the circuit, 4 m off the paved edge (stays as a faint thread from the air)
  float maqGlowL = maqLine(maqG - 4.0, 0.035, maqFwG, 0.35) * maqKeepK;
  maqEm += uMaqGlow * maqGlowL;
  maqCol = mix(maqCol, uMaqGlow * 0.04, maqGlowL);
`;

const ASPHALT = /* glsl */ `
  vec3 maqTex = vec3(0.0);
  #ifdef USE_MAP
    maqTex = texture2D(map, vMapUv).rgb;
  #endif
  // painted markings of the atlas (white paint only; uMaqQ.x = 1 on the start/finish atlas)
  float maqWht = maqSharp(smoothstep(0.42, 0.62, min(maqTex.r, min(maqTex.g, maqTex.b)))) * uMaqQ.x;
  float maqGrain = (maqNoise(maqXZ * 45.0) - 0.5) * maqFine;
  float maqMacro = maqNoise(maqXZ / 42.0) * 0.6 + maqNoise(maqXZ / 9.0) * 0.4;
  maqCol = uMaqA * (1.0 + (maqMacro - 0.5) * 0.16) * (1.0 + maqGrain * 0.6);
  maqRough = uMaqP.y + (maqMacro - 0.5) * 0.08 + maqGrain * 0.2;
  maqCol = mix(maqCol, uMaqB, maqWht);
  maqRough = mix(maqRough, 0.42, maqWht);
  maqH += maqGrain * 0.0015;
`;

const PITLANE = /* glsl */ `
  vec3 maqTex = vec3(0.5);
  #ifdef USE_MAP
    maqTex = texture2D(map, vMapUv).rgb;
  #endif
  float maqMx = max(maqTex.r, max(maqTex.g, maqTex.b));
  float maqBlue = maqSharp(smoothstep(0.3, 0.6, (maqTex.b - max(maqTex.r, maqTex.g)) / max(maqMx, 0.02)));
  float maqWht = maqSharp(smoothstep(0.5, 0.7, min(maqTex.r, min(maqTex.g, maqTex.b)))) * (1.0 - maqBlue);
  // concrete slabs: joints every 1/20 of the lane UV (~5 m), engraved
  float maqU = 0.0;
  #ifdef USE_MAP
    maqU = vMapUv.x * 20.0;
  #endif
  float maqJoint = maqLine(maqRep(maqU, 1.0), 0.008, max(fwidth(maqU), 1e-4), 0.0) * maqMid;
  float maqSlab = maqHash(vec2(floor(maqU), 3.0)) - 0.5;
  float maqGrain = (maqNoise(maqXZ * 30.0) - 0.5) * maqFine;
  maqCol = uMaqA * (1.0 + maqSlab * 0.06) * (1.0 + maqGrain * 0.4) * (1.0 - 0.5 * maqJoint);
  maqH -= maqJoint * 0.01;
  maqH += maqGrain * 0.001;
  maqCol = mix(maqCol, uMaqB, maqWht);
  maqCol = mix(maqCol, uMaqGlow * 0.05, maqBlue);
  maqEm += uMaqGlow * maqBlue;
  maqRough += maqGrain * 0.15;
`;

const KERB = /* glsl */ `
  vec3 maqTex = vec3(0.6), maqTexC = vec3(0.6);
  #ifdef USE_MAP
    maqTex = texture2D(map, vMapUv).rgb;
    // paint classification from a coarse mip (bias +3): the worn original texture gives ragged red patches at
    // full resolution; the blurred level gives solid painted blocks
    maqTexC = texture2D(map, vMapUv, 3.0).rgb;
  #endif
  float maqMx = max(maqTex.r, max(maqTex.g, maqTex.b));
  float maqMxC = max(maqTexC.r, max(maqTexC.g, maqTexC.b));
  float maqRed = maqSharp(smoothstep(0.32, 0.58, (maqTexC.r - max(maqTexC.g, maqTexC.b)) / max(maqMxC, 0.02)));
  // green (→ dark graphite) only for clearly painted green areas: a looser test turned stains into dark blobs
  float maqGrn = maqSharp(smoothstep(0.5, 0.75, (maqTexC.g - max(maqTexC.r, maqTexC.b)) / max(maqMxC, 0.02))) * (1.0 - maqRed);
  // keep the modelled shading of the kerb (baked relief), softened: paint value relative to its expected value
  float maqExp = mix(mix(0.62, 0.55, maqRed), 0.28, maqGrn);
  float maqShade = mix(1.0, clamp(maqMx / maqExp, 0.55, 1.12), 0.5);
  vec3 maqPaint = mix(mix(uMaqB, uMaqA, maqRed), uMaqC, maqGrn);
  maqCol = maqPaint * maqShade;
  maqRough = mix(uMaqP.y, uMaqQ.x, maqRed);
  maqMetal = mix(uMaqP.x, uMaqQ.y, maqRed);
  maqEm += uMaqGlow * maqRed;
`;

const LINE = /* glsl */ `
  float maqARaw = 1.0, maqTexelFw = 0.0;
  #ifdef USE_MAP
    maqARaw = texture2D(map, vMapUv).a;
    maqTexelFw = fwidth(vMapUv.x) * float(textureSize(map, 0).x);
  #endif
  // crisp edges up close; the mip-averaged coverage once a texel is smaller than a pixel
  maqAlpha = mix(maqSharp(maqARaw), maqARaw, smoothstep(0.6, 1.6, maqTexelFw));
  maqEm += uMaqGlow * maqAlpha;
`;

const GROOVE = /* glsl */ `
  float maqARaw = 0.0;
  #ifdef USE_MAP
    maqARaw = texture2D(map, vMapUv, 2.5).a;   // softened: a polished band, not rubber streaks
  #endif
  maqAlpha = smoothstep(0.04, 0.75, maqARaw) * uMaqP.z;
`;

const SOLID = /* glsl */ `
  vec4 maqTex = vec4(1.0);
  float maqDet = 1.0;
  #ifdef USE_MAP
    maqTex = texture2D(map, vMapUv);
    float maqLm = maqLum(texture2D(map, vMapUv, 4.0).rgb);
    maqDet = clamp(maqLum(maqTex.rgb) / max(maqLm, 0.03), 0.35, 1.6);   // relief of the original, no colour
  #endif
  vec3 maqN = normalize(cross(dFdx(maqW), dFdy(maqW)));
  float maqUp = smoothstep(0.72, 0.92, abs(maqN.y));
  maqCol = mix(uMaqA, uMaqB, maqUp) * mix(1.0, maqDet, uMaqP.z);
  maqRough = mix(uMaqP.y, uMaqQ.x, maqUp);
  // floor reveals on vertical faces (architectural model): every uMaqP.w metres of elevation
  float maqFlP = max(uMaqP.w, 0.01);
  float maqFl = maqLine(maqRep(maqW.y, maqFlP), 0.03, max(fwidth(maqW.y), 1e-4), 0.0) * (1.0 - maqUp) * step(0.02, uMaqP.w) * (1.0 - smoothstep(0.05, 0.3, maqPx3));
  maqCol *= 1.0 - 0.55 * maqFl;
  maqAlpha = maqTex.a;
`;

const FENCE = /* glsl */ `
  float maqWireA = 0.0;
  #ifdef USE_MAP
    maqWireA = texture2D(map, vMapUv).a;
  #endif
  float maqWire = maqWireA * (1.0 - smoothstep(0.004, 0.02, maqPx3));   // the mesh only reads close by
`;

const GLASS = /* glsl */ `
  // interior light behind smoked glass: panes lit at random, warm and dim (iluminação embutida)
  // stable world-space cells (no derivatives: curved facades are made of many small faces)
  vec3 maqCell = floor(maqW / vec3(2.6, 3.4, 2.6));
  float maqLit = step(0.62, maqHash(maqCell.xz + maqCell.y * 17.31 + 3.7));
  maqEm += uMaqGlow * (0.12 + 0.88 * maqLit);
`;

const BODIES: Record<MaqKind, string> = {
  ground: GROUND, asphalt: ASPHALT, pitlane: PITLANE, kerb: KERB, line: LINE, groove: GROOVE, solid: SOLID, fence: FENCE, glass: GLASS,
};

/** code after <emissivemap_fragment> (view-space `normal` available) */
const POST: Partial<Record<MaqKind, string>> = {
  fence: /* glsl */ `
  float maqFr = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0);
  diffuseColor.a = clamp(mix(uMaqQ.x, uMaqQ.y, maqFr) + maqWire * uMaqQ.z, 0.0, 1.0);`,
};

const BUMP = /* glsl */ `
#ifdef MAQ_BUMP
  {
    vec3 maqDpx = dFdx(-vViewPosition), maqDpy = dFdy(-vViewPosition);
    float maqHx = dFdx(maqH), maqHy = dFdy(maqH);
    vec3 maqR1 = cross(maqDpy, normal), maqR2 = cross(normal, maqDpx);
    float maqDet = dot(maqDpx, maqR1);
    vec3 maqGrad = sign(maqDet) * (maqHx * maqR1 + maqHy * maqR2);
    normal = normalize(abs(maqDet) * normal - maqGrad);
  }
#endif
`;

/**
 * Patches a built-in material with the maquette look of `kind`. `defines` select the variant (they enter the
 * program key automatically); per-material values travel through the uniform objects, so materials of the
 * same kind share one program.
 */
export function applyMaqShader(mat: THREE.MeshStandardMaterial, kind: MaqKind, u: MaqUniforms, defines: Record<string, string> = {}) {
  mat.defines = { ...(mat.defines ?? {}), ...defines };
  mat.userData.maq = kind;
  mat.userData.maqU = u; // live tuning / inspection
  const prev = mat.onBeforeCompile?.bind(mat);
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.(shader, renderer);
    Object.assign(shader.uniforms, u);
    if (kind === 'ground') Object.assign(shader.uniforms, { uMaqField: maqFieldUniform, uMaqPaved: maqPavedUniform, uMaqPavedRect: maqPavedRectUniform });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace('#include <logdepthbuf_fragment>', `#include <logdepthbuf_fragment>
        #if defined( MAQ_DEPTH_BIAS ) && defined( USE_LOGARITHMIC_DEPTH_BUFFER )
          gl_FragDepth -= MAQ_DEPTH_BIAS;
        #endif`)
      .replace('#include <map_fragment>', `${HEAD}\n${BODIES[kind]}\n  diffuseColor.rgb = maqCol;\n  diffuseColor.a *= maqAlpha;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = clamp(maqRough, 0.03, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = clamp(maqMetal, 0.0, 1.0);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${BUMP}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n  totalEmissiveRadiance += maqEm;\n${POST[kind] ?? ''}`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        radiance *= uMaqEnv.x; iblIrradiance *= uMaqEnv.y;
        #ifdef USE_CLEARCOAT
          clearcoatRadiance *= uMaqEnv.x;
        #endif`)
      // controlled reflections: the low sun's glint on large satin surfaces is scaled per material
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directSpecular *= uMaqEnv.z;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect *= uMaqEnv.z;
        #endif`);
  };
  // bump the rN tag when the inline replacements above change (the GLSL constants are hashed)
  mat.customProgramCacheKey = () => `maq-r2-${SRC_HASH}-${kind}|` + (prevKey ? prevKey() : '');
  mat.needsUpdate = true;
}

/** hash of the GLSL above: a changed shader never reuses a cached program compiled from an older version */
const SRC_HASH = (() => {
  const s = [COMMON, HEAD, BUMP, ...Object.values(BODIES), ...Object.values(POST)].join('|');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
})();
