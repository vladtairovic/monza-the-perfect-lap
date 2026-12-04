import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { V6, bankDir, sliderCrank, explodeK, partOffset, EXPLODE, SPAN } from './layout';

describe('engine bay layout', () => {
  it('slider-crank: rod length is preserved and TDC/BDC match r + l and l − r', () => {
    for (const b of [0, 1] as const) {
      for (let k = 0; k < 36; k++) {
        const sc = sliderCrank((k / 36) * Math.PI * 2, b);
        expect(Math.hypot(sc.qx - sc.px, sc.qy - sc.py)).toBeCloseTo(V6.rodL, 9);
        // rod angle maps +Y onto pin → piston pin
        const d = new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), sc.rodAngle);
        expect(d.x * V6.rodL).toBeCloseTo(sc.qx - sc.px, 9);
        expect(d.y * V6.rodL).toBeCloseTo(sc.qy - sc.py, 9);
      }
      const beta = Math.atan2(bankDir(b).x, bankDir(b).y);
      expect(sliderCrank(beta, b).s).toBeCloseTo(V6.crankR + V6.rodL, 9);
      expect(sliderCrank(beta + Math.PI, b).s).toBeCloseTo(V6.rodL - V6.crankR, 9);
    }
  });
  it('exploded view: parts at rest for e = 0 and fully out for e = 1', () => {
    for (const id of Object.keys(EXPLODE) as (keyof typeof EXPLODE)[]) {
      expect(partOffset(id, 0).length()).toBe(0);
      expect(EXPLODE[id].delay + SPAN).toBeLessThanOrEqual(1);
      expect(partOffset(id, 1).distanceTo(EXPLODE[id].off)).toBeLessThan(1e-12);
    }
    expect(explodeK(0.5, 0)).toBeGreaterThan(0);
  });
});
