"""Optimiser on functions with a known minimum, and properties of the model optimum."""
import json

import numpy as np

from monza.optimize import TbarEvaluator, balanced_wf, golden_section, grid_search, hessian_fd, nelder_mead
from monza.params import CALIBRATION_FILE, DEFAULT_PARAMS, aero, apply_calibration, domain, vehicle_from


def quad(x):
    dx, dy = x[0] - 0.3, x[1] - 0.7
    return 2.0 * dx * dx + dy * dy + 0.5 * dx * dy + 88.0


class FakeEvaluator:
    """Same interface as TbarEvaluator (vectorised .many), known minimum at (0.62, 0.41)."""

    def many(self, wf, wr):
        wf, wr = np.asarray(wf), np.asarray(wr)
        return 90.0 + (wf - 0.62) ** 2 * 3 + (wr - 0.41) ** 2 * 5 + (wf - 0.62) * (wr - 0.41)

    def __call__(self, x):
        return float(self.many([np.clip(x[0], 0, 1)], [np.clip(x[1], 0, 1)])[0])


def test_nelder_mead_finds_known_minimum():
    res, path = nelder_mead(quad, [0.8, 0.2])
    assert np.allclose(res.x, [0.3, 0.7], atol=2e-4)
    assert abs(res.fun - 88.0) < 1e-6 and len(path) > 2


def test_nelder_mead_respects_box():
    res, _ = nelder_mead(lambda x: (x[0] - 1.3) ** 2 + (x[1] - 0.5) ** 2, [0.5, 0.5])
    assert np.allclose(res.x, [1.0, 0.5], atol=1e-3)


def test_golden_section():
    x, fx, _ = golden_section(lambda t: (t - 0.37) ** 2 + 1.0, 0.0, 1.0, tol=1e-8)
    assert abs(x - 0.37) < 1e-6 and abs(fx - 1.0) < 1e-10


def test_grid_then_refine_pipeline():
    f = FakeEvaluator()
    w, Z, (i, j) = grid_search(f, 21)
    assert np.allclose([w[i], w[j]], [0.6, 0.4])
    res, _ = nelder_mead(f, [w[i], w[j]])
    assert np.allclose(res.x, [0.62, 0.41], atol=2e-4)


def test_hessian_of_quadratic():
    H, eig = hessian_fd(quad, [0.3, 0.7], h=0.05)
    assert np.allclose(H, [[4.0, 0.5], [0.5, 2.0]], atol=1e-8)
    assert np.all(eig > 0)


def test_balanced_line_zeroes_the_penalty(veh):
    for wr in (0.0, 0.3, 0.8, 1.0):
        wf = balanced_wf(wr, veh)
        assert 0.0 <= wf <= 1.0  # design requirement: the front wing can always rebalance the car
        _, _, beta, fb = aero(wf, wr, veh)
        assert abs(beta - veh.beta0) < 1e-12 and abs(fb - 1.0) < 1e-12


def test_model_optimum_is_a_local_minimum(track, veh, params):
    """Tbar(a*) <= Tbar at the 4 neighbours of the optimum reported in optimization.json (Gauss 8x8)."""
    path = CALIBRATION_FILE.parents[1] / "calculations" / "optimization.json"
    if not path.exists():
        return
    with open(path, encoding="utf-8") as fh:
        opt = json.load(fh)
    a = np.array([opt["aStar"]["wf"], opt["aStar"]["wr"]])
    mu_r, p_r = domain(params)
    f = TbarEvaluator(track, veh, mu_r, p_r, 8, 8)
    d = 0.05
    pts = [a, a + [d, 0], a - [d, 0], a + [0, d], a - [0, d]]
    vals = f.many([p[0] for p in pts], [p[1] for p in pts])
    assert abs(vals[0] - opt["TbarStar"]) < 1e-9
    assert np.all(vals[1:] > vals[0])


def test_calibration_override(tmp_path):
    cal = tmp_path / "calibration.json"
    cal.write_text(json.dumps({"status": "pending", "mu": 1.6}), encoding="utf-8")
    p, info = apply_calibration(DEFAULT_PARAMS, cal)
    assert not info["used"] and p["mu0"]["value"] == DEFAULT_PARAMS["mu0"]["value"]
    cal.write_text(json.dumps({"status": "calibrated", "fitted": {"mu": {"value": 1.62}, "CLA": 3.9, "CdA": 0.95}}),
                   encoding="utf-8")
    p, info = apply_calibration(DEFAULT_PARAMS, cal)
    assert info["used"] and set(info["replaced"]) == {"mu0", "CLA", "CDA"}
    v = vehicle_from(p)
    cla, cda, _, _ = aero(0.5, 0.5, v)
    assert abs(cla - 3.9) < 1e-12 and abs(cda - 0.95) < 1e-12 and v.mu0 == 1.62
    assert p["mu0"]["status"] == "calibrated"
