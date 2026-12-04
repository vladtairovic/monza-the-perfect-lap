import type { CSSProperties } from 'react';
import * as THREE from 'three';
import type { gsap } from 'gsap';
import { audio } from '@/engines/audio';
import { shots } from '@/engines/cameras/CameraRig';
import { engineWorld, sf26Live, sf26World, SF26_WHEEL, ersLive } from '@/worlds/EngineWorld';
import { getAssets } from '@/core/assets';
import { stage } from '@/core/stage';
import { Badge, Eq } from '@/components/scientific/primitives';
import { fmtBR as f, texBR as t, type PdfModel } from '@/engines/mathematics/pdfModel';
import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useStageFrame } from '@/components/scientific/primitives';
import { Arrow3D, Label3D, SceneHeader, StageText, sv } from './shared';
import type { SceneImpl } from './types';
import './scenes.css';

// =================================================================================================
// 06 — THE HEART OF POWER (PDF tópico 2: potência do carro), exactly 15 s. Engine bay (src/worlds/EngineWorld.tsx):
// the V6 hybrid modelled inside the supplied SF-26 model is taken apart (exploded view) in sync with 2.1
// (Pm + Pe = P), 2.2 (Pw = ηP, Pperda) and 2.3 (Ft = Pw / v) and put back together; the SF-26 rear wheel turns on
// the dyno roller where the wheel power becomes traction. Every number comes from getAssets().pdf.
// Timing: explode 2.0–4.4 s · formulas 2.8–7.8 s (everything on screen by 7.8 s) · reassembly 9.2–12.2 s ·
// assembled unit running to 15.0 s.
const pdf = (): PdfModel => getAssets().pdf;
const R = String.raw;
const S_END = 15.0;
const N_PER_M = 10000; // arrow scale: newtons per metre
const MS_PER_M = 100; // arrow scale: (m/s) per metre

function reveal(tl: gsap.core.Timeline, st: typeof stage, keys: string[], t0: number, step: number, dur = 0.6) {
  keys.forEach((k, i) => tl.to(st.v, { [k]: 1, duration: dur, ease: 'power2.out' }, t0 + i * step));
}
const fade = (tl: gsap.core.Timeline, st: typeof stage, k: string, to: number, at: number, dur = 0.8) => tl.to(st.v, { [k]: to, duration: dur, ease: 'sine.inOut' }, at);

/**
 * Orbit around a bay-local centre sampled into a Catmull-Rom camera path (shots.path). The target is shifted
 * sideways (screen-left) by `shift` metres so the subject sits right of the formula panel. Angles around +Y from +Z.
 */
function framedOrbit(o: { c: [number, number, number]; r: [number, number]; h: [number, number]; a: [number, number]; shift: [number, number]; lookY?: number; fov?: number | [number, number]; ease?: (u: number) => number; n?: number }) {
  const n = o.n ?? 8; const L = THREE.MathUtils.lerp;
  const points: THREE.Vector3[] = []; const targets: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n; const a = L(o.a[0], o.a[1], u), r = L(o.r[0], o.r[1], u), h = L(o.h[0], o.h[1], u), sh = L(o.shift[0], o.shift[1], u);
    const px = o.c[0] + Math.sin(a) * r, pz = o.c[2] + Math.cos(a) * r;
    const fx = -Math.sin(a), fz = -Math.cos(a); // horizontal view direction
    points.push(engineWorld(px, o.c[1] + h, pz));
    targets.push(engineWorld(o.c[0] + fz * sh, o.c[1] + (o.lookY ?? 0), o.c[2] - fx * sh));
  }
  return shots.path({ points, targets, fov: o.fov ?? 36, ease: o.ease });
}
const sine = (u: number) => 0.5 - 0.5 * Math.cos(Math.PI * u);

/** label anchor on a (moving) engine part: engine-local centroid + offset */
const tmpV = new THREE.Vector3();
const onPart = (id: keyof typeof sf26Live, dx: number, dy: number, dz: number) => (o: THREE.Vector3) => sf26World(tmpV.copy(sf26Live[id]).add(new THREE.Vector3(dx, dy, dz)), o);

// ---- balloons: one per power term, in fixed slots of a right-hand column (they never overlap the model or each
// other), each tied by an elbow connector to its component; the anchors follow the parts as they fly apart.
type Balloon = { k: string; tone: string; title: string; value: (P: PdfModel['power']) => string; anchor: (o: THREE.Vector3) => THREE.Vector3 };
const W_ = SF26_WHEEL;
const BALLOONS: Balloon[] = [
  { k: 'lTot', tone: '#e2c486', title: 'Potência total · P = Pm + Pe', value: (P) => `${f(P.P, 0, true)} W`, anchor: onPart('top', 0, 0.12, 0.05) },
  { k: 'lLoss', tone: '#ff4a5c', title: 'Perdas · calor (escape)', value: (P) => `Pperda = ${f(P.Ploss, 0, true)} W`, anchor: onPart('left', 0.08, 0.04, -0.05) },
  { k: 'lOut', tone: '#f4f8ff', title: 'Transmissão → rodas', value: (P) => `Pw = ηP = ${f(P.Pw, 0, true)} W`, anchor: onPart('rear', 0, 0.06, -0.15) },
  { k: 'lIce', tone: '#ff6a4a', title: 'Motor a combustão · V6', value: (P) => `Pm = ${f(P.Pm, 0, true)} W`, anchor: onPart('core', 0.12, -0.02, 0.05) },
  { k: 'lEle', tone: '#e2c486', title: 'MGU-K + Bateria', value: (P) => `Pe = ${f(P.Pe, 0, true)} W`, anchor: (o) => sf26World(tmpV.copy(ersLive.battery).add(new THREE.Vector3(0.1, 0.06, 0)), o) },
  { k: 'lFt', tone: '#f4f8ff', title: 'Roda traseira do SF-26 · tração', value: (P) => `Ft ≈ ${f(P.Ft, 2)} N · v = ${f(P.v, 0)} m/s`, anchor: (o) => engineWorld(W_.halfWidth, W_.center.y + 0.05, W_.center.z, o) },
];
const balloonScreen = BALLOONS.map(() => ({ x: 0, y: 0, on: false }));
function BalloonProjector() {
  const camera = useThree((st) => st.camera); const size = useThree((st) => st.size);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    BALLOONS.forEach((b, i) => {
      b.anchor(v); v.project(camera);
      const o = balloonScreen[i]; o.on = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      o.x = (v.x * 0.5 + 0.5) * size.width; o.y = (-v.y * 0.5 + 0.5) * size.height;
    });
  });
  return null;
}
function BalloonLayer() {
  const P = pdf().power;
  const boxes = useRef<(HTMLDivElement | null)[]>([]);
  const lines = useRef<(SVGPathElement | null)[]>([]); const shadows = useRef<(SVGPathElement | null)[]>([]);
  const dots = useRef<(SVGCircleElement | null)[]>([]); const rings = useRef<(SVGCircleElement | null)[]>([]);
  const slot = useRef(BALLOONS.map((_, i) => i));
  useStageFrame(() => {
    // connector lines never cross: each balloon takes the slot of its anchor's rank in screen height (smoothed)
    const order = BALLOONS.map((_, i) => i).sort((a, b) => balloonScreen[a].y - balloonScreen[b].y);
    order.forEach((idx, rank) => { const d = rank - slot.current[idx]; slot.current[idx] = Math.abs(d) < 0.01 ? rank : slot.current[idx] + d * 0.22; });
    BALLOONS.forEach((b, i) => {
      const el = boxes.current[i], l = lines.current[i], sh = shadows.current[i], d = dots.current[i], rg = rings.current[i]; if (!el || !l || !sh || !d || !rg) return;
      const o = sv(b.k); el.style.opacity = String(o); el.style.visibility = o > 0.002 ? 'visible' : 'hidden';
      el.style.top = `calc(15vh + ${slot.current[i].toFixed(3)} * 12.4vh)`;
      const r = el.getBoundingClientRect(); const a = balloonScreen[i];
      const x1 = r.left, y1 = r.top + r.height / 2, xe = x1 - 28;
      const dPath = `M${x1},${y1} L${xe},${y1} L${a.x},${a.y}`;
      l.setAttribute('d', dPath); sh.setAttribute('d', dPath);
      d.setAttribute('cx', String(a.x)); d.setAttribute('cy', String(a.y)); rg.setAttribute('cx', String(a.x)); rg.setAttribute('cy', String(a.y));
      const lo = a.on ? o : 0; l.style.opacity = String(lo); sh.style.opacity = String(lo * 0.7); d.style.opacity = String(lo); rg.style.opacity = String(lo * 0.8);
    });
  });
  return (
    <>
      <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
        {BALLOONS.map((b, i) => (
          <g key={b.k}>
            <path ref={(e) => { shadows.current[i] = e; }} fill="none" stroke="rgba(0,0,0,0.75)" strokeWidth={3} strokeLinejoin="round" style={{ opacity: 0 }} />
            <path ref={(e) => { lines.current[i] = e; }} fill="none" stroke={b.tone} strokeWidth={1.25} strokeLinejoin="round" style={{ opacity: 0 }} />
            <circle ref={(e) => { rings.current[i] = e; }} r={7} fill="none" stroke={b.tone} strokeWidth={1} style={{ opacity: 0 }} />
            <circle ref={(e) => { dots.current[i] = e; }} r={3.2} fill={b.tone} stroke="#000" strokeWidth={1} style={{ opacity: 0 }} />
          </g>
        ))}
      </svg>
      {BALLOONS.map((b, i) => (
        <div key={b.k} ref={(e) => { boxes.current[i] = e; }} className="callout"
          style={{ top: `calc(15vh + ${i} * 12.4vh)`, right: 'var(--safe)', width: 'min(330px, 21vw)', borderColor: b.tone, opacity: 0, visibility: 'hidden', transition: 'none' }}>
          <div className="callout-k" style={{ color: b.tone }}>{b.title}</div>
          <div className="t-mono" style={{ fontSize: 'clamp(14px, 1.05vw, 18px)', color: '#f4f8ff' }}>{b.value(P)}</div>
        </div>
      ))}
    </>
  );
}

export const pe7: SceneImpl = {
  build({ tl, stage: st, beat, shot }) {
    st.car.visible = false;
    Object.assign(st.v, { bay: 0, explode: 0, phase: 0, wheelSpin: 0, ers: 0, heat: 0, hlIce: 0, hlEle: 0, hlOut: 0, flowIce: 0, flowEle: 0, flowOut: 0 });
    // continuous drivers (frame-rate independent: functions of timeline time)
    tl.fromTo(st.v, { phase: 0 }, { phase: S_END, duration: S_END, ease: 'none' }, 0);
    tl.fromTo(st.v, { wheelSpin: 0 }, { wheelSpin: -1.2, duration: 5.2, ease: 'power1.in' }, 0);
    tl.to(st.v, { wheelSpin: -1.2 - 9.8 * 6.0, duration: S_END - 5.2, ease: 'none' }, 5.2); // 6 rad/s once P_w reaches the wheel

    // ---- 0 · the SF-26 power unit, assembled ---------------------------------------------------------
    beat(0, 0);
    tl.to(st.v, { bay: 1, duration: 1.6, ease: 'power1.inOut' }, 0.1);
    tl.call(() => audio.sfx('holo-on', { gain: 0.35 }), undefined, 0.3);
    shot(framedOrbit({ c: [0, 1.05, 0.0], r: [2.8, 2.45], h: [0.8, 0.55], a: [0.55, 0.8], shift: [0, 0.1], fov: 34 }), { duration: 2.6, at: 0 });
    reveal(tl, st, ['lPu'], 0.7, 0);
    fade(tl, st, 'lPu', 0, 2.4, 0.4);

    // ---- 1 · exploded view ---------------------------------------------------------------------------
    beat(1, 2.0);
    tl.call(() => audio.sfx('whoosh', { gain: 0.45 }), undefined, 2.0);
    tl.to(st.v, { explode: 1, duration: 2.4, ease: 'power2.inOut' }, 2.0);
    shot(framedOrbit({ c: [0, 1.0, -0.45], r: [6.3, 6.0], h: [1.3, 1.15], a: [1.16, 1.3], shift: [0.5, 0.55], fov: 38, ease: sine }), { duration: 7.2, at: 2.0, blend: 1.6 });

    // ---- 2 · 2.1 total power -------------------------------------------------------------------------
    beat(2, 2.8);
    reveal(tl, st, ['panel', 's21'], 2.8, 0.15, 0.5);
    reveal(tl, st, ['pm', 'lIce', 'hlIce', 'flowIce'], 3.1, 0.08, 0.6);
    tl.call(() => audio.sfx('data-tick', { gain: 0.4 }), undefined, 3.1);
    reveal(tl, st, ['pe', 'lEle', 'ers', 'flowEle', 'arrE'], 3.8, 0.08, 0.6);
    tl.call(() => audio.sfx('data-tick', { gain: 0.4 }), undefined, 3.8);
    reveal(tl, st, ['ptot', 'lTot'], 4.5, 0.1, 0.6);
    tl.call(() => audio.sfx('scan', { gain: 0.35 }), undefined, 4.5);

    // ---- 3 · 2.2 wheel power and loss ----------------------------------------------------------------
    beat(3, 5.2);
    fade(tl, st, 'hlIce', 0.3, 5.2);
    reveal(tl, st, ['s22', 'pw', 'lOut', 'hlOut', 'flowOut', 'arrW'], 5.2, 0.08, 0.6);
    reveal(tl, st, ['ploss', 'lLoss', 'heat', 'arrL'], 5.9, 0.08, 0.6);
    tl.call(() => audio.sfx('data-tick', { gain: 0.4 }), undefined, 5.9);

    // ---- 4 · 2.3 traction force at the wheel ---------------------------------------------------------
    beat(4, 6.6);
    fade(tl, st, 'hlOut', 0.45, 6.6);
    reveal(tl, st, ['s23', 'vv', 'arrV'], 6.6, 0.08, 0.6);
    reveal(tl, st, ['ft', 'lFt', 'arrFt', 'obs'], 7.1, 0.05, 0.6);
    tl.call(() => audio.sfx('reveal', { gain: 0.4 }), undefined, 7.1);

    // ---- 5 · reassembly, then the assembled unit runs ------------------------------------------------
    beat(5, 9.2);
    shot(framedOrbit({ c: [0, 1.0, -0.45], r: [6.0, 6.3], h: [1.15, 1.3], a: [1.3, 1.06], shift: [0.55, 0.5], fov: 38, ease: sine }), { duration: S_END - 9.2, at: 9.2, blend: 1.4 });
    tl.call(() => audio.sfx('whoosh', { gain: 0.35 }), undefined, 9.2);
    tl.to(st.v, { explode: 0, duration: 3.0, ease: 'power2.inOut' }, 9.2);
    fade(tl, st, 'heat', 0.35, 9.2); fade(tl, st, 'hlOut', 0.25, 9.2); fade(tl, st, 'hlIce', 0.18, 9.2);
    tl.call(() => audio.sfx('impact', { gain: 0.35 }), undefined, 12.2);
    tl.to(st.v, { hlIce: 0.8, duration: 0.2, ease: 'power2.out' }, 12.2); // parts lock in place
    tl.to(st.v, { hlIce: 0.25, duration: 1.0, ease: 'sine.inOut' }, 12.4);
    tl.to({}, { duration: 0.01 }, S_END - 0.01);
  },

  Content3D() {
    const P = pdf().power;
    const ftLen = P.Ft / N_PER_M, vLen = P.v / MS_PER_M;
    const W = SF26_WHEEL;
    return (
      <>
        <Label3D k="lPu" get={onPart('top', 0, 0.22, 0)}><span>Unidade de potência do SF-26</span><span className="sub">V6 turbo híbrido do próprio modelo 3D do carro</span></Label3D>
        <BalloonProjector />
        {/* 3D vectors of the energy paths: P_e battery → MGU-K, P_w transmission → wheel, losses rising from the exhaust */}
        <Arrow3D color="#e2c486" radius={0.014} get={(s) => { const k = sv('arrE'); s.visible = k > 0.01; sf26World(ersLive.battery, s.origin); const b = sf26World(ersLive.mguk, new THREE.Vector3()); s.dir.subVectors(b, s.origin).normalize(); s.length = s.origin.distanceTo(b) * 0.85 * k; }} />
        <Arrow3D color="#f4f8ff" radius={0.016} get={(s) => { const k = sv('arrW'); s.visible = k > 0.01; sf26World(tmpV.copy(sf26Live.rear).add(new THREE.Vector3(0, -0.05, -0.2)), s.origin); const b = engineWorld(0, W.center.y, W.center.z + W.r + 0.05, new THREE.Vector3()); s.dir.subVectors(b, s.origin).normalize(); s.length = s.origin.distanceTo(b) * 0.92 * k; }} />
        <Arrow3D color="#ff4a3a" radius={0.014} get={(s) => { const k = sv('arrL'); s.visible = k > 0.01; sf26World(tmpV.copy(sf26Live.left).add(new THREE.Vector3(0.06, 0.12, -0.1)), s.origin); s.dir.set(0, 1, 0); s.length = 0.42 * k; }} />
        {/* traction force at the contact patch (forward = +Z, the front of the car) and speed at the hub */}
        <Arrow3D color="#ff2a1a" radius={0.03} get={(s) => { const k = sv('arrFt'); s.visible = k > 0.01; engineWorld(0, W.center.y - W.r + 0.03, W.center.z, s.origin); s.dir.set(0, 0, 1); s.length = ftLen * k; }} />
        <Arrow3D color="#c6a76a" radius={0.022} get={(s) => { const k = sv('arrV'); s.visible = k > 0.01; engineWorld(W.halfWidth + 0.08, W.center.y, W.center.z, s.origin); s.dir.set(0, 0, 1); s.length = vLen * k; }} />
      </>
    );
  },

  Overlay() {
    const P = pdf().power;
    const sub: CSSProperties = { fontFamily: 'var(--f-mono)', fontSize: 'clamp(11px, 0.8vw, 13px)', letterSpacing: '0.18em', color: 'rgba(234,244,255,0.72)', textTransform: 'uppercase', marginTop: 6 };
    const col: CSSProperties = { top: '11%', transform: 'none', maxWidth: 'min(600px, 38vw)', width: 'min(600px, 38vw)', display: 'flex', flexDirection: 'column', gap: 2, padding: '18px 26px' };
    return (
      <>
        <SceneHeader align="right" />
        <BalloonLayer />
        <StageText k="panel" className="ov-left panel glass eq-steps eng-panel" style={col}>
          <div className="step-title">2 · Potência do carro</div>
          <div className="note-small">Motor V6 turbo híbrido do modelo 3D do SF-26. MGU-K e bateria posicionados como num F1 real (o modelo do carro não traz essas peças).</div>
          <StageText k="s21"><div style={sub}>2.1 · Potência total</div></StageText>
          <StageText k="pm"><Eq className="small" tex={R`P_m=${t(P.Pm / 1000, 0)}\cdot1000=${t(P.Pm, 0, true)}\ \text{W}`} /></StageText>
          <StageText k="pe"><Eq className="small" tex={R`P_e=${t(P.Pe / 1000, 0)}\cdot1000=${t(P.Pe, 0, true)}\ \text{W}`} /></StageText>
          <StageText k="ptot"><Eq className="small" tex={R`P=P_m+P_e=${t(P.P, 0, true)}\ \text{W}`} /></StageText>
          <StageText k="s22"><div style={sub}>2.2 · Potência nas rodas</div></StageText>
          <StageText k="pw"><Eq className="small" tex={R`P_w=\eta P=${t(P.eta, 2)}\cdot${t(P.P, 0, true)}=${t(P.Pw, 0, true)}\ \text{W}`} /></StageText>
          <StageText k="ploss"><Eq className="small" tex={R`P_{perda}=P-P_w=${t(P.Ploss, 0, true)}\ \text{W}`} /></StageText>
          <StageText k="s23"><div style={sub}>2.3 · Força de tração a {f(P.v_kmh, 0)} km/h</div></StageText>
          <StageText k="vv"><Eq className="small" tex={R`v=\frac{${t(P.v_kmh, 0)}}{3{,}6}=${t(P.v, 0)}\ \text{m/s}`} /></StageText>
          <StageText k="ft">
            <Eq className="small" tex={R`P_w=F_t\,v\;\Rightarrow\;F_t=\frac{P_w}{v}=\frac{${t(P.Pw, 0, true)}}{${t(P.v, 0)}}`} />
            <Eq className="small" tex={R`F_t\approx${t(P.Ft, 2)}\ \text{N}`} />
          </StageText>
          <StageText k="obs">
            <div className="note-small" style={{ marginTop: 6, lineHeight: 1.4 }}><Badge kind="model" /> Potência constante e simultânea, sem gerenciamento de energia; torque e aderência podem limitar a força real.</div>
          </StageText>
        </StageText>
      </>
    );
  },
};
