// Original score for MONZA — THE PERFECT LAP. Pure data + pure functions (unit-tested).
//
// Key centre: D minor with Phrygian colour (E♭ = ♭2) and a tritone (A♭) for the "spy" tension.
// 100 bpm, 4/4, 16th-note grid. All material below was written for this project; it deliberately
// avoids the well-known chromatic 5–♭6–6–♭6 spy cliché (see hasChromaticCell + tests).
//
// Thematic arc: the plucked "question" motif of stage 1 (D–A–G–E♭) returns transformed as the
// brass-like lead of stage 4 (D–A–G–F), so the climax literally answers the opening mystery.

import type { MusicStage } from './types';
import { STEPS_PER_BAR, layerAmount } from './math';

export type Inst =
  | 'drone'
  | 'pad'
  | 'pluck'
  | 'pulse'
  | 'arp'
  | 'bass'
  | 'stab'
  | 'lead'
  | 'bell'
  | 'kick'
  | 'snare'
  | 'tom'
  | 'hat'
  | 'tick'
  | 'sub'
  | 'riser';

export interface NoteEvent {
  layer: string;
  inst: Inst;
  /** MIDI notes (empty for unpitched percussion). */
  midi: readonly number[];
  /** Duration in 16th steps. */
  steps: number;
  /** Velocity 0..1. */
  vel: number;
  /** Timbre brightness 0..1. */
  bright?: number;
  /** Open hi-hat. */
  open?: boolean;
}

export interface LayerDef {
  id: string;
  /** Minimum intensity at which the layer fades in (0 = always on). */
  threshold: number;
  /** Layer level inside the stage. */
  gain: number;
  /** Reverb send. */
  verb: number;
  /** Ping-pong delay send. */
  delay: number;
}

export type PlayingStage = Exclude<MusicStage, 0>;

export interface StageDef {
  stage: PlayingStage;
  name: string;
  /** Phrase length in bars (the stage loops on it). */
  bars: number;
  /** Overall stage level. */
  gain: number;
  layers: readonly LayerDef[];
  /** Events starting at phrase position `step` (0 .. bars*16-1). */
  events(step: number, intensity: number, rnd: () => number): NoteEvent[];
}

type Cell = readonly [bar: number, step: number, midi: number, steps: number];

function indexCells(cells: readonly Cell[]): Map<number, Cell[]> {
  const m = new Map<number, Cell[]>();
  for (const c of cells) {
    const k = c[0] * STEPS_PER_BAR + c[1];
    const list = m.get(k);
    if (list) list.push(c);
    else m.set(k, [c]);
  }
  return m;
}

// =============================================================== STAGE 1 — mystery / discovery
// Low detuned drone, sparse plucks, a distant pulse, lots of space.
const S1_ROOTS = [38, 39, 38, 34] as const; // D, E♭, D, B♭ — one per 2-bar block
const S1_MOTIF = indexCells([
  // "a pergunta" (the question): D A G E♭ … D F A♭ (♭2 and tritone over the D drone)
  [0, 0, 62, 3], [0, 3, 69, 3], [0, 6, 67, 2], [0, 8, 63, 8],
  [1, 4, 62, 2], [1, 6, 65, 2], [1, 8, 68, 6],
  // "a resposta" (the answer): C B♭ G A … E♭ D
  [4, 0, 72, 3], [4, 3, 70, 3], [4, 6, 67, 2], [4, 8, 69, 8],
  [5, 4, 63, 2], [5, 6, 62, 10],
]);
const S1_ECHO = indexCells([
  [2, 0, 74, 4], [2, 8, 69, 8],
  [6, 0, 70, 4], [6, 8, 65, 8],
]);
const S1_GLINT = indexCells([
  [3, 8, 81, 16],
  [7, 0, 87, 16],
]);

const STAGE_1: StageDef = {
  stage: 1,
  name: 'Mistério / descoberta',
  bars: 8,
  gain: 0.65,
  layers: [
    { id: 'drone', threshold: 0, gain: 0.9, verb: 0.5, delay: 0 },
    { id: 'pulse', threshold: 0, gain: 0.55, verb: 0.35, delay: 0 },
    { id: 'motif', threshold: 0.12, gain: 0.55, verb: 0.45, delay: 0.45 },
    { id: 'echo', threshold: 0.5, gain: 0.4, verb: 0.5, delay: 0.5 },
    { id: 'glint', threshold: 0.4, gain: 0.35, verb: 0.7, delay: 0.3 },
    { id: 'clock', threshold: 0.72, gain: 0.3, verb: 0.2, delay: 0 },
  ],
  events(step, intensity, rnd) {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const s = step % STEPS_PER_BAR;
    const root = S1_ROOTS[Math.floor(bar / 2) % S1_ROOTS.length];
    const out: NoteEvent[] = [];
    if (s === 0 && bar % 2 === 0) {
      out.push({ layer: 'drone', inst: 'drone', midi: [root - 12, root, root + 7], steps: 32, vel: 0.85, bright: 0.15 + 0.35 * intensity });
    }
    if (s === 0) out.push({ layer: 'pulse', inst: 'sub', midi: [root], steps: 4, vel: bar % 2 === 0 ? 0.85 : 0.65 });
    if (s === 3 && intensity >= 0.55) out.push({ layer: 'pulse', inst: 'sub', midi: [root], steps: 2, vel: 0.4 });
    if (s === 8 && intensity >= 0.3) out.push({ layer: 'pulse', inst: 'sub', midi: [root], steps: 4, vel: 0.5 });
    for (const c of S1_MOTIF.get(step) ?? []) {
      out.push({ layer: 'motif', inst: 'pluck', midi: [c[2]], steps: c[3], vel: 0.72 + 0.12 * rnd(), bright: 0.3 + 0.25 * intensity });
    }
    for (const c of S1_ECHO.get(step) ?? []) {
      out.push({ layer: 'echo', inst: 'pluck', midi: [c[2]], steps: c[3], vel: 0.55 + 0.1 * rnd(), bright: 0.25 });
    }
    for (const c of S1_GLINT.get(step) ?? []) {
      out.push({ layer: 'glint', inst: 'bell', midi: [c[2]], steps: c[3], vel: 0.6 });
    }
    if (s % 4 === 0) out.push({ layer: 'clock', inst: 'tick', midi: [], steps: 1, vel: s === 0 ? 0.55 : 0.35, bright: 0.2 });
    return out;
  },
};

// =============================================================== STAGE 2 — scientific investigation
// Steady muted 16th pulse (3+3+3+3+2+2 accents), soft pads, ticking. Sits under narration.
const S2_BLOCKS = [
  { root: 38, pad: [50, 57, 64, 65] }, // Dm(add9)
  { root: 34, pad: [46, 53, 57, 62] }, // B♭maj7
  { root: 43, pad: [43, 50, 53, 57, 58] }, // Gm9
  { root: 45, pad: [45, 52, 57, 62] }, // Asus4
] as const;
const S2_ACCENTS = new Set([0, 3, 6, 9, 12, 14]);

const STAGE_2: StageDef = {
  stage: 2,
  name: 'Investigação científica',
  bars: 8,
  gain: 0.85,
  layers: [
    { id: 'pad', threshold: 0, gain: 0.8, verb: 0.5, delay: 0 },
    { id: 'pulse', threshold: 0, gain: 0.65, verb: 0.15, delay: 0.12 },
    { id: 'tick', threshold: 0.15, gain: 0.45, verb: 0.15, delay: 0 },
    { id: 'low', threshold: 0.45, gain: 0.45, verb: 0.2, delay: 0 },
    { id: 'sparkle', threshold: 0.62, gain: 0.35, verb: 0.5, delay: 0.55 },
  ],
  events(step, intensity, rnd) {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const s = step % STEPS_PER_BAR;
    const blk = S2_BLOCKS[Math.floor(bar / 2) % S2_BLOCKS.length];
    const out: NoteEvent[] = [];
    if (s === 0 && bar % 2 === 0) {
      out.push({ layer: 'pad', inst: 'pad', midi: blk.pad, steps: 32, vel: 0.7, bright: 0.2 + 0.3 * intensity });
      out.push({ layer: 'low', inst: 'drone', midi: [blk.root - 12, blk.root], steps: 32, vel: 0.6, bright: 0.05 });
    }
    const acc = S2_ACCENTS.has(s);
    if (intensity >= 0.3 || s % 2 === 0) {
      out.push({ layer: 'pulse', inst: 'pulse', midi: [blk.root + 12], steps: 1, vel: acc ? 0.9 : 0.4, bright: acc ? 0.35 + 0.3 * intensity : 0.15 });
    }
    if (s % 4 === 0) out.push({ layer: 'tick', inst: 'tick', midi: [], steps: 1, vel: s === 0 ? 0.6 : 0.4, bright: 0.45 });
    if (s % 4 === 2 && intensity >= 0.6) out.push({ layer: 'tick', inst: 'tick', midi: [], steps: 1, vel: 0.22, bright: 0.9 });
    if (bar % 2 === 1 && (s === 0 || s === 6 || s === 12)) {
      const top = blk.pad[blk.pad.length - 1 - s / 6] + 12;
      out.push({ layer: 'sparkle', inst: 'pluck', midi: [top], steps: 2, vel: 0.45 + 0.1 * rnd(), bright: 0.6 });
    }
    return out;
  },
};

// =============================================================== STAGE 3 — building the solution
// Rising progression (one chord per bar), 16th arpeggios that open up, drums that build.
const S3_BARS = [
  { root: 38, chord: [50, 53, 57] }, // Dm
  { root: 39, chord: [51, 55, 58] }, // E♭
  { root: 41, chord: [53, 57, 60] }, // F
  { root: 43, chord: [55, 58, 62] }, // Gm
  { root: 45, chord: [57, 60, 64] }, // Am
  { root: 46, chord: [58, 62, 65] }, // B♭
  { root: 48, chord: [60, 64, 67] }, // C
  { root: 45, chord: [57, 61, 64, 67] }, // A7 → back to Dm
] as const;
const S3_ARP = [0, 2, 1, 3, 2, 4, 3, 5, 4, 6, 5, 3, 4, 2, 3, 1] as const;

function arpTones(chord: readonly number[]): number[] {
  const c = chord.slice(0, 3);
  return [...c, ...c.map((n) => n + 12), c[0] + 24];
}

const STAGE_3: StageDef = {
  stage: 3,
  name: 'Construindo a solução',
  bars: 8,
  gain: 0.8,
  layers: [
    { id: 'pad', threshold: 0, gain: 0.7, verb: 0.45, delay: 0 },
    { id: 'arp', threshold: 0, gain: 0.55, verb: 0.3, delay: 0.3 },
    { id: 'bass', threshold: 0.25, gain: 0.55, verb: 0.05, delay: 0 },
    { id: 'kick', threshold: 0.35, gain: 0.7, verb: 0.05, delay: 0 },
    { id: 'hat', threshold: 0.5, gain: 0.35, verb: 0.1, delay: 0 },
    { id: 'snare', threshold: 0.6, gain: 0.5, verb: 0.25, delay: 0 },
    { id: 'riser', threshold: 0.4, gain: 0.45, verb: 0.3, delay: 0 },
  ],
  events(step, intensity, rnd) {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const s = step % STEPS_PER_BAR;
    const b = S3_BARS[bar % S3_BARS.length];
    const prog = bar / (S3_BARS.length - 1);
    const out: NoteEvent[] = [];
    if (s === 0) out.push({ layer: 'pad', inst: 'pad', midi: b.chord, steps: 16, vel: 0.6, bright: 0.2 + 0.4 * prog + 0.2 * intensity });
    const tones = arpTones(b.chord);
    out.push({
      layer: 'arp',
      inst: 'arp',
      midi: [tones[S3_ARP[s]] + 12],
      steps: 1,
      vel: (s % 4 === 0 ? 0.85 : 0.55) + 0.08 * rnd(),
      bright: 0.2 + 0.45 * prog + 0.3 * intensity,
    });
    if (s % 2 === 0) {
      out.push({ layer: 'bass', inst: 'bass', midi: [s === 6 || s === 14 ? b.root + 12 : b.root], steps: 2, vel: s % 4 === 0 ? 0.9 : 0.6, bright: 0.2 + 0.3 * prog });
    }
    if (s === 0 || s === 8 || (intensity >= 0.7 && (s === 4 || s === 12))) {
      out.push({ layer: 'kick', inst: 'kick', midi: [], steps: 1, vel: s === 0 ? 0.95 : 0.8 });
    }
    if (s % 4 === 2) out.push({ layer: 'hat', inst: 'hat', midi: [], steps: 1, vel: 0.55 });
    else if (s % 2 === 1 && intensity >= 0.75) out.push({ layer: 'hat', inst: 'hat', midi: [], steps: 1, vel: 0.25 });
    if (bar === 7) {
      if (s >= 8 || s % 2 === 0) out.push({ layer: 'snare', inst: 'snare', midi: [], steps: 1, vel: 0.25 + 0.65 * (s / 15) });
    } else if (bar >= 4 && intensity >= 0.85 && (s === 4 || s === 12)) {
      out.push({ layer: 'snare', inst: 'snare', midi: [], steps: 1, vel: 0.7 });
    }
    if (bar === 6 && s === 0) out.push({ layer: 'riser', inst: 'riser', midi: [], steps: 32, vel: 0.7 });
    return out;
  },
};

// =============================================================== STAGE 4 — climax / proof
// Driving bass ostinato, full synth kit, brass-like stabs, the motif reborn as a lead.
const S4_BARS = [
  { root: 38, stab: [62, 65, 69, 74] }, // Dm
  { root: 34, stab: [58, 62, 65, 70] }, // B♭
  { root: 36, stab: [60, 64, 67, 72] }, // C
  { root: 38, stab: [62, 65, 69, 74] }, // Dm
  { root: 38, stab: [62, 65, 69, 74] }, // Dm
  { root: 34, stab: [58, 62, 65, 70] }, // B♭
  { root: 36, stab: [60, 64, 67, 72] }, // C
  { root: 39, stab: [63, 67, 70, 75] }, // E♭ (♭II) → Phrygian cadence back to Dm
] as const;
const S4_OSTINATO = [0, 0, 12, 0, 0, 0, 7, 0, 0, 0, 12, 0, 7, 0, 12, 7] as const;
const S4_OST_VEL = [1, 0.55, 0.8, 0.55, 0.9, 0.55, 0.8, 0.55, 1, 0.55, 0.8, 0.55, 0.9, 0.6, 0.85, 0.7] as const;
const S4_STAB_EVEN = new Map<number, readonly [number, number]>([
  [0, [3, 1]],
  [6, [2, 0.8]],
  [10, [2, 0.85]],
]);
const S4_STAB_ODD = new Map<number, readonly [number, number]>([
  [0, [6, 0.95]],
  [14, [2, 0.7]],
]);
const S4_TOMS = [57, 57, 52, 52, 48, 48, 45, 45] as const;
const S4_LEAD = indexCells([
  [0, 0, 74, 3], [0, 3, 81, 3], [0, 6, 79, 2], [0, 8, 77, 8], // D A G F — the question, answered
  [1, 0, 74, 8], [1, 8, 77, 4], [1, 12, 79, 4],
  [2, 0, 79, 6], [2, 6, 76, 2], [2, 8, 72, 8],
  [3, 0, 74, 16],
  [4, 0, 74, 3], [4, 3, 81, 3], [4, 6, 79, 2], [4, 8, 84, 8],
  [5, 0, 82, 8], [5, 8, 81, 4], [5, 12, 77, 4],
  [6, 0, 79, 6], [6, 6, 76, 2], [6, 8, 79, 8],
  [7, 0, 75, 8], [7, 8, 79, 4], [7, 12, 82, 4],
]);

const STAGE_4: StageDef = {
  stage: 4,
  name: 'Clímax / prova',
  bars: 8,
  gain: 0.85,
  layers: [
    { id: 'bass', threshold: 0, gain: 0.6, verb: 0.04, delay: 0 },
    { id: 'kick', threshold: 0, gain: 0.75, verb: 0.04, delay: 0 },
    { id: 'snare', threshold: 0.2, gain: 0.5, verb: 0.22, delay: 0 },
    { id: 'hat', threshold: 0.3, gain: 0.32, verb: 0.08, delay: 0 },
    { id: 'stab', threshold: 0.15, gain: 0.5, verb: 0.35, delay: 0.12 },
    { id: 'lead', threshold: 0.55, gain: 0.42, verb: 0.35, delay: 0.25 },
    { id: 'pad', threshold: 0.4, gain: 0.35, verb: 0.4, delay: 0 },
    { id: 'tom', threshold: 0.7, gain: 0.55, verb: 0.2, delay: 0 },
    { id: 'boom', threshold: 0.5, gain: 0.6, verb: 0.4, delay: 0 },
    { id: 'riser', threshold: 0.8, gain: 0.4, verb: 0.3, delay: 0 },
  ],
  events(step, intensity, rnd) {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const s = step % STEPS_PER_BAR;
    const b = S4_BARS[bar % S4_BARS.length];
    const out: NoteEvent[] = [];
    out.push({ layer: 'bass', inst: 'bass', midi: [b.root + S4_OSTINATO[s]], steps: 1, vel: S4_OST_VEL[s], bright: 0.35 + 0.4 * intensity });
    if (s % 4 === 0) out.push({ layer: 'kick', inst: 'kick', midi: [], steps: 1, vel: 1 });
    if (bar % 4 === 3 && intensity >= 0.6 && (s === 14 || s === 15)) out.push({ layer: 'kick', inst: 'kick', midi: [], steps: 1, vel: 0.7 });
    if (s === 4 || s === 12) out.push({ layer: 'snare', inst: 'snare', midi: [], steps: 1, vel: 0.9 });
    if (s === 15 && intensity >= 0.7) out.push({ layer: 'snare', inst: 'snare', midi: [], steps: 1, vel: 0.25 });
    if (s === 14 && intensity >= 0.6) out.push({ layer: 'hat', inst: 'hat', midi: [], steps: 1, vel: 0.45, open: true });
    else out.push({ layer: 'hat', inst: 'hat', midi: [], steps: 1, vel: s % 2 === 0 ? 0.5 : 0.25 + 0.05 * rnd() });
    const stab = (bar % 2 === 0 ? S4_STAB_EVEN : S4_STAB_ODD).get(s);
    if (stab) {
      const chord = s === 14 ? S4_BARS[(bar + 1) % S4_BARS.length].stab : b.stab; // pickup anticipates next chord
      out.push({ layer: 'stab', inst: 'stab', midi: chord, steps: stab[0], vel: stab[1] });
    }
    for (const c of S4_LEAD.get(step) ?? []) {
      out.push({ layer: 'lead', inst: 'lead', midi: [c[2]], steps: c[3], vel: 0.8 + 0.1 * rnd() });
    }
    if (s === 0) out.push({ layer: 'pad', inst: 'pad', midi: [b.root + 12, b.root + 19, b.root + 24], steps: 16, vel: 0.5, bright: 0.5 });
    if (bar === 7 && s >= 8) out.push({ layer: 'tom', inst: 'tom', midi: [S4_TOMS[s - 8]], steps: 1, vel: 0.6 + 0.05 * (s - 8) });
    if (bar === 0 && s === 0) out.push({ layer: 'boom', inst: 'sub', midi: [b.root], steps: 8, vel: 1 });
    if (bar === 6 && s === 0) out.push({ layer: 'riser', inst: 'riser', midi: [], steps: 32, vel: 0.7 });
    return out;
  },
};

export const STAGES: Readonly<Record<PlayingStage, StageDef>> = {
  1: STAGE_1,
  2: STAGE_2,
  3: STAGE_3,
  4: STAGE_4,
};

// =============================================================== analysis helpers (tests / docs)
export const MELODIC_INSTRUMENTS: readonly Inst[] = ['pluck', 'lead', 'bell'];

/** Every melodic note of a stage phrase, in order, at full intensity. */
export function melodicLine(stage: PlayingStage): number[] {
  const def = STAGES[stage];
  const rnd = (): number => 0.5;
  const line: number[] = [];
  for (let st = 0; st < def.bars * STEPS_PER_BAR; st++) {
    for (const e of def.events(st, 1, rnd)) {
      if (MELODIC_INSTRUMENTS.includes(e.inst) && e.midi.length > 0) line.push(e.midi[0]);
    }
  }
  return line;
}

/** Detects the chromatic cell x, x+1, x+2, x+1 — a famous spy-film signature we deliberately avoid. */
export function hasChromaticCell(line: readonly number[]): boolean {
  for (let i = 0; i + 3 < line.length; i++) {
    if (line[i + 1] - line[i] === 1 && line[i + 2] - line[i + 1] === 1 && line[i + 3] - line[i + 2] === -1) return true;
  }
  return false;
}

/** Weighted "energy" of one phrase per bar: Σ vel × layer gain × stage gain over audible layers. */
export function stageEnergy(stage: PlayingStage, intensity: number): number {
  const def = STAGES[stage];
  const rnd = (): number => 0.5;
  const gains = new Map(def.layers.map((l) => [l.id, l.gain * layerAmount(intensity, l.threshold)]));
  let sum = 0;
  for (let st = 0; st < def.bars * STEPS_PER_BAR; st++) {
    for (const e of def.events(st, intensity, rnd)) sum += e.vel * (gains.get(e.layer) ?? 0) * Math.max(1, e.midi.length * 0.5);
  }
  return (sum * def.gain) / def.bars;
}
