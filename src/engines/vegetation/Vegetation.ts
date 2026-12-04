import * as THREE from 'three';
import {
  generateArchetype, impostorGeometry, IMPOSTOR_HALF_WIDTH, IMPOSTOR_Y0, IMPOSTOR_Y1,
  type Archetype, type Species,
} from './treeGenerator';

/**
 * Vegetation engine.
 * - Positions/heights come from the ORIGINAL track vegetation (public/data/track/vegetation.json),
 *   so the forest keeps the modeller's layout while the low-quality billboards are replaced.
 * - 3 species × 2 seeds of procedural 3D trees (wood + leaf cards), instanced.
 * - Adaptive 4-tier LOD (radii scaled by quality, s = nearRadius / 420):
 *     A  d < 150·s        detailed 3D (wood + full leaves), casts shadows
 *     B  150·s – 600·s    intermediate 3D (trunk + main limbs + large leaf clusters)
 *     C  600·s – 2000 m   baked impostor (crossed cards + horizontal crown card)
 *     D  ≥ 2000 m         same impostor, grown slightly with distance and with mip-aware alpha
 *                         coverage so the forest silhouette survives up to 15 km
 *   Between tiers there is an overlap band (±12 % of the boundary) where both tiers draw with
 *   complementary 4×4 ordered (Bayer) screen-door dithering; weights are computed per frame in the
 *   shader from the instance origin's distance to the camera, so no tree ever pops or vanishes.
 * - The impostor atlas is baked once at start-up from the 3D archetypes themselves (albedo only,
 *   lit at runtime with spherical crown normals), so tier changes do not shift shape or colour.
 * - Wind: trunk sway ∝ height², leaf flutter, per-instance phase; back-lit translucency.
 */
export interface VegInstance { x: number; y: number; z: number; h: number; w: number; line?: number }
export interface VegetationData { classes: Record<string, VegInstance[]> }

interface Tree { pos: THREE.Vector3; arch: number }

export const windUniforms = {
  uTime: { value: 0 },
  uWind: { value: 1 },
  uWindSpeed: { value: 1.1 },
  uSunDirView: { value: new THREE.Vector3(0, 1, 0) },
  uTranslucency: { value: 0.45 },
};

/** camera position used for LOD weights (also in the shadow pass, where cameraPosition is the light) */
const lodUniforms = { uLodCam: { value: new THREE.Vector3(1e9, 0, 0) } };

function hash(n: number) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

const WIND_VERTEX = /* glsl */ `
#ifdef USE_INSTANCING
  vec3 iPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
#else
  vec3 iPos = vec3(0.0);
#endif
  float hgt = clamp(position.y, 0.0, 1.0);
  float ph = dot(iPos.xz, vec2(0.071, 0.113));
  float sway = sin(uTime * uWindSpeed + ph) * 0.6 + sin(uTime * uWindSpeed * 2.3 + ph * 1.7) * 0.25;
  transformed.x += sway * uWind * hgt * hgt * 0.016;
  transformed.z += cos(uTime * uWindSpeed * 0.8 + ph) * uWind * hgt * hgt * 0.011;
#ifdef VEG_LEAF
  transformed += normal * sin(uTime * 6.5 + position.x * 41.0 + position.z * 37.0 + ph) * 0.0035 * uWind;
#endif
`;

/** LOD weight + degenerate collapse of instances whose weight is 0 (never rasterised) */
const LOD_VERTEX = /* glsl */ `
  vLodD = distance((modelMatrix * vec4(iPos, 1.0)).xyz, uLodCam);
  if (smoothstep(uLod.x, uLod.y, vLodD) <= 0.0 || smoothstep(uLod.z, uLod.w, vLodD) >= 1.0) transformed = vec3(0.0);
#ifdef VEG_FAR
  {
    // spherical crown offset (view space, normalised to the crown radius) for volumetric shading
    vec3 cr = uCrown[int(aArch + 0.5)];
    vec3 offL = (position - vec3(0.0, cr.x, 0.0)) / vec3(cr.y, cr.z, cr.y);
    mat3 rotI = mat3(normalize(instanceMatrix[0].xyz), normalize(instanceMatrix[1].xyz), normalize(instanceMatrix[2].xyz));
    vFarOff = mat3(viewMatrix) * mat3(modelMatrix) * (rotI * offL);
    // tier D: grow the cards a little with distance so sub-pixel crowns keep covering pixels
    float grow = smoothstep(uFarGrow.x, uFarGrow.y, vLodD);
    transformed.xz *= 1.0 + grow * 0.55;
    transformed.y *= 1.0 + grow * 0.25;
  }
#endif
`;

const LOD_FRAGMENT = /* glsl */ `
  {
    float lodIn = smoothstep(uLod.x, uLod.y, vLodD), lodOut = smoothstep(uLod.z, uLod.w, vLodD);
    float thr = vegBayer(gl_FragCoord.xy);
    if (thr > lodIn || thr <= lodOut) discard;
  }
`;

const BAYER = /* glsl */ `
float vegBayer(vec2 p) {
  ivec2 q = ivec2(mod(p, 4.0));
  const float B[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (B[q.x + q.y * 4] + 0.5) / 16.0;
}
`;

/** alpha-test coverage preservation: mip levels average alpha down, so scale it back up per mip */
const COVERAGE = /* glsl */ `
#if defined( USE_MAP ) && defined( USE_ALPHATEST )
  {
    vec2 tsz = vec2(textureSize(map, 0));
    vec2 ddx = dFdx(vMapUv * tsz), ddy = dFdy(vMapUv * tsz);
    float mipL = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
    diffuseColor.a *= 1.0 + mipL * VEG_MIPK;
  #ifdef VEG_FAR
    diffuseColor.a *= 1.0 + smoothstep(uFarGrow.x, 8000.0, vLodD) * 0.5;
  #endif
  }
#endif
`;

interface VegShaderOpts {
  leaf?: boolean; translucent?: boolean; far?: boolean; atlas?: boolean; atlasCols?: number;
  lod: { value: THREE.Vector4 }; mipK?: number; extra?: Record<string, { value: unknown }>;
}

function injectVeg(mat: THREE.Material, o: VegShaderOpts) {
  const mipK = (o.mipK ?? 0.25).toFixed(3);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windUniforms, lodUniforms, { uLod: o.lod }, o.extra ?? {});
    const defs = `${o.leaf ? '#define VEG_LEAF\n' : ''}${o.far ? '#define VEG_FAR\n' : ''}#define VEG_MIPK ${mipK}\n`;
    const farVert = o.far ? `attribute float aArch; uniform vec3 uCrown[8]; uniform vec2 uFarGrow; varying vec3 vFarOff;\n` : '';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${defs}uniform float uTime; uniform float uWind; uniform float uWindSpeed; uniform vec3 uLodCam; uniform vec4 uLod; varying float vLodD;\n${farVert}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIND_VERTEX}\n${LOD_VERTEX}`);
    if (o.far && o.atlas) {
      shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\n#ifdef USE_MAP\n  vMapUv.x = (vMapUv.x + aArch) / ${(o.atlasCols ?? 1).toFixed(1)};\n#endif`);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${defs}uniform vec4 uLod; varying float vLodD;${o.far ? ' uniform vec2 uFarGrow; varying vec3 vFarOff;' : ''}\n${BAYER}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${LOD_FRAGMENT}`)
      .replace('#include <alphatest_fragment>', `${COVERAGE}\n#include <alphatest_fragment>`)
      // foliage is mostly diffuse: grazing-angle Fresnel specular (sun + sky) made crown edges look frosted
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
#if defined(VEG_LEAF) || defined(VEG_FAR)
  reflectedLight.directSpecular *= 0.12; reflectedLight.indirectSpecular *= 0.12;
#endif`);
    if (o.far && shader.fragmentShader.includes('#include <normal_fragment_maps>')) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float r2 = min(dot(vFarOff, vFarOff), 1.0);
          vec3 nn = normalize(vFarOff + normalize(vViewPosition) * sqrt(1.0 - r2) * 1.1);
          vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          normal = normalize(mix(nn, upV, 0.3));
        }`);
    }
    if (o.translucent && shader.fragmentShader.includes('#include <emissivemap_fragment>')) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uSunDirView; uniform float uTranslucency;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float backLit = pow(max(dot(-normalize(vViewPosition), uSunDirView), 0.0), 4.0);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.95, 0.7) * backLit * uTranslucency;`);
    }
  };
  const key = `veg2${o.leaf ? '-leaf' : '-wood'}${o.translucent ? '-t' : ''}${o.far ? '-far' : ''}${o.atlas ? `-atlas${o.atlasCols}` : ''}-k${mipK}`;
  mat.customProgramCacheKey = () => key;
}

// ---------------------------------------------------------------------------------------------
// Impostor atlas bake (once per page load): every archetype rendered orthographically, albedo
// only, from the front (XY card), the side (ZY card) and the top (horizontal crown card).
// ---------------------------------------------------------------------------------------------
const CELL = 256;
let atlasCache: { leaf: THREE.Texture; tex: THREE.DataTexture } | null = null;

function bakeImpostorAtlas(archs: Archetype[], leafTex: THREE.Texture, barkTex: THREE.Texture, leafCol: THREE.Color, woodCol: THREE.Color): THREE.DataTexture | null {
  if (atlasCache && atlasCache.leaf === leafTex) return atlasCache.tex;
  if (typeof document === 'undefined') return null;
  let r: THREE.WebGLRenderer | null = null;
  const mats: THREE.Material[] = [];
  try {
    const cols = archs.length, W = cols * CELL, H = 3 * CELL;
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false, powerPreference: 'low-power' });
    r.setPixelRatio(1); r.setSize(W, H, false); r.setClearColor(0x000000, 0); r.autoClear = false; r.clear();
    const opaque = (m: THREE.Material) => {
      m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 1.0;'); };
      mats.push(m); return m;
    };
    const lm = opaque(new THREE.MeshBasicMaterial({ map: leafTex, alphaTest: 0.34, side: THREE.DoubleSide, color: leafCol, vertexColors: true }));
    const wm = opaque(new THREE.MeshBasicMaterial({ map: barkTex, color: woodCol }));
    const scene = new THREE.Scene();
    const hw = IMPOSTOR_HALF_WIDTH, cy = (IMPOSTOR_Y0 + IMPOSTOR_Y1) / 2, hh = (IMPOSTOR_Y1 - IMPOSTOR_Y0) / 2;
    const cam = new THREE.OrthographicCamera(-hw, hw, hh, -hh, 0.01, 20);
    const views = [
      { p: [0, cy, 5], up: [0, 1, 0], at: [0, cy, 0] }, // front: screen right = +X  (XY card)
      { p: [5, cy, 0], up: [0, 1, 0], at: [0, cy, 0] }, // side: screen right = −Z  (ZY card = XY card rotated +90° about Y)
      { p: [0, 5, 0], up: [0, 0, -1], at: [0, 0, 0] },  // top: screen right = +X, screen up = −Z
    ];
    r.setScissorTest(true);
    archs.forEach((a, i) => {
      const wMesh = new THREE.Mesh(a.wood, wm), lMesh = new THREE.Mesh(a.leaves, lm);
      scene.add(wMesh, lMesh);
      views.forEach((v, row) => {
        if (row === 2) cam.top = hw, cam.bottom = -hw; else cam.top = hh, cam.bottom = -hh;
        cam.updateProjectionMatrix();
        cam.position.set(v.p[0], v.p[1], v.p[2]); cam.up.set(v.up[0], v.up[1], v.up[2]); cam.lookAt(v.at[0], v.at[1], v.at[2]);
        cam.updateMatrixWorld();
        r!.setViewport(i * CELL, row * CELL, CELL, CELL); r!.setScissor(i * CELL, row * CELL, CELL, CELL);
        r!.render(scene, cam);
      });
      scene.remove(wMesh, lMesh);
    });
    const gl = r.getContext();
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    // fill transparent texels with the cell's mean foliage colour, so mip levels do not darken edges
    let any = false;
    for (let c = 0; c < cols; c++) for (let row = 0; row < 3; row++) {
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (let y = row * CELL; y < (row + 1) * CELL; y++) for (let x = c * CELL; x < (c + 1) * CELL; x++) {
        const k = (y * W + x) * 4; if (px[k + 3] > 127) { sr += px[k]; sg += px[k + 1]; sb += px[k + 2]; n++; }
      }
      if (!n) continue;
      any = true;
      sr /= n; sg /= n; sb /= n;
      for (let y = row * CELL; y < (row + 1) * CELL; y++) for (let x = c * CELL; x < (c + 1) * CELL; x++) {
        const k = (y * W + x) * 4; if (px[k + 3] <= 127) { px[k] = sr; px[k + 1] = sg; px[k + 2] = sb; px[k + 3] = 0; } else px[k + 3] = 255;
      }
    }
    if (!any) return null;
    const tex = new THREE.DataTexture(px, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = 4;
    tex.needsUpdate = true;
    atlasCache = { leaf: leafTex, tex };
    return tex;
  } catch (e) {
    console.warn('[vegetation] impostor bake failed, using the tree-card texture', e);
    return null;
  } finally {
    for (const m of mats) m.dispose();
    if (r) { r.dispose(); r.forceContextLoss(); }
  }
}

export interface VegetationOptions {
  density: number; nearRadius: number; nearMax: number; shadows: boolean;
  /** returns true when (x, z) is on or too close to the circuit (no tree may stand there) */
  clearance?: (x: number, z: number, crownRadius: number) => boolean;
  /** geographic boundary test: when provided and it returns false, the tree is not planted */
  keep?: (x: number, z: number) => boolean;
}

const BAND = 0.12;       // overlap half-width, fraction of the boundary radius
const MARGIN = 12;       // tier-membership margin (m) > re-partition trigger distance
const MOVE_TRIGGER = 8;  // re-partition when the camera moved this far (m)

export class Vegetation {
  readonly group = new THREE.Group();
  private trees: Tree[] = [];
  private archetypes: Archetype[] = [];
  private mats!: Float32Array;   // 16 per tree
  private cols!: Float32Array;   // 3 per tree
  private aWood: THREE.InstancedMesh[] = [];
  private aLeaves: THREE.InstancedMesh[] = [];
  private bWood: THREE.InstancedMesh[] = [];
  private bLeaves: THREE.InstancedMesh[] = [];
  private far: THREE.InstancedMesh;
  private lastCam = new THREE.Vector3(1e9, 0, 0);
  private lastUpdate = -1;
  private camPos = new THREE.Vector3();
  /** tier boundaries (m) */
  readonly radii: { ab: number; bc: number; cd: number };
  readonly stats = { total: 0, near: 0, mid: 0, far: 0 };

  constructor(data: VegetationData, tex: { leaf: THREE.Texture; card: THREE.Texture; bark: THREE.Texture }, private opts: VegetationOptions) {
    this.group.name = 'Vegetation';
    this.group.userData.vegetation = this; // debugging / QA handle
    // archetypes: 3 species × 2 seeds
    const plan: [Species, number][] = [['plane', 11], ['plane', 23], ['oak', 37], ['oak', 51], ['poplar', 67], ['poplar', 79]];
    this.archetypes = plan.map(([sp, seed]) => generateArchetype(sp, seed));
    const nA = this.archetypes.length;

    const s = Math.max(0.25, opts.nearRadius / 420);
    this.radii = { ab: 150 * s, bc: 600 * s, cd: 2000 };
    const band = (R: number) => [R * (1 - BAND), R * (1 + BAND)] as const;
    const [ab0, ab1] = band(this.radii.ab), [bc0, bc1] = band(this.radii.bc), [cd0] = band(this.radii.cd);
    const lodA = { value: new THREE.Vector4(-2, -1, ab0, ab1) };
    const lodB = { value: new THREE.Vector4(ab0, ab1, bc0, bc1) };
    const lodF = { value: new THREE.Vector4(bc0, bc1, 1e9, 2e9) };

    // ---- materials (all created here: MonzaWorld chains its reveal shader onto each of them) ----
    tex.bark.wrapS = tex.bark.wrapT = THREE.RepeatWrapping;
    const woodColor = new THREE.Color('#a89d93');
    // > 1 on purpose: the leaf texture is very dark (mean sRGB ≈ 50/70/45); real foliage albedo is ≈ 2× that
    const leafColor = new THREE.Color(1.36, 1.56, 1.1); // bright but not washed out against the sun
    const woodMat = (lod: { value: THREE.Vector4 }) => {
      const m = new THREE.MeshStandardMaterial({ map: tex.bark, color: woodColor, roughness: 0.95, metalness: 0 });
      injectVeg(m, { lod }); return m;
    };
    const leafMat = (lod: { value: THREE.Vector4 }) => {
      const m = new THREE.MeshStandardMaterial({ map: tex.leaf, alphaTest: 0.34, side: THREE.DoubleSide, roughness: 0.75, metalness: 0, color: leafColor, vertexColors: true });
      injectVeg(m, { lod, leaf: true, translucent: true }); return m;
    };
    const woodA = woodMat(lodA), woodB = woodMat(lodB);
    const leafA = leafMat(lodA), leafB = leafMat(lodB);
    const woodDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    injectVeg(woodDepth, { lod: lodA });
    const leafDepth = new THREE.MeshDepthMaterial({ map: tex.leaf, alphaTest: 0.34, depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    injectVeg(leafDepth, { lod: lodA, leaf: true });

    const atlas = bakeImpostorAtlas(this.archetypes, tex.leaf, tex.bark, leafColor, woodColor);
    const cardMat = new THREE.MeshStandardMaterial({
      map: atlas ?? tex.card, alphaTest: atlas ? 0.42 : 0.38, side: THREE.DoubleSide, roughness: 0.8, metalness: 0,
      color: atlas ? new THREE.Color(1, 1, 1) : new THREE.Color('#c2d0a0'),
    });
    const crowns = Array.from({ length: 8 }, (_, i) => {
      const a = this.archetypes[Math.min(i, nA - 1)];
      return new THREE.Vector3(a.crownCentre, a.crownRadius[0] + 0.07, a.crownRadius[1] + 0.07);
    });
    injectVeg(cardMat, {
      lod: lodF, far: true, translucent: true, atlas: !!atlas, atlasCols: nA, mipK: 0.3,
      extra: { uCrown: { value: crowns }, uFarGrow: { value: new THREE.Vector2(cd0, 15000) } },
    });

    // ---- instances from the original layout ----
    const speciesFor = (cls: string, i: number): Species => (cls === 'poplar' ? 'poplar' : cls === 'broadleaf' ? 'plane' : hash(i) < 0.5 ? 'oak' : hash(i + 7) < 0.75 ? 'plane' : 'poplar');
    const matList: number[] = [];
    const colList: number[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), lean = new THREE.Quaternion(), axis = new THREE.Vector3(), c = new THREE.Color();
    let idx = 0;
    for (const [cls, list] of Object.entries(data.classes)) {
      // the original tree-line cards are long strips; sampled as trees they produced rows that
      // crossed the circuit and the map — they are not planted at all
      if (cls === 'treeline') { idx += list.length; continue; }
      for (const t of list) {
        idx++;
        if (hash(idx * 3.1) > opts.density && cls !== 'broadleaf') continue;
        if (t.h < 4) continue;
        if (opts.keep && !opts.keep(t.x, t.z)) continue;
        if (opts.clearance?.(t.x, t.z, Math.min(t.w, t.h * 0.45) / 2)) continue;
        const species = speciesFor(cls, idx);
        const archIdx = this.archetypes.findIndex((a, k) => a.species === species && (k % 2 === Math.floor(hash(idx * 5.7) * 2)));
        const arch = archIdx >= 0 ? archIdx : this.archetypes.findIndex((a) => a.species === species);
        // size / width / orientation variation
        const h = t.h * (0.85 + hash(idx * 1.3) * 0.35);
        const aspect = this.archetypes[arch].aspect;
        const wVar = 0.88 + hash(idx * 7.7) * 0.3;
        const wScale = (Math.max(h * aspect * 0.8, Math.min(t.w, h * aspect * 1.25)) / aspect) * wVar;
        axis.set(hash(idx * 3.7) - 0.5, 0, hash(idx * 4.9) - 0.5).normalize();
        lean.setFromAxisAngle(axis, hash(idx * 6.6) * 0.045);
        q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, hash(idx * 9.1) * Math.PI * 2).premultiply(lean);
        m.compose(new THREE.Vector3(t.x, t.y - 0.2, t.z), q, new THREE.Vector3(wScale, h, wScale));
        matList.push(...m.elements);
        // tonal variation: hue / saturation / lightness per tree (moderate saturation, bright)
        let hue = 0.225 + (hash(idx * 2.9) - 0.5) * 0.11;
        let sat = 0.2 + hash(idx * 4.3) * 0.24;
        let lig = 0.66 + hash(idx * 6.1) * 0.2;
        const odd = hash(idx * 8.7);
        if (odd < 0.08) { hue = 0.15 + hash(idx * 1.9) * 0.03; sat = 0.38; lig = 0.76; }      // yellowish
        else if (odd > 0.93) { hue = 0.3; sat = 0.16; lig = 0.6; }                           // dark blue-green
        if (species === 'poplar') { hue += 0.015; lig -= 0.03; }
        c.setHSL(hue, sat, 0.5);
        // normalise to unit luminance so the tint never darkens the crown; brightness varies ±15 %
        const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
        c.multiplyScalar((0.85 + (lig - 0.6) * 1.15) / Math.max(lum, 1e-3));
        colList.push(c.r, c.g, c.b);
        this.trees.push({ pos: new THREE.Vector3(t.x, t.y, t.z), arch });
      }
    }
    const N = this.trees.length;
    this.stats.total = N;
    this.mats = new Float32Array(matList);
    this.cols = new Float32Array(colList);
    const perArch = new Array(nA).fill(0);
    for (const t of this.trees) perArch[t.arch]++;

    // ---- tier A / B instanced meshes (wood and leaves of a tier share one matrix buffer) ----
    const white = new THREE.Color(1, 1, 1);
    this.archetypes.forEach((a, k) => {
      const capA = Math.max(1, Math.min(perArch[k], opts.nearMax));
      const capB = Math.max(1, perArch[k]);
      const aw = new THREE.InstancedMesh(a.wood, woodA, capA);
      const al = new THREE.InstancedMesh(a.leaves, leafA, capA);
      al.instanceMatrix = aw.instanceMatrix;
      aw.customDepthMaterial = woodDepth; al.customDepthMaterial = leafDepth;
      const bw = new THREE.InstancedMesh(a.woodLite, woodB, capB);
      const bl = new THREE.InstancedMesh(a.leavesLite, leafB, capB);
      bl.instanceMatrix = bw.instanceMatrix;
      al.setColorAt(0, white); bl.setColorAt(0, white);
      for (const im of [aw, al, bw, bl]) {
        im.count = 0; im.frustumCulled = false; im.receiveShadow = true;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(im);
      }
      aw.castShadow = al.castShadow = opts.shadows; bw.castShadow = bl.castShadow = false;
      this.aWood.push(aw); this.aLeaves.push(al); this.bWood.push(bw); this.bLeaves.push(bl);
    });

    // ---- tiers C + D: one static impostor InstancedMesh with every tree (never re-uploaded) ----
    const fg = impostorGeometry(!!atlas);
    const archAttr = new Float32Array(Math.max(1, N));
    this.trees.forEach((t, i) => { archAttr[i] = t.arch; });
    fg.setAttribute('aArch', new THREE.InstancedBufferAttribute(archAttr, 1));
    this.far = new THREE.InstancedMesh(fg, cardMat, Math.max(1, N));
    (this.far.instanceMatrix.array as Float32Array).set(this.mats);
    this.far.setColorAt(0, white);
    (this.far.instanceColor!.array as Float32Array).set(this.cols);
    this.far.count = N; this.far.frustumCulled = false; this.far.receiveShadow = false; this.far.castShadow = false;
    this.group.add(this.far);
  }

  /** tier re-partition when the camera moved enough; wind / LOD camera every frame */
  update(camera: THREE.Camera, time: number, sunDirWorld: THREE.Vector3) {
    windUniforms.uTime.value = time;
    windUniforms.uSunDirView.value.copy(sunDirWorld).transformDirection(camera.matrixWorldInverse);
    const cp = camera.getWorldPosition(this.camPos);
    // shader weights and membership both use this position, so they always agree
    lodUniforms.uLodCam.value.copy(cp);
    if (cp.distanceToSquared(this.lastCam) < MOVE_TRIGGER * MOVE_TRIGGER && time - this.lastUpdate < 1.5) return;
    this.lastCam.copy(cp); this.lastUpdate = time;

    const { ab, bc } = this.radii;
    const aOuter = (ab * (1 + BAND) + MARGIN) ** 2;
    const bInner = Math.max(0, ab * (1 - BAND) - MARGIN) ** 2;
    const bOuter = (bc * (1 + BAND) + MARGIN) ** 2;
    const farInner = Math.max(0, bc * (1 - BAND)) ** 2;
    const nA = this.archetypes.length;
    const candA: number[] = [];
    const dist: number[] = new Array(this.trees.length);
    const countB = new Array(nA).fill(0);
    let farN = 0;
    const B = this.bWood.map((w) => w.instanceMatrix.array as Float32Array);
    const BC = this.bLeaves.map((l) => l.instanceColor!.array as Float32Array);
    const pushB = (i: number) => {
      const a = this.trees[i].arch, k = countB[a]++;
      B[a].set(this.mats.subarray(i * 16, i * 16 + 16), k * 16);
      BC[a].set(this.cols.subarray(i * 3, i * 3 + 3), k * 3);
    };
    for (let i = 0; i < this.trees.length; i++) {
      const d2 = this.trees[i].pos.distanceToSquared(cp);
      dist[i] = d2;
      if (d2 > farInner) farN++;
      if (d2 >= bOuter) continue;
      if (d2 < aOuter) candA.push(i);
      if (d2 > bInner) pushB(i);
    }
    // nearest trees get the detailed slots; overflow beyond the per-archetype cap falls back to B
    candA.sort((x, y) => dist[x] - dist[y]);
    const countA = new Array(nA).fill(0);
    for (const i of candA) {
      const a = this.trees[i].arch;
      const cap = this.aWood[a].instanceMatrix.count;
      if (countA[a] >= cap) { if (dist[i] <= bInner) pushB(i); continue; }
      const k = countA[a]++;
      (this.aWood[a].instanceMatrix.array as Float32Array).set(this.mats.subarray(i * 16, i * 16 + 16), k * 16);
      (this.aLeaves[a].instanceColor!.array as Float32Array).set(this.cols.subarray(i * 3, i * 3 + 3), k * 3);
    }
    let nearN = 0, midN = 0;
    for (let a = 0; a < nA; a++) {
      const tiers: [THREE.InstancedMesh, THREE.InstancedMesh, number][] = [[this.aWood[a], this.aLeaves[a], countA[a]], [this.bWood[a], this.bLeaves[a], countB[a]]];
      for (const [w, l, n] of tiers) {
        w.count = l.count = n;
        const im = w.instanceMatrix, ic = l.instanceColor!;
        im.clearUpdateRanges(); im.addUpdateRange(0, Math.max(1, n) * 16); im.needsUpdate = true;
        ic.clearUpdateRanges(); ic.addUpdateRange(0, Math.max(1, n) * 3); ic.needsUpdate = true;
      }
      nearN += countA[a]; midN += countB[a];
    }
    this.stats.near = nearN; this.stats.mid = midN; this.stats.far = farN;
  }

  setShadows(on: boolean) { for (const im of [...this.aWood, ...this.aLeaves]) im.castShadow = on; }
}
