import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { getAssets } from '@/core/assets';
import { stage } from '@/core/stage';
import { usePresentation } from '@/core/store';
import { getActiveProfile, type MotionSample } from '@/engines/vehicle/motion';

/** 8-speed gearbox approximation for the procedural engine sound (visual/audio only). */
const GEAR_TOP_KMH = [95, 132, 165, 197, 232, 268, 304, 345];
function gearAndRpm(v: number) {
  const kmh = v * 3.6;
  let g = GEAR_TOP_KMH.findIndex((top) => kmh < top);
  if (g < 0) g = GEAR_TOP_KMH.length - 1;
  const lo = g === 0 ? 0 : GEAR_TOP_KMH[g - 1] * 0.72;
  const hi = GEAR_TOP_KMH[g];
  const rpm = 6500 + Math.max(0, Math.min(1, (kmh - lo) / (hi - lo))) * 5600;
  return { gear: g + 1, rpm: kmh < 5 ? 4200 : rpm };
}

export function Car() {
  const { car, line, profile } = getAssets();
  const sample = useMemo<MotionSample>(() => ({ s: 0, v: 0, ax: 0, ay: 0 }), []);
  useFrame((state, dt) => {
    const c = stage.car;
    const paused = usePresentation.getState().paused;
    const prof = getActiveProfile() ?? profile;
    if (c.mode === 'track' && (stage.v.drive ?? 0) > 0.5 && prof) {
      prof.atTime(stage.lapTime, sample);
      c.s = sample.s + (stage.v.sOffset ?? 0);
      c.speed = sample.v * (stage.v.speedVisual ?? 1);
      c.ax = sample.ax; c.ay = sample.ay;
    }
    car.update(paused ? 0 : dt, state.clock.elapsedTime, c, line);
    // the car is silent in the presentation (no engine, wind, tyre or kerb sound)
  }, -3);
  return <primitive object={car.root} />;
}
