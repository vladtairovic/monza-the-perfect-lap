// Pure geometry of the holographic Monza: built from the real racing-line data, no folds, nothing under the glass.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { TrackLineData } from '@/engines/track/TrackLine';
import { buildHoloFrame, buildVolumeGeometry, buildBeamLayout, holoHalfWidths, INNER_RADIUS_FRACTION, SURFACE_ROWS } from './holoTrackGeometry';

const data = JSON.parse(readFileSync('public/data/track/monza-line.json', 'utf8')) as TrackLineData;
const TABLE_TOP = 0.95; const SCALE = 1 / 1400; const EXAG = 3.2;
let minY = Infinity; for (const y of data.y) minY = Math.min(minY, y);
const cx = (Math.min(...data.x) + Math.max(...data.x)) / 2, cz = (Math.min(...data.z) + Math.max(...data.z)) / 2;
const frame = buildHoloFrame(data, {
  scale: SCALE, widthExag: EXAG, fallbackHalfWidth: 6 * EXAG,
  toTable: (x, y, z, out) => out.set((x - cx) * SCALE, TABLE_TOP + 0.05 + (y - minY) * SCALE * 6, (z - cz) * SCALE),
});

describe('holographic circuit geometry', () => {
  it('keeps the racing line of the model as the centre of every cross-section', () => {
    const i = 1234;
    expect(frame.cx[i]).toBeCloseTo((data.x[i] - cx) * SCALE, 6);
    expect(frame.cz[i]).toBeCloseTo((data.z[i] - cz) * SCALE, 6);
    expect(frame.s[frame.n]).toBe(1);
    expect(frame.cx[frame.n]).toBe(frame.cx[0]);
  });

  it('uses the measured paved width (exaggerated) without folding on the inside of corners', () => {
    const { wl, wr, kh } = holoHalfWidths(data, EXAG, 6 * EXAG);
    for (let i = 0; i < wl.length; i++) {
      const R = 1 / Math.max(Math.abs(kh[i]), 1e-6);
      const inner = kh[i] > 0 ? wl[i] : wr[i];
      expect(inner).toBeLessThanOrEqual(INNER_RADIUS_FRACTION * R + 1e-9);
      expect(wl[i]).toBeGreaterThan(0); expect(wr[i]).toBeGreaterThan(0);
    }
  });

  it('never places a vertex at or below the glass (no z-fighting with the table top)', () => {
    const g = buildVolumeGeometry(frame);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) expect(p.getY(i)).toBeGreaterThanOrEqual(TABLE_TOP + 0.004);
    expect(p.count).toBe((frame.n + 1) * (SURFACE_ROWS.length + 4));
  });

  it('aims every projection beam at a clear target on the circuit', () => {
    const apertures = Array.from({ length: 6 }, (_, i) => { const a = (i / 6) * Math.PI * 2 + Math.PI / 6; return new THREE.Vector3(Math.cos(a) * 1.64, TABLE_TOP + 0.034, Math.sin(a) * 1.64); });
    const layout = buildBeamLayout(frame, apertures, TABLE_TOP + 0.006, 2, 0.009);
    expect(layout.params.length).toBeGreaterThanOrEqual(10);
    for (const e of [0, 1, 2, 3, 4, 5]) expect(layout.emitter.filter((x) => x === e).length).toBeGreaterThan(0);
  });
});
