"""
Modelo de dois trechos de "Monza_Integrais_Triplas_Maxima_Simplificacao.pdf" e do guia visual
"Monza_Guia_Visual_dos_Calculos_16x9.pdf" (Cálculo II / Monza), tópicos 1 a 6.5.
Documento principal: páginas 1–7; guia: páginas 1–46. Na página 7, separação por Fubini,
I_mu por partes, I_p pela regra da potência e soma das duas contribuições normalizadas.

Fonte única dos números exibidos nas cenas reestruturadas. Todas as fórmulas seguem o PDF operação por
operação (lidas das equações do documento); nenhum valor é medido: parâmetros didáticos ajustados ao alvo de
1 min 21,750 s (status "hypothesis"/"model"). Saída: public/data/calculations/pdf-model.json

Run:  python -m science.monza.pdf_model
"""
from __future__ import annotations

import json
import math
import os

from scipy import integrate

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'public', 'data', 'calculations', 'pdf-model.json')

# ---------------------------------------------------------------- dados de partida (PDF p.1)
P = dict(
    m=800.0, g=9.81, rho=1.20, A=1.50, Pm=400_000.0, Pe=250_000.0, eta=0.90, mu0=1.35,
    KD=1.40, KL=3.60, Crr=0.015, f=0.94, R=115.96, L=5793.0, Lr=4140.0, Lc=1653.0,
    v_kmh=252.0, mu_lo=0.95, mu_hi=1.05, p_lo=0.98, p_hi=1.02,
)


def compute(p: dict = P) -> dict:
    m, g, rho, mu0 = p['m'], p['g'], p['rho'], p['mu0']
    # 1. geometria
    L = p['Lr'] + p['Lc']
    qr = p['Lr'] / L * 100.0
    qc = p['Lc'] / L * 100.0
    # 2. potência
    Ptot = p['Pm'] + p['Pe']
    Pw = p['eta'] * Ptot
    Ploss = Ptot - Pw
    v = p['v_kmh'] / 3.6
    Ft = Pw / v
    # 3. aerodinâmica e aderência (a 70 m/s)
    kD = 0.5 * rho * p['KD']                  # 0,84: F_D = 0,84 v²
    kL = 0.5 * rho * p['KL']                  # 2,16: F_L = 2,16 v²
    FD = kD * v * v
    FL = kL * v * v
    Fg = m * g
    N = Fg + FL
    Fmu = mu0 * N
    Frr = p['Crr'] * m * g
    # 4. velocidade nas curvas (coeficientes numéricos): F_μ = 10594,80 + 2,916 v², F_c ≈ 6,898930666 v²
    num = mu0 * m * g                          # 10594,80
    mR = m / p['R']                            # 6,898930666
    aero = mu0 * kL                            # 2,916
    den = mR - aero                            # 3,982930666
    Vc2 = num / den                            # 2660,051326
    Vc = math.sqrt(Vc2)
    # 5. somente os quatro resultados do PDF: velocidade máxima, retas, aceleração, frenagem
    Vmax3 = Pw / kD                            # 585000 / 0,84
    Vmax = Vmax3 ** (1.0 / 3.0)
    Vr = p['f'] * Vmax
    a = (Ft - FD - Frr) / m
    b = (Fmu + FD + Frr) / m
    # 6. integral tripla — 6.1 normalização; 6.3 primeira integração (s): coeficientes T_r e T_c
    Tr = p['Lr'] / Vr
    Tc = p['Lc'] / Vc
    dmu = p['mu_hi'] - p['mu_lo']
    dp = p['p_hi'] - p['p_lo']
    K = 1.0 / (dmu * dp)
    # 6.4 (PDF p.7; guia pp.39–44): Fubini integra o fator constante de cada termo.
    weight_r = K * dmu                       # 25 no domínio de referência
    weight_c = K * dp                        # 10 no domínio de referência
    Imu = 2.0 * (math.sqrt(p['mu_hi']) - math.sqrt(p['mu_lo']))           # por partes (u = μ^-1/2, dw = dμ)
    Ip = 1.5 * (p['p_hi'] ** (2 / 3) - p['p_lo'] ** (2 / 3))               # regra da potência: [p^(2/3)/(2/3)]
    # Campos legados: mantidos para consumidores da visualização iterada.
    step_mu_r = dmu * Tr                       # ∫ Tr p^-1/3 dμ = 0,10 Tr p^-1/3  (coeficiente)
    step_mu_c = 2.0 * Tc                       # Tc Iμ = 2 Tc (√1,05 − √0,95)    (coeficiente)
    coef_p = dmu * Tr * 1.5                   # 0,10 Tr Ip = 7,453122 (1,02^2/3 − 0,98^2/3)
    coef_c = step_mu_c * dp                    # ∫ 64,099972 (…) dp = 2,563999 (…)
    # 6.5 (PDF p.7; guia pp.45–46): resultado sem arredondamento intermediário.
    term_r = weight_r * Tr * Ip
    term_c = weight_c * Tc * Imu
    Tbar = term_r + term_c
    Jp = Ip / dp
    Jmu = Imu / dmu
    Tbar_J = Tr * Jp + Tc * Jmu
    # Equivalência legada: parcelas antes da normalização (não são etapas extras do novo PDF).
    Ar = dmu * Tr * Ip                         # 0,10 Tr Ip ≈ 0,198755805 s
    Ac = dp * Tc * Imu                         # 0,04 Tc Iμ ≈ 0,128240051 s
    Tbar_A = K * (Ar + Ac)
    target = 81.750                            # alvo de calibração do exercício (1:21,750)

    # conferência independente (não consta nos PDFs): quadratura numérica adaptativa da integral tripla
    def inv_v(s, mu, pp):
        return 1.0 / (Vr * pp ** (1 / 3)) if s < p['Lr'] else 1.0 / (Vc * math.sqrt(mu))
    q_r, _ = integrate.tplquad(lambda s, mu, pp: inv_v(s, mu, pp), p['p_lo'], p['p_hi'], p['mu_lo'], p['mu_hi'], 0.0, p['Lr'])
    q_c, _ = integrate.tplquad(lambda s, mu, pp: inv_v(s + p['Lr'], mu, pp), p['p_lo'], p['p_hi'], p['mu_lo'], p['mu_hi'], 0.0, p['Lc'])
    Tbar_num = K * (q_r + q_c)

    return dict(
        geometry=dict(L=L, Lr=p['Lr'], Lc=p['Lc'], qr=qr, qc=qc, qr_frac=p['Lr'] / L, qc_frac=p['Lc'] / L, R=p['R']),
        power=dict(Pm=p['Pm'], Pe=p['Pe'], P=Ptot, eta=p['eta'], Pw=Pw, Ploss=Ploss, v_kmh=p['v_kmh'], v=v, Ft=Ft),
        forces=dict(rho=rho, KD=p['KD'], KL=p['KL'], kD=kD, kL=kL, FD=FD, FL=FL, Fg=Fg, N=N, mu0=mu0, Fmu=Fmu, Crr=p['Crr'], Frr=Frr),
        corner=dict(num=num, mR=mR, aero=aero, den=den, Vc2=Vc2, Vc=Vc, Vc_kmh=Vc * 3.6),
        longitudinal=dict(Vmax3=Vmax3, Vmax=Vmax, Vmax_kmh=Vmax * 3.6, f=p['f'], Vr=Vr, Vr_kmh=Vr * 3.6,
                          a=a, a_mid=Ft - FD, a_num=Ft - FD - Frr, b=b, b_mid=Fmu + FD, b_num=Fmu + FD + Frr),
        single=dict(Tr=Tr, Tc=Tc),
        triple=dict(mu=[p['mu_lo'], p['mu_hi']], p=[p['p_lo'], p['p_hi']], dmu=dmu, dp=dp, K=K, weight_r=weight_r, weight_c=weight_c,
                    mu_f=[mu0 * p['mu_lo'], mu0 * p['mu_hi']], Pw_p=[Pw * p['p_lo'], Pw * p['p_hi']],
                    Imu=Imu, Ip=Ip, step_mu_r=step_mu_r, step_mu_c=step_mu_c, coef_p=coef_p, coef_c=coef_c,
                    term_r=term_r, term_c=term_c, Tbar=Tbar, Jp=Jp, Jmu=Jmu, Tbar_J=Tbar_J, Tbar_num=Tbar_num,
                    Ar=Ar, Ac=Ac, Tbar_A=Tbar_A, target=target, diff=abs(target - Tbar),
                    Tbar_s=Tbar - 60.0, Tbar_ms=(Tbar - 60.0 - int(Tbar - 60.0)) * 1000.0),
    )


def lap_str(t: float) -> str:
    mnt = int(t // 60)
    return f"{mnt}:{t - 60 * mnt:06.3f}".replace('.', ',')


def main():
    r = compute()
    doc = dict(
        status='model',
        source='Monza_Integrais_Triplas_Maxima_Simplificacao.pdf (pp. 1–7; seções 6.4–6.5 na p. 7) e '
               'Monza_Guia_Visual_dos_Calculos_16x9.pdf (pp. 1–46; separação e resultado nas pp. 39–46) — '
               'modelo didático de dois trechos (retas agrupadas + curvas agregadas), parâmetros ajustados ao alvo de '
               '1:21,750. Não é telemetria nem validação experimental.',
        params=P,
        **r,
        display=dict(Tbar=lap_str(r['triple']['Tbar']), target=lap_str(r['triple']['target'])),
    )
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf8') as fh:
        json.dump(doc, fh, indent=2, ensure_ascii=False)
    print('Tbar =', doc['display']['Tbar'], r['triple']['Tbar'],
          '| num', r['triple']['Tbar_num'], '| J', r['triple']['Tbar_J'])


if __name__ == '__main__':
    main()
