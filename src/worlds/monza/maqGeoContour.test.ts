import { describe, expect, it } from 'vitest';
import { isoOutline, isoResidual, loopLength, marchingSquares, sampleGrid, signedArea, type ScalarGrid } from './maqGeoContour';

/** distance field (m) to a union of disks, on a 4 m grid, like boundary.ts */
function diskField(disks: [number, number, number][], W = 140, H = 120, cell = 4, minX = -280, minZ = -240): ScalarGrid {
  const values = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = minX + (i + 0.5) * cell, z = minZ + (j + 0.5) * cell;
    let d = Infinity;
    for (const [cx, cz, r] of disks) d = Math.min(d, Math.max(0, Math.hypot(x - cx, z - cz) - r));
    values[j * W + i] = d;
  }
  return { W, H, minX, minZ, cell, values };
}

describe('maquette iso-contours', () => {
  it('extracts one closed loop at dist = keep around a disk region', () => {
    const g = diskField([[0, 0, 60]]);
    const loops = marchingSquares(g, 70);
    expect(loops.length).toBe(1);
    const L = loopLength(loops[0]);
    expect(Math.abs(L - 2 * Math.PI * 130) / (2 * Math.PI * 130)).toBeLessThan(0.01);
    for (let i = 0; i < loops[0].x.length; i++) expect(Math.abs(Math.hypot(loops[0].x[i], loops[0].z[i]) - 130)).toBeLessThan(0.6);
  });

  it('clean outline: smoothed, resampled, back on the iso-line and oriented (field grows to the right)', () => {
    const g = diskField([[0, 0, 60]]);
    const [o] = isoOutline(g, 70, { step: 3 });
    expect(isoResidual(o, g, 70)).toBeLessThan(0.35);
    const n = o.x.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n; const tx = o.x[j] - o.x[i], tz = o.z[j] - o.z[i]; const tl = Math.hypot(tx, tz);
      expect(Math.abs(tl - 3)).toBeLessThan(0.2);
      const nx = tz / tl, nz = -tx / tl;
      expect(sampleGrid(g, o.x[i] + nx * 3, o.z[i] + nz * 3)).toBeGreaterThan(sampleGrid(g, o.x[i] - nx * 3, o.z[i] - nz * 3));
    }
    // for an outer boundary the region is on the left: with x right and z down this is a positive shoelace area
    expect(signedArea(o)).toBeGreaterThan(0);
  });

  it('keeps separate islands and drops loops shorter than minLength', () => {
    const g = diskField([[-150, 0, 40], [170, 120, 2]]);
    const all = marchingSquares(g, 20);
    expect(all.length).toBe(2);
    const kept = isoOutline(g, 20, { minLength: 200 });
    expect(kept.length).toBe(1);
    expect(Math.abs(loopLength(kept[0]) - 2 * Math.PI * 60)).toBeLessThan(4);
  });

  it('merges overlapping regions into a single outline with a smooth concave waist', () => {
    const g = diskField([[-60, 0, 40], [60, 0, 40]]);
    const loops = isoOutline(g, 30);
    expect(loops.length).toBe(1);
    expect(isoResidual(loops[0], g, 30)).toBeLessThan(0.5);
  });
});
