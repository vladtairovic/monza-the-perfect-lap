"""Every model parameter with value, unit, status, note and source.

Status vocabulary (AGENTS.md):
* ``constant``   - physical constant;
* ``regulation`` - figure taken from the 2026 FIA Formula 1 regulations (public explainers);
* ``hypothesis`` - literature-typical assumption, justified in docs/PHYSICS_MODEL.md;
* ``derived``    - computed from other parameters;
* ``numerical``  - choice of the numerical method (not physics);
* ``calibrated`` - replaced by ``public/data/experiments/calibration.json`` (telemetry agent).

No coefficient here is a quantitative mapping of F1 26 game wing values: the setup vector a = (w_f, w_r)
is a *normalised* model coordinate. Only calibration with telemetry can relate it to the game.
"""
from __future__ import annotations

import copy
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .track import ROOT

CALIBRATION_FILE = ROOT / "public" / "data" / "experiments" / "calibration.json"

SRC_FIA = "FIA 2026 Formula 1 Technical Regulations; formula1.com, 'Explained: 2026 power unit regulations'"
SRC_KATZ = "Katz (1995) Race Car Aerodynamics; Toet (2013) Aeronaut. J. 117; Anderson, Fundamentals of Aerodynamics"
SRC_LAPSIM = "Brayshaw & Harrison (2005) Proc. IMechE D 219; Siegler, Deakin & Crolla (2000) SAE 2000-01-3563"
SRC_TYRE = "Milliken & Milliken (1995) Race Car Vehicle Dynamics; Pacejka (2012) Tyre and Vehicle Dynamics"

KMH = 1.0 / 3.6


def P(value, unit, status, symbol, note, source=""):
    return {"value": value, "unit": unit, "status": status, "symbol": symbol, "note": note, "source": source}


DEFAULT_PARAMS: dict[str, dict] = {
    # --- constants and environment -------------------------------------------------------------
    "g": P(9.80665, "m/s^2", "constant", "g", "Aceleração da gravidade padrão.", "ISO 80000-3"),
    "rho": P(1.16, "kg/m^3", "hypothesis", "\\rho",
             "Densidade do ar: ~25 °C e ~990 hPa (Monza, ~160 m de altitude), gás ideal.", "ISA / p = rho R T"),
    # --- mass ------------------------------------------------------------------------------------
    "massMin": P(768.0, "kg", "regulation", "m_{min}", "Massa mínima 2026 (carro + piloto, sem combustível).", SRC_FIA),
    "fuelMass": P(30.0, "kg", "hypothesis", "m_{fuel}",
                  "Combustível representativo de uma volta lançada em treino/qualificação.", ""),
    # --- tyres -----------------------------------------------------------------------------------
    "mu0": P(1.75, "-", "hypothesis", "\\mu_0",
             "Coeficiente de atrito nominal pneu–pista (slick, pista seca, pneu na janela térmica). "
             "Valores típicos de F1: 1,6–1,9.", SRC_TYRE),
    "beta0": P(0.45, "-", "hypothesis", "\\beta_0",
               "Fração estática de carga no eixo dianteiro = balanço aerodinâmico ideal (mantém o "
               "equilíbrio do carro constante com a velocidade).", SRC_TYRE),
    "kBalance": P(1.0 / (2.0 * 0.55 * 0.10), "-", "hypothesis", "k_b",
                  "Penalidade de aderência por desbalanço: mu_eff = mu (1 - k_b (beta - beta0)^2). "
                  "k_b = 1/(2 (1 - beta0) Delta_m) com Delta_m = 0,10: iguala a perda do modelo de dois eixos "
                  "(o eixo traseiro satura antes; carga aerodinâmica = peso) em |beta - beta0| = 0,10.", SRC_TYRE),
    "Crr": P(0.012, "-", "hypothesis", "C_{rr}", "Coeficiente de resistência ao rolamento (aplicado à carga normal total).", SRC_TYRE),
    # --- power unit ------------------------------------------------------------------------------
    "PICE": P(400e3, "W", "regulation", "P_{ICE}", "Potência do motor a combustão (~400 kW, limite de fluxo de energia 2026).", SRC_FIA),
    "PK": P(350e3, "W", "regulation", "P_{K}", "Potência máxima do MGU-K em 2026.", SRC_FIA),
    "vTaperStart": P(290.0 * KMH, "m/s", "regulation", "v_{1}", "Início da redução da potência do MGU-K (290 km/h).", SRC_FIA),
    "vTaperEnd": P(355.0 * KMH, "m/s", "regulation", "v_{2}",
                   "Potência do MGU-K nula a 355 km/h. A forma LINEAR entre v1 e v2 é hipótese.", SRC_FIA),
    "phiDeploy": P(0.5, "-", "hypothesis", "\\varphi",
                   "Fração média da potência elétrica disponível ao longo da volta, limitada pela energia "
                   "recuperável (<= 8,5 MJ/volta). Verificada a posteriori (energia implantada na volta).", SRC_FIA),
    "etaDrive": P(0.93, "-", "hypothesis", "\\eta", "Eficiência da transmissão (motor -> roda).", ""),
    "energyRecoveryMax": P(8.5e6, "J", "regulation", "E_{rec}", "Energia máxima recuperável por volta (verificação).", SRC_FIA),
    # --- aerodynamic map a = (w_f, w_r) -> (C_L A, C_D A, beta) -------------------------------
    "CLA0": P(2.90, "m^2", "hypothesis", "C_LA_0",
              "Downforce do assoalho/carroceria (asas no nível 0). Faixa resultante C_LA = 2,9–4,4 m^2: baixa/média "
              "downforce, coerente com a redução de ~30 % prevista para 2026.", SRC_KATZ),
    "frontShare0": P(0.43, "-", "hypothesis", "b_0", "Fração dianteira da downforce do assoalho/carroceria.", SRC_KATZ),
    "lambdaF": P(0.80, "m^2", "hypothesis", "\\lambda_f",
                 "Ganho de C_LA da asa dianteira entre w_f = 0 e 1 (linear). Escolhido para que, para todo w_r em [0,1], "
                 "exista w_f em [0,1] com beta = beta0 (a asa dianteira é o ajuste fino do balanço).", SRC_KATZ),
    "lambdaR": P(0.70, "m^2", "hypothesis", "\\lambda_r", "Ganho de C_LA da asa traseira entre w_r = 0 e 1 (linear).", SRC_KATZ),
    "CDA0": P(0.69, "m^2", "hypothesis", "C_DA_0",
              "Arrasto sem a parcela parabólica das asas (valor efetivo médio da volta: os modos aerodinâmicos "
              "ativos de 2026 não são modelados separadamente). Resulta C_DA(a_ref) = 0,873 m^2.", SRC_KATZ),
    "dragQuadF": P(0.80 / 12.0, "m^2", "hypothesis", "D_f",
                   "Polar parabólica da asa dianteira: eficiência incremental dC_LA/dC_DA = lambda_f / (2 D_f (w_f - m_f)) "
                   "decresce de 12 (w_f = 0) a 4 (w_f = 1).", SRC_KATZ),
    "dragQuadR": P(0.70 / 6.0, "m^2", "hypothesis", "D_r",
                   "Polar parabólica da asa traseira: eficiência incremental decresce de 6 (w_r = 0) a 2 (w_r = 1).", SRC_KATZ),
    "wMinDragF": P(-0.5, "-", "hypothesis", "m_f",
                   "Vértice da polar da asa dianteira (fora do domínio); fixa a razão 3:1 entre as eficiências "
                   "incrementais em w = 0 e w = 1.", SRC_KATZ),
    "wMinDragR": P(-0.5, "-", "hypothesis", "m_r", "Vértice da polar da asa traseira (fora do domínio).", SRC_KATZ),
    # --- integration domain ----------------------------------------------------------------------
    "muMin": P(0.90, "-", "hypothesis", "\\mu_1", "Limite inferior do fator relativo de aderência (pista/pneu desfavoráveis).", ""),
    "muMax": P(1.10, "-", "hypothesis", "\\mu_2", "Limite superior do fator relativo de aderência.", ""),
    "pMin": P(0.92, "-", "hypothesis", "p_1", "Limite inferior do fator relativo de potência (implantação de energia reduzida).", ""),
    "pMax": P(1.04, "-", "hypothesis", "p_2", "Limite superior do fator relativo de potência.", ""),
    # --- numerics --------------------------------------------------------------------------------
    "sigmaKappa": P(8.0, "m", "numerical", "\\sigma_\\kappa",
                    "Filtro gaussiano periódico adicional da curvatura (remove ruído de poligonização de "
                    "20–30 m de comprimento de onda; preserva \\int kappa ds = -2 pi).", ""),
    "vCap": P(150.0, "m/s", "numerical", "v_{cap}",
              "Representação numérica de v_c = +infinito (trecho não limitado por aderência).", ""),
    "nMu": P(8, "-", "numerical", "n_\\mu", "Pontos de Gauss–Legendre em mu.", ""),
    "nP": P(8, "-", "numerical", "n_p", "Pontos de Gauss–Legendre em p.", ""),
    "gridN": P(21, "-", "numerical", "n_{grid}", "Resolução da grade de busca em cada eixo de a = (w_f, w_r).", ""),
    "wfRef": P(0.5, "-", "hypothesis", "w_{f,ref}", "Configuração de referência do modelo (NÃO é o setup padrão do jogo).", ""),
    "wrRef": P(0.5, "-", "hypothesis", "w_{r,ref}", "Configuração de referência do modelo (NÃO é o setup padrão do jogo).", ""),
}


@dataclass
class Vehicle:
    """Numeric parameter set used by the simulator (built from the registry)."""

    g: float
    rho: float
    mass: float
    mu0: float
    beta0: float
    kBalance: float
    Crr: float
    PICE: float
    PK: float
    vTaperStart: float
    vTaperEnd: float
    phiDeploy: float
    etaDrive: float
    CLA0: float
    frontShare0: float
    lambdaF: float
    lambdaR: float
    CDA0: float
    dragQuadF: float
    dragQuadR: float
    wMinDragF: float
    wMinDragR: float
    vCap: float
    # calibration offsets (zero unless calibration.json supplies values)
    dCLA: float = 0.0
    dCDA: float = 0.0


def vehicle_from(params: dict) -> Vehicle:
    v = {k: params[k]["value"] for k in params}
    return Vehicle(
        g=v["g"], rho=v["rho"], mass=v["massMin"] + v["fuelMass"], mu0=v["mu0"], beta0=v["beta0"],
        kBalance=v["kBalance"], Crr=v["Crr"], PICE=v["PICE"], PK=v["PK"], vTaperStart=v["vTaperStart"],
        vTaperEnd=v["vTaperEnd"], phiDeploy=v["phiDeploy"], etaDrive=v["etaDrive"], CLA0=v["CLA0"],
        frontShare0=v["frontShare0"], lambdaF=v["lambdaF"], lambdaR=v["lambdaR"], CDA0=v["CDA0"],
        dragQuadF=v["dragQuadF"], dragQuadR=v["dragQuadR"], wMinDragF=v["wMinDragF"],
        wMinDragR=v["wMinDragR"], vCap=v["vCap"],
        dCLA=float(v.get("dCLA", 0.0)), dCDA=float(v.get("dCDA", 0.0)),
    )


def aero(wf, wr, veh: Vehicle):
    """Setup map a = (w_f, w_r) in [0,1]^2 -> (C_L A, C_D A, beta, balance factor).

    C_L A = C_LA0 + lambda_f w_f + lambda_r w_r                                  (linear lift)
    C_D A = C_DA0 + D_f (w_f - m_f)^2 + D_r (w_r - m_r)^2                       (parabolic polar)
    beta  = (b_0 C_LA0 + lambda_f w_f) / C_L A                                  (front downforce share)
    f_b   = 1 - k_b (beta - beta_0)^2                                           (grip factor)
    """
    wf = np.asarray(wf, dtype=float)
    wr = np.asarray(wr, dtype=float)
    cla = veh.CLA0 + veh.lambdaF * wf + veh.lambdaR * wr + veh.dCLA
    cda = veh.CDA0 + veh.dragQuadF * (wf - veh.wMinDragF) ** 2 + veh.dragQuadR * (wr - veh.wMinDragR) ** 2 + veh.dCDA
    beta = (veh.frontShare0 * veh.CLA0 + veh.lambdaF * wf) / cla
    fb = 1.0 - veh.kBalance * (beta - veh.beta0) ** 2
    return cla, cda, beta, fb


def domain(params: dict):
    v = lambda k: params[k]["value"]  # noqa: E731
    return (v("muMin"), v("muMax")), (v("pMin"), v("pMax"))


def _num(x):
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        return float(x)
    if isinstance(x, dict) and isinstance(x.get("value"), (int, float)):
        return float(x["value"])
    return None


def _find(d: dict, keys):
    for k in keys:
        if k in d:
            n = _num(d[k])
            if n is not None:
                return n
    for sub in ("fitted", "params", "parameters", "results"):
        if isinstance(d.get(sub), dict):
            n = _find(d[sub], keys)
            if n is not None:
                return n
    return None


def apply_calibration(params: dict, path: Path | str = CALIBRATION_FILE):
    """Optional override from the telemetry calibration (science/telemetry/calibrate.py).

    Accepted (any of the key spellings, numbers or {"value": x}): ``mu`` | ``mu0`` (absolute friction
    coefficient), ``CLA`` | ``ClA`` | ``CzA`` (m^2), ``CDA`` | ``CdA`` | ``CxA`` (m^2), optional
    ``referenceSetup: {wf, wr}`` (normalised model coordinates at which CLA/CDA were measured; default
    a_ref). CLA/CDA shift the aero map by constant offsets so that the polar passes through the
    calibrated point; the wing *sensitivities* stay hypotheses. Ignored when the file is absent or its
    status is "pending". Returns (params, info).
    """
    path = Path(path)
    try:
        shown = path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        shown = path.as_posix()
    info = {"file": shown, "used": False, "replaced": []}
    if not path.exists():
        info["reason"] = "arquivo ausente"
        return params, info
    try:
        with open(path, "r", encoding="utf-8") as f:
            cal = json.load(f)
    except (OSError, ValueError) as exc:  # malformed file: keep the model, report why
        info["reason"] = f"arquivo inválido: {exc}"
        return params, info
    if str(cal.get("status", "")).lower() in ("pending", "", "none"):
        info["reason"] = f"status = {cal.get('status')!r}"
        return params, info
    out = copy.deepcopy(params)
    mu = _find(cal, ["mu0", "mu", "muNominal", "frictionCoefficient"])
    cla = _find(cal, ["CLA", "ClA", "CzA", "C_LA"])
    cda = _find(cal, ["CDA", "CdA", "CxA", "C_DA"])
    ref = cal.get("referenceSetup") or {}
    wf = float(ref.get("wf", out["wfRef"]["value"]))
    wr = float(ref.get("wr", out["wrRef"]["value"]))
    veh = vehicle_from(out)
    cla_model, cda_model, _, _ = aero(wf, wr, veh)
    if mu is not None:
        out["mu0"].update(value=mu, status="calibrated", source=info["file"])
        info["replaced"].append("mu0")
    if cla is not None:
        out["dCLA"] = P(float(cla - cla_model), "m^2", "calibrated", "\\Delta C_LA",
                        f"Offset para C_LA({wf},{wr}) = {cla} m^2 (calibração).", info["file"])
        info["replaced"].append("CLA")
    if cda is not None:
        out["dCDA"] = P(float(cda - cda_model), "m^2", "calibrated", "\\Delta C_DA",
                        f"Offset para C_DA({wf},{wr}) = {cda} m^2 (calibração).", info["file"])
        info["replaced"].append("CDA")
    info["used"] = bool(info["replaced"])
    info["calibrationStatus"] = cal.get("status")
    return out, info


def load_params(use_calibration: bool = True):
    params = copy.deepcopy(DEFAULT_PARAMS)
    info = {"used": False, "replaced": [], "reason": "desativado"}
    if use_calibration:
        params, info = apply_calibration(params)
    return params, info
