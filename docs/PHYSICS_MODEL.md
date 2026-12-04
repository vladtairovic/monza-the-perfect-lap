# Modelo Físico do Simulador de Volta — MONZA: THE PERFECT LAP

Este documento deriva o integrando $1/v(s,\mu,p;\mathbf a)$ usado na integral tripla de
[`MATHEMATICAL_MODEL.md`](MATHEMATICAL_MODEL.md). O código está em `science/monza/lapsim.py`, com espelho
idêntico em `src/engines/mathematics/lapSim.ts`. Unidades SI. Todos os coeficientes estão em
`public/data/calculations/model-params.json`, cada um com `value`, `unit`, `status`, `note` e `source`.

## 1. Escopo e tipo de modelo

É um simulador **quase-estático (QSS) de massa pontual** sobre uma linha de corrida fixa (Siegler, Deakin &
Crolla, 2000; Brayshaw & Harrison, 2005). Em cada ponto $s$ o carro está em equilíbrio instantâneo de forças.
A velocidade é a maior compatível com três restrições:
1. o limite de aderência em curva;
2. a capacidade de acelerar desde o trecho anterior;
3. a capacidade de frear até o trecho seguinte.

Não há dinâmica de guinada, suspensão, pneus transitórios nem transferência de carga (hipóteses H1–H5).

## 2. Linha de corrida e pré-processamento

`public/data/track/monza-line.json` (lead) contém a linha extraída do modelo 3D fornecido:
* comprimento $L=5780{,}78$ m;
* $N=2890$ nós com passo uniforme $h=L/N=2{,}000270$ m;
* curvatura com sinal $\kappa(s)$ (+ = esquerda);
* elevação $y(s)$.

A volta é no sentido horário, com $\int_0^L\kappa\,ds=-2\pi$. O nó $N$ coincide com o nó 0, então a grade é
periódica.

* **Filtro de curvatura** (`sigmaKappa` = 8 m, status `numerical`). A geometria da faixa de borracha do modelo
  3D tem ruído de poligonização com comprimento de onda de 20–30 m: na Curva Grande, por exemplo, $\kappa$
  oscila entre 0,005 e 0,0001 m⁻¹ a cada ~20 m. Nenhum carro segue esse padrão. Aplicamos uma convolução
  periódica com núcleo gaussiano de massa unitária, $\tilde\kappa=G_\sigma*\kappa$. A função de transferência
  $\hat G(\lambda)=e^{-2\pi^2\sigma^2/\lambda^2}$ atenua o ruído ($\lambda\le30$ m) a ≤ 25 % e preserva mais
  de 95 % das feições com $\lambda\ge150$ m, que são as curvas. Como $\int G_\sigma=1$, a virada total se
  conserva exatamente: $h\sum\tilde\kappa_i=h\sum\kappa_i=-2\pi$ (teste
  `test_curvature_filter_preserves_total_turning`). A sensibilidade do tempo nominal a $\sigma_\kappa$ está em
  `lap-nominal.json → sigmaKappaSensitivity`: 0 m → 96,2 s; 4 m → 93,1 s; 8 m → 89,2 s; 12 m → 86,5 s.
* **Greide:** $\sin\theta_i=(y_{i+1}-y_{i-1})/(2h)$ por diferença central periódica, com
  $|\sin\theta|\le0{,}026$.

## 3. Forças e limite de aderência em curva

| força | expressão |
|---|---|
| carga normal | $N(v)=m\,g\cos\theta+\tfrac12\rho\,C_LA\,v^2$ |
| demanda lateral | $F_y=m\,v^2\,|\kappa|$ |
| arrasto | $D(v)=\tfrac12\rho\,C_DA\,v^2$ |
| rolamento | $R(v)=C_{rr}\,N(v)$ |
| componente do peso | $m\,g\sin\theta$ (positivo em subida) |
| círculo de atrito | $F_x^2+F_y^2\le(\mu_{\text{eff}}N)^2$ |

**Velocidade limite em curva.** Com toda a aderência usada lateralmente ($F_x=0$):

$$
m v^2|\kappa|=\mu_{\text{eff}}\left(m g\cos\theta+\tfrac12\rho C_LA v^2\right)
\iff v^2\left(m|\kappa|-\tfrac12\mu_{\text{eff}}\rho C_LA\right)=\mu_{\text{eff}}\,m\,g\cos\theta .
$$

$$
\boxed{\,v_c=\sqrt{\frac{\mu_{\text{eff}}\,g\cos\theta}{|\kappa|-\dfrac{\mu_{\text{eff}}\rho C_LA}{2m}}}\quad\text{se}\quad m|\kappa|>\tfrac12\mu_{\text{eff}}\rho C_LA\,}
$$

**Condição de validade.** Se $m|\kappa|\le\frac12\mu_{\text{eff}}\rho C_LA$, a capacidade lateral cresce com
$v^2$ mais depressa que a demanda. Nesse caso o trecho **não é limitado por aderência** em velocidade nenhuma
($v_c=+\infty$, representado numericamente por `vCap` = 150 m/s, inatingível). Isso define um raio crítico
$R^*=2m/(\mu_{\text{eff}}\rho C_LA)$. Na configuração de referência, $R^*=215$ m. Por isso a Curva Grande
(raio filtrado ≥ 227 m) é feita de pé embaixo, enquanto a Parabolica não.

## 4. Aceleração (passada para frente)

**Potência disponível (unidade de potência 2026; regulamento FIA, ver Fontes):**

$$
P(v;p)=p\,\eta\left[P_{ICE}+\varphi\,P_K\,f(v)\right],\qquad
f(v)=\operatorname{clip}\!\left(\frac{v_2-v}{v_2-v_1},0,1\right),
$$

* $P_{ICE}=400$ kW;
* $P_K=350$ kW (MGU-K);
* $v_1=290$ km/h e $v_2=355$ km/h: a potência elétrica é reduzida acima de 290 km/h e zera a 355 km/h. A forma
  **linear** entre esses pontos é hipótese, porque o regulamento define uma curva própria;
* $\eta=0{,}93$ (transmissão);
* $\varphi=0{,}5$: fração média utilizável da potência elétrica, limitada pela energia recuperável de
  ≤ 8,5 MJ/volta.

O modelo verifica a hipótese $\varphi$ calculando a energia do MGU-K efetivamente implantada nos trechos
limitados por potência: 7,48 MJ na referência e 8,15 MJ no ótimo, ambos ≤ 8,5 MJ.

**Tração (eixo traseiro, sem transferência longitudinal):**

$$
F_{\text{tr}}=\mu_{\text{eff}}\,N_r(v)\sqrt{1-\left(\frac{F_y}{\mu_{\text{eff}}N}\right)^2},\qquad
N_r=(1-\beta_0)\,m g\cos\theta+(1-\beta)\tfrac12\rho C_LA v^2 .
$$

A força motriz é $F_d=\min\{P(v;p)/v,\;F_{\text{tr}}\}$. Com $u=v^2$ e $\frac{du}{ds}=2v\frac{dv}{ds}=2a$:

$$
\frac{du}{ds}=\frac{2}{m}\Big[F_d-D-R\Big]-2g\sin\theta .
$$

## 5. Frenagem (passada para trás)

A frenagem usa as quatro rodas, com o círculo de atrito completo e o arrasto e o rolamento ajudando:

$$
-\frac{du}{ds}=\frac{2}{m}\Big[\mu_{\text{eff}}N\sqrt{1-\big(F_y/(\mu_{\text{eff}}N)\big)^2}+D+R\Big]+2g\sin\theta .
$$

Ela é integrada de $s_{i+1}$ para $s_i$: a velocidade máxima em $s_i$ que ainda permite frear até o limite
seguinte. A ~330 km/h a desaceleração do modelo chega a ≈ 6 g, porque a downforce aumenta a carga normal.

## 6. Mapa de setup e balanço aerodinâmico

O vetor $\mathbf a=(w_f,w_r)\in[0,1]^2$ é uma coordenada **normalizada do modelo**: nível de asa dianteira e de
asa traseira.

$$
C_LA=C_LA_0+\lambda_fw_f+\lambda_rw_r,\qquad
C_DA=C_DA_0+D_f(w_f-m_f)^2+D_r(w_r-m_r)^2,\qquad
\beta=\frac{b_0C_LA_0+\lambda_fw_f}{C_LA}.
$$

* **Downforce linear no nível de asa.** A faixa $C_LA\in[2{,}9;\,4{,}4]$ m² corresponde a baixa/média
  downforce, coerente com a redução de ~30 % prevista para 2026.
* **Polar parabólica.** É o arrasto induzido $\propto C_L^2$ (teoria da linha sustentadora; Anderson; Katz). A
  eficiência incremental $\partial C_LA/\partial C_DA=\lambda/[2D(w-m)]$ decresce ao longo do domínio: de 12 a 4
  na asa dianteira e de 6 a 2 na traseira. O vértice $m_f=m_r=-0{,}5$ fica fora do domínio e fixa a razão 3:1
  entre os extremos.
* **Linha de balanço.** $\lambda_f$ e $b_0$ foram escolhidos para que, **para todo** $w_r\in[0,1]$, exista
  $w_f\in[0,1]$ com $\beta=\beta_0$. É o que ocorre num carro real, em que a asa dianteira é o ajuste fino do
  balanço. A linha de balanço é $w_f=0{,}132+0{,}716\,w_r$.
* **Penalidade de desbalanço.** $\mu_{\text{eff}}=\mu\,\mu_0\left[1-k_b(\beta-\beta_0)^2\right]$, com
  $\beta_0=0{,}45$ (fração estática dianteira).

**Derivação de $k_b$ (modelo de dois eixos em regime permanente).** Em curva estacionária, o equilíbrio de
momentos de guinada exige forças laterais por eixo proporcionais à carga estática:
* $F_{yf}=\beta_0\,m a_y$;
* $F_{yr}=(1-\beta_0)\,m a_y$.

As cargas normais são:
* $N_f=\beta_0W+\beta L_a$;
* $N_r=(1-\beta_0)W+(1-\beta)L_a$, com $L_a$ = downforce.

Se $\beta>\beta_0$, o eixo traseiro satura primeiro e

$$
m\,a_{y,\max}=\frac{\mu N_r}{1-\beta_0}=\mu\left[W+L_a-L_a\frac{\beta-\beta_0}{1-\beta_0}\right].
$$

A perda relativa de capacidade é $\frac{L_a}{W+L_a}\cdot\frac{|\beta-\beta_0|}{1-\beta_0}$. Ela vale
$\frac{|\beta-\beta_0|}{2(1-\beta_0)}$ quando $L_a=W$, o que ocorre a ≈ 200 km/h. Igualando o substituto
quadrático suave $k_b\Delta^2$ a essa perda em $\Delta=0{,}10$:

$$
k_b=\frac{1}{2(1-\beta_0)\,\Delta}=\frac{1}{2\cdot0{,}55\cdot0{,}10}=9{,}09 .
$$

A penalidade quadrática foi mantida, em vez do limite exato com "quina", para preservar a forma fechada de $v_c$
(§3) e a diferenciabilidade de $\bar T(\mathbf a)$. Isso permite verificar o mínimo pela Hessiana.

## 7. Algoritmo numérico

1. $v_{c,i}$ pela forma fechada (§3) em todos os nós.
2. **Passada para frente** em $u=v^2$ pelo método de **Heun** (Runge–Kutta 2 explícito):
   * preditor de Euler $\tilde u=u_i+2h\,a(v_i,s_i)$, com $\tilde v=\min(\sqrt{\tilde u},v_{c,i+1})$;
   * corretor trapezoidal $u_{i+1}=u_i+h\,[a(v_i,s_i)+a(\tilde v,s_{i+1})]$;
   * recorte $v_{i+1}=\min(\sqrt{u_{i+1}},v_{c,i+1})$.
3. **Passada para trás**, análoga com a desaceleração máxima, de $s_{i+1}$ para $s_i$.
4. **Volta lançada:** cada passada é repetida, realimentando a velocidade final como inicial, até
   $|\Delta v_0|<10^{-10}$ m/s. Como a passada "esquece" a condição inicial no primeiro nó limitado por
   aderência, bastam 2 iterações para frente e 1 para trás.
5. $v_i=\min(v^{\to}_i,v^{\leftarrow}_i)$, $T=h\sum_i1/v_i$ (trapézio periódico) e tempo acumulado
   $t_i=\sum_{k<i}\frac h2(1/v_k+1/v_{k+1})$.

A primeira versão usava Euler explícito, e a troca por Heun reduziu o erro de discretização. Com $h=2$ m o erro
do tempo absoluto ficou em ≈ 0,008 s, contra ≈ 0,27 s com Euler. A diferença entre setups convergiu a
$2\times10^{-5}$ s (`MATHEMATICAL_MODEL.md` §3.1). O cálculo é vetorizado sobre lotes de casos
(setup, $\mu$, $p$): 3000 voltas por varredura em ≈ 1,5 s.

**Classificação de fases** (`lap-*.json → phase`):
* 0 = limite de aderência;
* 1 = tração;
* 2 = potência;
* 3 = frenagem.

Frações do tempo na volta nominal: 1,2 % / 19,6 % / 62,7 % / 16,5 %.

## 8. Parâmetros

| parâmetro | valor | unidade | status | justificativa / fonte |
|---|---:|---|---|---|
| $g$ | 9,80665 | m/s² | constant | gravidade padrão |
| $\rho$ | 1,16 | kg/m³ | hypothesis | ar a ~25 °C, ~990 hPa (Monza ≈ 160 m) |
| $m_{\min}$ | 768 | kg | regulation | massa mínima 2026 com piloto, sem combustível [FIA] |
| $m_{fuel}$ | 30 | kg | hypothesis | volta lançada de treino |
| $m$ | 798 | kg | derived | $m_{\min}+m_{fuel}$ (campo `m` de `model-params.json`) |
| $\mu_0$ | 1,75 | – | hypothesis | slick seco na janela térmica; típico 1,6–1,9 [Milliken; Pacejka] |
| $\beta_0$ | 0,45 | – | hypothesis | distribuição estática dianteira |
| $k_b$ | 9,09 | – | hypothesis | derivado no §6 |
| $C_{rr}$ | 0,012 | – | hypothesis | pneus de competição |
| $P_{ICE}$ | 400 | kW | regulation | [FIA 2026] |
| $P_K$ | 350 | kW | regulation | [FIA 2026] |
| $v_1$, $v_2$ | 290, 355 | km/h | regulation | rampa do MGU-K (forma linear = hipótese) |
| $\varphi$ | 0,5 | – | hypothesis | energia ≤ 8,5 MJ/volta (verificada) |
| $\eta$ | 0,93 | – | hypothesis | perdas de transmissão |
| $C_LA_0$, $b_0$ | 2,90 m², 0,43 | – | hypothesis | assoalho/carroceria [Katz; Toet] |
| $\lambda_f$, $\lambda_r$ | 0,80; 0,70 | m² | hypothesis | ganho das asas (linha de balanço dentro do domínio) |
| $C_DA_0$ | 0,69 | m² | hypothesis | $C_DA(\mathbf a_{\text{ref}})=0{,}873$ m² (modos ativos médios) |
| $D_f$, $D_r$ | 0,0667; 0,1167 | m² | hypothesis | polares parabólicas (eficiências 12→4 e 6→2) |
| $m_f$, $m_r$ | −0,5; −0,5 | – | hypothesis | vértices das polares |
| $[\mu_1,\mu_2]$ | [0,90; 1,10] | – | hypothesis | incerteza de aderência |
| $[p_1,p_2]$ | [0,92; 1,04] | – | hypothesis | variabilidade de implantação de energia |
| $\sigma_\kappa$ | 8 | m | numerical | filtro de curvatura (§2) |

Valores derivados na referência: $C_LA=3{,}65$ m², $C_DA=0{,}873$ m², $L/D=4{,}18$, velocidade terminal
332,6 km/h, $R^*=215$ m.

## 9. Verificações automáticas (`science/tests/test_lapsim.py`)

* **Velocidade terminal em reta.** Numa reta periódica plana, a velocidade converge para a raiz de
  $pP(v)=\frac12\rho C_DAv^3+C_{rr}N(v)v$ (erro relativo $<10^{-9}$, para $p$ = 0,92; 1; 1,04). Em aclive, a
  velocidade terminal é menor e coincide com o balanço que inclui $mg\sin\theta\,v$.
* **Curva de raio constante.** Sem arrasto nem rolamento, o círculo é percorrido exatamente a $v_c$ da forma
  fechada (erro $<10^{-12}$). Com arrasto, o carro se estabiliza ligeiramente abaixo de $v_c$, no equilíbrio do
  círculo de atrito em que a tração restante iguala $D+R$ (erro $<10^{-8}$; menos de 1 % abaixo de $v_c$).
* **Ausência de limite por aderência.** Se $|\kappa|\le\mu\rho C_LA/(2m)$, então $v_c=+\infty$ (`vCap`).
* **Monotonicidade na pista real.** Mais aderência ou mais potência nunca pioram a volta.
* **Coerência na pista real.** $v\le\min(v_c,v^{\to},v^{\leftarrow})$, energia ≤ 8,5 MJ, e trapézio e Simpson
  concordam.

## 10. Limitações físicas e comparação com a realidade

* O tempo nominal do modelo (89,18 s) é ≈ 9 % maior que a pole real do GP da Itália 2026 (1:21,786, P. Gasly).
  Ela é citada **só como ordem de grandeza** e não foi usada em ajuste algum.
* A causa dominante identificada é a geometria. Os raios mínimos da linha extraída, mesmo filtrada, são menores
  que os de uma linha de corrida real que usa toda a largura e as zebras: Parabolica ≈ 50 m, Ascari ≈ 43 m,
  Lesmo 2 ≈ 46 m. Com isso o modelo passa mais tempo em curvas lentas e em aceleração limitada por tração.
* Outros fatores contribuem: massa pontual sem sensibilidade de carga dos pneus, ausência de modelo de energia
  com estado de carga da bateria, e modos aerodinâmicos ativos representados por valores médios.
* A gestão de energia de 2026 (*super clipping*, modo de ultrapassagem, modos de reta e de curva) é a parte mais
  simplificada. Ela está concentrada no fator $p$ e em $\varphi$.

## Fontes

* FIA. *2026 Formula 1 Technical Regulations* (Seção C) e *Power Unit Regulations*.
  [formula1.com — "The inside scoop on the 2026 power unit regulations"](https://www.formula1.com/en/latest/article/the-inside-scoop-on-the-2026-power-unit-regulations.68izKQ2tn1voQPWvgLVMXN):
  ICE ≈ 400 kW, MGU-K 350 kW, rampa a partir de 290 km/h e zero a 355 km/h, recuperação ≈ 8,5 MJ/volta.
* [formula1.com — "12 rule changes you need to know in 2026"](https://www.formula1.com/en/latest/article/from-smaller-cars-to-a-bigger-budget-cap-12-rule-changes-you-need-to-know-in.56uUTFhB0z5j3iZfhC0rGP):
  massa mínima 768 kg, −30 % de downforce e −55 % de arrasto previstos.
* [Red Bull Racing — guia técnico 2026](https://www.redbullracing.com/int-en/projects/bulls-guide-to-the-f1-2026-regulations/technical-regulations):
  768 kg incluem o piloto e excluem o combustível.
* [FIA — "Gasly takes sensational first career pole at Monza" (2026)](https://api.fia.com/news/f1-gasly-takes-sensational-first-career-pole-monza-ahead-russell-and-piastri):
  1:21,786, referência de ordem de grandeza.
* Milliken, W. F.; Milliken, D. L. *Race Car Vehicle Dynamics*. SAE, 1995.
* Pacejka, H. B. *Tyre and Vehicle Dynamics*. 3ª ed., Butterworth-Heinemann, 2012.
* Katz, J. *Race Car Aerodynamics: Designing for Speed*. Bentley, 1995.
* Toet, W. Aerodynamics and aerodynamic research in Formula 1. *The Aeronautical Journal* 117(1187) (2013) 1–26.
* Anderson, J. D. *Fundamentals of Aerodynamics*. McGraw-Hill: polar de arrasto e arrasto induzido.
* Brayshaw, D. L.; Harrison, M. F. *Proc. IMechE Part D* 219(6) (2005) 725–739.
* Siegler, B.; Deakin, A.; Crolla, D. SAE Technical Paper 2000-01-3563 (2000).
* Perantoni, G.; Limebeer, D. J. N. *Vehicle System Dynamics* 52(5) (2014) 653–678.
