"""Setup optimisation a* = argmin_{a in [0,1]^2} Tbar(a).

1. global exploration: Tbar on a regular grid (default 21 x 21) evaluated in batches;
2. local refinement: Nelder-Mead (scipy) from the best grid node, iterates clipped to the box;
3. verification: finite-difference Hessian at a* (positive definite => strict local minimum).

The grid + local search gives evidence, not a proof, of a global minimum on the box.
"""
from __future__ import annotations

import math

import numpy as np
from scipy.optimize import minimize

from .integrals import gauss_legendre, iterate, lap_times_chunked
from .lapsim import make_batch
from .params import Vehicle, aero


class TbarEvaluator:
    """Tbar(w_f, w_r) with a fixed tensor Gauss-Legendre rule on (mu, p)."""

    def __init__(self, track, veh: Vehicle, mu_range, p_range, n_mu=8, n_p=8):
        self.track, self.veh = track, veh
        self.mu, self.wmu = gauss_legendre(n_mu, *mu_range)
        self.p, self.wp = gauss_legendre(n_p, *p_range)
        self.dmu, self.dp = mu_range[1] - mu_range[0], p_range[1] - p_range[0]
        self.n_mu, self.n_p = n_mu, n_p
        self.evaluations = 0
        self.history: list[tuple[float, float, float]] = []

    def many(self, wf, wr) -> np.ndarray:
        wf = np.atleast_1d(np.asarray(wf, dtype=float))
        wr = np.atleast_1d(np.asarray(wr, dtype=float))
        MU, PP = np.meshgrid(self.mu, self.p, indexing="ij")
        WF = np.repeat(wf, MU.size)
        WR = np.repeat(wr, MU.size)
        b = make_batch(WF, WR, np.tile(MU.ravel(), wf.size), np.tile(PP.ravel(), wf.size), self.veh)
        T = lap_times_chunked(self.track, b, self.veh).reshape(wf.size, self.n_mu, self.n_p)
        self.evaluations += wf.size
        return np.array([iterate(T[k], self.wmu, self.wp, self.dmu, self.dp)["Tbar"] for k in range(wf.size)])

    def __call__(self, x) -> float:
        wf, wr = float(np.clip(x[0], 0, 1)), float(np.clip(x[1], 0, 1))
        val = float(self.many([wf], [wr])[0])
        self.history.append((wf, wr, val))
        return val


def nominal_surface(track, veh, wf_vals, wr_vals) -> np.ndarray:
    """T(a; mu = p = 1) on the grid (comparison: optimum of the nominal lap vs of the expectation)."""
    WF, WR = np.meshgrid(wf_vals, wr_vals, indexing="ij")
    b = make_batch(WF.ravel(), WR.ravel(), 1.0, 1.0, veh)
    return lap_times_chunked(track, b, veh).reshape(WF.shape)


def grid_search(f: TbarEvaluator, n: int = 21):
    w = np.linspace(0.0, 1.0, n)
    WF, WR = np.meshgrid(w, w, indexing="ij")
    Z = f.many(WF.ravel(), WR.ravel()).reshape(n, n)  # Z[i][j] <-> (wf_i, wr_j)
    i, j = np.unravel_index(int(np.argmin(Z)), Z.shape)
    return w, Z, (int(i), int(j))


def nelder_mead(f, x0, step=0.05, xatol=1e-4, fatol=1e-6, maxiter=300):
    """scipy Nelder-Mead with box bounds; returns result and the best-vertex path (for animation)."""
    x0 = np.asarray(x0, dtype=float)
    simplex = np.array([x0, x0 + [step, 0.0], x0 + [0.0, step]])
    simplex = np.clip(simplex, 0.0, 1.0)
    if np.allclose(simplex[1], simplex[0]):
        simplex[1] = x0 - [step, 0.0]
    if np.allclose(simplex[2], simplex[0]):
        simplex[2] = x0 - [0.0, step]
    path = [x0.tolist()]

    def cb(xk, *_):
        path.append(np.clip(xk, 0, 1).tolist())

    res = minimize(f, x0, method="Nelder-Mead", bounds=[(0.0, 1.0), (0.0, 1.0)], callback=cb,
                   options={"xatol": xatol, "fatol": fatol, "maxiter": maxiter, "initial_simplex": simplex})
    return res, path


def golden_section(f1d, a: float, b: float, tol: float = 1e-6, maxiter: int = 200):
    """Golden-section search for a unimodal function on [a, b]."""
    r = (math.sqrt(5.0) - 1.0) / 2.0
    c, d = b - r * (b - a), a + r * (b - a)
    fc, fd = f1d(c), f1d(d)
    it = 0
    while abs(b - a) > tol and it < maxiter:
        if fc < fd:
            b, d, fd = d, c, fc
            c = b - r * (b - a)
            fc = f1d(c)
        else:
            a, c, fc = c, d, fd
            d = a + r * (b - a)
            fd = f1d(d)
        it += 1
    x = 0.5 * (a + b)
    return x, f1d(x), it


def hessian_fd(f, x, h=0.02):
    """Central finite-difference Hessian of f at x (2 x 2)."""
    x = np.asarray(x, dtype=float)
    hx = np.array([h, 0.0])
    hy = np.array([0.0, h])
    f0 = f(x)
    fxx = (f(x + hx) - 2 * f0 + f(x - hx)) / h ** 2
    fyy = (f(x + hy) - 2 * f0 + f(x - hy)) / h ** 2
    fxy = (f(x + hx + hy) - f(x + hx - hy) - f(x - hx + hy) + f(x - hx - hy)) / (4 * h ** 2)
    H = np.array([[fxx, fxy], [fxy, fyy]])
    return H, np.linalg.eigvalsh(H)


def balanced_wf(wr, veh: Vehicle) -> float:
    """w_f that gives beta = beta0 for a given w_r (solves the linear balance equation)."""
    num = (veh.beta0 - veh.frontShare0) * veh.CLA0 + veh.beta0 * (veh.lambdaR * wr + veh.dCLA)
    return float(num / (veh.lambdaF * (1.0 - veh.beta0)))


def describe_setup(wf, wr, veh: Vehicle) -> dict:
    cla, cda, beta, fb = (float(x) for x in aero(wf, wr, veh))
    return {"wf": float(wf), "wr": float(wr), "CLA": cla, "CDA": cda, "LD": cla / cda, "beta": beta,
            "balanceFactor": fb}
