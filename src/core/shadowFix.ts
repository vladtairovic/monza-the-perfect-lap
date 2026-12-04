import * as THREE from 'three';

/**
 * Shadow fix for the logarithmic depth buffer (side-effect module, imported once by App.tsx).
 *
 * With `logarithmicDepthBuffer: true`, three writes `gl_FragDepth = log2(w)·C` in every perspective
 * pass, including the depth pass that fills a SpotLight shadow map. The receiving shader still compares
 * against the ordinary projective depth (`shadowCoord.z`), so stored and compared depths live in
 * different spaces. The result was patchy, stair-stepped self-shadowing on the car and floor.
 * Shadow maps do not need log depth (their near/far range is short), so the depth material keeps the
 * plain hardware depth. Orthographic shadow cameras (the Monza sun) were already unaffected.
 */
const lib = THREE.ShaderLib.depth;
lib.fragmentShader = lib.fragmentShader.replace('#include <logdepthbuf_fragment>', '');

export const SHADOW_FIX = true;
