import * as THREE from 'three';
import { audio } from '@/engines/audio';
import { shots } from '@/engines/cameras/CameraRig';
import { labWorld, HOLO_SCALE, TABLE_TOP, trackToTable, holoTrackUniforms } from '@/worlds/LabWorld';
import { getAssets } from '@/core/assets';
import { useRef } from 'react';
import { Badge, useStageFrame } from '@/components/scientific/primitives';
import { fmtBR as f } from '@/engines/mathematics/pdfModel';
import { Label3D, SceneHeader, StageText, sv } from './shared';
import type { SceneImpl } from './types';
import './scenes.css';

// =================================================================================================
// 04 — THE ANALYSIS ROOM (with the former scene 05, THE BRIEFING, merged in). Exactly 10 s:
// the real circuit becomes a hologram on the analysis table, the car emerges, and the briefing boxes
// (problem, starting data, hypotheses) and the objective are laid out round the hologram. No calculations
// here: they start in the next scene.
const ROWS: { k: string; label: string; value: (p: Record<string, number>) => string }[] = [
  { k: 'r0', label: 'Massa m · gravidade g', value: (p) => `${f(p.m, 0)} kg · ${f(p.g, 2)} m/s²` },
  { k: 'r1', label: 'Densidade do ar ρ · área A', value: (p) => `${f(p.rho, 2)} kg/m³ · ${f(p.A, 2)} m²` },
  { k: 'r2', label: 'Potência a combustão P_m · elétrica P_e', value: (p) => `${f(p.Pm / 1000, 0)} kW · ${f(p.Pe / 1000, 0)} kW` },
  { k: 'r3', label: 'Eficiência η · aderência μ₀', value: (p) => `${f(p.eta, 2)} · ${f(p.mu0, 2)}` },
  { k: 'r4', label: 'Produtos aerodinâmicos K_D · K_L', value: (p) => `${f(p.KD, 2)} m² · ${f(p.KL, 2)} m²` },
  { k: 'r5', label: 'Rolamento C_rr · fator de reta f', value: (p) => `${f(p.Crr, 3)} · ${f(p.f, 2)}` },
];
const sub = (s: string) => s.split(/_(\w+)/).map((x, i) => (i % 2 ? <sub key={i}>{x}</sub> : x));

const AERIAL_H = 2600;
const S04_END = 10.0;

/** full-screen gradient sweep driven by stage.v.wipe (0 → 1); the opaque core fully covers the frame mid-sweep */
function GradientWipe() {
  const el = useRef<HTMLDivElement>(null!);
  useStageFrame(() => {
    const w = sv('wipe'); const on = w > 0.001 && w < 0.999;
    el.current.style.visibility = on ? 'visible' : 'hidden';
    if (on) el.current.style.transform = `translateX(${100 - w * 400}vw) skewX(-14deg)`;
  });
  return <div ref={el} className="grad-wipe" style={{ visibility: 'hidden' }} />;
}

export const s04: SceneImpl = {
  build({ tl, stage: st, beat, shot, assets }) {
    const { line } = assets;
    const c = line.bounds().getCenter(new THREE.Vector3());
    st.worlds.monza = 1; st.worlds.lab = 0; st.car.visible = false;
    holoTrackUniforms.uDraw.value = 1; holoTrackUniforms.uColorMode.value = 0; holoTrackUniforms.uPulse.value = -1; holoTrackUniforms.uHighlight.value.set(-1, -1);
    for (const k of ['problem', 'table', 'hyp', 'objective', 'ds', 'segments', ...ROWS.map((r) => r.k)]) st.v[k] = 0;
    st.reveal.center.copy(c); st.reveal.mode = 1; st.reveal.radius = 1e6; st.reveal.band = 30;
    // identical framing on both sides of the cut: top-down, same fov, same tiny tilt
    const topReal = shots.fixed(c.clone().add(new THREE.Vector3(0, AERIAL_H, AERIAL_H * 0.02)), c.clone(), 38);
    const tc = trackToTable(c);
    const topHolo = shots.fixed(tc.clone().add(new THREE.Vector3(0, AERIAL_H * HOLO_SCALE, AERIAL_H * HOLO_SCALE * 0.02)), tc.clone(), 38);

    // ---- 0 → 1.6 s: the real circuit dissolves into the holographic boundary (cut on an identical frame)
    beat(0, 0);
    shot(topReal, { duration: 1.6, at: 0 });
    tl.fromTo(st.reveal, { radius: 3300 }, { radius: 0, duration: 1.4, ease: 'power2.inOut', immediateRender: false }, 0.15);
    tl.call(() => audio.sfx('holo-on', { gain: 0.7 }), undefined, 0.2);
    // gradient wipe over the cut: red leading edge → black core (wider than the screen at 1,6 s) → red trailing edge
    st.v.wipe = 0;
    tl.fromTo(st.v, { wipe: 0 }, { wipe: 1, duration: 1.3, ease: 'power2.inOut', immediateRender: false }, 0.95);
    tl.call(() => audio.sfx('whoosh', { gain: 0.6 }), undefined, 1.0);
    tl.fromTo(st.fx, { aberration: 0 }, { aberration: 0.9, duration: 0.25, ease: 'power2.in', immediateRender: false }, 1.35);
    tl.to(st.fx, { aberration: 0, duration: 0.6, ease: 'power2.out' }, 1.6);
    tl.call(() => { st.worlds.monza = 0; st.worlds.lab = 1; st.lab.trackHolo = 1; st.reveal.radius = 1e6; st.reveal.mode = 0; }, undefined, 1.6);
    shot(topHolo, { duration: 0.3, at: 1.6 });

    // ---- 1.9 → 4.2 s: pull back to reveal the analysis room while the hologram is reconstructed
    beat(1, 1.9);
    const pull = shots.path({
      points: [tc.clone().add(new THREE.Vector3(0, AERIAL_H * HOLO_SCALE, AERIAL_H * HOLO_SCALE * 0.02)), labWorld(0.6, 2.6, 2.6), labWorld(2.6, 2.1, 4.6)],
      targets: [tc.clone(), labWorld(0, 1.0, 0), labWorld(0, 1.0, 0)], fov: [38, 36],
    });
    shot(pull, { duration: 2.3, at: 1.9, ease: 'power2.inOut' });
    tl.to(st.lab, { room: 1, table: 1, projector: 1, duration: 1.6, ease: 'power2.inOut' }, 2.0);
    tl.call(() => audio.setMusicIntensity(0.4), undefined, 1.9);
    // holographic reconstruction: boot → scan → construction → analysis layer → stabilisation
    tl.set(st.lab, { boot: 0, scan: 0, build: 0, analysis: 0, particles: 0 }, 0);
    tl.fromTo(st.lab, { boot: 0 }, { boot: 1, duration: 1.2, ease: 'power1.inOut', immediateRender: false }, 2.0);
    tl.fromTo(st.lab, { scan: 0 }, { scan: 1, duration: 1.0, ease: 'none', immediateRender: false }, 2.2);
    tl.fromTo(st.lab, { particles: 0 }, { particles: 1, duration: 0.5, ease: 'power2.out', immediateRender: false }, 2.1);
    tl.fromTo(st.lab, { build: 0 }, { build: 1, duration: 1.4, ease: 'power2.inOut', immediateRender: false }, 2.3);
    tl.fromTo(st.lab, { analysis: 0 }, { analysis: 1, duration: 0.8, ease: 'power2.out', immediateRender: false }, 3.5);
    tl.to(st.lab, { particles: 0.12, duration: 0.8, ease: 'power2.inOut' }, 3.8);

    // ---- 3.7 s: the car emerges on the table; the circuit is cut into the segments ds the model will add up
    beat(2, 3.7);
    tl.call(() => {
      const car = st.car; car.visible = true; car.mode = 'free'; car.scale = 0.3; car.holo = 1; car.holoOpacity = 0;
      car.position.copy(labWorld(0, TABLE_TOP + 0.5, 0)); car.yaw = 0.6;
      audio.sfx('scan', { gain: 0.7 });
    }, undefined, 3.7);
    tl.to(st.car, { holoOpacity: 1, duration: 1.0 }, 3.75);
    tl.to(st.car, { yaw: 0.6 + Math.PI * 0.5, duration: S04_END - 3.75, ease: 'none' }, 3.75);
    tl.to(st.v, { segments: 48, duration: 1.6, ease: 'power2.out' }, 4.4);
    // a slow low orbit round the table for the rest of the scene (starts on the pull's last pose)
    shot(shots.orbit({ center: labWorld(0, TABLE_TOP + 0.3, 0), radius: [6.4, 6.2], height: [1.15, 1.0], from: 0.514, to: 0.86, fov: 36, ease: (u) => u * u * (3 - 2 * u) }), { duration: S04_END - 4.2, at: 4.2, blend: 0.6 });

    // ---- 4.4 → 7.6 s: briefing boxes and objective (all on screen by 7.6 s)
    beat(3, 4.4);
    tl.to(st.v, { problem: 1, duration: 0.6 }, 4.4);
    tl.call(() => audio.sfx('data-tick', { gain: 0.4 }), undefined, 4.5);
    tl.to(st.v, { table: 1, duration: 0.5 }, 4.9);
    ROWS.forEach((r, i) => tl.to(st.v, { [r.k]: 1, duration: 0.4 }, 5.0 + i * 0.25));
    tl.to(st.v, { hyp: 1, ds: 1, duration: 0.6 }, 6.6);
    tl.to(st.v, { objective: 1, duration: 0.7 }, 7.0);
    tl.call(() => audio.sfx('lock-on', { gain: 0.5 }), undefined, 7.0);
    tl.to({}, { duration: 0.01 }, S04_END - 0.01);
  },
  update() {
    holoTrackUniforms.uSegments.value = Math.round(sv('segments'));
  },
  Content3D() {
    return (
      <Label3D k="ds" get={(o) => o.copy(labWorld(-0.55, TABLE_TOP + 0.32, 0.55))}>
        <span>ds</span><span className="sub">segmentos que o modelo vai somar</span>
      </Label3D>
    );
  },
  Overlay() {
    const { pdf } = getAssets(); const p = pdf.params;
    return (
      <>
        <GradientWipe />
        <SceneHeader pinned />
        <StageText k="problem" className="ov-left" style={{ top: '21%', transform: 'none', maxWidth: 'min(540px, 34vw)', width: 'min(540px, 34vw)' }}>
          <div className="panel glass stack" style={{ padding: '18px 24px' }}>
            <div className="t-kicker">Problemática</div>
            <div className="t-body" style={{ fontSize: 'clamp(15px, 1.18vw, 20px)', lineHeight: 1.5, color: 'rgba(234,244,255,0.92)' }}>
              Estimar o tempo de volta em Monza considerando as velocidades nas <b>retas</b> e nas <b>curvas</b> e as variações de <b>aderência</b> e <b>potência</b>.
            </div>
            <div className="note-small">Modelo didático com trechos agrupados e parâmetros ajustados ao alvo de {pdf.display.target}; não é telemetria nem validação experimental. <Badge kind="model" /></div>
          </div>
        </StageText>
        <StageText k="table" className="ov-right" style={{ top: '12%', transform: 'none', maxWidth: 'min(560px, 36vw)', width: 'min(560px, 36vw)' }}>
          <div className="panel glass table-wrap" style={{ padding: '18px 22px', fontSize: 'clamp(14px, 1.05vw, 18px)' }}>
            <div className="t-kicker">Dados de partida</div>
            <table style={{ width: '100%', marginTop: 6 }}>
              <thead><tr><th>Grandeza</th><th>Valor adotado</th></tr></thead>
              <tbody>
                {ROWS.map((r) => <tr key={r.k}><td><StageText k={r.k}>{sub(r.label)}</StageText></td><td style={{ whiteSpace: 'nowrap' }}><StageText k={r.k}>{r.value(p)}</StageText></td></tr>)}
              </tbody>
            </table>
          </div>
        </StageText>
        <StageText k="hyp" className="ov-bottom" style={{ maxWidth: 'min(620px, 40vw)', width: 'min(620px, 40vw)', right: 'auto', left: 'var(--safe)', textAlign: 'left' }}>
          <div className="panel glass" style={{ padding: '16px 22px' }}>
            <div className="t-kicker gold">Hipóteses</div>
            <div className="note-small" style={{ marginTop: 6, fontSize: 'clamp(13px, 1vw, 17px)' }}>Trechos agrupados: retas L<sub>r</sub> = {f(pdf.geometry.Lr, 0, false)} m e curvas L<sub>c</sub> = {f(pdf.geometry.Lc, 0, false)} m, com raio equivalente R = {f(pdf.geometry.R, 2)} m — hipóteses, não medições de Monza. Aderência e potência variam em torno do nominal: μ ∈ [{f(pdf.triple.mu[0], 2)}; {f(pdf.triple.mu[1], 2)}], p ∈ [{f(pdf.triple.p[0], 2)}; {f(pdf.triple.p[1], 2)}]. <Badge kind="hypothesis" /></div>
          </div>
        </StageText>
        <StageText k="objective" className="ov-bottom" style={{ left: 'auto', right: 'var(--safe)', maxWidth: 'min(600px, 38vw)', width: 'min(600px, 38vw)', textAlign: 'right' }}>
          <div className="textbox" style={{ textAlign: 'left', padding: '16px 24px', display: 'block' }}>
            <div className="t-kicker">Objetivo da operação</div>
            <div className="statement" style={{ marginTop: 8, fontSize: 'clamp(15px, 1.3vw, 23px)', letterSpacing: '0.14em', lineHeight: 1.45 }}>Converter a dinâmica do carro em um modelo matemático capaz de orientar a escolha do setup.</div>
          </div>
        </StageText>
      </>
    );
  },
};
