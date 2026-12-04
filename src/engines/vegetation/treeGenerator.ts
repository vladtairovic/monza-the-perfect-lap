import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Procedural tree archetypes (unit height, base at the origin, +Y up).
 * Trunk and branches are tapered cylinders grown recursively; foliage is made of leaf-branch
 * cards (the original track's leaf texture) distributed around branch tips and through a lobed
 * crown volume, with normals bent outward from the canopy centre so the crown shades as a volume
 * instead of flat cards. Every leaf card carries a vertex colour = crown ambient occlusion
 * (darker inside / underneath, bright outer shell) × a small per-card tint.
 *
 * LOD geometry per archetype:
 *  - wood + leaves          → tier A (detailed, casts shadows)
 *  - woodLite + leavesLite  → tier B (intermediate: trunk + main limbs, larger and fewer leaf cards)
 *  - the baked impostor (see Vegetation.ts) → tiers C / D
 */
export type Species = 'plane' | 'oak' | 'poplar';

export interface Archetype {
  species: Species;
  wood: THREE.BufferGeometry;
  /** trunk + main limbs only, for the intermediate LOD */
  woodLite: THREE.BufferGeometry;
  leaves: THREE.BufferGeometry;
  /** low-detail foliage for the intermediate LOD */
  leavesLite: THREE.BufferGeometry;
  /** crown width / height ratio */
  aspect: number;
  /** crown ellipsoid (unit space): centre height and [horizontal, vertical] radii */
  crownCentre: number;
  crownRadius: [number, number];
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

interface Spec {
  trunkLen: number; trunkRadius: number; splitAt: [number, number]; mainBranches: [number, number];
  spread: [number, number]; depth: number; childLen: number; leafSize: number; leavesPerTip: number;
  crownCentre: number; crownRadius: [number, number]; upBias: number; aspect: number; alongLeaves: number;
  fill: number;
}

const SPECS: Record<Species, Spec> = {
  plane: { trunkLen: 0.42, trunkRadius: 0.021, splitAt: [0.3, 0.42], mainBranches: [4, 5], spread: [0.55, 0.95], depth: 3, childLen: 0.62, leafSize: 0.145, leavesPerTip: 14, crownCentre: 0.66, crownRadius: [0.35, 0.36], upBias: 0.55, aspect: 0.72, alongLeaves: 6, fill: 300 },
  oak: { trunkLen: 0.3, trunkRadius: 0.026, splitAt: [0.22, 0.32], mainBranches: [5, 6], spread: [0.8, 1.2], depth: 3, childLen: 0.6, leafSize: 0.15, leavesPerTip: 14, crownCentre: 0.6, crownRadius: [0.43, 0.41], upBias: 0.35, aspect: 0.9, alongLeaves: 6, fill: 300 },
  poplar: { trunkLen: 0.9, trunkRadius: 0.016, splitAt: [0.08, 0.85], mainBranches: [16, 20], spread: [0.22, 0.42], depth: 2, childLen: 0.5, leafSize: 0.1, leavesPerTip: 12, crownCentre: 0.55, crownRadius: [0.135, 0.46], upBias: 0.85, aspect: 0.3, alongLeaves: 4, fill: 210 },
};

const UP = new THREE.Vector3(0, 1, 0);

function cylinder(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, segs: number) {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r1, r0, len, segs, 1, true);
  g.translate(0, len / 2, 0);
  const dir = new THREE.Vector3().subVectors(b, a).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(UP, dir);
  g.applyQuaternion(q); g.translate(a.x, a.y, a.z);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * len * 12);
  return g;
}

function leafCard(centre: THREE.Vector3, size: number, crown: THREE.Vector3, r: () => number, upBias: number, shade: [number, number, number]) {
  const g = new THREE.PlaneGeometry(size, size);
  const out = new THREE.Vector3().subVectors(centre, crown).normalize();
  const n = new THREE.Vector3(r() - 0.5, r() - 0.5 + upBias * 0.3, r() - 0.5).normalize().lerp(out, 0.45).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  const spin = new THREE.Quaternion().setFromAxisAngle(n, r() * Math.PI * 2);
  g.applyQuaternion(q.premultiply(spin));
  g.translate(centre.x, centre.y, centre.z);
  const pos = g.attributes.position as THREE.BufferAttribute; const nor = g.attributes.normal as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).sub(crown).normalize().lerp(UP, 0.3).normalize();
    nor.setXYZ(i, v.x, v.y, v.z);
    col[i * 3] = shade[0]; col[i * 3 + 1] = shade[1]; col[i * 3 + 2] = shade[2];
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

export function generateArchetype(species: Species, seed: number): Archetype {
  const sp = SPECS[species];
  const r = rng(seed);
  const wood: THREE.BufferGeometry[] = [];
  const woodLite: THREE.BufferGeometry[] = [];
  const tips: { p: THREE.Vector3; d: THREE.Vector3; len: number }[] = [];
  const crown = new THREE.Vector3(0, sp.crownCentre, 0);

  // lobed crown: a few random bulges so silhouettes are irregular instead of perfect ellipsoids
  const lobes = Array.from({ length: 5 }, () => ({
    d: new THREE.Vector3(r() - 0.5, (r() - 0.35) * 0.8, r() - 0.5).normalize(),
    a: 0.1 + r() * 0.12,
  }));
  const lobeScale = (dir: THREE.Vector3) => {
    let s = 0.93;
    for (const l of lobes) { const k = Math.max(0, dir.dot(l.d)); s += l.a * k * k * k; }
    return s;
  };
  const tmp = new THREE.Vector3();
  /** normalised ellipsoid radius of p (0 = crown centre, 1 = lobed crown shell) */
  const crownR = (p: THREE.Vector3) => {
    const dx = p.x / sp.crownRadius[0], dy = (p.y - sp.crownCentre) / sp.crownRadius[1], dz = p.z / sp.crownRadius[0];
    tmp.set(dx, dy, dz);
    const len = tmp.length();
    return len / lobeScale(len > 1e-6 ? tmp.multiplyScalar(1 / len) : UP);
  };
  const inCrown = (p: THREE.Vector3) => crownR(p) <= 1.07;
  /** ambient occlusion of a leaf cluster + slight per-card hue jitter */
  const shadeAt = (p: THREE.Vector3): [number, number, number] => {
    const rn = Math.min(1.1, crownR(p));
    const hn = THREE.MathUtils.clamp((p.y - (sp.crownCentre - sp.crownRadius[1])) / (2 * sp.crownRadius[1]), 0, 1);
    const ao = THREE.MathUtils.clamp(0.5 + 0.38 * THREE.MathUtils.smoothstep(rn, 0.25, 1.0) + 0.17 * hn, 0.45, 1.05);
    const t = (r() - 0.5) * 0.14;
    const l = ao * (0.93 + r() * 0.14);
    return [l * (1 + t), l, l * (1 - t * 1.4)];
  };

  const grow = (start: THREE.Vector3, dir: THREE.Vector3, len: number, radius: number, depth: number) => {
    const end = start.clone().addScaledVector(dir, len);
    wood.push(cylinder(start, end, radius, radius * 0.62, depth >= 2 ? 4 : 6));
    if (depth <= 1) woodLite.push(cylinder(start, end, radius, radius * 0.62, 4));
    if (depth >= sp.depth) { tips.push({ p: end, d: dir.clone(), len }); return; }
    const kids = 2 + Math.floor(r() * 2);
    for (let k = 0; k < kids; k++) {
      const t = 0.45 + r() * 0.55;
      const from = start.clone().addScaledVector(dir, len * t);
      const ax = new THREE.Vector3(r() - 0.5, 0, r() - 0.5).normalize();
      const ang = 0.35 + r() * 0.55;
      const nd = dir.clone().applyAxisAngle(ax, ang).lerp(UP, sp.upBias * 0.35).normalize();
      grow(from, nd, len * sp.childLen * (0.75 + r() * 0.4), radius * 0.55, depth + 1);
    }
    if (r() < 0.5) tips.push({ p: end, d: dir.clone(), len });
  };

  const trunkTop = new THREE.Vector3((r() - 0.5) * 0.02, sp.trunkLen, (r() - 0.5) * 0.02);
  wood.push(cylinder(new THREE.Vector3(), trunkTop, sp.trunkRadius * 1.25, sp.trunkRadius * 0.85, 8));
  woodLite.push(cylinder(new THREE.Vector3(), trunkTop, sp.trunkRadius * 1.25, sp.trunkRadius * 0.85, 6));
  if (species === 'poplar') {
    const top = new THREE.Vector3(0, 0.98, 0);
    wood.push(cylinder(trunkTop, top, sp.trunkRadius * 0.85, sp.trunkRadius * 0.2, 6));
    woodLite.push(cylinder(trunkTop, top, sp.trunkRadius * 0.85, sp.trunkRadius * 0.2, 4));
  }
  const nMain = sp.mainBranches[0] + Math.floor(r() * (sp.mainBranches[1] - sp.mainBranches[0] + 1));
  for (let i = 0; i < nMain; i++) {
    const h = species === 'poplar' ? sp.splitAt[0] + (sp.splitAt[1] - sp.splitAt[0]) * (i / nMain) : sp.splitAt[0] + r() * (sp.splitAt[1] - sp.splitAt[0]);
    const from = new THREE.Vector3(0, h, 0);
    const az = (i / nMain) * Math.PI * 2 + r() * 0.8;
    const tilt = sp.spread[0] + r() * (sp.spread[1] - sp.spread[0]);
    const dir = new THREE.Vector3(Math.sin(az) * Math.sin(tilt), Math.cos(tilt), Math.cos(az) * Math.sin(tilt)).normalize();
    const remaining = 1 - h;
    const len = species === 'poplar' ? 0.12 + r() * 0.08 * (1 - i / nMain) : remaining * (0.55 + r() * 0.25);
    grow(from, dir, len, sp.trunkRadius * (species === 'poplar' ? 0.3 : 0.62), 1);
  }

  const cards: THREE.BufferGeometry[] = [];
  const lite: THREE.BufferGeometry[] = [];
  for (const tip of tips) {
    for (let k = 0; k < sp.leavesPerTip; k++) {
      const p = tip.p.clone().add(new THREE.Vector3((r() - 0.5) * 0.11, (r() - 0.35) * 0.09, (r() - 0.5) * 0.11));
      if (!inCrown(p)) continue;
      cards.push(leafCard(p, sp.leafSize * (0.8 + r() * 0.5), crown, r, sp.upBias, shadeAt(p)));
      if (k % 4 === 0) lite.push(leafCard(p, sp.leafSize * 2.2, crown, r, sp.upBias, shadeAt(p)));
    }
    for (let k = 0; k < sp.alongLeaves; k++) {
      const p = tip.p.clone().addScaledVector(tip.d, -tip.len * (0.2 + r() * 0.6)).add(new THREE.Vector3((r() - 0.5) * 0.06, (r() - 0.5) * 0.05, (r() - 0.5) * 0.06));
      if (inCrown(p)) cards.push(leafCard(p, sp.leafSize * (0.75 + r() * 0.4), crown, r, sp.upBias, shadeAt(p)));
    }
  }
  // crown fill: leaf clusters distributed through the whole (lobed) crown volume, denser towards
  // the outer shell, so no tree ever reads as bare dry branches and the silhouette stays full
  const dir = new THREE.Vector3();
  for (let k = 0; k < sp.fill; k++) {
    const u = r(), v = r(), w = 0.45 + 0.55 * Math.cbrt(r());
    const th = u * Math.PI * 2, ph = Math.acos(2 * v - 1);
    dir.set(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
    const ws = w * lobeScale(dir);
    const p = new THREE.Vector3(dir.x * sp.crownRadius[0] * ws, sp.crownCentre + dir.y * sp.crownRadius[1] * ws, dir.z * sp.crownRadius[0] * ws);
    if (p.y < sp.trunkLen * 0.85 && species !== 'poplar') continue;
    cards.push(leafCard(p, sp.leafSize * (1.2 + r() * 0.6), crown, r, sp.upBias, shadeAt(p)));
    if (k % 3 === 0) lite.push(leafCard(p, sp.leafSize * 2.5, crown, r, sp.upBias, shadeAt(p)));
  }
  const woodGeo = mergeGeometries(wood, false)!;
  const woodLiteGeo = mergeGeometries(woodLite, false)!;
  const leafGeo = mergeGeometries(cards, false)!;
  const liteGeo = mergeGeometries(lite.length ? lite : cards.slice(0, 20), false)!;
  for (const g of [...wood, ...woodLite, ...cards, ...lite]) g.dispose();
  for (const g of [woodGeo, woodLiteGeo, leafGeo, liteGeo]) g.computeBoundingSphere();
  return { species, wood: woodGeo, woodLite: woodLiteGeo, leaves: leafGeo, leavesLite: liteGeo, aspect: sp.aspect, crownCentre: sp.crownCentre, crownRadius: [...sp.crownRadius] };
}

/** extent of the impostor cards in archetype unit space (must enclose every archetype) */
export const IMPOSTOR_HALF_WIDTH = 0.6;
export const IMPOSTOR_Y0 = -0.02;
export const IMPOSTOR_Y1 = 1.18;
export const IMPOSTOR_TOP_Y = 0.7;

/**
 * Impostor for distant trees, in the archetypes' unit space (so it uses the very same instance
 * matrix as the 3D tree): two crossed vertical cards + one horizontal crown card that keeps the
 * silhouette in aerial / top-down shots (vertical cards seen from above have no area).
 *  atlas = true : UV v = (row + v) / 3, row 0 = front view (XY card), 1 = side view (ZY card),
 *                 2 = top view; u is shifted per instance to the archetype's atlas column in the shader.
 *  atlas = false: fallback for the original tree-card texture (vertical cards only; the source image
 *                 is stored trunk-up, so v is flipped).
 */
export function impostorGeometry(atlas: boolean): THREE.BufferGeometry {
  const W = IMPOSTOR_HALF_WIDTH * 2, H = IMPOSTOR_Y1 - IMPOSTOR_Y0;
  const front = new THREE.PlaneGeometry(W, H); front.translate(0, (IMPOSTOR_Y0 + IMPOSTOR_Y1) / 2, 0);
  const side = front.clone(); side.rotateY(Math.PI / 2);
  const parts = [front, side];
  if (atlas) { const top = new THREE.PlaneGeometry(W, W); top.rotateX(-Math.PI / 2); top.translate(0, IMPOSTOR_TOP_Y, 0); parts.push(top); }
  parts.forEach((g, row) => {
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, atlas ? (row + uv.getY(i)) / 3 : 1 - uv.getY(i));
  });
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  const nor = g.attributes.normal as THREE.BufferAttribute; const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) { v.set(pos.getX(i), pos.getY(i) - 0.6, pos.getZ(i)).normalize().lerp(UP, 0.5).normalize(); nor.setXYZ(i, v.x, v.y, v.z); }
  g.computeBoundingSphere();
  return g;
}
