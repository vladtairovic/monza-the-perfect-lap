import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { VehicleRig, type RigJson } from '@/engines/vehicle/VehicleRig';
import { loadTrackLine, type TrackLine } from '@/engines/track/TrackLine';
import { loadNominalProfile, loadOptimalProfile, type MotionProfile } from '@/engines/vehicle/motion';
import type { VegetationData } from '@/engines/vegetation/Vegetation';
import type { PdfModel } from '@/engines/mathematics/pdfModel';

/** HD ground textures produced by tools/textures/upscale_ground.py (public/media/textures/ground) */
export interface GroundHDEntry { texture: THREE.Texture; repeat: [number, number]; offset: [number, number]; wrap: 'clamp' | 'repeat' }
export interface GroundHD { materials: Record<string, GroundHDEntry>; photo: THREE.Texture | null }
interface GroundManifest { materials: Record<string, { file: string; repeat: [number, number]; offset: [number, number]; wrap: 'clamp' | 'repeat' }>; detail?: { grass?: { file: string } } }

export interface Assets {
  car: VehicleRig;
  track: THREE.Group;
  line: TrackLine;
  vegetation: VegetationData;
  vegTextures: { leaf: THREE.Texture; card: THREE.Texture; bark: THREE.Texture; hedge: THREE.Texture };
  profile: MotionProfile | null;
  profileOptimal: MotionProfile | null;
  /** optional: absent when the HD ground textures were not generated (the GLB originals are kept) */
  ground: GroundHD | null;
  /** two-section model of Monza_Integrais_Triplas_Com_Integracao_Por_Partes.pdf + visual guide (science/monza/pdf_model.py) — source of the calculation scenes */
  pdf: PdfModel;
}

let assets: Assets | null = null;
export const getAssets = (): Assets => { if (!assets) throw new Error('assets not loaded'); return assets; };
export const assetsReady = () => assets !== null;

const json = <T,>(url: string): Promise<T> => fetch(url).then((r) => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json() as Promise<T>; });

export async function loadAssets(onProgress: (p: number, label: string) => void): Promise<Assets> {
  if (assets) return assets;
  // the models are packed losslessly with EXT_meshopt_compression (tools/assets/compress-models.mjs)
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const texLoader = new THREE.TextureLoader();
  const weights = { car: 14, track: 71, small: 3 };
  const prog = { car: 0, track: 0, small: 0 };
  const report = (label: string) => {
    const total = weights.car + weights.track + weights.small;
    onProgress((prog.car * weights.car + prog.track * weights.track + prog.small * weights.small) / total, label);
  };
  const gltf = (url: string, key: 'car' | 'track', label: string) => new Promise<THREE.Group>((resolve, reject) => {
    loader.load(url, (g) => { prog[key] = 1; report(label); resolve(g.scene); }, (e) => { if (e.total) { prog[key] = e.loaded / e.total; report(label); } }, reject);
  });
  const tex = (url: string, srgb = true) => new Promise<THREE.Texture>((resolve, reject) => texLoader.load(url, (t) => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; resolve(t); }, undefined, reject));

  // HD ground textures (optional). glTF convention: no vertical flip.
  const glTex = (url: string) => new Promise<THREE.Texture>((resolve, reject) => texLoader.load(url, (t) => { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; t.needsUpdate = true; resolve(t); }, undefined, reject));
  const loadGround = async (): Promise<GroundHD | null> => {
    try {
      const base = '/media/textures/ground/';
      const man = await json<GroundManifest>(base + 'manifest.json');
      const entries = await Promise.all(Object.entries(man.materials).map(async ([name, e]) => [name, { texture: await glTex(base + e.file), repeat: e.repeat, offset: e.offset, wrap: e.wrap }] as const));
      const photo = man.detail?.grass ? await glTex(base + man.detail.grass.file) : null;
      return { materials: Object.fromEntries(entries), photo };
    } catch (err) {
      console.warn('[assets] HD ground textures unavailable, keeping the GLB textures', err);
      return null;
    }
  };

  report('Ferrari SF-26 · Autodromo Nazionale Monza');
  const [carScene, rig, trackScene, line, vegetation, profile, leaf, card, bark, hedge, profileOptimal, ground, pdf] = await Promise.all([
    gltf('/models/sf26.glb', 'car', 'Carregando Ferrari SF-26'),
    json<RigJson>('/models/sf26.rig.json'),
    gltf('/models/monza.glb', 'track', 'Carregando Monza (modelo original 1:1)'),
    loadTrackLine(),
    json<VegetationData>('/data/track/vegetation.json'),
    loadNominalProfile(),
    tex('/media/textures/vegetation/leaf_branch.webp'),
    tex('/media/textures/vegetation/tree_card.webp'),
    tex('/media/textures/vegetation/bark.webp'),
    tex('/media/textures/vegetation/hedge.webp'),
    loadOptimalProfile(),
    loadGround(),
    json<PdfModel>('/data/calculations/pdf-model.json'),
  ]);
  prog.small = 1; report('Montando o estúdio');
  const car = new VehicleRig(carScene, rig);
  assets = { car, track: trackScene, line, vegetation, vegTextures: { leaf, card, bark, hedge }, profile, profileOptimal, ground, pdf };
  return assets;
}
