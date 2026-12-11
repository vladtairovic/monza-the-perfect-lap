import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import '@/core/shadowFix';
import { usePresentation } from '@/core/store';
import { QUALITY } from '@/core/quality';
import { loadAssets } from '@/core/assets';
import { prewarmProcedural } from '@/core/prewarm';
import { studioMarble } from '@/worlds/marble';
import { createFloor } from '@/worlds/lab/roomMaterials';
import { createPedestal } from '@/worlds/lab/platformMaterials';
import { stage } from '@/core/stage';
import { SceneHost, OverlayHost } from '@/core/SceneHost';
import { Atmosphere } from '@/worlds/Atmosphere';
import { StudioWorld } from '@/worlds/StudioWorld';
import { MonzaWorld } from '@/worlds/MonzaWorld';
import { LabWorld } from '@/worlds/LabWorld';
import { EngineWorld } from '@/worlds/EngineWorld';
import { IntegralWorld } from '@/worlds/IntegralWorld';
import { Car } from '@/worlds/Car';
import { CameraController } from '@/worlds/CameraController';
import { CinematicLayer, ControlMenu, HUD, LoaderGate, MusicVolume, Notes, useKeyboard } from '@/components/interface/Presenter';

/**
 * Renderer settings follow the quality profile. There is no post-processing chain (no bloom, aberration,
 * vignette, grain or depth of field): every scene renders straight to the canvas with AgX tone mapping and
 * the canvas's native multisample antialiasing, at one or more render pixels per CSS pixel (never blurry).
 */
function RendererSettings() {
  const { gl } = useThree();
  const quality = usePresentation((s) => s.quality);
  useEffect(() => {
    const q = QUALITY[quality];
    gl.toneMapping = THREE.AgXToneMapping;
    gl.toneMappingExposure = 1;
    gl.shadowMap.enabled = q.shadows;
    gl.shadowMap.type = THREE.PCFShadowMap;
  }, [gl, quality]);
  return null;
}

/**
 * Adaptive resolution: if the 3D cannot hold the frame rate, its pixel density drops one step (never below
 * 1×) and climbs back to the quality profile's maximum once there is headroom again. Only the WebGL
 * canvas changes: titles, boxes and formulas are HTML and stay sharp. Long frames (tab in the background,
 * loading, scene builds) are ignored so a hitch never lowers the resolution by itself.
 */
function AdaptiveResolution() {
  const setDpr = useThree((s) => s.setDpr);
  const quality = usePresentation((s) => s.quality);
  const win = useMemo(() => ({ t: 0, n: 0, good: 0 }), []);
  const dpr = useRef(0);
  useEffect(() => {
    const [, hi] = QUALITY[quality].dpr;
    dpr.current = Math.max(1, Math.min(hi, window.devicePixelRatio || 1));
    win.t = 0; win.n = 0; win.good = 0;
  }, [quality, win]);
  useFrame((_, dt) => {
    if (dt > 0.25 || document.visibilityState !== 'visible') return;
    win.t += dt; win.n++;
    if (win.t < 2) return;
    const fps = win.n / win.t; win.t = 0; win.n = 0;
    const [lo, hi] = QUALITY[quality].dpr;
    const max = Math.max(1, Math.min(hi, window.devicePixelRatio || 1)), min = Math.max(1, lo);
    if (fps < 45 && dpr.current > min + 1e-3) { dpr.current = Math.max(min, dpr.current - 0.25); win.good = 0; setDpr(dpr.current); }
    else if (fps > 58 && dpr.current < max - 1e-3) { if (++win.good >= 2) { dpr.current = Math.min(max, dpr.current + 0.25); win.good = 0; setDpr(dpr.current); } }
    else win.good = 0;
  });
  return null;
}

/** Compiles every world's shaders once before the show starts (no hitches on first reveal). */
function ShaderWarmup() {
  const { gl, scene, camera } = useThree();
  const setLoaded = usePresentation((s) => s.setLoaded);
  const setLoad = usePresentation((s) => s.setLoad);
  useEffect(() => {
    let cancelled = false;
    setLoad(0.97, 'Compilando shaders');
    const saved = { ...stage.worlds };
    stage.worlds.studio = stage.worlds.monza = stage.worlds.lab = stage.worlds.engine = stage.worlds.integral = 1;
    const hidden: THREE.Object3D[] = [];
    scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    const done = () => { hidden.forEach((o) => (o.visible = false)); Object.assign(stage.worlds, saved); if (!cancelled) setLoaded(); };
    requestAnimationFrame(() => {
      gl.compileAsync(scene, camera).then(done).catch(done);
    });
    return () => { cancelled = true; };
  }, [gl, scene, camera, setLoaded, setLoad]);
  return null;
}

export default function App() {
  const quality = usePresentation((s) => s.quality);
  const setLoad = usePresentation((s) => s.setLoad);
  const [assetsOk, setAssetsOk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useKeyboard();

  useEffect(() => {
    loadAssets((p, label) => setLoad(p * 0.95, label))
      .then(() => setAssetsOk(true))
      .catch((e) => { console.error(e); setError(String(e?.message ?? e)); });
    // the requests above are already in flight: build the procedural textures meanwhile (core/prewarm.ts)
    void prewarmProcedural([studioMarble, createFloor, createPedestal]);
  }, [setLoad]);

  const q = QUALITY[quality];
  return (
    <div className="app">
      <Canvas
        dpr={q.dpr}
        shadows
        gl={{ antialias: true, powerPreference: 'high-performance', logarithmicDepthBuffer: true, stencil: false }}
        camera={{ fov: 35, near: 0.05, far: 30000, position: [0, 2, 8] }}
        onCreated={(state) => {
          state.gl.outputColorSpace = THREE.SRGBColorSpace;
          if (import.meta.env.DEV) { const h = (window as unknown as { __monza?: { r3f: unknown } }).__monza; if (h) h.r3f = { get: () => state }; }
        }}
      >
        <RendererSettings />
        <AdaptiveResolution />
        {assetsOk && (
          <>
            <Atmosphere />
            <StudioWorld />
            <MonzaWorld />
            <LabWorld />
            <EngineWorld />
            <IntegralWorld />
            <Car />
            <SceneHost />
            <CameraController />
            <ShaderWarmup />
          </>
        )}
      </Canvas>
      <OverlayHost />
      <CinematicLayer />
      <HUD />
      <MusicVolume />
      <Notes />
      <ControlMenu />
      <LoaderGate />
      {error && <div className="load-error t-mono">Falha ao carregar recursos: {error}</div>}
    </div>
  );
}
