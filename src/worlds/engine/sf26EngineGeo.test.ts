import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildSf26Engine, classifyPiece, connectedPieces, sf26PartOffset, SF26_EXPLODE, SF26_SPAN, subGeometry, trianglesInBox, ENGINE_BOX } from './sf26EngineGeo';

/** small quads (two triangles each) centred at the given car-local points */
function quads(centres: [number, number, number][]) {
  const pos: number[] = []; const idx: number[] = [];
  centres.forEach(([x, y, z], q) => {
    const b = q * 4; const s = 0.02;
    pos.push(x - s, y - s, z, x + s, y - s, z, x + s, y + s, z, x - s, y + s, z);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0.5), 2));
  g.setIndex(idx);
  return g;
}

describe('SF-26 engine cut-out', () => {
  it('keeps only triangles inside the engine box and splits them into connected pieces', () => {
    const g = quads([[0, 0.5, -0.9], [0.25, 0.4, -0.8], [0, 0.5, 1.5]]); // last one = cockpit, outside
    const tris = trianglesInBox(g, ENGINE_BOX);
    expect(tris).toEqual([0, 1, 2, 3]);
    const pieces = connectedPieces(g, tris);
    expect(pieces.length).toBe(2);
    expect(pieces.every((p) => p.n === 2)).toBe(true);
  });
  it('classifies pieces into the exploded-view parts by position', () => {
    const piece = (c: [number, number, number], minZ = c[2] - 0.05) => ({ tris: [], n: 1, centroid: new THREE.Vector3(...c), box: new THREE.Box3(new THREE.Vector3(c[0] - 0.05, c[1] - 0.05, minZ), new THREE.Vector3(c[0] + 0.05, c[1] + 0.05, c[2] + 0.05)) });
    expect(classifyPiece(piece([0, 0.5, -0.9], -1.5))).toBe('rear');
    expect(classifyPiece(piece([0, 0.75, -0.9]))).toBe('top');
    expect(classifyPiece(piece([0, 0.5, -0.4]))).toBe('front');
    expect(classifyPiece(piece([0.2, 0.5, -0.9]))).toBe('left');
    expect(classifyPiece(piece([-0.2, 0.5, -0.9]))).toBe('right');
    expect(classifyPiece(piece([0, 0.45, -0.9]))).toBe('core');
  });
  it('sub-geometry copies attributes, re-indexes and re-centres', () => {
    const g = quads([[0, 0.5, -0.9]]);
    const sub = subGeometry(g, [0, 1], new THREE.Vector3(0, 0.5, -0.9));
    expect(sub.index!.count).toBe(6);
    expect(sub.attributes.position.count).toBe(4);
    expect(sub.attributes.uv.count).toBe(4);
    sub.computeBoundingBox();
    expect(sub.boundingBox!.getCenter(new THREE.Vector3()).length()).toBeLessThan(1e-6);
  });
  it('builds all six parts and explodes them from rest (e = 0) to the full offset (e = 1)', () => {
    const e = buildSf26Engine(quads([[0, 0.45, -0.9], [0.25, 0.45, -0.9], [-0.25, 0.45, -0.9], [0, 0.75, -0.9], [0, 0.45, -0.4]]));
    expect(Object.keys(e.parts).sort()).toEqual(['core', 'front', 'left', 'rear', 'right', 'top']);
    expect(e.parts.core.tris + e.parts.left.tris + e.parts.right.tris + e.parts.top.tris + e.parts.front.tris).toBe(10);
    for (const id of Object.keys(SF26_EXPLODE) as (keyof typeof SF26_EXPLODE)[]) {
      expect(sf26PartOffset(id, 0).length()).toBe(0);
      expect(SF26_EXPLODE[id].delay + SF26_SPAN).toBeLessThanOrEqual(1);
      expect(sf26PartOffset(id, 1).distanceTo(SF26_EXPLODE[id].off)).toBeLessThan(1e-12);
    }
  });
});
