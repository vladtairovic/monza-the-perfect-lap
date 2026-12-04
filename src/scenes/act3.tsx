import { useMemo } from 'react';
import * as THREE from 'three';
import { audio } from '@/engines/audio';
import { shots, carLocal } from '@/engines/cameras/CameraRig';
import { labWorld } from '@/worlds/LabWorld';
import { getAssets } from '@/core/assets';
import { stage } from '@/core/stage';
import { useJson, URLS, type Optimization } from '@/core/data';
import { Badge, fmt } from '@/components/scientific/primitives';
import { Label3D, SceneHeader, StageText } from './shared';
import type { SceneImpl } from './types';
import './scenes.css';

// =================================================================================================
// 12 — THE CONFIGURATION
const STAGE_POS = labWorld(0, 0, -4.8);
export const s12: SceneImpl = {
  build({ tl, stage: st, beat, shot }) {
    st.worlds.lab = 1; st.lab.room = 1; st.lab.table = 0.6; st.lab.projector = 0.15; st.lab.trackHolo = 0.2;
    const car = st.car; car.visible = true; car.mode = 'free'; car.scale = 1; car.position.copy(STAGE_POS); car.yaw = Math.PI / 2; car.holo = 0;
    // ≤ 20 s: explode (0) → components (2.4) → default × calculated (4.6) → rebuild (6.4) → status (8.6).
    // Everything is on screen by ≈ 9.8 s; the comparison table and the expected-effect label stay
    // up to the end over a slow low orbit. Part labels retire with the exploded view.
    beat(0, 0);
    // camera set (the analysis table is on the car's right, local x ≈ −4,8 m: every camera stays on the open
    // left side, local x > 0, so the table never stands between the lens and the car)
    // crane-down reveal from high behind the car as it explodes (never straight down)
    shot(shots.path({ points: [new THREE.Vector3(1.5, 7.5, -8.5), new THREE.Vector3(2.5, 4.8, -5.0), new THREE.Vector3(5.2, 2.4, 1.2)], targets: [new THREE.Vector3(0, 0.4, 0), new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(0, 0.6, 0.8)], local: true, fov: [40, 34] }), { duration: 2.6, at: 0, ease: 'sine.inOut' });
    tl.to(car, { explode: 1, duration: 2.2, ease: 'power3.inOut' }, 0.3);
    tl.call(() => audio.sfx('whoosh', { gain: 0.6 }), undefined, 0.3);

    beat(1, 2.4);
    tl.to(st.v, { parts: 1, duration: 0.7 }, 2.5);
    // low macro dolly along the left flank, nose → tail, long lens past the exploded parts
    shot(shots.path({ points: [new THREE.Vector3(3.4, 0.45, 4.6), new THREE.Vector3(3.1, 0.5, 0.6), new THREE.Vector3(3.3, 0.6, -3.4)], targets: [new THREE.Vector3(0, 0.35, 3.0), new THREE.Vector3(0, 0.45, 0.2), new THREE.Vector3(0, 0.9, -2.9)], local: true, fov: 26 }), { duration: 2.2, at: 2.4, blend: 0.9, ease: 'sine.inOut' });

    beat(2, 4.6);
    tl.to(st.v, { compare: 1, duration: 0.7 }, 4.7);
    // hard cut to a symmetrical head-on frame for the comparison (slight rise)
    shot(shots.path({ points: [new THREE.Vector3(0, 1.0, 10.5), new THREE.Vector3(0, 1.5, 10.0)], targets: [new THREE.Vector3(0, 0.55, 0), new THREE.Vector3(0, 0.6, 0)], local: true, fov: 30 }), { duration: 1.8, at: 4.6 });

    beat(3, 6.4);
    tl.to(st.v, { parts: 0, duration: 0.5 }, 6.4);
    tl.to(car, { explode: 0, duration: 1.9, ease: 'power3.inOut' }, 6.5);
    tl.call(() => audio.sfx('impact', { gain: 0.5 }), undefined, 8.4);
    tl.to(car, { glow: 1, duration: 1.4 }, 8.4);
    // cut to a low rear three-quarter (left side), rising as the car rebuilds
    shot(shots.carOrbit({ radius: [7.2, 6.6], height: [0.55, 1.6], from: 2.35, to: 1.95, fov: 34 }), { duration: 2.2, at: 6.4 });

    beat(4, 8.6);
    tl.to(st.v, { done: 1, duration: 0.7 }, 8.7);
    tl.to(st.v, { ready: 1, duration: 0.7 }, 9.1);
    tl.call(() => { audio.sfx('reveal', { gain: 0.6 }); audio.setMusicIntensity(0.9); }, undefined, 8.7);
    // front three-quarter from the left, slow push-out and descent for the reading time
    shot(shots.carOrbit({ radius: [10.4, 11.8], height: [1.7, 1.1], from: 1.2, to: 0.7, fov: 30, look: [-0.7, 0.45, 0.85], ease: (u) => u * u * (3 - 2 * u) }), { duration: 11.0, at: 8.6, blend: 1.2 }); // aim left of the car: the car sits right of the comparison table
  },
  Content3D() {
    const opt = useJson<Optimization>(URLS.optimization);
    const { car } = getAssets();
    const ref = opt?.candidates.find((c) => c.id === 'ref' || /refer/i.test(c.label));
    const st = opt?.aStarSetup;
    const tmp = useMemo(() => new THREE.Vector3(), []);
    const at = (name: string, dy = 0.25) => (o: THREE.Vector3) => { car.partWorld(name, tmp); o.copy(tmp).add(new THREE.Vector3(0, dy, 0)); };
    const cmp = (label: string, a?: number, b?: number, unit = '') => (a !== undefined && b !== undefined ? <span className="sub">{label}: {fmt(a, 3)} → {fmt(b, 3)} {unit}</span> : null);
    return (
      <>
        <Label3D k="parts" get={at('front_wing', 0.35)}><span>Asa dianteira · otimizada</span>{opt ? cmp('w_f', opt.aRef.wf, opt.aStar.wf) : null}</Label3D>
        <Label3D k="parts" get={at('rear_wing', 0.45)}><span>Asa traseira · otimizada</span>{opt ? cmp('w_r', opt.aRef.wr, opt.aStar.wr) : null}</Label3D>
        <Label3D k="parts" className="label3d" get={at('FL', 0.5)}><span>Rodas e pneus</span><span className="sub">pressões mantidas constantes</span></Label3D>
        <Label3D k="parts" get={at('suspension_front', 0.4)}><span>Suspensão</span><span className="sub">constante (não otimizada)</span></Label3D>
        <Label3D k="parts" get={at('floor', -0.2)}><span>Assoalho · altura</span><span className="sub">constante</span></Label3D>
        <Label3D k="parts" get={at('steering_wheel', 0.3)}><span>Freios · diferencial</span><span className="sub">constantes</span></Label3D>
        <Label3D k="compare" className="label3d gold" get={(o) => o.copy(carLocal(0, 1.25 + 1.0 * stage.car.explode, 0))}>
          <span>Efeito esperado (modelo de setup)</span>
          {ref && st ? <span className="sub">C<sub>L</sub>A {fmt(ref.CLA, 2)} → {fmt(st.CLA, 2)} m² · C<sub>D</sub>A {fmt(ref.CDA, 3)} → {fmt(st.CDA, 3)} m²</span> : opt ? <span className="sub">C<sub>L</sub>A → {fmt(opt.aStarSetup.CLA, 2)} m² · C<sub>D</sub>A → {fmt(opt.aStarSetup.CDA, 3)} m²</span> : null}
          <span className="sub">mais downforce nas curvas, pouco mais arrasto nas retas · β = {opt ? fmt(opt.aStarSetup.beta, 3) : '—'}</span>
        </Label3D>
      </>
    );
  },
  Overlay() {
    const opt = useJson<Optimization>(URLS.optimization);
    return (
      <>
        <SceneHeader pinned />
        <StageText k="compare" className="ov-left" style={{ top: 'calc(var(--safe) * 1.1 + clamp(70px, 6.2vw, 104px))', transform: 'none', maxWidth: 'min(560px, 37vw)' }}>
          <div className="panel glass table-wrap" style={{ padding: '16px 20px' }}>
            <div className="t-kicker">Modelo de setup (simulação 3D por trecho) · referência (0,5; 0,5) × calculado</div>
            <div className="note-small" style={{ maxWidth: 520, marginBottom: 6 }}>Modelo separado do modelo de dois trechos do PDF (cenas 05–12): aqui as asas variam e C<sub>D</sub>A/C<sub>L</sub>A dependem delas; no PDF K<sub>D</sub> = 1,40 m² e K<sub>L</sub> = 3,60 m² são fixos e não há otimização. <Badge kind="model" /></div>
            <table>
              <thead><tr><th>Componente</th><th>Referência</th><th>Calculado</th><th>Diferença</th></tr></thead>
              <tbody>
                <tr><td>Asa dianteira w<sub>f</sub></td><td>{opt ? fmt(opt.aRef.wf, 3) : '—'}</td><td>{opt ? fmt(opt.aStar.wf, 3) : '—'}</td><td>{opt ? `${opt.aStar.wf >= opt.aRef.wf ? '+' : ''}${fmt(opt.aStar.wf - opt.aRef.wf, 3)}` : '—'}</td></tr>
                <tr><td>Asa traseira w<sub>r</sub></td><td>{opt ? fmt(opt.aRef.wr, 3) : '—'}</td><td>{opt ? fmt(opt.aStar.wr, 3) : '—'}</td><td>{opt ? `${opt.aStar.wr >= opt.aRef.wr ? '+' : ''}${fmt(opt.aStar.wr - opt.aRef.wr, 3)}` : '—'}</td></tr>
                <tr><td>Demais parâmetros</td><td colSpan={3} style={{ textAlign: 'left', color: 'var(--c-white-faint)' }}>mantidos constantes</td></tr>
                <tr><td>Valor equivalente no F1 26</td><td colSpan={3} style={{ textAlign: 'left' }}><Badge kind="pending">calibração pendente</Badge></td></tr>
              </tbody>
            </table>
            <div className="note-small" style={{ marginTop: 8, maxWidth: 520 }}>Justificativa: em Monza o tempo nas curvas lentas (Rettifilo, Roggia, Ascari, Parabolica) compensa o pequeno aumento de arrasto — dentro das hipóteses do modelo.</div>
          </div>
        </StageText>
        <StageText k="done" className="ov-bottom" style={{ left: 'auto', right: 'var(--safe)', maxWidth: 'min(560px, 40vw)', textAlign: 'right' }}>
          <div className="textbox" style={{ textAlign: 'center' }}>
            <div className="statement" style={{ color: 'var(--c-holo)', fontSize: 'clamp(16px, 1.6vw, 28px)' }}>Optimization complete</div>
            <div className="note-small" style={{ marginTop: 6 }}><Badge kind="model">otimização do modelo de setup concluída</Badge></div>
          </div>
        </StageText>
        <StageText k="ready" className="ov-top-right" style={{ maxWidth: 'min(480px, 34vw)' }}>
          <div className="textbox" style={{ textAlign: 'right' }}>
            <div className="statement" style={{ fontSize: 'clamp(15px,1.4vw,24px)' }}>Ready for validation</div>
            <div className="note-small" style={{ marginTop: 4 }}>Próximo passo: medir no F1 26 (setup padrão × setup calculado)</div>
          </div>
        </StageText>
      </>
    );
  },
};
