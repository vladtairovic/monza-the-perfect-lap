import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { gsap } from 'gsap';
import { audio } from '@/engines/audio';
import { shots, carFrame, carLocal } from '@/engines/cameras/CameraRig';
import { labWorld, TABLE_TOP, holoTrackUniforms, trackToTable } from '@/worlds/LabWorld';
import { getAssets } from '@/core/assets';
import { stage } from '@/core/stage';
import { Badge, Eq, useStageFrame } from '@/components/scientific/primitives';
import { fmtBR as f, texBR as t, type PdfModel } from '@/engines/mathematics/pdfModel';
import { Arrow3D, Label3D, SceneHeader, StageText, Streamlines, TrackRibbon, ribbonUniforms, sv } from './shared';
import type { SceneImpl } from './types';
import { playLapTime } from './timeMap';
import './scenes.css';

/**
 * Calculation scenes 05 and 07–09, from "Monza_Integrais_Triplas_Com_Integracao_Por_Partes.pdf" and its visual guide (topics 1, 3–5).
 * Every number comes from getAssets().pdf (science/monza/pdf_model.py → pdf-model.json).
 * Timing rule (all scenes): ≤ 20 s including transitions; every formula, hologram and label is fully on
 * screen by 10 s; the remaining time is demonstration (camera, integration, highlights) and reading.
 */
const pdf = (): PdfModel => getAssets().pdf;
const R = String.raw;

/** staggered reveal of stage.v keys */
function reveal(tl: gsap.core.Timeline, st: typeof stage, keys: string[], t0: number, step: number, dur = 0.6) {
  keys.forEach((k, i) => tl.to(st.v, { [k]: 1, duration: dur, ease: 'power2.out' }, t0 + i * step));
}
function labBase(st: typeof stage, trackHolo = 1) {
  st.worlds.lab = 1; st.lab.room = 1; st.lab.table = 1; st.lab.projector = 0.6; st.lab.trackHolo = trackHolo;
  holoTrackUniforms.uDraw.value = 1; holoTrackUniforms.uColorMode.value = 0; holoTrackUniforms.uPulse.value = -1; holoTrackUniforms.uSegments.value = 0; holoTrackUniforms.uHighlight.value.set(-1, -1);
}
const panel = (w = 'min(470px, 33vw)'): React.CSSProperties => ({ maxWidth: w });

// =================================================================================================
// 06 — THE GEOMETRY OF SPEED (PDF tópico 1) — the white sphere runs one lap of the holographic circuit
// while the straight / curve distances accumulate in the PDF's proportion (4140 m | 1653 m).
const SPHERE_T0 = 3.0, SPHERE_T1 = 13.0; // the lap of the sphere (scene seconds)

/**
 * Illustrative straight/curve split of the 3-D racing line that reproduces the PDF's proportion: the line is
 * classified by |κ| (smoothed over ±20 m) with the threshold at the (1 − q_c) quantile, so exactly q_c of its
 * length counts as "curve". Cumulative distances are scaled so the lap ends at L_r and L_c exactly.
 */
let splitCache: { key: unknown; v: { at: (u: number) => { r: number; c: number; curve: boolean }; L: number } } | null = null;
function useLapSplit() {
  return useMemo(() => {
    if (splitCache && splitCache.key === getAssets().line) return splitCache.v;
    const { line, pdf: m } = getAssets();
    const L = line.length, N = 2000, ds = L / N;
    const k = new Float64Array(N);
    for (let i = 0; i < N; i++) k[i] = Math.abs(line.kappa(i * ds));
    const W = Math.max(1, Math.round(20 / ds)), ks = new Float64Array(N);
    for (let i = 0; i < N; i++) { let a = 0; for (let j = -W; j <= W; j++) a += k[(i + j + N) % N]; ks[i] = a / (2 * W + 1); }
    const sorted = Array.from(ks).sort((a, b) => a - b);
    const thr = sorted[Math.min(N - 1, Math.floor((1 - m.geometry.qc_frac) * N))];
    const curve = new Uint8Array(N); for (let i = 0; i < N; i++) curve[i] = ks[i] > thr ? 1 : 0;
    const accR = new Float64Array(N + 1), accC = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) { accR[i + 1] = accR[i] + (curve[i] ? 0 : 1); accC[i + 1] = accC[i] + (curve[i] ? 1 : 0); }
    const kR = m.geometry.Lr / accR[N], kC = m.geometry.Lc / accC[N];
    const at = (u: number) => { const x = THREE.MathUtils.clamp(u, 0, 1) * N; const i = Math.min(N - 1, Math.floor(x)), f = x - i; return { r: (accR[i] + (curve[i] ? 0 : f)) * kR, c: (accC[i] + (curve[i] ? f : 0)) * kC, curve: curve[Math.min(N - 1, Math.floor(x))] === 1 }; };
    splitCache = { key: line, v: { at, L } };
    return splitCache.v;
  }, []);
}

export const p06: SceneImpl = {
  build({ tl, stage: st, beat, shot }) {
    labBase(st); st.car.visible = false;
    holoTrackUniforms.uColorMode.value = 0;
    st.v.lap = 0;
    beat(0, 0);
    shot(shots.orbit({ center: labWorld(0, TABLE_TOP + 0.1, 0), radius: [3.4, 2.8], height: [2.6, 2.0], from: 0.85, to: 1.4, fov: 36 }), { duration: 10, at: 0, ease: 'sine.inOut' });
    tl.call(() => audio.sfx('data-tick', { gain: 0.4 }), undefined, 0.6);
    reveal(tl, st, ['g1'], 0.5, 0);
    beat(1, 1.8);
    reveal(tl, st, ['g2', 'g3', 'gbar'], 1.8, 0.8);
    // the sphere: one lap, distance-uniform (eased in and out), synchronised with the counters
    beat(2, SPHERE_T0);
    tl.call(() => audio.sfx('scan', { gain: 0.35 }), undefined, SPHERE_T0);
    reveal(tl, st, ['sph'], SPHERE_T0 - 0.2, 0);
    tl.fromTo(st.v, { lap: 0 }, { lap: 1, duration: SPHERE_T1 - SPHERE_T0, ease: 'sine.inOut', immediateRender: false }, SPHERE_T0);
    beat(3, 7.4);
    reveal(tl, st, ['gR'], 7.4, 0);
    tl.call(() => audio.sfx('lock-on', { gain: 0.45 }), undefined, SPHERE_T1);
    tl.to(st.v, { done: 1, duration: 0.6 }, SPHERE_T1);
    // demonstration: the camera follows round the table while the lap completes, then holds for reading
    shot(shots.orbit({ center: labWorld(0, TABLE_TOP + 0.1, 0), radius: [2.8, 3.5], height: [2.0, 1.6], from: 1.4, to: 2.3, fov: 36 }), { duration: 9.4, at: 10, blend: 1.4, ease: 'sine.inOut' });
    tl.set(st.v, { end: 1 }, 19.4);
  },
  update() {
    const u = sv('lap'); const on = sv('sph') > 0.01;
    holoTrackUniforms.uPulse.value = on ? Math.min(u, 0.9999) : -1;
    holoTrackUniforms.uHighlight.value.set(on && u > 0.0005 ? 0 : -1, on && u > 0.0005 ? u : -1);
  },
  Content3D() {
    const split = useLapSplit();
    const ref = useRef<THREE.Mesh>(null!);
    const mat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff').multiplyScalar(3), toneMapped: false }), []);
    const white = useMemo(() => new THREE.Color('#ffffff').multiplyScalar(3), []), red = useMemo(() => new THREE.Color('#ff2a1a').multiplyScalar(3.2), []);
    const tmp = useMemo(() => new THREE.Vector3(), []);
    useFrame(() => {
      const on = sv('sph') > 0.01; ref.current.visible = on; if (!on) return;
      const u = sv('lap'); const { line } = getAssets();
      trackToTable(line.position(Math.min(u, 0.99999) * split.L, tmp), ref.current.position).y += 0.014;
      mat.color.copy(split.at(u).curve ? red : white);
      ref.current.scale.setScalar(sv('sph'));
    });
    return (
      <>
        <mesh ref={ref} material={mat}><sphereGeometry args={[0.016, 20, 20]} /></mesh>
        <Label3D k="sph" get={(o) => o.copy(ref.current?.position ?? labWorld(0, TABLE_TOP, 0)).add(new THREE.Vector3(0, 0.12, 0))}><SphereTag split={split} /></Label3D>
      </>
    );
  },
  Overlay() {
    const m = pdf(); const G = m.geometry;
    return (
      <>
        <SceneHeader pinned />
        <div className="ov-left stack panel glass eq-steps p06-panel" style={{ top: 'calc(var(--safe) * 1.1 + clamp(70px, 6.2vw, 104px))', transform: 'none', width: 'min(600px, 38vw)', maxWidth: 'min(600px, 38vw)', padding: '16px 24px' }}>
          <div className="step-title">1.1 · Comprimento total</div>
          <StageText k="g1"><Eq tex={R`L=L_r+L_c=${t(G.Lr, 0, false)}+${t(G.Lc, 0, false)}=${t(G.L, 0, false)}\ \text{m}`} /></StageText>
          <div className="step-title">1.2 · Proporções dos trechos</div>
          <StageText k="g2"><Eq tex={R`q_r=\frac{L_r}{L}\cdot100=\frac{${t(G.Lr, 0, false)}}{${t(G.L, 0, false)}}\cdot100`} /><Eq tex={R`q_r\approx${t(G.qr_frac, 9)}\cdot100\approx${t(G.qr, 2)}\%`} /></StageText>
          <StageText k="g3"><Eq tex={R`q_c=\frac{L_c}{L}\cdot100=\frac{${t(G.Lc, 0, false)}}{${t(G.L, 0, false)}}\cdot100`} /><Eq tex={R`q_c\approx${t(G.qc_frac, 9)}\cdot100\approx${t(G.qc, 2)}\%`} /></StageText>
          <StageText k="gbar">
            <div className="row" style={{ gap: 0, height: 10, width: '100%', marginTop: 4 }}>
              <div style={{ width: `${G.qr}%`, height: 10, background: 'rgba(255,219,204,0.9)' }} />
              <div style={{ width: `${G.qc}%`, height: 10, background: 'rgba(255,42,26,0.85)' }} />
            </div>
            <div className="row note-small" style={{ justifyContent: 'space-between' }}><span>retas L<sub>r</sub> = {f(G.Lr, 0, false)} m</span><span>curvas L<sub>c</sub> = {f(G.Lc, 0, false)} m</span></div>
          </StageText>
          <StageText k="gR"><div className="note-small" style={{ marginTop: 6 }}>Raio equivalente adotado: <b>R = {f(G.R, 2)} m</b>. Comprimentos parciais e raio são hipóteses, não medições de Monza. <Badge kind="hypothesis" /></div></StageText>
        </div>
        <StageText k="sph" className="ov-right" style={{ top: 'calc(var(--safe) * 1.1 + clamp(70px, 6.2vw, 104px))', transform: 'none', width: 'min(500px, 34vw)', maxWidth: 'min(500px, 34vw)' }}>
          <div className="panel glass stack" style={{ padding: '20px 26px' }}><SphereCounters /></div>
        </StageText>
      </>
    );
  },
};

/** live counters of the sphere's lap (DOM text updated per animation frame, no React re-render) */
function SphereCounters() {
  const split = useLapSplit(); const m = pdf(); const G = m.geometry;
  const sR = useRef<HTMLSpanElement>(null!), sC = useRef<HTMLSpanElement>(null!), sS = useRef<HTMLSpanElement>(null!), bR = useRef<HTMLDivElement>(null!), bC = useRef<HTMLDivElement>(null!), kind = useRef<HTMLSpanElement>(null!);
  useStageFrame(() => {
    if (!sR.current) return;
    const u = sv('lap'); const a = split.at(u);
    sR.current.textContent = f(a.r, 0, false); sC.current.textContent = f(a.c, 0, false); sS.current.textContent = f(a.r + a.c, 0, false);
    bR.current.style.width = `${(a.r / G.L) * 100}%`; bC.current.style.width = `${(a.c / G.L) * 100}%`;
    kind.current.textContent = u >= 1 ? 'volta completa' : a.curve ? 'curva' : 'reta';
    kind.current.style.color = u >= 1 ? 'var(--c-gold, #c6a76a)' : a.curve ? '#ff2a1a' : '#fff';
  });
  return (
    <>
      <div className="t-kicker">A volta da esfera · s = L<sub>r</sub> + L<sub>c</sub></div>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div><div className="lbl">distância s</div><div className="mid-num" style={{ fontSize: 'clamp(26px, 2.4vw, 42px)' }}><span ref={sS}>0</span><span className="unit">m</span></div></div>
        <div style={{ textAlign: 'right' }}><div className="lbl">trecho</div><div className="mid-num" style={{ fontSize: 'clamp(20px,1.7vw,30px)' }}><span ref={kind}>reta</span></div></div>
      </div>
      <div className="row" style={{ gap: 0, height: 10, width: '100%', background: 'rgba(255,255,255,0.06)' }}>
        <div ref={bR} style={{ width: 0, height: 10, background: 'rgba(255,219,204,0.9)' }} />
        <div ref={bC} style={{ width: 0, height: 10, background: 'rgba(255,42,26,0.85)' }} />
      </div>
      <div className="kv" style={{ gridTemplateColumns: 'auto auto auto', fontSize: 'clamp(14px, 1.08vw, 19px)', rowGap: 10 }}>
        <span className="k">retas</span><span className="v"><span ref={sR}>0</span> m</span><span className="k">→ {f(G.Lr, 0, false)} m</span>
        <span className="k">curvas</span><span className="v"><span ref={sC}>0</span> m</span><span className="k">→ {f(G.Lc, 0, false)} m</span>
      </div>
      <div className="note-small">Separação retas/curvas no traçado 3D ilustrativa, calibrada para reproduzir q<sub>r</sub> e q<sub>c</sub> do PDF. <Badge kind="illustrative" /></div>
    </>
  );
}

/** small tag that follows the sphere: current segment type */
function SphereTag({ split }: { split: ReturnType<typeof useLapSplit> }) {
  const r = useRef<HTMLSpanElement>(null!);
  useStageFrame(() => { if (r.current) { const u = sv('lap'); r.current.textContent = u >= 1 ? 'L = ' + f(pdf().geometry.L, 0, false) + ' m' : split.at(u).curve ? 'curva' : 'reta'; } });
  return <span ref={r}>reta</span>;
}

// =================================================================================================
// 08 — AERODYNAMIC WARFARE (tópico 3)
const TUNNEL = labWorld(0, 0, -4.8);
const N_PER_M = 6000; // arrow scale: newtons per metre
export const p07: SceneImpl = {
  build({ tl, stage: st, beat, shot }) {
    labBase(st, 0.2); st.lab.projector = 0.15;
    const car = st.car; car.visible = true; car.mode = 'free'; car.scale = 1; car.holo = 1; car.position.copy(TUNNEL); car.yaw = Math.PI / 2; car.speed = 0;
    st.v.vsim = 70; st.v.flowSpeed = 2.0;
    beat(0, 0);
    tl.to(st.car, { holo: 0, duration: 1.6, ease: 'power2.inOut' }, 0.2);
    tl.call(() => audio.sfx('holo-off', { gain: 0.45 }), undefined, 0.2);
    tl.to(st.v, { flow: 1, duration: 1.4 }, 0.8);
    shot(shots.carOrbit({ radius: [8.5, 7.0], height: [2.4, 1.6], from: 1.9, to: 1.25, fov: 32 }), { duration: 10, at: 0, ease: 'sine.inOut' });
    beat(1, 2.0);
    reveal(tl, st, ['fd', 'fl'], 2.0, 1.4);
    beat(2, 4.8);
    reveal(tl, st, ['fg', 'nn'], 4.8, 1.3);
    beat(3, 7.4);
    reveal(tl, st, ['fmu', 'frr'], 7.4, 1.0);
    tl.call(() => audio.sfx('lock-on', { gain: 0.4 }), undefined, 7.4);
    shot(shots.carOrbit({ radius: [7.0, 8.0], height: [1.6, 2.8], from: 1.25, to: 0.15, fov: 32 }), { duration: 9.5, at: 10, blend: 1.2, ease: 'sine.inOut' });
    tl.set(st.v, { end: 1 }, 19.5);
  },
  update() { audio.wind(0); }, // no wind sound in the wind tunnel (removed at the author's request)
  Content3D() {
    const F = pdf().forces;
    const L = (n: number) => Math.max(0.22, n / N_PER_M);
    return (
      <>
        <Streamlines count={60} />
        {/* drag: backwards from the rear */}
        <Arrow3D color="#ff263d" radius={0.045} get={(s) => { s.visible = sv('fd') > 0.01; s.origin.copy(carLocal(0, 0.7, -2.7)); s.dir.copy(carFrame.forward).negate(); s.length = L(F.FD) * sv('fd'); }} />
        <Label3D k="fd" className="label3d red" get={(o) => o.copy(carLocal(0, 1.05, -2.9 - L(F.FD)))}><span>F<sub>D</sub> = {f(F.FD, 0, false)} N</span><span className="sub">arrasto</span></Label3D>
        {/* downforce: from above onto the car */}
        <Arrow3D get={(s) => { s.visible = sv('fl') > 0.01; s.origin.copy(carLocal(0, 1.25 + L(F.FL), 0.2)); s.dir.copy(carFrame.up).negate(); s.length = L(F.FL) * sv('fl'); }} />
        <Label3D k="fl" get={(o) => o.copy(carLocal(0.2, 1.4 + L(F.FL), 0.2))}><span>F<sub>L</sub> = {f(F.FL, 0, true)} N</span><span className="sub">downforce</span></Label3D>
        {/* weight: from the centre of mass, downwards (offset to one side) */}
        <Arrow3D color="#c6a76a" get={(s) => { s.visible = sv('fg') > 0.01; s.origin.copy(carLocal(0.75, 0.45, -0.3)); s.dir.copy(carFrame.up).negate(); s.length = L(F.Fg) * sv('fg') * 0.34; }} />
        <Label3D k="fg" className="label3d gold" get={(o) => o.copy(carLocal(1.0, 0.25, -0.3))}><span>F<sub>g</sub> = {f(F.Fg, 0, false)} N</span><span className="sub">peso (seta em escala 1/3)</span></Label3D>
        {/* normal force: from the ground, upwards (other side) */}
        <Arrow3D color="#eaf4ff" get={(s) => { s.visible = sv('nn') > 0.01; s.origin.copy(carLocal(-0.85, 0.02, -0.3)); s.dir.copy(carFrame.up); s.length = L(F.N) * sv('nn') * 0.34; }} />
        <Label3D k="nn" get={(o) => o.copy(carLocal(-1.15, 0.2 + (L(F.N) * 0.34), -0.3))}><span>N = {f(F.N, 0, true)} N</span><span className="sub">F<sub>g</sub> + F<sub>L</sub></span></Label3D>
        {/* grip limit: lateral */}
        <Arrow3D color="#ff2a1a" radius={0.05} get={(s) => { s.visible = sv('fmu') > 0.01; s.origin.copy(carLocal(-1.0, 0.35, 0.9)); s.dir.copy(carFrame.left); s.length = L(F.Fmu) * sv('fmu') * 0.34; }} />
        <Label3D k="fmu" get={(o) => o.copy(carLocal(-1.2 - L(F.Fmu) * 0.34, 0.7, 0.9))}><span>F<sub>μ</sub> = {f(F.Fmu, 2, true)} N</span><span className="sub">limite de aderência μ₀N</span></Label3D>
        {/* rolling resistance: small, at the rear wheels */}
        <Arrow3D color="#ffb547" radius={0.03} get={(s) => { s.visible = sv('frr') > 0.01; s.origin.copy(carLocal(0.85, 0.12, -1.6)); s.dir.copy(carFrame.forward).negate(); s.length = L(F.Frr) * sv('frr'); }} />
        <Label3D k="frr" get={(o) => o.copy(carLocal(1.1, 0.25, -1.95))}><span>F<sub>rr</sub> = {f(F.Frr, 2)} N</span><span className="sub">rolamento (seta mínima)</span></Label3D>
        <Label3D k="flow" get={(o) => o.copy(carLocal(0, 2.0, 2.6))}><span>v = 70 m/s · fluxo ilustrativo</span><span className="sub">não é simulação CFD</span></Label3D>
      </>
    );
  },
  Overlay() {
    const F = pdf().forces; const v = pdf().power.v;
    return (
      <>
        <SceneHeader />
        <div className="ov-left stack panel glass eq-steps" style={panel('min(580px, 38vw)')}>
          <div className="step-title">3.1–3.2 · Arrasto e downforce a {f(v, 0)} m/s</div>
          <StageText k="fd"><Eq className="small" tex={R`F_D=\tfrac12\rho K_Dv^2=\tfrac12\cdot${t(F.rho, 2)}\cdot${t(F.KD, 2)}\cdot${t(v, 0)}^2=${t(0.5 * F.rho * F.KD, 2)}\cdot${t(v * v, 0, false)}=${t(F.FD, 0, false)}\ \text{N}`} /></StageText>
          <StageText k="fl"><Eq className="small" tex={R`F_L=\tfrac12\rho K_Lv^2=\tfrac12\cdot${t(F.rho, 2)}\cdot${t(F.KL, 2)}\cdot${t(v, 0)}^2=${t(0.5 * F.rho * F.KL, 2)}\cdot${t(v * v, 0, false)}=${t(F.FL, 0, true)}\ \text{N}`} />
            <div className="note-small">K<sub>D</sub> = C<sub>D</sub>A e K<sub>L</sub> = C<sub>L</sub>A: produtos aerodinâmicos (m²). <Badge kind="hypothesis" /></div></StageText>
        </div>
        <div className="ov-right stack panel glass eq-steps" style={panel()}>
          <div className="step-title">3.3–3.4 · Peso, normal, aderência e rolamento</div>
          <StageText k="fg"><Eq className="small" tex={R`F_g=mg=${t(pdf().params.m, 0)}\cdot${t(pdf().params.g, 2)}=${t(F.Fg, 0, false)}\ \text{N}`} /></StageText>
          <StageText k="nn"><Eq className="small" tex={R`N=F_g+F_L=${t(F.Fg, 0, false)}+${t(F.FL, 0, true)}=${t(F.N, 0, true)}\ \text{N}`} />
            <div className="note-small">A downforce mais que dobra a força normal: {f(F.N / F.Fg, 2)} × o peso.</div></StageText>
          <StageText k="fmu"><Eq className="small" tex={R`F_\mu=\mu_0N=${t(F.mu0, 2)}\cdot${t(F.N, 0, true)}=${t(F.Fmu, 2, true)}\ \text{N}`} /></StageText>
          <StageText k="frr"><Eq className="small" tex={R`F_{rr}=C_{rr}\,mg=${t(F.Crr, 3)}\cdot${t(F.Fg, 0, false)}=${t(F.Frr, 2)}\ \text{N}`} /><div className="row"><Badge kind="model" /></div></StageText>
        </div>
      </>
    );
  },
};

// =================================================================================================
// 09 — THE LIMIT OF GRIP (tópico 4) — Parabolica, equivalent radius circle
const T11 = () => getAssets().line.data.corners.find((c) => c.id === 'T11')!;
export const p08: SceneImpl = {
  build({ tl, stage: st, beat, shot, assets }) {
    const { profile, line } = assets;
    st.worlds.monza = 1; st.car.mode = 'track'; st.v.drive = 1;
    const c = T11();
    const tIn = profile ? profile.timeAtS(c.sStart - 90) : 0;
    const tApex = profile ? profile.timeAtS(c.sApex) : tIn + 3;
    const tOut = profile ? profile.timeAtS(c.sEnd + 80) : tApex + 3;
    st.lapTime = tIn; ribbonUniforms.uOpacity.value = 0; st.v.ribbonOpacity = 0;
    beat(0, 0);
    playLapTime(tl, st, [[0, tIn], [5.5, tApex]], { endRate: 0 }); // slow motion easing to rest at the apex (freeze)
    // ends behind-right of the car, looking forward — the same way the overhead shot (9.6 s) looks,
    // so that blend is a short rise instead of a ~2.5 rad swing
    shot(shots.carOrbit({ radius: [8, 9.5], height: [1.6, 2.6], from: -1.75, to: -2.6, fov: 34 }), { duration: 5.5, at: 0, ease: 'sine.inOut' });
    tl.set(st.car, { freeze: true }, 5.5);
    tl.to(st.v, { geom: 1, duration: 1.2 }, 1.2);
    reveal(tl, st, ['d1', 'd2'], 0.6, 0.9);
    beat(1, 2.2);
    reveal(tl, st, ['d3', 'd4', 'd5'], 2.4, 0.9);
    beat(2, 5.1);
    reveal(tl, st, ['d6', 'd7'], 5.1, 0.9);
    beat(3, 7.0);
    tl.call(() => audio.sfx('impact', { gain: 0.45 }), undefined, 5.5);
    reveal(tl, st, ['s1', 's2'], 7.0, 0.8);
    beat(4, 8.8);
    reveal(tl, st, ['res'], 8.8, 0);
    tl.call(() => audio.sfx('lock-on', { gain: 0.5 }), undefined, 8.8);
    // demonstration: overhead view of the equivalent circle, then the car leaves the corner
    const Req = getAssets().pdf.geometry.R;
    // oblique (≈ 42° pitch) rather than near-vertical: the blend from the car orbit then rises
    // smoothly behind the car instead of passing over it looking straight down (lookAt flip)
    const ovTarget = () => line.sample(c.sApex, 0).position.clone().addScaledVector(line.sample(c.sApex).left, -Req * 0.4);
    shot(shots.fixed(() => ovTarget().add(new THREE.Vector3(0, Req * 1.45, 0)).addScaledVector(line.sample(c.sApex).forward, -Req * 1.6).addScaledVector(line.sample(c.sApex).left, Req * 0.25), ovTarget, 42), { duration: 5, at: 9.6, blend: 1.6 });
    tl.set(st.car, { freeze: false }, 14.6);
    tl.to(st.v, { ribbonOpacity: 1, duration: 1 }, 14.6);
    tl.to(st, { lapTime: tOut, duration: 4.8, ease: 'power1.in' }, 14.6);
    shot(shots.chase([-3.2, 2.2, -8], [0, 0.4, 10], 40), { duration: 4.8, at: 14.6, blend: 1.4 });
  },
  update() {
    const c = T11();
    ribbonUniforms.uOpacity.value = sv('ribbonOpacity'); ribbonUniforms.uFrom.value = c.sStart - 80; ribbonUniforms.uTo.value = c.sEnd + 120; ribbonUniforms.uMode.value = 0; ribbonUniforms.uHead.value = stage.car.s % getAssets().line.length;
  },
  Content3D() {
    const { line, pdf: m } = getAssets();
    const c = T11();
    const geo = useMemo(() => {
      const smp = line.sample(c.sApex, 0); const k = line.kappa(c.sApex); const Req = m.geometry.R;
      const centre = smp.position.clone().addScaledVector(smp.left, Math.sign(k || 1) * Req); centre.y += 0.15;
      const pts: THREE.Vector3[] = []; for (let i = 0; i <= 256; i++) { const a = (i / 256) * Math.PI * 2; pts.push(centre.clone().add(new THREE.Vector3(Math.cos(a) * Req, 0, Math.sin(a) * Req))); }
      return { ring: new THREE.BufferGeometry().setFromPoints(pts), radius: new THREE.BufferGeometry().setFromPoints([centre, smp.position.clone().add(new THREE.Vector3(0, 0.15, 0))]), centre, Req };
    }, [line, c, m]);
    const red = useMemo(() => new THREE.LineBasicMaterial({ color: new THREE.Color('#ff2a1a').multiplyScalar(2), transparent: true, toneMapped: false, depthTest: false }), []);
    const gold = useMemo(() => new THREE.LineBasicMaterial({ color: new THREE.Color('#c6a76a').multiplyScalar(1.6), transparent: true, toneMapped: false, depthTest: false }), []);
    const radiusLine = useMemo(() => { const l = new THREE.Line(geo.radius, gold); l.renderOrder = 9; return l; }, [geo, gold]);
    useFrame(() => { red.opacity = sv('geom'); gold.opacity = sv('geom'); });
    const vis = () => sv('geom') > 0.01;
    const sc = 6000;
    return (
      <>
        <TrackRibbon width={2.4} />
        <lineLoop geometry={geo.ring} material={red} renderOrder={9} />
        <primitive object={radiusLine} />
        <Label3D k="geom" className="label3d gold" get={(o) => o.copy(geo.centre).lerp(carFrame.position, 0.5).add(new THREE.Vector3(0, 1.5, 0))}><span>R = {f(geo.Req, 2)} m</span><span className="sub">raio equivalente (hipótese, curvas agregadas) · círculo ilustrativo</span></Label3D>
        <Arrow3D color="#eaf4ff" get={(s) => { s.visible = vis(); s.origin.copy(carLocal(0, 0.6, 2.4)); s.dir.copy(carFrame.forward); s.length = (m.corner.Vc / 10) * sv('geom'); }} />
        <Label3D k="geom" get={(o) => o.copy(carLocal(0, 0.9, 2.6 + m.corner.Vc / 10))}><span>V<sub>c</sub></span><span className="sub">tangente à trajetória</span></Label3D>
        <Arrow3D color="#c6a76a" get={(s) => { s.visible = vis(); s.origin.copy(carLocal(0, 0.4, 0)); s.dir.copy(geo.centre).sub(carFrame.position).setY(0).normalize(); s.length = (m.params.m * m.corner.Vc ** 2 / geo.Req / sc) * sv('geom'); }} />
        <Label3D k="geom" className="label3d gold" get={(o) => o.copy(carFrame.position).lerp(geo.centre, 0.16).add(new THREE.Vector3(0, 0.9, 0))}><span>F<sub>c</sub> = mv²/R = F<sub>μ</sub></span><span className="sub">força centrípeta no limite</span></Label3D>
        <Arrow3D get={(s) => { const FL = 0.5 * m.forces.rho * m.forces.KL * m.corner.Vc ** 2; s.visible = vis(); s.origin.copy(carLocal(0, 1.4 + FL / sc, 0)); s.dir.copy(carFrame.up).negate(); s.length = (FL / sc) * sv('geom'); }} />
      </>
    );
  },
  Overlay() {
    const m = pdf(); const C = m.corner, F = m.forces;
    return (
      <>
        <SceneHeader pinned />
        <div className="ov-left stack panel glass eq-steps" style={{ top: '23%', transform: 'none', width: 'min(580px, 37vw)', maxWidth: 'min(580px, 37vw)', padding: '20px 26px' }}>
          <div className="step-title">4.1 · Forças necessárias</div>
          <StageText k="d1"><div className="note-small">Valores da etapa 3: para uma velocidade qualquer v, F<sub>L</sub> = {f(F.kL, 2)}v² e o peso é {f(F.Fg, 0, false)} N.</div>
            <Eq className="small" tex={R`F_\mu=\mu_0(F_g+F_L)`} /></StageText>
          <StageText k="d2"><Eq className="small" tex={R`F_\mu=${t(F.mu0, 2)}(${t(F.Fg, 0, false)}+${t(F.kL, 2)}v^2)`} /></StageText>
          <StageText k="d3"><Eq className="small" tex={R`F_\mu=${t(C.num, 2, true)}+${t(C.aero, 3)}v^2`} /></StageText>
          <StageText k="d4"><div className="note-small">Força centrípeta, com o raio da etapa 1:</div><Eq className="small" tex={R`F_c=\frac{mv^2}{R}=\frac{${t(m.params.m, 0)}}{${t(m.geometry.R, 2)}}v^2`} /></StageText>
          <StageText k="d5"><Eq className="small" tex={R`F_c\approx${t(C.mR, 9)}\,v^2`} /></StageText>
        </div>
        <div className="ov-right stack panel glass eq-steps" style={{ top: '14%', transform: 'none', width: 'min(580px, 37vw)', maxWidth: 'min(580px, 37vw)', padding: '20px 26px' }}>
          <div className="step-title">4.2 · Velocidade limite</div>
          <StageText k="d6"><div className="note-small">Na velocidade limite, F<sub>c</sub> = F<sub>μ</sub>: igualar as duas expressões e resolver.</div>
            <Eq className="small" tex={R`${t(C.mR, 9)}\,v^2\approx${t(C.num, 2, true)}+${t(C.aero, 3)}v^2`} /></StageText>
          <StageText k="d7"><Eq className="small" tex={R`(${t(C.mR, 9)}-${t(C.aero, 3)})v^2\approx${t(C.num, 2, true)}`} /></StageText>
          <StageText k="s1"><Eq className="small" tex={R`${t(C.den, 9)}\,v^2\approx${t(C.num, 2, true)}`} /></StageText>
          <StageText k="s2"><Eq className="small" tex={R`v^2\approx\frac{${t(C.num, 2, true)}}{${t(C.den, 9)}}\approx${t(C.Vc2, 6)}`} /></StageText>
          <StageText k="res">
            <Eq className="small" tex={R`V_c\approx\sqrt{${t(C.Vc2, 6)}}\approx${t(C.Vc, 6)}\ \text{m/s}`} />
            <Eq className="small" tex={R`V_c\approx${t(C.Vc, 6)}\cdot3{,}6\approx${t(C.Vc_kmh, 3)}\ \text{km/h}`} />
            <div className="note-small">O denominador é positivo ({f(C.den, 9)} &gt; 0). Modelo de curva equivalente em pista plana. <Badge kind="model" /></div>
          </StageText>
        </div>
      </>
    );
  },
};

// =================================================================================================
// 10 — FULL THROTTLE, HARD BRAKE (tópico 5) — main straight into the Rettifilo
const T1 = () => getAssets().line.data.corners.find((c) => c.id === 'T1')!;
/** illustrative length (m) of the braking band before the Rettifilo (no braking distance in the documents) */
const BRAKE_ZONE = 60;
export const p09: SceneImpl = {
  build({ tl, stage: st, beat, shot, assets }) {
    const { profile } = assets;
    st.worlds.monza = 1; st.car.mode = 'track'; st.v.drive = 1;
    const c = T1(); const L = assets.line.length;
    // no modulo: T1 sits just after the start line, so the run-up starts on the previous lap (negative
    // s / lap time — both MotionProfile lookups wrap). A wrapped sA made the clock run backwards.
    const sA = c.sStart - 620;
    const tA = profile ? profile.timeAtS(sA) : 0;
    const tB = profile ? profile.timeAtS(c.sStart - 40) : tA + 7;
    const tApex = profile ? profile.timeAtS(c.sApex) : tB + 2;
    const tOut = profile ? profile.timeAtS(c.sEnd + 120) : tApex + 3;
    st.lapTime = tA; st.v.ribbonOpacity = 0; ribbonUniforms.uOpacity.value = 0;
    beat(0, 0);
    // run-up (real speed) → braking in slow motion, easing to rest at the apex; continuous speed
    playLapTime(tl, st, [[0, tA], [8.2, tB], [14.7, tApex]], { endRate: 0 });
    shot(shots.chase([-3.4, 1.9, -9], [0, 0.5, 12], 40), { duration: 8.2, at: 0, ease: 'sine.inOut' });
    reveal(tl, st, ['v1', 'v2'], 0.5, 1.0);
    beat(1, 2.6);
    reveal(tl, st, ['v3'], 2.6, 0);
    beat(2, 3.6);
    reveal(tl, st, ['a1'], 3.6, 0);
    beat(3, 6.0);
    reveal(tl, st, ['b1'], 6.0, 0);
    tl.to(st.v, { ribbonOpacity: 1, zone: 1, duration: 1 }, 6.4);
    beat(4, 7.6);
    reveal(tl, st, ['b2'], 7.6, 0);
    tl.call(() => audio.sfx('impact', { gain: 0.4 }), undefined, 8.2);
    // demonstration: braking into the chicane in slow motion, then out
    // from the chase bearing (rear-right, ≈ −2.78 rad) round to the right side for the braking, so
    // both blends (in at 8.2 s, out at 14.7 s) are short swings
    // wider and aimed above the car so it sits in the lower third, clear of the two derivation panels
    shot(shots.carOrbit({ radius: [12, 14], height: [3.2, 4.0], from: -2.6, to: -1.3, fov: 36, look: [0, 2.6, 0] }), { duration: 6.5, at: 8.2, blend: 1.4, ease: 'sine.inOut' });
    tl.to(st, { lapTime: tOut, duration: 4.6, ease: 'power1.in' }, 14.7);
    shot(shots.chase([-3.0, 2.0, -8.5], [0, 0.4, 10], 40), { duration: 4.6, at: 14.7, blend: 1.2 });
  },
  update() {
    const c = T1(); const m = getAssets().pdf;
    // braking zone before the chicane entry (illustrative length: the documents give the deceleration b only)
    ribbonUniforms.uOpacity.value = sv('ribbonOpacity'); ribbonUniforms.uFrom.value = c.sStart - BRAKE_ZONE; ribbonUniforms.uTo.value = c.sStart; ribbonUniforms.uMode.value = 0; ribbonUniforms.uHead.value = -1;
  },
  Content3D() {
    const { line, pdf: m } = getAssets();
    const c = T1();
    const at = (s: number, up: number, out: THREE.Vector3) => out.copy(line.sample(s, 0).position).add(new THREE.Vector3(0, up, 0));
    return (
      <>
        <TrackRibbon width={3.2} />
        <Label3D k="zone" className="label3d red" get={(o) => at(c.sStart - BRAKE_ZONE / 2, 2.4, o)}><span>Frenagem · b ≈ {f(m.longitudinal.b, 4)} m/s²</span><span className="sub">desaceleração ideal a {f(m.power.v, 0)} m/s · zona ilustrativa</span></Label3D>
      </>
    );
  },
  Overlay() {
    const m = pdf(); const Lg = m.longitudinal, F = m.forces, P = m.power;
    return (
      <>
        <SceneHeader pinned />
        <div className="ov-left stack panel glass eq-steps" style={{ top: '22%', transform: 'none', width: 'min(560px, 36vw)', maxWidth: 'min(560px, 36vw)', padding: '18px 24px' }}>
          <div className="step-title">5.1 · Velocidade máxima</div>
          <StageText k="v1"><div className="note-small">Na velocidade máxima, a potência nas rodas equilibra o arrasto. Da etapa 3, F<sub>D</sub> = {f(F.kD, 2)}v².</div>
            <Eq className="small" tex={R`P_w=F_DV_{max}\;\Rightarrow\;${t(P.Pw, 0, true)}=${t(F.kD, 2)}V_{max}^2\cdot V_{max}=${t(F.kD, 2)}V_{max}^3`} /></StageText>
          <StageText k="v2"><Eq className="small" tex={R`V_{max}^3=\frac{${t(P.Pw, 0, true)}}{${t(F.kD, 2)}}\approx${t(Lg.Vmax3, 6)}`} /><Eq className="small" tex={R`V_{max}\approx\sqrt[3]{${t(Lg.Vmax3, 6)}}\approx${t(Lg.Vmax, 6)}\ \text{m/s}\approx${t(Lg.Vmax_kmh, 3)}\ \text{km/h}`} /></StageText>
          <StageText k="v3"><div className="step-title" style={{ marginTop: 6 }}>5.2 · Velocidade efetiva nas retas</div>
            <Eq className="small" tex={R`V_r=${t(Lg.f, 2)}V_{max}\approx${t(Lg.f, 2)}\cdot${t(Lg.Vmax, 6)}\approx${t(Lg.Vr, 6)}\ \text{m/s}`} /><Eq className="small" tex={R`V_r\approx${t(Lg.Vr, 6)}\cdot3{,}6\approx${t(Lg.Vr_kmh, 3)}\ \text{km/h}`} />
            <div className="note-small">O fator {f(Lg.f, 2)} é adotado, não derivado dos exemplos de aceleração e frenagem. Rolamento desprezado somente no limite de velocidade. <Badge kind="hypothesis" /></div></StageText>
        </div>
        <div className="ov-right stack panel glass eq-steps" style={{ top: '12%', transform: 'none', width: 'min(700px, 43vw)', maxWidth: 'min(700px, 43vw)', padding: '22px 28px' }}>
          <div className="step-title">5.3 · Aceleração em linha reta (a {f(P.v, 0)} m/s)</div>
          <StageText k="a1"><Eq className="small" tex={R`a=\frac{F_t-F_D-F_{rr}}{m}\approx\frac{${t(P.Ft, 6)}-${t(F.FD, 0, false)}-${t(F.Frr, 2)}}{${t(m.params.m, 0)}}`} /><Eq className="small" tex={R`a\approx\frac{${t(Lg.a_mid, 6)}-${t(F.Frr, 2)}}{${t(m.params.m, 0)}}\approx\frac{${t(Lg.a_num, 6)}}{${t(m.params.m, 0)}}\approx${t(Lg.a, 4)}\ \text{m/s}^2`} /></StageText>
          <StageText k="b1"><div className="step-title" style={{ marginTop: 6 }}>5.4 · Frenagem em linha reta (a {f(P.v, 0)} m/s)</div>
            <Eq className="small" tex={R`b=\frac{F_\mu+F_D+F_{rr}}{m}=\frac{${t(F.Fmu, 2, true)}+${t(F.FD, 0, false)}+${t(F.Frr, 2)}}{${t(m.params.m, 0)}}`} /><Eq className="small" tex={R`b=\frac{${t(Lg.b_mid, 2, true)}+${t(F.Frr, 2)}}{${t(m.params.m, 0)}}=\frac{${t(Lg.b_num, 2, true)}}{${t(m.params.m, 0)}}=${t(Lg.b, 5)}\approx${t(Lg.b, 4)}\ \text{m/s}^2`} /></StageText>
          <StageText k="b2"><div className="note-small">a e b são exemplos complementares, não entradas diretas da integral; b é o módulo da desaceleração ideal. <Badge kind="model" /></div></StageText>
        </div>
      </>
    );
  },
};
