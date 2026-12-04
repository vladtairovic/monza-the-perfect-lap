"""Normalised triple integral of the lap time over (s, mu, p).

  Tbar(a) = 1/(dmu dp) * iiint_D 1/v(s, mu, p; a) ds dmu dp,     D = [0, L] x [mu1, mu2] x [p1, p2]

With a uniform density on [mu1, mu2] x [p1, p2] this is E[T(mu, p; a)], the expected lap time over the
studied conditions (Fubini: integrate s first -> T(mu, p), then average over mu and p).

Numerical scheme
* s : periodic trapezoid rule on the simulation grid (h = L/N); Simpson reported as a check;
* mu, p : Gauss-Legendre with n_mu x n_p nodes (exact for polynomials of degree 2n - 1 in each variable).
"""
from __future__ import annotations

import itertools

import numpy as np

from .lapsim import Batch, lap_times, make_batch, simpson_periodic, speed_profiles
from .params import Vehicle
from .track import Track, resample

CHUNK = 3000


def gauss_legendre(n: int, a: float, b: float):
    """Nodes and weights on [a, b] (weights sum to b - a)."""
    x, w = np.polynomial.legendre.leggauss(n)
    return 0.5 * (a + b) + 0.5 * (b - a) * x, 0.5 * (b - a) * w


def simpson_nodes(n: int, a: float, b: float):
    """Composite Simpson nodes/weights (n odd)."""
    if n % 2 == 0:
        raise ValueError("composite Simpson needs an odd number of nodes")
    x = np.linspace(a, b, n)
    hh = (b - a) / (n - 1)
    w = np.ones(n)
    w[1:-1:2] = 4.0
    w[2:-1:2] = 2.0
    return x, w * hh / 3.0


def _subset(b: Batch, sl) -> Batch:
    return Batch(b.mu_eff[sl], b.cla[sl], b.cda[sl], b.beta[sl], b.pfac[sl])


def lap_times_chunked(track: Track, b: Batch, veh: Vehicle, chunk: int = CHUNK) -> np.ndarray:
    out = np.empty(b.size)
    for k in range(0, b.size, chunk):
        sl = slice(k, min(k + chunk, b.size))
        out[sl] = lap_times(track, _subset(b, sl), veh)
    return out


def lap_time_matrix(track, veh, wf, wr, mu_nodes, p_nodes) -> np.ndarray:
    """T[i][j] = integral_0^L ds / v(s, mu_i, p_j; a)."""
    MU, PP = np.meshgrid(mu_nodes, p_nodes, indexing="ij")
    b = make_batch(wf, wr, MU.ravel(), PP.ravel(), veh)
    return lap_times_chunked(track, b, veh).reshape(len(mu_nodes), len(p_nodes))


def iterate(T: np.ndarray, wmu: np.ndarray, wp: np.ndarray, dmu: float, dp: float) -> dict:
    """Iterated integration of the node matrix: mu first (Tmu[j]), p first (Tp[i]), then the mean."""
    Tmu = (wmu[:, None] * T).sum(axis=0) / dmu          # (1/dmu) int T dmu   at each p_j
    Tp = (wp[None, :] * T).sum(axis=1) / dp             # (1/dp)  int T dp    at each mu_i
    tbar_mu_first = float((wp * Tmu).sum() / dp)
    tbar_p_first = float((wmu * Tp).sum() / dmu)
    second = float((wmu[:, None] * wp[None, :] * T * T).sum() / (dmu * dp))
    return {"Tmu": Tmu, "Tp": Tp, "Tbar": tbar_mu_first, "TbarPFirst": tbar_p_first,
            "std": float(np.sqrt(max(second - tbar_mu_first ** 2, 0.0)))}


def triple_integral(track, veh, wf, wr, mu_range, p_range, n_mu=8, n_p=8, profiles=False) -> dict:
    mu, wmu = gauss_legendre(n_mu, *mu_range)
    p, wp = gauss_legendre(n_p, *p_range)
    dmu, dp = mu_range[1] - mu_range[0], p_range[1] - p_range[0]
    out = {"muNodes": mu, "muWeights": wmu, "pNodes": p, "pWeights": wp, "dmu": dmu, "dp": dp}
    if profiles:
        MU, PP = np.meshgrid(mu, p, indexing="ij")
        V = speed_profiles(track, make_batch(wf, wr, MU.ravel(), PP.ravel(), veh), veh)  # (N, n_mu*n_p)
        inv_v = (1.0 / V).reshape(track.n, n_mu, n_p)
        T = track.h * inv_v.sum(axis=0)
        out["invV"] = inv_v
        out["Tsimpson"] = simpson_periodic(inv_v, track.h, axis=0)
    else:
        T = lap_time_matrix(track, veh, wf, wr, mu, p)
    out["T"] = T
    out.update(iterate(T, wmu, wp, dmu, dp))
    return out


def gauss_convergence(track, veh, wf, wr, mu_range, p_range, ns=range(1, 13), n_ref=16) -> list[dict]:
    """Tbar with n x n Gauss-Legendre nodes, all n in one batch; error against n_ref."""
    cases, slices = [], []
    for n in list(ns) + [n_ref]:
        mu, wmu = gauss_legendre(n, *mu_range)
        p, wp = gauss_legendre(n, *p_range)
        MU, PP = np.meshgrid(mu, p, indexing="ij")
        start = sum(len(c[0]) for c in cases)
        cases.append((MU.ravel(), PP.ravel()))
        slices.append((n, slice(start, start + n * n), wmu, wp))
    mu_all = np.concatenate([c[0] for c in cases])
    p_all = np.concatenate([c[1] for c in cases])
    T_all = lap_times_chunked(track, make_batch(wf, wr, mu_all, p_all, veh), veh)
    dmu, dp = mu_range[1] - mu_range[0], p_range[1] - p_range[0]
    vals = {}
    for n, sl, wmu, wp in slices:
        vals[n] = iterate(T_all[sl].reshape(n, n), wmu, wp, dmu, dp)["Tbar"]
    ref = vals[n_ref]
    return [{"n": n, "nodes": n * n, "Tbar": vals[n], "absErr": abs(vals[n] - ref), "reference": n_ref}
            for n in ns] + [{"n": n_ref, "nodes": n_ref * n_ref, "Tbar": ref, "absErr": 0.0, "reference": n_ref}]


def subsample(track: Track, stride: int) -> Track:
    """Every stride-th node of the native grid (exact subset: no interpolation of the geometry)."""
    from .track import build_track
    t = build_track(track.kappa[::stride], track.y[::stride], track.length, 0.0, track.corners, track.sectors, track.meta)
    t.sigma_kappa = track.sigma_kappa
    return t


def s_convergence(track, veh, setups, mu_range, p_range, n_q=8, strides=(5, 2), refinements=(2, 4)) -> list[dict]:
    """Whole-model convergence in the step h on NESTED grids (native nodes are a subset of every finer grid).

    Coarse grids: every 5th / 2nd native node. Fine grids: native nodes plus linear interpolation between them.
    For each grid: Tbar of every setup (Gauss n_q x n_q) and the difference Tbar(setup0) - Tbar(setup1).
    """
    grids = [subsample(track, k) for k in strides] + [track] + [resample(track, track.n * r) for r in refinements]
    mu, wmu = gauss_legendre(n_q, *mu_range)
    p, wp = gauss_legendre(n_q, *p_range)
    dmu, dp = mu_range[1] - mu_range[0], p_range[1] - p_range[0]
    MU, PP = np.meshgrid(mu, p, indexing="ij")
    rows = []
    for tr in grids:
        WF = np.repeat([a[0] for a in setups], MU.size)
        WR = np.repeat([a[1] for a in setups], MU.size)
        b = make_batch(WF, WR, np.tile(MU.ravel(), len(setups)), np.tile(PP.ravel(), len(setups)), veh)
        V = speed_profiles(tr, b, veh)
        inv_v = 1.0 / V
        T = (tr.h * inv_v.sum(axis=0)).reshape(len(setups), n_q, n_q)
        tbar = [iterate(T[k], wmu, wp, dmu, dp)["Tbar"] for k in range(len(setups))]
        row = {"n": tr.n, "h": tr.h, "Tbar": tbar, "difference": tbar[0] - tbar[1]}
        if tr.n % 2 == 0:
            Ts = simpson_periodic(inv_v, tr.h, axis=0).reshape(len(setups), n_q, n_q)
            row["TbarSimpson"] = [iterate(Ts[k], wmu, wp, dmu, dp)["Tbar"] for k in range(len(setups))]
        rows.append(row)
    for k in range(2, len(rows)):
        r = rows[k - 2]["h"] / rows[k - 1]["h"]
        if abs(r - rows[k - 1]["h"] / rows[k]["h"]) > 1e-9:
            continue  # observed order only for a constant refinement ratio
        d1 = rows[k - 1]["Tbar"][0] - rows[k - 2]["Tbar"][0]
        d2 = rows[k]["Tbar"][0] - rows[k - 1]["Tbar"][0]
        rows[k]["observedOrder"] = float(np.log(abs(d1 / d2)) / np.log(r)) if d2 != 0 else None
    return rows


def fubini_discrete(inv_v: np.ndarray, h: float, wmu, wp, dmu, dp) -> list[dict]:
    """The same tensor-product sum evaluated in all 3! orders of integration."""
    weights = {"s": np.full(inv_v.shape[0], h), "mu": wmu / dmu, "p": wp / dp}
    axis = {"s": 0, "mu": 1, "p": 2}
    sym = {"s": "ds", "mu": "d\\mu", "p": "dp"}
    rows = []
    for order in itertools.permutations(("s", "mu", "p")):
        arr = inv_v
        remaining = ["s", "mu", "p"]
        for var in order:
            ax = remaining.index(var)
            arr = np.tensordot(arr, weights[var], axes=([ax], [0]))
            remaining.pop(ax)
        rows.append({"order": " ".join(sym[v] for v in order), "orderVars": list(order), "value": float(arr)})
    _ = axis
    return rows


def fubini_independent(track, veh, wf, wr, mu_range, p_range, tbar_gauss: float, n_simpson: int = 17) -> list[dict]:
    """Different integration orders evaluated with *different* rules (not the same finite sum)."""
    dmu, dp = mu_range[1] - mu_range[0], p_range[1] - p_range[0]
    rows = [{"order": "ds d\\mu dp", "rules": "trapézio(s) -> Gauss 8 (mu) -> Gauss 8 (p)", "value": tbar_gauss}]
    # (a) mu and p first at every s with composite Simpson, then s
    mu_s, wmu_s = simpson_nodes(n_simpson, *mu_range)
    p_s, wp_s = simpson_nodes(n_simpson, *p_range)
    MU, PP = np.meshgrid(mu_s, p_s, indexing="ij")
    V = speed_profiles(track, make_batch(wf, wr, MU.ravel(), PP.ravel(), veh), veh)
    inv_v = (1.0 / V).reshape(track.n, n_simpson, n_simpson)
    mean_s = np.tensordot(np.tensordot(inv_v, wp_s / dp, axes=([2], [0])), wmu_s / dmu, axes=([1], [0]))  # <1/v>(s)
    rows.append({"order": "d\\mu\\,dp\\;ds", "rules": f"Simpson {n_simpson}x{n_simpson} (mu, p) em cada s -> trapézio(s)",
                 "value": float(track.h * mean_s.sum())})
    # (b) p first (Simpson), then s (trapezoid), then mu (Gauss 8)
    mu_g, wmu_g = gauss_legendre(8, *mu_range)
    MU, PP = np.meshgrid(mu_g, p_s, indexing="ij")
    V = speed_profiles(track, make_batch(wf, wr, MU.ravel(), PP.ravel(), veh), veh)
    inv_v = (1.0 / V).reshape(track.n, 8, n_simpson)
    step_p = np.tensordot(inv_v, wp_s / dp, axes=([2], [0]))           # (N, 8)
    step_s = track.h * step_p.sum(axis=0)                              # (8,)
    rows.append({"order": "dp\\;ds\\;d\\mu", "rules": f"Simpson {n_simpson} (p) -> trapézio(s) -> Gauss 8 (mu)",
                 "value": float((wmu_g * step_s).sum() / dmu)})
    for r in rows:
        r["diffVsGauss"] = r["value"] - tbar_gauss
    return rows


def domain_grid(inv_v: np.ndarray, track: Track, n_bins: int = 48) -> dict:
    """Bin-averaged integrand on the (s, mu, p) domain for the 3D visualisation.

    invV[b][i][j] = (1/L_b) integral_{bin b} ds / v(s, mu_i, p_j) (rectangle rule on the nodes of the bin), so
    sum_b L_b invV[b][i][j] = T[i][j] exactly.
    """
    n = track.n
    edges = np.round(np.linspace(0, n, n_bins + 1)).astype(int)
    vals = np.empty((n_bins, inv_v.shape[1], inv_v.shape[2]))
    for k in range(n_bins):
        vals[k] = inv_v[edges[k]:edges[k + 1]].mean(axis=0)
    lengths = np.diff(edges) * track.h
    return {"sBinEdges": edges * track.h, "binLength": lengths, "invV": vals,
            "check": float(np.max(np.abs((lengths[:, None, None] * vals).sum(axis=0) - track.h * inv_v.sum(axis=0))))}
