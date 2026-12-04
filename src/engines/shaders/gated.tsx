/**
 * Visibility-gated versions of two drei helpers that re-render the WHOLE scene every frame.
 *
 * drei's <MeshReflectorMaterial> renders the scene from a mirrored camera, and <ContactShadows> renders
 * it from below, on every frame, whether or not their mesh is on screen. In this show the studio and the
 * engine lab stay mounted (so their shaders are compiled once), so in the Monza scenes both reflective
 * floors and the lab's contact shadows were still redrawing the 1:1 track every frame for nothing.
 * These wrappers do exactly the same work, but only while the object and all its ancestors are visible.
 *
 * GatedReflectorMaterial is drei 10.7 MeshReflectorMaterial (MIT, pmndrs/drei) with one added check.
 */
import * as React from 'react';
import { forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Plane, Vector3, Matrix4, Vector4, PerspectiveCamera, WebGLRenderTarget, DepthTexture, DepthFormat, UnsignedShortType, LinearFilter, HalfFloatType, ShaderMaterial, PlaneGeometry, Mesh, MeshDepthMaterial, Color, type OrthographicCamera, type Object3D, type Texture, type Group } from 'three';
import { extend, useThree, useFrame } from '@react-three/fiber';
import { BlurPass } from '@react-three/drei/materials/BlurPass';
import { MeshReflectorMaterial as MeshReflectorMaterialImpl } from '@react-three/drei/materials/MeshReflectorMaterial';

/** true when the object and every ancestor are visible (the world groups toggle `visible`) */
export function isShown(o: Object3D | null | undefined): boolean {
  if (!o) return false;
  for (let e: Object3D | null = o; e; e = e.parent) if (!e.visible) return false;
  return true;
}

type ReflectorProps = Omit<React.ComponentProps<'meshReflectorMaterialImpl'>, 'ref'> & {
  resolution?: number; blur?: [number, number] | number; mixBlur?: number; mixStrength?: number; mirror?: number;
  minDepthThreshold?: number; maxDepthThreshold?: number; depthScale?: number; depthToBlurRatioBias?: number;
  distortion?: number; mixContrast?: number; distortionMap?: Texture; reflectorOffset?: number;
};

export const GatedReflectorMaterial = forwardRef<MeshReflectorMaterialImpl, ReflectorProps>(function GatedReflectorMaterial({
  mixBlur = 0, mixStrength = 1, resolution = 256, blur = [0, 0], minDepthThreshold = 0.9, maxDepthThreshold = 1, depthScale = 0,
  depthToBlurRatioBias = 0.25, mirror = 0, distortion = 1, mixContrast = 1, distortionMap, reflectorOffset = 0, ...props
}, ref) {
  extend({ MeshReflectorMaterialImpl });
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const blurArr = Array.isArray(blur) ? blur : [blur, blur];
  const hasBlur = blurArr[0] + blurArr[1] > 0;
  const blurX = blurArr[0], blurY = blurArr[1];
  const materialRef = useRef<MeshReflectorMaterialImpl>(null!);
  useImperativeHandle(ref, () => materialRef.current, []);
  const [reflectorPlane] = useState(() => new Plane());
  const [normal] = useState(() => new Vector3());
  const [reflectorWorldPosition] = useState(() => new Vector3());
  const [cameraWorldPosition] = useState(() => new Vector3());
  const [rotationMatrix] = useState(() => new Matrix4());
  const [lookAtPosition] = useState(() => new Vector3(0, 0, -1));
  const [clipPlane] = useState(() => new Vector4());
  const [view] = useState(() => new Vector3());
  const [target] = useState(() => new Vector3());
  const [q] = useState(() => new Vector4());
  const [textureMatrix] = useState(() => new Matrix4());
  const [virtualCamera] = useState(() => new PerspectiveCamera());
  const parentOf = () => {
    const m = materialRef.current as unknown as { parent?: Object3D; __r3f?: { parent?: { object?: Object3D } } } | null;
    return m ? (m.parent || m.__r3f?.parent?.object) : undefined;
  };

  const beforeRender = useCallback(() => {
    const parent = parentOf();
    if (!parent) return;
    reflectorWorldPosition.setFromMatrixPosition(parent.matrixWorld);
    cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);
    rotationMatrix.extractRotation(parent.matrixWorld);
    normal.set(0, 0, 1);
    normal.applyMatrix4(rotationMatrix);
    reflectorWorldPosition.addScaledVector(normal, reflectorOffset);
    view.subVectors(reflectorWorldPosition, cameraWorldPosition);
    if (view.dot(normal) > 0) return;
    view.reflect(normal).negate();
    view.add(reflectorWorldPosition);
    rotationMatrix.extractRotation(camera.matrixWorld);
    lookAtPosition.set(0, 0, -1);
    lookAtPosition.applyMatrix4(rotationMatrix);
    lookAtPosition.add(cameraWorldPosition);
    target.subVectors(reflectorWorldPosition, lookAtPosition);
    target.reflect(normal).negate();
    target.add(reflectorWorldPosition);
    virtualCamera.position.copy(view);
    virtualCamera.up.set(0, 1, 0);
    virtualCamera.up.applyMatrix4(rotationMatrix);
    virtualCamera.up.reflect(normal);
    virtualCamera.lookAt(target);
    virtualCamera.far = (camera as PerspectiveCamera).far;
    virtualCamera.updateMatrixWorld();
    virtualCamera.projectionMatrix.copy(camera.projectionMatrix);
    textureMatrix.set(0.5, 0.0, 0.0, 0.5, 0.0, 0.5, 0.0, 0.5, 0.0, 0.0, 0.5, 0.5, 0.0, 0.0, 0.0, 1.0);
    textureMatrix.multiply(virtualCamera.projectionMatrix);
    textureMatrix.multiply(virtualCamera.matrixWorldInverse);
    textureMatrix.multiply(parent.matrixWorld);
    reflectorPlane.setFromNormalAndCoplanarPoint(normal, reflectorWorldPosition);
    reflectorPlane.applyMatrix4(virtualCamera.matrixWorldInverse);
    clipPlane.set(reflectorPlane.normal.x, reflectorPlane.normal.y, reflectorPlane.normal.z, reflectorPlane.constant);
    const pm = virtualCamera.projectionMatrix;
    q.x = (Math.sign(clipPlane.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(clipPlane.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1.0;
    q.w = (1.0 + pm.elements[10]) / pm.elements[14];
    clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
    pm.elements[2] = clipPlane.x;
    pm.elements[6] = clipPlane.y;
    pm.elements[10] = clipPlane.z + 1.0;
    pm.elements[14] = clipPlane.w;
  }, [camera, reflectorOffset]);

  const [fbo1, fbo2, blurpass, reflectorProps] = useMemo(() => {
    const parameters = { minFilter: LinearFilter, magFilter: LinearFilter, type: HalfFloatType };
    const fbo1 = new WebGLRenderTarget(resolution, resolution, parameters);
    fbo1.depthBuffer = true;
    fbo1.depthTexture = new DepthTexture(resolution, resolution);
    fbo1.depthTexture.format = DepthFormat;
    fbo1.depthTexture.type = UnsignedShortType;
    const fbo2 = new WebGLRenderTarget(resolution, resolution, parameters);
    const blurpass = new BlurPass({ gl, resolution, width: blurX, height: blurY, minDepthThreshold, maxDepthThreshold, depthScale, depthToBlurRatioBias });
    const reflectorProps = {
      mirror, textureMatrix, mixBlur, tDiffuse: fbo1.texture, tDepth: fbo1.depthTexture, tDiffuseBlur: fbo2.texture, hasBlur, mixStrength,
      minDepthThreshold, maxDepthThreshold, depthScale, depthToBlurRatioBias, distortion, distortionMap, mixContrast,
      'defines-USE_BLUR': hasBlur ? '' : undefined,
      'defines-USE_DEPTH': depthScale > 0 ? '' : undefined,
      'defines-USE_DISTORTION': distortionMap ? '' : undefined,
    };
    return [fbo1, fbo2, blurpass, reflectorProps] as const;
  }, [gl, blurX, blurY, textureMatrix, resolution, mirror, hasBlur, mixBlur, mixStrength, minDepthThreshold, maxDepthThreshold, depthScale, depthToBlurRatioBias, distortion, distortionMap, mixContrast]);

  useFrame(() => {
    const parent = parentOf();
    if (!parent) return;
    if (!isShown(parent)) return; // ← the only change: no mirrored scene render while the floor is off screen
    parent.visible = false;
    const currentXrEnabled = gl.xr.enabled;
    const currentShadowAutoUpdate = gl.shadowMap.autoUpdate;
    beforeRender();
    gl.xr.enabled = false;
    gl.shadowMap.autoUpdate = false;
    gl.setRenderTarget(fbo1);
    gl.state.buffers.depth.setMask(true);
    if (!gl.autoClear) gl.clear();
    gl.render(scene, virtualCamera);
    if (hasBlur) blurpass.render(gl, fbo1, fbo2);
    gl.xr.enabled = currentXrEnabled;
    gl.shadowMap.autoUpdate = currentShadowAutoUpdate;
    parent.visible = true;
    gl.setRenderTarget(null);
  });

  return (
    <meshReflectorMaterialImpl
      attach="material"
      // defines can't be updated dynamically, so the material is recreated when they change
      key={'key' + reflectorProps['defines-USE_BLUR'] + reflectorProps['defines-USE_DEPTH'] + reflectorProps['defines-USE_DISTORTION']}
      ref={materialRef}
      {...(reflectorProps as object)}
      {...props}
    />
  );
});

// 9-tap Gaussian blur (three/examples HorizontalBlurShader + VerticalBlurShader, inlined)
const blurShader = (axis: 'h' | 'v') => {
  const o = (k: string) => (axis === 'h' ? `vec2(vUv.x ${k} * d, vUv.y)` : `vec2(vUv.x, vUv.y ${k} * d)`);
  const taps: [string, number][] = [['- 4.0', 0.051], ['- 3.0', 0.0918], ['- 2.0', 0.12245], ['- 1.0', 0.1531], ['+ 0.0', 0.1633], ['+ 1.0', 0.1531], ['+ 2.0', 0.12245], ['+ 3.0', 0.0918], ['+ 4.0', 0.051]];
  return new ShaderMaterial({
    uniforms: { tDiffuse: { value: null }, d: { value: 1 / 512 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float d; varying vec2 vUv; void main(){ vec4 sum = vec4(0.0); ${taps.map(([k, w]) => `sum += texture2D(tDiffuse, ${o(k)}) * ${w};`).join(' ')} gl_FragColor = sum; }`,
    depthTest: false,
  });
};

type ContactProps = Omit<React.ComponentProps<'group'>, 'scale' | 'ref'> & {
  scale?: number | [number, number]; opacity?: number; width?: number; height?: number; blur?: number; near?: number; far?: number;
  resolution?: number; smooth?: boolean; color?: string; depthWrite?: boolean; renderOrder?: number;
};

/**
 * drei 10.7 <ContactShadows> (MIT, pmndrs/drei) with two changes: the depth pass runs only while the shadow
 * is on screen, and it no longer re-renders every light's shadow map (its override material uses no lighting).
 */
export function GatedContactShadows({ scale = 10, opacity = 1, width = 1, height = 1, blur = 1, near = 0, far = 10, resolution = 512, smooth = true, color = '#000000', depthWrite = false, renderOrder, ...props }: ContactProps) {
  const ref = useRef<Group>(null!);
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const shadowCamera = useRef<OrthographicCamera>(null!);
  const w = width * (Array.isArray(scale) ? scale[0] : scale || 1);
  const h = height * (Array.isArray(scale) ? scale[1] : scale || 1);
  const [renderTarget, planeGeometry, depthMaterial, blurPlane, hBlur, vBlur, renderTargetBlur] = useMemo(() => {
    const renderTarget = new WebGLRenderTarget(resolution, resolution);
    const renderTargetBlur = new WebGLRenderTarget(resolution, resolution);
    renderTargetBlur.texture.generateMipmaps = renderTarget.texture.generateMipmaps = false;
    const planeGeometry = new PlaneGeometry(w, h).rotateX(Math.PI / 2);
    const blurPlane = new Mesh(planeGeometry);
    const depthMaterial = new MeshDepthMaterial();
    depthMaterial.depthTest = depthMaterial.depthWrite = false;
    depthMaterial.onBeforeCompile = (shader) => {
      shader.uniforms = { ...shader.uniforms, ucolor: { value: new Color(color) } };
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'uniform vec3 ucolor;\n void main() {\n');
      shader.fragmentShader = shader.fragmentShader.replace('vec4( vec3( 1.0 - fragCoordZ ), opacity );', 'vec4( ucolor * fragCoordZ * 2.0, ( 1.0 - fragCoordZ ) * 1.0 );');
    };
    return [renderTarget, planeGeometry, depthMaterial, blurPlane, blurShader('h'), blurShader('v'), renderTargetBlur] as const;
  }, [resolution, w, h, color]);
  const blurShadows = (b: number) => {
    blurPlane.visible = true;
    blurPlane.material = hBlur;
    hBlur.uniforms.tDiffuse.value = renderTarget.texture; hBlur.uniforms.d.value = b / 256;
    gl.setRenderTarget(renderTargetBlur); gl.render(blurPlane, shadowCamera.current);
    blurPlane.material = vBlur;
    vBlur.uniforms.tDiffuse.value = renderTargetBlur.texture; vBlur.uniforms.d.value = b / 256;
    gl.setRenderTarget(renderTarget); gl.render(blurPlane, shadowCamera.current);
    blurPlane.visible = false;
  };
  useFrame(() => {
    if (!shadowCamera.current || !isShown(ref.current)) return;
    const bg = scene.background, om = scene.overrideMaterial, autoShadow = gl.shadowMap.autoUpdate;
    ref.current.visible = false;
    scene.background = null;
    scene.overrideMaterial = depthMaterial;
    gl.shadowMap.autoUpdate = false; // a depth-only pass: refreshing the light shadow maps here was pure waste
    gl.setRenderTarget(renderTarget);
    gl.render(scene, shadowCamera.current);
    blurShadows(blur);
    if (smooth) blurShadows(blur * 0.4);
    gl.setRenderTarget(null);
    gl.shadowMap.autoUpdate = autoShadow;
    ref.current.visible = true;
    scene.overrideMaterial = om;
    scene.background = bg;
  });
  return (
    <group rotation-x={Math.PI / 2} {...props} ref={ref}>
      <mesh renderOrder={renderOrder} geometry={planeGeometry} scale={[1, -1, 1]} rotation={[-Math.PI / 2, 0, 0]}>
        <meshBasicMaterial transparent map={renderTarget.texture} opacity={opacity} depthWrite={depthWrite} />
      </mesh>
      <orthographicCamera ref={shadowCamera} args={[-w / 2, w / 2, h / 2, -h / 2, near, far]} />
    </group>
  );
}
