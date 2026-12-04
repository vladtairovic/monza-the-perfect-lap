import { useLayoutEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { usePresentation } from './store';
import { SCENES } from './sceneRegistry';
import { director } from './director';
import { SCENE_IMPLS } from '@/scenes';
import type { SceneImpl } from '@/scenes/types';

function SceneMount({ index, impl }: { index: number; impl: SceneImpl }) {
  // children (Content3D) mount first, so their refs exist when the timeline is built
  useLayoutEffect(() => { director.build(index, impl); return () => director.dispose(); }, [index, impl]);
  useFrame((state, dt) => { if (!usePresentation.getState().paused) impl.update?.(dt, state.clock.elapsedTime); }, -5);
  const C = impl.Content3D;
  return C ? <C /> : null;
}

/** Mounts the active scene's 3D content inside the Canvas; remounts on every epoch (restart/navigation). */
export function SceneHost() {
  const scene = usePresentation((s) => s.scene);
  const epoch = usePresentation((s) => s.epoch);
  const started = usePresentation((s) => s.started);
  if (!started) return null;
  const impl = SCENE_IMPLS[SCENES[scene].id];
  return <SceneMount key={`${scene}-${epoch}`} index={scene} impl={impl} />;
}

/** DOM overlay of the active scene (outside the Canvas). */
export function OverlayHost() {
  const scene = usePresentation((s) => s.scene);
  const epoch = usePresentation((s) => s.epoch);
  const started = usePresentation((s) => s.started);
  if (!started) return null;
  const O = SCENE_IMPLS[SCENES[scene].id].Overlay;
  return O ? <div className="layer scene-overlay" key={`${scene}-${epoch}`}><O /></div> : null;
}
