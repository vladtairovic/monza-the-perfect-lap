// Manual listening bench for the audio engine + an offline self-test (levels, engine harmonics,
// sfx cleanup, stage crossfade). Open http://localhost:5173/src/engines/audio/demo.html (npm run dev).

import { audio, SFX_NAMES, type MusicStage, type SfxName } from './index';
import { AudioGraph } from './context';
import { STAGES, type PlayingStage } from './composition';
import { EngineSynth } from './engine';
import { Score } from './score';
import { SfxPlayer } from './sfx';
import { firingFrequency, gainToDb } from './math';

const app = document.getElementById('app') as HTMLElement;

// ------------------------------------------------------------------ tiny DOM helpers
function section(title: string, wide = false): HTMLElement {
  const s = document.createElement('section');
  if (wide) s.className = 'wide';
  const h = document.createElement('h2');
  h.textContent = title;
  s.append(h);
  app.append(s);
  return s;
}

function row(parent: HTMLElement): HTMLElement {
  const r = document.createElement('div');
  r.className = 'row';
  parent.append(r);
  return r;
}

function button(parent: HTMLElement, label: string, onClick: (b: HTMLButtonElement) => void, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener('click', () => onClick(b));
  parent.append(b);
  return b;
}

function slider(
  parent: HTMLElement,
  label: string,
  min: number,
  max: number,
  step: number,
  value: number,
  onInput: (v: number) => void,
  fmt: (v: number) => string = (v) => v.toFixed(2),
): HTMLInputElement {
  const l = document.createElement('label');
  l.className = 'slider';
  const name = document.createElement('span');
  name.textContent = label;
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  const out = document.createElement('span');
  out.textContent = fmt(value);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = fmt(v);
    onInput(v);
  });
  l.append(name, input, out);
  parent.append(l);
  return input;
}

const report = (() => {
  const s = section('Relatório', true);
  const pre = document.createElement('pre');
  pre.id = 'report';
  s.append(pre);
  return pre;
})();

function log(line: string): void {
  report.textContent += `${line}\n`;
  report.scrollTop = report.scrollHeight;
}

// ------------------------------------------------------------------ pre-init contract check
function preInitSmoke(): string {
  try {
    audio.setMusicStage(1, 1);
    audio.setMusicIntensity(0.4);
    audio.duck(0.3);
    audio.engine.set({ rpm: 9000, throttle: 0.5, speed: 50, gear: 4 });
    audio.engine.setPresence(0.5);
    audio.wind(40);
    audio.tyres(0.2);
    audio.kerb(true, 40);
    audio.sfx('impact');
    audio.silence(1);
    audio.setPlaybackRate(0.5);
    audio.setMasterVolume(0.8);
    void audio.isMuted();
    // undo, so pressing "Iniciar" starts from a clean state
    audio.setMusicStage(0);
    audio.duck(0);
    audio.wind(0);
    audio.tyres(0);
    audio.kerb(false);
    audio.engine.setPresence(1);
    audio.setPlaybackRate(1);
    audio.setMasterVolume(0.9);
    return `pre-init API calls: OK (ready=${audio.ready})`;
  } catch (err) {
    return `pre-init API calls: THREW ${String(err)}`;
  }
}

// ------------------------------------------------------------------ master
const master = section('Áudio');
const r0 = row(master);
const muteBtn = button(r0, '', () => {
  audio.toggleMute();
  syncMute();
});
function syncMute(): void {
  muteBtn.textContent = audio.isMuted() ? 'Som: mudo' : 'Som: ligado';
  muteBtn.classList.toggle('on', !audio.isMuted());
}
button(
  r0,
  'Iniciar áudio',
  async (b) => {
    await audio.init();
    b.textContent = audio.ready ? 'Áudio pronto' : 'Áudio bloqueado (clique de novo)';
    b.classList.toggle('on', audio.ready);
  },
  'primary',
);
button(r0, 'Parar tudo', () => audio.stopAll(0.8));
syncMute();
slider(master, 'Volume', 0, 1, 0.01, 0.9, (v) => audio.setMasterVolume(v));
const status = document.createElement('pre');
master.append(status);

// ------------------------------------------------------------------ music
const music = section('Música');
const r1 = row(music);
const stageButtons: HTMLButtonElement[] = [];
const stageNames = ['0 · silêncio', ...([1, 2, 3, 4] as PlayingStage[]).map((s) => `${s} · ${STAGES[s].name}`)];
stageNames.forEach((name, i) => {
  stageButtons.push(
    button(r1, name, () => {
      audio.setMusicStage(i as MusicStage, Number(fadeInput.value));
      stageButtons.forEach((b, k) => b.classList.toggle('on', k === i));
    }),
  );
});
const fadeInput = slider(music, 'Crossfade (s)', 0.1, 6, 0.1, 2, () => undefined, (v) => `${v.toFixed(1)} s`);
slider(music, 'Intensidade', 0, 1, 0.01, 0.5, (v) => audio.setMusicIntensity(v));
slider(music, 'Duck', 0, 1, 0.01, 0, (v) => audio.duck(v, 0.4));
slider(music, 'Slow-motion', 0.1, 1, 0.01, 1, (v) => audio.setPlaybackRate(v), (v) => `${v.toFixed(2)}×`);
const r1b = row(music);
button(r1b, 'Silêncio 2 s', () => audio.silence(2, 0.08));
button(r1b, 'Silêncio 4 s', () => audio.silence(4, 0.3));

// ------------------------------------------------------------------ sfx
const fx = section('Efeitos');
const r2 = row(fx);
for (const name of SFX_NAMES) button(r2, name, () => audio.sfx(name));
const fxPan = slider(fx, 'Pan', -1, 1, 0.01, 0, () => undefined);
const fxPitch = slider(fx, 'Pitch', 0.5, 2, 0.01, 1, () => undefined, (v) => `${v.toFixed(2)}×`);
const r2b = row(fx);
button(r2b, 'Tocar com pan/pitch: reveal', () => audio.sfx('reveal', { pan: Number(fxPan.value), pitch: Number(fxPitch.value) }));
button(r2b, 'Spam data-tick 60 fps × 1 s', () => {
  let n = 0;
  const id = setInterval(() => {
    audio.sfx('data-tick' as SfxName);
    if (++n >= 60) clearInterval(id);
  }, 1000 / 60);
});

// ------------------------------------------------------------------ engine
const eng = section('Motor (V6 1.6 turbo-híbrido)');
const state = { rpm: 9000, throttle: 0.6, speed: 50, gear: 4, presence: 1, auto: false };
const pushEngine = (): void => audio.engine.set({ rpm: state.rpm, throttle: state.throttle, speed: state.speed, gear: state.gear });
const r3 = row(eng);
button(r3, 'Ligar', () => {
  audio.engine.start();
  pushEngine();
});
button(r3, 'Desligar', () => audio.engine.stop(1));
const autoBtn = button(r3, 'Volta automática', (b) => {
  state.auto = !state.auto;
  b.classList.toggle('on', state.auto);
  if (state.auto) {
    audio.engine.start();
    lap.t = 0;
  } else {
    audio.wind(0);
    audio.tyres(0);
    audio.kerb(false);
  }
});
const rpmInput = slider(eng, 'RPM', 4000, 13000, 10, state.rpm, (v) => {
  state.rpm = v;
  pushEngine();
}, (v) => v.toFixed(0));
const thInput = slider(eng, 'Acelerador', 0, 1, 0.01, state.throttle, (v) => {
  state.throttle = v;
  pushEngine();
});
slider(eng, 'Presença', 0, 1, 0.01, 1, (v) => audio.engine.setPresence(v), (v) => (v < 0.3 ? 'longe' : v > 0.8 ? 'onboard' : v.toFixed(2)));
const r3b = row(eng);
const gearButtons: HTMLButtonElement[] = [];
for (let gg = 1; gg <= 8; gg++) {
  gearButtons.push(
    button(r3b, `${gg}ª`, () => {
      state.gear = gg;
      pushEngine();
      syncGear();
    }),
  );
}
function syncGear(): void {
  gearButtons.forEach((b, i) => b.classList.toggle('on', i + 1 === state.gear));
}
syncGear();

// simple scripted lap: full throttle through the gears, hard braking with downshifts, a kerb hit
const RATIO = [0, 2.6, 3.5, 4.3, 5.0, 5.7, 6.4, 7.1, 7.9]; // m/s per 1000 rpm
const lap = { t: 0, phase: 'accel' as 'accel' | 'brake' | 'corner', phaseT: 0, last: performance.now() };
function lapStep(now: number): void {
  const dt = Math.min(0.05, (now - lap.last) / 1000);
  lap.last = now;
  if (state.auto) {
    lap.phaseT += dt;
    let slip = 0;
    if (lap.phase === 'accel') {
      state.throttle = 1;
      state.speed += 14 * (1 - state.speed / 100) * dt;
      if (lap.phaseT > 8) (lap.phase = 'brake'), (lap.phaseT = 0);
    } else if (lap.phase === 'brake') {
      state.throttle = 0;
      state.speed = Math.max(22, state.speed - 38 * dt);
      slip = lap.phaseT < 0.4 ? 0.3 : 0.05;
      if (lap.phaseT > 2.2) (lap.phase = 'corner'), (lap.phaseT = 0);
    } else {
      state.throttle = 0.45;
      state.speed += 2 * dt;
      slip = 0.45;
      audio.kerb(lap.phaseT > 0.6 && lap.phaseT < 1.0, state.speed);
      if (lap.phaseT > 1.6) {
        lap.phase = 'accel';
        lap.phaseT = 0;
        audio.kerb(false);
      }
    }
    let rpm = (state.speed / RATIO[state.gear]) * 1000;
    if (state.throttle > 0.5 && rpm > 11800 && state.gear < 8) state.gear++;
    if (state.throttle < 0.5 && rpm < 7200 && state.gear > 1) state.gear--;
    rpm = Math.max(4200, Math.min(12800, (state.speed / RATIO[state.gear]) * 1000));
    state.rpm = rpm;
    pushEngine();
    audio.wind(state.speed);
    audio.tyres(slip);
    rpmInput.value = String(Math.round(rpm));
    thInput.value = String(state.throttle);
    syncGear();
  }
  status.textContent = JSON.stringify(audio.debug(), null, 1).replace(/[{}"]/g, '').trim();
  requestAnimationFrame(lapStep);
}
requestAnimationFrame(lapStep);

// ------------------------------------------------------------------ ambience
const amb = section('Ambiente');
slider(amb, 'Vento (m/s)', 0, 100, 1, 0, (v) => audio.wind(v), (v) => `${v.toFixed(0)} · ${(v * 3.6).toFixed(0)} km/h`);
slider(amb, 'Pneus (slip)', 0, 1, 0.01, 0, (v) => audio.tyres(v));
const r4 = row(amb);
button(r4, 'Zebra', (b) => {
  const on = !b.classList.contains('on');
  b.classList.toggle('on', on);
  audio.kerb(on, 55);
});

// ------------------------------------------------------------------ offline self-test
interface Levels {
  peakDb: number;
  rmsDb: number;
}

function levels(buf: AudioBuffer, from: number, to = buf.duration): Levels {
  let peak = 0;
  let sum = 0;
  let n = 0;
  const a = Math.floor(from * buf.sampleRate);
  const b = Math.min(buf.length, Math.floor(to * buf.sampleRate));
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = a; i < b; i++) {
      const x = d[i];
      const ax = Math.abs(x);
      if (ax > peak) peak = ax;
      sum += x * x;
      n++;
    }
  }
  return { peakDb: gainToDb(peak), rmsDb: gainToDb(Math.sqrt(sum / Math.max(1, n))) };
}

/** Hann-windowed Goertzel magnitude of one frequency. */
function tone(d: Float32Array, start: number, len: number, freq: number, sr: number): number {
  const k = 2 * Math.cos((2 * Math.PI * freq) / sr);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < len; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1));
    const s = d[start + i] * w + k * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / len;
}

/** Offline graph with the limiter bypassed so we see the real (pre-limiter) gain staging. */
function offline(seconds: number): { ctx: OfflineAudioContext; g: AudioGraph } {
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.ceil(48000 * seconds), sampleRate: 48000 });
  const g = new AudioGraph(ctx);
  g.limiter.disconnect();
  g.muteGain.disconnect();
  g.muteGain.connect(ctx.destination);
  return { ctx, g };
}

const fmt = (l: Levels): string => `pico ${l.peakDb.toFixed(1).padStart(6)} dBFS · RMS ${l.rmsDb.toFixed(1).padStart(6)} dBFS`;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function runOfflineTests(): Promise<string[]> {
  const out: string[] = [];
  const push = (s: string): void => {
    out.push(s);
    log(s);
  };
  push('— Música (20 s por render, medido de 4 s a 20 s, pré-limitador)');
  for (const stage of [1, 2, 3, 4] as PlayingStage[]) {
    for (const intensity of [0.2, 0.9]) {
      const { ctx, g } = offline(20);
      const score = new Score(g, { realtime: false });
      score.setIntensity(intensity);
      score.setStage(stage, 0.05);
      score.renderUntil(20);
      const buf = await ctx.startRendering();
      push(`estágio ${stage} int ${intensity.toFixed(1)}: ${fmt(levels(buf, 4))} · notas ${score.notesScheduled}`);
    }
  }

  push('— Crossfade 1→3 pedido em t=5 s (quantizado ao compasso), fade 2 s');
  {
    const { ctx, g } = offline(14);
    const score = new Score(g, { realtime: false });
    score.setIntensity(0.6);
    score.setStage(1, 0.05);
    score.renderUntil(5.2);
    const sw = ctx.suspend(5).then(() => {
      score.setStage(3, 2);
      score.setStage(3, 2); // idempotent: must not stack a second instance
      score.renderUntil(14);
      push(`  estágios ativos após o pedido duplicado: [${score.playing.join(', ')}] (esperado: 1 até o compasso, depois 3)`);
      return ctx.resume();
    });
    const buf = await ctx.startRendering();
    await sw;
    push(`  0–5 s (estágio 1): ${fmt(levels(buf, 1, 5))}`);
    push(`  10–14 s (estágio 3): ${fmt(levels(buf, 10, 14))}`);
    push(`  estágios ativos no fim: [${score.playing.join(', ')}]`);
  }

  push('— Motor (1.5 s, acelerador 1, onboard): energia nas ordens vs. sonda fora da grade');
  for (const rpm of [5000, 9000, 12500]) {
    const { ctx, g } = offline(1.6);
    const e = new EngineSynth(g);
    e.set({ rpm, throttle: 1, speed: 70, gear: 6 });
    e.start();
    const buf = await ctx.startRendering();
    const f = firingFrequency(rpm);
    const d = buf.getChannelData(0);
    const sr = buf.sampleRate;
    const start = Math.floor(0.4 * sr);
    const len = Math.floor(1.0 * sr);
    const probe = tone(d, start, len, f * (13 / 12), sr); // halfway between cam-order lines
    const db = (x: number): string => (gainToDb(x) - gainToDb(probe)).toFixed(1).padStart(5);
    push(
      `  ${rpm} rpm (f=${f.toFixed(1)} Hz): ${fmt(levels(buf, 0.4))} | f/2 +${db(tone(d, start, len, f / 2, sr))} dB · f +${db(tone(d, start, len, f, sr))} dB · 2f +${db(tone(d, start, len, 2 * f, sr))} dB · 3f +${db(tone(d, start, len, 3 * f, sr))} dB`,
    );
  }

  push('— Efeitos (3 s cada, pré-limitador) + limpeza automática de vozes');
  for (const name of SFX_NAMES) {
    const { ctx, g } = offline(3);
    const p = new SfxPlayer(g);
    p.play(name);
    const buf = await ctx.startRendering();
    await wait(30);
    push(`  ${name.padEnd(10)} ${fmt(levels(buf, 0))} · vozes vivas após render: ${p.count}`);
  }
  {
    const { ctx, g } = offline(1.2);
    const p = new SfxPlayer(g);
    let granted = 0;
    for (let i = 0; i < 60; i++) if (p.play('data-tick')) granted++; // same instant → limiter
    await ctx.startRendering();
    push(`  limitador: 60 pedidos simultâneos de data-tick → ${granted} voz(es) criada(s)`);
  }
  push('— fim');
  return out;
}

// ------------------------------------------------------------------ diagnostics section
const diag = section('Diagnóstico');
const r5 = row(diag);
button(r5, 'Teste offline (níveis / harmônicos)', async (b) => {
  b.disabled = true;
  try {
    await runOfflineTests();
  } catch (err) {
    log(`ERRO: ${String(err)}`);
  }
  b.disabled = false;
});
button(r5, 'Tentar carregar sample (ausente)', async () => {
  const ok = await audio.engine.loadSample('/media/audio/engine-onboard.ogg#rpm=10500');
  log(`engine.loadSample(arquivo ausente) → ${ok}`);
});

log(preInitSmoke());
void autoBtn;

declare global {
  interface Window {
    __audioDemo?: { audio: typeof audio; runOfflineTests: typeof runOfflineTests };
  }
}
window.__audioDemo = { audio, runOfflineTests };
