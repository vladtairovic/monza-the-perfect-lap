"""Aggregate recorded laps per setup into public/data/experiments/experiments.json.

Usage::

    python -m science.telemetry.experiments [--sessions science/telemetry/sessions]
        [--purpose validation|calibration|all] [--out public/data/experiments/experiments.json]

* Input: every ``<session>/laps.json`` written by process_laps.py (real recordings only).
* Per setup (``default`` / ``optimized``): lap list (contract 4.3), best, mean, sample std
  dev, standard error, median and per-sector statistics over the *valid* laps.
* Improvement  M = (T_default - T_opt) / T_default * 100   (on means; also on bests).
* Model error  E = |T_exp - T_theory| / T_exp * 100, with T_theory = ``Tbar`` read from
  public/data/calculations/triple-integral.json. If the file/field is absent, E = null and
  the reason is written in ``results.theory.note``.
* ``status`` becomes "measured" only when at least one real lap exists; otherwise the
  exact pending contract is written.
"""
from __future__ import annotations

import argparse
import datetime as _dt
import json
import math
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
SESSIONS = ROOT / "science" / "telemetry" / "sessions"
OUT = ROOT / "public" / "data" / "experiments" / "experiments.json"
THEORY = ROOT / "public" / "data" / "calculations" / "triple-integral.json"

LABELS = {"default": "Setup padrão", "optimized": "Setup calculado"}
ERS_START_TOL_J = 0.25e6  # warn if mean ERS store at lap start differs by more than this


def pending_contract() -> dict:
    """The exact pending document of AGENTS.md section 4.3."""
    return {
        "status": "pending",
        "conditions": {"game": "F1 26", "packetFormat": None, "mode": None, "weather": None,
                       "assists": None, "driver": None, "date": None},
        "setups": {
            "default": {"label": LABELS["default"], "params": {}, "laps": []},
            "optimized": {"label": LABELS["optimized"], "params": {}, "laps": []},
        },
    }


# ------------------------------------------------------------------------------------------
# statistics
# ------------------------------------------------------------------------------------------
def _mean(x: list[float]) -> float:
    return sum(x) / len(x)


def _std(x: list[float]) -> float | None:
    if len(x) < 2:
        return None
    m = _mean(x)
    return math.sqrt(sum((v - m) ** 2 for v in x) / (len(x) - 1))


def _median(x: list[float]) -> float:
    s = sorted(x)
    n = len(s)
    return s[n // 2] if n % 2 else 0.5 * (s[n // 2 - 1] + s[n // 2])


def _betacf(a: float, b: float, x: float) -> float:
    """Continued fraction for the incomplete beta function (modified Lentz)."""
    tiny, eps = 1e-300, 3e-16
    qab, qap, qam = a + b, a + 1.0, a - 1.0
    c, d = 1.0, 1.0 - qab * x / qap
    d = 1.0 / (d if abs(d) > tiny else tiny)
    h = d
    for m in range(1, 400):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1.0 + aa * d
        d = 1.0 / (d if abs(d) > tiny else tiny)
        c = 1.0 + aa / c
        c = c if abs(c) > tiny else tiny
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1.0 + aa * d
        d = 1.0 / (d if abs(d) > tiny else tiny)
        c = 1.0 + aa / c
        c = c if abs(c) > tiny else tiny
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < eps:
            break
    return h


def betainc(a: float, b: float, x: float) -> float:
    """Regularised incomplete beta I_x(a, b)."""
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0
    lbt = math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x) + b * math.log(1 - x)
    bt = math.exp(lbt)
    if x < (a + 1.0) / (a + b + 2.0):
        return bt * _betacf(a, b, x) / a
    return 1.0 - bt * _betacf(b, a, 1.0 - x) / b


def student_t_two_sided_p(t: float, df: float) -> float:
    return betainc(df / 2.0, 0.5, df / (df + t * t))


def welch(a: list[float], b: list[float]) -> dict | None:
    """Welch's unequal-variance t-test of mean(a) vs mean(b)."""
    if len(a) < 2 or len(b) < 2:
        return None
    va, vb = _std(a) ** 2 / len(a), _std(b) ** 2 / len(b)  # type: ignore[operator]
    if va + vb == 0:
        return None
    t = (_mean(a) - _mean(b)) / math.sqrt(va + vb)
    df = (va + vb) ** 2 / (va ** 2 / (len(a) - 1) + vb ** 2 / (len(b) - 1))
    return {"t": round(t, 4), "df": round(df, 2), "pTwoSided": student_t_two_sided_p(t, df)}


def setup_stats(laps: list[dict]) -> dict:
    v = [l for l in laps if l["valid"]]
    times = [float(l["lapTimeMs"]) for l in v]
    out: dict[str, Any] = {"nLaps": len(laps), "nValid": len(v)}
    if not times:
        out.update(bestMs=None, meanMs=None, stdMs=None, semMs=None, medianMs=None, sectors=None,
                   theoreticalBestMs=None)
        return out
    sd = _std(times)
    out.update(bestMs=min(times), meanMs=round(_mean(times), 3), stdMs=None if sd is None else round(sd, 3),
               semMs=None if sd is None else round(sd / math.sqrt(len(times)), 3),
               medianMs=_median(times))
    with_sec = [l["sectorsMs"] for l in v if l.get("sectorsMs")]
    if with_sec:
        secs = []
        for i in range(3):
            xs = [float(s[i]) for s in with_sec]
            sdi = _std(xs)
            secs.append({"bestMs": min(xs), "meanMs": round(_mean(xs), 3),
                         "stdMs": None if sdi is None else round(sdi, 3), "n": len(xs)})
        out["sectors"] = secs
        out["theoreticalBestMs"] = sum(s["bestMs"] for s in secs)
    else:
        out["sectors"] = None
        out["theoreticalBestMs"] = None
    return out


# ------------------------------------------------------------------------------------------
# theory (math agent's triple integral)
# ------------------------------------------------------------------------------------------
_OPT_KEYS = ("optimized", "optimal", "optimum", "aStar", "best")
_DEF_KEYS = ("default", "reference", "nominal", "baseline")


def _find_tbar(node: Any, keys: tuple[str, ...]) -> float | None:
    if not isinstance(node, dict):
        return None
    for k in keys:
        sub = node.get(k)
        if isinstance(sub, dict) and isinstance(sub.get("Tbar"), (int, float)):
            return float(sub["Tbar"])
        if isinstance(sub, dict) and isinstance(sub.get("Tbar"), dict) and \
                isinstance(sub["Tbar"].get("value"), (int, float)):
            return float(sub["Tbar"]["value"])
    for container in ("setups", "results", "cases"):
        if isinstance(node.get(container), dict):
            r = _find_tbar(node[container], keys)
            if r is not None:
                return r
    return None


def read_theory(path: Path = THEORY) -> dict:
    out: dict[str, Any] = {"source": "calculations/triple-integral.json", "TbarOptimized_s": None,
                           "TbarDefault_s": None, "status": None, "note": None}
    if not path.exists():
        out["note"] = "triple-integral.json ausente: E não calculado (null)"
        return out
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        out["note"] = f"triple-integral.json ilegível ({e}): E não calculado"
        return out
    out["status"] = data.get("status") if isinstance(data, dict) else None
    opt = _find_tbar(data, _OPT_KEYS)
    dflt = _find_tbar(data, _DEF_KEYS)
    if opt is None and isinstance(data, dict) and isinstance(data.get("Tbar"), (int, float)):
        opt = float(data["Tbar"])
        out["note"] = "campo Tbar de nível superior interpretado como o setup otimizado"
    if opt is None and dflt is None:
        out["note"] = "campo Tbar não encontrado em triple-integral.json: E não calculado (null)"
    out["TbarOptimized_s"], out["TbarDefault_s"] = opt, dflt
    for k in ("TbarOptimized_s", "TbarDefault_s"):
        v = out[k]
        if v is not None and not (30.0 < v < 300.0):
            out["note"] = (out["note"] or "") + f"; {k}={v} fora da faixa plausível de tempo de volta (s)"
    return out


def model_error_pct(t_exp_s: float | None, t_theory_s: float | None) -> float | None:
    if t_exp_s is None or t_theory_s is None or t_exp_s == 0:
        return None
    return abs(t_exp_s - t_theory_s) / t_exp_s * 100.0


# ------------------------------------------------------------------------------------------
# aggregation
# ------------------------------------------------------------------------------------------
_CONSISTENCY_KEYS = ("packetFormat", "track", "gameMode", "sessionType", "formula", "weather",
                     "team", "equalCarPerformance", "assists")


def load_indexes(sessions_root: Path) -> list[dict]:
    out = []
    if not sessions_root.exists():
        return out
    for p in sorted(sessions_root.glob("*/laps.json")):
        idx = json.loads(p.read_text(encoding="utf-8"))
        prov = idx.get("provenance") or {}
        if not prov.get("rawLogSha256"):
            continue  # not produced from a recorded raw log -> never used
        idx["_path"] = p
        out.append(idx)
    return out


def build(sessions_root: Path = SESSIONS, purpose: str = "validation",
          theory_path: Path = THEORY) -> dict:
    indexes = load_indexes(sessions_root)
    groups: dict[str, list[dict]] = {"default": [], "optimized": []}
    params: dict[str, list[dict]] = {"default": [], "optimized": []}
    conds: list[dict] = []
    drivers, dates = set(), set()
    for idx in indexes:
        if purpose != "all" and idx.get("purpose", "validation") != purpose:
            continue
        setup = idx.get("setup")
        if setup not in groups:
            continue
        for lap in idx["laps"]:
            if not lap.get("telemetry"):
                continue  # incomplete/rejected laps never enter the statistics
            groups[setup].append({
                "lapTimeMs": int(lap["lapTimeMs"]),
                "sectorsMs": lap.get("sectorsMs"),
                "valid": bool(lap["valid"]),
                "telemetry": lap["telemetry"],
                "id": lap.get("id"),
                "session": idx["session"],
                "lapNumber": lap["lapNumber"],
                "energy": lap.get("energy"),
            })
            if lap.get("setupParams"):
                params[setup].append(lap["setupParams"])
            if lap.get("conditions"):
                conds.append(lap["conditions"])
        if idx.get("driver"):
            drivers.add(idx["driver"])
        if idx.get("recordedAt"):
            dates.add(str(idx["recordedAt"])[:10])

    if not any(groups.values()):
        return pending_contract()

    warnings: list[str] = []
    cond_out: dict[str, Any] = {"game": "F1 26"}
    for key in _CONSISTENCY_KEYS:
        vals = {json.dumps(c.get(key), sort_keys=True) for c in conds}
        if len(vals) > 1:
            warnings.append(f"condição '{key}' variou entre as voltas: {sorted(vals)}")
        cond_out[key] = json.loads(sorted(vals)[0]) if len(vals) == 1 else "inconsistente"
    for key in ("trackTempC", "airTempC"):
        xs = [c.get(key) for c in conds if c.get(key) is not None]
        cond_out[key] = [min(xs), max(xs)] if xs else None
    cond_out["mode"] = cond_out.pop("gameMode")
    cond_out["driver"] = sorted(drivers)[0] if len(drivers) == 1 else (sorted(drivers) or None)
    if len(drivers) > 1:
        warnings.append(f"mais de um piloto nos dados: {sorted(drivers)}")
    cond_out["date"] = (sorted(dates)[0] if len(dates) == 1 else
                        f"{min(dates)}..{max(dates)}" if dates else None)
    gv = sorted({c.get("gameVersion") for c in conds if c.get("gameVersion")})
    cond_out["gameVersion"] = gv[0] if len(gv) == 1 else gv
    order = ["game", "packetFormat", "mode", "weather", "assists", "driver", "date"]
    cond_out = {**{k: cond_out.get(k) for k in order}, **{k: v for k, v in cond_out.items() if k not in order}}

    setups_out: dict[str, Any] = {}
    stats: dict[str, dict] = {}
    for key in ("default", "optimized"):
        ps = params[key]
        uniq = {json.dumps(p, sort_keys=True) for p in ps}
        if len(uniq) > 1:
            warnings.append(f"setup '{key}': parâmetros do carro diferentes entre as voltas ({len(uniq)} variantes)")
        stats[key] = setup_stats(groups[key])
        ers0 = [l["energy"]["ersStartJ"] for l in groups[key]
                if l["valid"] and l.get("energy") and l["energy"].get("ersStartJ") is not None]
        stats[key]["ersStartJ"] = ({"mean": _mean(ers0), "min": min(ers0), "max": max(ers0), "n": len(ers0)}
                                   if ers0 else None)
        setups_out[key] = {"label": LABELS[key], "params": ps[0] if ps else {},
                           "laps": sorted(groups[key], key=lambda l: (l["session"], l["lapNumber"])),
                           "stats": stats[key]}

    e_d, e_o = stats["default"]["ersStartJ"], stats["optimized"]["ersStartJ"]
    if e_d and e_o and abs(e_d["mean"] - e_o["mean"]) > ERS_START_TOL_J:
        warnings.append(
            f"energia ERS no início da volta difere entre setups ({e_d['mean'] / 1e6:.2f} vs "
            f"{e_o['mean'] / 1e6:.2f} MJ): condições de energia não equivalentes")

    theory = read_theory(theory_path)
    sd, so = stats["default"], stats["optimized"]
    td = sd["meanMs"] / 1000.0 if sd["meanMs"] is not None else None
    to = so["meanMs"] / 1000.0 if so["meanMs"] is not None else None
    m = (td - to) / td * 100.0 if td and to else None
    m_best = ((sd["bestMs"] - so["bestMs"]) / sd["bestMs"] * 100.0
              if sd["bestMs"] and so["bestMs"] else None)
    m_unc = None
    if m is not None and sd["semMs"] is not None and so["semMs"] is not None:
        rel = math.hypot(so["semMs"] / so["meanMs"], sd["semMs"] / sd["meanMs"])
        m_unc = 100.0 * (to / td) * rel
    tdv = [l["lapTimeMs"] / 1000.0 for l in groups["default"] if l["valid"]]
    tov = [l["lapTimeMs"] / 1000.0 for l in groups["optimized"] if l["valid"]]
    results = {
        "basis": "mean of valid laps",
        "Tdefault_s": td,
        "Toptimized_s": to,
        "improvementPct": m,
        "improvementUncertaintyPct": m_unc,
        "improvementBestPct": m_best,
        "welchTest": welch(tdv, tov),
        "theory": theory,
        "errorPct": {"optimized": model_error_pct(to, theory["TbarOptimized_s"]),
                     "default": model_error_pct(td, theory["TbarDefault_s"])},
        "formulae": {"M": "(T_default - T_opt) / T_default * 100",
                     "E": "|T_exp - T_theory| / T_exp * 100, T_theory = Tbar"},
    }
    if not tdv or not tov:
        warnings.append("faltam voltas válidas de um dos setups: M não calculado")
    return {
        "status": "measured",
        "conditions": cond_out,
        "setups": setups_out,
        "results": results,
        "warnings": warnings,
        "purpose": purpose,
        "sessions": [i["session"] for i in indexes],
        "generatedAt": _dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "generator": "science/telemetry/experiments.py",
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Aggregate laps per setup into experiments.json")
    ap.add_argument("--sessions", type=Path, default=SESSIONS)
    ap.add_argument("--purpose", default="validation", choices=["validation", "calibration", "all"])
    ap.add_argument("--theory", type=Path, default=THEORY)
    ap.add_argument("--out", type=Path, default=OUT)
    args = ap.parse_args(argv)
    doc = build(args.sessions, args.purpose, args.theory)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"status={doc['status']} -> {args.out}")
    if doc["status"] == "measured":
        for k, s in doc["setups"].items():
            print(f"  {k}: {s['stats']['nValid']} valid laps, best={s['stats']['bestMs']} ms, "
                  f"mean={s['stats']['meanMs']} ms, std={s['stats']['stdMs']} ms")
        r = doc["results"]
        print(f"  M={r['improvementPct']} %  E(opt)={r['errorPct']['optimized']} %  ({r['theory']['note']})")
        for w in doc["warnings"]:
            print("  AVISO:", w)
    return 0


if __name__ == "__main__":
    sys.exit(main())
