import { useEffect, useRef, useState } from 'react';
import { stage } from '@/core/stage';
import { usePresentation } from '@/core/store';
import { soundtrack } from '@/engines/audio/soundtrack';
import { useStageFrame, Badge } from '@/components/scientific/primitives';

/**
 * Gameplay ↔ animation synchronisation (public/data/video-sync.json).
 * The map relates gameplay video time to lap distance; the presentation shows an insert when
 * stage.v.video > 0 and seeks the video to the lap distance of the 3D replay (stage.v.videoS).
 * Without a real gameplay file the component shows an explicit "pending" card — never a fake clip.
 */
export interface VideoSyncMap {
  status: 'pending' | 'ready';
  file: string;
  /** lap-distance (m) ↔ video time (s) anchor pairs, monotonic */
  anchors: { s: number; t: number }[];
  lapStartVideoTime?: number | null;
  notes?: string;
}

let mapCache: Promise<{ map: VideoSyncMap | null; available: boolean }> | null = null;
export function loadVideoSync() {
  if (!mapCache) {
    mapCache = fetch('/data/video-sync.json').then((r) => (r.ok ? r.json() : null)).catch(() => null).then(async (map: VideoSyncMap | null) => {
      if (!map || map.status !== 'ready' || !map.file) return { map, available: false };
      const head = await fetch(map.file, { method: 'HEAD' }).catch(() => null);
      return { map, available: !!head && head.ok && (head.headers.get('content-type') ?? '').includes('video') };
    });
  }
  return mapCache;
}

/** video time for lap distance s (piecewise-linear between anchors) */
export function videoTimeAt(map: VideoSyncMap, s: number) {
  const a = map.anchors; if (!a.length) return 0;
  if (s <= a[0].s) return a[0].t;
  for (let i = 1; i < a.length; i++) if (s <= a[i].s) { const f = (s - a[i - 1].s) / (a[i].s - a[i - 1].s); return a[i - 1].t + f * (a[i].t - a[i - 1].t); }
  return a[a.length - 1].t;
}

export function GameplayInsert({ label = 'Gameplay F1 26' }: { label?: string }) {
  const [state, setState] = useState<{ map: VideoSyncMap | null; available: boolean } | null>(null);
  const wrap = useRef<HTMLDivElement>(null!);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => { loadVideoSync().then(setState); }, []);
  useStageFrame(() => {
    const o = stage.v.video ?? 0;
    if (wrap.current) { wrap.current.style.opacity = String(o); wrap.current.style.visibility = o > 0.002 ? 'visible' : 'hidden'; }
    const v = video.current;
    if (v && state?.map && state.available && o > 0.01) {
      const target = videoTimeAt(state.map, stage.v.videoS ?? 0);
      if (Math.abs(v.currentTime - target) > 0.25) v.currentTime = target;
      if (v.paused) v.play().catch(() => {});
    } else if (v && !v.paused) v.pause();
  });
  if (!state) return null;
  return (
    <div ref={wrap} style={{ position: 'absolute', inset: 0, opacity: 0, visibility: 'hidden' }}>
      {state.available && state.map ? (
        <video ref={video} src={state.map.file} muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        // no recording yet: a dark full frame stands in for the video, so the cut still reads as a cut
        <div className="ov-center" style={{ background: 'radial-gradient(ellipse at center, rgba(6,8,12,0.94), rgba(2,3,5,0.98))' }}>
          <div className="pending-card">
            <div className="t-kicker" style={{ color: 'var(--c-amber)' }}>{label}</div>
            <div className="t-body" style={{ marginTop: 10 }}>Match cut preparado: o vídeo da volta real entra exatamente neste ponto.</div>
            <div className="note-small" style={{ marginTop: 10 }}>Dependência pendente: <span className="t-mono">public/media/videos/monza_lap_onboard.mp4</span> + âncoras em <span className="t-mono">public/data/video-sync.json</span>.</div>
            <div style={{ marginTop: 12 }}><Badge kind="pending" /></div>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// Scene 13 — lap comparison: the author's simulator lap (top, main) and the real on-board lap (bottom, smaller).
// Both start at the same instant (stage.v.cmpT = 0); their events are not synchronised. Both are driven by the
// scene clock (stage.v.cmpT, seconds since the cut): they follow pause, playback speed and timeline seeks; small
// drift is absorbed by nudging playbackRate (no visible seek), large drift seeks.
// Audio: while the videos are on screen the soundtrack is gated off (it comes back at the next scene); only one
// video is audible at a time, alternating every 30 s (sim, real, sim, …) with a 0,6 s crossfade; the master
// mute (M) silences both. Files: transcoded copies of the supplied 1440p60 recordings (1080p60 / 720p60, H.264,
// AAC). Aspect 16:9 kept with object-fit: contain.
export const LAP_VIDEOS = {
  sim: { file: '/media/videos/monza_lap_sim.mp4', duration: 86.146, kicker: 'Simulador · F1 26', label: 'Minha volta em Monza' },
  real: { file: '/media/videos/monza_lap_real.mp4', duration: 85.7, kicker: 'Vida real · onboard', label: 'Volta real de referência' },
} as const;
/** seconds of each audio turn and crossfade length */
export const LAP_AUDIO_TURN = 30, LAP_AUDIO_XFADE = 0.6;
/** audible weight (0..1) of the simulator video at comparison time t; the real video gets 1 − w */
export function simAudioWeight(t: number) {
  if (t < 0) return 0;
  const k = Math.floor(t / LAP_AUDIO_TURN), local = t - k * LAP_AUDIO_TURN;
  const cur = k % 2 === 0 ? 1 : 0, prev = k === 0 ? cur : 1 - cur;
  const h = LAP_AUDIO_XFADE / 2;
  if (k > 0 && local < h) return prev + (cur - prev) * (0.5 + local / LAP_AUDIO_XFADE);
  if (local > LAP_AUDIO_TURN - h) { const next = 1 - cur; return cur + (next - cur) * ((local - (LAP_AUDIO_TURN - h)) / LAP_AUDIO_XFADE); }
  return cur;
}

/**
 * A clone without Git LFS (or a GitHub ZIP) holds ~130-byte pointer files instead of the videos. They fail to
 * decode, so the scene would show two black frames: detect it from the file size and say how to fix it.
 */
function useMissingVideos() {
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    Promise.all(Object.values(LAP_VIDEOS).map((v): Promise<string | null> => fetch(v.file, { method: 'HEAD' })
      .then((r) => (!r.ok || Number(r.headers.get('content-length') ?? 0) < 1_000_000 ? v.file : null))
      .catch(() => v.file)))
      .then((list) => { if (alive) setMissing(list.filter((x): x is string => !!x)); });
    return () => { alive = false; };
  }, []);
  return missing;
}

export function LapComparison() {
  const missing = useMissingVideos();
  const wrap = useRef<HTMLDivElement>(null!);
  const sim = useRef<HTMLVideoElement>(null);
  const real = useRef<HTMLVideoElement>(null);
  useStageFrame(() => {
    const o = stage.v.cmp ?? 0;
    if (wrap.current) { wrap.current.style.opacity = String(o); wrap.current.style.visibility = o > 0.002 ? 'visible' : 'hidden'; }
    const t = stage.v.cmpT ?? 0;
    const P = usePresentation.getState();
    // the music steps aside while the videos are on screen
    soundtrack.setSceneGate(o > 0.05 ? 0 : 1, 0.8);
    const wSim = simAudioWeight(t);
    const audible = (v: HTMLVideoElement | null, w: number, dur: number) => {
      if (!v) return;
      const vol = P.muted || o < 0.05 || t >= dur - 0.04 ? 0 : Math.max(0, Math.min(1, w)) * Math.min(1, o);
      v.volume = vol; v.muted = vol < 0.002;
    };
    audible(sim.current, wSim, LAP_VIDEOS.sim.duration);
    audible(real.current, 1 - wSim, LAP_VIDEOS.real.duration);
    const pairs: [HTMLVideoElement | null, number][] = [[sim.current, LAP_VIDEOS.sim.duration], [real.current, LAP_VIDEOS.real.duration]];
    for (const [v, dur] of pairs) {
      if (!v) continue;
      if (o <= 0.01) { if (!v.paused) v.pause(); if (t <= 0 && v.currentTime > 0.05) v.currentTime = 0; continue; }
      const target = Math.min(Math.max(0, t), dur - 0.04);
      const ended = t >= dur - 0.04;
      const drift = v.currentTime - target;
      if (Math.abs(drift) > 0.3 || ended || P.paused) { if (Math.abs(drift) > 0.03) v.currentTime = target; }
      // small drift: converge over ~1 s by speeding up / slowing down a few percent
      v.playbackRate = P.speed * (Math.abs(drift) > 0.03 && Math.abs(drift) <= 0.3 ? 1 - Math.max(-0.08, Math.min(0.08, drift)) : 1);
      if (!P.paused && !ended) { if (v.paused) v.play().catch(() => {}); } else if (!v.paused) v.pause();
    }
  });
  const Tag = ({ kicker, label }: { kicker: string; label: string }) => (
    <div className="lapcmp-tag"><span className="t-kicker">{kicker}</span><span className="lapcmp-label">{label}</span></div>
  );
  return (
    <div ref={wrap} className="lapcmp" style={{ opacity: 0, visibility: 'hidden' }}>
      <div className="lapcmp-main">
        <video ref={sim} src={LAP_VIDEOS.sim.file} muted playsInline preload="auto" />
        <Tag kicker={LAP_VIDEOS.sim.kicker} label={LAP_VIDEOS.sim.label} />
      </div>
      <div className="lapcmp-sub">
        <video ref={real} src={LAP_VIDEOS.real.file} muted playsInline preload="auto" />
        <Tag kicker={LAP_VIDEOS.real.kicker} label={LAP_VIDEOS.real.label} />
      </div>
      {missing.length > 0 && (
        <div className="lapcmp-missing glass">
          <div className="t-kicker">Vídeos não encontrados</div>
          <p>O projeto foi baixado sem os vídeos (Git LFS): {missing.map((f) => f.split('/').pop()).join(' e ')}.</p>
          <p>Na pasta do projeto, rode <code>git lfs install</code> e depois <code>git lfs pull</code>, ou baixe os dois .mp4 na release “Vídeos da cena 14” do repositório no GitHub e copie para <code>public/media/videos/</code>. Instruções no README, seção 2.</p>
        </div>
      )}
    </div>
  );
}
