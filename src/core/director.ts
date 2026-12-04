import { gsap } from 'gsap';
import { stage, resetStage } from './stage';
import { usePresentation, directorBus } from './store';
import { SCENES } from './sceneRegistry';
import { getAssets } from './assets';
import { cameraRig } from '@/engines/cameras/CameraRig';
import { audio } from '@/engines/audio';
import { setActiveProfile } from '@/engines/vehicle/motion';
import { soundtrack } from '@/engines/audio/soundtrack';
import { sampledEngine } from '@/engines/audio/sampledEngine';
import type { SceneContext, SceneImpl } from '@/scenes/types';

/**
 * Cinematic Director — coordinates camera, vehicle, worlds, effects, audio and overlays through one
 * GSAP timeline per scene. Determinism: every build starts from `resetStage()` + camera reset, and
 * all tweens are created from scratch, so restart / back-navigation always reproduce the same state.
 * Beats: the timeline pauses at each beat label; Space resumes (or auto mode resumes after a hold).
 */
/** stage.v keys read with a default other than 0 (sv('wing', 0.5), sv('flowSpeed', 1), v('bay', 1), speedVisual ?? 1) */
const NONZERO_DEFAULT_KEYS = new Set(['wing', 'flowSpeed', 'bay', 'speedVisual']);

class Director {
  tl: gsap.core.Timeline | null = null;
  impl: SceneImpl | null = null;
  private beatTimes: number[] = [];
  private autoTimer: ReturnType<typeof setTimeout> | null = null;
  private transitioning = false;
  private fadeTween: gsap.core.Tween | null = null;

  constructor() {
    directorBus.onAdvance = () => this.advance();
    usePresentation.subscribe((s, prev) => {
      if (s.paused !== prev.paused) this.applyPause(s.paused);
      if (s.speed !== prev.speed) gsap.globalTimeline.timeScale(s.speed);
      if (s.auto !== prev.auto && s.auto && this.tl && this.tl.progress() >= 1 && !s.paused) this.onSceneEnd();
      if (s.muted !== prev.muted) audio.setMuted(s.muted);
    });
  }

  /** Builds and starts the timeline for the current scene. Called by SceneHost after mount. */
  build(sceneIndex: number, impl: SceneImpl) {
    this.dispose();
    const meta = SCENES[sceneIndex];
    const assets = getAssets();
    resetStage();
    setActiveProfile(null);
    cameraRig.reset();
    assets.car.resetDynamics();
    // no sound may leak from the previous scene: scenes restart what they need
    audio.engine.stop(0.5); sampledEngine.stop(0.5); audio.wind(0); audio.tyres(0); audio.kerb(false); audio.setPlaybackRate(1);
    stage.worlds[meta.world] = 1;
    this.impl = impl;

    const tl = gsap.timeline({ paused: true });
    this.tl = tl;
    // GSAP cannot tween a property that does not exist yet: it warns "Invalid property" and jumps straight to
    // the end value. stage.v starts empty in every scene and its keys read as 0 when absent (sv/iv default 0),
    // so a missing key starts at 0 here and `tl.to(st.v, { k: 1, duration })` really fades instead of popping.
    // Keys read with another default are left untouched.
    const to = tl.to.bind(tl);
    tl.to = ((targets: gsap.TweenTarget, vars: gsap.TweenVars, position?: gsap.Position) => {
      if (targets === stage.v) {
        for (const k of Object.keys(vars)) if (!(k in stage.v) && !NONZERO_DEFAULT_KEYS.has(k) && typeof vars[k] === 'number') stage.v[k] = 0;
      }
      return to(targets, vars, position);
    }) as typeof tl.to;
    const beatLabels: string[] = [];
    const ctx: SceneContext = {
      meta, tl, stage, cam: cameraRig, assets,
      beat: (i, at) => { const label = `b${i}`; tl.addLabel(label, at ?? tl.duration()); beatLabels[i] = label; },
      shot: (shot, o) => {
        const at = o.at ?? tl.duration();
        tl.call(() => { if (o.blend && o.blend > 0) cameraRig.blendTo(shot); else cameraRig.cut(shot); }, undefined, at);
        tl.fromTo(cameraRig, { u: 0 }, { u: 1, duration: o.duration, ease: o.ease ?? 'none', immediateRender: false }, at);
        if (o.blend && o.blend > 0) tl.fromTo(cameraRig, { blend: 0 }, { blend: 1, duration: o.blend, ease: 'none', immediateRender: false }, at);
      },
      call: (fn, at) => { tl.call(fn, undefined, at ?? tl.duration()); },
    };
    if ((impl.intro ?? 'fade') === 'fade') tl.fromTo(stage.fx, { fade: 1 }, { fade: 0, duration: 0.9, ease: 'power2.out' }, 0);
    else stage.fx.fade = 0;
    impl.build(ctx);

    // Continuous playback: beats are only internal markers (overlays react to the current beat);
    // the timeline never pauses inside a scene. Changing scene is always manual (arrow keys / menu).
    this.beatTimes = beatLabels.map((l) => tl.labels[l] ?? 0);
    beatLabels.forEach((label, i) => { if (i > 0) tl.call(() => usePresentation.getState().setStep(i), undefined, label); });
    tl.eventCallback('onComplete', () => this.onSceneEnd());
    usePresentation.getState().setStep(0);
    usePresentation.getState().setBusy(true);
    audio.setMusicStage(0, 0.5); // the procedural score is replaced by the soundtrack
    soundtrack.enterScene(sceneIndex);
    soundtrack.setSceneGate(1, 0.8); // a scene that silenced the music (scene 13's videos) gives it back to the next one
    audio.duck(0);
    if (usePresentation.getState().paused) usePresentation.getState().setPaused(false);
    gsap.globalTimeline.timeScale(usePresentation.getState().speed);
    tl.play(0);
  }

  private onSceneEnd() {
    const st = usePresentation.getState();
    st.setBusy(false);
    if (st.auto) {
      if (this.autoTimer) clearTimeout(this.autoTimer);
      this.autoTimer = setTimeout(() => { const s = usePresentation.getState(); if (s.auto && !s.paused) this.transitionTo(s.scene + 1); }, 2500 / st.speed);
    }
  }

  /** scene progress 0..1 (HUD) */
  progress() { return this.tl ? this.tl.progress() : 0; }

  /** Space: pause / resume (scenes are continuous; arrows change scene). */
  advance() {
    if (!this.tl || this.transitioning) return;
    usePresentation.getState().togglePause();
  }

  /** Fade through black, then switch scene (the new scene fades in from black). */
  transitionTo(index: number) {
    if (index < 0 || index >= SCENES.length || this.transitioning) return;
    this.transitioning = true;
    this.fadeTween?.kill();
    this.fadeTween = gsap.to(stage.fx, {
      fade: 1, duration: 0.45, ease: 'power2.in',
      onComplete: () => { this.transitioning = false; usePresentation.getState().goto(index); },
    });
  }

  restart() { this.transitionToSame(); }
  private transitionToSame() {
    if (this.transitioning) return;
    this.transitioning = true;
    this.fadeTween = gsap.to(stage.fx, { fade: 1, duration: 0.3, onComplete: () => { this.transitioning = false; usePresentation.getState().restart(); } });
  }

  private applyPause(p: boolean) {
    if (!this.tl) return;
    if (p) { gsap.globalTimeline.pause(); if (this.autoTimer) clearTimeout(this.autoTimer); audio.setPlaybackRate(1); sampledEngine.setPaused(true); }
    else { gsap.globalTimeline.resume(); sampledEngine.setPaused(false); }
    soundtrack.setPaused(p);
  }

  onKey(key: string) { return this.impl?.onKey?.(key) ?? false; }

  dispose() {
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.tl?.kill(); this.tl = null; this.impl = null;
    gsap.killTweensOf(cameraRig);
  }
}

export const director = new Director();
