"""Analytic (hand-solvable) example: separable simplified model.

Simplified model (no aerodynamics, no acceleration phases):
  straights   v = p V_R                       (V_R = straight-line terminal speed of the reference setup)
  corner k    v = sqrt(mu mu0 g R_k)          (circular arc of radius R_k, friction limited, no downforce)

  Tbar_an = 1/(dmu dp) int_{p1}^{p2} int_{mu1}^{mu2} int_0^L ds/v  dmu dp
          = (L_R / V_R) ln(p2/p1)/dp  +  sum_k L_k / sqrt(mu0 g R_k) * 2 (sqrt(mu2) - sqrt(mu1)) / dmu

Segment definition from the real track data: corner k = nodes with sStart_k <= s_i < sEnd_k of the eleven
numbered corners T1..T11 of the line file (the Serraglio kink K1 is taken flat out, i.e. part of the
straights); L_k = (number of nodes) * h; equivalent radius R_k = L_k / |Delta psi_k| with the turning angle
Delta psi_k = |h sum kappa_i| (an arc with the same length and the same total turning). L_R = L - sum L_k.
"""
from __future__ import annotations

import math

import numpy as np
import sympy as sp

from .integrals import gauss_legendre
from .lapsim import terminal_speed
from .params import Vehicle, aero
from .track import Track


def segments(track: Track) -> dict:
    corners = []
    in_corner = np.zeros(track.n, dtype=bool)
    for c in track.corners:
        if not str(c.get("id", "")).startswith("T"):
            continue
        idx = np.nonzero((track.s >= c["sStart"]) & (track.s < c["sEnd"]))[0]
        in_corner[idx] = True
        lk = idx.size * track.h
        dpsi = abs(track.h * track.kappa[idx].sum())
        corners.append({"id": c["id"], "name": c.get("name", c["id"]), "i0": int(idx[0]), "i1": int(idx[-1]),
                        "sStart": float(track.s[idx[0]]), "sEnd": float(track.s[idx[-1]] + track.h),
                        "L": float(lk), "turnRad": float(dpsi), "turnDeg": float(np.degrees(dpsi)),
                        "R": float(lk / dpsi)})
    lr = float((~in_corner).sum() * track.h)
    return {"corners": corners, "LR": lr, "mask": in_corner, "L": track.length}


def closed_form(LR, VR, corners, mu0, g, mu_range, p_range) -> dict:
    (m1, m2), (p1, p2) = mu_range, p_range
    dmu, dp = m2 - m1, p2 - p1
    straight = (LR / VR) * math.log(p2 / p1) / dp
    fac_mu = 2.0 * (math.sqrt(m2) - math.sqrt(m1)) / dmu
    corner_terms = [c["L"] / math.sqrt(mu0 * g * c["R"]) * fac_mu for c in corners]
    nominal = LR / VR + sum(c["L"] / math.sqrt(mu0 * g * c["R"]) for c in corners)
    return {"Tbar": straight + sum(corner_terms), "straightTerm": straight, "cornerTerms": corner_terms,
            "factorP": math.log(p2 / p1) / dp, "factorMu": fac_mu, "Tnominal": nominal}


def sympy_verify(LR, VR, corners, mu0, g, mu_range, p_range) -> dict:
    """Symbolic triple integral (each corner is a constant integrand on [0, L_k])."""
    s, mu, p = sp.symbols("s mu p", positive=True)
    LRs, VRs, mu0s, gs = sp.symbols("L_R V_R mu_0 g", positive=True)
    m1, m2, p1, p2 = (sp.nsimplify(x) for x in (*mu_range, *p_range))
    Ls = sp.symbols(f"L_1:{len(corners) + 1}", positive=True)
    Rs = sp.symbols(f"R_1:{len(corners) + 1}", positive=True)
    inner = sp.integrate(1 / (p * VRs), (s, 0, LRs)) + sum(
        sp.integrate(1 / sp.sqrt(mu * mu0s * gs * R), (s, 0, L)) for L, R in zip(Ls, Rs))
    i_mu = sp.integrate(inner, (mu, m1, m2))
    i_p = sp.integrate(i_mu, (p, p1, p2))
    tbar = sp.simplify(i_p / ((m2 - m1) * (p2 - p1)))
    closed = (LRs / VRs) * sp.log(p2 / p1) / (p2 - p1) + sum(
        L / sp.sqrt(mu0s * gs * R) * 2 * (sp.sqrt(m2) - sp.sqrt(m1)) / (m2 - m1) for L, R in zip(Ls, Rs))
    diff = sp.simplify(tbar - closed)
    subs = {LRs: LR, VRs: VR, mu0s: mu0, gs: g}
    subs.update({L: c["L"] for L, c in zip(Ls, corners)})
    subs.update({R: c["R"] for R, c in zip(Rs, corners)})
    val = float(sp.N(tbar.subs(subs), 30))
    return {"value": val, "symbolicDifference": str(diff), "innerIntegral": sp.latex(inner),
            "muIntegralLatex": sp.latex(sp.simplify(i_mu)), "resultLatex": sp.latex(tbar)}


def numeric_simplified(track: Track, seg: dict, VR, mu0, g, mu_range, p_range, n=8) -> float:
    """Same triple integral evaluated numerically on the track grid (trapezoid in s, Gauss in mu, p)."""
    mu, wmu = gauss_legendre(n, *mu_range)
    p, wp = gauss_legendre(n, *p_range)
    radius = np.zeros(track.n)
    for c in seg["corners"]:
        radius[c["i0"]:c["i1"] + 1] = c["R"]
    corner = seg["mask"]
    M, PP = np.meshgrid(mu, p, indexing="ij")
    inv_v = np.where(corner[:, None, None], 1.0 / np.sqrt(M[None] * mu0 * g * np.where(corner, radius, 1.0)[:, None, None]),
                     1.0 / (PP[None] * VR))
    T = track.h * inv_v.sum(axis=0)
    dmu, dp = mu_range[1] - mu_range[0], p_range[1] - p_range[0]
    return float((wmu[:, None] * wp[None, :] * T).sum() / (dmu * dp))


def fmt(x, nd=4):
    return f"{x:.{nd}f}".replace(".", "{,}")


def build(track: Track, veh: Vehicle, wf_ref, wr_ref, mu_range, p_range, tbar_full: float, t_full_nominal: float) -> dict:
    seg = segments(track)
    cla, cda, _, _ = (float(x) for x in aero(wf_ref, wr_ref, veh))
    VR = terminal_speed(cla, cda, 1.0, veh)
    mu0, g = veh.mu0, veh.g
    cf = closed_form(seg["LR"], VR, seg["corners"], mu0, g, mu_range, p_range)
    sy = sympy_verify(seg["LR"], VR, seg["corners"], mu0, g, mu_range, p_range)
    num = numeric_simplified(track, seg, VR, mu0, g, mu_range, p_range)
    (m1, m2), (p1, p2) = mu_range, p_range
    sum_corner_coeff = sum(c["L"] / math.sqrt(mu0 * g * c["R"]) for c in seg["corners"])
    # variant B: v = p^(1/3) V_R (power-limited straight: P ~ v^3)
    fac_p_b = 1.5 * (p2 ** (2 / 3) - p1 ** (2 / 3)) / (p2 - p1)
    tbar_b = seg["LR"] / VR * fac_p_b + sum_corner_coeff * cf["factorMu"]
    corners_tab = []
    for c, term in zip(seg["corners"], cf["cornerTerms"]):
        vk = math.sqrt(mu0 * g * c["R"])
        corners_tab.append({**{k: c[k] for k in ("id", "name", "sStart", "sEnd", "L", "turnDeg", "R")},
                            "vNominal": vk, "tNominal": c["L"] / vk, "tAveraged": term})
    LR = seg["LR"]
    steps = [
        {"id": "model", "title": "Modelo simplificado separável",
         "latex": r"v(s,\mu,p)=\begin{cases} p\,V_R, & s\in\text{retas}\\ \sqrt{\mu\,\mu_0\,g\,R_k}, & s\in\text{curva }k\end{cases}",
         "note": "Sem aerodinâmica e sem fases de aceleração/frenagem: em cada trecho o integrando 1/v é constante em s."},
        {"id": "integral", "title": "Integral tripla normalizada",
         "latex": r"\bar T=\frac{1}{\Delta\mu\,\Delta p}\int_{p_1}^{p_2}\!\int_{\mu_1}^{\mu_2}\!\int_{0}^{L}\frac{ds}{v(s,\mu,p)}\,d\mu\,dp,\qquad dV=ds\,d\mu\,dp"},
        {"id": "s", "title": "1º passo: integral em s (integrando constante por trechos)",
         "latex": r"\int_0^L\frac{ds}{v}=\frac{L_R}{p\,V_R}+\sum_{k=1}^{11}\frac{L_k}{\sqrt{\mu\,\mu_0\,g\,R_k}}",
         "note": "Unidades: m / (m/s) = s."},
        {"id": "mu", "title": "2º passo: integral em μ (regra da potência)",
         "latex": r"\frac{1}{\Delta\mu}\int_{\mu_1}^{\mu_2}\mu^{-1/2}\,d\mu=\frac{1}{\Delta\mu}\Big[2\sqrt{\mu}\Big]_{\mu_1}^{\mu_2}=\frac{2\left(\sqrt{\mu_2}-\sqrt{\mu_1}\right)}{\Delta\mu}",
         "value": cf["factorMu"], "unit": "-",
         "note": "O termo das retas não depende de μ: sua média em μ é ele mesmo."},
        {"id": "p", "title": "3º passo: integral em p (logaritmo)",
         "latex": r"\frac{1}{\Delta p}\int_{p_1}^{p_2}\frac{dp}{p}=\frac{1}{\Delta p}\Big[\ln p\Big]_{p_1}^{p_2}=\frac{\ln(p_2/p_1)}{\Delta p}",
         "value": cf["factorP"], "unit": "-",
         "note": "O termo das curvas não depende de p: sua média em p é ele mesmo."},
        {"id": "result", "title": "Resultado fechado",
         "latex": r"\bar T=\frac{L_R}{V_R}\,\frac{\ln(p_2/p_1)}{\Delta p}+\left(\sum_{k=1}^{11}\frac{L_k}{\sqrt{\mu_0\,g\,R_k}}\right)\frac{2\left(\sqrt{\mu_2}-\sqrt{\mu_1}\right)}{\Delta\mu}"},
        {"id": "data", "title": "Dados extraídos da linha de corrida",
         "latex": (rf"L_R={fmt(LR, 1)}\ \mathrm{{m}},\quad V_R={fmt(VR, 3)}\ \mathrm{{m/s}}\ ({fmt(VR * 3.6, 1)}\ \mathrm{{km/h}}),"
                   rf"\quad \sum_k \frac{{L_k}}{{\sqrt{{\mu_0 g R_k}}}}={fmt(sum_corner_coeff, 4)}\ \mathrm{{s}}"),
         "note": "L_k = comprimento da curva k (nós com sStart <= s < sEnd), R_k = L_k/|Δψ_k| (arco equivalente). "
                 "V_R = velocidade terminal da configuração de referência (balanço potência = arrasto + rolamento)."},
        {"id": "numbers", "title": "Substituição numérica",
         "latex": (rf"\bar T=\frac{{{fmt(LR, 1)}}}{{{fmt(VR, 3)}}}\cdot{fmt(cf['factorP'], 6)}+{fmt(sum_corner_coeff, 4)}\cdot{fmt(cf['factorMu'], 6)}"
                   rf"={fmt(cf['straightTerm'], 4)}+{fmt(sum(cf['cornerTerms']), 4)}={fmt(cf['Tbar'], 4)}\ \mathrm{{s}}"),
         "value": cf["Tbar"], "unit": "s"},
        {"id": "check", "title": "Verificação",
         "latex": (rf"\bar T_{{\text{{SymPy}}}}={fmt(sy['value'], 6)}\ \mathrm{{s}},\quad \bar T_{{\text{{numérico}}}}={fmt(num, 6)}\ \mathrm{{s}},"
                   rf"\quad \bar T_{{\text{{modelo completo}}}}={fmt(tbar_full, 4)}\ \mathrm{{s}}"),
         "note": "SymPy integra simbolicamente; o valor numérico usa trapézio em s e Gauss–Legendre 8x8 no mesmo modelo simplificado."},
        {"id": "variantB", "title": "Variante: reta limitada por potência (P ∝ v³ ⇒ v = p^{1/3} V_R)",
         "latex": r"\frac{1}{\Delta p}\int_{p_1}^{p_2}p^{-1/3}\,dp=\frac{3\left(p_2^{2/3}-p_1^{2/3}\right)}{2\,\Delta p}",
         "value": fac_p_b, "unit": "-",
         "note": "No modelo completo p multiplica a POTÊNCIA; em velocidade terminal v ∝ p^{1/3} (arrasto dominante), "
                 "por isso a variante B é fisicamente mais próxima do modelo numérico."},
    ]
    return {
        "segments": {"LR": LR, "L": seg["L"], "cornerLengthTotal": seg["L"] - LR, "corners": corners_tab},
        "VR": VR, "VRkmh": VR * 3.6, "mu0": mu0, "g": g, "muRange": list(mu_range), "pRange": list(p_range),
        "closedForm": cf, "sympy": sy, "numericSimplified": num,
        "relDiffSympy": abs(sy["value"] - cf["Tbar"]) / cf["Tbar"],
        "relDiffNumeric": abs(num - cf["Tbar"]) / cf["Tbar"],
        "variantB": {"factorP": fac_p_b, "Tbar": tbar_b},
        "comparison": {"TbarAnalytic": cf["Tbar"], "TbarFullModel": tbar_full, "difference": cf["Tbar"] - tbar_full,
                       "TnominalAnalytic": cf["Tnominal"], "TnominalFullModel": t_full_nominal},
        "steps": steps,
    }
