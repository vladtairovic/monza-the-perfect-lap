import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { stage } from '@/core/stage';
import { getAssets } from '@/core/assets';
import { usePresentation } from '@/core/store';
import { SCENES } from '@/core/sceneRegistry';
import { carFrame } from '@/engines/cameras/CameraRig';
import { useStageFrame } from '@/components/scientific/primitives';

export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const sv = (k: string, d = 0) => stage.v[k] ?? d;

// ------------------------------------------------------------------------------------------------
// Overlay: scene header (act · number · title · subtitle), fades in on beat 0 then settles small
/**
 * Scene title. Default: large at the opening, fades after beat `hideAfter`. `pinned`: compact and visible for
 * the whole scene (scenes whose title must stay fixed). `align="right"`: composed on the right edge.
 */
export function SceneHeader({ hideAfter = 1, pinned = false, align = 'left' }: { hideAfter?: number; pinned?: boolean; align?: 'left' | 'right' }) {
  const scene = usePresentation((s) => s.scene);
  const step = usePresentation((s) => s.step);
  const meta = SCENES[scene];
  const state = pinned ? 'pinned' : step < hideAfter ? 'big' : 'small';
  return (
    <div className={`scene-header ${state}${align === 'right' ? ' right' : ''}`}>
      <div className="t-kicker">{meta.actTitle} · {String(meta.number).padStart(2, '0')}</div>
      <div className="t-display sh-title">{meta.title}</div>
      <div className="t-serif sh-sub">{meta.subtitle}</div>
    </div>
  );
}

/** stage-driven opacity for DOM nodes: opacity = stage.v[key] */
export function useStageOpacity(key: string) {
  const ref = useRef<HTMLDivElement>(null!);
  useStageFrame(() => { if (ref.current) { const o = sv(key); ref.current.style.opacity = String(o); ref.current.style.visibility = o > 0.002 ? 'visible' : 'hidden'; } });
  return ref;
}

export function StageText({ k, children, className = '', style }: { k: string; children: ReactNode; className?: string; style?: React.CSSProperties }) {
  const ref = useStageOpacity(k);
  return <div ref={ref} className={className} style={{ opacity: 0, transition: 'none', ...style }}>{children}</div>;
}

// ------------------------------------------------------------------------------------------------
// 3D arrow (force/velocity vectors)
export interface ArrowState { origin: THREE.Vector3; dir: THREE.Vector3; length: number; visible: boolean }
export function Arrow3D({ get, color = '#ff2a1a', radius = 0.035, intensity = 2.2 }: { get: (s: ArrowState) => void; color?: string; radius?: number; intensity?: number }) {
  const g = useRef<THREE.Group>(null!);
  const shaft = useRef<THREE.Mesh>(null!);
  const head = useRef<THREE.Mesh>(null!);
  const st = useMemo<ArrowState>(() => ({ origin: new THREE.Vector3(), dir: new THREE.Vector3(0, 1, 0), length: 1, visible: false }), []);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), toneMapped: false, transparent: true, depthTest: false }), [color, intensity]);
  const q = useMemo(() => new THREE.Quaternion(), []);
  useFrame(() => {
    get(st);
    g.current.visible = st.visible && st.length > 1e-3;
    if (!g.current.visible) return;
    g.current.position.copy(st.origin);
    q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), st.dir.clone().normalize());
    g.current.quaternion.copy(q);
    const headLen = Math.min(st.length * 0.35, radius * 7);
    shaft.current.scale.set(1, Math.max(1e-3, st.length - headLen), 1);
    shaft.current.position.y = (st.length - headLen) / 2;
    head.current.position.y = st.length - headLen / 2;
    head.current.scale.set(1, headLen / (radius * 7), 1);
  });
  return (
    <group ref={g} renderOrder={10}>
      <mesh ref={shaft} material={mat} renderOrder={10}><cylinderGeometry args={[radius, radius, 1, 10]} /></mesh>
      <mesh ref={head} material={mat} renderOrder={10}><coneGeometry args={[radius * 2.6, radius * 7, 16]} /></mesh>
    </group>
  );
}

// ------------------------------------------------------------------------------------------------
// 3D-anchored label
// Screen rectangles of the visible overlay boxes (panels, text plates, callouts), computed once per frame.
// A 3-D label that would land behind one of them fades out instead of being covered.
const PANEL_SEL = '.scene-overlay .glass, .scene-overlay .textbox, .scene-overlay .callout, .hud-top';
let panelCache: { key: number; rects: DOMRect[] } = { key: -1, rects: [] };
function panelRects(key: number) {
  if (panelCache.key === key) return panelCache.rects;
  const rects: DOMRect[] = [];
  document.querySelectorAll<HTMLElement>(PANEL_SEL).forEach((el) => {
    let o = 1;
    for (let e: HTMLElement | null = el; e && !e.classList.contains('scene-overlay'); e = e.parentElement) {
      const s = e.style; if (s.visibility === 'hidden' || s.display === 'none') { o = 0; break; }
      if (s.opacity !== '') o *= parseFloat(s.opacity);
    }
    if (o > 0.05) rects.push(el.getBoundingClientRect());
  });
  panelCache = { key, rects };
  return rects;
}
const overlaps = (a: DOMRect, b: DOMRect, m = 6) => a.left < b.right + m && a.right > b.left - m && a.top < b.bottom + m && a.bottom > b.top - m;
// labels already placed this frame (in mount order): a later label that would overlap one of them is slid
// vertically to the nearest free position instead of stacking on top of it
let placed: { key: number; rects: DOMRect[] } = { key: -1, rects: [] };
const placedRects = (key: number) => { if (placed.key !== key) placed = { key, rects: [] }; return placed.rects; };
const shifted = (r: DOMRect, dy: number) => new DOMRect(r.x, r.y + dy, r.width, r.height);

export function Label3D({ get, k, children, className = 'label3d' }: { get: (out: THREE.Vector3) => void; k: string; children: ReactNode; className?: string }) {
  const g = useRef<THREE.Group>(null!);
  const div = useRef<HTMLDivElement>(null!);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const clear = useRef(1);
  const shift = useRef(0);
  useFrame((state) => {
    get(tmp); g.current.position.copy(tmp);
    if (!div.current) return;
    const o = sv(k);
    if (o > 0.002) {
      const key = state.clock.elapsedTime;
      const cur = div.current.getBoundingClientRect();
      if (cur.width > 0) {
        const base = shifted(cur, -shift.current); // rect without the current slide
        const others = placedRects(key); const step = base.height + 6;
        let want = 0;
        for (const dy of [0, step, -step, 2 * step, -2 * step, 3 * step]) { if (!others.some((p) => overlaps(shifted(base, dy), p, 3))) { want = dy; break; } }
        shift.current += (want - shift.current) * 0.35;
        if (Math.abs(want - shift.current) < 0.5) shift.current = want;
        div.current.style.translate = `0 ${shift.current.toFixed(1)}px`; // individual transform: no layout change (Html centring stays put)
        const r = shifted(base, want);
        others.push(r);
        const hidden = panelRects(key).some((p) => overlaps(r, p));
        clear.current += ((hidden ? 0 : 1) - clear.current) * 0.3;
      }
    }
    const v = o * clear.current;
    div.current.style.opacity = String(v); div.current.style.display = o > 0.002 ? 'block' : 'none';
    div.current.style.visibility = v > 0.01 ? 'visible' : 'hidden';
  });
  return (
    <group ref={g}>
      <Html center zIndexRange={[9, 0]} style={{ pointerEvents: 'none' }}>
        <div ref={div} className={className} style={{ opacity: 0 }}>{children}</div>
      </Html>
    </group>
  );
}

// ------------------------------------------------------------------------------------------------
// Racing-line ribbon on the real asphalt
export const ribbonUniforms = {
  uTime: { value: 0 }, uOpacity: { value: 0 }, uFrom: { value: 0 }, uTo: { value: 1e5 }, uMode: { value: 0 }, uHead: { value: -1 }, uWidth: { value: 1 },
  /** arc-length origin of uFrom/uTo/uHead (m): a lap can start anywhere (e.g. the painted start/finish line); 0 = s */
  uShift: { value: 0 }, uLen: { value: 1e9 },
};
/** `shift`: ribbon arc-length origin (m); uFrom/uTo/uHead are measured from it, wrapping round the lap */
export function TrackRibbon({ width = 2.2, lift = 0.07, shift = 0 }: { width?: number; lift?: number; shift?: number }) {
  const { line, profile } = getAssets();
  const geo = useMemo(() => {
    const d = line.data; const n = line.n;
    const pos: number[] = []; const aS: number[] = []; const aV: number[] = []; const aA: number[] = []; const aSide: number[] = []; const idx: number[] = [];
    const vMax = profile ? Math.max(...profile.src.v) : 90, vMin = profile ? Math.min(...profile.src.v) : 20;
    for (let i = 0; i <= n; i++) {
      const k = i % n; const h = d.heading[k]; const lx = Math.cos(h), lz = -Math.sin(h);
      const v = profile ? profile.speedAtS(d.s[k]) : 50;
      const ax = profile?.src.ax?.[k] ?? 0;
      for (const side of [1, -1]) {
        pos.push(d.x[k] + lx * width / 2 * side, d.y[k] + lift, d.z[k] + lz * width / 2 * side);
        aS.push(i * line.ds); aV.push((v - vMin) / (vMax - vMin)); aA.push(THREE.MathUtils.clamp(ax / 40, -1, 1)); aSide.push(side);
      }
    }
    for (let i = 0; i < n; i++) { const a = i * 2, b = (i + 1) * 2; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aS', new THREE.Float32BufferAttribute(aS, 1));
    g.setAttribute('aV', new THREE.Float32BufferAttribute(aV, 1));
    g.setAttribute('aA', new THREE.Float32BufferAttribute(aA, 1));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(aSide, 1));
    g.setIndex(idx); g.computeBoundingSphere();
    return g;
  }, [line, profile, width, lift]);
  const mat = useMemo(() => withLogDepth(new THREE.ShaderMaterial({
    uniforms: ribbonUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
    vertexShader: `attribute float aS; attribute float aV; attribute float aA; attribute float aSide; varying float vS0; varying float vV; varying float vA; varying float vSide;
      void main(){ vS0 = aS; vV = aV; vA = aA; vSide = aSide; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uTime; uniform float uOpacity; uniform float uFrom; uniform float uTo; uniform float uMode; uniform float uHead; uniform float uShift; uniform float uLen;
      varying float vS0; varying float vV; varying float vA; varying float vSide;
      void main(){
        float vS = vS0 - uShift; if (vS < 0.0) vS += uLen; // per fragment: no seam at the new origin
        if (vS < uFrom || vS > uTo) discard;
        float edge = smoothstep(1.0, 0.55, abs(vSide));
        vec3 c = vec3(1.0, 0.165, 0.10);
        // speed: slow = warm white → scarlet → fast = deep crimson (single hue)
        if (uMode > 0.5 && uMode < 1.5) c = mix(mix(vec3(1.0, 0.86, 0.80), vec3(1.0, 0.165, 0.10), smoothstep(0.0, 0.5, vV)), vec3(0.42, 0.05, 0.04), smoothstep(0.5, 1.0, vV));
        if (uMode > 1.5) c = vA < -0.15 ? vec3(1.0, 0.15, 0.24) : (vA > 0.08 ? vec3(0.24, 0.86, 0.52) : vec3(0.64, 0.6, 0.58));
        float head = uHead >= 0.0 ? exp(-abs(vS - uHead) / 6.0) : 0.0;
        float tail = smoothstep(uFrom, uFrom + 40.0, vS) * (1.0 - smoothstep(uTo - 30.0, uTo, vS) * step(uTo, 1e4));
        float dash = 0.75 + 0.25 * sin(vS * 0.8 - uTime * 6.0);
        gl_FragColor = vec4(c * (0.55 * dash * tail + head * 2.5) * (0.35 + edge) * uOpacity, 1.0);
      }`,
  })), []);
  useFrame((s) => { ribbonUniforms.uTime.value = s.clock.elapsedTime; ribbonUniforms.uShift.value = shift; ribbonUniforms.uLen.value = line.n * line.ds; });
  return <mesh geometry={geo} material={mat} renderOrder={5} frustumCulled={false} />;
}

// ------------------------------------------------------------------------------------------------
// Illustrative airflow around the car (area-preserving deflection around an ellipsoid; NOT CFD)
export function Streamlines({ count = 64 }: { count?: number }) {
  const group = useRef<THREE.Group>(null!);
  const mat = useMemo(() => withLogDepth(new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uSpeed: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uTime; uniform float uOpacity; uniform float uSpeed; varying vec2 vUv;
      void main(){ float t = fract(vUv.x * 6.0 - uTime * 0.6 * uSpeed); float dash = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.25, 0.6, t));
        float fade = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.85, 1.0, vUv.x));
        gl_FragColor = vec4(vec3(1.0, 0.70, 0.66) * (0.15 + dash * 1.6) * fade * uOpacity, 1.0); }`,
  })), []);
  const tubes = useMemo(() => {
    const a = new THREE.Vector3(1.05, 0.62, 2.95); const c = new THREE.Vector3(0, 0.5, 0);
    const out: THREE.TubeGeometry[] = [];
    const rnd = (n: number) => { const x = Math.sin(n * 91.7) * 43758.5453; return x - Math.floor(x); };
    for (let k = 0; k < count; k++) {
      const x0 = (rnd(k) - 0.5) * 3.2, y0 = 0.06 + rnd(k + 33) * 1.6;
      const pts: THREE.Vector3[] = [];
      for (let t = 0; t <= 90; t++) {
        const z = 7 - (t / 90) * 16;
        const qx = x0 / a.x, qy = (y0 - c.y) / a.y, qz = z / a.z;
        const rho = Math.max(1e-3, Math.hypot(qx, qy));
        const rb2 = Math.max(0, 1 - qz * qz);
        const rhoN = Math.sqrt(rho * rho + rb2);
        let x = qx * (rhoN / rho) * a.x, y = c.y + qy * (rhoN / rho) * a.y;
        if (z < -2.4 && z > -3.6 && y0 > 0.8) y += 0.25 * Math.sin(((z + 2.4) / -1.2) * Math.PI); // rear-wing upwash
        if (z < -3) { const w = (-3 - z) / 5; x += Math.sin(z * 3 + k) * 0.06 * w; y += Math.cos(z * 2.3 + k) * 0.05 * w; }
        pts.push(new THREE.Vector3(x, Math.max(0.03, y), z));
      }
      out.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 90, 0.0055, 4, false));
    }
    return out;
  }, [count]);
  useEffect(() => () => tubes.forEach((t) => t.dispose()), [tubes]);
  useFrame((s) => {
    mat.uniforms.uTime.value = s.clock.elapsedTime;
    mat.uniforms.uOpacity.value = sv('flow');
    mat.uniforms.uSpeed.value = sv('flowSpeed', 1);
    group.current.visible = sv('flow') > 0.001;
    group.current.position.copy(carFrame.position); group.current.quaternion.copy(carFrame.quaternion); group.current.scale.setScalar(carFrame.scale);
  });
  return <group ref={group}>{tubes.map((g, i) => <mesh key={i} geometry={g} material={mat} renderOrder={4} />)}</group>;
}
