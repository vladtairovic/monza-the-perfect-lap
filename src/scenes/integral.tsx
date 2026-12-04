import { useRef, type CSSProperties, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { gsap } from 'gsap';
import { audio } from '@/engines/audio';
import { shots } from '@/engines/cameras/CameraRig';
import { getAssets } from '@/core/assets';
import type { stage } from '@/core/stage';
import { Badge, Eq } from '@/components/scientific/primitives';
import { fmtBR as f, texBR as t, lapBR, type PdfModel } from '@/engines/mathematics/pdfModel';
import { integralWorld as IW } from '@/worlds/IntegralWorld';
import { BAR, BOX, HL, NM, NP, X_BAR, X_SHEET, X_STRIP, Y_MID, barSegments, sToX, buildCellGrid } from '@/worlds/integral/layout';
import { axisTip } from '@/worlds/integral/DomainFrame';
import { SceneHeader, StageText, sv, useStageOpacity } from './shared';
import { usePresentation } from '@/core/store';
import { SCENES } from '@/core/sceneRegistry';
import type { SceneImpl } from './types';
import './scenes.css';

/**
 * 10–11 — THE THIRD DIMENSION / SOLVING BY PARTS (PDF "Monza_Integrais_Triplas_Com_Integracao_Por_Partes",
 * tópicos 6.1–6.12) in the INTEGRAL SPACE (src/worlds/integral/). Every number comes from getAssets().pdf.
 * p11: the domain D is assembled with its three axes, the integrand 1/v is painted on it, dV is isolated and the
 *      first integration (in s) collapses the box into the (μ, p) sheet T_r p^{-1/3} + T_c μ^{-1/2}.
 * p12: same space, other composition and camera: the sheet collapses along μ (by parts), the strip along p
 *      (by parts) into the scalar T̄ — a gold column split into 250A_r and 250A_c.
 * Timing: ≤ 20 s; every panel, formula, label and hologram is on screen by 10 s; 10–19.4 s = demonstration.
 */
const pdf = (): PdfModel => getAssets().pdf;
const R = String.raw;

/** staggered reveal of stage.v keys */
function reveal(tl: gsap.core.Timeline, st: typeof stage, keys: string[], t0: number, step: number, dur = 0.5) {
  keys.forEach((k, i) => tl.to(st.v, { [k]: 1, duration: dur, ease: 'power2.out' }, t0 + i * step));
}

// ------------------------------------------------------------------------------------------------
// overlay primitives: height-aware equation size (the long derivations fit at 1280×720 and 1600×900)
const EQ_FS = 'clamp(10px, min(1.0vw, 1.6vh), 18px)';
/** scene 12 carries the longest derivation: slightly smaller equations */
const EQ_FS12 = 'clamp(10px, min(0.95vw, 1.5vh), 17px)';
const NOTE: CSSProperties = { fontSize: 'clamp(10.5px, 1.45vh, 13px)', lineHeight: 1.45 };
const MARGIN = 'calc(var(--safe) * 0.6)';
/** panels sit between the HUD lines: top clears the HUD kicker, bottom clears the HUD scene bar */
const TOP = 'calc(var(--safe) * 0.6 + 24px)';
const BOTTOM = 'calc(var(--safe) * 0.55 + 40px)';
const MAX_H = `calc(100vh - ${TOP} - ${BOTTOM})`;
const W11L = 'min(470px, 29vw)', W11R = 'min(560px, 34vw)', W12 = 'min(480px, 29vw)';
/** scene 10: the left column starts below the pinned title; the right column runs the full height (roomier equations) */
const TOP11L = '20vh';
const EQ_FS11R = 'clamp(11px, min(1.12vw, 1.95vh), 21px)';
/** compact display equation: inline KaTeX in \displaystyle (no .katex-display vertical margins) */
function Q({ tex, fs = EQ_FS }: { tex: string; fs?: string }) { return <Eq className="small" display={false} tex={R`\displaystyle ${tex}`} style={{ fontSize: fs, margin: '3px 0', textAlign: 'center', lineHeight: 1.25 }} />; }
/** glass column; with `k` the whole panel fades with stage.v[k] (so it never covers the opening title) */
function Col({ children, style, className = '', k }: { children: ReactNode; style: CSSProperties; className?: string; k?: string }) {
  const ref = useStageOpacity(k ?? '__always');
  return <div ref={k ? ref : undefined} className={`panel glass eq-steps eq-fit ${className}`} style={{ position: 'absolute', opacity: k ? 0 : 1, display: 'flex', flexDirection: 'column', gap: 'clamp(3px, 0.75vh, 9px)', padding: 'clamp(12px, 2vh, 20px) clamp(14px, 1.4vw, 22px)', boxSizing: 'border-box', ...style }}>{children}</div>;
}
/** variable inside an upper-case title (keeps μ, s, p in their mathematical case) */
const Var = ({ children }: { children: ReactNode }) => <span style={{ textTransform: 'none', fontFamily: 'var(--f-serif)', fontStyle: 'italic', fontSize: '1.25em', letterSpacing: 0 }}>{children}</span>;
const Title = ({ children }: { children: ReactNode }) => <div className="step-title">{children}</div>;
const Result = ({ k, children }: { k: string; children: ReactNode }) => <StageText k={k} style={{ borderLeft: '2px solid var(--c-gold)', paddingLeft: 10 }}>{children}</StageText>;

/** scene title (same markup as SceneHeader) whose fade is driven by stage.v.hdr, so the panels can enter right after it */
function Header() {
  const scene = usePresentation((s) => s.scene);
  const meta = SCENES[scene];
  const ref = useStageOpacity('hdr');
  return (
    <div ref={ref} className="scene-header big" style={{ transition: 'none', opacity: 0 }}>
      <div className="t-kicker">{meta.actTitle} · {String(meta.number).padStart(2, '0')}</div>
      <div className="t-display sh-title">{meta.title}</div>
      <div className="t-serif sh-sub">{meta.subtitle}</div>
    </div>
  );
}

/** 3-D anchored tag (label line on the side facing the anchor); opacity = stage.v[k] */
function Tag3D({ k, at, align = 'right', tone = '', children }: { k: string; at: THREE.Vector3; align?: 'left' | 'right'; tone?: '' | 'gold' | 'red'; children: ReactNode }) {
  const div = useRef<HTMLDivElement>(null!);
  useFrame(() => { if (div.current) { const o = sv(k); div.current.style.opacity = String(o); div.current.style.display = o > 0.002 ? 'block' : 'none'; } });
  const left = align === 'left';
  const line = tone === 'gold' ? 'var(--c-gold)' : tone === 'red' ? 'var(--c-red)' : 'var(--c-holo)';
  return (
    <group position={at}>
      <Html zIndexRange={[9, 0]} style={{ pointerEvents: 'none' }}>
        <div ref={div} className="label3d" style={{ opacity: 0, display: 'none', textTransform: 'none', letterSpacing: '0.04em', transform: left ? 'translate(calc(-100% - 12px), -50%)' : 'translate(12px, -50%)', borderLeft: left ? 0 : `1px solid ${line}`, borderRight: left ? `1px solid ${line}` : 0, textAlign: left ? 'right' : 'left' }}>{children}</div>
      </Html>
    </group>
  );
}

/** world position of the centre of a domain cell (bin b, μ index i, p index j) */
function cellWorld(b: number, i: number, j: number) {
  const g = buildCellGrid(pdf()); const n = b * NM * NP + i * NP + j;
  return IW(g.p0[n * 3], g.p0[n * 3 + 1], g.p0[n * 3 + 2]);
}

// camera paths (integral-world coordinates); A = 0–10 s (reading), B = 10–19.4 s (demonstration)
const SHOT11A = () => shots.path({ points: [IW(-11.0, 7.0, 10.6), IW(-10.2, 6.5, 9.7), IW(-9.4, 6.0, 8.9)], targets: [IW(0.4, 1.4, -0.1), IW(0.48, 1.43, -0.1), IW(0.55, 1.45, -0.1)], fov: 34 });
const SHOT11B = () => shots.path({ points: [IW(-9.4, 6.0, 8.9), IW(-7.6, 5.85, 10.4), IW(-5.4, 5.7, 11.2), IW(-3.6, 5.6, 11.4)], targets: [IW(0.55, 1.45, -0.1), IW(0.8, 1.47, -0.13), IW(1.0, 1.49, -0.17), IW(1.15, 1.5, -0.2)], fov: 34 });
const SHOT12A = () => shots.orbit({ center: IW(3.2, 0.12, 0), radius: [14.2, 13.2], height: [1.6, 2.0], from: 0.95, to: 0.62, fov: 34 });
const SHOT12B = () => shots.orbit({ center: IW(3.2, 0.12, 0), radius: [13.2, 12.4], height: [2.0, 1.3], from: 0.62, to: 0.2, fov: 34 });

// =================================================================================================
// 10 — THE THIRD DIMENSION (6.1–6.3)
export const p11: SceneImpl = {
  build({ tl, stage: st, beat, shot }) {
    st.car.visible = false;
    st.v.hdr = 1;
    // opening: three-quarter view from the s = 0 end, the box recedes along s
    beat(0, 0);
    shot(SHOT11A(), { duration: 10, at: 0, ease: 'sine.inOut' });
    tl.call(() => audio.sfx('scan', { gain: 0.45 }), undefined, 0.4);
    tl.to(st.v, { axes: 1, duration: 1.4, ease: 'power2.inOut' }, 0.4);
    tl.to(st.v, { hdr: 0, duration: 0.7, ease: 'power1.in' }, 1.0);
    tl.to(st.v, { pL: 1, duration: 0.4 }, 1.5);
    reveal(tl, st, ['f1', 'f2', 'f3'], 1.7, 0.5);
    // D: cells assemble bin by bin along s, then the integrand colour 1/v is painted
    beat(1, 3.1);
    tl.to(st.v, { build: 1, duration: 1.5, ease: 'power1.inOut' }, 3.1);
    tl.call(() => audio.sfx('data-tick', { gain: 0.4 }), undefined, 3.1);
    reveal(tl, st, ['l1', 'lblAxes', 'l2', 'l3'], 3.1, 0.35);
    tl.to(st.v, { field: 1, duration: 1.0 }, 4.0);
    tl.to(st.v, { split: 1, duration: 0.8 }, 4.2);
    reveal(tl, st, ['lblField'], 4.5, 0);
    // dV: one cell isolated, the lattice opens
    beat(2, 5.3);
    tl.to(st.v, { dV: 1, duration: 0.6, ease: 'power2.out' }, 5.3);
    tl.call(() => audio.sfx('lock-on', { gain: 0.4 }), undefined, 5.3);
    reveal(tl, st, ['dv1', 'lblDV'], 5.4, 0.25);
    // T̄ expression
    beat(3, 6.6);
    tl.to(st.v, { pR: 1, duration: 0.4 }, 6.3);
    reveal(tl, st, ['t1', 't2', 't3'], 6.6, 0.5);
    // integration in s (formulas) + ghost of the (μ, p) sheet it produces
    beat(4, 8.1);
    reveal(tl, st, ['s1', 's2', 's3'], 8.1, 0.5);
    tl.to(st.v, { ghostSheet: 1, duration: 0.8 }, 8.3);
    reveal(tl, st, ['lblSheet'], 8.7, 0);
    // ---- demonstration (10–19.4 s): the front sweeps s = 0 → 5793 m and accumulates ds / v
    tl.to(st.v, { dV: 0, lblDV: 0, duration: 0.5 }, 10.2);
    tl.to(st.v, { cS: 1, duration: 4.4, ease: 'power1.inOut' }, 10.8);
    tl.to(st.v, { boxDim: 1, lblField: 0, duration: 1.2 }, 11.0);
    tl.to(st.v, { ghostSheet: 0.3, duration: 0.8 }, 14.6);
    tl.call(() => audio.sfx('data-tick', { gain: 0.45 }), undefined, 10.8);
    tl.call(() => audio.sfx('lock-on', { gain: 0.45 }), undefined, 14.9);
    shot(SHOT11B(), { duration: 9.4, at: 10, ease: 'sine.inOut' });
    tl.set(st.v, { end: 1 }, 19.4);
  },
  Content3D() {
    const m = pdf(); const T = m.triple, G = m.geometry;
        return (
      <>
        <Tag3D k="lblAxes" at={IW(BOX.x0, BOX.y0 - 0.32, BOX.zLo)}><span className="axis-label">s</span> distância<span className="sub">0 → {f(G.Lr, 0, false)} m retas · {f(G.Lr, 0, false)} → {f(G.L, 0, false)} m curvas</span></Tag3D>
        <Tag3D k="lblAxes" at={IW(0, 1.0, 0).add(axisTip(1))}><span className="axis-label">μ</span> aderência<span className="sub">fator de aderência {f(T.mu[0], 2)} → {f(T.mu[1], 2)}</span></Tag3D>
        <Tag3D k="lblAxes" at={IW(0, 0, 0).add(axisTip(2, -0.9))}><span className="axis-label">p</span> potência<span className="sub">fator de potência {f(T.p[0], 2)} → {f(T.p[1], 2)}</span></Tag3D>
        {/* the boundary s = L_r is the gold plane; its value is in the s label */}
        <Tag3D k="lblField" at={IW(BOX.x0, 0.0, BOX.zLo)}>cor = 1/v(s, μ, p)<span className="sub">retas: só p · curvas: só μ</span></Tag3D>
        <Tag3D k="lblDV" tone="gold" at={cellWorld(HL.b, HL.i, HL.j)}>ds · dμ · dp<span className="sub">uma célula do domínio de integração</span></Tag3D>
        <Tag3D k="lblSheet" at={IW(X_SHEET, BOX.y1 + 0.2, BOX.zLo)} align="left">∫ ds → folha (μ, p)<span className="sub">T<sub>r</sub> p<sup>−1/3</sup> + T<sub>c</sub> μ<sup>−1/2</sup> · cor normalizada</span></Tag3D>
      </>
    );
  },
  Overlay() {
    const m = pdf(); const T = m.triple, S = m.single, G = m.geometry;
    const L = t(G.L, 0, false), Lr = t(G.Lr, 0, false), Lc = t(G.Lc, 0, false);
    const ma = t(T.mu[0], 2), mb = t(T.mu[1], 2), pa = t(T.p[0], 2), pb = t(T.p[1], 2);
    const dmu = t(T.dmu, 2), dp = t(T.dp, 2), K = t(T.K, 0);
    return (
      <>
        <SceneHeader pinned />
        <Col k="pL" style={{ left: MARGIN, top: TOP11L, width: W11L, maxHeight: `calc(100vh - ${TOP11L} - ${BOTTOM})` }}>
          <Title>6.1 · Três variáveis e normalização</Title>
          <StageText k="f1"><div className="note-small" style={NOTE}>s: distância (m), de 0 a {f(G.L, 0, false)}; μ: fator de aderência, de {f(T.mu[0], 2)} a {f(T.mu[1], 2)}; p: fator de potência, de {f(T.p[0], 2)} a {f(T.p[1], 2)}. Fatores uniformes e independentes por hipótese. <Badge kind="hypothesis" /></div></StageText>
          <StageText k="f2"><Q tex={R`\Delta\mu=${mb}-${ma}=${dmu}`} /><Q tex={R`\Delta p=${pb}-${pa}=${dp}`} /></StageText>
          <StageText k="f3"><Q tex={R`K=\frac{1}{\Delta\mu\,\Delta p}=\frac{1}{${dmu}\cdot${dp}}=\frac{1}{${t(T.dmu * T.dp, 3)}}=${K}`} /></StageText>
          <Title>6.2 · Montagem</Title>
          <StageText k="l1"><Q tex={R`D=[0;\,${L}]\times[${ma};\,${mb}]\times[${pa};\,${pb}]`} />
            <div className="note-small" style={NOTE}>O domínio tem três variáveis; não é o volume físico da pista.</div></StageText>
          <StageText k="l2"><Q tex={R`v_r(p)=V_r\,p^{1/3},\qquad v_c(\mu)=V_c\sqrt{\mu}`} /></StageText>
          <StageText k="l3"><div className="note-small" style={NOTE}>O modelo mantém as velocidades das etapas 4 e 5. A raiz da potência vem de P ∝ v³; a raiz da aderência é a aproximação local adotada.</div></StageText>
          <StageText k="dv1"><div className="note-small" style={NOTE}>Não se divide pelo comprimento: a integração em s soma o tempo da volta. Eixos fora de escala.</div></StageText>
        </Col>
        <Col k="pR" style={{ right: MARGIN, top: TOP, width: W11R, height: MAX_H, justifyContent: 'space-between' }}>
          <Title>6.2 · Montagem — integral tripla do tempo médio</Title>
          <StageText k="t1"><Q fs={EQ_FS11R} tex={R`v=\frac{ds}{dt}\Rightarrow dt=\frac{ds}{v}\qquad v(s,\mu,p)=\begin{cases}V_r\,p^{1/3}, & 0\le s\le ${Lr}\\ V_c\sqrt{\mu}, & ${Lr}<s\le ${L}\end{cases}`} /></StageText>
          <StageText k="t2"><Q fs={EQ_FS11R} tex={R`\begin{aligned}\bar T&=\frac{1}{\Delta\mu\,\Delta p}\iiint_D\frac{1}{v(s,\mu,p)}\,ds\,d\mu\,dp\\&=${K}\int_{${pa}}^{${pb}}\!\!\int_{${ma}}^{${mb}}\!\!\int_0^{${L}}\frac{1}{v(s,\mu,p)}\,ds\,d\mu\,dp\end{aligned}`} /></StageText>
          <StageText k="t3"><Q fs={EQ_FS11R} tex={R`=${K}\int_{${pa}}^{${pb}}\!\!\int_{${ma}}^{${mb}}\Big(\int_0^{${Lr}}\frac{ds}{V_rp^{1/3}}+\int_{${Lr}}^{${L}}\frac{ds}{V_c\sqrt\mu}\Big)d\mu\,dp`} /></StageText>
          <Title>6.3 · Primeira integração: distância <Var>s</Var></Title>
          <StageText k="s1"><Q fs={EQ_FS11R} tex={R`\begin{aligned}\int_0^{${Lr}}\frac{ds}{V_rp^{1/3}}&=\frac{1}{V_rp^{1/3}}\big[s\big]_0^{${Lr}}=\frac{${Lr}-0}{V_rp^{1/3}}=\frac{${Lr}}{V_r}\,p^{-1/3}\\&=T_r\,p^{-1/3},\qquad T_r=\frac{${Lr}}{V_r}\approx${t(S.Tr, 9)}\ \text{s}\end{aligned}`} /></StageText>
          <StageText k="s2"><Q fs={EQ_FS11R} tex={R`\begin{aligned}\int_{${Lr}}^{${L}}\frac{ds}{V_c\sqrt\mu}&=\frac{1}{V_c\sqrt\mu}\big[s\big]_{${Lr}}^{${L}}=\frac{${L}-${Lr}}{V_c\sqrt\mu}=\frac{${Lc}}{V_c}\,\mu^{-1/2}\\&=T_c\,\mu^{-1/2},\qquad T_c=\frac{${Lc}}{V_c}\approx${t(S.Tc, 9)}\ \text{s}\end{aligned}`} /></StageText>
          <Result k="s3"><div className="note-small" style={{ ...NOTE, color: 'var(--c-gold)' }}>Resultado após a primeira integração</div>
            <Q fs={EQ_FS11R} tex={R`\bar T=${K}\int_{${pa}}^{${pb}}\!\!\int_{${ma}}^{${mb}}\big(T_r\,p^{-1/3}+T_c\,\mu^{-1/2}\big)\,d\mu\,dp`} /></Result>
        </Col>
      </>
    );
  },
};

// =================================================================================================
// 11 — SOLVING BY PARTS (6.4): same space, the (μ, p) sheet collapses along μ into the p strip — the second
// integration, by parts, laid out over both columns. The third integration and the result are scene 12.
/** two derivation columns per scene since the split: roomier equations than the earlier single-scene layout */
const EQ_FS2 = 'clamp(11px, min(1.15vw, 2.05vh), 22px)';
/** scenes 11–12: one large box on the right, below the pinned title line */
const BOXW = 'min(1160px, 74vw)';
export const p12: SceneImpl = {
  build({ tl, stage: st, beat, shot }) {
    st.car.visible = false;
    // continuity with scene 10: box assembled and integrated in s; the (μ, p) sheet is the starting object
    Object.assign(st.v, { hdr: 1, axes: 1, boxDim: 1, build: 1, field: 1, cS: 1, ghostSheet: 0.3 });
    beat(0, 0);
    shot(SHOT12A(), { duration: 10, at: 0, ease: 'sine.inOut' });
    reveal(tl, st, ['lblSheet'], 0.4, 0);
    tl.to(st.v, { ghostStrip: 1, duration: 0.8 }, 0.6);
    reveal(tl, st, ['lblStrip'], 0.9, 0);
    tl.to(st.v, { hdr: 0, duration: 0.7, ease: 'power1.in' }, 1.0);
    tl.to(st.v, { pL: 1, duration: 0.4 }, 1.4);
    reveal(tl, st, ['m1'], 1.6, 0);
    beat(1, 2.4);
    reveal(tl, st, ['m2', 'm3', 'm4'], 2.4, 0.6);
    tl.call(() => audio.sfx('data-tick', { gain: 0.35 }), undefined, 2.4);
    beat(2, 4.6);
    tl.to(st.v, { pR: 1, duration: 0.4 }, 4.4);
    reveal(tl, st, ['m5', 'm6', 'm7'], 4.6, 0.7);
    beat(3, 7.0);
    reveal(tl, st, ['m8'], 7.0, 0);
    tl.call(() => audio.sfx('lock-on', { gain: 0.5 }), undefined, 7.0);
    // ---- demonstration (10–19.4 s): ∫dμ collapses the sheet into the p strip (the strip is scene 12's start)
    tl.to(st.v, { cM: 1, duration: 4.0, ease: 'power1.inOut' }, 10.3);
    tl.call(() => audio.sfx('data-tick', { gain: 0.45 }), undefined, 10.3);
    tl.to(st.v, { ghostSheet: 0, lblSheet: 0.35, duration: 1.0 }, 13.2);
    tl.call(() => audio.sfx('lock-on', { gain: 0.5 }), undefined, 14.4);
    shot(SHOT12B(), { duration: 9.4, at: 10, ease: 'sine.inOut' });
    tl.set(st.v, { end: 1 }, 19.4);
  },
  Content3D() {
    const m = pdf(); const T = m.triple;
    return (
      <>
        <Tag3D k="lblSheet" at={IW(X_SHEET, BOX.y1 + 0.18, BOX.zHi)} align="left">após ∫ ds<span className="sub">T<sub>r</sub> p<sup>−1/3</sup> + T<sub>c</sub> μ<sup>−1/2</sup></span></Tag3D>
        <Tag3D k="lblStrip" at={IW(X_STRIP, Y_MID - 0.12, BOX.zLo)} align="left">∫ dμ → faixa (p)<span className="sub">{f(T.dmu, 2)} T<sub>r</sub> p<sup>−1/3</sup> + T<sub>c</sub> I<sub>μ</sub></span></Tag3D>
      </>
    );
  },
  Overlay() {
    const m = pdf(); const T = m.triple, S = m.single;
    const ma = t(T.mu[0], 2), mb = t(T.mu[1], 2), pa = t(T.p[0], 2), pb = t(T.p[1], 2);
    const dmu = t(T.dmu, 2), dp = t(T.dp, 2), K = t(T.K, 0);
    const sqB = t(Math.sqrt(T.mu[1]), 12), sqA = t(Math.sqrt(T.mu[0]), 12);
    const pB = t(Math.pow(T.p[1], 2 / 3), 12), pA = t(Math.pow(T.p[0], 2 / 3), 12);
    const quadOk = Math.abs(T.Tbar_num - T.Tbar) < 1e-9;
    void S; void sqB; void sqA; void pB; void pA; void quadOk; void dp;
    return (
      <>
        <SceneHeader pinned />
        <Col k="pL" style={{ left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: BOXW, maxHeight: '80vh', overflow: 'auto', pointerEvents: 'auto', display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 'clamp(16px, 1.6vw, 30px)', alignContent: 'start' }}>
          <div className="stack-tight">
            <Title>6.4 · Segunda integração: aderência <Var>μ</Var> — retas</Title>
          <StageText k="m1"><Q fs={EQ_FS2} tex={R`\begin{aligned}\int_{${ma}}^{${mb}}T_rp^{-1/3}\,d\mu&=T_rp^{-1/3}\big[\mu\big]_{${ma}}^{${mb}}=T_rp^{-1/3}(${mb}-${ma})\\&=${dmu}\,T_rp^{-1/3}\end{aligned}`} /></StageText>
            <Title>6.4 · Curvas — integração por partes</Title>
          <StageText k="m2"><Q fs={EQ_FS2} tex={R`d(uw)=u\,dw+w\,du\;\Rightarrow\;\int u\,dw=uw-\int w\,du`} /></StageText>
          <StageText k="m3"><Q fs={EQ_FS2} tex={R`u=\mu^{-1/2},\quad dw=d\mu,\quad w=\mu,\quad du=-\tfrac12\mu^{-3/2}d\mu`} /></StageText>
          <StageText k="m4"><Q fs={EQ_FS2} tex={R`\begin{aligned}I_\mu&=\int_{${ma}}^{${mb}}\mu^{-1/2}d\mu=\big[\mu\,\mu^{-1/2}\big]_{${ma}}^{${mb}}-\int_{${ma}}^{${mb}}\mu\big(-\tfrac12\mu^{-3/2}\big)d\mu\\&=\big[\mu^{1/2}\big]_{${ma}}^{${mb}}+\tfrac12\int_{${ma}}^{${mb}}\mu^{-1/2}\,d\mu\end{aligned}`} /></StageText>
          </div>
          <div className="stack-tight">
            <Title>6.4 · Valor da integral auxiliar <Var>I<sub>μ</sub></Var></Title>
          <StageText k="m5"><Q fs={EQ_FS2} tex={R`I_\mu=\big[\sqrt\mu\big]_{${ma}}^{${mb}}+\tfrac12I_\mu\;\Rightarrow\;I_\mu-\tfrac12I_\mu=\big[\sqrt\mu\big]_{${ma}}^{${mb}}`} /></StageText>
          <StageText k="m6"><Q fs={EQ_FS2} tex={R`\begin{aligned}\tfrac12I_\mu&=\sqrt{${mb}}-\sqrt{${ma}}\\I_\mu&=2\big(\sqrt{${mb}}-\sqrt{${ma}}\big)\\I_\mu&\approx2(${sqB}-${sqA})\\&\approx${t(T.Imu, 12)}\end{aligned}`} /></StageText>
          <StageText k="m7"><div className="note-small" style={NOTE}>Multiplicamos por T<sub>c</sub> e reunimos as duas contribuições.</div></StageText>
          <Result k="m8"><div className="note-small" style={{ ...NOTE, color: 'var(--c-gold)' }}>Resultado após a segunda integração</div>
            <Q fs={EQ_FS2} tex={R`\bar T=${K}\int_{${pa}}^{${pb}}\big(${dmu}\,T_rp^{-1/3}+T_cI_\mu\big)\,dp`} /></Result>
          </div>
        </Col>
      </>
    );
  },
};

// =================================================================================================
// 12 — THE LAST INTEGRAL (6.5–6.6): from the p strip left by scene 11, the third integration (by parts) folds
// it into the scalar T̄ — the gold column split into 250A_r and 250A_c — and the final result.
const SHOT13A = () => shots.orbit({ center: IW(X_BAR - 0.6, 0.4, 0), radius: [11.6, 10.4], height: [3.2, 2.4], from: -0.15, to: 0.18, fov: 34 });
const SHOT13B = () => shots.orbit({ center: IW(X_BAR - 0.4, 0.5, 0), radius: [10.4, 9.6], height: [2.4, 1.6], from: 0.18, to: 0.42, fov: 34 });
export const p13: SceneImpl = {
  build({ tl, stage: st, beat, shot }) {
    st.car.visible = false;
    // continuity with scene 11: integrated in s and μ, the p strip is the starting object
    Object.assign(st.v, { hdr: 1, axes: 1, boxDim: 1, build: 1, field: 1, cS: 1, cM: 1, ghostSheet: 0, ghostStrip: 1, lblStrip: 1 });
    beat(0, 0);
    shot(SHOT13A(), { duration: 10, at: 0, ease: 'sine.inOut' });
    tl.to(st.v, { hdr: 0, duration: 0.7, ease: 'power1.in' }, 1.0);
    tl.to(st.v, { pL: 1, duration: 0.4 }, 1.2);
    beat(1, 1.4);
    reveal(tl, st, ['q1', 'q2', 'q3', 'q4', 'q5'], 1.4, 0.45);
    tl.call(() => audio.sfx('data-tick', { gain: 0.35 }), undefined, 1.4);
    tl.to(st.v, { ghostBar: 1, duration: 0.8 }, 2.0);
    beat(2, 3.6);
    tl.to(st.v, { pR: 1, duration: 0.4 }, 3.4);
    reveal(tl, st, ['q6', 'q7'], 3.6, 0.5);
    beat(3, 4.8);
    reveal(tl, st, ['a1', 'a2'], 4.8, 0.4);
    tl.to(st.v, { pC: 1, duration: 0.4 }, 5.6);
    reveal(tl, st, ['r1', 'lblGold'], 5.8, 0.3);
    beat(4, 6.6);
    reveal(tl, st, ['r2', 'r3'], 6.6, 0.5);
    tl.call(() => audio.sfx('lock-on', { gain: 0.5 }), undefined, 6.6);
    // ---- demonstration (8–19.4 s): ∫dp folds the strip into the scalar T̄ (gold column)
    tl.to(st.v, { cP: 1, duration: 2.6, ease: 'power1.inOut' }, 8.0);
    tl.call(() => audio.sfx('data-tick', { gain: 0.45 }), undefined, 8.0);
    tl.to(st.v, { ghostStrip: 0.25, duration: 0.8 }, 9.9);
    tl.to(st.v, { gold: 1, duration: 1.8, ease: 'power2.inOut' }, 10.2);
    tl.to(st.v, { absorb: 1, duration: 0.8, ease: 'power2.in' }, 10.5);
    tl.to(st.v, { ghostBar: 0.35, duration: 0.6 }, 11.8);
    tl.call(() => audio.sfx('lock-on', { gain: 0.6 }), undefined, 11.9);
    shot(SHOT13B(), { duration: 9.4, at: 10, ease: 'sine.inOut' });
    tl.set(st.v, { end: 1 }, 19.4);
  },
  Content3D() {
    const m = pdf(); const T = m.triple; const g = barSegments(m);
    return (
      <>
        <Tag3D k="lblStrip" at={IW(X_STRIP, Y_MID - 0.12, BOX.zLo)} align="left">∫ dμ → faixa (p)<span className="sub">{f(T.dmu, 2)} T<sub>r</sub> p<sup>−1/3</sup> + T<sub>c</sub> I<sub>μ</sub></span></Tag3D>
        <Tag3D k="lblGold" tone="gold" at={IW(X_BAR + BAR.w / 2, BAR.h + 0.1, 0)}>∫ dp → T̄<span className="sub">{lapBR(T.Tbar)}</span></Tag3D>
        <Tag3D k="lblGold" tone="gold" at={IW(X_BAR + BAR.w / 2 + 0.05, g.hr + g.hc / 2, 0)}>250A<sub>c</sub><span className="sub">curvas</span></Tag3D>
        <Tag3D k="lblGold" tone="gold" at={IW(X_BAR + BAR.w / 2 + 0.05, g.hr / 2, 0)}>250A<sub>r</sub><span className="sub">retas</span></Tag3D>
      </>
    );
  },
  Overlay() {
    const m = pdf(); const T = m.triple, S = m.single;
    const ma = t(T.mu[0], 2), mb = t(T.mu[1], 2), pa = t(T.p[0], 2), pb = t(T.p[1], 2);
    const dmu = t(T.dmu, 2), dp = t(T.dp, 2), K = t(T.K, 0);
    const sqB = t(Math.sqrt(T.mu[1]), 12), sqA = t(Math.sqrt(T.mu[0]), 12);
    const pB = t(Math.pow(T.p[1], 2 / 3), 12), pA = t(Math.pow(T.p[0], 2 / 3), 12);
    const quadOk = Math.abs(T.Tbar_num - T.Tbar) < 1e-9;
    void S; void sqB; void sqA; void pB; void pA; void quadOk; void dp;
    return (
      <>
        <SceneHeader pinned />
        <Col k="pL" style={{ left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: BOXW, maxHeight: '80vh', overflow: 'auto', pointerEvents: 'auto', display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 'clamp(16px, 1.6vw, 30px)', alignContent: 'start' }}>
          <div className="stack-tight">
            <Title>6.5 · Terceira integração: potência <Var>p</Var> — retas, por partes</Title>
          <StageText k="q1"><Q fs={EQ_FS2} tex={R`u=p^{-1/3},\quad dw=dp,\quad w=p,\quad du=-\tfrac13p^{-4/3}dp`} /></StageText>
          <StageText k="q2"><Q fs={EQ_FS2} tex={R`\begin{aligned}I_p&=\int_{${pa}}^{${pb}}p^{-1/3}dp=\big[p\,p^{-1/3}\big]_{${pa}}^{${pb}}-\int_{${pa}}^{${pb}}p\big(-\tfrac13p^{-4/3}\big)dp\\&=\big[p^{2/3}\big]_{${pa}}^{${pb}}+\tfrac13\int_{${pa}}^{${pb}}p^{-1/3}\,dp\end{aligned}`} /></StageText>
          <StageText k="q3"><Q fs={EQ_FS2} tex={R`\begin{aligned}I_p&=\big[p^{2/3}\big]_{${pa}}^{${pb}}+\tfrac13I_p\;\Rightarrow\;I_p-\tfrac13I_p=\big[p^{2/3}\big]_{${pa}}^{${pb}}\\ \tfrac23I_p&=${pb}^{2/3}-${pa}^{2/3}\;\Rightarrow\;I_p=\tfrac32\big(${pb}^{2/3}-${pa}^{2/3}\big)\end{aligned}`} /></StageText>
          <StageText k="q4"><Q fs={EQ_FS2} tex={R`I_p\approx\tfrac32(${pB}-${pA})\approx${t(T.Ip, 12)}`} /></StageText>
          <StageText k="q5"><Q fs={EQ_FS2} tex={R`\int_{${pa}}^{${pb}}${dmu}\,T_rp^{-1/3}\,dp=${dmu}\,T_rI_p`} /></StageText>
          </div>
          <div className="stack-tight">
            <Title>6.5 · Curvas: constante em relação a <Var>p</Var></Title>
          <StageText k="q6"><Q fs={EQ_FS2} tex={R`\begin{aligned}\int_{${pa}}^{${pb}}T_cI_\mu\,dp&=T_cI_\mu\big[p\big]_{${pa}}^{${pb}}\\&=T_cI_\mu(${pb}-${pa})=${dp}\,T_cI_\mu\end{aligned}`} /></StageText>
          <Result k="q7"><div className="note-small" style={{ ...NOTE, color: 'var(--c-gold)' }}>Resultado após a terceira integração</div>
            <Q fs={EQ_FS2} tex={R`\bar T=${K}\big[${dmu}\,T_rI_p+${dp}\,T_cI_\mu\big]`} /></Result>
            <Title>6.6 · Resultado final</Title>
          <StageText k="a1"><Q fs={EQ_FS2} tex={R`\begin{aligned}${dmu}\,T_rI_p&\approx${dmu}\cdot${t(S.Tr, 9)}\cdot${t(T.Ip, 12)}\&\approx${t(T.Ar, 12)}\end{aligned}`} /></StageText>
          <StageText k="a2"><Q fs={EQ_FS2} tex={R`\begin{aligned}${dp}\,T_cI_\mu&\approx${dp}\cdot${t(S.Tc, 9)}\cdot${t(T.Imu, 12)}\&\approx${t(T.Ac, 12)}\end{aligned}`} /></StageText>
          <StageText k="r1"><Q fs={EQ_FS2} tex={R`\begin{aligned}\bar T&=${K}\big(${dmu}\,T_rI_p+${dp}\,T_cI_\mu\big)\approx${K}(${t(T.Ar, 12)}+${t(T.Ac, 12)})\\&\approx${K}\cdot${t(T.Ar + T.Ac, 12)}\approx${t(T.Tbar, 11)}\ \text{s}\end{aligned}`} /></StageText>
          <StageText k="r2"><div className="row" style={{ alignItems: 'center', gap: 14, flexWrap: 'nowrap' }}>
            <div><div className="t-kicker gold" style={{ fontSize: 10 }}>Tempo de volta estimado</div><div className="big-num" style={{ fontSize: 'clamp(30px, min(3.2vw, 6vh), 60px)' }}>{lapBR(T.Tbar)}</div></div>
            <div className="t-mono" style={{ ...NOTE, color: 'var(--c-white-dim)' }}>{f(T.Tbar, 11)} − 60 = {f(T.Tbar_s, 11)} s<br />≈ {f(T.Tbar_s, 3)} s · valores arredondados só para exibição</div>
          </div></StageText>
          <StageText k="r3"><div className="note-small" style={NOTE}><span style={{ color: 'var(--c-gold)' }}>Conferência independente (fora do PDF):</span> quadratura numérica {f(T.Tbar_num, 9)} s ({quadOk ? 'diferença < 10⁻⁹ s' : 'diferença ≥ 10⁻⁹ s'}). 250A<sub>r</sub> ≈ {f(T.term_r, 10)} s (retas) · 250A<sub>c</sub> ≈ {f(T.term_c, 10)} s (curvas). Alvo de calibração {lapBR(T.target)}: |{f(T.target, 3)} − T̄| ≈ {f(T.diff, 11)} s.</div>
            <div className="row" style={{ marginTop: 4, gap: 8 }}><Badge kind="model" /><span className="note-small" style={NOTE}>Estimativa didática calibrada ao alvo — não é medição.</span></div></StageText>
          </div>
        </Col>
      </>
    );
  },
};
