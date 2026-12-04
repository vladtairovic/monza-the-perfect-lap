# Revisão acadêmica independente — MONZA: THE PERFECT LAP

> Solicitação do usuário: "A validação matemática deverá ser revisada por um especialista independente."

* **Revisor:** agente Reviewer (revisão somente leitura; este é o único arquivo escrito).
* **Data:** 2026-11-25.
* **Base revisada:** `docs/MATHEMATICAL_MODEL.md`, `docs/PHYSICS_MODEL.md`, `public/data/calculations/*.json`,
  `public/data/track/monza-line.json`, `public/data/experiments/experiments.json`, `src/scenes/act1–act4.tsx`,
  `src/core/sceneRegistry.ts` (notas do apresentador), `src/data/project.ts`.
* **Método:** recálculo independente a partir dos próprios JSON (NumPy, `numpy.polynomial.legendre.leggauss`, SymPy),
  sem importar o código de `science/monza/`. Os scripts ficaram fora do repositório.

---

## 1. Escopo

1. Correção conceitual da integral tripla
   $\bar T(\mathbf a)=\frac{1}{\Delta\mu\Delta p}\iiint_D \frac{1}{v}\,ds\,d\mu\,dp$: domínio, limites, elemento de
   volume, normalização, interpretação probabilística, Fubini–Tonelli, métodos numéricos e alegações de convergência.
2. Derivação e condição de validade de $v_{\text{curva}}$, exemplo analítico e alegações de otimização.
3. Afirmações exibidas ao público nas 16 cenas: lastro em JSON, rótulos de status e consistência de notação.
4. Transparência das limitações: a diferença de cerca de 9 % para a pole real e o ganho previsto pequeno.

Fora do escopo: desempenho gráfico, áudio, pipeline de telemetria (ainda `pending`) e calibração.

---

## 2. Verificações numéricas independentes

Todos os valores "recalculados" foram obtidos pelo revisor a partir dos campos do próprio JSON.

| # | Item | Valor declarado | Valor recalculado | Status |
|---|---|---|---|---|
| 1 | Testes Python `python -m pytest science/tests -q` | 28 testes (MATHEMATICAL_MODEL §10) | 28 passed (14,1 s) | OK |
| 2 | Espelho TS `npx vitest run src/engines/mathematics` | espelho = Python | 12 passed | OK |
| 3 | $\Delta\mu$, $\Delta p$ (`triple-integral.json → domain`) | 0,20; 0,12 | 0,20; 0,12 | OK |
| 4 | $\operatorname{vol}(D)=L\Delta\mu\Delta p$ | 138,7387 m | 138,7387 m | OK |
| 5 | $\sum_i W_i$ (pesos em μ, ref. e ótimo) | $\Delta\mu=0{,}2$ | 0,2000000000 | OK |
| 6 | $\sum_j \Omega_j$ (pesos em p) | $\Delta p=0{,}12$ | 0,1200000000 | OK |
| 7 | Nós e pesos vs. Gauss–Legendre 8 afim ($\mu=1+0{,}1x$, $p=0{,}98+0{,}06x$) | — | diferença máx. $4{,}6\times10^{-16}$ | OK |
| 8 | Exatidão de grau $2n-1=15$ (teste $\int\mu^{15}$) | exata | erro relativo $<10^{-15}$ | OK |
| 9 | $\bar T_{\text{ref}}=\frac{1}{\Delta\mu\Delta p}\sum_i\sum_j W_i\Omega_jT_{ij}$ | 89,54624922 s | 89,54624922 s ($\Delta=1{,}4\times10^{-11}$) | OK |
| 10 | $\bar T(\mathbf a^*)$, mesma fórmula | 89,45611469 s | 89,45611469 s ($\Delta=4{,}7\times10^{-11}$) | OK |
| 11 | `Tmu[j]`, `Tp[i]` (ref. e ótimo) | — | diferença máx. $6{,}7\times10^{-10}$ s (arredondamento do JSON) | OK |
| 12 | $\sigma_T=\sqrt{E[T^2]-\bar T^2}$ ref. / ótimo | 1,8304 / 1,8203 s | 1,8304 / 1,8203 s | OK |
| 13 | $T_{\min}$, $T_{\max}$ (ref.) | 86,0096 / 93,4162 s | 86,0096 / 93,4162 s | OK |
| 14 | Lacuna de Jensen $\bar T-T(1;\,0{,}98)$ ref. / ótimo | 0,11248 / 0,10871 s | 0,11248 / 0,10871 s | OK |
| 15 | Monotonicidade de $T_{ij}$ em μ e em p | "mais aderência/potência nunca piora" | estritamente decrescente nas 8×8 | OK |
| 16 | Convexidade discreta de $T$ ao longo de cada linha de nós | "T convexa em (μ,p)" | convexa em μ e em p separadamente; **convexidade conjunta não verificável com estes dados** | Parcial (ver M1) |
| 17 | Reconstrução de `domainGrid`: $\sum_b \ell_b\,\overline{(1/v)}_{b,ij}=T_{ij}$ | erro $3{,}4\times10^{-13}$ | $8{,}7\times10^{-10}$ (arredondamento do JSON) | OK |
| 18 | $\sum_b \ell_b = L$ | 5780,78 m | 5780,78 m | OK |
| 19 | `lapTime` $=h\sum 1/v_i$ (`lap-nominal.json`) | 89,18011 s | 89,18011 s | OK |
| 20 | $v_{\max}$, $v_{\min}$, $v_{\text{terminal}}$ | 330,6 / 70,1 / 332,6 km/h | 330,63 / 70,14 / 332,59 km/h | OK |
| 21 | Virada total $h\sum\kappa_i$ | $-2\pi$ | −6,283174 (−2π = −6,283185) | OK |
| 22 | $R^*=2m/(\mu_{\text{eff}}\rho C_LA)$ na referência | 215 m | 215,4 m | OK |
| 23 | Curva Grande: raio filtrado mínimo e fase | ≥ 227 m, pé embaixo | 227,4 m; 100 % dos nós em fase 2 (potência) | OK |
| 24 | Parabolica (cena 08): $R$ no ápice, $v_c$ pela fórmula, $v$ simulada | exibidos em tempo real | 53,05 m; 125,1 km/h; 121,2 km/h (ápice em fase 1, tração) | OK (coerente) |
| 25 | Fator μ: $2(\sqrt{1{,}1}-\sqrt{0{,}9})/0{,}2=\sqrt{110}-3\sqrt{10}$ | 1,0012555 | 1,0012555012 (SymPy e numérico) | OK |
| 26 | Fator p: $\ln(1{,}04/0{,}92)/0{,}12$ | 1,0216860 | 1,0216860174 (SymPy e numérico) | OK |
| 27 | $L_R=L-\sum L_k$ | 4230,571 m | 4230,571 m | OK |
| 28 | $L_R/V_R$; $\sum_k L_k/\sqrt{\mu_0 g R_k}$ | 45,7926 s; 34,0223 s | 45,7926 s; 34,0223 s | OK |
| 29 | $\bar T$ analítico (forma fechada) | 80,850706 s | 80,850706 s | OK |
| 30 | $T$ analítico nominal ($\mu=p=1$) | 79,81493 s | 79,81493 s | OK |
| 31 | Variante B: $3(p_2^{2/3}-p_1^{2/3})/(2\Delta p)$ e $\bar T_B$ | 1,0070369; 80,17988 s | 1,0070369; 80,17988 s | OK |
| 32 | Analítico − completo | −8,6955 s | −8,6955 s | OK |
| 33 | `improvementVsRefS` $=\bar T_{\text{ref}}-\bar T^*$ | 0,090135 s | 0,090135 s | OK |
| 34 | `improvementVsRefPct` | 0,10066 % | 0,10066 % | OK |
| 35 | `TbarStar` = `optimal.Tbar`; `TbarRef` = `reference.Tbar` = grade[10][10] | iguais | iguais | OK |
| 36 | Mínimo da grade 21×21 | (0,70; 0,75), 89,45759 s | (0,70; 0,75), 89,45759 s; **único mínimo local discreto da grade** | OK |
| 37 | $\bar T^*$ < melhor nó da grade | sim | 89,45611 < 89,45759 | OK |
| 38 | Autovalores da Hessiana | 1,582; 11,220 | 1,5822; 11,2198 (matriz simétrica) | OK |
| 39 | Precisão de $\mathbf a^*$: $\sqrt{2\cdot10^{-5}/\lambda_{\min}}$ | ≈ ±0,004 | 0,0036 | OK |
| 40 | Convergência de Gauss (tabela §3.2) | erros 1,1e−1; 7,0e−5; 4,5e−5; 1,0e−5; 1,9e−6 | idênticos a `convergence.gauss`; **n = 3 tem erro 2,2e−4, omitido da tabela** | OK (ver M3) |
| 41 | Ordem observada em h (2; 1; 0,5 m) | ≈ 1,7 | 1,66 | OK |
| 42 | Erro absoluto em h = 2 m | ≈ 0,008 s (vs. h = 0,5) | 0,0084 s vs. h = 0,5; ≈ 0,009 s por extrapolação de Richardson | OK |
| 43 | Diferença entre setups convergida em h | $2\times10^{-5}$ s | 0,090135 / 0,090141 / 0,090106 s | OK |
| 44 | Fubini com regras diferentes (`maxIndependentDiff`) | $1{,}1\times10^{-5}$ s | $1{,}09\times10^{-5}$ s | OK |
| 45 | Diferença para a pole real 2026 (81,786 s) | ≈ 9 % | +9,04 % ($T_{\text{nom}}$); +9,38 % ($\bar T^*$) | OK (valor da pole não verificado, ver M9) |
| 46 | **Ganho pareado** $T_{\text{ref}}(\mu_i,p_j)-T^*(\mu_i,p_j)$ nos 64 nós | não declarado | média 0,0901 s; desvio ponderado 0,026 s; mín. 0,027 s; máx. 0,157 s; **a\* vence nos 64 nós** | Informação nova |
| 47 | Decomposição de $\Delta T$ por fase (`phase` da volta de referência) | não declarado | aderência +0,012 s; tração +0,228 s; potência −0,421 s; frenagem +0,280 s; total 0,0987 s | Informação nova (ver M7) |

**Conclusão numérica:** todos os números declarados nos documentos e nos JSON que foram conferidos se reproduzem a
partir dos próprios dados até o arredondamento. Não foi encontrado erro aritmético.

---

## 3. Revisão conceitual

### 3.1 Integral tripla, domínio e elemento de volume
* O domínio $D=[0,L]\times[\mu_1,\mu_2]\times[p_1,p_2]$ é uma caixa. Os limites são constantes, e a ordem de
  integração pode ser qualquer uma. O elemento $dV=ds\,d\mu\,dp$ e a análise de unidades (s/m · m = s) estão
  corretos (MATHEMATICAL_MODEL §2.1).
* O ponto e vírgula em $v(s,\mu,p;\mathbf a)$ separa corretamente as variáveis de integração do parâmetro de
  projeto. Isso é didaticamente bom.

### 3.2 Normalização e significado probabilístico
* O fator $1/(\Delta\mu\Delta p)$ é a densidade conjunta de $\mu\sim\mathcal U[\mu_1,\mu_2]$ e
  $p\sim\mathcal U[p_1,p_2]$ independentes. Logo $\bar T=\mathbb E[T(\mu,p)]$, como afirmado (§2.3). A normalização
  **não** divide por $L$, o que é correto: $\bar T$ é um tempo de volta, não um ritmo médio.
* As hipóteses de independência, uniformidade (H13) e constância durante a volta (H14) estão declaradas.
  Interpretação correta: $\bar T$ é a média sobre condições **de volta para volta**, não dentro de uma volta.
* O teorema do valor médio e a desigualdade de Jensen estão bem usados. A justificativa da convexidade, porém, é
  heurística (ver M1).

### 3.3 Fubini–Tonelli
* O argumento está correto. Como $1/v$ é positiva, mensurável e limitada (por $v\ge v_{\min}=1$ m/s) numa caixa de
  volume finito, Tonelli garante a existência e a igualdade das 6 integrais iteradas.
* A verificação "Fubini discreto" ($2{,}8\times10^{-14}$) é trivial: somas finitas comutam. O próprio documento
  diz isso. A verificação que importa é a com regras diferentes ($1{,}1\times10^{-5}$ s, item 44), e ela concorda
  com o patamar de quadratura.

### 3.4 Métodos numéricos
* **Trapézio periódico em s.** A escolha é adequada e a ressalva está correta: a convergência espectral não se
  aplica, porque $v$ tem quinas, e o erro dominante vem do solver. A ordem observada de 1,66 está documentada
  com honestidade.
* **Gauss–Legendre em μ e p.** A mudança afim e a soma dos pesos estão corretas (itens 5–8). A alegação de que o
  patamar $\sim10^{-5}$ s vem da não analiticidade de $T(\mu,p)$ numa grade discreta é plausível e coerente com o
  comportamento não monotônico observado. O patamar efetivo vai de $10^{-6}$ a $2\times10^{-4}$ s (n = 3).
* A comparação entre o erro de quadratura (≤ 2×10⁻⁴ s) e o ganho de otimização (9×10⁻² s) se sustenta. A
  quadratura não compromete a conclusão.

### 3.5 Velocidade limite em curva
* A derivação $m v^2|\kappa|=\mu_{\text{eff}}(mg\cos\theta+\tfrac12\rho C_LA v^2)$ ⇒
  $v_c=\sqrt{\mu_{\text{eff}} g\cos\theta/(|\kappa|-\mu_{\text{eff}}\rho C_LA/2m)}$ está correta. Ela é algebricamente
  idêntica à forma exibida na cena 08, $\sqrt{\mu m g/(m/R-\tfrac12\mu\rho C_LA)}$, com $\cos\theta\approx1$.
* A condição de validade $m/R>\tfrac12\mu\rho C_LA$ e o raio crítico $R^*$ estão corretos e foram verificados
  (itens 22–23). O tratamento de $v_c=+\infty$ por `vCap` está explicitamente rotulado.
* Na cena 08, o valor simulado no ápice (121,2 km/h) fica abaixo da fórmula (125,1 km/h). Não é uma contradição: o
  nó do ápice está em fase de tração (fase 1). Falta só uma nota (ver M10).

### 3.6 Exemplo analítico
* O modelo separável está correto. As primitivas $\int\mu^{-1/2}d\mu=2\sqrt\mu$ e $\int p^{-1}dp=\ln p$, a
  simplificação $\sqrt{110}-3\sqrt{10}$, as unidades e a substituição numérica foram conferidas (itens 25–31).
  Cada integral iterada age apenas sobre o termo que depende da sua variável. É um excelente exemplo de Cálculo II.
* A comparação com o modelo completo (−8,70 s) está explicada corretamente no documento, que aponta efeitos nos
  dois sentidos. A cena 10 simplifica demais essa explicação (ver M5).

### 3.7 Otimização
* $\mathbf a^*=\arg\min\bar T$: grade 21×21, depois Nelder–Mead e Hessiana por diferenças centrais. A metodologia
  está correta.
* A afirmação "evidência, não prova, de mínimo global" é a formulação adequada. O revisor confirmou que a grade
  tem um único mínimo local discreto, o que reforça a evidência sem constituir prova.
* "Mínimo local estrito" exige $\nabla\bar T(\mathbf a^*)=0$ **e** Hessiana definida positiva. O gradiente não é
  reportado, e a função tem ruído de $\sim10^{-5}$ s (ver M2). Com $h=0{,}02$, o ruído induz erro de
  $\sim10^{-5}/h^2\approx0{,}03$ s/unid² na Hessiana, desprezível diante de $\lambda_{\min}=1{,}58$. A conclusão de
  definida positiva é robusta.
* A análise de robustez (§5.4) é honesta e central. A **existência** do ótimo interior é robusta, mas a **posição**
  e o **tamanho do ganho** não são. Com arrasto das asas ×1,25, o ganho cai para 0,003 %; com ×0,8, sobe para
  0,34 %. Isso também precisa aparecer na apresentação (ver I3).

---

## 4. Afirmações exibidas na apresentação

| Cena (arquivo:linha) | Afirmação / número exibido | Fonte | Rótulo | Avaliação |
|---|---|---|---|---|
| 02 (act1.tsx:203) | ρ, m, vetores em "escala qualitativa" | `model-params.json` | hypothesis | OK |
| 02 (act1.tsx:208) | Pergunta central ("…validar experimentalmente no F1 26") | — | — | OK (é a pergunta, não uma afirmação) |
| 03 (act1.tsx:286–288) | 5.793 m oficial; 5.780,8 m da linha; −0,21 % | `monza-line.json` (`length`, `lengthDifferencePct`) | measured / model | OK |
| 03 (act1.tsx:291) | "Curva mais fechada (raio da linha)" = **13,5 m** | `corners[].minRadius` (geometria **bruta**, σκ = 0) | model | **Inconsistente** com a curvatura filtrada usada pelo modelo (I6) |
| 05 (act2.tsx:99, 117–118) | $T=\int_0^{5780,8}ds/v$; volta de referência 1:29,180 | `lap-nominal.json → lapTime` | model, μ = p = 1 | OK |
| 06 (act2.tsx:190–205) | ρ, C_DA, F_D, tabela de menor/maior arrasto com v terminal e T̄ | `model-params.json`, `optimization.json → candidates` | hypothesis / model | OK; fluxo rotulado "não é CFD" |
| 07 (act2.tsx:277–281) | C_LA, F_L a 252 km/h, $F_{\text{lat,máx}}=\mu(mg+F_L)$ | `model-params.json` | hypothesis | Números OK; **μ aqui é absoluto** (I4) |
| 07 (act2.tsx:290–295) | T̄(0,0) = 90,464; T̄(1,1) = 89,581; T̄(a*) = 89,456 s; "maximizar a velocidade nas retas não minimiza o tempo" | `optimization.json → Tbar`, `TbarStar` | model | OK |
| 08 (act2.tsx:397–405) | Inequação de aderência, $v_{\text{curva}}$, R = 53,1 m, 125,1 vs. 121,2 km/h | `lap-nominal.json → kappaModel, v` | model / hypothesis | Correto; **μ absoluto** (I4); falta nota sobre a diferença (M10) |
| 08 (act2.tsx:411–415) | Hipóteses e condição de validade | — | — | OK, bom |
| 09 (act2.tsx:493–499) | Fórmula de T̄, domínio, "peso uniforme ⇒ tempo médio esperado", "não garante mínimo absoluto" | `triple-integral.json → domain` | model | OK, exemplar |
| 10 (act2.tsx:555) | Δμ, Δp, "μ e p independentes e uniformes" | `domain` | hypothesis | OK |
| 10 (act2.tsx:560) | 64 voltas, T entre 86,01 e 93,42 s | `reference.T` | — | OK |
| 10 (act2.tsx:564) | "ordem indiferente (Fubini): diferença máxima entre as 6 ordens = 2,8e−14" | `fubini.maxDiscreteDiff` | — | Correto, mas fraco (M6) |
| 10 (act2.tsx:569–570) | T̄ = 89,546 s, σ = 1,83 s, T(μ = p = 1) = 89,180 s, erro de quadratura ~1e−5 s | `reference` | model | OK |
| 10 (act2.tsx:577) | "O modelo completo é 8,70 s mais lento porque inclui aceleração e frenagem" | `analytic-example.json → comparison` | model | Simplificação (M5) |
| 11 (act3.tsx:146–152) | Só as asas otimizadas; demais constantes; "correspondência com o F1 26 exige calibração" | — | — | OK, exemplar |
| 11 (act3.tsx:164–170) | a* = (0,723; 0,756); T̄ = 89,456 / 89,546 s; ganho 0,090 s (0,10 %); Hessiana PD; "evidência — não prova"; "sensível ao arrasto das asas" | `optimization.json` | model | Números OK; **ganho sem contexto de dispersão nem faixa de robustez** (I3) |
| 12 (act3.tsx:243–250) | Tabela "**Padrão** × calculado" com coluna "Referência" (0,5; 0,5); "valor no F1 26: calibração pendente" | `optimization.json → aRef, aStar` | pending | Título confunde referência do modelo com setup padrão do jogo (I2) |
| 12 (act3.tsx:253) | Justificativa: ganho nas curvas lentas Rettifilo, Roggia, Ascari, Parabolica | — | — | Parcial: omite Lesmo e o mecanismo frenagem/tração (M7) |
| 12 (act3.tsx:258–264) | "Optimization complete" / "Ready for validation" | — | model | OK (rotulado como otimização do modelo) |
| 14 (act4.tsx:178) | HUD "**marcha**" | **limiares fixos de km/h no código**; o modelo não tem câmbio | model (rótulo do HUD) | **Dado inventado** (I5) |
| 14 (act4.tsx:202–206) | Tempo experimental "—:——.———" e "aguardando voltas registradas" | `experiments.json → status: pending` | pending | OK, exemplar |
| 14 (act4.tsx:209–210) | "**Previsão do modelo** · μ = p = 1" 1:29,081; T̄ 1:29,456 ao lado do tempo do jogo | `lap-optimal.json`, `triple-integral.json` | — | **Sugere previsão do tempo absoluto do jogo** (I1) |
| 15 (act4.tsx:263–272) | "Previsto × experimental", colunas "Setup padrão" / "Setup calculado"; T̄ previsto do "padrão" = referência do modelo | `triple-integral.json`, `lap-*.json` | model / pending | Ressalva na linha 272, mas a comparação de linhas mistura bases (I2) |
| 15 (act4.tsx:277–279) | Δt(s) acumulado; "subidas: ganho (curvas), descidas: perda (retas)" | `lap-*.json → t` | model | OK; coerente com o item 47 |
| 15 (act4.tsx:284–287) | M previsto 0,10 % ao lado de M medido; E = \|T_exp − T_teórico\|/T_exp | `optimization.json`; `experiments.json` | model / pending | M: bases diferentes (I2); E mede viés absoluto, que o modelo declara não prever (I1) |
| 15 (act4.tsx:293) | "Leitura honesta": ganho só confirmado se maior que a dispersão | `optimization.json` | — | OK; falta quantificar (I3) |
| 16 (act4.tsx:342–346) | Equações-resumo, incluindo $\tfrac{mv^2}{R}\le\mu(mg+F_L)$ | — | — | μ absoluto (I4) |

**Notação (s, μ, p, a, T̄).** $s$, $p$, $\mathbf a=(w_f,w_r)$ e $\bar T$ são consistentes entre os documentos e as
cenas 05, 09, 10, 11, 12, 14 e 15. A exceção é **μ**: nos documentos e nas cenas 09/10 ele é o fator relativo em
[0,90; 1,10], que multiplica $\mu_0=1{,}75$. Nas cenas 07, 08 e 16, o mesmo símbolo aparece como coeficiente
absoluto (o valor substituído na cena 08 é 1,75).

---

## 5. Problemas encontrados

### Crítico
Nenhum. Não há erro matemático, número inventado apresentado como medido, nem alegação de ótimo garantido. Os
dados experimentais aparecem corretamente como `pending`.

### Importante

**I1 — O tempo absoluto do modelo é apresentado como "previsão" sem mostrar na tela a diferença de cerca de 9 %.**
O documento diz que o modelo "não prevê o tempo absoluto de volta do jogo nem da F1 real" (MATHEMATICAL_MODEL.md:12–16,
§6 linhas 413–417) e que ele fica 9,04 % acima da pole de 2026 (item 45). Mesmo assim, a cena 14 rotula 1:29,081 como
"**Previsão do modelo**" ao lado do "Tempo experimental (F1 26)" (act4.tsx:209–210). A cena 15 chama de "T previsto" e
"T̄ previsto" e calcula $E=|T_{\text{exp}}-T_{\text{teórico}}|/T_{\text{exp}}$ com o T̄ absoluto (act4.tsx:255, 265–266,
286–287). Nenhuma cena menciona a diferença para a pole (`grep 81.786|pole src/scenes` não encontra nada). Quando houver
dados, E vai dar cerca de 9 % ou mais, e o público pode ler isso como falha não anunciada.
*Correção:*
* trocar "Previsão do modelo" por "Tempo do modelo (comparativo)";
* incluir na cena 14 ou 15 uma linha fixa: "Tempo absoluto do modelo ≈ 9 % acima da pole real de 2026 (1:21,786);
  o modelo compara setups, não prevê o tempo do jogo" (fonte `lap-nominal.json → reference`);
* rotular E como "viés absoluto (esperado ≈ 9 %; não é o critério de validação)";
* adotar como critério principal o erro **da diferença**,
  $E_\Delta=|\Delta T_{\text{exp}}-\Delta\bar T_{\text{modelo}}|$, com $\Delta T_{\text{exp}}$ dado pela diferença das
  médias ± erro-padrão.

**I2 — "Setup padrão" do jogo e "referência do modelo" são postos lado a lado como se fossem a mesma base.**
O documento é explícito: a referência (0,5; 0,5) "**não** é o setup padrão do jogo" (MATHEMATICAL_MODEL.md:341–342;
`model-params.json → wfRef.note`). As telas fazem o contrário:
* a cena 12 tem o título "Padrão × calculado" (act3.tsx:243);
* a cena 15 põe o T̄ da referência na coluna "Setup padrão" (act4.tsx:263–266);
* a cena 15 exibe o M previsto (0,10 %, contra a referência do modelo) ao lado do M medido (contra o padrão do jogo),
  como se fossem a mesma grandeza (act4.tsx:285).

A nota da linha 272 ajuda, mas não basta. Além disso, M é calculado com a **melhor** volta (act4.tsx:254), enquanto o
documento recomenda comparar médias e desvio-padrão (MATHEMATICAL_MODEL.md §8.2).
*Correção:*
* renomear para "Referência do modelo (0,5; 0,5) × calculado";
* na cena 15, separar as linhas do modelo (colunas "ref. modelo" / "a\*") das linhas do jogo (colunas "padrão F1 26" /
  "calculado aplicado no F1 26");
* marcar o M previsto como "relativo à referência do modelo, não ao padrão do jogo, até a calibração (§9)";
* calcular M com médias e exibir o intervalo $\pm2\,\mathrm{SE}$.

**I3 — O ganho previsto (0,09 s; 0,10 %) aparece sem escala de significância nem faixa de robustez.**
A cena 11 mostra o ganho em verde, sem contexto (act3.tsx:167). A cena 15 diz qualitativamente que ele precisa
superar a dispersão (act4.tsx:293), sem quantificar. Para contextualizar:
* *Dentro do modelo*, o revisor calculou o ganho pareado nos 64 nós: a\* vence em todas as condições, com ganho entre
  0,027 e 0,157 s (desvio 0,026 s, item 46). Isso mostra que a comparação relevante é pareada. O $\sigma_T=1{,}83$ s
  exibido na cena 10 é a dispersão do tempo absoluto entre condições, não a incerteza do ganho, e o público pode
  confundir as duas.
* *No experimento*, para detectar $\Delta=0{,}09$ s com $\Delta>2\,\mathrm{SE}$, em que
  $\mathrm{SE}=\sigma_{\text{volta}}\sqrt{2/n}$, são necessárias $n\ge2(2\sigma/\Delta)^2$ voltas por setup. Os valores
  de $\sigma$ abaixo são **ilustrativos**, não medidos:

  | $\sigma_{\text{volta}}$ | voltas por setup |
  |---|---|
  | 0,1 s | ≈ 10 |
  | 0,2 s | ≈ 40 |
  | 0,3 s | ≈ 89 |

* *Robustez*: com ±25 % no arrasto das asas, o ganho varia de 0,003 % a 0,34 % (`optimization.json → robustness`).
  A cena 11 fala só da sensibilidade da *posição* de a\*.

*Correção:*
* acrescentar às cenas 11 e 15 a frase "ganho pequeno: comparável à dispersão típica entre voltas; ±25 % no arrasto das
  asas o leva de ≈ 0 a 0,34 %";
* acrescentar a MATHEMATICAL_MODEL §8.2 a fórmula do número de voltas;
* exibir o ganho pareado (mín.–máx. sobre D) em vez de, ou além de, $\sigma_T$.

**I4 — μ tem dois significados.** Nos documentos e nas cenas 09/10, μ ∈ [0,90; 1,10] é o fator relativo, e o atrito
absoluto é $\mu_{\text{eff}}=\mu\mu_0[1-k_b(\beta-\beta_0)^2]$ (PHYSICS_MODEL §6). Nas cenas 07 (act2.tsx:281),
08 (act2.tsx:397, 399, 414; valor substituído 1,75 na linha 402) e 16 (act4.tsx:344), μ aparece como coeficiente
absoluto. Um avaliador de Cálculo vai perceber que a variável de integração "μ ≈ 1" foi substituída por 1,75.
*Correção:* escrever $\mu_{\text{eff}}$ (ou $\mu\,\mu_0$) nessas equações e no texto "F_lat,máx"; na cena 08, rotular
"μ_eff = μ·μ₀ = 1,75 (μ = 1)".

**I5 — A marcha exibida no HUD da cena 14 é inventada.** `const kmh = [95, 132, …, 345]` (act4.tsx:178) gera uma
marcha a partir de limiares arbitrários, dentro de um painel rotulado "Simulação do modelo · setup calculado" com selo
`model` (act4.tsx:189). O modelo não tem câmbio (PHYSICS_MODEL §1, H1–H16), e o AGENTS.md §1 proíbe que as visuais
inventem dados.
*Correção:* remover a marcha, ou rotulá-la "ilustrativa" fora do bloco `model`. Com telemetria disponível, usar
`samples.gear`.

**I6 — O "raio da curva mais fechada" da cena 03 vem da geometria bruta, não da usada pelo modelo.** A cena 03 exibe
`min(corners[].minRadius)` = **13,5 m** (T5) com selo `model` (act1.tsx:291). Esse é o valor sem filtro (σκ = 0,
`lap-nominal.json → sigmaKappaSensitivity[0]`), que o próprio PHYSICS_MODEL §2 descreve como contaminado por ruído de
poligonização. A simulação usa σκ = 8 m, com mínimo de 20,1 m (T2) e 26,0 m em T5. A cena 08, por sua vez, já usa a
curvatura filtrada (53,1 m).
*Correção:* exibir `sigmaKappaSensitivity[σ=8].minRadiusByCorner` (ou `1/max|kappaModel|`), ou trocar o rótulo para
"geometria bruta do modelo 3D (antes do filtro)".

### Menor

* **M1 — Convexidade usada em Jensen** (MATHEMATICAL_MODEL.md:107–111). "T é convexa em (μ,p)" é justificada por um
  argumento heurístico. O revisor verificou só a convexidade **separada** ao longo das linhas de nós; a convexidade
  conjunta (Hessiana PSD em μ, p) não foi demonstrada. A conclusão numérica $\bar T>T(\bar\mu,\bar p)$ vale de
  qualquer forma. *Correção:* escrever "observa-se numericamente que T é convexa em μ e em p separadamente; a lacuna
  positiva é compatível com Jensen".
* **M2 — Gradiente em a\* não reportado** (MATHEMATICAL_MODEL.md:320–322; act3.tsx:170). "Mínimo local estrito"
  requer $\nabla\bar T=0$ além de H ≻ 0. *Correção:* incluir em `optimization.json → hessian` o gradiente por
  diferenças centrais em a\* e escrever "mínimo local estrito dentro da precisão numérica (~10⁻⁵ s)".
* **M3 — A tabela de convergência de Gauss omite n = 3** (MATHEMATICAL_MODEL.md:174–177). n = 3 tem erro de
  $2{,}2\times10^{-4}$, maior que o de n = 2 (`convergence.gauss[2]`). *Correção:* incluir a lista completa ou dizer
  "patamar entre 10⁻⁶ e 2×10⁻⁴ s".
* **M4 — Erro em h** (MATHEMATICAL_MODEL.md:151). O valor ≈ 0,008 s foi medido contra h = 0,5 m, que ainda não está
  convergido. A extrapolação de Richardson com a ordem 1,66 dá ≈ 0,009 s. *Correção:* citar "≈ 0,01 s".
* **M5 — Cena 10, passo "ana"** (act2.tsx:577). Atribui os 8,70 s só a "aceleração e frenagem". O documento
  (MATHEMATICAL_MODEL.md:284–292) mostra também o efeito oposto: sem downforce, o modelo simplificado é mais lento nas
  curvas rápidas. *Correção:* "…principalmente porque ignora aceleração e frenagem (e, em sentido oposto, a downforce)".
* **M6 — Cena 10, passo "ip"** (act2.tsx:564). Mostra só o Fubini discreto (2,8e−14), que é trivial. *Correção:*
  acrescentar "com regras diferentes: 1,1e−5 s" (`fubini.maxIndependentDiff`).
* **M7 — Justificativa da cena 12** (act3.tsx:253). Pela decomposição do revisor (item 47), o ganho vem das
  **frenagens** (+0,280 s) e das **saídas de curva limitadas por tração** (+0,228 s). A fase de aderência pura dá só
  +0,012 s, e as retas perdem 0,421 s. Por curva, Lesmo 1 e 2 também contribuem (≈ 0,17 s com a frenagem), e a
  Curva Grande perde (−0,078 s). *Correção:* "o ganho nas frenagens e saídas das curvas lentas e médias (Rettifilo,
  Roggia, Lesmo, Ascari, Parabolica) compensa a perda nas retas e na Curva Grande".
* **M8 — Δt(s) da cena 15** (act4.tsx:249). `t[]` termina no nó N−1, então o gráfico fecha em 0,0991 s, e não no
  ΔT = 0,0987 s da volta. Diferença estética de 0,4 ms. *Correção:* acrescentar o ponto s = L com `lapTime`.
* **M9 — A pole de referência não foi verificada pelo revisor.** 1:21,786 (P. Gasly, 2026) está como
  `status: "measured"` em `lap-nominal.json → reference`, e não foi feita consulta externa. *Correção:* a equipe deve
  conferir a fonte FIA citada antes da apresentação.
* **M10 — Cena 08.** Falta uma nota explicando por que $v$ simulada no ápice (121,2 km/h) < $v_{\text{curva}}$ da
  fórmula (125,1 km/h): o ápice está em fase de tração, e a fórmula omite cos θ e o fator de balanço. *Correção:* uma
  linha de nota.

---

## 6. Veredito

**Aprovado com ressalvas.**

* **Correção matemática.** A formulação da integral tripla, o domínio, o elemento de volume, a normalização e a
  interpretação como tempo esperado sob μ, p uniformes e independentes estão corretos. O argumento de Fubini–Tonelli,
  a derivação de $v_{\text{curva}}$ com sua condição de validade e o exemplo analítico (2√μ e ln p) também.
* **Reprodutibilidade.** Todos os 45 números conferidos se reproduzem a partir dos próprios JSON. Os 28 testes Python
  e os 12 testes do espelho TS passam.
* **Honestidade dos documentos.** É alta: hipóteses rotuladas, "evidência, não prova" de mínimo global, mapeamento
  jogo ↔ a declarado desconhecido, diferença de 9 % documentada, robustez reportada, experimento `pending`.
* **Ressalvas.** Estão na **camada de apresentação**. Corrigir antes da apresentação:
  * I1: o tempo absoluto do modelo aparece como "previsão" e a diferença de 9 % não é mostrada;
  * I2: o setup padrão do jogo e a referência do modelo são misturados em M e nas tabelas;
  * I3: o ganho de 0,09 s aparece sem escala de significância nem faixa de robustez;
  * I4: μ tem dois significados;
  * I5: a marcha no HUD é inventada;
  * I6: a cena 03 mostra o raio bruto em vez do filtrado.

  Nenhum desses itens invalida a matemática, mas os quatro primeiros podem levar a banca a conclusões que o próprio
  modelo não sustenta.
* **Validação experimental.** Ainda não existe (`experiments.json → status: "pending"`). A pergunta central do projeto
  ("…validada experimentalmente no F1 26") continua **em aberto**, e a apresentação diz isso corretamente.
