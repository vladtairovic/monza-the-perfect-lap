"""Quadrature exactness, convergence of the triple integral and Fubini checks."""
import numpy as np
import pytest

from monza.integrals import (domain_grid, fubini_discrete, fubini_independent, gauss_convergence, gauss_legendre,
                             iterate, simpson_nodes, triple_integral)
from monza.params import domain


@pytest.mark.parametrize("n", [1, 2, 4, 8])
def test_gauss_legendre_exact_for_degree_2n_minus_1(n):
    x, w = gauss_legendre(n, 0.92, 1.04)
    rng = np.random.default_rng(n)
    c = rng.normal(size=2 * n)  # degree 2n - 1
    poly = np.polynomial.Polynomial(c)
    exact = poly.integ()(1.04) - poly.integ()(0.92)
    assert abs((w * poly(x)).sum() - exact) < 1e-13
    assert abs(w.sum() - 0.12) < 1e-15


def test_simpson_exact_for_cubics():
    x, w = simpson_nodes(9, 0.9, 1.1)
    f = lambda t: 3 * t ** 3 - t + 2  # noqa: E731
    F = lambda t: 0.75 * t ** 4 - 0.5 * t ** 2 + 2 * t  # noqa: E731
    assert abs((w * f(x)).sum() - (F(1.1) - F(0.9))) < 1e-14


def test_normalisation_gives_expectation_of_constant():
    """If T(mu, p) = c then Tbar = c: the uniform weight 1/(dmu dp) integrates to one."""
    mu, wmu = gauss_legendre(8, 0.9, 1.1)
    p, wp = gauss_legendre(8, 0.92, 1.04)
    out = iterate(np.full((8, 8), 87.0), wmu, wp, 0.2, 0.12)
    assert abs(out["Tbar"] - 87.0) < 1e-12 and out["std"] < 1e-5


def test_fubini_discrete_all_orders_equal():
    rng = np.random.default_rng(1)
    inv_v = 1.0 / rng.uniform(20.0, 95.0, size=(50, 6, 5))
    _, wmu = gauss_legendre(6, 0.9, 1.1)
    _, wp = gauss_legendre(5, 0.92, 1.04)
    rows = fubini_discrete(inv_v, 2.0, wmu, wp, 0.2, 0.12)
    vals = [r["value"] for r in rows]
    assert len(rows) == 6
    assert max(vals) - min(vals) < 1e-12


def test_fubini_smooth_function_different_rules():
    """f(s, mu, p) = 1 / ((1 + 0.3 sin(2 pi s / L)) p sqrt(mu)): exact value known in closed form."""
    L, n = 1000.0, 400
    s = np.arange(n) * L / n
    g = 1.0 / (1.0 + 0.3 * np.sin(2 * np.pi * s / L))
    (m1, m2), (p1, p2) = (0.9, 1.1), (0.92, 1.04)
    exact = (L / np.sqrt(1 - 0.09)) * (2 * (np.sqrt(m2) - np.sqrt(m1)) / (m2 - m1)) * (np.log(p2 / p1) / (p2 - p1))
    mu, wmu = gauss_legendre(8, m1, m2)
    p, wp = gauss_legendre(8, p1, p2)
    f = g[:, None, None] / (np.sqrt(mu)[None, :, None] * p[None, None, :])
    gauss_val = fubini_discrete(f, L / n, wmu, wp, m2 - m1, p2 - p1)[0]["value"]
    mu_s, wmu_s = simpson_nodes(33, m1, m2)
    p_s, wp_s = simpson_nodes(33, p1, p2)
    f_s = g[:, None, None] / (np.sqrt(mu_s)[None, :, None] * p_s[None, None, :])
    simpson_val = fubini_discrete(f_s, L / n, wmu_s, wp_s, m2 - m1, p2 - p1)[3]["value"]  # mu, p first then s
    assert abs(gauss_val - exact) / exact < 1e-13       # periodic trapezoid + Gauss: spectral accuracy
    assert abs(simpson_val - exact) / exact < 1e-8


def test_triple_integral_converges_and_fubini_on_model(track, veh, params):
    mu_r, p_r = domain(params)
    rows = gauss_convergence(track, veh, 0.5, 0.5, mu_r, p_r, ns=[2, 4, 8], n_ref=16)
    err = {r["n"]: r["absErr"] for r in rows}
    assert err[8] < 1e-4                 # well below 1e-6 relative of a ~90 s lap
    tbar = rows[-1]["Tbar"]
    ti = triple_integral(track, veh, 0.5, 0.5, mu_r, p_r, 8, 8, profiles=True)
    assert abs(ti["Tbar"] - ti["TbarPFirst"]) < 1e-10      # mu-first == p-first
    disc = fubini_discrete(ti["invV"], track.h, ti["muWeights"], ti["pWeights"], ti["dmu"], ti["dp"])
    assert max(r["value"] for r in disc) - min(r["value"] for r in disc) < 1e-10
    indep = fubini_independent(track, veh, 0.5, 0.5, mu_r, p_r, ti["Tbar"], n_simpson=9)
    assert max(abs(r["diffVsGauss"]) for r in indep) < 5e-4
    assert abs(ti["Tbar"] - tbar) < 1e-4
    grid = domain_grid(ti["invV"], track, 48)
    assert grid["check"] < 1e-9 and grid["invV"].shape == (48, 8, 8)
    # Tbar lies between the extreme lap times of the domain (mean value property)
    assert ti["T"].min() < ti["Tbar"] < ti["T"].max()
