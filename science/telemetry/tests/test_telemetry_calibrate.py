"""Calibration must recover known coefficients from noisy SYNTHETIC samples (tests only)."""
import numpy as np
import pytest

from science.telemetry import calibrate as C

G = C.G0


def test_lateral_fit_recovers_mu_and_cla():
    rng = np.random.default_rng(42)
    mu, cla, m, rho = 1.6, 4.5, 800.0, 1.2
    v = rng.uniform(20, 85, 400)
    ay = mu * G + (mu * rho * cla / (2 * m)) * v ** 2 + rng.normal(0, 0.5, v.size)
    fit = C.fit_lateral(v, ay)
    d = C.derive_lateral(fit, m, rho)
    assert abs(d["mu"]["value"] - mu) < 3 * d["mu"]["se"] and abs(d["mu"]["value"] - mu) / mu < 0.02
    assert abs(d["CLA"]["value"] - cla) < 3 * d["CLA"]["se"] and abs(d["CLA"]["value"] - cla) / cla < 0.03
    assert fit["r2"] > 0.99


def test_longitudinal_fit_recovers_power_drag_rolling():
    rng = np.random.default_rng(7)
    P, cda, crr, m, rho = 750e3, 1.1, 0.015, 800.0, 1.2
    v = rng.uniform(30, 95, 3000)
    ax = P / (m * v) - rho * cda / (2 * m) * v ** 2 - crr * G + rng.normal(0, 0.05, v.size)
    fit = C.fit_longitudinal(v, ax)
    d = C.derive_longitudinal(fit, m, rho)
    for key, truth in (("Peff", P), ("CDA", cda), ("Crr", crr)):
        est, se = d[key]["value"], d[key]["se"]
        assert abs(est - truth) < 4 * se, (key, est, truth, se)
    assert abs(d["Peff"]["value"] - P) / P < 0.02
    fixed = C.derive_longitudinal(C.fit_longitudinal(v, ax, fix_crr=crr), m, rho)
    assert fixed["Crr"]["status"] == "fixed" and fixed["Crr"]["value"] == pytest.approx(crr)
    assert abs(fixed["CDA"]["value"] - cda) / cda < 0.02


def test_standard_errors_are_calibrated():
    """Over repeated noisy fits the true b0 lies within 2 SE about 95 % of the time."""
    rng = np.random.default_rng(1)
    hits = 0
    for _ in range(200):
        v = rng.uniform(20, 85, 60)
        ay = 15.0 + 0.005 * v ** 2 + rng.normal(0, 1.0, v.size)
        f = C.fit_lateral(v, ay)
        hits += abs(f["beta"][0] - 15.0) < 2 * f["se"][0]
    assert 0.90 <= hits / 200 <= 0.99


def test_selection_rules():
    t = np.arange(0, 20, 0.05)
    v = np.full_like(t, 80.0)
    corner = (t > 5) & (t < 8)
    v[corner] = 80 - 40 * np.sin(np.pi * (t[corner] - 5) / 3)  # brakes to 40 m/s at t = 6.5
    kappa = np.where(corner, 1 / 60, 0.0)
    flat = (t > 12) & (t < 14)
    kappa[flat] = 1 / 400  # flat-out kink: speed does not drop
    glon = np.zeros_like(t)
    thr = np.ones_like(t)
    thr[corner] = 0.3
    sel, corners = C.select_lateral(t, v, kappa, glon, thr)
    assert sel.any() and np.all(np.abs(t[sel] - 6.5) <= 0.3 + 1e-9)
    assert len(corners) == 2 and corners[1]["used"] is False
    gear = np.where(t < 10, 6, 7)
    brk = np.zeros_like(t)
    glat = np.zeros_like(t)
    sl = C.select_longitudinal(t, v, thr, brk, glat, gear)
    assert not sl[corner].any()
    assert not sl[np.abs(t - 10.0) <= 0.25].any() and sl[(t > 1) & (t < 4)].all()


def test_isa_density_reasonable():
    assert C.isa_density(15.0, 0.0) == pytest.approx(1.225, abs=0.002)
    assert 1.10 < C.isa_density(25.0) < 1.20


def test_cli_refuses_without_recorded_laps(tmp_path):
    """A lap that is not a UDP recording (no raw-log provenance) is never used."""
    import json

    fake = tmp_path / "fake.json"
    fake.write_text(json.dumps({"source": "synthetic", "purpose": "calibration", "valid": True,
                                "samples": {}}))
    out = tmp_path / "calibration.json"
    assert C.main(["--out", str(out), str(fake)]) == 1
    assert not out.exists()
