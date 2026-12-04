import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { stage } from '@/core/stage';
import { createFloor, createFloorOverlay, createWalls, roomUniforms } from './roomMaterials';

/**
 * THE ANALYSIS ROOM — floor and architecture (intensity ← stage.lab.room, platform glow ← stage.lab.table).
 * Dark metal plate floor + fine holographic grid with analytic glossy reflections; circular hall of graphite
 * panels at two depths, thin pilasters, recessed red vertical light slats, base cove and cornice light lines,
 * small status indicators. 8 draw calls (repeated details are instanced / merged).
 */
export function AnalysisRoom() {
  const floor = useMemo(createFloor, []);
  const overlay = useMemo(createFloorOverlay, []);
  const walls = useMemo(createWalls, []);

  useEffect(() => () => {
    floor.geometry.dispose(); floor.material.dispose(); floor.textures.forEach((t) => t.dispose());
    overlay.geometry.dispose(); overlay.material.dispose();
    walls.dispose();
  }, [floor, overlay, walls]);

  useFrame((state) => {
    const L = stage.lab;
    roomUniforms.uTime.value = state.clock.elapsedTime;
    roomUniforms.uRoom.value = L.room;
    roomUniforms.uTable.value = L.table;
    walls.lightMat.color.setRGB(1.0 * 1.5 * L.room, 0.165 * 1.5 * L.room, 0.1 * 1.5 * L.room);
    walls.indMat.color.setScalar(L.room);
    walls.panelMat.emissiveIntensity = 0.12 * L.room;
  });

  return (
    <group name="AnalysisRoom">
      <mesh geometry={floor.geometry} material={floor.material} rotation-x={-Math.PI / 2} receiveShadow />
      <mesh geometry={overlay.geometry} material={overlay.material} rotation-x={-Math.PI / 2} position-y={0.004} renderOrder={1} />
      <mesh geometry={walls.shellGeo} material={walls.shellMat} />
      <mesh geometry={walls.plinthGeo} material={walls.plinthMat} />
      <primitive object={walls.panels} />
      <primitive object={walls.pilasters} />
      <mesh geometry={walls.lightGeo} material={walls.lightMat} />
      <primitive object={walls.indicators} />
    </group>
  );
}
