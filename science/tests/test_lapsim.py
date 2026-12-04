"""Sanity checks of the quasi-steady-state lap simulator against closed forms."""
import dataclasses
import math

import numpy as np
from scipy.optimize import brentq

from monza.lapsim import Batch, corner_speed, lap_times, make_batch, power_available, simulate_lap, speed_profiles, terminal_speed
from monza.params import aero
from monza.track import gaussian_kernel, periodic_smooth, synthetic_track


def test_curvature_filter_preserves_total_turning(track):
    """Periodic convolution with a unit-mass kernel keeps integral(kappa ds) = -2 pi (clockwise lap)."""
    assert abs(gaussian_kernel(8.0, track.h).sum() - 1.0) < 1e-14
    total_raw = track.h * track.kappa_raw.sum()
    total = track.h * track.kappa.sum()
    assert abs(total - total_raw) < 1e-12
    assert abs(total + 2 * math.pi) < 1e-3
    x = np.random.default_rng(0).normal(size=500)
    assert abs(periodic_smooth(x, 5.0, 1.0).sum() - x.sum()) < 1e-10


def test_straight_line_top_speed_matches_power_balance(veh):
    """On a flat periodic straight the speed converges to v with p P(v) = 1/2 rho C_DA v^3 + C_rr N(v) v."""
    tr = synthetic_track(20000.0, 4000)
    cla, cda, _, _ = (float(x) for x in aero(0.5, 0.5, veh))
    for p in (0.92, 1.0, 1.04):
        v = speed_profiles(tr, make_batch(0.5, 0.5, 1.0, p, veh), veh)[:, 0]

        def resid(x):
            n = veh.mass * veh.g + 0.5 * veh.rho * cla * x * x
            return power_available(x, p, veh) - 0.5 * veh.rho * cda * x ** 3 - veh.Crr * n * x

        v_exact = brentq(resid, 30.0, 140.0, xtol=1e-13)
        assert abs(v[-1] - v_exact) / v_exact < 1e-9
        assert abs(terminal_speed(cla, cda, p, veh) - v_exact) / v_exact < 1e-10
        lap = tr.length / v_exact
        assert abs(lap_times(tr, make_batch(0.5, 0.5, 1.0, p, veh), veh)[0] - lap) / lap < 1e-3  # start transient only


def test_grade_lowers_terminal_speed(veh):
    cla, cda, _, _ = (float(x) for x in aero(0.5, 0.5, veh))
    up = synthetic_track(20000.0, 4000, grade=0.02)
    v = speed_profiles(up, make_batch(0.5, 0.5, 1.0, 1.0, veh), veh)[-1, 0]
    v_exact = terminal_speed(cla, cda, 1.0, veh, grade=0.02)
    assert abs(v - v_exact) / v_exact < 1e-9
    assert v_exact < terminal_speed(cla, cda, 1.0, veh)


def test_constant_radius_corner_equals_closed_form(veh):
    """Without drag and rolling resistance, a circle is driven exactly at v_c = sqrt(mu g / (1/R - mu rho C_LA / 2m))."""
    R = 100.0
    tr = synthetic_track(2 * math.pi * R, 1000, kappa=-1.0 / R)
    mu, cla = 1.75, 3.65
    v_closed = math.sqrt(mu * veh.g / (1.0 / R - mu * veh.rho * cla / (2 * veh.mass)))
    v_fn = float(corner_speed(1.0 / R, 1.0, mu, cla, veh))
    assert abs(v_fn - v_closed) < 1e-12
    no_res = dataclasses.replace(veh, Crr=0.0)
    b = Batch(np.array([mu]), np.array([cla]), np.array([0.0]), np.array([0.45]), np.array([1.0]))
    v = speed_profiles(tr, b, no_res)[:, 0]
    assert np.max(np.abs(v - v_closed)) / v_closed < 1e-12
    # equilibrium check: lateral force = friction limit at v_c
    n = veh.mass * veh.g + 0.5 * veh.rho * cla * v_closed ** 2
    assert abs(veh.mass * v_closed ** 2 / R - mu * n) / (mu * n) < 1e-12


def test_constant_radius_with_drag_converges_to_friction_circle_equilibrium(veh):
    """With drag the car settles slightly below v_c where the remaining traction balances D + R."""
    R = 100.0
    tr = synthetic_track(2 * math.pi * R, 1000, kappa=-1.0 / R)
    mu, cla, cda, beta = 1.75, 3.65, 0.873, 0.45
    b = Batch(np.array([mu]), np.array([cla]), np.array([cda]), np.array([beta]), np.array([1.0]))
    v = speed_profiles(tr, b, veh)[:, 0]
    m, g, q = veh.mass, veh.g, 0.5 * veh.rho

    def net(x):
        n = m * g + q * cla * x * x
        r = min(m * x * x / R / (mu * n), 1.0)
        traction = mu * ((1 - veh.beta0) * m * g + q * cla * (1 - beta) * x * x) * math.sqrt(1 - r * r)
        return traction - q * cda * x * x - veh.Crr * n

    vc = float(corner_speed(1.0 / R, 1.0, mu, cla, veh))
    v_eq = brentq(net, 0.9 * vc, vc * (1 - 1e-12), xtol=1e-13)
    assert v_eq < vc
    assert abs(v[-1] - v_eq) / v_eq < 1e-8
    assert (vc - v_eq) / vc < 0.01  # drag costs < 1 % of the cornering speed


def test_aero_dominated_corner_is_not_grip_limited(veh):
    """If |kappa| <= mu rho C_LA / (2m) the denominator is <= 0: v_c = +inf (vCap)."""
    mu, cla = 1.75, 3.65
    k_lim = mu * veh.rho * cla / (2 * veh.mass)
    assert float(corner_speed(0.999 * k_lim, 1.0, mu, cla, veh)) == veh.vCap
    assert float(corner_speed(1.5 * k_lim, 1.0, mu, cla, veh)) < veh.vCap


def test_real_track_lap_is_consistent(track, veh):
    r = simulate_lap(track, veh, 0.5, 0.5)
    assert r["iterations"]["forward"] <= 3 and r["iterations"]["backward"] <= 3
    assert 60.0 < r["lapTime"] < 120.0
    assert abs(r["lapTime"] - r["lapTimeSimpson"]) < 1e-2
    assert np.all(r["v"] <= r["vCorner"] + 1e-12)
    assert np.all(r["v"] <= r["vForward"] + 1e-12) and np.all(r["v"] <= r["vBackward"] + 1e-12)
    assert abs(r["t"][-1] + 0.5 * track.h * (r["invV"][-1] + r["invV"][0]) - r["lapTime"]) < 1e-9
    assert r["energyDeployedMJ"] <= 8.5  # coherence of phiDeploy with the 2026 recovery limit
    # more grip and more power can only make the lap faster
    T = lap_times(track, make_batch(0.5, 0.5, np.array([0.9, 1.0, 1.1, 1.0]), np.array([1.0, 1.0, 1.0, 1.04]), veh), veh)
    assert T[0] > T[1] > T[2] and T[3] < T[1]
