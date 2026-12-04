import type * as THREE from 'three';

/**
 * The renderer uses a logarithmic depth buffer (macro shots at 2 cm and aerial shots at 3 km in the
 * same scene). Built-in materials write log depth automatically; custom ShaderMaterials must include
 * the logdepthbuf chunks too, otherwise their depth is incomparable and they vanish behind surfaces.
 */
export function withLogDepth<T extends THREE.ShaderMaterial>(mat: T): T {
  if (mat.userData.logDepth) return mat;
  mat.userData.logDepth = true;
  const vs = mat.vertexShader;
  const lastBrace = vs.lastIndexOf('}');
  mat.vertexShader = '#include <common>\n#include <logdepthbuf_pars_vertex>\n' + vs.slice(0, lastBrace) + '\n#include <logdepthbuf_vertex>\n' + vs.slice(lastBrace);
  mat.fragmentShader = '#include <logdepthbuf_pars_fragment>\n' + mat.fragmentShader.replace(/void\s+main\s*\(\s*\)\s*\{/, (m) => `${m}\n#include <logdepthbuf_fragment>\n`);
  mat.needsUpdate = true;
  return mat;
}
