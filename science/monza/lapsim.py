"""Quasi-steady-state (QSS) point-mass lap simulator on the racing line.

Equations (derivation in docs/PHYSICS_MODEL.md), state u = v^2 along the arc length s:

  normal load        N(v)  = m g cos(theta) + 1/2 rho C_LA v^2
  lateral demand     F_y   = m v^2 |kappa|
  friction circle    F_x^2 + F_y^2 <= (mu_eff N)^2
  cornering limit    v_c^2 = mu_eff g cos(theta) / (|kappa| - mu_eff rho C_LA / (2 m))   if denominator > 0
                     v_c   = +inf (represented by vCap)                                    otherwise
  drive force        F_d   = min( p P(v) / v , mu_eff N_r(v) sqrt(1 - (F_y / (mu_eff N))^2) )
                     N_r   = (1 - beta0) m g cos(theta) + (1 - beta) 1/2 rho C_LA v^2   (rear axle)
  acceleration       du/ds = 2 [F_d - D - R]/m - 2 g sin(theta)
  braking            -du/ds = 2 [mu_eff N sqrt(1 - (F_y/(mu_eff N))^2) + D + R]/m + 2 g sin(theta)
  drag, rolling      D = 1/2 rho C_DA v^2,   R = C_rr N
  power              P(v) = eta [P_ICE + phi P_K f(v)],  f = clip((v2 - v)/(v2 - v1), 0, 1)

Forward pass (acceleration) and backward pass (braking), each integrated in u = v^2 with Heun's method
(explicit trapezoidal RK2: Euler predictor clipped at v_c, trapezoid corrector, then v <= v_c), and
v = min(forward, backward).
Flying lap: each pass is repeated, feeding the end-of-lap speed back as the start speed, until it
converges (the passes forget the initial condition at the first grip-limited node, so two laps suffice).
Lap time T = integral_0^L ds / v  (periodic trapezoid rule; Simpson reported as a check).

All functions are vectorised over a *batch* of B cases (setup, mu, p) so that the triple-integral and
optimisation grids run in a single sweep along s.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .params import Vehicle, aero
from .track import Track

V_MIN = 1.0  # m/s, floor used only to avoid division by zero in P/v and sqrt of negative u


@dataclass
class Batch:
    mu_eff: np.ndarray   # absolute effective friction coefficient (B,)
    cla: np.ndarray      # C_L A (m^2)
    cda: np.ndarray      # C_D A (m^2)
    beta: np.ndarray     # front downforce share
    pfac: np.ndarray     # relative power factor p

    @property
    def size(self) -> int:
        return int(self.mu_eff.size)


def make_batch(wf, wr, mu_rel, p, veh: Vehicle) -> Batch:
    """Broadcast setups (w_f, w_r) and conditions (mu, p) into a flat batch.

    mu_eff = mu_rel * mu0 * (1 - k_b (beta - beta0)^2)
    """
    wf, wr, mu_rel, p = np.broadcast_arrays(*(np.asarray(x, dtype=float) for x in (wf, wr, mu_rel, p)))
    cla, cda, beta, fb = aero(wf, wr, veh)
    mu_eff = mu_rel * veh.mu0 * fb
    return Batch(mu_eff.ravel().copy(), np.ravel(cla).copy(), np.ravel(cda).copy(),
                 np.ravel(beta).copy(), p.ravel().copy())


def power_available(v, pfac, veh: Vehicle):
    """p * eta * (P_ICE + phi P_K f(v)) with the 2026 MGU-K taper (linear between v1 and v2)."""
    frac = np.clip((veh.vTaperEnd - v) / (veh.vTaperEnd - veh.vTaperStart), 0.0, 1.0)
    return pfac * veh.etaDrive * (veh.PICE + veh.phiDeploy * veh.PK * frac)


def mgu_k_power(v, veh: Vehicle):
    frac = np.clip((veh.vTaperEnd - v) / (veh.vTaperEnd - veh.vTaperStart), 0.0, 1.0)
    return veh.phiDeploy * veh.PK * frac


def corner_speed(abs_kappa, cos_theta, mu_eff, cla, veh: Vehicle):
    """Closed-form cornering limit; +inf is represented by veh.vCap."""
    den = abs_kappa - mu_eff * veh.rho * cla / (2.0 * veh.mass)
    num = mu_eff * veh.g * cos_theta
    safe = np.where(den > 0.0, den, 1.0)
    vc = np.where(den > 0.0, np.sqrt(num / safe), np.inf)
    return np.minimum(vc, veh.vCap)


def terminal_speed(cla, cda, pfac, veh: Vehicle, grade: float = 0.0) -> float:
    """Straight-line top speed: p P(v) = 1/2 rho C_DA v^3 + C_rr N(v) v + m g sin(theta) v (bisection)."""
    def resid(v):
        n = veh.mass * veh.g * np.sqrt(1 - grade ** 2) + 0.5 * veh.rho * cla * v * v
        return power_available(v, pfac, veh) - (0.5 * veh.rho * cda * v ** 3 + veh.Crr * n * v
                                                + veh.mass * veh.g * grade * v)
    lo, hi = 1.0, veh.vCap
    for _ in range(200):
        mid = 0.5 * (lo + hi)
        if resid(mid) > 0:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


def _passes(track: Track, b: Batch, veh: Vehicle, max_iter: int = 30, tol: float = 1e-10):
    """Forward and backward passes. Returns vc, vf, vb with shape (N, B) and iteration counts."""
    n, h = track.n, track.h
    m, g, q, crr = veh.mass, veh.g, 0.5 * veh.rho, veh.Crr
    ak = track.abs_kappa
    ct = track.cos_theta
    vc = corner_speed(ak[:, None], ct[:, None], b.mu_eff[None, :], b.cla[None, :], veh)  # (N, B)

    ak_l = ak.tolist()
    w_l = (m * g * ct).tolist()                       # m g cos(theta)
    wr_l = ((1.0 - veh.beta0) * m * g * ct).tolist()  # static rear-axle load
    gs_l = (g * track.sin_theta).tolist()             # g sin(theta)
    mu = b.mu_eff
    qcla = q * b.cla
    qclar = q * b.cla * (1.0 - b.beta)
    qcda = q * b.cda
    two_h = 2.0 * h
    vmin2 = V_MIN * V_MIN
    pk_slope = veh.etaDrive * veh.phiDeploy * veh.PK / (veh.vTaperEnd - veh.vTaperStart)
    p_ice = veh.etaDrive * veh.PICE
    p_k = veh.etaDrive * veh.phiDeploy * veh.PK
    v2e = veh.vTaperEnd

    def p_over_v(v):
        # p * eta (P_ICE + phi P_K f(v)) / v   (same arithmetic as power_available)
        pk = np.minimum(np.maximum((v2e - v) * pk_slope, 0.0), p_k)
        return b.pfac * (p_ice + pk) / np.maximum(v, V_MIN)

    def acc(v, k):
        """a(v) = du/ds / 2 at node k in the forward (driving) direction."""
        v2 = v * v
        nl = w_l[k] + qcla * v2
        r = np.minimum(m * v2 * ak_l[k] / (mu * nl), 1.0)
        lon = np.sqrt(1.0 - r * r)
        ftr = mu * (wr_l[k] + qclar * v2) * lon
        fd = np.minimum(ftr, p_over_v(v))
        return (fd - qcda * v2 - crr * nl) / m - gs_l[k]

    def dec(v, k):
        """d(v) = -du/ds / 2 at node k (maximum braking)."""
        v2 = v * v
        nl = w_l[k] + qcla * v2
        fmax = mu * nl
        r = np.minimum(m * v2 * ak_l[k] / fmax, 1.0)
        lon = np.sqrt(1.0 - r * r)
        return (fmax * lon + qcda * v2 + crr * nl) / m + gs_l[k]

    # ---- forward pass (traction / power limited acceleration), Heun (explicit RK2) in u = v^2 ----
    vf = np.empty((n, b.size))
    v0 = vc[0].copy()
    it_f = 0
    for it_f in range(1, max_iter + 1):
        v = v0
        vf[0] = v
        for i in range(n):
            j = i + 1 if i + 1 < n else 0
            u0 = v * v
            a1 = acc(v, i)
            vp = np.minimum(np.sqrt(np.maximum(u0 + two_h * a1, vmin2)), vc[j])   # predictor (Euler)
            a2 = acc(vp, j)
            v = np.minimum(np.sqrt(np.maximum(u0 + h * (a1 + a2), vmin2)), vc[j])  # corrector (trapezoid)
            if j:
                vf[j] = v
        if np.max(np.abs(v - v0)) < tol:
            break
        v0 = v

    # ---- backward pass (braking), Heun in u = v^2 integrated from s_{i+1} back to s_i -------------
    vb = np.empty((n, b.size))
    vn = vc[0].copy()
    it_b = 0
    for it_b in range(1, max_iter + 1):
        v = vn
        for i in range(n - 1, -1, -1):
            j = i + 1 if i + 1 < n else 0
            u0 = v * v
            d1 = dec(v, j)
            vp = np.minimum(np.sqrt(np.maximum(u0 + two_h * d1, vmin2)), vc[i])
            d2 = dec(vp, i)
            v = np.minimum(np.sqrt(np.maximum(u0 + h * (d1 + d2), vmin2)), vc[i])
            vb[i] = v
        if np.max(np.abs(v - vn)) < tol:
            break
        vn = v
    return vc, vf, vb, it_f, it_b


def lap_times(track: Track, b: Batch, veh: Vehicle) -> np.ndarray:
    """T = integral ds / v for every case of the batch (periodic trapezoid rule)."""
    _, vf, vb, _, _ = _passes(track, b, veh)
    v = np.minimum(vf, vb)
    return track.h * np.sum(1.0 / v, axis=0)


def speed_profiles(track: Track, b: Batch, veh: Vehicle) -> np.ndarray:
    """Final speed profiles v(s) with shape (N, B)."""
    _, vf, vb, _, _ = _passes(track, b, veh)
    return np.minimum(vf, vb)


def simpson_periodic(f: np.ndarray, h: float, axis: int = 0) -> np.ndarray:
    """Composite Simpson rule on a periodic grid with an even number of nodes."""
    n = f.shape[axis]
    if n % 2:
        raise ValueError("Simpson periodic rule needs an even number of nodes")
    c = np.where(np.arange(n) % 2 == 1, 4.0 / 3.0, 2.0 / 3.0)
    shape = [1] * f.ndim
    shape[axis] = n
    return h * np.sum(f * c.reshape(shape), axis=axis)


PHASES = {0: "limite de aderência (curva)", 1: "aceleração limitada por tração", 2: "aceleração limitada por potência",
          3: "frenagem"}


def simulate_lap(track: Track, veh: Vehicle, wf: float, wr: float, mu_rel: float = 1.0, p: float = 1.0) -> dict:
    """Single-case simulation with every profile needed by the visualisation (lap-*.json)."""
    b = make_batch(wf, wr, mu_rel, p, veh)
    vc, vf, vb, it_f, it_b = _passes(track, b, veh)
    vc, vf, vb = vc[:, 0], vf[:, 0], vb[:, 0]
    v = np.minimum(vf, vb)
    h, n = track.h, track.n
    inv_v = 1.0 / v
    t = np.concatenate([[0.0], np.cumsum(0.5 * h * (inv_v + np.roll(inv_v, -1)))])
    lap_trap = float(h * np.sum(inv_v))
    lap_simp = float(simpson_periodic(inv_v, h))
    u = v * v
    ax = (np.roll(u, -1) - np.roll(u, 1)) / (4.0 * h)
    ay = u * track.kappa

    # phase classification
    m, g, q = veh.mass, veh.g, 0.5 * veh.rho
    mu = float(b.mu_eff[0])
    nl = m * g * track.cos_theta + q * b.cla[0] * u
    r = np.minimum(m * u * track.abs_kappa / (mu * nl), 1.0)
    lon = np.sqrt(1.0 - r * r)
    ftr = mu * ((1 - veh.beta0) * m * g * track.cos_theta + q * b.cla[0] * (1 - b.beta[0]) * u) * lon
    fpw = power_available(v, p, veh) / np.maximum(v, V_MIN)
    phase = np.where(ftr < fpw, 1, 2)
    phase = np.where(vb < vf, 3, phase)
    phase = np.where(np.abs(v - vc) <= 1e-9 * vc, 0, phase)

    power_limited = phase == 2
    e_k = float(np.sum(np.where(power_limited, p * mgu_k_power(v, veh) * h / v, 0.0)))
    cla, cda, beta, fb = (float(x) for x in aero(wf, wr, veh))
    return {
        "s": track.s, "v": v, "invV": inv_v, "t": t[:n], "vCorner": vc, "vForward": vf, "vBackward": vb,
        "ax": ax, "ay": ay, "phase": phase.astype(int), "kappaModel": track.kappa, "grade": track.sin_theta,
        "lapTime": lap_trap, "lapTimeSimpson": lap_simp, "lapTimeTrapezoid": lap_trap,
        "iterations": {"forward": it_f, "backward": it_b},
        "vMax": float(v.max()), "vMin": float(v.min()), "sAtVMax": float(track.s[int(np.argmax(v))]),
        "energyDeployedMJ": e_k / 1e6,
        "setup": {"wf": float(wf), "wr": float(wr), "CLA": cla, "CDA": cda, "beta": beta, "balanceFactor": fb,
                  "muEff": mu, "mu": float(mu_rel), "p": float(p)},
        "vTerminal": terminal_speed(cla, cda, p, veh),
        "fractions": {PHASES[k]: float(np.sum(np.where(phase == k, h * inv_v, 0.0)) / lap_trap) for k in PHASES},
    }
