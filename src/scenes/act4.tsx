import { useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { audio } from '@/engines/audio';
import { shots, carFrame, carLocal, type Shot } from '@/engines/cameras/CameraRig';
import { labWorld, TABLE_TOP, trackToTable, holoTrackUniforms } from '@/worlds/LabWorld';
import { STUDIO_ORIGIN } from '@/worlds/StudioWorld';
import { getAssets } from '@/core/assets';
import { stage } from '@/core/stage';
import { useJson, URLS, type Optimization, type LapProfile, type Experiments } from '@/core/data';
import { setActiveProfile } from '@/engines/vehicle/motion';
import { Badge, Eq, LinePlot, fmt, fmtLap, useStageFrame } from '@/components/scientific/primitives';
import { GameplayInsert, LapComparison, LAP_VIDEOS } from '@/engines/video-sync/VideoSync';
import { fmtBR, texBR } from '@/engines/mathematics/pdfModel';
import { CREDITS, PROJECT, REFERENCES } from '@/data/project';
import { Label3D, SceneHeader, StageText, TrackRibbon, ribbonUniforms, V, sv } from './shared';
import type { SceneImpl } from './types';
import { playLapTime } from './timeMap';
import { officialLineS } from '@/engines/track/officialLine';
import './scenes.css';

const lapS = () => stage.car.s % getAssets().line.length;

// =================================================================================================
// 14 — FROM THEORY TO REALITY: the hologram dive lands at the Parabolica entry; the real car runs (≈ real
// speed) to a few tenths of a second before the painted line, where the picture passes to the gameplay
// video with the same on-board framing, speed and direction.
const CUT_BEFORE = 0.3;                 // lap-clock seconds before the painted line at the 3-D → video cut
const S13_CUT = 17.2;                   // scene time of the cut
/** world-offset tracking shot: constant offset from the car (built from the line frame at sRef) → the view
 *  direction never rotates, only translates with the car */
function droneShot(sRef: number, back: number, up: number, side: number, ahead: number, fov: number): Shot {
  const { line } = getAssets();
  const f = line.sample(sRef, 0); const fw = f.forward.clone().setY(0).normalize(); const lf = f.left.clone().setY(0).normalize();
  const off = new THREE.Vector3().addScaledVector(fw, -back).addScaledVector(lf, side).add(new THREE.Vector3(0, up, 0));
  const look = fw.clone().multiplyScalar(ahead).add(new THREE.Vector3(0, 0.5, 0));
  return (_u, o) => { o.position.copy(carFrame.position).add(off); o.target.copy(carFrame.position).add(look); o.fov = fov; o.roll = 0; };
}
/** lap distance measured from the painted start/finish line (video-sync anchors use this origin) */
const sFromLine = () => { const { line } = getAssets(); const L = line.length; return (((stage.car.s - officialLineS(line)) % L) + L) % L; };

export const s13: SceneImpl = {
  build({ tl, stage: st, beat, shot, assets }) {
    const { line, profile } = assets;
    const L = line.length;
    const c11 = line.data.corners.find((c) => c.id === 'T11')!;
    const s0 = officialLineS(line);
    const sEntry = c11.sStart - 40;                     // Parabolica entry (braking already done)
    const T = (s: number) => (profile ? profile.timeAtS(s) : s / 70);
    const tEntry = T(sEntry), tLine = T(s0);
    st.worlds.lab = 1; st.lab.room = 1; st.lab.table = 1; st.lab.projector = 0.8; st.lab.trackHolo = 1;
    holoTrackUniforms.uDraw.value = 1; holoTrackUniforms.uColorMode.value = 0; holoTrackUniforms.uSegments.value = 0;
    st.car.visible = false;
    st.lapTime = tEntry - 4.0; st.v.marker = 0;
    const entryTable = trackToTable(line.sample(sEntry - 60, 0).position);

    // ≤ 20 s: projection (0) → dive into the Parabolica (2.6) → materialisation (4.55) → drive (chase,
    // drone over the Parabolica, on-board) → statements (8.8 / 9.25) → cut to the video at 17.2 s.
    beat(0, 0);
    tl.to(st.lab, { room: 0.25, duration: 1.8 }, 0.2);
    tl.set(holoTrackUniforms.uHighlight.value, { x: (sEntry - 260) / L, y: s0 / L }, 0.3);
    tl.to(st.v, { marker: 1, duration: 0.6 }, 0.5);
    // lap clock: holo marker → real car (C¹), ≈ real speed from the Parabolica to the cut, then on
    playLapTime(tl, st, [[0, tEntry - 4.0], [4.6, tEntry], [S13_CUT, tLine - CUT_BEFORE], [19.6, tLine - CUT_BEFORE + 2.4]]);
    // establishing orbit ends near the dive's start bearing (behind the entry), so the 0.7 s blend is short
    const backAng = Math.atan2(-(trackToTable(line.sample(sEntry + 60, 0).position).x - entryTable.x), -(trackToTable(line.sample(sEntry + 60, 0).position).z - entryTable.z));
    shot(shots.orbit({ center: entryTable, radius: [1.6, 1.0], height: [1.0, 0.6], from: backAng - 0.6, to: backAng - 0.1, fov: 36 }), { duration: 2.6, at: 0, ease: 'sine.inOut' });

    // the camera dives into the hologram at the Parabolica entry
    beat(1, 2.6);
    // dive from BEHIND, along the track direction at the entry (table space): the view never turns back on itself
    const aheadTable = trackToTable(line.sample(sEntry + 60, 0).position);
    const fwdT = aheadTable.clone().sub(entryTable).setY(0).normalize();
    const behind = (d: number, up: number) => entryTable.clone().addScaledVector(fwdT, -d).add(new THREE.Vector3(0, up, 0));
    const diveFrom = behind(0.75, 0.55);
    const realCam = (k: number) => line.sample(sEntry - 40 - 30 * k, 4).position.clone().add(new THREE.Vector3(0, 1.2 + 6 * k, 0));
    const dive: Shot = shots.path({ points: [diveFrom, behind(0.16, 0.09), behind(0.03, 0.012)], targets: [entryTable, entryTable.clone().addScaledVector(fwdT, 0.04), aheadTable], fov: [36, 52] });
    shot(dive, { duration: 2.0, at: 2.6, blend: 0.7, ease: 'power3.in' });
    tl.to(st.fx, { aberration: 0.8, duration: 1.9 }, 2.7);
    tl.call(() => audio.sfx('whoosh', { gain: 0.8 }), undefined, 3.6);
    // match cut: same framing in the real world, track still holographic
    tl.call(() => {
      st.worlds.lab = 0; st.worlds.monza = 1; st.reveal.mode = 1; st.reveal.radius = 0; st.reveal.band = 18;
      st.car.visible = true; st.car.mode = 'track'; st.v.drive = 1; st.v.engine = 1; st.v.enginePresence = 0.5;
      audio.engine.start();
    }, undefined, 4.55);
    shot(shots.fixed(realCam(1), () => carLocal(0, 0.5, 2), 52), { duration: 0.1, at: 4.55 });

    beat(2, 4.65);
    tl.to(st.fx, { aberration: 0, duration: 1.2 }, 4.65);
    tl.to(st.reveal, { radius: 2500, duration: 3.6, ease: 'expo.in' }, 4.8);
    tl.set(st.reveal, { radius: 1e6, mode: 0 }, 8.5);
    tl.call(() => audio.sfx('reveal', { gain: 0.6 }), undefined, 4.9);
    shot(shots.chase([3, 1.4, -9], [0, 0.6, 8], 44, [-2.6, -0.9, 5.5]), { duration: 3.4, at: 4.65, blend: 1.0 });
    // high drone over the Parabolica (constant world offset: the bowl turns under a still frame)
    shot(droneShot(c11.sApex, 26, 34, 30, 10, 40), { duration: 4.2, at: 8.05, blend: 1.3 });

    // the statements, over the Parabolica
    beat(3, 8.6);
    tl.to(st.v, { statement: 1, duration: 0.6 }, 8.8);
    tl.to(st.v, { statement2: 1, duration: 0.6 }, 9.25);
    tl.to(st.v, { statement: 0, duration: 0.8 }, 13.6);

    // toward the line: a low trackside pass, then into the cockpit — the framing of the gameplay video
    beat(4, 9.6);
    shot(droneShot(c11.sEnd + 60, 7, 1.1, -5.5, 6, 46), { duration: 2.2, at: 12.25, blend: 1.0 });
    shot(shots.path({ points: [V(0.6, 1.6, -3.8), V(0.2, 1.3, -1.6), V(0, 1.02, -0.1)], targets: [V(0, 0.9, 6), V(0, 0.92, 10), V(0, 0.92, 14)], local: true, fov: [46, 62] }), { duration: 1.4, at: 14.45, blend: 0.6, ease: 'power2.inOut' });
    shot(shots.cockpit(62), { duration: 19.6 - 15.85, at: 15.85 });
    tl.to(st.v, { enginePresence: 1, duration: 1.8 }, 14.4);
    // the cut: a short cross-fade from the cockpit into the lap comparison (simulator lap on top, real lap
    // below). Both recordings start together at the cut and play to the end of the simulator lap.
    st.v.cmp = 0; st.v.cmpT = 0;
    tl.to(st.v, { cmp: 1, duration: 0.4, ease: 'none' }, S13_CUT);
    const LAP_MAX = Math.max(LAP_VIDEOS.sim.duration, LAP_VIDEOS.real.duration);
    tl.fromTo(st.v, { cmpT: 0 }, { cmpT: LAP_MAX, duration: LAP_MAX, ease: 'none', immediateRender: false }, S13_CUT);
    // the 3-D world is fully covered from here: stop drawing it so the two video streams get the whole machine
    tl.call(() => { st.worlds.monza = 0; st.worlds.lab = 0; st.car.visible = false; }, undefined, S13_CUT + 0.5);
    tl.to({}, { duration: 0.01 }, S13_CUT + LAP_MAX + 1.0); // the music stays off to the end of this scene
  },
  update() {
    stage.reveal.center.copy(carFrame.position);
    stage.v.videoS = sFromLine();
  },
  Content3D() {
    const { line, profile } = getAssets();
    const ref = useRef<THREE.Mesh>(null!);
    useStageFrame(() => {
      if (!ref.current) return;
      const on = sv('marker') > 0.01 && stage.worlds.lab > 0.5 && !!profile; ref.current.visible = on; if (!on) return;
      trackToTable(line.position(profile!.atTime(stage.lapTime).s), ref.current.position).y += 0.01;
    });
    return <mesh ref={ref}><sphereGeometry args={[0.012, 16, 16]} /><meshBasicMaterial color={new THREE.Color('#ff263d').multiplyScalar(3)} toneMapped={false} /></mesh>;
  },
  Overlay() {
    return (
      <>
        <SceneHeader />
        <LapComparison />
        <StageText k="statement" className="ov-center" style={{ placeItems: 'start center', paddingTop: '12vh' }}>
          <div className="textbox" style={{ textAlign: 'center', padding: '14px 30px' }}>
            <div className="statement">A teoria foi desenvolvida.</div>
            <StageText k="statement2"><div className="statement" style={{ color: 'var(--c-holo)', marginTop: 10 }}>Agora, precisamos testá-la.</div></StageText>
          </div>
        </StageText>
      </>
    );
  },
};

// =================================================================================================
// 15 — THE PERFECT LAP. The ONLY scene above 20 s: the lap animation lasts exactly 30 s, from the painted
// start/finish line back to it (LAP_T0 → LAP_T0 + 30). Introduction (car arriving at the line) and closing
// (run-off + finish card) are separate stages around it.
const LAP_T0 = 2.0, LAP_DUR = 30.0, S14_END = 38.6;
interface Seg { s0: number; s1: number; dur: number; shots: { at: number; shot: Shot; blend?: number }[]; beat: number; extra?: (t0: number, dur: number) => void }
export const s14: SceneImpl = {
  build({ tl, stage: st, beat, shot, assets }) {
    const { line } = assets;
    const prof = assets.profileOptimal ?? assets.profile;
    setActiveProfile(prof);
    const L = line.length;
    const sL = officialLineS(line);                // painted line; the lap runs sL − L → sL (crosses the gantry s = 0)
    const corner = (id: string) => line.data.corners.find((c) => c.id === id)!;
    st.worlds.monza = 1; st.car.mode = 'track'; st.v.drive = 1; st.v.engine = 1; st.v.enginePresence = 0.8;
    st.fx.letterbox = 0; st.v.hud = 0; st.v.ribbonOpacity = 0; // full frame: no black bars
    tl.call(() => { audio.engine.start(); audio.setMusicIntensity(1); }, undefined, 0);
    const T = (s: number) => (prof ? prof.timeAtS(s) : s / 70);
    st.lapTime = T(sL - L - 140);
    // relative durations per corner group (sum 9): scaled so the lap is exactly LAP_DUR
    const base: [number, number, number, number, number, number, number, number] = [1.0, 1.3, 0.9, 1.1, 1.2, 1.3, 1.4, 0.8];
    const k = LAP_DUR / base.reduce((a, b) => a + b, 0);
    const drone = droneShot;
    const segs: Seg[] = [
      { beat: 0, s0: sL - L, s1: 520, dur: base[0] * k, shots: [{ at: 0, shot: shots.chase([2.4, 0.22, -4.2], [0, 0.45, 9], 46) }, { at: 0.55, shot: shots.chase([0, 1.1, 10], [0, 0.4, 0], 34) }] },
      { beat: 1, s0: 520, s1: corner('T2').sEnd + 60, dur: base[1] * k, shots: [{ at: 0, shot: drone(corner('T1').sApex, 30, 48, 10, 3, 38) }, { at: 0.62, shot: drone(corner('T2').sEnd, 9, 2.0, -8, 6, 44) }] },
      { beat: 2, s0: corner('T2').sEnd + 60, s1: 1700, dur: base[2] * k, shots: [{ at: 0, shot: shots.chase([-5.2, 1.1, 0.6], [0, 0.5, 1.2], 34) }, { at: 0.5, shot: drone(corner('T3').sApex, 34, 40, -24, 8, 34), blend: 1.0 }], extra: (t0, d) => { tl.to(st.v, { ribbonOpacity: 1, duration: 0.4 }, t0); tl.to(st.v, { ribbonOpacity: 0, duration: 0.4 }, t0 + d - 0.4); } },
      { beat: 3, s0: 1700, s1: 1960, dur: base[3] * k, shots: [{ at: 0, shot: drone(corner('T4').sApex, 40, 52, 18, 6, 32) }] },
      { beat: 4, s0: 1960, s1: 2720, dur: base[4] * k, shots: [{ at: 0, shot: drone(2050, 40, 70, -30, 12, 30) }, { at: 0.5, shot: drone(2350, 10, 6, -16, 4, 40) }] },
      { beat: 5, s0: 2720, s1: 3960, dur: base[5] * k, shots: [{ at: 0, shot: shots.tcam(52) }, { at: 0.45, shot: shots.chase([0, 1.1, 10], [0, 0.4, 0], 32) }, { at: 0.72, shot: drone(corner('T8').sApex, 32, 44, 20, 6, 34) }], // cut: the chase looks back, the drone forward (≈ 180°)
        extra: (t0, d) => { tl.to(st.car, { holo: 1, duration: 0.12 }, t0 + d * 0.62); tl.to(st.car, { holo: 0, duration: 0.3 }, t0 + d * 0.62 + 0.3); tl.call(() => audio.sfx('glitch', { gain: 0.5 }), undefined, t0 + d * 0.62); } },
      { beat: 6, s0: 3960, s1: corner('T11').sEnd + 40, dur: base[6] * k, shots: [{ at: 0, shot: shots.chase([2.6, 1.0, -7], [0, 0.5, 8], 40) }, { at: 0.35, shot: shots.carOrbit({ radius: 9, height: 2.2, from: -2.2, to: -1.3, fov: 34 }), blend: 0.8 }],
        extra: (t0, d) => { tl.call(() => audio.setPlaybackRate(0.4), undefined, t0 + d * 0.4); tl.call(() => audio.setPlaybackRate(1), undefined, t0 + d * 0.95); } },
      { beat: 7, s0: corner('T11').sEnd + 40, s1: sL, dur: base[7] * k, shots: [{ at: 0, shot: shots.chase([-2.4, 0.5, -6], [0, 0.6, 10], 42) }] },
    ];
    // introduction: the car arrives at the painted line, seen head-on through a long lens from 120 m beyond it
    // (a camera beside the line would have to whip round as the car passes at lap speed)
    const ahead = line.sample(sL + 120, 0); const teleCam = ahead.position.clone().addScaledVector(ahead.left, -7).add(new THREE.Vector3(0, 2.2, 0));
    shot(shots.trackside(teleCam, [16, 20]), { duration: LAP_T0, at: 0 });
    tl.to(st.v, { hud: 1, duration: 0.6 }, 0.6);
    // the lap: one keyframe per segment boundary on a C¹ lap clock — exactly LAP_DUR from line to line
    let t = LAP_T0;
    const keys: [number, number][] = [[0, T(sL - L - 140)], [LAP_T0, T(sL - L)]];
    for (const sg of segs) {
      const dur = sg.dur;
      beat(sg.beat, t);
      keys.push([t + dur, T(sg.s1)]);
      for (const sh of sg.shots) {
        const next = sg.shots.find((x) => x.at > sh.at)?.at ?? 1;
        shot(sh.shot, { duration: dur * (next - sh.at), at: t + dur * sh.at, blend: sh.blend });
      }
      sg.extra?.(t, dur);
      t += dur;
    }
    // closing: silence, the finish card (model estimate + pending experimental time) and the run-off
    tl.call(() => { audio.silence(4.5); audio.sfx('impact', { gain: 0.7 }); }, undefined, t);
    tl.to(st.v, { hud: 0, video: 0, duration: 0.4 }, t);
    tl.to(st.v, { finish: 1, duration: 0.8 }, t + 0.1);
    // run-off past the line: lapTime keeps the lap rate at t and eases to rest (power4.out has slope 5 at 0,
    // so Δ = rate·D/5 keeps the car's speed continuous — no one-frame jolt at the finish)
    const rate = playLapTime(tl, st, keys);
    const D = 3.5;
    tl.to(st, { lapTime: keys[keys.length - 1][1] + (rate * D) / 5, duration: D, ease: 'power4.out' }, t);
    st.v.speedVisual = 1;
    tl.to(st.v, { speedVisual: 0, duration: D, ease: 'power3.out' }, t);
    tl.set(st.v, { drive: 0 }, t + D);
    tl.set(st.car, { speed: 0 }, t + D);
    shot(shots.carOrbit({ radius: [6.5, 9], height: [0.9, 2.4], from: -2.55, to: -1.45, fov: 34 }), { duration: S14_END - t, at: t, blend: 1.2 });
    tl.set(st.v, { end: 1 }, S14_END - 0.2);
    tl.to({}, { duration: 0.01 }, S14_END - 0.01);
  },
  update() {
    const L = getAssets().line.length; const s = lapS();
    ribbonUniforms.uOpacity.value = sv('ribbonOpacity'); ribbonUniforms.uFrom.value = s + 4; ribbonUniforms.uTo.value = Math.min(L, s + 160); ribbonUniforms.uMode.value = 1; ribbonUniforms.uHead.value = -1;
    stage.v.videoS = sFromLine();
  },
  Content3D() { return <TrackRibbon width={1.8} />; },
  Overlay() {
    const exp = useJson<Experiments>(URLS.experiments);
    const pdf = getAssets().pdf;
    const hud = useRef<HTMLDivElement>(null!);
    const sp = useRef<HTMLSpanElement>(null!); const dist = useRef<HTMLSpanElement>(null!); const clock = useRef<HTMLSpanElement>(null!); const sec = useRef<HTMLSpanElement>(null!);
    const L = getAssets().line.length; const sectors = getAssets().line.data.sectors;
    useStageFrame(() => {
      if (!hud.current) return;
      hud.current.style.opacity = String(sv('hud'));
      const v = stage.car.speed * 3.6; const s = lapS();
      sp.current.textContent = v.toFixed(0); dist.current.textContent = sFromLine().toFixed(0);
      clock.current.textContent = Math.min(100, (100 * sFromLine()) / L).toFixed(0);
      sec.current.textContent = String((sectors.find((x) => s >= x.sStart && s < x.sEnd)?.id) ?? 3);
    });
    const opt = exp?.setups?.optimized;
    const best = opt?.laps?.length ? Math.min(...opt.laps.filter((l) => l.valid).map((l) => l.lapTimeMs)) / 1000 : null;
    const measured = exp?.status === 'measured' && best !== null;
    const author = exp?.authorLap?.status === 'measured' ? exp.authorLap : null;
    return (
      <>
        <SceneHeader />
        <GameplayInsert />
        <div ref={hud} className="data-hud" style={{ opacity: 0 }}>
          <div className="lbl">Reprodução 3D · perfil de velocidade da simulação 3D por trecho (não é o modelo do PDF) · volta animada em 30 s <Badge kind="model" /></div>
          <div className="big-num"><span ref={sp}>0</span><span className="unit">km/h</span></div>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 26 }}>
            <div><div className="lbl">s desde a linha (m)</div><div className="mid-num"><span ref={dist}>0</span></div></div>
            <div><div className="lbl">setor</div><div className="mid-num"><span ref={sec}>1</span></div></div>
            <div><div className="lbl">volta</div><div className="mid-num"><span ref={clock}>0</span><span className="unit">%</span></div></div>
          </div>
          <div className="note-small">linha 3D: L = {fmt(L, 1)} m · reprodução acelerada: não é um tempo de volta</div>
        </div>
        <StageText k="finish" className="ov-center" style={{ background: 'radial-gradient(ellipse at center, rgba(3,5,8,0.55), rgba(3,5,8,0.82))' }}>
          <div className="panel glass" style={{ textAlign: 'center', padding: '34px 46px' }}>
            <div className="t-kicker gold">Linha de chegada</div>
            <div className="t-kicker" style={{ marginTop: 26 }}>Tempo experimental (F1 26)</div>
            {author ? (
              <><div className="big-num" style={{ color: 'var(--c-green)' }}>{fmtLap(author.lapTimeMs / 1000)}</div><div className="note-small" style={{ marginTop: 2 }}>{author.laps} volta · {author.mode ?? 'F1 26'}</div><div style={{ marginTop: 6 }}><Badge kind="measured">volta registrada pelo autor</Badge></div></>
            ) : measured ? (
              <><div className="big-num" style={{ color: 'var(--c-green)' }}>{fmtLap(best!)}</div><Badge kind="measured" /></>
            ) : (
              <><div className="big-num" style={{ color: 'var(--c-amber)' }}>—:——,———</div><div style={{ marginTop: 6 }}><Badge kind="pending">aguardando voltas registradas</Badge></div></>
            )}
            <div className="row" style={{ justifyContent: 'center', gap: 40, marginTop: 30 }}>
              <div><div className="t-kicker">Alvo de calibração do modelo</div><div className="mid-num">{pdf.display.target}</div><Badge kind="hypothesis">alvo do exercício</Badge></div>
              <div><div className="t-kicker">Tempo médio estimado · integral tripla</div><div className="mid-num">{pdf.display.Tbar}</div><Badge kind="model">estimativa do modelo</Badge></div>
            </div>
            <div className="note-small" style={{ marginTop: 14, maxWidth: 640 }}>O tempo experimental nunca é estimado: vem de volta registrada no F1 26{author ? ' (uma volta, informada pelo autor)' : ''}. T̄ = {pdf.display.Tbar} é a média estimada pela integral tripla sobre μ ∈ [{fmtBR(pdf.triple.mu[0], 2)}; {fmtBR(pdf.triple.mu[1], 2)}] e p ∈ [{fmtBR(pdf.triple.p[0], 2)}; {fmtBR(pdf.triple.p[1], 2)}] (|alvo − T̄| ≈ {fmtBR(pdf.triple.diff, 5)} s): estimativa do modelo didático do PDF, não resultado experimental.</div>
          </div>
        </StageText>
      </>
    );
  },
};

// =================================================================================================
// 16 — THE PROOF: mathematical estimate (PDF) on one side, experimental results (F1 26) on the other.
export const s15: SceneImpl = {
  build({ tl, stage: st, beat, shot }) {
    st.worlds.lab = 1; st.lab.room = 1; st.lab.table = 1; st.lab.projector = 0.6; st.lab.trackHolo = 1;
    holoTrackUniforms.uColorMode.value = 1; holoTrackUniforms.uDraw.value = 1; holoTrackUniforms.uSegments.value = 0; holoTrackUniforms.uPulse.value = -1; holoTrackUniforms.uHighlight.value.set(-1, -1);
    const car = st.car; car.visible = true; car.mode = 'free'; car.scale = 0.28; car.holo = 1; car.holoOpacity = 0.9; car.position.copy(labWorld(0, TABLE_TOP + 0.55, 0)); car.yaw = 0;
    // ≤ 20 s: lab (0) → mathematical estimate (2.0) → experimental side (4.6) → error E (6.6) →
    // conclusion (8.4). The board is complete by ≈ 9.1 s and stays to the end for reading.
    beat(0, 0);
    tl.to(car, { yaw: Math.PI * 2, duration: 19.6, ease: 'none' }, 0);
    shot(shots.orbit({ center: labWorld(0, 1.2, 0), radius: [6.5, 4.8], height: [2.4, 1.6], from: 2.4, to: 2.75, fov: 36 }), { duration: 2.4, at: 0, ease: 'sine.inOut' });
    beat(1, 2.0);
    ['m1', 'm2', 'm3', 'm4'].forEach((k, i) => tl.to(st.v, { [k]: 1, duration: 0.6 }, 2.0 + i * 0.6));
    // left = mathematical estimate (gold), right = comparative validation (amber): two distinct columns
    shot(shots.orbit({ center: labWorld(0, 1.2, 0), radius: [4.8, 5.6], height: [1.6, 2.0], from: 2.75, to: 3.5, fov: 36, ease: (u) => u * u * (3 - 2 * u) }), { duration: 17.4, at: 2.2, blend: 0.8 });
    beat(2, 4.6);
    tl.to(st.v, { x1: 1, duration: 0.7 }, 4.7);
    beat(3, 6.6);
    tl.to(st.v, { x2: 1, duration: 0.7 }, 6.7);
    beat(4, 8.4);
    tl.to(st.v, { concl: 1, duration: 0.7 }, 8.4);
    tl.call(() => audio.sfx('reveal', { gain: 0.5 }), undefined, 8.5);
    tl.set(st.v, { end: 1 }, 19.4);
  },
  Overlay() {
    const exp = useJson<Experiments>(URLS.experiments);
    const opt = useJson<Optimization>(URLS.optimization);
    const pdf = getAssets().pdf; const T = pdf.triple;
    const measured = exp?.status === 'measured';
    const stats = (k: string) => exp?.setups?.[k]?.stats;
    const ms = (x?: number) => (x ? fmtLap(x / 1000) : '—');
    const P = <Badge kind="pending" />;
    const M = measured && stats('default')?.meanMs && stats('optimized')?.meanMs ? ((stats('default')!.meanMs! - stats('optimized')!.meanMs!) / stats('default')!.meanMs!) * 100 : null;
    const E = measured && stats('optimized')?.meanMs ? (Math.abs(stats('optimized')!.meanMs! / 1000 - T.Tbar) / (stats('optimized')!.meanMs! / 1000)) * 100 : null;
    // single lap recorded by the author (no telemetry, not attributed to a setup)
    const author = exp?.authorLap?.status === 'measured' ? exp.authorLap : null;
    const tExp = author ? author.lapTimeMs / 1000 : null;
    const dExp = tExp !== null ? T.Tbar - tExp : null; const eExp = tExp !== null ? (Math.abs(T.Tbar - tExp) / tExp) * 100 : null;
    const R = String.raw;
    return (
      <>
        <SceneHeader />
        {/* left column: the three boxes of the mathematical estimate stacked in one flex column (they can never overlap) */}
        <div className="ov-left" style={{ top: '8%', bottom: 'calc(var(--safe) * 1.2)', transform: 'none', width: 'min(600px, 40vw)', maxWidth: 'min(600px, 40vw)', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <StageText k="m1">
            <div className="panel glass eq-steps" style={{ padding: '16px 22px' }}>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}><div className="t-kicker gold">Estimativa matemática · integral tripla (PDF)</div><Badge kind="model" /></div>
              <Eq className="small" tex={R`A_r=0{,}10\,T_rI_p\approx0{,}10\cdot${texBR(pdf.single.Tr, 9)}\cdot${texBR(T.Ip, 12)}\approx${texBR(T.Ar, 12)}`} />
              <Eq className="small" tex={R`A_c=0{,}04\,T_cI_\mu\approx0{,}04\cdot${texBR(pdf.single.Tc, 9)}\cdot${texBR(T.Imu, 12)}\approx${texBR(T.Ac, 12)}`} />
              <StageText k="m2">
                <Eq className="small" tex={R`\bar T=250(A_r+A_c)\approx250(${texBR(T.Ar, 12)}+${texBR(T.Ac, 12)})`} />
                <Eq className="small" tex={R`\bar T\approx250\cdot${texBR(T.Ar + T.Ac, 12)}\approx${texBR(T.Tbar, 11)}\ \text{s}`} />
                <div className="note-small">250A<sub>r</sub> ≈ {fmtBR(T.term_r, 10)} s (retas) + 250A<sub>c</sub> ≈ {fmtBR(T.term_c, 10)} s (curvas)</div>
              </StageText>
              <StageText k="m3"><div className="row" style={{ alignItems: 'flex-end', gap: 26, marginTop: 10 }}>
                <div><div className="lbl">tempo médio estimado T̄</div><div className="big-num" style={{ color: 'var(--c-gold, #c6a76a)', lineHeight: 1.05 }}>{pdf.display.Tbar}</div></div>
                <div style={{ paddingBottom: 6 }}><div className="lbl">alvo de calibração</div><div className="mid-num">{pdf.display.target}</div><div className="note-small">|{fmtBR(T.target, 3)} − T̄| ≈ {fmtBR(T.diff, 5)} s</div></div>
              </div></StageText>
            </div>
          </StageText>
          <StageText k="m4">
            <div className="panel glass" style={{ padding: '14px 22px' }}>
              <div className="t-kicker gold">Conferência independente (fora do PDF)</div>
              <div className="kv" style={{ gridTemplateColumns: '1fr auto', marginTop: 8 }}>
                <span className="k">por partes (PDF, 6.4–6.6)</span><span className="v">{fmtBR(T.Tbar, 9)} s</span>
                <span className="k">regra da potência (T<sub>r</sub>J<sub>p</sub> + T<sub>c</sub>J<sub>μ</sub>)</span><span className="v">{fmtBR(T.Tbar_J, 9)} s</span>
                <span className="k">quadratura numérica</span><span className="v">{fmtBR(T.Tbar_num, 9)} s</span>
              </div>
              <div className="note-small" style={{ marginTop: 8 }}>Os três concordam (diferença &lt; 10⁻⁹ s); só o cálculo por partes consta no PDF. Estimativa didática calibrada ao alvo — <b>não é medição</b>.</div>
            </div>
          </StageText>
        </div>
        <StageText k="x1" className="ov-right" style={{ width: 'min(540px, 37vw)', maxWidth: 'min(540px, 37vw)', top: '9%', transform: 'none' }}>
          <div className="panel glass table-wrap" style={{ padding: '16px 20px', borderColor: 'rgba(255,181,71,0.3)' }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}><div className="t-kicker" style={{ color: 'var(--c-amber)' }}>Validação comparativa · F1 26</div>{measured || author ? <Badge kind="measured" /> : P}</div>
            {author && <div className="row" style={{ alignItems: 'baseline', gap: 14, marginTop: 8, padding: '8px 12px', borderLeft: '2px solid var(--c-green)', background: 'rgba(61,220,132,0.06)' }}>
              <span className="lbl">Tempo experimental</span><span className="mid-num" style={{ color: 'var(--c-green)' }}>{fmtLap(tExp!)}</span><span className="note-small">{author.laps} volta · {author.mode ?? 'F1 26'}</span></div>}
            <div className="note-small" style={{ marginTop: 6 }}>Comparação entre setups: voltas registradas pelo grupo (telemetria UDP).</div>
            <table style={{ width: '100%', marginTop: 8 }}>
              <thead><tr><th /><th>Setup padrão</th><th>Setup calculado</th></tr></thead>
              <tbody>
                <tr><td>Melhor volta</td><td>{measured ? ms(stats('default')?.bestMs) : P}</td><td>{measured ? ms(stats('optimized')?.bestMs) : P}</td></tr>
                <tr><td>Tempo médio ± desvio</td><td>{measured ? `${ms(stats('default')?.meanMs)} ± ${fmt((stats('default')?.stdMs ?? NaN) / 1000, 3)}` : P}</td><td>{measured ? `${ms(stats('optimized')?.meanMs)} ± ${fmt((stats('optimized')?.stdMs ?? NaN) / 1000, 3)}` : P}</td></tr>
                <tr><td>Voltas válidas</td><td>{measured ? stats('default')?.n ?? '—' : P}</td><td>{measured ? stats('optimized')?.n ?? '—' : P}</td></tr>
                <tr><td>Melhoria M</td><td colSpan={2}>{M !== null ? <>{fmt(M, 2)} % <Badge kind="measured" /></> : P}</td></tr>
              </tbody>
            </table>
            <div className="note-small" style={{ marginTop: 8 }}>Previsão de M pelo modelo de setup (cena 13): {opt ? `${fmt(opt.improvementVsRefPct, 2)} %` : '—'}. O T̄ do PDF não depende do setup.</div>
          </div>
        </StageText>
        <StageText k="concl" className="ov-right" style={{ width: 'min(540px, 37vw)', maxWidth: 'min(540px, 37vw)', top: 'auto', bottom: 'calc(var(--safe) * 1.4)', transform: 'none' }}>
          <div className="panel glass" style={{ padding: '16px 22px' }}>
            <div className="t-kicker gold">Leitura honesta</div>
            <div className="t-body" style={{ fontSize: 'clamp(14px, 1.05vw, 18px)', lineHeight: 1.5, color: 'rgba(234,244,255,0.9)', marginTop: 6 }}>{author && dExp !== null && eExp !== null ? `A integral tripla estima ${pdf.display.Tbar}; a volta registrada no F1 26 marcou ${fmtLap(tExp!)} — diferença de ${fmt(Math.abs(dExp), 3)} s (${fmt(eExp, 2)} %). Uma única volta não tem dispersão estatística; a comparação entre os dois setups segue pendente.` : measured ? `Compare as voltas registradas com T̄ = ${pdf.display.Tbar} e a melhoria M com a dispersão entre voltas antes de concluir.` : `A integral tripla estima ${pdf.display.Tbar}: resultado matemático, não medição. A comprovação depende das voltas no F1 26, ainda pendentes.`}</div>
          </div>
        </StageText>
      </>
    );
  },
};
// =================================================================================================
// 16 — BEYOND THE LIMIT (closing, 20 s). The car drives off the lit studio floor into the dark: it leaves the key
// light's cone, its reflection on the marble fades with the floor's edge and the haze takes it — it disappears
// through lighting and depth, never through transparency. Then the final title rises, centred, above the middle.
// Motion is a pure function of timeline time (u = stage.v.depart ∈ [0, 1]): d = D·u², v = 2·D·u / T (wheels roll
// with the true speed — no sliding).
const RECAP = ['Circuito', 'Física', 'Matemática', 'Integrais triplas', 'Otimização', 'Setup', 'Validação'];
const S16_YAW = Math.PI * 0.18;
const DEPART_T0 = 3.2, DEPART_T = 10.0, DEPART_D = 80; // s, s, m
const s16Fwd = new THREE.Vector3(Math.sin(S16_YAW), 0, Math.cos(S16_YAW));
/** car position along its heading at departure parameter u */
const s16At = (u: number, out = new THREE.Vector3()) => out.copy(STUDIO_ORIGIN).addScaledVector(s16Fwd, DEPART_D * u * u);
export const s16: SceneImpl = {
  build({ tl, stage: st, beat, shot }) {
    st.worlds.studio = 1; st.studio.key = 1; st.studio.rim = 1; st.studio.beams = 0.55; st.studio.fog = 0.4; st.fx.letterbox = 0;
    const car = st.car; car.visible = true; car.mode = 'free'; car.position.copy(STUDIO_ORIGIN); car.yaw = S16_YAW; car.speed = 0; car.glow = 0.35;
    st.v.depart = 0;
    // ---- 0 → 3.2 s: recap over a slow, low push along the rear of the car (diffuser, rear wing, rear light)
    beat(0, 0);
    RECAP.forEach((_, i) => tl.to(st.v, { [`recap${i}`]: 1, duration: 0.6 }, 0.3 + i * 0.35));
    shot(shots.path({ points: [V(2.6, 0.55, -4.4), V(1.7, 0.62, -4.9), V(0.9, 0.72, -5.4)], targets: [V(0, 0.55, -1.6), V(0, 0.6, -1.2), V(0, 0.62, -0.6)], local: true, fov: [30, 32], ease: (u) => u * u * (3 - 2 * u) }), { duration: DEPART_T0 + 0.4, at: 0 });
    // ---- 3.2 s: the engine fires and the car pulls away, straight into the dark
    beat(1, DEPART_T0);
    tl.set(st.v, { engine: 1, rpm: 0, enginePresence: 0.7 }, DEPART_T0 - 0.3);
    tl.call(() => audio.engine.start(), undefined, DEPART_T0 - 0.3);
    tl.fromTo(st.v, { depart: 0 }, { depart: 1, duration: DEPART_T, ease: 'none', immediateRender: false }, DEPART_T0);
    RECAP.forEach((_, i) => tl.to(st.v, { [`recap${i}`]: 0, duration: 0.5 }, DEPART_T0 + 0.4));
    // the camera stays where the car stood (low, behind) and slowly cranes up while it tracks the departing car
    const camFrom = new THREE.Vector3(), camTo = new THREE.Vector3(), aim = new THREE.Vector3();
    const watch: Shot = (u, o) => {
      const e = u * u * (3 - 2 * u);
      camFrom.copy(STUDIO_ORIGIN).addScaledVector(s16Fwd, -6.2).add(new THREE.Vector3(Math.cos(S16_YAW) * 1.4, 0.8, -Math.sin(S16_YAW) * 1.4));
      camTo.copy(STUDIO_ORIGIN).addScaledVector(s16Fwd, -8.5).add(new THREE.Vector3(Math.cos(S16_YAW) * 0.6, 2.7, -Math.sin(S16_YAW) * 0.6));
      o.position.lerpVectors(camFrom, camTo, e);
      s16At(sv('depart'), aim).add(new THREE.Vector3(0, 0.55 - 0.35 * e, 0));
      o.target.copy(aim); o.fov = 32 - 4 * e; o.roll = 0;
    };
    shot(watch, { duration: 20 - DEPART_T0, at: DEPART_T0, blend: 1.4 });
    // light and depth take the car: key and rims fall off, haze rises, the floor reflection thins with distance
    tl.to(st.studio, { beams: 0, duration: 3.0 }, DEPART_T0 + 1.0);
    tl.to(st.studio, { rim: 0.15, duration: 6.0, ease: 'sine.inOut' }, DEPART_T0 + 2.0);
    tl.to(st.studio, { key: 0.45, duration: 6.0, ease: 'sine.inOut' }, DEPART_T0 + 3.0);
    tl.to(st.studio, { fog: 1, duration: 6.0, ease: 'sine.inOut' }, DEPART_T0 + 2.0);
    tl.to(st.car, { glow: 0, duration: 4.0 }, DEPART_T0 + 2.0);
    tl.to(st.fx, { vignette: 0.95, duration: 6.0 }, DEPART_T0 + 2.0);
    tl.call(() => audio.engine.stop(3.5), undefined, DEPART_T0 + DEPART_T - 2.0);
    // ---- closing lines in the lower third while the car recedes
    beat(2, 5.4);
    tl.to(st.v, { line1: 1, duration: 0.7 }, 5.6);
    tl.to(st.v, { line2: 1, duration: 0.7 }, 6.3);
    tl.to(st.v, { line1: 0, line2: 0, duration: 0.6 }, 10.6);
    // ---- the final title rises, centred, just above the middle; credits below
    beat(3, 11.2);
    tl.to(st.v, { final: 1, duration: 1.8, ease: 'power2.out' }, 11.2);
    tl.call(() => audio.sfx('reveal', { gain: 0.7 }), undefined, 11.3);
    tl.to(st.v, { credits: 1, duration: 1.0 }, 12.6);
    tl.set(st.v, { end: 1 }, 19.8);
    tl.to({}, { duration: 0.01 }, 19.99);
  },
  update() {
    const c = stage.car; const u = THREE.MathUtils.clamp(sv('depart'), 0, 1);
    s16At(u, c.position); c.yaw = S16_YAW;
    c.speed = u > 0 && u < 1 ? (2 * DEPART_D * u) / DEPART_T : 0; // true ground speed → the wheels roll, no sliding
    // darkness grows with the distance travelled (environment light falls off, black haze thickens)
    stage.v.studioDark = THREE.MathUtils.smoothstep(u, 0.25, 0.85);
  },
  Overlay() {
    const dark: React.CSSProperties = { background: 'rgba(3,5,8,0.82)', backdropFilter: 'blur(6px)', border: '1px solid rgba(234,244,255,0.08)', borderRadius: 4, padding: '18px 22px' };
    return (
      <>
        <div className="ov-bottom">
          <div className="row" style={{ gap: 14 }}>
            {RECAP.map((r, i) => (
              <StageText key={r} k={`recap${i}`}><span className="t-kicker" style={{ color: i === 3 ? 'var(--c-gold)' : undefined, fontSize: 'clamp(12px, 0.9vw, 15px)' }}>{r}{i < RECAP.length - 1 ? '  →' : ''}</span></StageText>
            ))}
          </div>
        </div>
        <StageText k="line1" className="ov-center" style={{ placeItems: 'end center', paddingBottom: '17vh' }}>
          <div className="textbox" style={{ textAlign: 'center', padding: '16px 30px' }}>
            <div className="statement">A velocidade é uma consequência.</div>
            <StageText k="line2"><div className="statement" style={{ color: 'var(--c-holo)', marginTop: 12 }}>A matemática é o caminho.</div></StageText>
          </div>
        </StageText>
        <StageText k="final" className="ov-center" style={{ placeItems: 'start center', paddingTop: '27vh' }}>
          <div className="title-hero" style={{ textAlign: 'center' }}>
            <div className="t-display" style={{ fontSize: 'clamp(34px, 4.4vw, 84px)', textShadow: '0 0 50px rgba(0,0,0,0.9)' }}>Monza<span className="dash">—</span>The Perfect Lap</div>
            <div className="t-serif" style={{ color: 'rgba(240,244,250,0.92)' }}>{PROJECT.tagline}</div>
          </div>
        </StageText>
        {/* final credits only (no references, models, data or technology list) */}
        <StageText k="credits" className="ov-center" style={{ placeItems: 'start center', paddingTop: '52vh' }}>
          <div className="final-credits">
            <div><span className="fc-k">Autor:</span> {PROJECT.members.value.join(' · ')}</div>
            <div><span className="fc-k">Professor:</span> {PROJECT.professor.value}</div>
            <div>{PROJECT.institution.value}</div>
            <div>{PROJECT.discipline.value}</div>
          </div>
        </StageText>
      </>
    );
  },
};
function S17(x: number, y: number, z: number) { return new THREE.Vector3(STUDIO_ORIGIN.x + x, STUDIO_ORIGIN.y + y, STUDIO_ORIGIN.z + z); }
