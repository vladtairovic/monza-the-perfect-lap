import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { LAB_ORIGIN, labWorld } from './lab/labLayout';
import { AnalysisRoom } from './lab/AnalysisRoom';
import { AnalysisPlatform } from './lab/AnalysisPlatform';
import { HoloCircuit } from './lab/HoloCircuit';

// public API used by the scenes (unchanged import path '@/worlds/LabWorld')
export { LAB_ORIGIN, TABLE_TOP, TABLE_RADIUS, HOLO_SCALE, labWorld, trackToTable } from './lab/labLayout';
export { holoTrackUniforms } from './lab/HoloCircuit';

/** key spot + soft hemisphere fill over the presentation stage (lab-local z = -4.8); the rim area lights were removed */
function StageLights() {
  const key = useRef<THREE.SpotLight>(null!);
  const fill = useRef<THREE.HemisphereLight>(null!);
  useFrame(() => {
    const k = stage.lab.room;
    const c = labWorld(0, 0.4, -4.8);
    key.current.intensity = 900 * k;
    key.current.target.position.copy(c); key.current.target.updateMatrixWorld();
    fill.current.intensity = 1.3 * k; // soft fill so the car on the presentation stage never sinks into black
  });
  return (
    <>
      <spotLight ref={key} position={[0.6, 7.5, -3.6]} angle={0.5} penumbra={0.8} decay={2} color="#eef6ff" castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.02} shadow-radius={5} shadow-camera-near={3} shadow-camera-far={20} />
      <hemisphereLight ref={fill} args={["#fff4ee", "#1a0705", 0]} />
    </>
  );
}

/**
 * THE ANALYSIS ROOM. Modules (src/worlds/lab/): AnalysisRoom (floor, walls, architecture), AnalysisPlatform
 * (holographic table), HoloCircuit (3-D holographic Monza). The projector beams and particles (HoloProjection)
 * are no longer mounted: no particle or light-beam effects in the lab.
 * Animated through stage.lab (reset at every scene start, so defaults keep the other lab scenes as authored).
 */
export function LabWorld() {
  const group = useRef<THREE.Group>(null!);
  useFrame(() => {
    group.current.visible = stage.worlds.lab > 0.001;
  }, -2);

  return (
    <group ref={group} position={LAB_ORIGIN} name="LabWorld">
      <AnalysisRoom />
      <AnalysisPlatform />
      {/* presentation stage (wind tunnel / exploded view) at z = -4.8: key + fill */}
      <StageLights />
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.006, -4.8]}>
        <ringGeometry args={[3.1, 3.13, 128]} />
        <meshBasicMaterial color={new THREE.Color('#ff2a1a').multiplyScalar(1.4)} toneMapped={false} transparent opacity={0.6} />
      </mesh>
      <HoloCircuit />
    </group>
  );
}
