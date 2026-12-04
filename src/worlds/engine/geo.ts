import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Tiny procedural geometry kit for the engine bay: primitives placed with a matrix, merged into one
 * geometry per material (few draw calls). All inputs are normalised to non-indexed position/normal/uv.
 */
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

export type Vec3 = [number, number, number];

/** applies translation / Euler rotation (XYZ) / optional pre-matrix and returns the geometry */
export function place(g: THREE.BufferGeometry, pos: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0], pre?: THREE.Matrix4, scale: Vec3 = [1, 1, 1]) {
  _m.compose(_p.set(...pos), _q.setFromEuler(_e.set(...rot)), _s.set(...scale));
  if (pre) _m.premultiply(pre);
  g.applyMatrix4(_m);
  return g;
}
/** like place but the matrix `post` is applied after the local transform (e.g. a bank frame) */
export function placeIn(g: THREE.BufferGeometry, post: THREE.Matrix4, pos: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0]) {
  _m.compose(_p.set(...pos), _q.setFromEuler(_e.set(...rot)), _s.set(1, 1, 1));
  _m.premultiply(post);
  g.applyMatrix4(_m);
  return g;
}

export const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
/** cylinder along +Y */
export const cyl = (r: number, h: number, seg = 24, rBottom = r, open = false, thetaStart = 0, thetaLength = Math.PI * 2) =>
  new THREE.CylinderGeometry(r, rBottom, h, seg, 1, open, thetaStart, thetaLength);
/** cylinder whose axis is +Z */
export const cylZ = (r: number, len: number, seg = 24, rBack = r) => new THREE.CylinderGeometry(r, rBack, len, seg).rotateX(Math.PI / 2);
/** cylinder whose axis is +X */
export const cylX = (r: number, len: number, seg = 24) => new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2);
export const torusZ = (R: number, r: number, seg = 32, tube = 10) => new THREE.TorusGeometry(R, r, tube, seg);
export const tube = (pts: THREE.Vector3[], r: number, seg = 48, radial = 10) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), seg, r, radial, false);

/** merges geometries after normalising their attributes (position, normal, uv), non-indexed */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const norm = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
    if (!n.attributes.uv) n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((n.attributes.position.count) * 2), 2));
    if (!n.attributes.normal) n.computeVertexNormals();
    n.morphAttributes = {};
    return n;
  });
  const out = mergeGeometries(norm, false)!;
  out.computeBoundingSphere(); out.computeBoundingBox();
  parts.forEach((g) => g.dispose());
  return out;
}

/** matrix of a rotation about Z by `a` then a translation */
export const rotZAt = (a: number, x = 0, y = 0, z = 0) => new THREE.Matrix4().makeRotationZ(a).setPosition(x, y, z);
