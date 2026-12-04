"""Analytic example: closed form = SymPy = numerical triple integral of the simplified model."""
import math

import numpy as np
from scipy.integrate import tplquad

from monza.analytic import build, closed_form, numeric_simplified, segments, sympy_verify
from monza.params import domain


def test_segments_cover_the_lap(track):
    seg = segments(track)
    assert len(seg["corners"]) == 11
    total = seg["LR"] + sum(c["L"] for c in seg["corners"])
    assert abs(total - track.length) < 1e-9
    assert all(c["R"] > 10.0 and c["L"] > 0 for c in seg["corners"])


def test_closed_form_matches_scipy_tplquad_on_toy_case():
    LR, VR, mu0, g = 1000.0, 90.0, 1.75, 9.80665
    corners = [{"L": 100.0, "R": 50.0}, {"L": 60.0, "R": 20.0}]
    mu_r, p_r = (0.9, 1.1), (0.92, 1.04)
    cf = closed_form(LR, VR, corners, mu0, g, mu_r, p_r)
    vol = (mu_r[1] - mu_r[0]) * (p_r[1] - p_r[0])
    total, _ = tplquad(lambda s, mu, p: 1.0 / (p * VR), p_r[0], p_r[1], mu_r[0], mu_r[1], 0.0, LR)
    for c in corners:
        part, _ = tplquad(lambda s, mu, p, R=c["R"]: 1.0 / math.sqrt(mu * mu0 * g * R), p_r[0], p_r[1],
                          mu_r[0], mu_r[1], 0.0, c["L"])
        total += part
    assert abs(total / vol - cf["Tbar"]) / cf["Tbar"] < 1e-10


def test_analytic_equals_sympy_equals_numeric(track, veh, params):
    mu_r, p_r = domain(params)
    an = build(track, veh, 0.5, 0.5, mu_r, p_r, tbar_full=0.0, t_full_nominal=0.0)
    assert an["sympy"]["symbolicDifference"] == "0"
    assert an["relDiffSympy"] < 1e-12
    assert an["relDiffNumeric"] < 1e-12
    # each factor is the mean of its integrand over the interval
    m = np.linspace(*mu_r, 200001)
    p = np.linspace(*p_r, 200001)
    assert abs(an["closedForm"]["factorMu"] - np.trapezoid(1 / np.sqrt(m), m) / (mu_r[1] - mu_r[0])) < 1e-10
    assert abs(an["closedForm"]["factorP"] - np.trapezoid(1 / p, p) / (p_r[1] - p_r[0])) < 1e-10
    assert len(an["steps"]) >= 8 and all("latex" in s for s in an["steps"])


def test_sympy_and_numeric_functions_directly(track, veh, params):
    mu_r, p_r = domain(params)
    seg = segments(track)
    VR = 90.0
    cf = closed_form(seg["LR"], VR, seg["corners"], veh.mu0, veh.g, mu_r, p_r)
    sy = sympy_verify(seg["LR"], VR, seg["corners"], veh.mu0, veh.g, mu_r, p_r)
    num = numeric_simplified(track, seg, VR, veh.mu0, veh.g, mu_r, p_r)
    assert abs(sy["value"] - cf["Tbar"]) / cf["Tbar"] < 1e-12
    assert abs(num - cf["Tbar"]) / cf["Tbar"] < 1e-12
