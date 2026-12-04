import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { IntegralSpace } from './integral/IntegralSpace';
import { DomainField } from './integral/DomainField';
import { DomainFrame } from './integral/DomainFrame';
import { IntegralTargets } from './integral/Targets';

/**
 * INTEGRAL SPACE — holographic environment of the triple-integral scenes (scenes 11–12): the domain
 * D = [0; L] × [μ] × [p] with its three axes (distance, grip, power). Lives at INTEGRAL_ORIGIN; visible while
 * stage.worlds.integral > 0. Contents are authored in src/worlds/integral/ (layout.ts documents the stage.v keys).
 */
export const INTEGRAL_ORIGIN = new THREE.Vector3(0, -2000, 0);
export const integralWorld = (x: number, y: number, z: number, out = new THREE.Vector3()) => out.set(INTEGRAL_ORIGIN.x + x, INTEGRAL_ORIGIN.y + y, INTEGRAL_ORIGIN.z + z);

export function IntegralWorld() {
  const group = useRef<THREE.Group>(null!);
  useFrame(() => { group.current.visible = stage.worlds.integral > 0.001; }, -2);
  return (
    <group ref={group} position={INTEGRAL_ORIGIN} name="IntegralWorld" visible={false}>
      <IntegralSpace />
      <DomainField />
      <DomainFrame />
      <IntegralTargets />
    </group>
  );
}
