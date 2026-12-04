import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { stage } from '@/core/stage';
import { usePresentation } from '@/core/store';
import { QUALITY } from '@/core/quality';
import { carFrame, carLocal } from '@/engines/cameras/CameraRig';
import { studioMarble } from './marble';


export const STUDIO_ORIGIN = new THREE.Vector3(0, -1000, 0);

function radialAlpha() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!; const grd = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  grd.addColorStop(0, '#fff'); grd.addColorStop(0.55, '#888'); grd.addColorStop(1, '#000');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); return t;
}

export function StudioWorld() {
  const quality = usePresentation((s) => s.quality);
  const q = QUALITY[quality];
  const group = useRef<THREE.Group>(null!);
  const key = useRef<THREE.SpotLight>(null!);
  const laser = useRef<THREE.Mesh>(null!);
  const alpha = useMemo(radialAlpha, []);
  // polished black marble slabs with relief (1 texture tile = 2 x 2 slabs of 1.6 m; the floor UV spans 60 m)
  const marble = useMemo(() => { const m = studioMarble(); for (const t of [m.map, m.normalMap, m.roughnessMap, m.heightMap]) { t.repeat.set(60 / 3.2, 60 / 3.2); t.anisotropy = 16; } return m; }, []);
  const normalScale = useMemo(() => new THREE.Vector2(0.9, 0.9), []);
  const laserMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a1a').multiplyScalar(2.5), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), []);
  const tmp = useMemo(() => new THREE.Vector3(), []);

  useFrame(() => {
    const on = stage.worlds.studio > 0.001;
    group.current.visible = on;
    if (!on) return;
    const st = stage.studio;
    key.current.intensity = 430 * st.key;
    key.current.target.position.set(STUDIO_ORIGIN.x, STUDIO_ORIGIN.y, STUDIO_ORIGIN.z);
    key.current.target.updateMatrixWorld();
    // laser scan sheet at the car's scan plane
    const sc = stage.car.scan;
    laserMat.opacity = Number.isFinite(sc) ? 0.22 * st.scan : 0;
    if (Number.isFinite(sc)) {
      carLocal(0, 0.6, sc, tmp);
      laser.current.position.copy(tmp).sub(STUDIO_ORIGIN);
      laser.current.quaternion.copy(carFrame.quaternion);
    }
  }, -2);

  return (
    <group ref={group} position={STUDIO_ORIGIN} name="StudioWorld">
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <circleGeometry args={[30, 96]} />
        <meshStandardMaterial map={marble.map} normalMap={marble.normalMap} normalScale={normalScale} roughnessMap={marble.roughnessMap} roughness={1} metalness={0} alphaMap={alpha} transparent />
      </mesh>
      {/* the studio's single light (scenes 01 and 17): the overhead key spot; the strip, rim lights and light cones were removed */}
      <spotLight ref={key} position={[0.5, 9, 1.5]} angle={0.42} penumbra={0.85} decay={2} intensity={0} color="#f4f8ff" castShadow={q.shadows} shadow-mapSize={[Math.min(q.shadowMapSize, 1024), Math.min(q.shadowMapSize, 1024)]} shadow-bias={-0.0004} shadow-normalBias={0.02} shadow-radius={5} shadow-camera-near={4} shadow-camera-far={18} />
      <mesh ref={laser} material={laserMat}>
        <planeGeometry args={[3.2, 1.6]} />
      </mesh>
    </group>
  );
}
