import * as THREE from 'three';
import { MAQUETTE, type MaterialRole } from './monzaStyle';
import { applyMaqShader, maqUniforms, type MaqKind, type MaqUniforms } from './maqLookShaders';

/**
 * Maquette look-development for the supplied Monza materials: a technical scale model / digital twin.
 * convertMaterial() receives each original material once (shared materials are cached by the caller) and
 * returns a NEW built-in material (MeshStandard, MeshPhysical only for the clear-coated asphalt) that keeps the
 * original UV layout / maps where they carry useful structure (zone masks, kerb pattern, line alpha, relief) and
 * replaces photographic colour with a designed palette. The caller then applies injectReveal(): the shaders
 * (maqLookShaders.ts) are onBeforeCompile patches with a prefixed program key, so the reveal chains on top.
 *
 * Palette: dark brushed metal base, smoked graphite run-offs, graphite clear-coated asphalt, satin titanium
 * architecture, smoked glass and translucent smoked fence panels; scarlet (#FF2A1A family) integrated light
 * lines are the only saturated accent besides the kerbs.
 */

const lin = (hex: string) => new THREE.Color(hex); // sRGB hex → linear working space
/** holographic scarlet of the presentation, same convention as the reveal / frontier shaders (linear) */
const SCARLET = new THREE.Color().setRGB(1.0, 0.165, 0.1);
const glow = (c: THREE.Color, k: number) => c.clone().multiplyScalar(k);

interface Spec {
  kind: MaqKind;
  physical?: boolean;
  keepMap?: boolean;
  keepNormal?: number;          // normalScale of the original normal map (0 = drop it)
  defines?: Record<string, string>;
  transparent?: boolean;
  alphaTest?: number;
  depthBias?: number;           // logarithmic-depth pull towards the camera (decals)
  bump?: boolean;
  set: (u: MaqUniforms) => void;
  tune?: (m: THREE.MeshStandardMaterial) => void;
}

function build(src: THREE.MeshStandardMaterial, spec: Spec): THREE.MeshStandardMaterial {
  const m = spec.physical ? new THREE.MeshPhysicalMaterial() : new THREE.MeshStandardMaterial();
  m.name = src.name;
  m.side = src.side;
  m.color.set(0xffffff);
  if (spec.keepMap && src.map) { m.map = src.map; m.map.anisotropy = 16; }
  if (spec.keepNormal && src.normalMap) { m.normalMap = src.normalMap; m.normalMap.anisotropy = 16; m.normalScale.setScalar(spec.keepNormal); }
  if (spec.transparent) {
    m.transparent = true; m.depthWrite = false;
    m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4;
  }
  if (spec.alphaTest) { m.alphaTest = spec.alphaTest; m.transparent = false; }
  const defines: Record<string, string> = { ...(spec.defines ?? {}) };
  if (spec.bump) defines.MAQ_BUMP = '';
  if (spec.depthBias) defines.MAQ_DEPTH_BIAS = spec.depthBias.toFixed(7);
  const u = maqUniforms();
  u.uMaqKeep.value = MAQUETTE.keep;
  spec.set(u);
  spec.tune?.(m);
  applyMaqShader(m, spec.kind, u, defines);
  return m;
}

// ---------- palette (linear) ----------
const P = {
  field: lin('#3a3e45'), runoff: lin('#26292e'), outer: lin('#24272c'), hair: lin('#2a2e35'),
  gravelBg: lin('#2a2827'), gravelDot: lin('#4a4641'),
  asphalt: lin('#18191c'), paint: lin('#d9d8d3'),
  pit: lin('#3d4046'), pitPaint: lin('#cfd0cc'),
  kerbRed: lin('#a8180f'), kerbWhite: lin('#c3c6ca'), kerbDark: lin('#2a2d32'),
  line: lin('#e9e7e2'), groove: lin('#0b0c0e'),
  wall: lin('#8a8e94'), roof: lin('#999da3'), stand: lin('#8e939a'), standTop: lin('#a7abb1'),
  detail: lin('#2b2f35'), steel: lin('#5b6068'), concrete: lin('#5c5f64'), concreteTop: lin('#6c6f74'), tyre: lin('#1c1d20'),
  fence: lin('#0c0f14'), glass: lin('#0a0d11'),
};
const COOL = new THREE.Color().setRGB(0.78, 0.86, 1.0);

function specFor(name: string, role: MaterialRole): Spec | null {
  switch (role) {
    case 'base-field':
      return { kind: 'ground', keepMap: true, bump: true, defines: { MAQ_FIELD: '' }, set: (u) => {
        u.uMaqA.value.copy(P.field); u.uMaqB.value.copy(P.runoff); u.uMaqC.value.copy(P.hair);
        u.uMaqP.value.set(0.35, 0.64, 0, 0.56); u.uMaqGlow.value.copy(glow(SCARLET, 1.4)); u.uMaqEnv.value.set(0.65, 1, 0.15);
      } };
    case 'base-outer': // satellite terrain: infield interior (region, R = 0) + the margin outside the circuit (frame)
      return { kind: 'ground', bump: true, defines: { MAQ_OUTER: '' }, set: (u) => {
        u.uMaqA.value.copy(P.field); u.uMaqB.value.copy(P.outer); u.uMaqC.value.copy(P.hair);
        u.uMaqP.value.set(0.35, 0.64, 0, 0.6); u.uMaqGlow.value.copy(glow(SCARLET, 1.4)); u.uMaqEnv.value.set(0.65, 1, 0.15);
      } };
    case 'base-gravel':
      return { kind: 'ground', bump: true, defines: { MAQ_GRAVEL: '' }, set: (u) => {
        u.uMaqA.value.copy(P.gravelBg); u.uMaqB.value.copy(P.gravelDot); u.uMaqC.value.copy(P.hair);
        u.uMaqP.value.set(0.2, 0.7, 0, 0); u.uMaqGlow.value.copy(glow(SCARLET, 1.4)); u.uMaqEnv.value.set(0.65, 1, 0.15);
      } };
    case 'asphalt':
      return { kind: 'asphalt', physical: true, keepMap: true, bump: true, set: (u) => {
        u.uMaqA.value.copy(P.asphalt); u.uMaqB.value.copy(P.paint);
        u.uMaqP.value.set(0, 0.5, 0, 0); u.uMaqQ.value.set(/apsh-shader2/i.test(name) ? 1 : 0, 0, 0, 0); u.uMaqEnv.value.set(0.65, 1, 0.12);
      }, tune: (m) => { const p = m as THREE.MeshPhysicalMaterial; p.clearcoat = 0.32; p.clearcoatRoughness = 0.3; } };
    case 'pitlane':
      return { kind: 'pitlane', keepMap: true, bump: true, set: (u) => {
        u.uMaqA.value.copy(P.pit); u.uMaqB.value.copy(P.pitPaint);
        u.uMaqP.value.set(0.2, 0.6, 0, 0); u.uMaqGlow.value.copy(glow(SCARLET, 1.8)); u.uMaqEnv.value.set(0.8, 1, 0.4);
      } };
    case 'kerb':
      return { kind: 'kerb', keepMap: true, depthBias: 0.000002, set: (u) => {
        u.uMaqA.value.copy(P.kerbRed); u.uMaqB.value.copy(P.kerbWhite); u.uMaqC.value.copy(P.kerbDark);
        u.uMaqP.value.set(0.3, 0.42, 0, 0); u.uMaqQ.value.set(0.45, 0.1, 0, 0); u.uMaqGlow.value.copy(glow(SCARLET, 0.06)); u.uMaqEnv.value.set(0.7, 1, 0.35);
      } };
    case 'line':
      return { kind: 'line', keepMap: true, transparent: true, depthBias: 0.000004, set: (u) => {
        u.uMaqA.value.copy(P.line); u.uMaqP.value.set(0, 0.4, 0, 0); u.uMaqGlow.value.setRGB(0.3, 0.3, 0.29); u.uMaqEnv.value.set(1, 1, 1);
      } };
    case 'groove':
      return { kind: 'groove', keepMap: true, transparent: true, depthBias: 0.000003, set: (u) => {
        u.uMaqA.value.copy(P.groove); u.uMaqP.value.set(0, 0.16, 0.6, 0); u.uMaqEnv.value.set(1.2, 1, 1);
      } };
    case 'structure':
      return { kind: 'solid', keepMap: true, keepNormal: 0.5, set: (u) => {
        u.uMaqA.value.copy(P.wall); u.uMaqB.value.copy(P.roof);
        u.uMaqP.value.set(0.3, 0.55, 0.35, 3.4); u.uMaqQ.value.set(0.6, 0, 0, 0); u.uMaqEnv.value.set(0.6, 1, 0.5);
      } };
    case 'stand':
      return { kind: 'solid', keepMap: true, keepNormal: 0.5, set: (u) => {
        u.uMaqA.value.copy(P.stand); u.uMaqB.value.copy(P.standTop);
        u.uMaqP.value.set(0.3, 0.58, 0.45, 0); u.uMaqQ.value.set(0.6, 0, 0, 0); u.uMaqEnv.value.set(0.6, 1, 0.5);
      } };
    case 'stand-detail':
      return { kind: 'solid', keepMap: true, alphaTest: 0.5, set: (u) => {
        u.uMaqA.value.copy(P.detail); u.uMaqB.value.copy(P.detail);
        u.uMaqP.value.set(0.7, 0.38, 0, 0); u.uMaqQ.value.set(0.38, 0, 0, 0); u.uMaqEnv.value.set(1, 1, 1);
      }, tune: (m) => { m.side = THREE.DoubleSide; } };
    case 'barrier': {
      const tyres = /^tyres/i.test(name), walls = /^wall/i.test(name);
      return { kind: 'solid', keepMap: true, keepNormal: 0.6, set: (u) => {
        if (tyres) { u.uMaqA.value.copy(P.tyre); u.uMaqB.value.copy(P.tyre); u.uMaqP.value.set(0, 0.72, 0.3, 0); u.uMaqQ.value.set(0.72, 0, 0, 0); }
        else if (walls) { u.uMaqA.value.copy(P.concrete); u.uMaqB.value.copy(P.concreteTop); u.uMaqP.value.set(0.15, 0.62, 0.3, 0); u.uMaqQ.value.set(0.5, 0, 0, 0); }
        else { u.uMaqA.value.copy(P.steel); u.uMaqB.value.copy(P.steel); u.uMaqP.value.set(0.85, 0.34, 0.3, 0); u.uMaqQ.value.set(0.34, 0, 0, 0); }
        u.uMaqEnv.value.set(1, 1, 1);
      } };
    }
    case 'fence':
      return { kind: 'fence', keepMap: true, transparent: true, set: (u) => {
        u.uMaqA.value.copy(P.fence); u.uMaqP.value.set(0.2, 0.18, 0, 0); u.uMaqQ.value.set(0.08, 0.42, 0.5, 0); u.uMaqEnv.value.set(0.4, 1, 1);
      }, tune: (m) => { m.side = THREE.DoubleSide; m.polygonOffset = false; } };
    case 'glass':
      return { kind: 'glass', set: (u) => {
        // less mirror-like (no softbox blow-out at car level) and a cool, dim interior glow (no beige patches)
        u.uMaqA.value.copy(P.glass); u.uMaqP.value.set(0.1, 0.17, 0, 0); u.uMaqGlow.value.copy(glow(COOL, 0.07)); u.uMaqEnv.value.set(0.6, 1, 1);
      } };
    default:
      return null;
  }
}

export function convertMaterial(m: THREE.MeshStandardMaterial, role: MaterialRole): THREE.Material {
  // decal strips between grass and track (ragged edges) and the baked shadow: not part of a clean maquette
  if (role === 'hide' || role === 'base-edge') { m.visible = false; return m; }
  const spec = specFor(m.name || '', role);
  return spec ? build(m, spec) : m;
}

/** Lighting / environment of the Monza world in maquette style (values read by MonzaWorld and Atmosphere). */
export const MAQUETTE_LIGHT = {
  sunColor: '#f2efe9', sunIntensity: 1.5,
  hemiSky: '#7d8794', hemiGround: '#151314', hemiIntensity: 0.4,
  envIntensity: 1.0,
  /** FogExp2 density at ground level (0 = no fog): a faint dark depth haze, thinned with altitude by Atmosphere */
  fogDensity: 0.00009, fogColor: '#07090c',
};

/**
 * Studio environment for the maquette (PMREM, built offline, no files): dark surroundings with a faint cool
 * horizon band, one broad overhead softbox plus three linear strip lights (satin and clear-coat highlights),
 * a warm key panel on the sun side, a cool fill opposite, and thin scarlet strips just above the horizon
 * (red glints on rails, glass and the clear-coated asphalt at grazing angles).
 */
export function createMaquetteEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture | null {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const geos: THREE.BufferGeometry[] = [], mats: THREE.Material[] = [];

  // dome (linear vertex colours)
  const dome = new THREE.SphereGeometry(60, 64, 32); geos.push(dome);
  const pos = dome.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 60;
    const band = Math.exp(-((y - 0.03) ** 2) / 0.004);
    const sky = y > 0 ? 0.014 + 0.01 * y : 0.004 + 0.01 * Math.max(0, 1 + y * 8);
    col[i * 3] = sky + 0.022 * band; col[i * 3 + 1] = sky + 0.025 * band; col[i * 3 + 2] = sky * 1.15 + 0.03 * band;
  }
  dome.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }); mats.push(domeMat);
  scene.add(new THREE.Mesh(dome, domeMat));

  const plane = new THREE.PlaneGeometry(1, 1); geos.push(plane);
  const panel = (w: number, h: number, color: THREE.Color, k: number, p: THREE.Vector3, look?: THREE.Vector3, rotX?: number, yaw = 0) => {
    const mat = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(k), side: THREE.DoubleSide }); mats.push(mat);
    const mesh = new THREE.Mesh(plane, mat);
    mesh.scale.set(w, h, 1); mesh.position.copy(p);
    if (look) mesh.lookAt(look);
    else mesh.rotation.set(rotX ?? -Math.PI / 2, yaw, 0, 'YXZ'); // lie flat, then yaw about world Y
    scene.add(mesh);
  };
  const white = new THREE.Color(1, 1, 1);
  // overhead: broad softbox + linear strips
  panel(40, 40, white, 0.5, new THREE.Vector3(0, 28, 0));
  for (let i = -1; i <= 1; i++) panel(1.3, 50, white, 2.4, new THREE.Vector3(i * 9, 25, 0), undefined, -Math.PI / 2, 0.45);
  // key (sun side, warm) and fill (cool)
  const sun = new THREE.Vector3(-0.524, 0.407, 0.748).normalize();
  panel(22, 12, new THREE.Color(1.0, 0.9, 0.78), 1.0, sun.clone().multiplyScalar(42), new THREE.Vector3(0, 0, 0));
  panel(24, 8, new THREE.Color(0.72, 0.8, 1.0), 0.3, sun.clone().set(-sun.x, 0.25, -sun.z).normalize().multiplyScalar(42), new THREE.Vector3(0, 0, 0));
  // thin scarlet strips just above the horizon
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.26;
    const p = new THREE.Vector3(Math.cos(a) * 46, 2.2 + (k % 2) * 2.4, Math.sin(a) * 46);
    panel(18, 0.32, SCARLET, 2.2, p, new THREE.Vector3(0, p.y, 0));
  }
  const tex = pmrem.fromScene(scene, 0.035).texture;
  pmrem.dispose();
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
  return tex;
}
