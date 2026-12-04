import { Fragment, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { audio } from '@/engines/audio';
import { shots, carFrame, carLocal, type Shot } from '@/engines/cameras/CameraRig';
import { STUDIO_ORIGIN } from '@/worlds/StudioWorld';
import { labWorld, HOLO_SCALE, TABLE_TOP, trackToTable } from '@/worlds/LabWorld';
import { getAssets } from '@/core/assets';
import { stage } from '@/core/stage';
import { useJson, URLS, pv, type ModelParams } from '@/core/data';
import { PROJECT } from '@/data/project';
import { Badge, Eq, fmt, useStageFrame } from '@/components/scientific/primitives';
import { fmtBR, texBR } from '@/engines/mathematics/pdfModel';
import { Arrow3D, Label3D, SceneHeader, StageText, TrackRibbon, ribbonUniforms, V, sv } from './shared';
import type { SceneImpl } from './types';
import { playLapTime } from './timeMap';
import { officialLineS } from '@/engines/track/officialLine';
import './scenes.css';
import './s01.css';

const S = (x: number, y: number, z: number) => new THREE.Vector3(STUDIO_ORIGIN.x + x, STUDIO_ORIGIN.y + y, STUDIO_ORIGIN.z + z);

/** aerodynamic coefficients of the model as functions of the normalised wing levels (model-params.json) */
export function aero(p: ModelParams | null, wf: number, wr: number) {
  const CLA = pv(p, 'CLA0', 2.9) + pv(p, 'lambdaF', 0.8) * wf + pv(p, 'lambdaR', 0.7) * wr;
  const CDA = pv(p, 'CDA0', 0.69) + pv(p, 'dragQuadF', 0.0667) * (wf - pv(p, 'wMinDragF', -0.5)) ** 2 + pv(p, 'dragQuadR', 0.1167) * (wr - pv(p, 'wMinDragR', -0.5)) ** 2;
  return { CLA, CDA };
}
let paramsCache: ModelParams | null = null;
fetch(URLS.params).then((r) => (r.ok ? r.json() : null)).then((d) => { paramsCache = d; }).catch(() => {});
export const params = () => paramsCache;

// =================================================================================================
// 01 — THE PERFECT LAP
export const s01: SceneImpl = {
  intro: 'none',
  build({ tl, stage: st, beat, shot }) {
    // ≤ 20 s. Exactly three camera changes (four shots), alternating close detail and wide environment, each
    // a deliberate cut on a bar line of the soundtrack (110 BPM, 1 bar = 2,18 s, downbeat 0,42 s): 4,78 · 9,14 ·
    // 13,50 s. Every shot is one smooth move (no blends, so no rotation swings) that stays ≥ 1 m off the body.
    // Title from 8,4 s (complete ≈ 9,8 s), credits/inset ≈ 10,2 s.
    const P = [0, 4.78, 9.14, 13.5, 19.4];
    const car = st.car;
    car.mode = 'free'; car.position.copy(STUDIO_ORIGIN); car.yaw = 0; car.speed = 0;
    st.fx.fade = 1; st.fx.letterbox = 0; st.fx.bloom = 1.15; st.fx.vignette = 0.8; st.fx.grain = 0.05;
    st.studio.stripPos = 12; st.studio.fog = 0; st.studio.beams = 0; st.studio.key = 0;
    st.car.holo = 0; st.car.scan = Infinity;
    st.v.engine = 0; st.v.rpm = 4200; st.v.throttle = 0.15; st.v.enginePresence = 0.3;
    // digital glitch on the car: for a few frames the bodywork breaks into its holographic twin (noise dissolve)
    // while the image splits into RGB — deterministic tl.set steps, so seeks and any frame rate show the same
    const glitch = (t0: number, k = 1) => {
      const steps: [number, number, number][] = [[0, 0.55 * k, 0.9 * k], [0.05, 0, 0.35 * k], [0.09, 0.4 * k, 0.75 * k], [0.15, 0.12 * k, 0.3 * k], [0.2, 0, 0]];
      for (const [dt, , ab] of steps) tl.set(st.fx, { aberration: ab * 0.7 }, t0 + dt); // RGB split only: the car itself never blinks
    };
    const smooth = (u: number) => u * u * (3 - 2 * u);

    // ---- 1 · CLOSE: out of the dark, a low macro dolly along the nose and front wing to the front wheel
    beat(0, 0);
    tl.to(st.fx, { fade: 0, duration: 2.0, ease: 'power1.inOut' }, 0.2);
    tl.to(st.v, { engine: 1, duration: 1.6 }, 0.1);
    tl.to(st.studio, { rim: 1, duration: 2.0, ease: 'power2.inOut' }, 0.2); // no floor mist in the opening
    tl.to(st.studio, { key: 0.75, beams: 0.9, duration: 2.6, ease: 'power2.inOut' }, 1.6);
    tl.fromTo(st.studio, { strip: 0.7, stripPos: 12 }, { strip: 0.7, stripPos: -4.5, duration: 4.2, ease: 'sine.inOut', immediateRender: false }, 0.2);
    tl.to(st.studio, { strip: 0, duration: 0.6 }, P[1] - 0.6);
    shot(shots.path({ points: [V(3.0, 0.38, 4.6), V(2.5, 0.42, 3.3), V(2.15, 0.5, 1.95)], targets: [V(0, 0.28, 2.9), V(0.05, 0.32, 2.3), V(0.25, 0.42, 1.45)], local: true, fov: [28, 30], ease: smooth }), { duration: P[1], at: 0 });
    tl.to(st.v, { rpm: 6800, throttle: 0.6, duration: 0.25, yoyo: true, repeat: 1 }, 1.9);
    tl.to(st.v, { rpm: 9200, throttle: 0.9, duration: 0.3, yoyo: true, repeat: 1 }, 3.7);

    // ---- 2 · WIDE: high orbit from the rear round to the left side — the studio, the light, the scan pass
    beat(1, P[1]);
    shot(shots.carOrbit({ radius: [11.5, 10.2], height: [3.4, 2.0], from: Math.PI * 0.9, to: Math.PI * 1.4, fov: 30, look: [0, 0.4, 0], ease: smooth }), { duration: P[2] - P[1], at: P[1] });
    tl.to(st.studio, { key: 1, duration: 1.6 }, P[1]);
    tl.call(() => audio.sfx('reveal', { gain: 0.55 }), undefined, 8.3);
    tl.to(st.v, { title: 1, duration: 1.4, ease: 'power2.out' }, 8.4);
    tl.to(st.v, { credits: 1, inset: 1, duration: 1.2 }, 9.0);

    // ---- 3 · CLOSE: rear three-quarter detail (rear wing, diffuser, rear wheel), a slow arc from the right; the
    // aim sits above and to the car's left so the car fills the lower right and the title reads on the dark
    beat(2, P[2]);
    shot(shots.path({ points: [V(-3.9, 0.85, -4.4), V(-3.2, 0.78, -4.9), V(-2.5, 0.72, -5.2)], targets: [V(0.9, 1.45, -1.9), V(1.0, 1.4, -2.0), V(1.1, 1.35, -2.1)], local: true, fov: [31, 29], ease: smooth }), { duration: P[3] - P[2], at: P[2] });
    tl.to(st.car, { glow: 0.4, duration: 2.0 }, P[2]);

    // ---- 4 · WIDE: hero three-quarter push-in (reference framing) — car lower-right, title upper-left
    beat(3, P[3]);
    shot(heroShot(), { duration: P[4] - P[3], at: P[3] });
    tl.to(st.v, { engine: 0.35, rpm: 4200, duration: 2.5 }, P[3] + 0.5);
    tl.to(st.fx, { fade: 1, duration: 0.6, ease: 'power2.in' }, P[4] - 0.6); // the transition is inside the scene length
    // glitch bursts right after each cut (they mask the change of angle) and once in the hero shot
    glitch(P[1] + 0.02); glitch(P[2] + 0.02); glitch(P[3] + 0.02); glitch(16.4, 0.7);
    tl.to({}, { duration: 0.01 }, P[4] - 0.01);
  },
  Overlay() {
    const members = PROJECT.members.value.length ? PROJECT.members.value.join(' · ') : null;
    const { line } = getAssets();
    const path = useMemo(() => {
      const d = line.data; const step = 6;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < d.x.length; i++) { x0 = Math.min(x0, d.x[i]); x1 = Math.max(x1, d.x[i]); z0 = Math.min(z0, d.z[i]); z1 = Math.max(z1, d.z[i]); }
      // top-down, rotated 90° so the circuit lies horizontally like the reference inset
      const W = 200, H = 120, sc = Math.min(W / (z1 - z0), H / (x1 - x0)) * 0.92;
      let p = '';
      for (let i = 0; i < d.x.length; i += step) {
        const u = (d.z[i] - (z0 + z1) / 2) * sc + W / 2, v = (d.x[i] - (x0 + x1) / 2) * sc + H / 2;
        p += `${i ? 'L' : 'M'}${u.toFixed(1)},${v.toFixed(1)}`;
      }
      return p + 'Z';
    }, [line]);
    return (
      <div className="s01">
        <StageText k="title" className="s01-head">
          <div className="s01-kicker"><span>Operation · The Perfect Lap</span><i className="s01-rule" /><b className="s01-ticks" /></div>
          <div className="s01-titleblock">
            <h1 className="s01-title"><span>Monza <i className="s01-dash" /></span><span>The Perfect Lap</span></h1>
            <div className="s01-sub">{PROJECT.subtitle}.</div>
          </div>
        </StageText>
        <StageText k="inset" className="s01-inset">
          <svg viewBox="0 0 200 120" width="200" height="120"><path d={path} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
          <div className="s01-coords"><div>MONZA</div><div>45,62° N</div><div>9,28° E</div></div>
        </StageText>
        <StageText k="credits" className="s01-credits">
          <div className="s01-disc">{PROJECT.discipline.value}</div>
          <div>{PROJECT.institution.pending ? <span className="todo">instituição — a preencher em src/data/project.ts</span> : PROJECT.institution.value}</div>
          <div>{members ?? <span className="todo">integrantes — a preencher em src/data/project.ts</span>}</div>
        </StageText>
      </div>
    );
  },
};

/** Final hero framing: slow push-in on a low front three-quarter, with the car composed lower-right. */
function heroShot(): Shot {
  const tmp = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3(), fwd = new THREE.Vector3();
  return (u, o) => {
    const e = u * u * (3 - 2 * u);
    const a = 0.62 + 0.14 * e, r = 11.6 - 1.8 * e, h = 0.95 - 0.2 * e;
    carLocal(Math.sin(a) * r, h, Math.cos(a) * r, o.position);
    carLocal(0, 0.55, 0.3, tmp);
    fwd.subVectors(tmp, o.position).normalize();
    right.crossVectors(fwd, up).normalize();
    // shift the aim point left and up → the car sits in the lower-right third, leaving the title free
    o.target.copy(tmp).addScaledVector(right, -1.15).addScaledVector(up, 0.9);
    o.fov = 31; o.roll = 0;
  };
}

// =================================================================================================
// 02 — THE MISSION
const S02_START = 5240;
// ---- scene 02 formula callouts: PDF topics 2–6, each tied by a leader line to the part / phenomenon it
// describes. Boxes sit in fixed screen slots (3 left, 3 right, in the band between the question and the
// conflict panel), so they can never overlap whatever the orbit does; only the anchors move with the car.
// (The force arrows of the freeze were removed: the leader lines now carry the physics.)
type Callout = { k: string; side: 'L' | 'R'; slot: number; anchor: [number, number, number]; kicker: string; tex: (p: ReturnType<typeof getAssets>['pdf']) => string };
const CALLOUTS: Callout[] = [
  { k: 'fx6', side: 'L', slot: 0, anchor: [0, 0.02, 7.0], kicker: '6 · integral tripla · a volta inteira (pista)', tex: (p) => String.raw`\bar T=250\iiint_D\frac{ds\,d\mu\,dp}{v}\approx${texBR(p.triple.Tbar, 3)}\ \text{s}` },
  { k: 'fx5', side: 'L', slot: 1, anchor: [0, 0.35, 2.9], kicker: '5 · velocidade máxima · bico', tex: (p) => String.raw`P_w=0{,}84V_{max}^3\;\Rightarrow\;V_{max}\approx${texBR(p.longitudinal.Vmax, 2)}\ \text{m/s}` },
  { k: 'fx4', side: 'L', slot: 2, anchor: [0.8, 0.05, 1.8], kicker: '4 · curva · contato do pneu', tex: (p) => String.raw`F_c=F_\mu\;\Rightarrow\;V_c\approx\sqrt{\tfrac{${texBR(p.corner.num, 2, true)}}{${texBR(p.corner.den, 6)}}}\approx${texBR(p.corner.Vc, 2)}\ \text{m/s}` },
  { k: 'fx2', side: 'R', slot: 0, anchor: [0, 0.85, -1.0], kicker: '2 · potência · unidade de potência', tex: (p) => String.raw`P_w=\eta P=${texBR(p.power.Pw, 0, true)}\ \text{W}\quad F_t=\tfrac{P_w}{v}\approx${texBR(p.power.Ft, 2)}\ \text{N}` },
  { k: 'fx3a', side: 'R', slot: 1, anchor: [0, 0.95, -2.45], kicker: '3 · arrasto · asa traseira', tex: (p) => String.raw`F_D=\tfrac12\rho K_Dv^2=${texBR(p.forces.FD, 0, false)}\ \text{N}` },
  { k: 'fx3b', side: 'R', slot: 2, anchor: [0.6, 0.08, 0.2], kicker: '3 · downforce · assoalho e asas', tex: (p) => String.raw`F_L=\tfrac12\rho K_Lv^2=${texBR(p.forces.FL, 0, true)}\ \text{N}` },
];
/** screen positions (px) of the anchors, written by the 3-D projector each frame, read by the DOM layer */
const calloutScreen = CALLOUTS.map(() => ({ x: 0, y: 0, on: false }));
function CalloutProjector() {
  const camera = useThree((s) => s.camera); const size = useThree((s) => s.size);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    CALLOUTS.forEach((c, i) => {
      carLocal(c.anchor[0], c.anchor[1], c.anchor[2], v); v.project(camera);
      const o = calloutScreen[i]; o.on = v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
      o.x = (v.x * 0.5 + 0.5) * size.width; o.y = (-v.y * 0.5 + 0.5) * size.height;
    });
  });
  return null;
}
const calloutColor = (k: string) => (k === 'fx3a' ? '#ff4a5c' : k === 'fx4' || k === 'fx6' ? '#e2c486' : '#f4f8ff');
function CalloutLayer() {
  const pdf = getAssets().pdf;
  const boxes = useRef<(HTMLDivElement | null)[]>([]);
  const lines = useRef<(SVGPathElement | null)[]>([]); const shadows = useRef<(SVGPathElement | null)[]>([]);
  const dots = useRef<(SVGCircleElement | null)[]>([]); const rings = useRef<(SVGCircleElement | null)[]>([]);
  useStageFrame(() => {
    const wing = sv('wing', 0.5), conflict = sv('conflict');
    CALLOUTS.forEach((c, i) => {
      const b = boxes.current[i], l = lines.current[i], sh = shadows.current[i], d = dots.current[i], rg = rings.current[i]; if (!b || !l || !sh || !d || !rg) return;
      const o = sv(c.k); b.style.opacity = String(o); b.style.visibility = o > 0.002 ? 'visible' : 'hidden';
      // conflict beat: little wing lights the drag box (less F_D), much wing the downforce box (more F_L)
      const hl = c.k === 'fx3a' ? conflict * Math.max(0, 1 - 2 * wing) : c.k === 'fx3b' ? conflict * Math.max(0, 2 * wing - 1) : 0;
      b.style.boxShadow = hl > 0.01 ? `0 0 0 1px ${calloutColor(c.k)}, 0 0 ${28 * hl}px rgba(255, 60, 60, ${0.5 * hl})` : '';
      const r = b.getBoundingClientRect(); const a = calloutScreen[i];
      // elbow leader: horizontal out of the box, then straight to the anchor on the car
      const x1 = c.side === 'L' ? r.right : r.left, y1 = r.top + r.height / 2;
      const xe = x1 + (c.side === 'L' ? 26 : -26);
      const dPath = `M${x1},${y1} L${xe},${y1} L${a.x},${a.y}`;
      l.setAttribute('d', dPath); sh.setAttribute('d', dPath);
      d.setAttribute('cx', String(a.x)); d.setAttribute('cy', String(a.y)); rg.setAttribute('cx', String(a.x)); rg.setAttribute('cy', String(a.y));
      const lo = a.on ? o : 0; l.style.opacity = String(lo); sh.style.opacity = String(lo * 0.7); d.style.opacity = String(lo); rg.style.opacity = String(lo * 0.8);
    });
  });
  const slotTop = (s: number) => `calc(29vh + ${s} * 12.2vh)`;
  return (
    <>
      <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
        <defs><filter id="s02-glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter></defs>
        {CALLOUTS.map((c, i) => (
          <g key={c.k}>
            <path ref={(e) => { shadows.current[i] = e; }} fill="none" stroke="rgba(0,0,0,0.85)" strokeWidth={5} strokeLinejoin="round" style={{ opacity: 0 }} />
            <path ref={(e) => { lines.current[i] = e; }} fill="none" stroke={calloutColor(c.k)} strokeWidth={2} strokeLinejoin="round" filter="url(#s02-glow)" style={{ opacity: 0 }} />
            <circle ref={(e) => { rings.current[i] = e; }} r={9} fill="none" stroke={calloutColor(c.k)} strokeWidth={1.5} style={{ opacity: 0 }} />
            <circle ref={(e) => { dots.current[i] = e; }} r={4.5} fill={calloutColor(c.k)} stroke="#000" strokeWidth={1.2} style={{ opacity: 0 }} />
          </g>
        ))}
      </svg>
      {CALLOUTS.map((c, i) => (
        <div key={c.k} ref={(e) => { boxes.current[i] = e; }} className="callout"
          style={{ top: slotTop(c.slot), [c.side === 'L' ? 'left' : 'right']: 'var(--safe)', borderColor: calloutColor(c.k), opacity: 0, visibility: 'hidden' }}>
          <div className="callout-k" style={{ color: calloutColor(c.k) }}>{c.kicker}</div><Eq display={false} tex={c.tex(pdf)} />
        </div>
      ))}
    </>
  );
}

export const s02: SceneImpl = {
  intro: 'fade',
  build({ tl, stage: st, beat, shot, assets }) {
    // ≤ 20 s: acceleration (0) → Monza emerges (2.8) → freeze (6.0) → conflict (8.8) → question (9.4);
    // every overlay is complete by 10 s, the remaining time sweeps the wing level over the frozen vectors.
    const { profile, line } = assets;
    const car = st.car;
    car.mode = 'track'; st.v.drive = 1; st.v.engine = 1; st.v.enginePresence = 0.55;
    st.worlds.monza = 1; st.worlds.studio = 0;
    st.reveal.mode = 0; st.reveal.radius = 0; st.reveal.band = 10; st.v.revealFollow = 1;
    st.v.wing = 0.5;
    const L = line.length;
    const t0 = profile ? profile.timeAtS(S02_START) : 0;
    const tApex = profile ? profile.timeAtS(L + 586) : t0 + 14;
    const tSlow = profile ? profile.timeAtS(L + 330) : t0 + 11;
    st.lapTime = t0;
    tl.call(() => audio.engine.start(), undefined, 0);

    beat(0, 0);
    shot(shots.chase([1.9, 0.38, -5.6], [0, 0.5, 9], 40), { duration: 2.8, at: 0 });
    // lap clock: real speed → time-lapse to the Rettifilo → easing to rest at the freeze (C¹ map,
    // no speed jump at 2.8 s / 6.0 s)
    playLapTime(tl, st, [[0, t0], [2.8, t0 + 2.8], [6.0, tSlow], [8.2, tApex]], { endRate: 0 });
    tl.to(st.reveal, { radius: 55, duration: 2.3, ease: 'power2.out' }, 0.3);

    // the circuit materialises while the car runs to the Rettifilo (time-lapse ≈ 2.4×)
    beat(1, 2.8);
    tl.to(st.reveal, { radius: 3200, duration: 3.4, ease: 'expo.in' }, 2.8);
    tl.set(st.reveal, { radius: 1e6 }, 6.3);
    shot(shots.heli(32, 42, 22, 34), { duration: 3.2, at: 2.8, blend: 1.4 });
    tl.call(() => audio.sfx('whoosh', { gain: 0.5 }), undefined, 2.9);

    // time freezes in the Rettifilo
    const b2 = 6.0;
    beat(2, b2);
    tl.call(() => audio.setPlaybackRate(0.35), undefined, b2 + 0.8);
    tl.set(st.car, { freeze: true }, b2 + 2.2);
    tl.call(() => { audio.sfx('impact', { gain: 0.6 }); audio.duck(0.4); }, undefined, b2 + 2.2);
    shot(shots.chase([2.6, 1.2, -6], [0, 0.4, 2], 36), { duration: 2.2, at: b2, blend: 0.8 });
    // one continuous orbit around the frozen car to the end: it starts at the chase camera's bearing
    // (rear-left, atan2(2.6, −6) ≈ 2.73 rad) so the blend is short, and settles on the left side
    // where the wing/vector changes of the conflict beat read best
    shot(shots.carOrbit({ radius: [12.5, 14.0], height: [2.2, 2.8], from: 1.85, to: 1.5, fov: 36, look: [0, 0.6, 1.0], ease: (u) => u * u * (3 - 2 * u) }), { duration: 11.4, at: b2 + 2.2, blend: 1.5 });
    ['fx2', 'fx3a', 'fx3b', 'fx4', 'fx5', 'fx6'].forEach((k, i) => tl.to(st.v, { [k]: 1, duration: 0.5 }, 6.6 + i * 0.5));
    tl.to(st.fx, { aberration: 0.25, duration: 0.8 }, b2 + 2.2);

    // the conflict: little wing ↔ much wing (vectors respond qualitatively)
    beat(3, 8.8);
    tl.to(st.v, { conflict: 1, duration: 0.7 }, 8.8);
    tl.fromTo(st.v, { wing: 0.5 }, { wing: 0, duration: 2.0, ease: 'sine.inOut', immediateRender: false }, 10.2);
    tl.to(st.v, { wing: 1, duration: 3.0, ease: 'sine.inOut' }, 12.4);
    tl.to(st.v, { wing: 0.5, duration: 1.8, ease: 'sine.inOut' }, 15.6);

    // the central question (visible by 10 s, kept to the end)
    beat(4, 9.3);
    tl.to(st.fx, { vignette: 0.95, duration: 1.5 }, 9.3);
    tl.to(st.v, { question: 1, duration: 0.6 }, 9.3);
    tl.call(() => audio.sfx('heartbeat', { gain: 0.5 }), undefined, 9.3);
    tl.to({}, { duration: 0.01 }, 19.59);
  },
  update() {
    if (sv('revealFollow') > 0.5) stage.reveal.center.copy(carFrame.position);
  },
  Content3D() {
    return <CalloutProjector />;
  },
  Overlay() {
    const pdf = getAssets().pdf;
    return (
      <>
        <SceneHeader hideAfter={2} />
        <CalloutLayer />
        <StageText k="conflict" className="ov-bottom" style={{ display: 'flex', justifyContent: 'center' }}>
          <div className="panel glass" style={{ padding: '14px 22px', width: 'min(1180px, 100%)' }}>
            <div className="versus" style={{ gap: 18 }}>
              <div className="col" style={{ padding: '4px 16px' }}>
                <div className="t-kicker" style={{ color: '#ffb3a8' }}>Pouca asa · pouca downforce</div>
                <div className="t-body" style={{ color: 'rgba(234,244,255,0.88)' }}><span className="plus">+</span> menor arrasto F<sub>D</sub> → mais velocidade nas retas</div>
                <div className="t-body" style={{ color: 'rgba(234,244,255,0.88)' }}><span className="minus">−</span> menos aderência nas curvas</div>
              </div>
              <div className="col red" style={{ padding: '4px 16px' }}>
                <div className="t-kicker red">Muita asa · muita downforce</div>
                <div className="t-body" style={{ color: 'rgba(234,244,255,0.88)' }}><span className="plus">+</span> mais aderência F<sub>L</sub> → curvas mais rápidas</div>
                <div className="t-body" style={{ color: 'rgba(234,244,255,0.88)' }}><span className="minus">−</span> mais arrasto: retas mais lentas</div>
              </div>
            </div>
            <div className="note-small" style={{ marginTop: 8 }}>Valores do modelo do PDF a v = {fmtBR(pdf.power.v, 0)} m/s <Badge kind="model" /> ρ = {fmtBR(pdf.forces.rho, 2)} kg/m³ · K<sub>D</sub> = {fmtBR(pdf.forces.KD, 2)} m² · K<sub>L</sub> = {fmtBR(pdf.forces.KL, 2)} m² · μ₀ = {fmtBR(pdf.forces.mu0, 2)} · R<sub>equiv</sub> = {fmtBR(pdf.geometry.R, 2)} m <Badge kind="hypothesis" /></div>
          </div>
        </StageText>
        <StageText k="question" className="ov-center" style={{ placeItems: 'start center', paddingTop: '9vh' }}>
          <div className="textbox" style={{ maxWidth: 'min(64vw, 1180px)', padding: '12px 26px 14px' }}>
            <div className="t-kicker gold" style={{ marginBottom: 8 }}>A pergunta central</div>
            <div className="question" style={{ fontSize: 'clamp(17px, 1.55vw, 30px)', maxWidth: 'none', textShadow: 'none' }}>Como utilizar integrais triplas para determinar uma configuração otimizada de um carro de Fórmula 1 que minimize o tempo de volta em Monza — e validar o resultado experimentalmente no F1 26?</div>
          </div>
        </StageText>
      </>
    );
  },
};

// =================================================================================================
// 03 — THE TEMPLE OF SPEED
/** corner labels over the circuit: chicanes grouped so neighbouring apexes never stack labels */
const CORNER_GROUPS = [
  { ids: ['T1', 'T2'], name: 'Variante del Rettifilo' }, { ids: ['T3'], name: 'Curva Grande' },
  { ids: ['T4', 'T5'], name: 'Variante della Roggia' }, { ids: ['T6'], name: 'Lesmo 1' }, { ids: ['T7'], name: 'Lesmo 2' },
  { ids: ['T8', 'T9', 'T10'], name: 'Variante Ascari' }, { ids: ['T11'], name: 'Parabolica (Curva Alboreto)' },
];
const DRAW_T0 = 2.2, DRAW_DUR = 12; // the luminous lap: original (pre-compression) speed, from the painted line
/** the painted start/finish line, marked so it reads from the air: a luminous bar across the track and a
 *  light beam standing on it (opacity = stage.v.sfline) */
function StartLineMarker({ s0 }: { s0: number }) {
  const { line } = getAssets();
  const bar = useRef<THREE.Mesh>(null!); const beam = useRef<THREE.Mesh>(null!);
  const pose = useMemo(() => {
    const p = line.position(s0), a = line.position(s0 - 3), b = line.position(s0 + 3);
    return { p, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
  }, [line, s0]);
  const beamMat = useMemo(() => {
    const c = document.createElement('canvas'); c.width = 4; c.height = 128; const g = c.getContext('2d')!;
    const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); g.fillStyle = gr; g.fillRect(0, 0, 4, 128);
    const t = new THREE.CanvasTexture(c);
    return new THREE.MeshBasicMaterial({ map: t, color: '#ff4a3a', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false, fog: false });
  }, []);
  useFrame(() => {
    const o = sv('sfline');
    bar.current.visible = beam.current.visible = o > 0.01;
    (bar.current.material as THREE.MeshBasicMaterial).opacity = 0.95 * o; beamMat.opacity = 0.75 * o;
  });
  return (
    <group position={pose.p} rotation={[0, pose.yaw, 0]}>
      <mesh ref={bar} position={[0, 0.5, 0]} renderOrder={5}>
        <boxGeometry args={[34, 0.6, 9]} />
        <meshBasicMaterial color="#ffffff" transparent depthWrite={false} toneMapped={false} fog={false} />
      </mesh>
      <mesh ref={beam} position={[0, 60, 0]} material={beamMat} renderOrder={5}>
        <cylinderGeometry args={[5, 5, 120, 20, 1, true]} />
      </mesh>
    </group>
  );
}
export const s03: SceneImpl = {
  build({ tl, stage: st, beat, shot, assets }) {
    const { line } = assets;
    const L = line.length;
    const s0 = officialLineS(line); // painted start/finish line (≈ 38 m before the gantry s = 0)
    st.worlds.monza = 1; st.car.visible = false; st.car.mode = 'track'; st.car.s = 0;
    ribbonUniforms.uFrom.value = 0; ribbonUniforms.uTo.value = 0; ribbonUniforms.uMode.value = 0; ribbonUniforms.uHead.value = -1; ribbonUniforms.uOpacity.value = 0;
    const c = line.bounds().getCenter(new THREE.Vector3());
    st.v.ribbonTo = 0; st.v.ribbonOpacity = 0; st.v.ribbonMode = 0; st.v.ribbonHead = -1; st.v.sfline = 0; st.v.stats = 0; st.v.corners = 0; st.v.geometry = 0;

    // ≤ 20 s: aerial (0) → the luminous lap drawn in 12 s from the painted line (1.6 → 13.6) → the whole
    // circuit for reading. Box (3.2), corner names (7.6) and the geometry line (8.8) are all on screen by
    // ≈ 9.7 s while the lap is still being drawn.
    beat(0, 0);
    tl.call(() => audio.sfx('whoosh', { gain: 0.4 }), undefined, 0.3);

    beat(1, DRAW_T0);
    tl.to(st.v, { ribbonOpacity: 1, duration: 0.5 }, DRAW_T0);
    tl.fromTo(st.v, { ribbonTo: 0 }, { ribbonTo: L, duration: DRAW_DUR, ease: 'none', immediateRender: false }, DRAW_T0);
    // the camera tracks the drawing head from OUTSIDE the circuit, looking inward. The target is the line
    // averaged around the head (chicanes never jerk it); the bearing θ(s) around the circuit centre is
    // precomputed, unwrapped and box-smoothed over ±600 m, so the view turns at a bounded rate and is a pure
    // function of s (seek-safe, frame-rate independent).
    const avg = (a: number, b: number, n: number, out: THREE.Vector3) => {
      out.set(0, 0, 0);
      for (let i = 0; i < n; i++) out.add(line.position(((a + ((b - a) * i) / (n - 1)) % L + L) % L));
      return out.divideScalar(n);
    };
    const DS = 20, N = Math.ceil(L / DS), W = 30, pt = new THREE.Vector3();
    const raw: number[] = [];
    for (let i = 0; i < N; i++) { avg(i * DS - 150, i * DS + 150, 7, pt); const a = Math.atan2(pt.x - c.x, pt.z - c.z); raw.push(i ? raw[i - 1] + Math.atan2(Math.sin(a - raw[i - 1]), Math.cos(a - raw[i - 1])) : a); }
    const wind = raw[N - 1] + Math.atan2(Math.sin(raw[0] - raw[N - 1]), Math.cos(raw[0] - raw[N - 1])) - raw[0];
    const rawAt = (i: number) => { const k = Math.floor(i / N); return raw[i - k * N] + k * wind; };
    const theta = raw.map((_, i) => { let acc = 0; for (let j = -W; j <= W; j++) acc += rawAt(i + j); return acc / (2 * W + 1); });
    // continuous over the lap that starts at s0 (unwrapped across the gantry s = 0)
    const thetaAt = (r: number) => { const x = (s0 + r) / DS; const i = Math.floor(x), f = x - i; return rawAtSmooth(i) + (rawAtSmooth(i + 1) - rawAtSmooth(i)) * f; };
    const rawAtSmooth = (i: number) => { const k = Math.floor(i / N); return theta[i - k * N] + k * wind; };
    // the drawing head is composed in the right part of the frame (camera and aim slid left along the view's
    // right vector) so the enlarged information box on the left never covers it
    const right = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
    const slideLeft = (o: { position: THREE.Vector3; target: THREE.Vector3 }, m: number) => {
      right.subVectors(o.target, o.position).cross(UP).setY(0).normalize();
      o.position.addScaledVector(right, -m); o.target.addScaledVector(right, -m);
    };
    // One continuous shot from the first frame: the camera descends onto the painted start/finish line
    // (marked and labelled from 0.5 s) and is already on it when the drawing starts at DRAW_T0, then follows
    // the head. Before DRAW_T0 the head is parked on the line (ribbonTo = 0).
    const FOLLOW_DUR = DRAW_T0 + DRAW_DUR;
    const follow: Shot = (u, o) => {
      const tau = u * FOLLOW_DUR;
      const d = THREE.MathUtils.smootherstep(tau, 0, DRAW_T0 + 0.3); // 0 → 1: descent onto the line
      const r = THREE.MathUtils.clamp(sv('ribbonTo'), 0, L);
      avg(s0 + r - 120, s0 + r + 120, 9, o.target);
      const th = thetaAt(r);
      const dist = 640 + 1100 * (1 - d), up = 520 + 1250 * (1 - d) + 70 * Math.sin(THREE.MathUtils.clamp((tau - DRAW_T0) / DRAW_DUR, 0, 1) * Math.PI) ** 2;
      o.position.set(o.target.x + Math.sin(th) * dist, o.target.y + up, o.target.z + Math.cos(th) * dist);
      slideLeft(o, 230 * THREE.MathUtils.smoothstep(tau, DRAW_T0, DRAW_T0 + 2.5));
      o.fov = 42; o.roll = 0;
    };
    shot(follow, { duration: FOLLOW_DUR, at: 0 });
    tl.to(st.v, { sfline: 1, duration: 0.6 }, 0.5);
    tl.to(st.v, { stats: 1, duration: 0.8 }, 3.2);
    tl.call(() => audio.sfx('data-tick', { gain: 0.45 }), undefined, 3.2);

    beat(2, 7.6);
    tl.to(st.v, { corners: 1, duration: 0.9 }, 7.6);
    beat(3, 8.8);
    tl.to(st.v, { geometry: 1, duration: 0.9 }, 8.8);
    // the finished lap: speed colours, then the whole circuit for reading
    tl.set(st.v, { ribbonMode: 1 }, DRAW_T0 + DRAW_DUR);
    // the whole circuit, almost top-down with its long (z) axis vertical on screen, composed in the right
    // part of the frame beside the information box; a slow push-in for reading
    const overview: Shot = (u, o) => {
      const e = u * u * (3 - 2 * u), D = 3900 - 260 * e, yaw = 0.06 - 0.1 * e;
      o.target.copy(c);
      o.position.set(c.x + Math.sin(yaw) * D * 0.36, c.y + D * 0.93, c.z + Math.cos(yaw) * D * 0.36);
      const halfW = Math.tan(THREE.MathUtils.degToRad(19)) * D * 1.78;
      slideLeft(o, 0.47 * halfW);
      o.fov = 38; o.roll = 0;
    };
    shot(overview, { duration: 19.6 - (DRAW_T0 + DRAW_DUR), at: DRAW_T0 + DRAW_DUR, blend: 3.0 });
    tl.call(() => audio.sfx('lock-on', { gain: 0.45 }), undefined, DRAW_T0 + DRAW_DUR);
    tl.to({}, { duration: 0.01 }, 19.59);
  },
  update() {
    const L = getAssets().line.length;
    ribbonUniforms.uOpacity.value = sv('ribbonOpacity');
    ribbonUniforms.uFrom.value = 0;
    ribbonUniforms.uTo.value = sv('ribbonTo');
    ribbonUniforms.uHead.value = sv('ribbonTo') < L - 1 ? sv('ribbonTo') : -1;
    ribbonUniforms.uMode.value = sv('ribbonMode');
    ribbonUniforms.uWidth.value = 1;
  },
  Content3D() {
    const { line } = getAssets();
    const s0 = officialLineS(line);
    return (
      <>
        <TrackRibbon width={9} lift={0.25} shift={s0} />
        {CORNER_GROUPS.map((gr) => {
          const cs = line.data.corners.filter((c) => gr.ids.includes(c.id));
          const p = new THREE.Vector3(); cs.forEach((c) => p.add(line.position(c.sApex))); p.divideScalar(Math.max(1, cs.length)).add(new THREE.Vector3(0, 14, 0));
          return (
            <Label3D key={gr.ids[0]} k="corners" get={(o) => o.copy(p)} className="label3d gold">
              <span>{gr.ids.length > 1 ? `${gr.ids[0]}–${gr.ids[gr.ids.length - 1]}` : gr.ids[0]}</span><span className="sub">{gr.name}</span>
            </Label3D>
          );
        })}
        <StartLineMarker s0={s0} />
        <Label3D k="sfline" get={(o) => o.copy(line.position(s0)).add(new THREE.Vector3(0, 70, 0))}><span>Largada / chegada</span><span className="sub">linha oficial pintada na reta principal</span></Label3D>
      </>
    );
  },
  Overlay() {
    const { line, pdf } = getAssets();
    const corners = line.data.corners.filter((c) => c.id.startsWith('T'));
    // official circuit facts (formula1.com / FIA); only the length also enters the PDF model
    const FACTS: [string, string][] = [
      ['Extensão', `${fmtBR(pdf.geometry.L, 0, true)} m`],
      ['Curvas', '11'],
      ['Sentido', 'horário'],
      ['Voltas no GP', '53'],
      ['Distância do GP', '306,720 km'],
      ['Setores', '3'],
      ['Inauguração', '1922'],
      ['1º GP de F1', '1950'],
      ['Recorde (corrida)', '1:21,046'],
    ];
    return (
      <>
        <SceneHeader />
        <StageText k="stats" className="ov-left" style={{ top: '16%', transform: 'none', maxWidth: 'min(820px, 49vw)', width: 'min(820px, 49vw)' }}>
          <div className="panel glass" style={{ padding: '20px 26px 18px' }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <div className="t-kicker">Autodromo Nazionale Monza · Monza, Lombardia · Itália</div>
              <Badge kind="measured">Ficha oficial F1/FIA</Badge>
            </div>
            <div className="t-body" style={{ fontSize: 'clamp(15px, 1.12vw, 19px)', marginTop: 8, color: 'rgba(234,244,255,0.86)' }}>O “Templo da Velocidade”: retas longas, em que se passa a maior parte da volta com o acelerador no máximo, ligadas por chicanes de baixa velocidade.</div>
            <div className="fact-grid">
              {FACTS.map(([k, v]) => <div key={k} className="fact"><div className="fact-v">{v}</div><div className="fact-k">{k}</div></div>)}
            </div>
            <div className="note-small" style={{ marginTop: 10 }}>Recorde de volta em corrida: Rubens Barrichello (Ferrari), 2004.</div>
            <div className="lbl" style={{ marginTop: 14 }}>Curvas principais</div>
            <div className="corner-list">
              {corners.map((c) => <span key={c.id}><b>{c.id}</b> {c.name}</span>)}
            </div>
            <div className="note-small" style={{ marginTop: 12 }}>A volta luminosa parte da linha oficial de largada/chegada, pintada na reta principal.</div>
          </div>
        </StageText>
        <StageText k="geometry" className="ov-bottom" style={{ left: 'auto', textAlign: 'right', maxWidth: 'min(700px, 36vw)' }}>
          <div className="textbox">
            <div className="statement" style={{ fontSize: 'clamp(15px, 1.35vw, 25px)', letterSpacing: '0.16em' }}>Curvatura define onde é preciso frear · velocidade define o tempo</div>
          </div>
        </StageText>
      </>
    );
  },
};
