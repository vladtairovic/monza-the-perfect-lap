import { useEffect, useRef, useState } from 'react';
import { usePresentation, type Quality } from '@/core/store';
import { SCENES } from '@/core/sceneRegistry';
import { stage } from '@/core/stage';
import { director } from '@/core/director';
import { QUALITY } from '@/core/quality';
import { audio } from '@/engines/audio';
import { sampledEngine } from '@/engines/audio/sampledEngine';
import { soundtrack } from '@/engines/audio/soundtrack';
import { useStageFrame } from '@/components/scientific/primitives';
import './presenter.css';

/** Keyboard map (presenter mode). */
export function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = usePresentation.getState();
      if (!st.started) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); beginShow(); } return; }
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT') return;
      switch (e.key) {
        case 'ArrowRight': e.preventDefault(); director.transitionTo(st.scene + 1); break;
        case 'ArrowLeft': e.preventDefault(); director.transitionTo(st.scene - 1); break;
        case ' ': e.preventDefault(); st.togglePause(); break;
        case 'f': case 'F': toggleFullscreen(); break;
        case 'p': case 'P': st.togglePause(); break;
        case 'r': case 'R': director.restart(); break;
        case 'm': case 'M': st.setMuted(!st.muted); break;
        case 'v': case 'V': st.toggleMusicMute(); break;
        case 'ArrowUp': e.preventDefault(); st.setMusicVolume((st.musicMuted ? 0 : st.musicVolume) + 0.1); break;
        case 'ArrowDown': e.preventDefault(); st.setMusicVolume((st.musicMuted ? 0 : st.musicVolume) - 0.1); break;
        case 'Escape': st.toggleMenu(); break;
        case 'n': case 'N': st.toggleNotes(); break;
        case 'h': case 'H': st.toggleHud(); break;
        case 'a': case 'A': st.toggleAuto(); break;
        case '+': case '=': st.setSpeed(st.speed + 0.25); break;
        case '-': st.setSpeed(st.speed - 0.25); break;
        default: director.onKey(e.key);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
}

async function beginShow() {
  const st = usePresentation.getState();
  if (!st.loaded || st.started) return;
  try { await audio.init(); audio.setMuted(st.muted); } catch { /* audio is optional */ }
  soundtrack.preload(); // the car is silent: engine recordings are not loaded
  st.start();
}

/** Black fade + flash + letterbox, driven by stage.fx (no React re-render). */
export function CinematicLayer() {
  const fade = useRef<HTMLDivElement>(null!);
  const flash = useRef<HTMLDivElement>(null!);
  const top = useRef<HTMLDivElement>(null!);
  const bottom = useRef<HTMLDivElement>(null!);
  useStageFrame(() => {
    fade.current.style.opacity = String(stage.fx.fade);
    flash.current.style.opacity = String(stage.fx.flash);
    const h = `${stage.fx.letterbox * 9.5}vh`;
    top.current.style.height = h; bottom.current.style.height = h;
  });
  return (
    <>
      <div ref={top} className="lb lb-top" />
      <div ref={bottom} className="lb lb-bottom" />
      <div ref={flash} className="flash" />
      <div ref={fade} className="fade-black" />
    </>
  );
}

export function LoaderGate() {
  const loaded = usePresentation((s) => s.loaded);
  const started = usePresentation((s) => s.started);
  const progress = usePresentation((s) => s.loadProgress);
  const label = usePresentation((s) => s.loadLabel);
  if (started) return null;
  return (
    <div className="gate" onClick={beginShow}>
      <div className="gate-inner">
        <div className="t-kicker">Operation · Classified · Cálculo II</div>
        <h1 className="t-display gate-title">Monza<span className="dash">—</span>The Perfect Lap</h1>
        <div className="t-serif gate-sub">A matemática por trás da velocidade</div>
        <div className="gate-bar"><div className="gate-fill" style={{ transform: `scaleX(${progress})` }} /></div>
        <div className="t-mono gate-label">{loaded ? 'SISTEMAS PRONTOS' : `${label} · ${(progress * 100).toFixed(0)}%`}</div>
        <button className={`gate-btn ${loaded ? 'on' : ''}`} disabled={!loaded} onClick={(e) => { e.stopPropagation(); beginShow(); }}>
          {loaded ? 'Iniciar operação' : 'Carregando'}
        </button>
        <div className="gate-keys t-mono">→ próxima cena · ← anterior · ESPAÇO ou P pausa · F tela cheia · R reinicia · M som · ↑ ↓ volume da música · V silencia a música · ESC menu · N notas</div>
      </div>
    </div>
  );
}

/** continuous scene progress (the scene plays on its own; arrows change scene) */
function SceneProgress({ done }: { done: boolean }) {
  const bar = useRef<HTMLDivElement>(null!);
  useStageFrame(() => { if (bar.current) bar.current.style.transform = `scaleX(${director.progress()})`; });
  return (
    <div className="hud-beats">
      <div className="scene-prog"><div ref={bar} className="scene-prog-fill" /></div>
      {done && <span className="hud-hint t-mono">→ próxima cena</span>}
    </div>
  );
}

export function HUD() {
  const scene = usePresentation((s) => s.scene);
  const busy = usePresentation((s) => s.busy);
  const hud = usePresentation((s) => s.hud);
  const paused = usePresentation((s) => s.paused);
  const auto = usePresentation((s) => s.auto);
  const muted = usePresentation((s) => s.muted);
  const speed = usePresentation((s) => s.speed);
  const started = usePresentation((s) => s.started);
  if (!started || !hud || scene === 0) return null; // scene 01 is a clean title composition
  const meta = SCENES[scene];
  const showProgress = meta.id !== 's16'; // the closing scene plays without any progress bar
  return (
    <div className="hud">
      <div className="hud-top t-mono">
        <span className="hud-op">THE PERFECT LAP</span>
        <span className="hud-sep">/</span>
        <span>{meta.actTitle}</span>
        {paused && <span className="hud-flag">PAUSADO</span>}
        {auto && <span className="hud-flag gold">AUTO</span>}
        {muted && <span className="hud-flag dim">MUDO</span>}
        {speed !== 1 && <span className="hud-flag dim">{speed.toFixed(2)}×</span>}
      </div>
      <div className="hud-bottom">
        <div className="hud-scene">
          <span className="t-mono hud-num">{String(meta.number).padStart(2, '0')}</span>
          <span className="t-title hud-title">{meta.title}</span>
          <span className="t-serif hud-sub">{meta.subtitle}</span>
        </div>
        {showProgress && <SceneProgress done={!busy} />}
        {showProgress && <div className="hud-progress">{SCENES.map((s, i) => <span key={s.id} className={`seg ${i < scene ? 'done' : i === scene ? 'now' : ''} act${s.act}`} />)}</div>}
      </div>
    </div>
  );
}

export function Notes() {
  const notes = usePresentation((s) => s.notes);
  const scene = usePresentation((s) => s.scene);
  const step = usePresentation((s) => s.step);
  if (!notes) return null;
  const meta = SCENES[scene];
  return (
    <div className="notes glass">
      <div className="t-kicker gold">Notas do apresentador · cena {meta.number}</div>
      <p className="t-body">{meta.notes}</p>
      <ol className="t-mono notes-beats">{meta.beats.map((b, i) => <li key={b} className={i === step ? 'cur' : ''}>{b}</li>)}</ol>
    </div>
  );
}

export function ControlMenu() {
  const st = usePresentation();
  const [hasVideo, setHasVideo] = useState<boolean | null>(null);
  const [showVideo, setShowVideo] = useState(false);
  useEffect(() => {
    if (st.menu && hasVideo === null) {
      fetch('/media/videos/monza_lap_full.mp4', { method: 'HEAD' })
        .then((r) => setHasVideo(r.ok && (r.headers.get('content-type') ?? '').includes('video')))
        .catch(() => setHasVideo(false));
    }
  }, [st.menu, hasVideo]);
  if (!st.menu) return null;
  return (
    <div className="menu" onClick={() => st.toggleMenu()}>
      <div className="menu-panel glass" onClick={(e) => e.stopPropagation()}>
        <div className="menu-head">
          <div><div className="t-kicker">Controle da operação</div><div className="t-title menu-title">Mission control</div></div>
          <button className="menu-x" onClick={() => st.toggleMenu()}>ESC</button>
        </div>
        <div className="menu-grid">
          {SCENES.map((s, i) => (
            <button key={s.id} className={`menu-scene ${i === st.scene ? 'cur' : ''}`} onClick={() => { st.toggleMenu(); director.transitionTo(i); }}>
              <span className="t-mono">{String(s.number).padStart(2, '0')}</span>
              <span className="menu-scene-title">{s.title}</span>
              <span className="menu-scene-act t-mono">{s.actTitle.split('—')[0].trim()}</span>
            </button>
          ))}
        </div>
        <div className="menu-row">
          <label>Modo<select value={st.auto ? 'auto' : 'manual'} onChange={(e) => { if ((e.target.value === 'auto') !== st.auto) st.toggleAuto(); }}><option value="manual">Manual</option><option value="auto">Cinematográfico automático</option></select></label>
          <label>Velocidade das animações <span className="t-mono">{st.speed.toFixed(2)}×</span><input type="range" min={0.25} max={2} step={0.25} value={st.speed} onChange={(e) => st.setSpeed(Number(e.target.value))} /></label>
          <label>Qualidade gráfica<select value={st.quality} onChange={(e) => st.setQuality(e.target.value as Quality)}>{(Object.keys(QUALITY) as Quality[]).map((q) => <option key={q} value={q}>{QUALITY[q].label}</option>)}</select></label>
        </div>
        <div className="menu-row">
          <button className="menu-btn" onClick={() => st.togglePause()}>{st.paused ? 'Retomar (P)' : 'Pausar (P)'}</button>
          <button className="menu-btn" onClick={() => director.restart()}>Reiniciar cena (R)</button>
          <button className="menu-btn" onClick={() => st.setMuted(!st.muted)}>{st.muted ? 'Ativar som (M)' : 'Silenciar (M)'}</button>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, letterSpacing: '0.1em', color: 'var(--c-white-dim)' }}>Volume da música <span className="t-mono">{st.musicMuted ? 'mudo' : `${Math.round(st.musicVolume * 100)} %`}</span>
            <input type="range" min={0} max={100} step={1} value={Math.round(st.musicVolume * 100)} onChange={(e) => st.setMusicVolume(Number(e.target.value) / 100)} /></label>
          <button className="menu-btn" onClick={() => st.toggleMusicMute()}>{st.musicMuted ? 'Restaurar música (V)' : 'Silenciar música (V)'}</button>
          <button className="menu-btn" onClick={() => st.toggleNotes()}>Notas (N)</button>
          <button className="menu-btn" onClick={() => toggleFullscreen()}>Tela cheia (F)</button>
          <button className="menu-btn" disabled={!hasVideo} onClick={() => setShowVideo(true)} title={hasVideo ? '' : 'Arquivo public/media/videos/monza_lap_full.mp4 ainda não fornecido'}>
            Gameplay integral {hasVideo === false ? '· pendente' : ''}
          </button>
        </div>
        {showVideo && hasVideo && (
          <div className="menu-video"><video src="/media/videos/monza_lap_full.mp4" controls autoPlay style={{ width: '100%' }} /><button className="menu-btn" onClick={() => setShowVideo(false)}>Fechar vídeo</button></div>
        )}
      </div>
    </div>
  );
}

/**
 * Global background-music volume (0–100 %), mute and restore. Lives outside the HUD so it works in every
 * scene (scene 01 included); the soundtrack's gain node is never rebuilt, so the setting holds across scene
 * changes, pauses and transitions without restarting the music. Keys: ↑ / ↓ ±10 %, V mute/restore.
 */
export function MusicVolume() {
  const started = usePresentation((s) => s.started);
  const vol = usePresentation((s) => s.musicVolume);
  const muted = usePresentation((s) => s.musicMuted);
  const setVol = usePresentation((s) => s.setMusicVolume);
  const toggle = usePresentation((s) => s.toggleMusicMute);
  useEffect(() => { soundtrack.setUserVolume(muted ? 0 : vol); }, [vol, muted]);
  if (!started) return null;
  const pct = Math.round(vol * 100);
  const off = muted || pct === 0;
  return (
    <div className="music-vol" title="Volume da música (↑ ↓ · V silencia)">
      <button className="mv-btn" onClick={toggle} aria-label={muted ? 'Restaurar o volume da música' : 'Silenciar a música'}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
          {off ? <path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            : <><path d="M16 8.5a5 5 0 0 1 0 7" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />{pct > 50 && <path d="M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />}</>}
        </svg>
      </button>
      <input className="mv-range" type="range" min={0} max={100} step={1} value={muted ? 0 : pct} aria-label="Volume da música"
        onChange={(e) => setVol(Number(e.target.value) / 100)} onPointerUp={(e) => (e.target as HTMLInputElement).blur()} />
      <span className="mv-pct t-mono">{muted ? 'MUDO' : `${pct}%`}</span>
    </div>
  );
}
