"""Run the whole scientific pipeline and write JSON to public/data/calculations/ (AGENTS.md section 4.2).

Usage (from the project root):
    python science/monza/run_all.py                # everything
    python science/monza/run_all.py --stage nominal  # only model-params.json + lap-nominal.json
    python science/monza/run_all.py --no-calibration # ignore public/data/experiments/calibration.json
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "monza"  # noqa: A001

from monza.params import load_params, vehicle_from  # noqa: E402
from monza.track import ROOT, load_track  # noqa: E402
from monza.lapsim import PHASES, simulate_lap, terminal_speed  # noqa: E402

OUT = ROOT / "public" / "data" / "calculations"
REAL_POLE_2026 = {
    "value": 81.786, "unit": "s", "status": "measured",
    "note": "Pole position real do GP da Itália 2026 (P. Gasly, Alpine), apenas referência de ordem de grandeza: "
            "não é usada para ajustar o modelo e não é uma volta do jogo F1 26.",
    "source": "FIA, 'Gasly takes sensational first career pole at Monza' (2026)",
}


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def rnd(x, nd=6):
    if isinstance(x, np.ndarray):
        return np.round(x.astype(float), nd).tolist()
    if isinstance(x, (float, np.floating)):
        return float(round(float(x), nd))
    return x


def write_json(name: str, data: dict) -> Path:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / name
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"  wrote {path.relative_to(ROOT)} ({path.stat().st_size / 1024:.0f} KiB)")
    return path


def output_status(cal_info: dict) -> str:
    return "calibrated" if cal_info.get("used") else "model"


def lap_json(track, veh, params, wf, wr, cal_info, label, extra=None) -> dict:
    r = simulate_lap(track, veh, wf, wr, 1.0, 1.0)
    d = {
        "status": output_status(cal_info),
        "generatedAt": now_iso(),
        "label": label,
        "description": "Volta quase-estática (QSS) de massa pontual na linha de corrida, mu = p = 1.",
        "units": {"s": "m", "v": "m/s", "invV": "s/m", "t": "s", "vCorner": "m/s", "ax": "m/s^2", "ay": "m/s^2",
                  "kappaModel": "1/m", "grade": "-", "lapTime": "s"},
        "setup": {k: rnd(v, 8) for k, v in r["setup"].items()},
        "lapTime": r["lapTime"],
        "lapTimeSimpson": r["lapTimeSimpson"],
        "quadratureNote": "lapTime = regra do trapézio periódica em s; lapTimeSimpson = Simpson composta (verificação).",
        "vMax": r["vMax"], "vMin": r["vMin"], "sAtVMax": r["sAtVMax"], "vTerminal": r["vTerminal"],
        "energyDeployedMJ": r["energyDeployedMJ"],
        "energyNote": "Energia elétrica do MGU-K implantada nos trechos limitados por potência; deve ser "
                      "<= 8,5 MJ (limite regulamentar de recuperação por volta) para a hipótese phi ser coerente.",
        "iterations": r["iterations"],
        "timeFractionByPhase": r["fractions"],
        "phaseLegend": {str(k): v for k, v in PHASES.items()},
        "vCornerCap": veh.vCap,
        "vCornerNote": "vCorner = vCornerCap significa trecho NÃO limitado por aderência (v_c = +infinito).",
        "track": {"length": track.length, "n": track.n, "h": track.h, "sigmaKappa": track.sigma_kappa,
                  "source": "public/data/track/monza-line.json"},
        "reference": REAL_POLE_2026,
        "s": rnd(r["s"], 4), "v": rnd(r["v"]), "invV": rnd(r["invV"], 9), "t": rnd(r["t"]),
        "vCorner": rnd(r["vCorner"]), "vForward": rnd(r["vForward"]), "vBackward": rnd(r["vBackward"]),
        "ax": rnd(r["ax"], 5), "ay": rnd(r["ay"], 5), "phase": r["phase"].tolist(),
        "kappaModel": rnd(r["kappaModel"], 8), "grade": rnd(r["grade"], 8),
    }
    if extra:
        d.update(extra)
    return d, r


def params_json(params, cal_info, derived) -> dict:
    status = "calibrated" if cal_info.get("used") else "hypothesis"
    m_total = params["massMin"]["value"] + params["fuelMass"]["value"]
    m_entry = {"value": m_total, "unit": "kg", "status": "derived", "symbol": "m",
               "note": "Massa total do modelo de massa pontual = massMin (768 kg, com piloto) + fuelMass (30 kg).",
               "source": "massMin + fuelMass"}
    params = {**params, "m": m_entry}
    return {
        "m": m_entry,
        "status": status,
        "generatedAt": now_iso(),
        "description": "Todos os parâmetros do modelo (valor, unidade, status, nota, fonte). Os coeficientes "
                       "aerodinâmicos são hipóteses de ordem de grandeza; NÃO há mapeamento quantitativo entre os "
                       "valores de asa do jogo F1 26 e (w_f, w_r).",
        "calibration": cal_info,
        "params": params,
        "derived": derived,
    }


def stage_nominal(params, cal_info):
    veh = vehicle_from(params)
    sig = params["sigmaKappa"]["value"]
    track = load_track(sig)
    wf, wr = params["wfRef"]["value"], params["wrRef"]["value"]
    # sensitivity of the nominal lap time to the curvature filter (documented choice, not a fit)
    sens = []
    for s_k in (0.0, 4.0, 8.0, 12.0):
        tk = track if s_k == sig else load_track(s_k)
        rk = simulate_lap(tk, veh, wf, wr)
        rmin = {c["id"]: float(1.0 / np.max(np.abs(tk.kappa[int(c["sStart"] / tk.h):int(c["sEnd"] / tk.h) + 1])))
                for c in tk.corners}
        sens.append({"sigmaKappa": s_k, "lapTime": rk["lapTime"], "vMin": rk["vMin"], "minRadiusByCorner": rmin})
    nominal, r = lap_json(track, veh, params, wf, wr, cal_info, "configuração de referência do modelo",
                          {"sigmaKappaSensitivity": sens})
    cla, cda = r["setup"]["CLA"], r["setup"]["CDA"]
    derived = {
        "mass": {"value": veh.mass, "unit": "kg", "status": "derived", "note": "massMin + fuelMass"},
        "aeroLimitCurvature": {"value": veh.mu0 * r["setup"]["balanceFactor"] * veh.rho * cla / (2 * veh.mass),
                               "unit": "1/m", "status": "derived",
                               "note": "mu_eff rho C_LA / (2m) na referência: curvas com |kappa| menor NÃO são "
                                       "limitadas por aderência."},
        "vTerminalRef": {"value": r["vTerminal"], "unit": "m/s", "status": "derived",
                         "note": "velocidade terminal em reta plana, referência, p = 1"},
        "energyDeployedRefMJ": {"value": r["energyDeployedMJ"], "unit": "MJ", "status": "derived",
                                "note": "verificação de coerência de phiDeploy (<= 8,5 MJ)"},
        "CLARef": {"value": cla, "unit": "m^2", "status": "derived"},
        "CDARef": {"value": cda, "unit": "m^2", "status": "derived"},
    }
    write_json("model-params.json", params_json(params, cal_info, derived))
    write_json("lap-nominal.json", nominal)
    print(f"  nominal lap = {r['lapTime']:.4f} s (Simpson {r['lapTimeSimpson']:.4f} s), "
          f"vmax = {r['vMax'] * 3.6:.1f} km/h, E_K = {r['energyDeployedMJ']:.2f} MJ")
    return track, veh, r, derived


def setup_block(track, veh, wf, wr, ti: dict, label: str) -> dict:
    """JSON block of the triple integral for one setup (nodes, matrices, iterated steps, 3D grid)."""
    from monza import integrals as I
    from monza.optimize import describe_setup

    grid = I.domain_grid(ti["invV"], track, 48)
    mu_c = float(np.sum(ti["muWeights"] * ti["muNodes"]) / ti["dmu"])
    p_c = float(np.sum(ti["pWeights"] * ti["pNodes"]) / ti["dp"])
    t_nom, t_cen = (float(x) for x in I.lap_times(track, I.make_batch(wf, wr, np.array([1.0, mu_c]),
                                                                         np.array([1.0, p_c]), veh), veh))
    T = ti["T"]
    return {
        "label": label,
        "setup": describe_setup(wf, wr, veh),
        "muNodes": rnd(ti["muNodes"], 15), "muWeights": rnd(ti["muWeights"], 15),
        "pNodes": rnd(ti["pNodes"], 15), "pWeights": rnd(ti["pWeights"], 15),
        "T": rnd(T, 9), "TSimpson": rnd(ti["Tsimpson"], 9),
        "Tmu": rnd(ti["Tmu"], 9), "Tp": rnd(ti["Tp"], 9),
        "Tbar": ti["Tbar"], "TbarPFirst": ti["TbarPFirst"], "stdT": ti["std"],
        "TbarSimpsonS": float(I.iterate(ti["Tsimpson"], ti["muWeights"], ti["pWeights"], ti["dmu"], ti["dp"])["Tbar"]),
        "Tnominal": t_nom, "TbarMinusNominal": ti["Tbar"] - t_nom,
        "domainCenter": {"mu": mu_c, "p": p_c, "T": t_cen, "jensenGap": ti["Tbar"] - t_cen,
                         "note": "T̄ - T(μ̄, p̄) >= 0 quando T é convexa em (μ, p) (desigualdade de Jensen); "
                                 "T̄ - Tnominal inclui também a assimetria do intervalo de p (p̄ = 0,98)."},
        "Tmin": float(T.min()), "Tmax": float(T.max()),
        "iteratedSteps": [
            {"id": "s", "title": "1º: integral em s em cada nó (μ_i, p_j)",
             "latex": r"T(\mu_i,p_j)=\int_0^L\frac{ds}{v(s,\mu_i,p_j;\mathbf a)}\approx h\sum_{k=0}^{N-1}\frac{1}{v_k}",
             "field": "T"},
            {"id": "mu", "title": "2º: média em μ (Gauss–Legendre)",
             "latex": r"\bar T_\mu(p_j)=\frac{1}{\Delta\mu}\int_{\mu_1}^{\mu_2}T(\mu,p_j)\,d\mu\approx\frac{1}{\Delta\mu}\sum_{i}W_i\,T(\mu_i,p_j)",
             "field": "Tmu"},
            {"id": "p", "title": "3º: média em p (Gauss–Legendre)",
             "latex": r"\bar T=\frac{1}{\Delta p}\int_{p_1}^{p_2}\bar T_\mu(p)\,dp\approx\frac{1}{\Delta p}\sum_{j}\Omega_j\,\bar T_\mu(p_j)",
             "field": "Tbar"},
        ],
        "domainGrid": {
            "description": "invV[b][i][j] = média de 1/v no bin b de s, no nó (μ_i, p_j) de Gauss; "
                           "Σ_b binLength[b]·invV[b][i][j] = T[i][j].",
            "sBinEdges": rnd(grid["sBinEdges"], 9), "binLength": rnd(grid["binLength"], 9),
            "mu": rnd(ti["muNodes"], 12), "p": rnd(ti["pNodes"], 12),
            "invV": rnd(grid["invV"], 12), "maxReconstructionError": grid["check"],
            "invVRange": [float(grid["invV"].min()), float(grid["invV"].max())],
        },
    }


def stage_full(params, cal_info, track, veh, nominal_r):
    from monza import analytic as A
    from monza import integrals as I
    from monza import optimize as O
    from monza.params import domain, vehicle_from

    status = output_status(cal_info)
    mu_r, p_r = domain(params)
    nq = int(params["nMu"]["value"])
    npq = int(params["nP"]["value"])
    gn = int(params["gridN"]["value"])
    wf_ref, wr_ref = params["wfRef"]["value"], params["wrRef"]["value"]

    # ---- 1. optimisation ---------------------------------------------------------------------
    t1 = time.time()
    f = O.TbarEvaluator(track, veh, mu_r, p_r, nq, npq)
    w, Z, (gi, gj) = O.grid_search(f, gn)
    print(f"  grid {gn}x{gn}: best node ({w[gi]:.2f}, {w[gj]:.2f}) Tbar = {Z[gi, gj]:.5f} s  [{time.time() - t1:.0f} s]")
    Znom = O.nominal_surface(track, veh, w, w)
    res, path = O.nelder_mead(f, [w[gi], w[gj]])
    a_star = np.clip(res.x, 0.0, 1.0)
    tbar_star = f(a_star)
    print(f"  Nelder-Mead: a* = ({a_star[0]:.5f}, {a_star[1]:.5f}), Tbar* = {tbar_star:.6f} s, "
          f"{res.nit} it, {res.nfev} ev  [{time.time() - t1:.0f} s]")
    hstep = 0.02
    interior = bool(np.all(a_star > hstep) and np.all(a_star < 1 - hstep))
    H, eig = O.hessian_fd(f, a_star, hstep) if interior else (np.full((2, 2), np.nan), np.full(2, np.nan))
    # nominal (mu = p = 1) optimum, for comparison with the optimum of the expectation
    def f_nom(x):
        x = np.clip(x, 0, 1)
        return float(I.lap_times(track, I.make_batch(x[0], x[1], 1.0, 1.0, veh), veh)[0])
    ni, nj = np.unravel_index(int(np.argmin(Znom)), Znom.shape)
    res_nom, _ = O.nelder_mead(f_nom, [w[ni], w[nj]])
    a_nom = np.clip(res_nom.x, 0.0, 1.0)
    tbar_at_nom = f(a_nom)

    # ---- 2. triple integrals (reference and optimum) ----------------------------------------
    ti_ref = I.triple_integral(track, veh, wf_ref, wr_ref, mu_r, p_r, nq, npq, profiles=True)
    ti_opt = I.triple_integral(track, veh, a_star[0], a_star[1], mu_r, p_r, nq, npq, profiles=True)
    tbar_ref = ti_ref["Tbar"]
    improvement = (tbar_ref - ti_opt["Tbar"]) / tbar_ref * 100.0
    print(f"  Tbar_ref = {tbar_ref:.6f} s, Tbar* = {ti_opt['Tbar']:.6f} s, improvement = {improvement:.4f} %")

    # ---- 3. convergence and Fubini (reference setup) ----------------------------------------
    t1 = time.time()
    conv_g = I.gauss_convergence(track, veh, wf_ref, wr_ref, mu_r, p_r)
    conv_s = I.s_convergence(track, veh, [(wf_ref, wr_ref), (a_star[0], a_star[1])], mu_r, p_r, n_q=nq)
    fub_d = I.fubini_discrete(ti_ref["invV"], track.h, ti_ref["muWeights"], ti_ref["pWeights"], ti_ref["dmu"], ti_ref["dp"])
    fub_i = I.fubini_independent(track, veh, wf_ref, wr_ref, mu_r, p_r, tbar_ref)
    print(f"  convergence + Fubini  [{time.time() - t1:.0f} s]")

    # ---- 4. analytic example -----------------------------------------------------------------
    an = A.build(track, veh, wf_ref, wr_ref, mu_r, p_r, tbar_ref, nominal_r["lapTime"])
    print(f"  analytic Tbar = {an['closedForm']['Tbar']:.6f} s (SymPy {an['sympy']['value']:.6f}, "
          f"numeric {an['numericSimplified']:.6f})")

    # ---- 5. candidates -------------------------------------------------------------------------
    cand_def = [
        ("aStar", "Setup ótimo do modelo (a*)", a_star[0], a_star[1]),
        ("ref", "Configuração de referência do modelo", wf_ref, wr_ref),
        ("minDrag", "Arrasto mínimo (asas no nível 0)", 0.0, 0.0),
        ("maxDownforce", "Downforce máxima (asas no nível 1)", 1.0, 1.0),
        ("frontHeavy", "Asa dianteira carregada (balanço à frente)", 1.0, 0.0),
        ("rearHeavy", "Asa traseira carregada (balanço atrás)", 0.0, 1.0),
    ]
    for tag, lab, wr_c in (("balancedLow", "Equilibrado, baixa downforce", 0.15),
                           ("balancedMid", "Equilibrado, downforce média", 0.45),
                           ("balancedHigh", "Equilibrado, alta downforce", 0.95)):
        cand_def.append((tag, lab, float(np.clip(O.balanced_wf(wr_c, veh), 0, 1)), wr_c))
    tb_c = f.many([c[2] for c in cand_def], [c[3] for c in cand_def])
    tn_c = I.lap_times(track, I.make_batch(np.array([c[2] for c in cand_def]), np.array([c[3] for c in cand_def]),
                                           1.0, 1.0, veh), veh)
    candidates = []
    for (tag, lab, cwf, cwr), tb, tn in zip(cand_def, tb_c, tn_c):
        d = O.describe_setup(cwf, cwr, veh)
        d.update({"id": tag, "label": lab, "Tbar": float(tb), "Tnominal": float(tn),
                  "deltaVsRef": float(tb - tbar_ref), "deltaVsRefPct": float((tb - tbar_ref) / tbar_ref * 100),
                  "vTerminal": float(terminal_speed(d["CLA"], d["CDA"], 1.0, veh))})
        candidates.append(d)
    order = np.argsort([c["Tbar"] for c in candidates])
    for rank, k in enumerate(order, 1):
        candidates[k]["rank"] = rank

    # ---- 6. robustness of the optimum to the hypotheses (grid 21x21, Gauss 4x4) --------------
    t1 = time.time()
    variants = [("base", {}, None), ("kBalance x0.5", {"kBalance": 0.5}, None), ("kBalance x2", {"kBalance": 2.0}, None),
                ("arrasto das asas x0.8", {"dragQuadF": 0.8, "dragQuadR": 0.8}, None),
                ("arrasto das asas x1.25", {"dragQuadF": 1.25, "dragQuadR": 1.25}, None),
                ("mu0 -5 %", {"mu0": 0.95}, None), ("mu0 +5 %", {"mu0": 1.05}, None),
                ("phiDeploy 0.4", {"phiDeploy": 0.8}, None), ("phiDeploy 0.6", {"phiDeploy": 1.2}, None),
                ("sigmaKappa 4 m", {}, 4.0), ("sigmaKappa 12 m", {}, 12.0)]
    robust = []
    for name, scale, sig in variants:
        pv = json.loads(json.dumps(params))
        for k, fac in scale.items():
            pv[k]["value"] = pv[k]["value"] * fac
        vv = vehicle_from(pv)
        tv = track if sig is None else load_track(sig)
        fv = O.TbarEvaluator(tv, vv, mu_r, p_r, 4, 4)
        wv, Zv, (vi, vj) = O.grid_search(fv, gn)
        k_ref = int(round(wf_ref * (gn - 1))), int(round(wr_ref * (gn - 1)))
        robust.append({"variant": name, "aStarGrid": [float(wv[vi]), float(wv[vj])], "TbarStarGrid": float(Zv[vi, vj]),
                       "TbarRef": float(Zv[k_ref]), "improvementPct": float((Zv[k_ref] - Zv[vi, vj]) / Zv[k_ref] * 100)})
    print(f"  robustness ({len(variants)} variants)  [{time.time() - t1:.0f} s]")

    # ---- 7. write JSON -----------------------------------------------------------------------
    common = {"status": status, "generatedAt": now_iso()}
    dom = {"L": track.length, "mu": list(mu_r), "p": list(p_r), "dmu": mu_r[1] - mu_r[0], "dp": p_r[1] - p_r[0],
           "volume": track.length * (mu_r[1] - mu_r[0]) * (p_r[1] - p_r[0]), "volumeUnit": "m",
           "weight": "uniforme: densidade 1/(Δμ Δp) em [μ1,μ2]×[p1,p2] ⇒ T̄ = E[T(μ,p)]"}
    write_json("triple-integral.json", {
        **common,
        "description": "T̄(a) = (1/(Δμ Δp)) ∭_D 1/v(s,μ,p;a) ds dμ dp, D = [0,L]×[μ1,μ2]×[p1,p2]. Com peso "
                       "uniforme, T̄ é o tempo de volta ESPERADO nas condições estudadas (não é garantia de mínimo global).",
        "latex": r"\bar T(\mathbf a)=\frac{1}{\Delta\mu\,\Delta p}\iiint_D\frac{1}{v(s,\mu,p;\mathbf a)}\,dV,\quad dV=ds\,d\mu\,dp",
        "domain": dom,
        "quadrature": {"s": f"regra do trapézio periódica, N = {track.n}, h = {track.h:.6f} m (Simpson como verificação)",
                       "mu": f"Gauss–Legendre, n = {nq}", "p": f"Gauss–Legendre, n = {npq}",
                       "matrixIndex": "T[i][j] = tempo no nó (μ_i, p_j); Tmu[j] = média em μ; Tp[i] = média em p"},
        "reference": setup_block(track, veh, wf_ref, wr_ref, ti_ref, "configuração de referência do modelo"),
        "optimal": setup_block(track, veh, a_star[0], a_star[1], ti_opt, "setup ótimo do modelo (a*)"),
        "convergence": {"gauss": conv_g, "s": conv_s,
                        "notes": "gauss: n×n nós em (μ,p), erro contra n = 16 (patamar ~1e-5 s: T(μ,p) calculado numa grade "
                                 "discreta em s tem pequenas quinas, não é analítico). s: modelo inteiro em grades "
                                 "ANINHADAS (h = 10, 4, 2, 1, 0,5 m; solver de Heun em u = v² + trapézio); Tbar[0] = "
                                 "referência, Tbar[1] = a*, difference = Tbar[0] - Tbar[1]."},
        "fubini": {"discreteOrders": fub_d,
                   "maxDiscreteDiff": float(max(r["value"] for r in fub_d) - min(r["value"] for r in fub_d)),
                   "independentRules": fub_i,
                   "maxIndependentDiff": float(max(abs(r["diffVsGauss"]) for r in fub_i)),
                   "notes": "discreteOrders: a mesma soma tensorial nas 3! ordens (Fubini discreto, igualdade até o "
                            "arredondamento). independentRules: ordens diferentes com regras diferentes (Simpson × Gauss); "
                            "a concordância está no nível do erro de quadratura."},
    })
    surf_desc = "Tbar[i][j] = T̄(w_f = wf[i], w_r = wr[j]) (s); TnominalSurface idem com μ = p = 1."
    write_json("optimization.json", {
        **common,
        "description": "a* = argmin T̄(a) em [0,1]²: grade + Nelder–Mead. A busca dá evidência, não prova, de mínimo global. "
                       "(w_f, w_r) são coordenadas normalizadas DO MODELO, sem mapeamento quantitativo para o jogo.",
        "method": {"grid": f"{gn}×{gn}", "local": "Nelder–Mead (scipy), xatol = 1e-4, fatol = 1e-6",
                   "quadrature": f"Gauss–Legendre {nq}×{npq} em (μ, p), trapézio em s"},
        "wf": rnd(w, 6), "wr": rnd(w, 6), "Tbar": rnd(Z, 7), "TnominalSurface": rnd(Znom, 7), "surfaceIndex": surf_desc,
        "TbarRange": [float(Z.min()), float(Z.max())],
        "gridBest": {"wf": float(w[gi]), "wr": float(w[gj]), "Tbar": float(Z[gi, gj])},
        "aStar": {"wf": float(a_star[0]), "wr": float(a_star[1])}, "TbarStar": float(ti_opt["Tbar"]),
        "aRef": {"wf": wf_ref, "wr": wr_ref, "label": "configuração de referência do modelo"}, "TbarRef": float(tbar_ref),
        "improvementVsRefS": float(tbar_ref - ti_opt["Tbar"]), "improvementVsRefPct": float(improvement),
        "aStarSetup": O.describe_setup(a_star[0], a_star[1], veh),
        "nelderMead": {"iterations": int(res.nit), "evaluations": int(res.nfev), "success": bool(res.success),
                       "message": str(res.message), "start": [float(w[gi]), float(w[gj])], "path": rnd(np.array(path), 6)},
        "hessian": {"step": hstep, "H": rnd(H, 6) if interior else None, "eigenvalues": rnd(eig, 6) if interior else None,
                    "positiveDefinite": bool(interior and np.all(eig > 0)), "interior": interior,
                    "unit": "s (por unidade² de w)"},
        "nominalOptimum": {"description": "argmin do tempo nominal T(a; μ = p = 1), para comparar com o ótimo da esperança",
                           "aStar": {"wf": float(a_nom[0]), "wr": float(a_nom[1])}, "Tnominal": float(res_nom.fun),
                           "TbarAtNominalOptimum": float(tbar_at_nom),
                           "TbarLossVsAStar": float(tbar_at_nom - ti_opt["Tbar"])},
        "balancedLine": {"description": "w_f que zera o desbalanço (β = β0) em função de w_r",
                         "wr": rnd(w, 6), "wf": rnd(np.array([O.balanced_wf(x, veh) for x in w]), 6)},
        "candidates": candidates,
        "robustness": {"description": "Mínimo da grade 21×21 (Gauss 4×4) com uma hipótese alterada por vez.", "rows": robust},
    })
    write_json("analytic-example.json", {
        **common, "status": "model",
        "description": "Exemplo analítico (resolvível à mão) com modelo simplificado separável; verificado com SymPy e "
                       "numericamente. Strings LaTeX compatíveis com KaTeX (vírgula decimal).",
        **{k: (rnd(v, 12) if isinstance(v, float) else v) for k, v in an.items()},
    })
    lap_opt, r_opt = lap_json(track, veh, params, a_star[0], a_star[1], cal_info, "setup ótimo do modelo (a*)")
    write_json("lap-optimal.json", lap_opt)
    return {"aStar": a_star, "TbarStar": ti_opt["Tbar"], "TbarRef": tbar_ref, "improvement": improvement,
            "lapOptimal": r_opt["lapTime"]}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", default="all", choices=["all", "nominal"])
    ap.add_argument("--no-calibration", action="store_true")
    args = ap.parse_args(argv)
    t0 = time.time()
    params, cal_info = load_params(use_calibration=not args.no_calibration)
    print(f"calibration: {cal_info}")
    track, veh, nominal, _ = stage_nominal(params, cal_info)
    if args.stage == "nominal":
        return
    out = stage_full(params, cal_info, track, veh, nominal)
    print(f"  lap (a*, mu = p = 1) = {out['lapOptimal']:.4f} s")
    print(f"done in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
