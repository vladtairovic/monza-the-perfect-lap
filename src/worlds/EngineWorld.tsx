import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { ENGINE_ORIGIN } from './engine/layout';
import { EngineLab } from './engine/EngineLab';
import { Sf26Engine } from './engine/Sf26Engine';
import { HoloDisplays } from './engine/HoloDisplays';

// public API used by the scenes (import path '@/worlds/EngineWorld')
export { ENGINE_ORIGIN, engineWorld, puWorld, PU, WHEEL, ANCHOR, partOffset, pistonOffset, bankDir } from './engine/layout';
export { SF26_ENGINE, SF26_WHEEL, ERS_POS, MGUK_POS, ersLive, sf26Live, sf26World } from './engine/Sf26Engine';

/**
 * ENGINE BAY — engineering environment of the power-unit scene (scene 07). Lives at ENGINE_ORIGIN, far from the
 * other worlds; visible while stage.worlds.engine > 0. Modules (src/worlds/engine/): EngineBay (dyno cell
 * architecture, fixtures, lights, stand, roller, calibration rig), Sf26Engine (the V6 hybrid modelled inside the
 * SF-26 model, exploded view, ERS hologram, power flows, SF-26 rear wheel on the roller), HoloDisplays (blueprint
 * projection, holographic drive wheel — kept, not used by the current scene). PowerUnit/EnergyFlow (the earlier
 * generic V6) stay in the folder but are no longer mounted.
 * Animated through stage.v keys written by the scene (reset at every scene start).
 */
export function EngineWorld() {
  const group = useRef<THREE.Group>(null!);
  useFrame(() => { group.current.visible = stage.worlds.engine > 0.001; }, -2);
  return (
    <group ref={group} position={ENGINE_ORIGIN} name="EngineWorld" visible={false}>
      <EngineLab />
      <Sf26Engine />
      <HoloDisplays />
    </group>
  );
}
