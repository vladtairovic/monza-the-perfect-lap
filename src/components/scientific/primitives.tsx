import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { usePresentation } from '@/core/store';

/** rAF loop for DOM read-outs that follow animated stage values without React re-renders. */
export function useStageFrame(cb: (time: number) => void) {
  const ref = useRef(cb); ref.current = cb;
  useEffect(() => {
    let id = 0; const loop = (t: number) => { ref.current(t / 1000); id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop); return () => cancelAnimationFrame(id);
  }, []);
}

/** current beat of the active scene */
export const useStep = () => usePresentation((s) => s.step);

/** KaTeX equation (display mode). */
export function Eq({ tex, className = '', style, display = true }: { tex: string; className?: string; style?: CSSProperties; display?: boolean }) {
  const html = useMemo(() => katex.renderToString(tex, { displayMode: display, throwOnError: false, trust: true, strict: false }), [tex, display]);
  const ref = useRef<HTMLDivElement>(null);
  // fit-to-box: an equation wider than the box it lives in is scaled down (never up) until it fits, so no
  // formula can spill out of its panel at any resolution
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const base = style?.fontSize === undefined ? '' : typeof style.fontSize === 'number' ? `${style.fontSize}px` : style.fontSize;
    const fit = () => {
      el.style.fontSize = base;
      const cw = el.clientWidth, sw = el.scrollWidth;
      if (cw > 0 && sw > cw + 1) { const fs = parseFloat(getComputedStyle(el).fontSize); el.style.fontSize = `${Math.max(fs * (cw / sw) * 0.97, fs * 0.45)}px`; }
    };
    fit();
    const ro = new ResizeObserver(fit); ro.observe(el.parentElement ?? el);
    return () => ro.disconnect();
  }, [html, style?.fontSize]);
  return <div ref={ref} className={`eq ${className}`} style={style} dangerouslySetInnerHTML={{ __html: html }} />;
}

export type Provenance = 'model' | 'hypothesis' | 'calibrated' | 'measured' | 'pending' | 'illustrative';
const LABEL: Record<Provenance, string> = { model: 'Modelo', hypothesis: 'Hipótese', calibrated: 'Calibrado', measured: 'Medido', pending: 'Pendente', illustrative: 'Ilustrativo' };

/** Every number on screen declares where it comes from. */
export function Badge({ kind, children }: { kind: Provenance; children?: ReactNode }) {
  return <span className={`badge ${kind === 'illustrative' ? 'hypothesis' : kind}`}>{children ?? LABEL[kind]}</span>;
}

/** Fades content in when `on` becomes true (CSS transition). */
export function Reveal({ on, delay = 0, children, className = '', style }: { on: boolean; delay?: number; children: ReactNode; className?: string; style?: CSSProperties }) {
  return <div className={`fade ${on ? 'shown' : 'hidden'} ${className}`} style={{ transitionDelay: on ? `${delay}s` : '0s', ...style }}>{children}</div>;
}

/** Minimal SVG line plot with an animated "progress" cursor and filled area up to it. */
export function LinePlot({ xs, ys, width = 560, height = 170, progress, color = '#ff2a1a', fill = 'rgba(255,42,26,0.16)', xLabel, yLabel, yMin, yMax, marks = [] }:
  { xs: number[]; ys: number[]; width?: number; height?: number; progress?: number; color?: string; fill?: string; xLabel?: string; yLabel?: string; yMin?: number; yMax?: number; marks?: { x: number; label: string }[] }) {
  const pad = { l: 46, r: 10, t: 10, b: 26 };
  const x0 = xs[0], x1 = xs[xs.length - 1];
  const lo = yMin ?? Math.min(...ys), hi = yMax ?? Math.max(...ys);
  const X = (x: number) => pad.l + ((x - x0) / (x1 - x0)) * (width - pad.l - pad.r);
  const Y = (y: number) => pad.t + (1 - (y - lo) / (hi - lo)) * (height - pad.t - pad.b);
  const step = Math.max(1, Math.floor(xs.length / 600));
  let d = ''; for (let i = 0; i < xs.length; i += step) d += `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(ys[i]).toFixed(1)}`;
  const pIdx = progress === undefined ? xs.length - 1 : Math.max(0, Math.min(xs.length - 1, Math.round(progress * (xs.length - 1))));
  let area = `M${X(xs[0])},${Y(lo)}`; for (let i = 0; i <= pIdx; i += step) area += `L${X(xs[i]).toFixed(1)},${Y(ys[i]).toFixed(1)}`; area += `L${X(xs[pIdx])},${Y(lo)}Z`;
  const ticks = 4;
  return (
    <svg width={width} height={height} className="t-mono" style={{ overflow: 'visible' }}>
      {Array.from({ length: ticks + 1 }, (_, k) => { const y = lo + ((hi - lo) * k) / ticks; return <g key={k}><line x1={pad.l} x2={width - pad.r} y1={Y(y)} y2={Y(y)} stroke="rgba(234,244,255,0.07)" /><text x={pad.l - 6} y={Y(y) + 3} fill="rgba(234,244,255,0.45)" fontSize="9" textAnchor="end">{y.toPrecision(3)}</text></g>; })}
      <path d={area} fill={fill} />
      <path d={d} fill="none" stroke={color} strokeWidth={1.4} />
      {marks.map((m) => <g key={m.label}><line x1={X(m.x)} x2={X(m.x)} y1={pad.t} y2={height - pad.b} stroke="rgba(198,167,106,0.35)" strokeDasharray="2 3" /><text x={X(m.x) + 3} y={pad.t + 9} fill="rgba(198,167,106,0.8)" fontSize="8.5">{m.label}</text></g>)}
      {progress !== undefined && <line x1={X(xs[pIdx])} x2={X(xs[pIdx])} y1={pad.t} y2={height - pad.b} stroke="#eaf4ff" strokeWidth={1} />}
      {xLabel && <text x={width - pad.r} y={height - 6} fill="rgba(234,244,255,0.55)" fontSize="9.5" textAnchor="end">{xLabel}</text>}
      {yLabel && <text x={4} y={pad.t + 2} fill="rgba(234,244,255,0.55)" fontSize="9.5">{yLabel}</text>}
    </svg>
  );
}

/** formatted lap time m:ss.mmm */
export function fmtLap(t: number) { if (!Number.isFinite(t)) return '—'; const m = Math.floor(t / 60); const s = t - m * 60; return `${m}:${s.toFixed(3).padStart(6, '0').replace('.', ',')}`; } // pt-BR: m:ss,mmm
export const fmt = (x: number, d = 2) => (Number.isFinite(x) ? x.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
