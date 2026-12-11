import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { VehicleRig, type RigJson } from '@/engines/vehicle/VehicleRig';
import { loadTrackLine, type TrackLine } from '@/engines/track/TrackLine';
import { loadNominalProfile, loadOptimalProfile, type MotionProfile } from '@/engines/vehicle/motion';
import type { PdfModel } from '@/engines/mathematics/pdfModel';

export interface Assets {
  car: VehicleRig;
  track: THREE.Group;
  line: TrackLine;
  profile: MotionProfile | null;
  profileOptimal: MotionProfile | null;
  /** two-section model of Monza_Integrais_Triplas_Maxima_Simplificacao.pdf + visual guide (science/monza/pdf_model.py) — source of the calculation scenes */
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
  const weights = { car: 14, track: 71, small: 3 };
  const prog = { car: 0, track: 0, small: 0 };
  const report = (label: string) => {
    const total = weights.car + weights.track + weights.small;
    onProgress((prog.car * weights.car + prog.track * weights.track + prog.small * weights.small) / total, label);
  };
  const gltf = (url: string, key: 'car' | 'track', label: string) => new Promise<THREE.Group>((resolve, reject) => {
    loader.load(url, (g) => { prog[key] = 1; report(label); resolve(g.scene); }, (e) => { if (e.total) { prog[key] = e.loaded / e.total; report(label); } }, reject);
  });

  report('Ferrari SF-26 · Autodromo Nazionale Monza');
  const [carScene, rig, trackScene, line, profile, profileOptimal, pdf] = await Promise.all([
    gltf('/models/sf26.glb', 'car', 'Carregando Ferrari SF-26'),
    json<RigJson>('/models/sf26.rig.json'),
    gltf('/models/monza.glb', 'track', 'Carregando Monza (modelo original 1:1)'),
    loadTrackLine(),
    loadNominalProfile(),
    loadOptimalProfile(),
    json<PdfModel>('/data/calculations/pdf-model.json'),
  ]);
  prog.small = 1; report('Montando o estúdio');
  const car = new VehicleRig(carScene, rig);
  assets = { car, track: trackScene, line, profile, profileOptimal, pdf };
  return assets;
}
