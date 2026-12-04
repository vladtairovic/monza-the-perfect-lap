import { describe, expect, it } from 'vitest';
import { simAudioWeight, LAP_AUDIO_TURN } from './VideoSync';

describe('scene 13 video audio turns', () => {
  it('only one video is audible at a time, alternating every 30 s starting with the simulator', () => {
    expect(simAudioWeight(0)).toBe(1);
    expect(simAudioWeight(15)).toBe(1);
    expect(simAudioWeight(45)).toBe(0);
    expect(simAudioWeight(75)).toBe(1);
    for (let t = 0; t < 90; t += 0.1) { const w = simAudioWeight(t); expect(w).toBeGreaterThanOrEqual(0); expect(w).toBeLessThanOrEqual(1); }
  });
  it('crossfades symmetrically around each turn (no gap, no double audio beyond 0,6 s)', () => {
    expect(simAudioWeight(LAP_AUDIO_TURN)).toBeCloseTo(0.5, 6);
    expect(simAudioWeight(LAP_AUDIO_TURN - 0.31)).toBe(1);
    expect(simAudioWeight(LAP_AUDIO_TURN + 0.31)).toBe(0);
    expect(simAudioWeight(2 * LAP_AUDIO_TURN)).toBeCloseTo(0.5, 6);
  });
});
