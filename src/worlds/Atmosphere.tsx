import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { stage } from '@/core/stage';
import { SUN_DIR } from './MonzaWorld';
import { createSpaceSky, createHoloGrid, spaceUniforms } from './spaceBackdrop';
import { MONZA_STYLE } from './monza/monzaStyle';
import { MAQUETTE_LIGHT, createMaquetteEnvironment } from './monza/maquetteMaterials';

const MAQ = MONZA_STYLE === 'maquette';

/** Scales the physically-based (very bright) Preetham sky to the scene exposure. */
export const SKY_EXPOSURE = 0.32;
function exposeSky(sky: Sky, k: number) {
  sky.material.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( texColor * ' + k.toFixed(3) + ', 1.0 );'); };
  sky.material.needsUpdate = true;
}

/** Builds offline PMREM environment maps (no HDR files, no network). */
function buildEnvironments(renderer: THREE.WebGLRenderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const box = (w: number, h: number, color: string, intensity: number, pos: [number, number, number], rot: [number, number, number] = [0, 0, 0]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }));
    m.position.set(...pos); m.rotation.set(...rot); return m;
  };
  // Studio: long overhead softboxes + side strips (car-paint highlights), dark surroundings
  const studio = new THREE.Scene(); studio.background = new THREE.Color('#020304');
  studio.add(box(14, 2.2, '#ffffff', 3.2, [0, 9, 0], [Math.PI / 2, 0, 0]));
  studio.add(box(14, 0.6, '#ffffff', 2.5, [0, 8, 3.5], [Math.PI / 2, 0, 0]));
  studio.add(box(14, 0.6, '#ffffff', 2.5, [0, 8, -3.5], [Math.PI / 2, 0, 0]));
  studio.add(box(0.5, 4, '#ffb3a8', 2.0, [-10, 2.5, 0], [0, Math.PI / 2, 0]));
  studio.add(box(0.5, 4, '#ffe2c4', 1.4, [10, 2.5, 0], [0, -Math.PI / 2, 0]));
  studio.add(box(30, 0.15, '#ff2a1a', 0.6, [0, 0.4, -14]));
  const studioEnv = pmrem.fromScene(studio, 0.02).texture;

  // Lab: darker, cool strips
  const lab = new THREE.Scene(); lab.background = new THREE.Color('#010203');
  lab.add(box(10, 0.4, '#ffb3a8', 1.6, [0, 7, 0], [Math.PI / 2, 0, 0]));
  for (let i = -3; i <= 3; i++) lab.add(box(0.08, 5, '#ff2a1a', 1.2, [i * 3, 2.5, -10]));
  lab.add(box(12, 0.08, '#c6a76a', 0.6, [0, 0.2, 10]));
  const labEnv = pmrem.fromScene(lab, 0.03).texture;

  // Monza: physically based sky (Preetham)
  const sky = new Sky(); sky.scale.setScalar(1000); exposeSky(sky, SKY_EXPOSURE);
  const u = sky.material.uniforms;
  u.turbidity.value = 5.5; u.rayleigh.value = 1.5; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.82;
  u.sunPosition.value.copy(SUN_DIR).multiplyScalar(1000);
  const skyScene = new THREE.Scene(); skyScene.add(sky);
  const monzaEnv = pmrem.fromScene(skyScene, 0).texture;
  pmrem.dispose();
  return { studioEnv, labEnv, monzaEnv };
}

export function Atmosphere() {
  const { gl, scene } = useThree();
  const envs = useMemo(() => buildEnvironments(gl), [gl]);
  // maquette: studio environment for the scale model (falls back to the daylight sky PMREM)
  const maqEnv = useMemo(() => (MAQ ? createMaquetteEnvironment(gl) : null), [gl]);
  useEffect(() => () => { maqEnv?.dispose(); }, [maqEnv]);
  // visible backdrop of Monza: infinite space + holographic grid (the Preetham sky above still
  // builds the environment map, so the circuit keeps its realistic daylight reflections)
  const space = useMemo(() => { spaceUniforms.uSunDir.value.copy(SUN_DIR); return createSpaceSky(gl, 20000); }, [gl]);
  const grid = useMemo(() => createHoloGrid(80000, 170), []);
  // lighter, more neutral haze than before (less washed-out terrain, far trees stay visible)
  const fogMonza = useMemo(() => new THREE.FogExp2(MAQ ? MAQUETTE_LIGHT.fogColor : '#a9b1b8', MAQ ? MAQUETTE_LIGHT.fogDensity : 0.00026), []);
  const dark = useMemo(() => new THREE.Color('#030508'), []);
  /** closing scene: black haze of the studio void (density driven by stage.v.studioDark) */
  const fogStudio = useMemo(() => new THREE.FogExp2('#020304', 0), []);
  const current = useRef<string>('');

  useEffect(() => () => { envs.studioEnv.dispose(); envs.labEnv.dispose(); envs.monzaEnv.dispose(); }, [envs]);

  useFrame(({ camera, clock }) => {
    const w = stage.worlds;
    // engine bay and integral space are dark interiors with their own lights: they share the lab environment
    const labLike = Math.max(w.lab, w.engine, w.integral);
    const dom = w.monza >= Math.max(w.studio, labLike) && w.monza > 0 ? 'monza' : labLike > w.studio ? 'lab' : 'studio';
    const monza = w.monza > 0.001;
    space.visible = monza; grid.visible = monza;
    space.position.copy(camera.position);
    grid.position.set(camera.position.x, 170, camera.position.z);
    spaceUniforms.uTime.value = clock.elapsedTime;
    spaceUniforms.uCamH.value = Math.max(0, camera.position.y - 200);
    // aerial shots: haze thins with altitude above the circuit (~195 m a.s.l.) so the layout stays legible
    const alt = Math.max(0, camera.position.y - 200);
    fogMonza.density = (MAQ ? MAQUETTE_LIGHT.fogDensity : 0.00026) * THREE.MathUtils.clamp(1 - alt / 700, 0.08, 1);
    // studio darkness (scene 16): the environment light falls off and a black haze takes the far floor — the
    // departing car disappears through light and depth, not transparency
    if (dom === 'studio') {
      const sd = THREE.MathUtils.clamp(stage.v.studioDark ?? 0, 0, 1);
      scene.environmentIntensity = 1 - 0.97 * sd;
      fogStudio.density = 0.05 * sd;
      scene.fog = sd > 0.001 ? fogStudio : null;
    }
    if (dom === current.current) return;
    current.current = dom;
    if (dom === 'monza') { scene.environment = maqEnv ?? envs.monzaEnv; scene.environmentIntensity = MAQ ? MAQUETTE_LIGHT.envIntensity : 0.6; scene.background = null; scene.fog = (MAQ && MAQUETTE_LIGHT.fogDensity <= 0) ? null : fogMonza; }
    else if (dom === 'lab') { scene.environment = envs.labEnv; scene.environmentIntensity = 1; scene.background = dark; scene.fog = null; }
    else { scene.environment = envs.studioEnv; scene.environmentIntensity = 1; scene.background = dark; scene.fog = null; }
  }, -4);

  return (<><primitive object={space} /><primitive object={grid} /></>);
}
