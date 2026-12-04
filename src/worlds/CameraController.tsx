import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { cameraRig } from '@/engines/cameras/CameraRig';
import { assetsReady, getAssets } from '@/core/assets';
import { usePresentation } from '@/core/store';

/**
 * Applies the camera rig every frame (after the vehicle so the car frame is current).
 * The rig's temporal smoothing runs in timeline time (frame dt × presentation speed, 0 while
 * paused) so it stays consistent with the car's motion at any playback speed or frame rate.
 * Near/far planes adapt to the subject distance (macro ↔ aerial).
 */
export function CameraController() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  useFrame((state, delta) => {
    const P = usePresentation.getState();
    const line = assetsReady() ? getAssets().line : null;
    const dt = P.paused ? 0 : delta * P.speed;
    cameraRig.apply(camera, state.clock.elapsedTime, dt, line ? headingOf(line) : null);
    const d = camera.position.distanceTo(cameraRig.pose.target);
    const near = THREE.MathUtils.clamp(d * 0.01, 0.01, 2.5);
    if (Math.abs(camera.near - near) / near > 0.15) { camera.near = near; camera.far = 30000; camera.updateProjectionMatrix(); }
  }, -1);
  return null;
}

let headingLine: unknown = null;
let headingFn: ((s: number) => number) | null = null;
function headingOf(line: { heading(s: number): number }) {
  if (headingLine !== line) { headingLine = line; headingFn = (s: number) => line.heading(s); }
  return headingFn;
}
