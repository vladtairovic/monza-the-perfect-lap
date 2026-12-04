import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { EffectComposer, Bloom, Vignette, Noise, ChromaticAberration, DepthOfField, ToneMapping, SMAA } from '@react-three/postprocessing';
import { BlendFunction, ToneMappingMode, type BloomEffect, type ChromaticAberrationEffect, type VignetteEffect, type NoiseEffect, type DepthOfFieldEffect } from 'postprocessing';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { usePresentation } from '@/core/store';
import { QUALITY, usesPostProcessing } from '@/core/quality';
import { cameraRig } from '@/engines/cameras/CameraRig';

/** Post-processing chain: selective bloom (HDR emissives), DOF (cinematic), CA, AgX, vignette, grain, SMAA. */
export function PostFX() {
  const quality = usePresentation((s) => s.quality);
  const q = QUALITY[quality];
  const scene = usePresentation((s) => s.scene);
  const bloom = useRef<BloomEffect>(null!);
  const ca = useRef<ChromaticAberrationEffect>(null!);
  const vig = useRef<VignetteEffect>(null!);
  const noise = useRef<NoiseEffect>(null!);
  const dof = useRef<DepthOfFieldEffect>(null!);
  const caOffset = useMemo(() => new THREE.Vector2(0, 0), []);
  const focus = useMemo(() => new THREE.Vector3(), []);

  useFrame(() => {
    const fx = stage.fx;
    if (bloom.current) {
      bloom.current.intensity = 0.9 * fx.bloom;
      // Monza in daylight: only HDR emissives (holographic edge, particles, overlays) bloom; sunlit
      // foliage and terrain stay below the threshold instead of turning into a white haze
      const w = stage.worlds;
      const monza = w.monza > 0.5 && w.monza >= Math.max(w.studio, w.lab);
      bloom.current.luminanceMaterial.threshold = monza ? 1.5 : 0.85;
    }
    // no constant fringing (a fixed offset showed as blue edges); only animated moments use aberration
    if (ca.current) { const o = fx.aberration * 0.004; ca.current.offset.set(o, o * 0.6); }
    if (vig.current) vig.current.darkness = fx.vignette;
    if (noise.current) noise.current.blendMode.opacity.value = fx.grain;
    if (dof.current) {
      focus.copy(cameraRig.pose.target);
      dof.current.target = focus;
      dof.current.bokehScale = 3.5 * fx.dof;
    }
  });

  if (!usesPostProcessing(quality, scene)) return null;
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      <Bloom ref={bloom} mipmapBlur intensity={0.9} luminanceThreshold={0.85} luminanceSmoothing={0.2} radius={0.72} />
      <>{q.dof ? <DepthOfField ref={dof} focusRange={0.02} bokehScale={0} resolutionScale={0.5} /> : null}</>
      <ChromaticAberration ref={ca} offset={caOffset} radialModulation modulationOffset={0.35} blendFunction={BlendFunction.NORMAL} />
      <ToneMapping mode={ToneMappingMode.AGX} />
      <Vignette ref={vig} offset={0.28} darkness={0.55} eskil={false} />
      <>{q.grain ? <Noise ref={noise} premultiply blendFunction={BlendFunction.SOFT_LIGHT} opacity={0.045} /> : null}</>
      <>{q.smaa ? <SMAA /> : null}</>
    </EffectComposer>
  );
}
