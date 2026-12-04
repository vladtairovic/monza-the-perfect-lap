import * as THREE from 'three';
import { once } from '@/core/prewarm';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { LAB_ORIGIN } from './labLayout';
import { dataTexture, normalFromHeight, hash1, hash2, vnoise, GLSL_LINES } from './platformKit';
import { LIP } from './platformMaterials';

/**
 * THE ANALYSIS ROOM — architecture. A 32-module circular hall (inner radius ≈ 15.5 m, back wall at
 * z ≈ -15.5 like the original light slats): graphite metal panels at two depths, thin vertical pilasters,
 * recessed red vertical light slats, base cove and cornice light lines, small status indicators, a dark
 * metal plate floor with a fine holographic grid and analytic glossy reflections of the red lines.
 */
export const ROOM = {
  modules: 32,
  floorR: 15.6,
  panelR: 15.5, // lower panels front face
  upperR: 15.58, // upper panels front face (set back)
  slatR: 15.545,
  backR: 15.82,
  height: 7.25,
  lower: [0.4, 3.2] as const,
  upper: [3.42, 5.5] as const,
  slat: [0.42, 5.6] as const,
  coveY: 0.335,
  topY: 5.66,
};
const MOD_A = (Math.PI * 2) / ROOM.modules;

// ----------------------------------------------------------------------------------------------------
/** dark metal floor plates: 1.2 m tiles (seams aligned with the holographic grid), per-plate finish, fasteners */
/** generated once (prewarmed by App.tsx while the models download) */
export const createFloor = once(buildFloor);

function buildFloor() {
  const N = 1024, M = 512; const TILE = N / 2; // texture covers 2 x 2 plates = 2.4 m
  const hf = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const tx = x % TILE, ty = y % TILE;
    const ds = Math.min(tx, TILE - 1 - tx, ty, TILE - 1 - ty); // distance to a seam (px)
    let h = ds < 2.2 ? -1 + (ds / 2.2) * 0.4 : 0;
    // fasteners near the plate corners (ring) + an engraved cross at the plate centre
    for (const cx of [26, TILE - 27]) for (const cy of [26, TILE - 27]) {
      const d = Math.hypot(tx - cx, ty - cy);
      if (d < 6) h += d > 4 ? -0.5 : 0.25;
    }
    const cxp = Math.abs(tx - TILE / 2), cyp = Math.abs(ty - TILE / 2);
    if ((cxp < 0.8 && cyp < 9) || (cyp < 0.8 && cxp < 9)) h -= 0.35;
    h += (vnoise(x / 9, y / 9, N / 9, N / 9) - 0.5) * 0.05;
    hf[y * N + x] = h;
  }
  const nrm = dataTexture(normalFromHeight(hf, N, N, 0.7, true, true), N, N, { wrapS: true, wrapT: true, anisotropy: 8 });
  const orm = new Uint8Array(M * M * 4);
  const tileRough = [0.0, 0.05, -0.04, 0.025];
  for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
    const T = M / 2; const ti = (x >= T ? 1 : 0) + (y >= T ? 2 : 0);
    const horiz = ti === 0 || ti === 3; // brushing direction alternates plate by plate
    const streak = horiz ? hash1(y * 3.1 + ti * 17) - 0.5 : hash1(x * 3.1 + ti * 17) - 0.5;
    let rough = 0.52 + tileRough[ti] + streak * 0.05 + (vnoise(x / 23, y / 23, M / 23, M / 23) - 0.5) * 0.1 + (vnoise(x / 4, y / 4, M / 4, M / 4) - 0.5) * 0.04;
    const tx = x % T, ty = y % T; if (Math.min(tx, T - 1 - tx, ty, T - 1 - ty) < 1.2) rough = 0.7;
    const o = (y * M + x) * 4;
    orm[o] = 255; orm[o + 1] = Math.round(Math.min(1, Math.max(0.05, rough)) * 255); orm[o + 2] = 255; orm[o + 3] = 255;
  }
  const ormTex = dataTexture(orm, M, M, { wrapS: true, wrapT: true, anisotropy: 8 });
  const rep = (ROOM.floorR * 2) / 2.4;
  for (const t of [nrm, ormTex]) t.repeat.set(rep, rep);
  const material = new THREE.MeshStandardMaterial({
    color: '#0e0e0d', metalness: 0.3, roughness: 1, roughnessMap: ormTex, normalMap: nrm, normalScale: new THREE.Vector2(0.55, 0.55), envMapIntensity: 0.22,
  });
  const geometry = new THREE.CircleGeometry(ROOM.floorR, 128);
  return { geometry, material, textures: [nrm, ormTex] };
}

// ----------------------------------------------------------------------------------------------------
export const roomUniforms = {
  uTime: { value: 0 },
  uRoom: { value: 0 },
  uTable: { value: 0 },
  uOrigin: { value: LAB_ORIGIN.clone() },
};

/**
 * Additive floor layer: fine holographic grid (aligned with the plate seams), the original expanding pulse,
 * a discreet scale inlay around the platform, and analytic glossy reflections of the red linear lights
 * (wall slats, base cove, cornice line, platform lip strip) — physically placed mirror images blurred
 * with distance, instead of a second render pass.
 */
export function createFloorOverlay() {
  const geometry = new THREE.CircleGeometry(ROOM.floorR - 0.15, 128);
  const f = (x: number) => x.toFixed(5);
  const material = withLogDepth(new THREE.ShaderMaterial({
    uniforms: roomUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: /* glsl */ `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `uniform float uTime; uniform float uRoom; uniform float uTable; uniform vec3 uOrigin; varying vec3 vW;
      ${GLSL_LINES}
      const float PI2 = 6.2831853;
      const float MOD_A = ${f(MOD_A)};
      const float SLAT_R = ${f(ROOM.slatR)};
      void main(){
        vec3 P = vW - uOrigin; vec2 p = P.xz; float r = length(p);
        float px = length(fwidth(p)) * 0.8;
        // grid: minor 1.2 m (plate seams), major 4.8 m; faded where it would alias, under the table and near the walls
        float lod = 1.0 - smoothstep(0.006, 0.03, px);
        float minor = max(repLine(p.x, 1.2, 0.0016, px), repLine(p.y, 1.2, 0.0016, px));
        float major = max(repLine(p.x, 4.8, 0.0028, px), repLine(p.y, 4.8, 0.0028, px));
        vec2 nd = abs(fract(p / 4.8 + 0.5) - 0.5) * 4.8; float node = exp(-dot(nd, nd) / 0.0016);
        float fade = smoothstep(14.8, 5.0, r) * smoothstep(1.95, 2.4, r);
        float grid = (minor * 0.055 + major * 0.1 + node * 0.18) * lod * fade;
        // expanding energy pulse (as in the original room), stronger on the grid lines
        float pr = mod(uTime * 1.5, 14.0);
        float pulse = (exp(-pow((r - pr) / 0.04, 2.0)) * 0.05 + exp(-pow((r - pr) / 0.5, 2.0)) * (minor + major) * 0.3 * lod) * smoothstep(14.0, 7.0, pr) * smoothstep(2.0, 2.5, r);
        // scale inlay around the platform (kept away from the presentation stage ring at z = -4.8)
        float a = atan(p.y, p.x);
        float stageMask = smoothstep(3.2, 3.9, length(p - vec2(0.0, -4.8)));
        float inlay = (aaLine(r - 2.24, 0.0014, px) * 0.22 + aaLine(r - 2.3, 0.0009, px) * 0.1
          + angTicks(a, r, PI2 / 120.0, 0.0011, px) * aaBand(r, 2.24, 2.272, px) * 0.2
          + angTicks(a, r, PI2 / 24.0, 0.0016, px) * aaBand(r, 2.24, 2.3, px) * 0.3) * stageMask * lod;
        // wall wash near the base cove
        float wash = smoothstep(13.8, 15.4, r) * 0.05;
        // ---- analytic glossy reflections of the red light lines
        vec3 camL = cameraPosition - uOrigin;
        vec3 V = normalize(P - camL);
        vec3 Rd = vec3(V.x, -V.y, V.z);
        float fres = 0.07 + 0.93 * pow(1.0 - clamp(-V.y, 0.0, 1.0), 5.0);
        float reflWall = 0.0, reflLip = 0.0;
        if (Rd.y > 0.0005) {
          vec2 d = Rd.xz; float A = max(dot(d, d), 1e-5); float B = 2.0 * dot(p, d); float C = dot(p, p) - SLAT_R * SLAT_R;
          float t = (-B + sqrt(max(B * B - 4.0 * A * C, 0.0))) / (2.0 * A);
          vec3 H = P + Rd * t;
          float blur = 0.01 + t * 0.03;
          float phi = atan(H.x, H.z);
          float dphi = (fract(phi / MOD_A) - 0.5) * MOD_A * SLAT_R;
          float ws = 0.018 + blur;
          float hm = smoothstep(${f(ROOM.slat[0])} - blur, ${f(ROOM.slat[0])} + blur, H.y) * (1.0 - smoothstep(${f(ROOM.slat[1])} - blur, ${f(ROOM.slat[1])} + blur, H.y));
          float slat = exp(-pow(dphi / ws, 2.0)) * (0.018 / ws) * hm;
          float wc = 0.012 + blur; float cove = exp(-pow((H.y - ${f(ROOM.coveY)}) / wc, 2.0)) * (0.012 / wc);
          float wt = 0.01 + blur; float topl = exp(-pow((H.y - ${f(ROOM.topY)}) / wt, 2.0)) * (0.01 / wt);
          reflWall = (slat * 0.75 + cove * 1.0 + topl * 0.45) * uRoom;
          // platform lip LED strip (downward-facing annulus under the bezel), occluded by the pedestal body
          float t2 = (${f(LIP.y)} - P.y) / Rd.y; vec2 h2 = p + d * t2; float rr = length(h2);
          float wl = 0.02 + t2 * 0.03; float lip = exp(-pow((rr - ${f((LIP.r0 + LIP.r1) / 2)}) / wl, 2.0)) * (0.02 / wl);
          float tc = clamp(-dot(p, d) / A, 0.0, t2); float dmin = length(p + d * tc);
          reflLip = lip * smoothstep(1.05, 1.3, dmin) * smoothstep(1.62, 1.85, r) * uTable * 0.9;
        }
        // red bounce of the lip strip on the floor below the bezel
        float bounce = exp(-pow((r - 1.8) / 0.25, 2.0)) * 0.022 * uTable;
        vec3 red = vec3(1.0, 0.16, 0.09);
        vec3 col = vec3(0.6, 0.065, 0.045) * (grid + pulse + inlay) * uRoom + red * (wash * uRoom + (reflWall + reflLip) * fres + bounce);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  return { geometry, material };
}

// ----------------------------------------------------------------------------------------------------
/** graphite panel finish: bevelled border, hairline grooves, service plate; emissive = faint red wash */
function panelMaps() {
  const W = 256, H = 512;
  const hf = new Float32Array(W * H); const orm = new Uint8Array(W * H * 4); const em = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W, v = (y + 0.5) / H;
    const bx = Math.min(x, W - 1 - x), by = Math.min(y, H - 1 - y);
    let h = Math.min(1, Math.min(bx / 5, by / 7)); // bevel ramp
    if (Math.abs(v - 0.62) < 0.0025 || Math.abs(v - 0.645) < 0.0015) h -= 0.4; // hairline grooves
    const inPlate = u > 0.12 && u < 0.34 && v > 0.08 && v < 0.2; // small service plate
    const plateEdge = inPlate && (u < 0.13 || u > 0.33 || v < 0.088 || v > 0.192);
    if (plateEdge) h -= 0.5; else if (inPlate) h -= 0.08;
    hf[y * W + x] = h;
    const streak = hash1(x * 2.7) - 0.5; // vertical brushing
    const rough = 0.42 + streak * 0.08 + (vnoise(x / 13, y / 13) - 0.5) * 0.08 + (inPlate ? -0.08 : 0);
    const o = (y * W + x) * 4;
    orm[o] = 255; orm[o + 1] = Math.round(Math.min(1, Math.max(0.05, rough)) * 255); orm[o + 2] = 255; orm[o + 3] = 255;
    // indirect wash: from the light line below (v = 0) and the recessed slat light at the side edges
    const wash = 0.5 * Math.exp(-v * 5.5) + 0.22 * Math.exp(-Math.min(u, 1 - u) * 16) * (0.4 + 0.6 * Math.exp(-v * 1.5));
    const e = Math.round(Math.min(1, wash) * 255);
    em[o] = e; em[o + 1] = e; em[o + 2] = e; em[o + 3] = 255;
  }
  return {
    nrm: dataTexture(normalFromHeight(hf, W, H, 1.2, false, false), W, H),
    orm: dataTexture(orm, W, H),
    em: dataTexture(em, W, H),
  };
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _c = new THREE.Color();
/** places an instance on the wall ring: angle phi, radius r (front face), height centre y, facing the room centre */
function wallMatrix(phi: number, r: number, y: number, sx: number, sy: number, sz: number, flip = false) {
  _p.set(r * Math.sin(phi), y, r * Math.cos(phi));
  _q.setFromAxisAngle(_up, phi + Math.PI);
  if (flip) _q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI));
  return _m.compose(_p, _q, _s.set(sx, sy, sz));
}

export function createWalls() {
  const maps = panelMaps();
  // panels: 2 lower + 2 upper per module, two depths, slight per-panel tone variation
  const panelGeo = new THREE.BoxGeometry(1, 1, 1);
  const panelMat = new THREE.MeshStandardMaterial({
    color: '#202328', metalness: 0.72, roughness: 1, roughnessMap: maps.orm, normalMap: maps.nrm, normalScale: new THREE.Vector2(0.8, 0.8),
    emissive: new THREE.Color(1.0, 0.13, 0.08), emissiveMap: maps.em, emissiveIntensity: 0, envMapIntensity: 0.5,
  });
  const nPanels = ROOM.modules * 4;
  const panels = new THREE.InstancedMesh(panelGeo, panelMat, nPanels);
  const PW = 1.41, PD = 0.06, OFF = (0.05 + PW / 2) / ROOM.panelR;
  let i = 0;
  for (let k = 0; k < ROOM.modules; k++) {
    const phi = (k + 0.5) * MOD_A; const depth = k % 2 === 0 ? 0 : 0.035;
    for (const side of [-1, 1]) {
      const a = phi + side * OFF;
      const lh = ROOM.lower[1] - ROOM.lower[0], uh = ROOM.upper[1] - ROOM.upper[0];
      panels.setMatrixAt(i, wallMatrix(a, ROOM.panelR + depth + PD / 2, (ROOM.lower[0] + ROOM.lower[1]) / 2, PW, lh, PD));
      panels.setColorAt(i++, _c.setScalar(0.82 + hash2(k, side) * 0.3));
      panels.setMatrixAt(i, wallMatrix(a, ROOM.upperR + depth + PD / 2, (ROOM.upper[0] + ROOM.upper[1]) / 2, PW, uh, PD, true));
      panels.setColorAt(i++, _c.setScalar(0.7 + hash2(k + 50, side) * 0.3));
    }
  }
  panels.instanceMatrix.needsUpdate = true; if (panels.instanceColor) panels.instanceColor.needsUpdate = true;
  panels.computeBoundingSphere();

  // thin vertical pilasters at the module boundaries
  const pilGeo = new THREE.BoxGeometry(1, 1, 1);
  const pilMat = new THREE.MeshStandardMaterial({ color: '#16181c', metalness: 0.9, roughness: 0.3, envMapIntensity: 1.2 });
  const pilasters = new THREE.InstancedMesh(pilGeo, pilMat, ROOM.modules);
  for (let k = 0; k < ROOM.modules; k++) pilasters.setMatrixAt(k, wallMatrix(k * MOD_A, 15.38 + 0.22, 3.1, 0.07, 6.2, 0.44));
  pilasters.instanceMatrix.needsUpdate = true; pilasters.computeBoundingSphere();

  // back plane + ceiling (one closed cylinder seen from inside), base plinth
  const shellGeo = new THREE.CylinderGeometry(ROOM.backR, ROOM.backR, ROOM.height + 0.05, 96, 1, false);
  shellGeo.translate(0, ROOM.height / 2 - 0.05, 0);
  const shellMat = new THREE.MeshStandardMaterial({ color: '#07080a', metalness: 0.5, roughness: 0.75, side: THREE.BackSide, envMapIntensity: 0.6 });
  const plinthGeo = new THREE.CylinderGeometry(15.4, 15.4, 0.3, 192, 1, true);
  plinthGeo.translate(0, 0.15, 0);
  const plinthMat = new THREE.MeshStandardMaterial({ color: '#0b0c0e', metalness: 0.3, roughness: 0.7, side: THREE.BackSide });

  // red linear lights: 32 recessed vertical slats + base cove line + cornice line (one merged draw)
  const parts: THREE.BufferGeometry[] = [];
  const tint = (g: THREE.BufferGeometry, k: number) => { const n = g.attributes.position.count; const c = new Float32Array(n * 3); for (let j = 0; j < n; j++) { c[j * 3] = k; c[j * 3 + 1] = k; c[j * 3 + 2] = k; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
  for (let k = 0; k < ROOM.modules; k++) {
    const g = new THREE.BoxGeometry(0.032, ROOM.slat[1] - ROOM.slat[0], 0.02);
    g.applyMatrix4(wallMatrix((k + 0.5) * MOD_A, ROOM.slatR, (ROOM.slat[0] + ROOM.slat[1]) / 2, 1, 1, 1));
    parts.push(tint(g, 1.0));
  }
  const cove = new THREE.CylinderGeometry(15.44, 15.44, 0.022, 256, 1, true); cove.translate(0, ROOM.coveY, 0); parts.push(tint(cove, 1.25));
  const top = new THREE.CylinderGeometry(15.47, 15.47, 0.018, 256, 1, true); top.translate(0, ROOM.topY, 0); parts.push(tint(top, 0.75));
  const lightGeo = mergeGeometries(parts)!; parts.forEach((g) => g.dispose());
  const lightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.165, 0.1), vertexColors: true, toneMapped: false, side: THREE.DoubleSide });

  // small technical indicators: status LED bars on the recessed mid band, base marker dots, cornice ticks
  const indGeo = new THREE.PlaneGeometry(1, 1);
  const indMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const nInd = ROOM.modules * 6;
  const indicators = new THREE.InstancedMesh(indGeo, indMat, nInd);
  i = 0;
  const midY = (ROOM.lower[1] + ROOM.upper[0]) / 2;
  for (let k = 0; k < ROOM.modules; k++) {
    const phi = (k + 0.5) * MOD_A;
    for (let j = 0; j < 3; j++) {
      const a = phi - (0.16 + j * 0.055) / ROOM.backR;
      const on = hash2(k, j) > 0.35;
      indicators.setMatrixAt(i, wallMatrix(a, ROOM.backR - 0.06, midY, 0.034, 0.008, 1));
      indicators.setColorAt(i++, on ? (hash2(k + 9, j) > 0.8 ? _c.setRGB(1.6, 0.55, 0.12) : _c.setRGB(1.5, 0.2, 0.1)) : _c.setRGB(0.18, 0.03, 0.02));
    }
    indicators.setMatrixAt(i, wallMatrix(phi + 0.22 / ROOM.backR, ROOM.backR - 0.06, midY, 0.012, 0.012, 1));
    indicators.setColorAt(i++, _c.setRGB(0.9, 0.12, 0.06));
    indicators.setMatrixAt(i, wallMatrix(k * MOD_A + 0.06 / 15.36, 15.355, 0.62, 0.01, 0.01, 1));
    indicators.setColorAt(i++, _c.setRGB(1.2, 0.16, 0.08));
    indicators.setMatrixAt(i, wallMatrix(phi + (k % 2 ? 0.5 : -0.5) / ROOM.upperR, ROOM.upperR - 0.004, ROOM.upper[1] - 0.06, 0.05, 0.004, 1));
    indicators.setColorAt(i++, _c.setRGB(0.7, 0.1, 0.06));
  }
  indicators.instanceMatrix.needsUpdate = true; if (indicators.instanceColor) indicators.instanceColor.needsUpdate = true;
  indicators.computeBoundingSphere();

  return {
    panels, panelMat, pilasters, shellGeo, shellMat, plinthGeo, plinthMat, lightGeo, lightMat, indicators, indMat,
    textures: [maps.nrm, maps.orm, maps.em],
    dispose() {
      [panelGeo, pilGeo, shellGeo, plinthGeo, lightGeo, indGeo].forEach((g) => g.dispose());
      [panelMat, pilMat, shellMat, plinthMat, lightMat, indMat].forEach((m) => m.dispose());
      [maps.nrm, maps.orm, maps.em].forEach((t) => t.dispose());
      panels.dispose(); pilasters.dispose(); indicators.dispose();
    },
  };
}
