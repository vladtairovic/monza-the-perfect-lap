// Optimisation helpers (mirror of science/monza/optimize.py): grid search, Nelder-Mead in the box
// [0,1]^2, golden-section search, finite-difference Hessian. Pure functions on f(x) -> number.

export type Objective = (x: [number, number]) => number;

const clip01 = (x: number): number => Math.min(Math.max(x, 0), 1);

export interface GridResult {
  w: number[];
  /** Z[i][j] = f(w[i], w[j]) */
  Z: number[][];
  best: { i: number; j: number; x: [number, number]; f: number };
}

export function gridSearch(f: Objective, n = 21): GridResult {
  const w = Array.from({ length: n }, (_, k) => k / (n - 1));
  const Z = w.map((a) => w.map((b) => f([a, b])));
  let best = { i: 0, j: 0, x: [w[0], w[0]] as [number, number], f: Z[0][0] };
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) if (Z[i][j] < best.f) best = { i, j, x: [w[i], w[j]], f: Z[i][j] };
  return { w, Z, best };
}

export interface NelderMeadResult {
  x: [number, number];
  f: number;
  iterations: number;
  evaluations: number;
  path: [number, number][];
}

/** Nelder-Mead (reflection 1, expansion 2, contraction 0.5, shrink 0.5) with points projected onto [0,1]^2. */
export function nelderMead(
  f: Objective,
  x0: [number, number],
  { step = 0.05, xatol = 1e-4, fatol = 1e-6, maxIter = 300 } = {},
): NelderMeadResult {
  let evals = 0;
  const F = (x: [number, number]): number => {
    evals++;
    return f([clip01(x[0]), clip01(x[1])]);
  };
  const pt = (x: number[]): [number, number] => [clip01(x[0]), clip01(x[1])];
  let simplex: { x: [number, number]; f: number }[] = [
    pt(x0),
    pt([x0[0] + step, x0[1]]),
    pt([x0[0], x0[1] + step]),
  ].map((x) => ({ x, f: F(x) }));
  const path: [number, number][] = [pt(x0)];
  let it = 0;
  for (it = 1; it <= maxIter; it++) {
    simplex.sort((a, b) => a.f - b.f);
    const [b, g, w] = simplex;
    const dx = Math.max(...simplex.map((s) => Math.max(Math.abs(s.x[0] - b.x[0]), Math.abs(s.x[1] - b.x[1]))));
    const df = Math.max(...simplex.map((s) => Math.abs(s.f - b.f)));
    if (dx <= xatol && df <= fatol) break;
    const c: [number, number] = [(b.x[0] + g.x[0]) / 2, (b.x[1] + g.x[1]) / 2];
    const at = (t: number): [number, number] => pt([c[0] + t * (w.x[0] - c[0]), c[1] + t * (w.x[1] - c[1])]);
    const xr = at(-1);
    const fr = F(xr);
    if (fr < b.f) {
      const xe = at(-2);
      const fe = F(xe);
      simplex[2] = fe < fr ? { x: xe, f: fe } : { x: xr, f: fr };
    } else if (fr < g.f) {
      simplex[2] = { x: xr, f: fr };
    } else {
      const xc = fr < w.f ? at(-0.5) : at(0.5);
      const fc = F(xc);
      if (fc < Math.min(fr, w.f)) simplex[2] = { x: xc, f: fc };
      else
        simplex = simplex.map((s, k) =>
          k === 0 ? s : (() => { const x = pt([b.x[0] + 0.5 * (s.x[0] - b.x[0]), b.x[1] + 0.5 * (s.x[1] - b.x[1])]); return { x, f: F(x) }; })(),
        );
    }
    simplex.sort((a, b2) => a.f - b2.f);
    path.push(simplex[0].x);
  }
  simplex.sort((a, b) => a.f - b.f);
  return { x: simplex[0].x, f: simplex[0].f, iterations: Math.min(it, maxIter), evaluations: evals, path };
}

/** Golden-section search of a unimodal function on [a, b]. */
export function goldenSection(f: (x: number) => number, a: number, b: number, tol = 1e-6, maxIter = 200): { x: number; f: number } {
  const r = (Math.sqrt(5) - 1) / 2;
  let c = b - r * (b - a);
  let d = a + r * (b - a);
  let fc = f(c);
  let fd = f(d);
  for (let k = 0; k < maxIter && Math.abs(b - a) > tol; k++) {
    if (fc < fd) {
      b = d; d = c; fd = fc; c = b - r * (b - a); fc = f(c);
    } else {
      a = c; c = d; fc = fd; d = a + r * (b - a); fd = f(d);
    }
  }
  const x = 0.5 * (a + b);
  return { x, f: f(x) };
}

/** Central finite-difference Hessian (2 x 2) and its eigenvalues. */
export function hessianFD(f: Objective, x: [number, number], h = 0.02): { H: [[number, number], [number, number]]; eigenvalues: [number, number] } {
  const at = (dx: number, dy: number): number => f([x[0] + dx, x[1] + dy]);
  const f0 = at(0, 0);
  const fxx = (at(h, 0) - 2 * f0 + at(-h, 0)) / (h * h);
  const fyy = (at(0, h) - 2 * f0 + at(0, -h)) / (h * h);
  const fxy = (at(h, h) - at(h, -h) - at(-h, h) + at(-h, -h)) / (4 * h * h);
  const tr = fxx + fyy;
  const det = fxx * fyy - fxy * fxy;
  const disc = Math.sqrt(Math.max(tr * tr / 4 - det, 0));
  return { H: [[fxx, fxy], [fxy, fyy]], eigenvalues: [tr / 2 - disc, tr / 2 + disc] };
}
