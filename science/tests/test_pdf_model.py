"""Valores de "Monza_Integrais_Triplas_Maxima_Simplificacao.pdf" e do guia visual
"Monza_Guia_Visual_dos_Calculos_16x9.pdf", reproduzidos operação por operação (tópicos 1 a 6)."""
import pytest
from science.monza.pdf_model import P, compute


def test_topicos_1_a_3():
    r = compute()
    g, pw, f = r['geometry'], r['power'], r['forces']
    assert g['L'] == 5793 and abs(g['qr_frac'] - 0.714655619) < 5e-10 and abs(g['qc_frac'] - 0.285344381) < 5e-10
    assert abs(g['qr'] - 71.47) < 0.005 and abs(g['qc'] - 28.53) < 0.005
    assert pw['P'] == 650_000 and pw['Pw'] == 585_000 and pw['Ploss'] == 65_000 and abs(pw['v'] - 70) < 1e-12
    assert abs(pw['Ft'] - 8357.142857) < 5e-7
    assert abs(f['kD'] - 0.84) < 1e-12 and abs(f['kL'] - 2.16) < 1e-12
    assert abs(f['FD'] - 4116) < 1e-9 and abs(f['FL'] - 10584) < 1e-9 and abs(f['Fg'] - 7848) < 1e-9 and abs(f['N'] - 18432) < 1e-9
    assert abs(f['Fmu'] - 24883.20) < 1e-6 and abs(f['Frr'] - 117.72) < 1e-9


def test_topico_4_coeficientes_numericos():
    """4.1 F_μ = 10594,80 + 2,916 v² e F_c ≈ 6,898930666 v²; 4.2 3,982930666 v² ≈ 10594,80."""
    c = compute()['corner']
    assert abs(c['num'] - 10594.80) < 1e-9 and abs(c['aero'] - 2.916) < 1e-12
    assert abs(c['mR'] - 6.898930666) < 5e-10 and abs(c['den'] - 3.982930666) < 5e-10
    assert abs(c['Vc2'] - 2660.051326) < 5e-7 and abs(c['Vc'] - 51.575685) < 5e-7 and abs(c['Vc_kmh'] - 185.672) < 5e-4


def test_topico_5_quatro_resultados():
    lg = compute()['longitudinal']
    assert abs(lg['Vmax3'] - 696428.571429) < 5e-7 and abs(lg['Vmax'] - 88.639139) < 5e-7 and abs(lg['Vmax_kmh'] - 319.101) < 5e-4
    assert abs(lg['Vr'] - 83.320790) < 5e-7 and abs(lg['Vr_kmh'] - 299.955) < 5e-4
    assert abs(lg['a_mid'] - 4241.142857) < 5e-7 and abs(lg['a_num'] - 4123.422857) < 5e-7 and abs(lg['a'] - 5.1543) < 5e-5
    assert abs(lg['b_mid'] - 28999.20) < 1e-9 and abs(lg['b_num'] - 29116.92) < 1e-9 and abs(lg['b'] - 36.39615) < 1e-12
    assert not {'vf', 'db', 'ds'} & lg.keys()  # fora do escopo dos documentos


def test_topico_6_separacao_por_fubini_e_resultado():
    r = compute(); s, t = r['single'], r['triple']
    assert abs(t['dmu'] - 0.10) < 1e-12 and abs(t['dp'] - 0.04) < 1e-12 and abs(t['K'] - 250) < 1e-9
    assert abs(s['Tr'] - 49.687478817) < 5e-10 and abs(s['Tc'] - 32.049986086) < 5e-10
    assert abs(t['Imu'] - 0.100031284230) < 5e-13 and abs(t['Ip'] - 0.040001185370) < 5e-13
    assert abs(t['Ar'] - 0.198755805070) < 5e-13 and abs(t['Ac'] - 0.128240050709) < 5e-13
    assert abs(t['Ar'] + t['Ac'] - 0.326995855778) < 5e-13
    assert abs(t['Tbar'] - 81.74896394454) < 5e-11 and abs(t['Tbar_A'] - t['Tbar']) < 1e-10
    assert abs(t['Tbar_s'] - 21.74896394454) < 5e-11 and round(t['Tbar_ms']) == 749
    assert abs(t['diff'] - 0.00103605546) < 1e-11
    assert t['weight_r'] == pytest.approx(25) and t['weight_c'] == pytest.approx(10)
    assert t['term_r'] == pytest.approx(49.68895126739, abs=5e-11)
    assert t['term_c'] == pytest.approx(32.06001267715, abs=5e-11)
    # Conferência independente: quadratura numérica e médias normalizadas J.
    assert abs(t['Tbar'] - t['Tbar_num']) < 1e-9 and abs(t['Tbar'] - t['Tbar_J']) < 1e-9
    assert 'vol' not in t and 'T0' not in s


@pytest.mark.parametrize('bounds', [(0.9, 1.15, 0.92, 1.06), (0.98, 1.02, 0.8, 1.1)])
def test_fubini_weights_follow_domain_and_match_quadrature(bounds):
    """Changing either interval must not retain the PDF's fixed 0.10, 25 or 10."""
    lo_mu, hi_mu, lo_p, hi_p = bounds
    r = compute(dict(P, mu_lo=lo_mu, mu_hi=hi_mu, p_lo=lo_p, p_hi=hi_p))
    t, s = r['triple'], r['single']
    assert t['weight_r'] == pytest.approx(1 / (hi_p - lo_p))
    assert t['weight_c'] == pytest.approx(1 / (hi_mu - lo_mu))
    assert t['term_r'] == pytest.approx(t['weight_r'] * s['Tr'] * t['Ip'])
    assert t['term_c'] == pytest.approx(t['weight_c'] * s['Tc'] * t['Imu'])
    assert t['Tbar'] == pytest.approx(t['Tbar_num'], abs=1e-9)
    assert t['Tbar'] == pytest.approx(t['Tbar_J'], abs=1e-9)
    assert t['Tbar'] == pytest.approx(t['Tbar_A'], abs=1e-9)
    assert t['coef_p'] == pytest.approx((hi_mu - lo_mu) * s['Tr'] * 1.5)
