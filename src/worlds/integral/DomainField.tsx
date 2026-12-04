import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getAssets } from '@/core/assets';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { BOX, CELL_D, CELL_H, HL_ID, X_BAR, X_SHEET, X_STRIP, Y_MID, buildCellGrid } from './layout';
import { BOX_EDGE_GLSL, iv } from './glsl';

/**
 * The domain D as 1280 instanced cells (20 s-bins × 8 μ × 8 p), one draw call. Everything happens in the
 * vertex shader from per-instance attributes and a few uniforms driven by stage.v:
 *   build  — cells appear bin by bin along s          field — colour = integrand 1/v (scale per section)
 *   dV     — one cell highlighted, the rest opens up   cS / cM / cP — integration along s, μ, p (0 → 1)
 *   absorb — the final scalar cell is absorbed into the gold column
 * Each integration is an "accordion" sweep: a front travels along the axis from the lower to the upper limit,
 * cells it passes are accumulated on it (colour turns into the integrated value), then the collapsed layer
 * glides to its slot in the pipeline (sheet → strip → scalar).
 */
const VERT = /* glsl */ `
attribute vec3 aP0; attribute float aW; attribute vec3 aC0; attribute vec3 aC1; attribute vec3 aC2; attribute vec3 aK; attribute float aId;
uniform float uBuild; uniform float uField; uniform float uHL; uniform float uHLId;
uniform float uCS; uniform float uCM; uniform float uCP; uniform float uAbsorb;
uniform vec4 uBox; uniform vec2 uZ; uniform vec4 uT; uniform vec2 uCell;
varying vec3 vCol; varying vec3 vLocal; varying vec3 vScale; varying float vY;
const float SWEEP = 0.72;
float frontAt(float h, float lo, float hi, float c){ float dir = sign(hi - lo); return mix(lo - dir * h, hi + dir * h, clamp(c / SWEEP, 0.0, 1.0)); }
float passed(float a, float h, float lo, float hi, float f){ return smoothstep(-h, h, (f - a) * sign(hi - lo)); }
void main(){
  vec3 P = aP0;
  vec3 S = vec3(aW, uCell.x, uCell.y) * 0.9;
  vec3 col = mix(vec3(1.0, 0.165, 0.10) * 0.8, aC0, uField);
  // assembly along s
  float bld = smoothstep(aK.x * 0.7, aK.x * 0.7 + 0.3, uBuild);
  S *= bld; P.y += (1.0 - bld) * 0.4;
  // dV: the selected cell grows, the lattice opens so it can be seen
  float isHL = 1.0 - step(0.5, abs(aId - uHLId));
  S *= mix(1.0, mix(0.34, 1.8, isHL), uHL);
  col = mix(col * mix(1.0, 0.45, uHL), vec3(1.0, 0.86, 0.6) * 1.6, isHL * uHL);
  // ∫ ds : front along x from s = 0 to s = L, then the (μ, p) sheet glides to X_SHEET
  float hx = 0.09;
  float f = frontAt(hx, uBox.x, uBox.y, uCS);
  float e = passed(aP0.x, hx, uBox.x, uBox.y, f) * step(0.0001, uCS);
  P.x = mix(P.x, f, e); S.x = mix(S.x, 0.05, e); col = mix(col, aC1, e);
  float g = smoothstep(SWEEP, 1.0, uCS);
  P.x = mix(P.x, uT.x, g);
  // ∫ dμ : front along y (0,95 → 1,05) inside the sheet, then the p strip glides to X_STRIP
  float hy = uCell.x * 0.5;
  f = frontAt(hy, uBox.z, uBox.w, uCM);
  e = passed(aP0.y, hy, uBox.z, uBox.w, f) * step(0.0001, uCM);
  P.y = mix(P.y, f, e); S.y = mix(S.y, 0.04, e); col = mix(col, aC2, e);
  g = smoothstep(SWEEP, 1.0, uCM);
  P.x = mix(P.x, uT.y, g); P.y = mix(P.y, uT.w, g); S.xy = mix(S.xy, vec2(0.13), g);
  // ∫ dp : front along z (0,98 → 1,02), then the scalar glides into the gold column
  float hz = uCell.y * 0.5;
  f = frontAt(hz, uZ.x, uZ.y, uCP);
  e = passed(aP0.z, hz, uZ.x, uZ.y, f) * step(0.0001, uCP);
  P.z = mix(P.z, f, e); S.z = mix(S.z, 0.04, e); col = mix(col, vec3(0.78, 0.655, 0.416) * 1.25, e);
  g = smoothstep(SWEEP, 1.0, uCP);
  P.x = mix(P.x, uT.z, g); P.z = mix(P.z, 0.0, g); S = mix(S, vec3(0.22), g);
  S *= 1.0 - uAbsorb;
  vCol = col; vLocal = position; vScale = S;
  vec4 wp = modelMatrix * vec4(P + position * S, 1.0);
  vY = wp.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const FRAG = /* glsl */ `
uniform float uTime;
varying vec3 vCol; varying vec3 vLocal; varying vec3 vScale; varying float vY;
${BOX_EDGE_GLSL}
void main(){
  float edge = boxEdge(vLocal, vScale, 0.009);
  float scan = 0.94 + 0.06 * sin(vY * 140.0 - uTime * 4.0);
  gl_FragColor = vec4(vCol * (0.62 + 1.0 * edge) * scan, 1.0);
}`;

export function DomainField() {
  const m = getAssets().pdf;
  const grid = useMemo(() => buildCellGrid(m), [m]);
  const geo = useMemo(() => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = box.index; g.setAttribute('position', box.getAttribute('position'));
    g.setAttribute('aP0', new THREE.InstancedBufferAttribute(grid.p0, 3));
    g.setAttribute('aW', new THREE.InstancedBufferAttribute(grid.w, 1));
    g.setAttribute('aC0', new THREE.InstancedBufferAttribute(grid.c0, 3));
    g.setAttribute('aC1', new THREE.InstancedBufferAttribute(grid.c1, 3));
    g.setAttribute('aC2', new THREE.InstancedBufferAttribute(grid.c2, 3));
    g.setAttribute('aK', new THREE.InstancedBufferAttribute(grid.k, 3));
    g.setAttribute('aId', new THREE.InstancedBufferAttribute(grid.id, 1));
    g.instanceCount = grid.count;
    return g;
  }, [grid]);
  const mat = useMemo(() => withLogDepth(new THREE.ShaderMaterial({
    uniforms: {
      uBuild: { value: 0 }, uField: { value: 0 }, uHL: { value: 0 }, uHLId: { value: HL_ID },
      uCS: { value: 0 }, uCM: { value: 0 }, uCP: { value: 0 }, uAbsorb: { value: 0 }, uTime: { value: 0 },
      uBox: { value: new THREE.Vector4(BOX.x0, BOX.x1, BOX.y0, BOX.y1) }, uZ: { value: new THREE.Vector2(BOX.zLo, BOX.zHi) },
      uT: { value: new THREE.Vector4(X_SHEET, X_STRIP, X_BAR, Y_MID) }, uCell: { value: new THREE.Vector2(CELL_H, CELL_D) },
    },
    vertexShader: VERT, fragmentShader: FRAG, toneMapped: false,
  })), []);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  const mesh = useMemo(() => { const o = new THREE.Mesh(geo, mat); o.frustumCulled = false; o.renderOrder = 6; return o; }, [geo, mat]);
  useFrame((s) => {
    const u = mat.uniforms;
    const build = iv('build');
    mesh.visible = build > 0.001;
    if (!mesh.visible) return;
    u.uBuild.value = build; u.uField.value = iv('field'); u.uHL.value = iv('dV');
    u.uCS.value = iv('cS'); u.uCM.value = iv('cM'); u.uCP.value = iv('cP'); u.uAbsorb.value = iv('absorb');
    u.uTime.value = s.clock.elapsedTime;
    mesh.visible = iv('absorb') < 0.999;
  });
  return <primitive object={mesh} />;
}
