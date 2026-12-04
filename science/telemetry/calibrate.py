"""Fit lap-time-model coefficients from REAL recorded telemetry.

Usage::

    python -m science.telemetry.calibrate [laps.json ...] [--purpose calibration|all]
        [--mass-dry 768] [--rho auto|<kg/m3>] [--ax-source glon|dvdt]

Models (least squares, standard errors from the OLS covariance sigma^2 (X^T X)^-1):

* lateral, near-apex samples::

      a_y = mu g + (mu rho C_L A / (2 m)) v^2      ->  a_y = b0 + b1 v^2
      mu = b0 / g,   C_L A = 2 m b1 / (mu rho)

* longitudinal, full-throttle straights::

      m a_x = P_eff / v - 1/2 rho C_D A v^2 - C_rr m g
      ->  a_x = th1 / v + th2 v^2 + th3
      P_eff = m th1,  C_D A = -2 m th2 / rho,  C_rr = -th3 / g

Derived quantities need m and rho: m = m_dry (hypothesis, CLI) + measured fuel mass,
rho from the ISA pressure at Monza's altitude and the session air temperature
(``--rho auto``) or a fixed value. Their status is recorded explicitly.

Output: public/data/experiments/calibration.json with ``status: "calibrated"`` -- written
ONLY when real recorded laps were used. Without recorded laps nothing is written.
"""
from __future__ import annotations

import argparse
import datetime as _dt
import json
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
TELEMETRY = ROOT / "public" / "data" / "telemetry"
OUT = ROOT / "public" / "data" / "experiments" / "calibration.json"
MODEL_PARAMS = ROOT / "public" / "data" / "calculations" / "model-params.json"
G0 = 9.80665
MONZA_ALTITUDE_M = 162.0
R_DRY_AIR = 287.05


# ------------------------------------------------------------------------------------------
# regression core
# ------------------------------------------------------------------------------------------
def ols(X: np.ndarray, y: np.ndarray) -> dict:
    X = np.asarray(X, float)
    y = np.asarray(y, float)
    n, p = X.shape
    if n <= p:
        raise ValueError(f"not enough samples for the fit (n={n}, p={p})")
    beta, *_ = np.linalg.lstsq(X, y, rcond=None)
    resid = y - X @ beta
    rss = float(resid @ resid)
    tss = float(((y - y.mean()) ** 2).sum())
    sigma2 = rss / (n - p)
    cov = sigma2 * np.linalg.inv(X.T @ X)
    return {
        "beta": beta, "cov": cov, "se": np.sqrt(np.diag(cov)),
        "r2": 1.0 - rss / tss if tss > 0 else float("nan"),
        "rmse": math.sqrt(rss / n), "n": int(n), "cond": float(np.linalg.cond(X)),
    }


def fit_lateral(v: np.ndarray, ay: np.ndarray) -> dict:
    v = np.asarray(v, float)
    return ols(np.column_stack([np.ones_like(v), v ** 2]), ay)


def fit_longitudinal(v: np.ndarray, ax: np.ndarray, fix_crr: float | None = None, g: float = G0) -> dict:
    v = np.asarray(v, float)
    ax = np.asarray(ax, float)
    if fix_crr is None:
        return ols(np.column_stack([1.0 / v, v ** 2, np.ones_like(v)]), ax)
    f = ols(np.column_stack([1.0 / v, v ** 2]), ax + fix_crr * g)
    f["beta"] = np.append(f["beta"], -fix_crr * g)
    f["se"] = np.append(f["se"], 0.0)
    cov = np.zeros((3, 3))
    cov[:2, :2] = f["cov"]
    f["cov"] = cov
    f["fixedCrr"] = fix_crr
    return f


def _q(value: float, se: float | None, unit: str, status: str = "calibrated") -> dict:
    return {"value": float(value), "se": None if se is None else float(se), "unit": unit, "status": status}


def derive_lateral(fit: dict, m: float, rho: float, g: float = G0) -> dict:
    b0, b1 = fit["beta"]
    cov = fit["cov"]
    mu = b0 / g
    cla = 2.0 * m * g * b1 / (rho * b0)
    J = np.array([-2.0 * m * g * b1 / (rho * b0 ** 2), 2.0 * m * g / (rho * b0)])
    return {
        "mu": _q(mu, math.sqrt(cov[0, 0]) / g, "-"),
        "CLA": _q(cla, math.sqrt(float(J @ cov @ J)), "m^2"),
    }


def derive_longitudinal(fit: dict, m: float, rho: float, g: float = G0) -> dict:
    th1, th2, th3 = fit["beta"]
    se = fit["se"]
    return {
        "Peff": _q(m * th1, m * se[0], "W"),
        "CDA": _q(-2.0 * m * th2 / rho, 2.0 * m * se[1] / rho, "m^2"),
        "Crr": _q(-th3 / g, se[2] / g, "-", "fixed" if fit.get("fixedCrr") is not None else "calibrated"),
    }


def _fit_summary(fit: dict, names: tuple[str, ...]) -> dict:
    return {
        "coefficients": {n: {"value": float(b), "se": float(s)} for n, b, s in zip(names, fit["beta"], fit["se"])},
        "r2": float(fit["r2"]), "rmse": float(fit["rmse"]), "n": fit["n"],
        "conditionNumber": fit["cond"],
    }


# ------------------------------------------------------------------------------------------
# sample selection
# ------------------------------------------------------------------------------------------
def _runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """Inclusive-exclusive index ranges where mask is True."""
    m = np.concatenate([[False], mask.astype(bool), [False]])
    d = np.diff(m.astype(int))
    return list(zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1)))


def curvature(t: np.ndarray, v: np.ndarray, yaw: np.ndarray | None = None,
              yaw_rate: np.ndarray | None = None) -> np.ndarray:
    """|kappa| = |yaw rate| / v (yaw rate from Motion Ex if present, else d(yaw)/dt)."""
    if yaw_rate is None:
        if yaw is None:
            raise ValueError("need yaw or yaw_rate")
        yaw_rate = np.gradient(np.unwrap(yaw), t)
    return np.abs(yaw_rate) / np.maximum(v, 1.0)


def select_lateral(t: np.ndarray, v: np.ndarray, kappa: np.ndarray, glon: np.ndarray,
                   throttle: np.ndarray, *, kappa_min: float = 1.0 / 600.0,
                   apex_window_s: float = 0.3, max_glon: float = 0.4,
                   min_speed_drop: float = 0.03) -> tuple[np.ndarray, list[dict]]:
    """Mask of near-apex samples of corners driven at the grip limit."""
    sel = np.zeros(len(t), bool)
    corners = []
    for a, b in _runs(kappa > kappa_min):
        if b - a < 3:
            continue
        k = a + int(np.argmin(v[a:b]))
        lo = max(0, a - int(2.0 / max(np.median(np.diff(t)), 1e-3)))
        v_entry = float(v[lo:k + 1].max())
        drop = (v_entry - v[k]) / v_entry if v_entry > 0 else 0.0
        win = (np.abs(t - t[k]) <= apex_window_s) & (np.arange(len(t)) >= a) & (np.arange(len(t)) < b)
        flat = float(throttle[win].min()) >= 0.98 and drop < min_speed_drop
        ok = win & (np.abs(glon) <= max_glon)
        info = {"tApex": float(t[k]), "vApex": float(v[k]), "kappaMax": float(kappa[a:b].max()),
                "speedDrop": drop, "used": bool(not flat and ok.any()), "n": int(ok.sum())}
        if flat:
            info["excluded"] = "flat-out (not at the grip limit)"
        else:
            sel |= ok
        corners.append(info)
    return sel, corners


def select_longitudinal(t: np.ndarray, v: np.ndarray, throttle: np.ndarray, brake: np.ndarray,
                        glat: np.ndarray, gear: np.ndarray, *, min_throttle: float = 0.99,
                        max_brake: float = 0.01, max_glat: float = 0.3, min_v: float = 25.0,
                        shift_guard_s: float = 0.25) -> np.ndarray:
    sel = (throttle >= min_throttle) & (brake <= max_brake) & (np.abs(glat) <= max_glat) & (v >= min_v)
    shifts = np.flatnonzero(np.diff(gear) != 0)
    for i in shifts:
        sel &= np.abs(t - t[i + 1]) > shift_guard_s
    return sel


# ------------------------------------------------------------------------------------------
# assumptions
# ------------------------------------------------------------------------------------------
def isa_density(temp_c: float, altitude_m: float = MONZA_ALTITUDE_M) -> float:
    p = 101325.0 * (1.0 - 2.25577e-5 * altitude_m) ** 5.25588
    return p / (R_DRY_AIR * (temp_c + 273.15))


def _model_param(names: tuple[str, ...]) -> tuple[float, str] | None:
    if not MODEL_PARAMS.exists():
        return None
    try:
        d = json.loads(MODEL_PARAMS.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    params = d.get("params", d) if isinstance(d, dict) else {}
    for n in names:
        e = params.get(n)
        if isinstance(e, dict) and isinstance(e.get("value"), (int, float)):
            return float(e["value"]), f"calculations/model-params.json:{n} ({e.get('status')})"
    return None


# ------------------------------------------------------------------------------------------
# driver
# ------------------------------------------------------------------------------------------
def load_laps(paths: list[Path], purpose: str) -> list[dict]:
    laps = []
    for p in paths:
        d = json.loads(Path(p).read_text(encoding="utf-8"))
        if d.get("source") != "udp-recording" or not (d.get("provenance") or {}).get("rawLogSha256"):
            continue  # only recorded laps are ever used
        if purpose != "all" and d.get("purpose") != purpose:
            continue
        if not d.get("valid"):
            continue
        d["_path"] = str(p)
        laps.append(d)
    return laps


def _arr(lap: dict, name: str) -> np.ndarray | None:
    s = lap["samples"]
    if name in s:
        return np.asarray(s[name], float)
    return None


def calibrate(laps: list[dict], mass_dry: float, rho_opt: str, ax_source: str,
              fix_crr: float | None) -> dict:
    lat_v, lat_ay, lon_v, lon_ax, fuel, power, air = [], [], [], [], [], [], []
    corners_all = []
    aero_states: list[np.ndarray] = []
    lon_sets = []
    glon_signs = []
    for lap in laps:
        t = _arr(lap, "t")
        v = _arr(lap, "vWorld")
        if v is None:
            v = _arr(lap, "speedKmh") / 3.6  # type: ignore[operator]
        glat, glon = _arr(lap, "gLat"), _arr(lap, "gLon")
        thr, brk, gear = _arr(lap, "throttle"), _arr(lap, "brake"), _arr(lap, "gear")
        kappa = curvature(t, v, yaw=_arr(lap, "yaw"), yaw_rate=_arr(lap, "yawRate"))
        # longitudinal acceleration from speed derivative, smoothed over ~0.5 s
        rate = lap.get("sampleRateHz") or (1.0 / float(np.median(np.diff(t))))
        w = max(3, int(round(0.5 * rate)) | 1)
        vs = np.convolve(v, np.ones(w) / w, mode="same")
        dvdt = np.gradient(vs, t)
        # empirical sign of the game's gLon (not documented): sign of corr(gLon, dv/dt)
        c = np.corrcoef(glon[w:-w], dvdt[w:-w])[0, 1] if len(t) > 3 * w else 1.0
        sign = 1.0 if c >= 0 else -1.0
        glon_signs.append(float(c))
        ax = sign * glon * G0 if ax_source == "glon" else dvdt
        sel_lat, corners = select_lateral(t, v, kappa, sign * glon, thr)
        corners_all += [{**cr, "lap": lap["id"]} for cr in corners]
        lat_v.append(v[sel_lat])
        lat_ay.append(np.abs(glat[sel_lat]) * G0)
        sel_lon = select_longitudinal(t, v, thr, brk, glat, gear)
        aero = _arr(lap, "activeAeroMode")
        if aero is None:
            aero = _arr(lap, "drs")
        if aero is None:
            aero = np.zeros_like(t)
        lon_sets.append((v, ax, sel_lon, aero))
        aero_states.append(aero[sel_lon])
        f = _arr(lap, "fuelInTankKg")
        if f is not None:
            fuel.append(f)
        pice, pk = _arr(lap, "powerICEW"), _arr(lap, "powerMGUKW")
        if pice is not None and pk is not None:
            power.append((pice + pk)[sel_lon])
        at = ((lap.get("extra") or {}).get("conditions") or {}).get("airTempC")
        if at is not None:
            air.append(float(at))
    # one aero state only (active aero / DRS change the drag): the most common one
    allstates = np.concatenate(aero_states) if aero_states else np.array([])
    aero_used = None
    if allstates.size:
        vals, counts = np.unique(allstates, return_counts=True)
        aero_used = float(vals[np.argmax(counts)])
    for v, ax, sel, aero in lon_sets:
        keep = sel & (aero == aero_used) if aero_used is not None else sel
        lon_v.append(v[keep])
        lon_ax.append(ax[keep])

    fuel_mean = float(np.mean(np.concatenate(fuel))) if fuel else 0.0
    m = mass_dry + fuel_mean
    if rho_opt == "auto":
        if air:
            rho = isa_density(float(np.mean(air)))
            rho_info = {"value": rho, "unit": "kg/m^3", "status": "model",
                        "note": f"ISA a {MONZA_ALTITUDE_M:.0f} m + temperatura do ar da sessão ({np.mean(air):.1f} degC)"}
        else:
            rho = isa_density(15.0)
            rho_info = {"value": rho, "unit": "kg/m^3", "status": "hypothesis",
                        "note": "ISA a 162 m, 15 degC (temperatura do ar ausente)"}
    else:
        rho = float(rho_opt)
        rho_info = {"value": rho, "unit": "kg/m^3", "status": "hypothesis", "note": "valor fixo via --rho"}

    out: dict[str, Any] = {
        "assumptions": {
            "g": {"value": G0, "unit": "m/s^2", "status": "constant"},
            "massDry": {"value": mass_dry, "unit": "kg", "status": "hypothesis",
                        "note": "massa mínima regulamentar 2026 (carro + piloto), configurável --mass-dry"},
            "fuelMean": {"value": fuel_mean, "unit": "kg", "status": "measured",
                         "note": "média de m_fuelInTank (Car Status) nas voltas de calibração"},
            "mass": {"value": m, "unit": "kg", "status": "hypothesis+measured"},
            "rho": rho_info,
        },
        "gLonCorrelationWithDvDt": glon_signs,
    }
    v_lat, ay = np.concatenate(lat_v) if lat_v else np.array([]), np.concatenate(lat_ay) if lat_ay else np.array([])
    try:
        fl = fit_lateral(v_lat, ay)
        out["lateral"] = {
            "model": "a_y = mu g + (mu rho C_L A / (2 m)) v^2",
            "selection": "amostras a +-0.3 s do ápice (mínimo de v) de curvas com |kappa| > 1/600 m^-1, "
                         "|gLon| <= 0.4 g, excluindo curvas de pé embaixo",
            "fit": _fit_summary(fl, ("b0", "b1")),
            "derived": derive_lateral(fl, m, rho),
            "corners": corners_all,
            "speedRange": [float(v_lat.min()), float(v_lat.max())],
        }
    except (ValueError, np.linalg.LinAlgError) as e:
        out["lateral"] = {"error": str(e)}
    v_lon, ax = np.concatenate(lon_v) if lon_v else np.array([]), np.concatenate(lon_ax) if lon_ax else np.array([])
    try:
        fo = fit_longitudinal(v_lon, ax, fix_crr)
        out["longitudinal"] = {
            "model": "m a_x = P_eff/v - 1/2 rho C_D A v^2 - C_rr m g",
            "selection": "acelerador >= 0.99, freio <= 0.01, |gLat| <= 0.3 g, v >= 25 m/s, "
                         "sem troca de marcha a +-0.25 s, um único estado de asa ativa/DRS",
            "axSource": ax_source,
            "aeroStateUsed": aero_used,
            "fit": _fit_summary(fo, ("th1", "th2", "th3")),
            "derived": derive_longitudinal(fo, m, rho),
            "measuredPowerMeanW": float(np.mean(np.concatenate(power))) if power else None,
            "speedRange": [float(v_lon.min()), float(v_lon.max())],
        }
    except (ValueError, np.linalg.LinAlgError) as e:
        out["longitudinal"] = {"error": str(e)}
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Calibrate model coefficients from recorded laps")
    ap.add_argument("laps", nargs="*", type=Path, help=f"lap JSON files (default: all in {TELEMETRY})")
    ap.add_argument("--purpose", default="calibration", choices=["calibration", "validation", "all"])
    ap.add_argument("--mass-dry", type=float, default=None, help="kg; default model-params m or 768")
    ap.add_argument("--rho", default="auto", help="'auto' (ISA + air temperature) or kg/m^3")
    ap.add_argument("--ax-source", default="glon", choices=["glon", "dvdt"])
    ap.add_argument("--fix-crr", type=float, default=None, help="fix C_rr instead of fitting it")
    ap.add_argument("--out", type=Path, default=OUT)
    args = ap.parse_args(argv)
    paths = args.laps or sorted(TELEMETRY.glob("*.json"))
    laps = load_laps(paths, args.purpose)
    if not laps:
        print(f"nenhuma volta gravada válida com purpose={args.purpose!r}: calibration.json NÃO foi criado",
              file=sys.stderr)
        return 1
    if args.mass_dry is not None:
        mass_dry = args.mass_dry
    else:
        mp = _model_param(("massDry", "m", "mass"))
        mass_dry = mp[0] if mp else 768.0
    res = calibrate(laps, mass_dry, args.rho, args.ax_source, args.fix_crr)
    if "error" in res.get("lateral", {}) and "error" in res.get("longitudinal", {}):
        print("ambos os ajustes falharam:", res["lateral"]["error"], "|", res["longitudinal"]["error"],
              file=sys.stderr)
        return 1
    doc = {
        "status": "calibrated",
        "source": {"laps": [l["id"] for l in laps], "purpose": args.purpose,
                   "rawLogs": sorted({l["provenance"]["rawLog"] for l in laps})},
        "generatedAt": _dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "generator": "science/telemetry/calibrate.py",
        **res,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"calibration -> {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
