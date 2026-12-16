"""
MONZA — THE PERFECT LAP · Integral tripla do tempo médio de volta
=================================================================

O que este programa faz
-----------------------
1. Monta o domínio de integração em 3 dimensões:
      s  = posição ao longo da pista (m),       0 ≤ s ≤ 5793
      μ  = fator de aderência dos pneus,       0,95 ≤ μ ≤ 1,05
      p  = fator de potência do motor,         0,98 ≤ p ≤ 1,02
2. Calcula o tempo médio de volta

        T̄ = 1/(Δμ·Δp) · ∭_D  1 / v(s, μ, p)  ds dμ dp

   de três formas que precisam concordar:
      a) pela solução analítica (a mesma das cenas 10–12 da apresentação);
      b) passo a passo, integrando uma dimensão de cada vez (Fubini);
      c) numericamente, com quadratura de Gauss-Legendre.
3. Desenha a integral nas suas 3 dimensões (s, μ, p) e as etapas da integração.

Modelo (dois trechos, como no documento-base)
---------------------------------------------
Nas retas o carro anda perto da velocidade máxima, que depende da potência:
      v_r(p) = V_r · p^(1/3)
Nas curvas a velocidade é limitada pela aderência:
      v_c(μ) = V_c · √μ
Os números vêm de public/data/calculations/pdf-model.json (status "model":
um modelo didático, não telemetria nem medição).

Como rodar
----------
    python -m pip install numpy matplotlib
    python entregas/integral_tripla_3d.py
"""

import numpy as np
import matplotlib.pyplot as plt
from pathlib import Path

# ---------------------------------------------------------------------------
# 1) Dados do problema (copiados do modelo usado na apresentação)
# ---------------------------------------------------------------------------
L_RETAS = 4140.0              # metros de retas
L_CURVAS = 1653.0             # metros de curvas
L_TOTAL = L_RETAS + L_CURVAS  # 5793 m, a volta inteira

V_RETA = 83.32079023912827    # m/s (≈ 300 km/h) com p = 1
V_CURVA = 51.57568541769305   # m/s (≈ 186 km/h) com μ = 1

MU_MIN, MU_MAX = 0.95, 1.05   # aderência varia ±5 %
P_MIN, P_MAX = 0.98, 1.02     # potência varia ±2 %
D_MU = MU_MAX - MU_MIN        # 0,10
D_P = P_MAX - P_MIN           # 0,04
K = 1.0 / (D_MU * D_P)        # 250: transforma a soma em uma MÉDIA sobre μ e p


def velocidade(s, mu, p):
    """Velocidade do carro no ponto s da pista, para uma aderência μ e uma potência p.

    A pista é dividida em dois trechos: primeiro as retas, depois as curvas
    (a ordem não muda a integral, só a soma dos comprimentos importa).
    Funciona com números ou com arrays do numpy.
    """
    s, mu, p = np.broadcast_arrays(s, mu, p)
    nas_retas = s < L_RETAS
    return np.where(nas_retas, V_RETA * p ** (1 / 3), V_CURVA * np.sqrt(mu))


def integrando(s, mu, p):
    """O que está dentro da integral: 1/v = segundos gastos por metro de pista."""
    return 1.0 / velocidade(s, mu, p)


def formatar_volta(segundos):
    """81.749 → '1:21,749' (minutos:segundos,milésimos, como no cronômetro)."""
    minutos = int(segundos // 60)
    resto = segundos - 60 * minutos
    return f"{minutos}:{resto:06.3f}".replace(".", ",")


# ---------------------------------------------------------------------------
# 2a) Solução analítica, igual à das cenas da apresentação
# ---------------------------------------------------------------------------
# Integrando primeiro em s, cada trecho vira "comprimento / velocidade":
#     ∫ ds / v  =  L_r / (V_r · p^(1/3))  +  L_c / (V_c · √μ)
# Cada parcela depende de UM fator só, então a integral dupla em (μ, p) separa:
#     T̄ = K · [ Δμ · (L_r/V_r) · I_p  +  Δp · (L_c/V_c) · I_μ ]
# com as duas integrais auxiliares (regra da potência / por partes):
#     I_p = ∫ p^(-1/3) dp = (3/2) · (p^(2/3)) entre 0,98 e 1,02
#     I_μ = ∫ μ^(-1/2) dμ = 2 · √μ           entre 0,95 e 1,05
T_RETAS = L_RETAS / V_RETA    # tempo nas retas com p = 1  (≈ 49,69 s)
T_CURVAS = L_CURVAS / V_CURVA  # tempo nas curvas com μ = 1 (≈ 32,05 s)

I_p = 1.5 * (P_MAX ** (2 / 3) - P_MIN ** (2 / 3))
I_mu = 2.0 * (np.sqrt(MU_MAX) - np.sqrt(MU_MIN))

T_medio_analitico = K * (D_MU * T_RETAS * I_p + D_P * T_CURVAS * I_mu)


# ---------------------------------------------------------------------------
# 2b) Passo a passo (Fubini): uma dimensão por vez
# ---------------------------------------------------------------------------
def apos_integrar_s(mu, p):
    """Etapa 1 — integra em s: o tempo de UMA volta para um (μ, p) fixo."""
    return L_RETAS / (V_RETA * p ** (1 / 3)) + L_CURVAS / (V_CURVA * np.sqrt(mu))


def apos_integrar_mu(p, n=64):
    """Etapa 2 — integra em μ (Gauss-Legendre): o que sobra depende só de p."""
    x, w = np.polynomial.legendre.leggauss(n)
    mu = 0.5 * (MU_MAX - MU_MIN) * x + 0.5 * (MU_MAX + MU_MIN)
    return 0.5 * D_MU * np.sum(w * apos_integrar_s(mu, p))


def apos_integrar_p(n=64):
    """Etapa 3 — integra em p: sobra só um número (a integral tripla inteira)."""
    x, w = np.polynomial.legendre.leggauss(n)
    p = 0.5 * (P_MAX - P_MIN) * x + 0.5 * (P_MAX + P_MIN)
    return 0.5 * D_P * np.sum(w * np.array([apos_integrar_mu(pi) for pi in p]))


T_medio_fubini = K * apos_integrar_p()


# ---------------------------------------------------------------------------
# 2c) Numérico direto em 3D (sem usar a fórmula do tempo por trecho)
# ---------------------------------------------------------------------------
def integral_tripla_numerica(n_s=4, n_mu=16, n_p=16):
    """Quadratura de Gauss-Legendre nas 3 dimensões ao mesmo tempo.

    Em s a função tem um "degrau" (reta → curva), então cada trecho é
    integrado separadamente; dentro de cada trecho 1/v não depende de s.
    """
    total = 0.0
    xs, ws = np.polynomial.legendre.leggauss(n_s)
    xm, wm = np.polynomial.legendre.leggauss(n_mu)
    xp, wp = np.polynomial.legendre.leggauss(n_p)
    mu = 0.5 * D_MU * xm + 0.5 * (MU_MAX + MU_MIN)
    p = 0.5 * D_P * xp + 0.5 * (P_MAX + P_MIN)
    for a, b in [(0.0, L_RETAS), (L_RETAS, L_TOTAL)]:  # retas e curvas
        s = 0.5 * (b - a) * xs + 0.5 * (b + a)
        S, MU, P = np.meshgrid(s, mu, p, indexing="ij")
        W = np.einsum("i,j,k->ijk", ws, wm, wp)
        # (b-a)/2 · Δμ/2 · Δp/2 é o "jacobiano" da troca de variável para [-1, 1]
        total += 0.125 * (b - a) * D_MU * D_P * np.sum(W * integrando(S, MU, P))
    return K * total


T_medio_numerico = integral_tripla_numerica()


# ---------------------------------------------------------------------------
# 3) Resultados no terminal
# ---------------------------------------------------------------------------
print("Integral tripla do tempo médio de volta em Monza")
print(f"  I_p  = {I_p:.12f}   I_μ = {I_mu:.12f}")
print(f"  T̄ analítico  = {T_medio_analitico:.10f} s  ({formatar_volta(T_medio_analitico)})")
print(f"  T̄ por Fubini = {T_medio_fubini:.10f} s")
print(f"  T̄ numérico   = {T_medio_numerico:.10f} s")
print(f"  maior diferença entre os métodos: "
      f"{max(T_medio_analitico, T_medio_fubini, T_medio_numerico) - min(T_medio_analitico, T_medio_fubini, T_medio_numerico):.2e} s")


# ---------------------------------------------------------------------------
# 4) Desenho: o domínio 3D e as etapas da integração
# ---------------------------------------------------------------------------
plt.rcParams.update({"figure.facecolor": "#0b0d10", "axes.facecolor": "#0b0d10", "text.color": "#e8e8e8",
                     "axes.labelcolor": "#e8e8e8", "xtick.color": "#bbbbbb", "ytick.color": "#bbbbbb",
                     "axes.edgecolor": "#555555", "font.size": 10})
fig = plt.figure(figsize=(18, 10))
grade = fig.add_gridspec(2, 3, width_ratios=[1.45, 1, 1], left=0.03, right=0.98, top=0.9, bottom=0.07, wspace=0.28, hspace=0.38)
fig.suptitle(f"Integral tripla do tempo médio de volta  ·  T̄ = {formatar_volta(T_medio_analitico)}  ({T_medio_analitico:.6f} s)",
             fontsize=15, color="white")

# --- (a) o domínio s × μ × p, colorido pelo integrando 1/v ------------------
# Cada ponto é uma amostra do domínio. A cor mostra quantos milissegundos o
# carro gasta por metro: as curvas (mais lentas) aparecem mais quentes.
ax = fig.add_subplot(grade[:, 0], projection="3d")
s_amostras = np.linspace(0, L_TOTAL, 40)
mu_amostras = np.linspace(MU_MIN, MU_MAX, 9)
p_amostras = np.linspace(P_MIN, P_MAX, 9)
S, MU, P = np.meshgrid(s_amostras, mu_amostras, p_amostras, indexing="ij")
cor = 1000 * integrando(S, MU, P)  # ms por metro
pontos = ax.scatter(S.ravel(), MU.ravel(), P.ravel(), c=cor.ravel(), cmap="plasma", s=12, alpha=0.9)
ax.set_xlabel("s — posição na pista (m)")
ax.set_ylabel("μ — aderência")
ax.set_zlabel("p — potência")
ax.set_title("(a) Domínio D = [0, 5793] × [0,95; 1,05] × [0,98; 1,02]\ncor = integrando 1/v (retas rápidas, curvas lentas)", color="white", pad=4)
ax.view_init(elev=22, azim=-58)
ax.set_box_aspect((1.6, 1, 1))
ax.xaxis.pane.set_alpha(0); ax.yaxis.pane.set_alpha(0); ax.zaxis.pane.set_alpha(0)
barra = fig.colorbar(pontos, ax=ax, shrink=0.5, pad=0.02, orientation="horizontal")
barra.set_label("1/v (ms por metro)")
# linha que separa retas de curvas
for mu_ in (MU_MIN, MU_MAX):
    ax.plot([L_RETAS, L_RETAS], [mu_, mu_], [P_MIN, P_MAX], color="white", lw=1, alpha=0.6)
ax.text(L_RETAS / 2, MU_MAX, P_MAX + 0.004, "retas", color="white")
ax.text(L_RETAS + L_CURVAS / 2, MU_MAX, P_MAX + 0.004, "curvas", color="white")

# --- (b) depois de integrar em s: o tempo de uma volta T(μ, p) ------------
ax2 = fig.add_subplot(grade[0, 1], projection="3d")
mu_g, p_g = np.meshgrid(np.linspace(MU_MIN, MU_MAX, 40), np.linspace(P_MIN, P_MAX, 40))
T_mu_p = apos_integrar_s(mu_g, p_g)
ax2.plot_surface(mu_g, p_g, T_mu_p, cmap="plasma", linewidth=0, antialiased=True)
ax2.set_xlabel("μ"); ax2.set_ylabel("p"); ax2.set_zlabel("tempo (s)")
ax2.set_title("(b) Após ∫ ds: tempo de volta T(μ, p)", color="white")
ax2.view_init(elev=25, azim=-130)
for eixo in (ax.xaxis, ax.yaxis, ax.zaxis, ax2.xaxis, ax2.yaxis, ax2.zaxis):
    eixo.set_pane_color((0.06, 0.07, 0.09, 1.0))  # fundo escuro, igual ao resto da figura

# --- (c) depois de integrar em μ: sobra uma curva em p ---------------------
ax3 = fig.add_subplot(grade[0, 2])
p_linha = np.linspace(P_MIN, P_MAX, 60)
media_em_mu = np.array([apos_integrar_mu(pi) for pi in p_linha]) / D_MU  # média sobre μ
ax3.plot(p_linha, media_em_mu, color="#ff3a22", lw=2)
ax3.fill_between(p_linha, media_em_mu, media_em_mu.min() - 0.2, color="#ff3a22", alpha=0.15)
ax3.set_xlabel("p — potência"); ax3.set_ylabel("tempo médio em μ (s)")
ax3.set_title("(c) Após ∫ dμ: só depende de p", color="white")
ax3.grid(alpha=0.2)

# --- (d) a contribuição de cada trecho ------------------------------------
ax4 = fig.add_subplot(grade[1, 1])
parcela_retas = K * D_MU * T_RETAS * I_p
parcela_curvas = K * D_P * T_CURVAS * I_mu
ax4.bar(["retas\n25·T_r·I_p", "curvas\n10·T_c·I_μ"], [parcela_retas, parcela_curvas], color=["#ff3a22", "#c6a76a"])
for x, v in enumerate([parcela_retas, parcela_curvas]):
    ax4.text(x, v + 0.8, f"{v:.3f} s", ha="center", color="white")
ax4.set_ylabel("segundos")
ax4.set_title("(d) Separação por linearidade (Fubini)", color="white")
ax4.grid(axis="y", alpha=0.2)

# --- (e) quadro-resumo: os três métodos concordam -------------------------
ax5 = fig.add_subplot(grade[1, 2])
ax5.axis("off")
resumo = (
    "T̄ = K ∭ (1/v) ds dμ dp,   K = 1/(Δμ·Δp) = 250\n\n"
    f"I_p = (3/2)(1,02^(2/3) − 0,98^(2/3)) = {I_p:.9f}\n"
    f"I_μ = 2(√1,05 − √0,95)               = {I_mu:.9f}\n\n"
    f"analítico : {T_medio_analitico:.9f} s\n"
    f"Fubini    : {T_medio_fubini:.9f} s\n"
    f"numérico  : {T_medio_numerico:.9f} s\n\n"
    f"tempo médio de volta = {formatar_volta(T_medio_analitico)}\n"
    "(modelo didático: não é medição)"
)
ax5.text(0.0, 0.95, resumo, va="top", family="monospace", fontsize=10.5, color="#e8e8e8")
ax5.set_title("(e) Resultado", color="white", loc="left")

saida = Path(__file__).with_suffix(".png")
plt.savefig(saida, dpi=130)
print(f"figura salva em {saida}")
plt.show()
