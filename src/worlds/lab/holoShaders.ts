import * as THREE from 'three';
import { withLogDepth } from '@/engines/shaders/logDepth';

/**
 * GLSL of the holographic Monza and its projection system.
 *
 * HDR budget (lab bloom: threshold 0.85, intensity 0.9): fills 0.05–0.3, mesh lines ≈ 0.4, contour ≈ 2.3 × scarlet
 * (luminance ≈ 0.8, just under the threshold), only the tips / pulses / dashes go above it. Additive blending; the
 * paved surface and walls are depth-tested against a depth-only pre-pass of the same volume, so only the nearest
 * hologram layer is drawn at each pixel (coherent self-occlusion, bounded brightness, no z-fighting).
 */

export const HOLO_GLSL = /* glsl */ `
#define SCARLET vec3(1.0, 0.165, 0.10)
#define WARM vec3(1.0, 0.70, 0.66)
#define HOT vec3(1.0, 0.86, 0.80)
vec3 heat(float x){ return mix(mix(vec3(0.42,0.05,0.04), vec3(1.0,0.165,0.10), smoothstep(0.0,0.5,x)), vec3(1.0,0.86,0.80), smoothstep(0.5,1.0,x)); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
// construction progress of the arc-length position s for the global build value b (sweeps along the lap)
float buildK(float s, float b){ return clamp((b - s * 0.35) / 0.65, 0.0, 1.0); }
float wrapDist(float a, float b){ float d = abs(a - b); return min(d, 1.0 - d); }
`;

/** derivative-based helpers (fragment shaders only) */
const AA_GLSL = /* glsl */ `
// anti-aliased line at the integer values of x, wpx pixels wide, faded out when the cells become sub-pixel
float gridLine(float x, float wpx){ float fw = max(fwidth(x), 1e-5); float d = abs(fract(x + 0.5) - 0.5); return (1.0 - smoothstep(0.5 * wpx * fw, (0.5 * wpx + 1.0) * fw, d)) * (1.0 - smoothstep(0.15, 0.35, fw)); }
// anti-aliased line at d = 0
float aaLine(float d, float wpx){ float fw = max(fwidth(d), 1e-5); return 1.0 - smoothstep(0.5 * wpx * fw, (0.5 * wpx + 1.0) * fw, abs(d)); }
`;

// -------------------------------------------------------------------------------------------------
// Volume: paved surface (layer 3) + technical mesh (layer 2) + walls (layer 1) + surface analysis marks (layer 4)

const VOLUME_VS = /* glsl */ `
uniform float uBuild; uniform float uTableY;
attribute vec2 aSI; attribute float aT; attribute vec2 aUB; attribute float aH; attribute float aKerb;
varying float vS; varying float vInv; varying float vT; varying vec2 vUB; varying float vH; varying float vKerb;
varying vec3 vLocal; varying vec3 vWorld; varying vec3 vN;
${HOLO_GLSL}
void main(){
  vec3 p = position;
  if (aH > -0.5) {
    // walls extrude from the track edge down to the glass during the construction
    float grow = smoothstep(0.3, 0.8, buildK(aSI.x, uBuild));
    float yb = mix(p.y, uTableY, grow);
    p.y = mix(yb, p.y, aH);
  }
  vS = aSI.x; vInv = aSI.y; vT = aT; vUB = aUB; vH = aH; vKerb = aKerb; vLocal = p;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const TRI_ID_GLSL = /* glsl */ `
// identity of the display-mesh triangle (24 m cells × surface rows, alternating diagonals)
float triThreshold(float cs, float band){
  float odd = mod(floor(band), 2.0);
  vec2 f = fract(vec2(cs, band));
  float upper = odd < 0.5 ? step(f.y, f.x) : step(1.0, f.x + f.y);
  return 0.18 + 0.45 * hash12(floor(vec2(cs, band)) * vec2(1.0, 17.0) + vec2(upper * 0.37, 3.1));
}`;

const VOLUME_FS = /* glsl */ `
uniform float uTime; uniform float uOpacity; uniform float uDraw; uniform float uColorMode; uniform float uPulse; uniform float uSegments; uniform vec2 uHighlight;
uniform float uBuild; uniform float uAnalysis; uniform float uLength; uniform float uTableY; uniform float uFlow; uniform vec3 uSectors; uniform vec3 uLightDir;
varying float vS; varying float vInv; varying float vT; varying vec2 vUB; varying float vH; varying float vKerb;
varying vec3 vLocal; varying vec3 vWorld; varying vec3 vN;
${HOLO_GLSL}
${AA_GLSL}
${TRI_ID_GLSL}
void main(){
  if (vS > uDraw) discard;
  float k = buildK(vS, uBuild);
  float sm = vS * uLength;
  float cs = sm / 24.0;
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 N = normalize(vN);
  vec3 base = uColorMode > 0.5 ? heat(vInv) : SCARLET;
  float seg = (uSegments > 0.5 && fract(vS * uSegments) < 0.12) ? 0.05 : 1.0;
  float pulse = uPulse >= 0.0 ? exp(-wrapDist(vS, uPulse) * 420.0) : 0.0;
  float hl = (vS > uHighlight.x && vS < uHighlight.y) ? 1.0 : 0.0;
  float tip = exp(-abs(vS - uDraw) * 300.0) * step(uDraw, 0.999);
  float building = 1.0 - step(0.999, uBuild);
  float front = smoothstep(0.0, 0.05, k) * (1.0 - smoothstep(0.05, 0.3, k)) * building;
  float detail = smoothstep(0.55, 1.0, k);
  // ambient energy pulses: three per lap, travelling at the model's speed profile (lap time, 1:1)
  float fx = fract(vT * 3.0 - uFlow * 3.0);
  float flow = pow(fx, 14.0) * (1.0 - smoothstep(0.985, 1.0, fx)) * ((uPulse < 0.0 && uSegments < 0.5) ? 1.0 : 0.0);
  vec3 col = vec3(0.0);
  if (vH < -0.5) {
    // ---------- paved surface + technical mesh
    float u = vUB.x; float au = abs(u); float band = vUB.y;
    float fu = max(fwidth(u), 1e-5);
    float edge = 1.0 - smoothstep(0.0, 1.7 * fu, 1.0 - au);
    float inner = exp(-(1.0 - au) / max(5.0 * fu, 0.05)) * 0.35;
    float ribs = gridLine(cs, 1.0);
    float rows = gridLine(band, 1.0) * smoothstep(0.25, 0.6, abs(band - 3.0)) * (1.0 - edge);
    float dg = mod(floor(band), 2.0) < 0.5 ? cs - band : cs + band;
    float diag = gridLine(dg, 1.0) * smoothstep(0.03, 0.25, k);
    float mesh = max(max(ribs, rows) * 0.9, diag * 0.75) * (1.0 - edge);
    float th = triThreshold(cs, band);
    float fillOn = smoothstep(th, th + 0.05, k);
    float flash = fillOn * exp(-max(k - th, 0.0) * 22.0) * building;
    // view-dependent translucency: nearly clear from above, denser at grazing angles
    float fres = 1.0 - abs(dot(N, V));
    // (denser in the 1/v colour mode so the data colour reads over the whole paved width)
    float fill = uColorMode > 0.5 ? 0.42 + 0.15 * fres : mix(0.085, 0.24, fres * fres);
    // holographic asphalt: longitudinal grain + speckle once materialised (faded when sub-pixel)
    float grain = gridLine(u * 7.0 + 0.5, 1.0) * 0.22;
    vec2 gp = vec2(sm * 1.3, u * 9.0);
    float speck = hash12(floor(gp));
    float speckFade = 1.0 - smoothstep(0.25, 0.7, max(fwidth(gp.x), fwidth(gp.y)));
    float asphalt = 1.0 + detail * ((speck - 0.5) * 0.55 * speckFade + grain);
    col = base * (fill * fillOn * asphalt + flash * 0.65) * seg;
    // kerbs (zebras) on the edge bands of the corners
    if (vKerb > 0.5 && au > 0.86) {
      float x = sm / 8.0; float fw = fwidth(x);
      float st = smoothstep(0.25 - fw, 0.25 + fw, abs(fract(x) - 0.5));
      st = mix(st, 0.5, smoothstep(0.25, 0.5, fw));
      vec3 kc = uColorMode > 0.5 ? base * mix(0.45, 1.05, st) : mix(SCARLET * 0.85, WARM * 1.0, st);
      col += kc * 0.5 * detail * fillOn * (1.0 - edge) * seg;
    }
    col += base * mesh * 0.3 * seg + mix(base, HOT, 0.6) * mesh * front * 1.1;
    vec3 edgeCol = uColorMode > 0.5 ? base : mix(base, WARM, 0.22);
    col += edgeCol * (edge * (uColorMode > 0.5 ? 1.7 : 2.3) + inner * (0.35 + 0.65 * fillOn)) * mix(1.0, seg, 0.85);
    col += mix(base, HOT, 0.5) * (edge + inner) * flow * 1.1;
    // ---------- analysis marks on the surface (racing line, direction chevrons, sector lines, scale marks)
    if (uAnalysis > 0.001) {
      float reveal = smoothstep(0.0, 0.025, uAnalysis * 1.25 - vS);
      float rl = 1.0 - smoothstep(0.7 * fu, 1.9 * fu, au);
      // dashes equally spaced in lap TIME (model): dense where the car is slow, moving at the model's speed
      float dash = smoothstep(0.55, 0.7, fract(vT * 160.0 - uFlow * 160.0));
      col += mix(WARM * 0.85, HOT * 1.4, dash) * rl * reveal * uAnalysis;
      float cx = mod(sm - uTime * 6.0, 150.0) - 75.0;
      float chev = aaLine(cx + au * 12.0, 1.2) * step(0.14, au) * (1.0 - smoothstep(0.5, 0.62, au));
      col += WARM * chev * 0.45 * reveal * uAnalysis;
      float sec = aaLine(sm - uSectors.x, 1.6) + aaLine(sm - uSectors.y, 1.6) + aaLine(sm - uSectors.z, 1.6);
      col += HOT * min(sec, 1.0) * uAnalysis;
      float t100 = aaLine(sm - 100.0 * floor(sm / 100.0 + 0.5), 1.0);
      float t500 = aaLine(sm - 500.0 * floor(sm / 500.0 + 0.5), 1.3);
      col += WARM * max(t100 * step(0.9, au), t500 * step(0.7, au)) * 0.75 * uAnalysis * (1.0 - edge);
    }
  } else {
    // ---------- volume walls: translucent, Fresnel, contour lines, scan, contact with the glass
    float h = clamp(vH, 0.0, 1.0);
    float fres = 1.0 - abs(dot(N, V));
    float ang = mix(0.28, 1.0, pow(fres, 1.5));
    float light = 0.7 + 0.3 * max(dot(N, uLightDir), 0.0);
    float grad = mix(0.035, 0.34, pow(h, 1.8));
    float contours = gridLine((vLocal.y - uTableY) / 0.006, 1.0) * 0.2;
    float ribsW = gridLine(cs, 1.0) * 0.3;
    float diagW = gridLine(cs - h * 2.0, 1.0) * 0.16 * detail;
    float contact = (1.0 - smoothstep(0.0, 2.0 * max(fwidth(h), 1e-4), h)) * 0.8 + exp(-h * 14.0) * 0.1;
    float sweep = exp(-abs(h - fract(uTime * 0.16)) * 26.0) * 0.3 * detail;
    float wallOn = smoothstep(0.3, 0.75, k);
    col = base * ((grad + contours + ribsW + diagW + sweep) * ang * light + contact) * wallOn * seg;
    col += mix(base, HOT, 0.6) * front * (ribsW + contact) * 1.4;
    col += mix(base, HOT, 0.5) * flow * smoothstep(0.6, 1.0, h) * 0.5 * wallOn;
  }
  // public highlights (same semantics as the previous ribbon); on the walls they follow the height gradient
  // so a highlighted stretch stays holographic instead of turning into a flat opaque band
  float hw = vH < -0.5 ? 1.0 : 0.15 + 0.85 * clamp(vH, 0.0, 1.0) * clamp(vH, 0.0, 1.0);
  col += (vec3(1.0) * pulse * 2.0 + vec3(1.0, 0.70, 0.66) * tip * 2.0) * hw + vec3(1.0, 0.85, 0.5) * hl * 0.4 * hw * (vH < -0.5 ? 1.0 : 0.6);
  // scan band sweeping across the hologram + gentle interference (slow, no strobing)
  float sweepZ = exp(-pow((vLocal.z - mix(-1.1, 1.1, fract(uTime * 0.085))) / 0.025, 2.0)) * detail;
  float inter = 0.95 + 0.05 * sin(vLocal.y * 900.0 + uTime * 1.3) * sin(uTime * 0.7 + vLocal.x * 30.0);
  col = col * inter + base * sweepZ * 0.14;
  gl_FragColor = vec4(col * uOpacity, 1.0);
}`;

const PREPASS_FS = /* glsl */ `
uniform float uDraw; uniform float uBuild; uniform float uLength; uniform float uDepthBias;
varying float vS; varying vec2 vUB; varying float vH;
${HOLO_GLSL}
${TRI_ID_GLSL}
void main(){
  if (vS > uDraw) discard;
  if (vH < -0.5) {
    float sm = vS * uLength;
    if (buildK(vS, uBuild) < triThreshold(sm / 24.0, vUB.y) + 0.03) discard;
  }
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  // pushed back a hair so the colour pass of the same surfaces always passes LessEqual
  gl_FragDepth += uDepthBias;
#endif
  gl_FragColor = vec4(0.0);
}`;

export function createVolumeMaterials(uniforms: Record<string, THREE.IUniform>) {
  const color = withLogDepth(new THREE.ShaderMaterial({
    uniforms, vertexShader: VOLUME_VS, fragmentShader: VOLUME_FS,
    transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
  }));
  const prepass = withLogDepth(new THREE.ShaderMaterial({
    uniforms, vertexShader: VOLUME_VS, fragmentShader: PREPASS_FS,
    transparent: true, depthWrite: true, depthTest: true, colorWrite: false, side: THREE.DoubleSide, blending: THREE.NoBlending,
  }));
  return { color, prepass };
}

// -------------------------------------------------------------------------------------------------
// Analysis lines (curvature fence, corner extents, pins, start/finish frame, measurement lines)

const LINES_VS = /* glsl */ `
attribute float aS; attribute float aKind; attribute float aV;
varying float vS; varying float vKind; varying float vV;
void main(){ vS = aS; vKind = aKind; vV = aV; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const LINES_FS = /* glsl */ `
uniform float uAnalysis; uniform float uOpacity; uniform float uTime; uniform float uDraw;
varying float vS; varying float vKind; varying float vV;
${HOLO_GLSL}
void main(){
  if (vS > uDraw) discard;
  int kind = int(vKind + 0.5);
  float a = 0.0; vec3 c = SCARLET;
  if (kind <= 1) {
    // curvature fence: traced along the lap
    float on = smoothstep(0.0, 0.03, (uAnalysis - 0.2) * 1.6 - vS);
    c = kind == 1 ? WARM * 1.05 : mix(SCARLET * 1.1, WARM, vV);
    a = on * (kind == 1 ? 0.9 : 0.5);
  } else if (kind == 2) {
    float on = smoothstep(0.1 + vS * 0.4, 0.3 + vS * 0.4, uAnalysis);
    if (vV > on * 1.001) discard;
    c = WARM; a = 0.8;
  } else if (kind == 3) {
    float on = smoothstep(0.25 + vS * 0.4, 0.45 + vS * 0.4, uAnalysis);
    if (vV > on * 1.001) discard;
    c = mix(WARM, HOT, vV); a = 0.9;
  } else if (kind == 4) {
    if (fract(vV * 9.0 - uTime * 0.4) > 0.5) discard;
    a = 0.4 * smoothstep(0.3 + vS * 0.4, 0.5 + vS * 0.4, uAnalysis);
  } else if (kind <= 7) {
    float on = smoothstep(0.05, 0.35, uAnalysis);
    if (vV > on * 1.001) discard;
    c = kind == 5 ? HOT : (kind == 6 ? SCARLET * 1.4 : WARM);
    a = 1.05;
  } else {
    // measurement graphics on the glass: discreet, below the circuit in the hierarchy
    float on = smoothstep(0.0, 0.5, uAnalysis);
    if (vV > on * 1.001) discard;
    c = kind == 8 ? SCARLET : mix(SCARLET, WARM, 0.35);
    a = kind == 8 ? 0.35 : 0.3;
  }
  gl_FragColor = vec4(c * a * uOpacity, 1.0);
}`;

export const createLinesMaterial = (uniforms: Record<string, THREE.IUniform>) => withLogDepth(new THREE.ShaderMaterial({
  uniforms, vertexShader: LINES_VS, fragmentShader: LINES_FS,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
}));

// -------------------------------------------------------------------------------------------------
// Sector gates

const GATE_VS = /* glsl */ `
attribute float aId; attribute float aS;
varying vec2 vUv; varying float vId;
void main(){ vUv = uv; vId = aId; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const GATE_FS = /* glsl */ `
uniform float uAnalysis; uniform float uOpacity; uniform float uTime;
varying vec2 vUv; varying float vId;
${HOLO_GLSL}
${AA_GLSL}
void main(){
  float on = smoothstep(0.15 + vId * 0.1, 0.45 + vId * 0.1, uAnalysis);
  if (on < 0.001 || vUv.y > on) discard;
  vec2 fw = max(fwidth(vUv), vec2(1e-5));
  float sides = max(1.0 - smoothstep(fw.x, 2.2 * fw.x, vUv.x), 1.0 - smoothstep(fw.x, 2.2 * fw.x, 1.0 - vUv.x));
  float top = 1.0 - smoothstep(fw.y, 2.2 * fw.y, on - vUv.y);
  float fill = mix(0.15, 0.025, vUv.y);
  float scan = gridLine(vUv.y * 6.0 - uTime * 0.6, 1.0) * 0.22;
  // sector id as 1 / 2 / 3 bars (a glyph, no digits)
  float bars = 0.0;
  if (vUv.y > 0.6 && vUv.y < 0.84) {
    for (int k = 0; k < 3; k++) {
      if (float(k) < vId - 0.5) {
        float xc = 0.5 + (float(k) - (vId - 1.0) * 0.5) * 0.12;
        bars = max(bars, 1.0 - smoothstep(0.035, 0.035 + fw.x, abs(vUv.x - xc)));
      }
    }
  }
  vec3 col = SCARLET * (fill + scan) + WARM * max(sides, top) * 1.1 + HOT * bars * 0.9;
  gl_FragColor = vec4(col * on * uOpacity, 1.0);
}`;

export const createGateMaterial = (uniforms: Record<string, THREE.IUniform>) => withLogDepth(new THREE.ShaderMaterial({
  uniforms, vertexShader: GATE_VS, fragmentShader: GATE_FS,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
}));

// -------------------------------------------------------------------------------------------------
// Corner markers (floating octahedra + analysis rings)

const MARKER_VS = /* glsl */ `
uniform float uTime; uniform float uAnalysis;
attribute vec3 aCenter; attribute float aPart; attribute float aS; attribute float aSeed; attribute float aAng;
varying float vPart; varying float vAng; varying vec3 vN; varying vec3 vWorld; varying float vOn;
void main(){
  float on = smoothstep(0.3 + aS * 0.4, 0.5 + aS * 0.4, uAnalysis);
  vec3 p = position;
  vec3 n = normal;
  if (aPart < 0.5) {
    float a = uTime * 0.9 + aSeed * 6.2832; float c = cos(a), s = sin(a);
    p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z) * on;
    n = vec3(c * n.x + s * n.z, n.y, -s * n.x + c * n.z);
    p.y += sin(uTime * 1.3 + aSeed * 9.0) * 0.0012;
  } else {
    p *= mix(1.8, 1.0, on);
  }
  vec4 wp = modelMatrix * vec4(aCenter + p, 1.0);
  vPart = aPart; vAng = aAng; vWorld = wp.xyz; vOn = on;
  vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const MARKER_FS = /* glsl */ `
uniform float uOpacity; uniform float uTime;
varying float vPart; varying float vAng; varying vec3 vN; varying vec3 vWorld; varying float vOn;
${HOLO_GLSL}
void main(){
  if (vOn < 0.001) discard;
  vec3 col;
  if (vPart < 0.5) {
    vec3 V = normalize(cameraPosition - vWorld); vec3 N = normalize(vN);
    float fres = pow(1.0 - abs(dot(N, V)), 2.0);
    float facet = 0.55 + 0.45 * max(dot(N, normalize(vec3(0.3, 0.9, 0.2))), 0.0);
    col = mix(SCARLET * 1.3, WARM * 1.35, fres) * facet;
  } else {
    float dash = step(0.45, fract(vAng * 18.0 - uTime * 0.25));
    col = mix(SCARLET * 0.45, WARM * 0.95, dash);
  }
  gl_FragColor = vec4(col * vOn * uOpacity, 1.0);
}`;

export const createMarkerMaterial = (uniforms: Record<string, THREE.IUniform>) => withLogDepth(new THREE.ShaderMaterial({
  uniforms, vertexShader: MARKER_VS, fragmentShader: MARKER_FS,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
}));

// -------------------------------------------------------------------------------------------------
// Reconstruction particles

const PARTICLE_VS = /* glsl */ `
uniform float uTime; uniform float uBuild; uniform float uParticles; uniform float uPxScale; uniform float uDpr; uniform float uTableY;
attribute vec3 aOff; attribute vec4 aSeed; attribute float aS;
varying float vA; varying float vHot;
${HOLO_GLSL}
void main(){
  float k = buildK(aS, uBuild);
  float appear = smoothstep(aSeed.x * 0.6, aSeed.x * 0.6 + 0.3, uParticles);
  // scattered around the circuit first (scan), then condensing onto it just ahead of the construction front
  float settle = smoothstep(0.0, 1.0, clamp((k + 0.22 - aSeed.y * 0.3) / 0.45, 0.0, 1.0));
  float ang = uTime * (0.25 + 0.35 * aSeed.z) + aSeed.w * 6.2832;
  float c = cos(ang), s = sin(ang);
  vec3 o = vec3(c * aOff.x + s * aOff.z, aOff.y, -s * aOff.x + c * aOff.z);
  o.y += sin(uTime * 0.9 + aSeed.z * 12.0) * 0.006;
  vec3 p = position + o * pow(1.0 - settle, 1.6);
  p.y = max(p.y, uTableY + 0.004);
  vHot = smoothstep(0.6, 0.92, settle) * (1.0 - smoothstep(0.92, 1.0, settle));
  float tw = 0.6 + 0.4 * sin(uTime * (1.5 + aSeed.w * 2.5) + aSeed.x * 40.0);
  vA = appear * mix(0.75, tw * 0.8, settle) * (0.35 + 0.65 * sqrt(uParticles));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uPxScale * (0.0026 + 0.0016 * aSeed.z) / -mv.z, 1.0, 3.5 * uDpr) * (1.0 + vHot * 0.5);
}`;

const POINT_FS = /* glsl */ `
uniform float uOpacity;
varying float vA; varying float vHot;
${HOLO_GLSL}
void main(){
  vec2 q = gl_PointCoord - 0.5; float d = dot(q, q) * 4.0;
  if (d > 1.0) discard;
  float a = 1.0 - d; a *= a;
  vec3 col = mix(SCARLET * 1.5, HOT * 1.55, vHot + 0.15);
  gl_FragColor = vec4(col * a * vA * uOpacity, 1.0);
}`;

export const createParticleMaterial = (uniforms: Record<string, THREE.IUniform>) => withLogDepth(new THREE.ShaderMaterial({
  uniforms, vertexShader: PARTICLE_VS, fragmentShader: POINT_FS,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
}));

// -------------------------------------------------------------------------------------------------
// Projection: emitter beams (thin volumetric cones), laser cores, travelling particles, aperture glints

const BEAM_COMMON = (nb: number) => /* glsl */ `
#define NB ${nb}
uniform sampler2D uLineTex; uniform float uLineN; uniform float uTime; uniform float uEndLift;
uniform vec4 uBeamA[NB]; uniform vec4 uBeamB[NB];
vec3 linePos(float s){
  float x = fract(s) * uLineN; float i0 = floor(x);
  int n = int(uLineN + 0.5); int a = min(int(i0), n - 1); int b = a + 1 == n ? 0 : a + 1;
  return mix(texelFetch(uLineTex, ivec2(a, 0), 0).xyz, texelFetch(uLineTex, ivec2(b, 0), 0).xyz, x - i0);
}
void beamEnds(int b, out vec3 A, out vec3 T){
  vec4 bb = uBeamB[b];
  A = uBeamA[b].xyz;
  T = linePos(bb.x + bb.y * sin(uTime * bb.z + bb.w)) + vec3(0.0, uEndLift, 0.0);
}
float beamRadius(float v){ return mix(0.0011, 0.005, v); }
vec3 beamPoint(vec3 A, vec3 T, float v, float ang, float r, out vec3 n){
  vec3 d = T - A; vec3 f = normalize(d);
  vec3 r1 = normalize(cross(f, vec3(0.0, 1.0, 0.0))); vec3 r2 = cross(r1, f);
  n = r1 * cos(ang) + r2 * sin(ang);
  return A + d * v + n * r;
}
`;

const BEAM_FS_COMMON = /* glsl */ `
uniform float uProjector; uniform float uBoot;
#define BEAM vec3(1.0, 0.36, 0.27)
// emitters power on one after another during the platform boot; the beam shoots out from the aperture
float beamOn(float e){ return smoothstep(0.12 + e * 0.1, 0.24 + e * 0.1, uBoot); }
float beamExt(float e){ return smoothstep(0.12 + e * 0.1, 0.34 + e * 0.1, uBoot); }
float beamAlong(float v){ return smoothstep(0.0, 0.04, v) * mix(1.0, 0.18, smoothstep(0.05, 1.0, v)) * (1.0 - smoothstep(0.8, 1.0, v)); }
`;

const CONE_VS = (nb: number) => /* glsl */ `
${BEAM_COMMON(nb)}
attribute vec3 aBV;
varying float vV; varying float vB; varying float vE; varying vec3 vN; varying vec3 vWorld;
void main(){
  int b = int(aBV.x + 0.5); vec3 A, T; beamEnds(b, A, T);
  vec3 n; vec3 p = beamPoint(A, T, aBV.y, aBV.z, beamRadius(aBV.y), n);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vV = aBV.y; vB = aBV.x; vE = uBeamA[b].w; vN = normalize(mat3(modelMatrix) * n); vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const CONE_FS = /* glsl */ `
uniform float uTime;
varying float vV; varying float vB; varying float vE; varying vec3 vN; varying vec3 vWorld;
${BEAM_FS_COMMON}
${AA_GLSL}
void main(){
  float ext = beamExt(vE);
  if (vV > ext) discard;
  vec3 V = normalize(cameraPosition - vWorld);
  float core = pow(abs(dot(normalize(vN), V)), 2.2);
  float along = beamAlong(vV);
  float pp = fract(vV * 2.5 - uTime * 0.7 - vB * 0.37);
  float pulse = smoothstep(0.0, 0.05, pp) * (1.0 - smoothstep(0.05, 0.22, pp));
  float scan = gridLine(vV * 70.0 - uTime * 2.0, 1.0) * 0.35;
  float inter = 0.88 + 0.12 * sin(vV * 31.0 - uTime * 2.3 + vB * 1.7) * sin(uTime * 0.9 + vB);
  float tipGlow = exp(-abs(vV - ext) * 40.0) * (1.0 - step(0.999, ext));
  vec3 col = BEAM * core * (along * (1.0 + pulse * 1.2 + scan) + tipGlow * 1.5) * inter;
  gl_FragColor = vec4(col * beamOn(vE) * uProjector * 0.6, 1.0);
}`;

const CORE_VS = (nb: number) => /* glsl */ `
${BEAM_COMMON(nb)}
attribute vec3 aBV;
varying float vV; varying float vB; varying float vE;
void main(){
  int b = int(aBV.x + 0.5); vec3 A, T; beamEnds(b, A, T);
  vec3 n; vec3 p = beamPoint(A, T, aBV.y, 0.0, 0.0, n);
  vV = aBV.y; vB = aBV.x; vE = uBeamA[b].w;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const CORE_FS = /* glsl */ `
uniform float uTime;
varying float vV; varying float vB; varying float vE;
${BEAM_FS_COMMON}
void main(){
  if (vV > beamExt(vE)) discard;
  float pp = fract(vV * 2.5 - uTime * 0.7 - vB * 0.37);
  float pulse = smoothstep(0.0, 0.05, pp) * (1.0 - smoothstep(0.05, 0.22, pp));
  float al = beamAlong(vV);
  vec3 col = BEAM * al * al * (0.6 + pulse * 1.4);
  gl_FragColor = vec4(col * beamOn(vE) * uProjector * 0.4, 1.0);
}`;

const BEAM_POINTS_VS = (nb: number) => /* glsl */ `
${BEAM_COMMON(nb)}
uniform float uPxScale; uniform float uDpr; uniform float uBoot;
attribute vec4 aP; attribute float aKind;
varying float vA; varying float vHot;
void main(){
  int b = int(aP.x + 0.5); vec3 A, T; beamEnds(b, A, T);
  float e = uBeamA[b].w;
  float ext = smoothstep(0.12 + e * 0.1, 0.34 + e * 0.1, uBoot);
  vec3 p; float size;
  if (aKind < 0.5) {
    float v = fract(aP.y + uTime * aP.z);
    vec3 n; p = beamPoint(A, T, v, aP.w * 6.2832, beamRadius(v) * 0.8 * fract(aP.w * 7.31), n);
    vA = pow(sin(3.14159 * v), 0.7) * step(v, ext) * 0.9;
    vHot = 0.35;
    size = 0.0022;
  } else {
    // aperture glint: small, steady, never a white blob
    p = A; vA = 0.85 + 0.15 * sin(uTime * 2.1 + e * 1.3); vHot = 0.6; size = 0.007;
  }
  vA *= smoothstep(0.12 + e * 0.1, 0.24 + e * 0.1, uBoot);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uPxScale * size / -mv.z, 1.0, (aKind < 0.5 ? 2.5 : 6.0) * uDpr);
}`;

const BEAM_POINTS_FS = /* glsl */ `
uniform float uProjector;
varying float vA; varying float vHot;
#define BEAM vec3(1.0, 0.36, 0.27)
#define HOT vec3(1.0, 0.86, 0.80)
void main(){
  vec2 q = gl_PointCoord - 0.5; float d = dot(q, q) * 4.0;
  if (d > 1.0) discard;
  float a = 1.0 - d; a *= a;
  gl_FragColor = vec4(mix(BEAM, HOT, vHot) * 1.3 * a * vA * uProjector, 1.0);
}`;

export function createBeamMaterials(uniforms: Record<string, THREE.IUniform>, nb: number) {
  const common = { uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false } as const;
  return {
    cone: withLogDepth(new THREE.ShaderMaterial({ ...common, vertexShader: CONE_VS(nb), fragmentShader: CONE_FS, side: THREE.DoubleSide })),
    core: withLogDepth(new THREE.ShaderMaterial({ ...common, vertexShader: CORE_VS(nb), fragmentShader: CORE_FS })),
    points: withLogDepth(new THREE.ShaderMaterial({ ...common, vertexShader: BEAM_POINTS_VS(nb), fragmentShader: BEAM_POINTS_FS })),
  };
}
