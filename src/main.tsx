import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource/jetbrains-mono/300.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/cormorant-garamond/400-italic.css';
import '@fontsource/cormorant-garamond/500-italic.css';
import './styles/global.css';
import App from './App';
import { director } from './core/director';
import { stage } from './core/stage';
import { usePresentation } from './core/store';
import { cameraRig } from './engines/cameras/CameraRig';
import { SCENES } from './core/sceneRegistry';
import { soundtrack } from '@/engines/audio/soundtrack';

// development-only inspection handle (QA via the browser console)
if (import.meta.env.DEV) {
  const handle = { director, stage, usePresentation, cameraRig, soundtrack, r3f: null as unknown, lastT: -1 };
  /**
   * QA helper: jump to (scene, time) deterministically and step frames manually — works even when
   * the browser throttles a hidden page to 1 fps. Usage in the console: await __qa(4, 12)
   */
  const qa = async (scene: number, t: number, frames = 30) => {
    const P = usePresentation.getState();
    if (!P.started) { (document.querySelector('.gate-btn') as HTMLButtonElement | null)?.click(); await new Promise((r) => setTimeout(r, 300)); }
    if (usePresentation.getState().scene !== scene || t < handle.lastT) usePresentation.getState().goto(scene);
    for (let i = 0; i < 50 && (!director.tl || usePresentation.getState().scene !== scene); i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 200));
    const s = (handle.r3f as { get?: () => unknown } | null)?.get?.() as { internal: { subscribers: { ref: { current: (s: unknown, d: number) => void } }[] }; clock: { elapsedTime: number } };
    const tl = director.tl!; const cur = tl.time(); tl.pause();
    const step = () => { s.clock.elapsedTime += 1 / 60; for (const sub of s.internal.subscribers) sub.ref.current(s, 1 / 60); };
    for (let x = cur; x <= t; x += 0.2) { tl.seek(Math.min(x, t), false); step(); }
    tl.seek(t, false);
    for (let k = 0; k < frames; k++) step();
    handle.lastT = t;
    return { scene, t: tl.time(), step: usePresentation.getState().step, worlds: { ...stage.worlds }, car: { s: stage.car.s, speed: stage.car.speed, visible: stage.car.visible } };
  };
  /** scene index by id (scenes are renumbered when the sequence changes): __qa(__sceneIdx('s14'), 5) */
  const sceneIdx = (id: string) => SCENES.findIndex((m) => m.id === id);
  Object.assign(window, { __monza: handle, __qa: qa, __sceneIdx: sceneIdx, __scenes: () => SCENES.map((m, i) => `${i}:${m.id}:${m.number}:${m.title}`) });
}

createRoot(document.getElementById('root')!).render(<App />);
