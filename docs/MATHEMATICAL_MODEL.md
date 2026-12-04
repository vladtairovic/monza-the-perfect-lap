# Modelo Matemático — MONZA: THE PERFECT LAP

> **Pergunta central.** Como integrais triplas podem ser usadas para determinar uma configuração otimizada
> de um carro de Fórmula 1 que minimize o tempo de volta em Monza, validada experimentalmente no jogo F1 26?

Este documento descreve o modelo matemático implementado em `science/monza/` (Python, referência) e espelhado
em `src/engines/mathematics/` (TypeScript). Todos os números citados aqui vêm dos arquivos gerados por
`python science/monza/run_all.py` em `public/data/calculations/`. Cada arquivo traz um campo `status`:
`hypothesis` (hipótese), `model` (saída do modelo) ou `calibrated` (após calibração com telemetria). A dinâmica
veicular que produz o integrando está em [`PHYSICS_MODEL.md`](PHYSICS_MODEL.md).

**Aviso de honestidade científica.** O modelo não prevê o tempo absoluto de volta do jogo nem da F1 real: ele
compara configurações *dentro das hipóteses declaradas* (§10). A integral tripla dá o tempo de volta
**esperado** sob incerteza de aderência e de potência. Ela não garante que o ótimo encontrado seja o mínimo global
do carro real, e não existe mapeamento quantitativo entre os níveis de asa do modelo e os valores de setup do
jogo sem calibração experimental (§12).

## Modelo didático dos documentos (cenas 02, 04–12 e 15–16)

Fontes vigentes desde 2026-12-04: **Monza_Integrais_Triplas_Maxima_Simplificacao.pdf**
(7 páginas) e **Monza_Guia_Visual_dos_Calculos_16x9.pdf** (46 páginas). Os dois documentos
mantêm os parâmetros e o resultado anteriores, mas simplificam a resolução das integrações.
A fonte dos números é `science/monza/pdf_model.py` → `public/data/calculations/pdf-model.json`
(`status: "model"`), tipada em `src/engines/mathematics/pdfModel.ts`. Os testes Python e
TypeScript conferem os resultados publicados e a equivalência com quadratura independente.

| Etapa | Documento principal | Guia visual | Resultado ou método |
|---|---|---|---|
| Geometria | p. 1 | pp. 1–3 | L = 5793 m, Lr = 4140 m, Lc = 1653 m, R = 115,96 m |
| Potência e tração | p. 2 | pp. 4–10 | P = 650 000 W, Pw = 585 000 W, Ft ≈ 8357,14 N a 70 m/s |
| Forças | p. 3 | pp. 11–16 | FD = 4116 N, FL = 10 584 N, Fμ = 24 883,20 N |
| Curvas | p. 4 | pp. 17–20 | Vc ≈ 51,575685 m/s pelo equilíbrio Fc = Fμ |
| Dinâmica longitudinal | p. 5 | pp. 21–25 | Vmax, Vr, aceleração e frenagem; sem distância de frenagem |
| Montagem e integração em s | p. 6, §§6.1–6.3 | pp. 26–38 | Tr ≈ 49,687478817 s; Tc ≈ 32,049986086 s |
| Separação e integrais auxiliares | p. 7, §6.4 | pp. 39–44 | Fubini; Iμ por partes; Ip pela regra da potência |
| Resultado | p. 7, §6.5 | pp. 45–46 | T̄ ≈ 81,74896394454 s = 1:21,749 |

### Sequência da integral simplificada

1. Integrar a distância em cada trecho agrupado: `Tr = Lr/Vr` e `Tc = Lc/Vc`.
2. Usar linearidade e Fubini no domínio retangular positivo
   D = [0; 5793] × [0,95; 1,05] × [0,98; 1,02] (s, μ, p):
   `T̄ = K(Δμ·Tr·Ip + Δp·Tc·Iμ)`, com `K = 1/(Δμ·Δp) = 250`.
3. Integrar a aderência por partes:
   `Iμ = [√μ] + ½Iμ` ⇒ `Iμ = 2(√1,05 − √0,95) ≈ 0,100031284230`.
4. Antiderivar a potência pela regra da potência:
   `Ip = [p^(2/3)/(2/3)] = 3/2(1,02^(2/3) − 0,98^(2/3)) ≈ 0,040001185370`.
   **O novo documento não usa integração por partes para Ip.**
5. Distribuir a normalização e somar:
   `T̄ = 25·Tr·Ip + 10·Tc·Iμ ≈ 49,68895126739 + 32,06001267715 ≈ 81,74896394454 s`.

Os campos `triple.weight_r = K·Δμ` e `triple.weight_c = K·Δp` geram os pesos 25 e 10;
não são constantes fixas no código: mudanças no domínio atualizam ambos. `term_r` e `term_c`
são as contribuições já normalizadas, em segundos. Não há arredondamento intermediário.
O tempo exibido é **médio estimado**, ajustado ao alvo de calibração 1:21,750;
|81,750 − T̄| ≈ 0,00104 s não representa erro contra uma medição experimental.
Os comprimentos parciais, raio e demais parâmetros são hipóteses didáticas.

### Compatibilidade e verificações independentes

`Ar`, `Ac`, `Tbar_A`, `step_mu_r`, `step_mu_c`, `coef_p` e `coef_c` continuam no JSON
por compatibilidade com consumidores da visualização iterada. São formas equivalentes
anteriores à simplificação, não etapas adicionais do documento atual. `Tbar_A = K(Ar + Ac)`.
`Tbar_num` (quadratura `tplquad`) e `Tbar_J = Tr·(Ip/Δp) + Tc·(Iμ/Δμ)` são verificações
independentes; a regra da potência para **Ip** faz parte do novo PDF e não deve ser
rotulada como externa ao documento. A resolução atual termina na seção **6.5**, sem 6.6.

O modelo detalhado das seções abaixo continua separado e é usado pela otimização
(cena 13, `optimization.json`); ele não substitui o modelo didático do PDF.

---

## 1. Formulação do problema

O tempo de uma volta numa trajetória fixa de comprimento $L$, percorrida com velocidade escalar $v(s) > 0$
(função da abscissa curvilínea $s$), é

$$
T=\int_0^{T} dt=\int_0^{L}\frac{dt}{ds}\,ds=\int_0^{L}\frac{ds}{v(s)},
$$

pela mudança de variável $ds = v\,dt$ (válida porque $v>0$, ou seja, $s(t)$ é estritamente crescente).

A velocidade depende de três tipos de grandeza:

| Símbolo | Significado | Domínio | Natureza |
|---|---|---|---|
| $s$ | posição ao longo da linha de corrida (m) | $[0, L]$, $L = 5780{,}78$ m | variável de integração |
| $\mu$ | fator **relativo** de aderência (multiplica o atrito nominal $\mu_0$) | $[\mu_1,\mu_2]=[0{,}90;\,1{,}10]$ | variável de integração (incerteza) |
| $p$ | fator **relativo** de desempenho em reta (multiplica a potência disponível) | $[p_1,p_2]=[0{,}92;\,1{,}04]$ | variável de integração (incerteza) |
| $\mathbf a=(w_f,w_r)$ | níveis normalizados de asa dianteira e traseira | $[0,1]^2$ | **parâmetro** de projeto (setup) |

Escrevemos $v = v(s,\mu,p;\mathbf a)$. O ponto e vírgula separa as variáveis de integração do parâmetro que será
otimizado.

**Justificativa dos intervalos (hipóteses H13–H14).**
* $\mu\in[0{,}90;1{,}10]$: ±10 % em torno do atrito nominal. Representa a incerteza de condição de pneu e pista
  (temperatura, evolução da borracha, composto), que tipicamente desloca a aderência de pico em alguns por cento
  a cerca de 10 %.
* $p\in[0{,}92;1{,}04]$: variabilidade da implantação de energia (ERS) em 2026. O intervalo é **assimétrico**
  porque o valor nominal já supõe uma implantação média próxima do limite de energia recuperável
  (≈ 7,5 MJ de 8,5 MJ por volta, ver `lap-nominal.json → energyDeployedMJ`). Há mais espaço para *perder*
  potência (gestão conservadora, *clipping*, bateria baixa) do que para ganhar.

## 2. A integral tripla

### 2.1 Definição

$$
\boxed{\;\bar T(\mathbf a)=\frac{1}{\Delta\mu\,\Delta p}\iiint_{D}\frac{1}{v(s,\mu,p;\mathbf a)}\,dV,\qquad
D=[0,L]\times[\mu_1,\mu_2]\times[p_1,p_2],\qquad dV=ds\,d\mu\,dp\;}
$$

com $\Delta\mu=\mu_2-\mu_1=0{,}20$ e $\Delta p=p_2-p_1=0{,}12$.

* **Região de integração.** É uma caixa (paralelepípedo retangular) no espaço $(s,\mu,p)$, com volume
  $\operatorname{vol}(D)=L\,\Delta\mu\,\Delta p = 138{,}74$ m (as variáveis $\mu$ e $p$ são adimensionais).
* **Integrando.** $f(s,\mu,p)=1/v$ (s/m) é o "ritmo" (*pace*): o tempo gasto por metro percorrido.
* **Elemento de volume.** $dV = ds\,d\mu\,dp$. Uma "fatia" $ds$ da pista sob as condições $(\mu,p)$ contribui
  com $ds/v$ segundos.
* **Unidades.** $[\bar T] = \dfrac{1}{1\cdot 1}\cdot\dfrac{\mathrm{s}}{\mathrm{m}}\cdot\mathrm{m}\cdot 1\cdot 1=\mathrm{s}$.

### 2.2 Integração iterada (Teorema de Fubini–Tonelli)

O integrando é **positivo** e mensurável. O simulador garante $v\ge v_{\min}=1$ m/s, logo $0<1/v\le 1$ s/m: a
função é limitada numa caixa de volume finito. Pelo **Teorema de Tonelli**, a integral tripla existe e pode ser
calculada como integral iterada em **qualquer uma das $3! = 6$ ordens**. O mesmo vale pelo Teorema de Fubini,
pois $f$ é integrável em $D$. A ordem fisicamente natural é:

$$
\bar T(\mathbf a)=\frac{1}{\Delta p}\int_{p_1}^{p_2}\left[\frac{1}{\Delta\mu}\int_{\mu_1}^{\mu_2}
\underbrace{\left(\int_0^{L}\frac{ds}{v(s,\mu,p;\mathbf a)}\right)}_{T(\mu,p;\mathbf a)\ \text{(tempo de volta)}}d\mu\right]dp .
$$

1. **Integral em $s$:** para cada condição $(\mu,p)$, $T(\mu,p;\mathbf a)$ é o tempo de uma volta (s).
2. **Integral em $\mu$:** $\bar T_\mu(p)=\frac{1}{\Delta\mu}\int T\,d\mu$ é o tempo médio sobre a incerteza
   de aderência (campo `Tmu[j]` de `triple-integral.json`).
3. **Integral em $p$:** $\bar T=\frac{1}{\Delta p}\int\bar T_\mu\,dp$ (campo `Tbar`).

A ordem alternativa $\frac{1}{\Delta\mu\,\Delta p}\int_0^L\left(\iint\frac{1}{v}\,d\mu\,dp\right)ds$ também tem
leitura física. O termo entre parênteses é o **ritmo médio em cada ponto da pista**, e a visualização 3D do
domínio usa exatamente esse objeto (campo `domainGrid`).

### 2.3 Normalização e significado probabilístico

Suponha (H13) que $\mu$ e $p$ sejam variáveis aleatórias **independentes e uniformes**:
$\mu\sim\mathcal U[\mu_1,\mu_2]$ e $p\sim\mathcal U[p_1,p_2]$. A densidade conjunta é então
$\rho(\mu,p)=\frac{1}{\Delta\mu\,\Delta p}$ no retângulo e

$$
\bar T(\mathbf a)=\iint T(\mu,p;\mathbf a)\,\rho(\mu,p)\,d\mu\,dp=\mathbb E\big[T(\mu,p;\mathbf a)\big].
$$

Portanto $\bar T$ é o **tempo de volta esperado** nas condições estudadas. O fator $\frac{1}{\Delta\mu\Delta p}$
é exatamente o que torna $\rho$ uma densidade ($\iint\rho=1$). Sem ele, a integral mediria "segundos × área do
retângulo de incertezas", uma grandeza sem interpretação direta.

* **Teorema do valor médio para integrais:** como $T$ é contínua no retângulo, existe $(\mu^*,p^*)$ com
  $T(\mu^*,p^*)=\bar T$. De fato, $T_{\min}=86{,}01$ s $<\bar T<T_{\max}=93{,}42$ s (referência).
* **Desigualdade de Jensen:** $T$ é convexa em $(\mu,p)$ (o ritmo $1/v$ decresce com retornos decrescentes
  quando a aderência ou a potência aumentam). Logo
  $\bar T\ge T(\bar\mu,\bar p)$, com $\bar\mu=1$ e $\bar p=0{,}98$. Na referência:
  $\bar T-T(1;0{,}98)=0{,}1125$ s > 0 (campo `domainCenter.jensenGap`). Isso mostra por que *otimizar a média*
  não é o mesmo que *otimizar no ponto médio*.
* **Dispersão:** com a mesma quadratura,
  $\sigma_T=\sqrt{\mathbb E[T^2]-\bar T^2}=1{,}83$ s (campo `stdT`).
* **Outra distribuição.** Se fosse adotada uma densidade não uniforme $\rho(\mu,p)$ (por exemplo, normal
  truncada), bastaria substituir o fator constante por $\rho$ dentro da integral. A quadratura de
  Gauss–Legendre continua válida, com pesos multiplicados por $\rho(\mu_i,p_j)$. Mantivemos a uniforme porque não
  há dados que justifiquem outra forma ("não inventar dados").

## 3. Métodos numéricos

O integrando não tem expressão fechada: $v$ é a solução numérica do simulador quase-estático. A integral é
calculada com uma regra-produto (tensorial):

$$
\bar T\approx\frac{1}{\Delta\mu\,\Delta p}\sum_{i=1}^{n_\mu}\sum_{j=1}^{n_p}W_i\,\Omega_j\;
\underbrace{h\sum_{k=0}^{N-1}\frac{1}{v(s_k,\mu_i,p_j;\mathbf a)}}_{T_{ij}} .
$$

### 3.1 Em $s$: regra do trapézio periódica

A pista é fechada, então $1/v$ é periódica em $s$ com período $L$. Com $N=2890$ nós igualmente espaçados,
$h=L/N=2{,}000270$ m. A regra do trapézio composta numa função periódica coincide com a soma de retângulos
$h\sum_k f_k$, porque as extremidades $f_0=f_N$ se combinam. Para funções periódicas suaves essa regra converge
mais rápido que qualquer potência de $h$ (Trefethen & Weideman, 2014). Como $v(s)$ tem quinas (pontos de
frenagem), o erro dominante vem do **solver** que gera $v$, não da quadratura. A regra de Simpson periódica
($N$ par, pesos $\tfrac43,\tfrac23$ alternados) é calculada como verificação. Na volta nominal:
trapézio $89{,}18011$ s e Simpson $89{,}18008$ s, diferença de $3\times10^{-5}$ s.

**Convergência no passo $h$ (modelo inteiro).** O solver (método de Heun em $u=v^2$, ver `PHYSICS_MODEL.md`) é
reexecutado em grades **aninhadas**. Os nós nativos são subconjunto de toda grade mais fina; as grades grossas
usam um nó a cada 5 ou 2 nativos. Valores de `triple-integral.json → convergence.s`:

| $h$ (m) | $N$ | $\bar T_{\text{ref}}$ (s) | $\bar T(\mathbf a^*)$ (s) | diferença (s) |
|---:|---:|---:|---:|---:|
| 10,00 | 578 | 89,3003 | 89,2078 | 0,09254 |
| 4,00 | 1445 | 89,5049 | 89,4137 | 0,09123 |
| **2,00** | **2890** | **89,5462** | **89,4561** | **0,09013** |
| 1,00 | 5780 | 89,5399 | 89,4497 | 0,09014 |
| 0,50 | 11560 | 89,5379 | 89,4478 | 0,09011 |

Com $h=2$ m, o erro de discretização do tempo absoluto é ≈ 0,008 s (comparado com $h=0{,}5$ m). Já a
**diferença** entre configurações, que é o que a otimização usa, está convergida a $2\times10^{-5}$ s. A ordem
observada entre $h=2;1;0{,}5$ m é ≈ 1,7. É menor que 2, a ordem formal do método de Heun, porque o recorte
$v\le v_c$ e o $\min$ entre as passadas criam eventos não suaves.

### 3.2 Em $\mu$ e $p$: quadratura de Gauss–Legendre

Em $[-1,1]$, os $n$ nós $x_i$ são as raízes do polinômio de Legendre $P_n$, e os pesos são
$w_i = 2/[(1-x_i^2)P_n'(x_i)^2]$. A regra integra **exatamente polinômios de grau $\le 2n-1$**. A mudança de
variável afim

$$
\mu=\frac{\mu_1+\mu_2}{2}+\frac{\Delta\mu}{2}\,x,\qquad d\mu=\frac{\Delta\mu}{2}\,dx
\;\Rightarrow\; \int_{\mu_1}^{\mu_2}g(\mu)\,d\mu\approx\sum_i\underbrace{\tfrac{\Delta\mu}{2}w_i}_{W_i}\,g(\mu_i)
$$

leva a regra para $[\mu_1,\mu_2]$, com $\sum_iW_i=\Delta\mu$. Usamos $n_\mu=n_p=8$, ou seja, 64 voltas
simuladas por configuração. Os nós em $\mu$ são 0,903971; 0,920333; 0,947447; 0,981657; 1,018343; 1,052553;
1,079667; 1,096029. Com $n=1$ a regra é o **ponto médio**, e seu erro, 0,1125 s, é exatamente a lacuna de
Jensen do §2.3.

**Convergência em $n$** (referência, erro contra $n=16$; `convergence.gauss`):

| $n\times n$ | 1×1 | 2×2 | 4×4 | 8×8 | 12×12 |
|---|---:|---:|---:|---:|---:|
| $\bar T$ (s) | 89,43377 | 89,54619 | 89,54630 | 89,54625 | 89,54626 |
| erro (s) | $1{,}1\times10^{-1}$ | $7{,}0\times10^{-5}$ | $4{,}5\times10^{-5}$ | $1{,}0\times10^{-5}$ | $1{,}9\times10^{-6}$ |

A queda inicial é muito rápida, com 3 ordens de grandeza de $n=1$ a $n=2$. Depois o erro oscila num **patamar
de $\sim10^{-5}$ s** (relativo $\sim10^{-7}$). Isso é esperado e foi verificado: calculada numa grade discreta
em $s$, $T(\mu,p)$ não é analítica. Quando $\mu$ varia, o ponto de frenagem cruza nós da grade e a ativação do
limite $v_c$ muda de nó, o que cria pequenas quinas em $T$. O patamar fica quatro ordens de grandeza abaixo do
ganho de otimização (0,09 s) e cinco abaixo da dispersão $\sigma_T$.

### 3.3 Verificação numérica do Teorema de Fubini

Campo `triple-integral.json → fubini`:

1. **Fubini discreto.** A mesma soma tensorial, calculada nas 6 ordens ($ds\,d\mu\,dp$, $ds\,dp\,d\mu$,
   $d\mu\,ds\,dp$, …), dá valores idênticos até o arredondamento: diferença máxima de $2{,}8\times10^{-14}$ s.
   Somas finitas comutam, e esse é o análogo discreto do teorema.
2. **Ordens diferentes com regras diferentes**, que já não formam a mesma soma:

| ordem | regras | $\bar T$ (s) | diferença (s) |
|---|---|---:|---:|
| $ds\;d\mu\;dp$ | trapézio → Gauss 8 → Gauss 8 | 89,5462492 | 0 |
| $d\mu\,dp\;ds$ | Simpson 17×17 em $(\mu,p)$ em cada $s$ → trapézio | 89,5462601 | $+1{,}1\times10^{-5}$ |
| $dp\;ds\;d\mu$ | Simpson 17 → trapézio → Gauss 8 | 89,5462582 | $+8{,}9\times10^{-6}$ |

A concordância está no nível do erro de quadratura (§3.2), como o teorema prevê.

## 4. Exemplo analítico (resolvível à mão)

Para mostrar a integral tripla com primitivas elementares, usamos um **modelo simplificado separável**: sem
aerodinâmica, sem fases de aceleração e frenagem, e com velocidade constante por trecho:

$$
v(s,\mu,p)=\begin{cases}p\,V_R, & s\in\text{retas}\\[2pt] \sqrt{\mu\,\mu_0\,g\,R_k}, & s\in\text{curva }k\ (k=1,\dots,11)\end{cases}
$$

**Definições a partir dos dados reais da pista** (`analytic-example.json → segments`):
* *Curva $k$*: nós com $s_{\text{início},k}\le s_i<s_{\text{fim},k}$ das 11 curvas numeradas T1–T11 de
  `monza-line.json`. O *kink* de Serraglio é feito de pé embaixo e conta como reta.
* $L_k$ = número de nós × $h$. **Raio equivalente** $R_k=L_k/|\Delta\psi_k|$, em que
  $\Delta\psi_k=|h\sum\kappa_i|$ é o ângulo total de virada: é o arco de circunferência com o mesmo comprimento
  e a mesma virada.
* $L_R=L-\sum_kL_k=4230{,}57$ m (73 % da volta).
* $V_R=92{,}385$ m/s (332,6 km/h): velocidade terminal da configuração de referência, raiz de
  $p\,P(V)=\tfrac12\rho C_DA\,V^3+C_{rr}N(V)\,V$.
* $\mu_0=1{,}75$ e $g=9{,}80665$ m/s².

| curva | $L_k$ (m) | $\Delta\psi_k$ (°) | $R_k$ (m) | $\sqrt{\mu_0gR_k}$ (km/h) |
|---|---:|---:|---:|---:|
| T1 Rettifilo 1 | 42,0 | 69,2 | 34,8 | 88,0 |
| T2 Rettifilo 2 | 62,0 | 91,1 | 39,0 | 93,1 |
| T3 Curva Grande | 380,1 | 67,3 | 323,7 | 268,3 |
| T4 Roggia 1 | 70,0 | 52,0 | 77,2 | 131,0 |
| T5 Roggia 2 | 30,0 | 44,0 | 39,1 | 93,2 |
| T6 Lesmo 1 | 192,0 | 104,7 | 105,1 | 152,9 |
| T7 Lesmo 2 | 102,0 | 67,8 | 86,2 | 138,5 |
| T8 Ascari 1 | 90,0 | 52,5 | 98,2 | 147,8 |
| T9 Ascari 2 | 92,0 | 48,7 | 108,1 | 155,1 |
| T10 Ascari 3 | 94,0 | 39,7 | 135,6 | 173,7 |
| T11 Parabolica | 396,1 | 170,0 | 133,5 | 172,3 |

**Passo 1, integral em $s$.** Em cada trecho o integrando é constante em $s$, então
$\int_a^b c\,ds=c\,(b-a)$:

$$
\int_0^L\frac{ds}{v}=\frac{L_R}{p\,V_R}+\sum_{k=1}^{11}\frac{L_k}{\sqrt{\mu\,\mu_0\,g\,R_k}}\qquad[\mathrm{m}/(\mathrm{m/s})=\mathrm{s}].
$$

**Passo 2, integral em $\mu$.** O termo das retas não depende de $\mu$, logo sua média em $\mu$ é ele mesmo. Para
as curvas, pela regra da potência ($\int\mu^{-1/2}d\mu=2\mu^{1/2}+C$):

$$
\frac{1}{\Delta\mu}\int_{\mu_1}^{\mu_2}\mu^{-1/2}\,d\mu=\frac{2\left(\sqrt{\mu_2}-\sqrt{\mu_1}\right)}{\Delta\mu}
=\frac{2(\sqrt{1{,}1}-\sqrt{0{,}9})}{0{,}2}=\sqrt{110}-3\sqrt{10}=1{,}0012555 .
$$

**Passo 3, integral em $p$.** O termo das curvas não depende de $p$. Para as retas
($\int p^{-1}dp=\ln|p|+C$):

$$
\frac{1}{\Delta p}\int_{p_1}^{p_2}\frac{dp}{p}=\frac{\ln(p_2/p_1)}{\Delta p}=\frac{\ln(1{,}04/0{,}92)}{0{,}12}=1{,}0216860 .
$$

**Resultado fechado:**

$$
\bar T=\frac{L_R}{V_R}\,\frac{\ln(p_2/p_1)}{\Delta p}+\left(\sum_{k=1}^{11}\frac{L_k}{\sqrt{\mu_0\,g\,R_k}}\right)\frac{2\left(\sqrt{\mu_2}-\sqrt{\mu_1}\right)}{\Delta\mu}.
$$

**Substituição numérica:** $L_R/V_R=45{,}7926$ s e $\sum_kL_k/\sqrt{\mu_0gR_k}=34{,}0223$ s, logo

$$
\bar T=45{,}7926\times1{,}0216860+34{,}0223\times1{,}0012555=46{,}7857+34{,}0650=80{,}8507\ \mathrm{s}.
$$

**Verificação.** A SymPy integra simbolicamente nas três variáveis e confirma que
$\bar T_{\text{SymPy}}-\bar T_{\text{fechado}}\equiv 0$; numericamente, $\bar T_{\text{SymPy}}=80{,}850706$ s. A
mesma integral, calculada numericamente sobre o modelo simplificado na grade da pista (trapézio + Gauss 8×8),
coincide até a precisão de máquina (erro relativo $<10^{-12}$; teste `test_analytic.py`). O teste também
confere a fórmula com `scipy.integrate.tplquad` num caso reduzido.

**Variante B.** Numa reta limitada por potência com arrasto dominante, $P\propto v^3$. Se $p$ multiplica a
potência, como no modelo completo, então $v=p^{1/3}V_R$ e

$$
\frac{1}{\Delta p}\int_{p_1}^{p_2}p^{-1/3}dp=\frac{3\big(p_2^{2/3}-p_1^{2/3}\big)}{2\,\Delta p}=1{,}0070369
\;\Rightarrow\;\bar T_B=80{,}1799\ \mathrm{s}.
$$

**Comparação com o modelo completo.** $\bar T_{\text{analítico}}=80{,}85$ s contra
$\bar T_{\text{completo}}=89{,}55$ s, diferença de −8,70 s. O modelo simplificado erra para os dois lados:
* **Mais rápido nas retas.** Ele supõe que o carro já está a $V_R$ em todas as retas. No modelo completo, 19,6 %
  do tempo é gasto em aceleração limitada por tração e 16,5 % em frenagem (`timeFractionByPhase`), com saídas de
  curva a 70–150 km/h.
* **Mais lento nas curvas rápidas.** Sem downforce, a Curva Grande ($R\approx324$ m) sai limitada a 268 km/h,
  enquanto no modelo completo ela não é limitada por aderência: o raio supera $R^*=215$ m (`PHYSICS_MODEL.md` §3).

O primeiro efeito domina. A lição é que, em Monza, as fases transitórias de aceleração e frenagem e a
aerodinâmica são essenciais. Mesmo assim, o exemplo mostra exatamente como as três integrais iteradas atuam:
cada uma age apenas sobre a variável de que o termo depende.

## 5. Otimização do setup

### 5.1 Problema

$$
\mathbf a^*=\arg\min_{\mathbf a\in[0,1]^2}\bar T(\mathbf a).
$$

O mapa $\mathbf a\mapsto(C_LA,\;C_DA,\;\beta)$ e a penalidade de balanço estão em `PHYSICS_MODEL.md` §6:
* $C_LA$ é linear nos níveis de asa;
* $C_DA$ segue polares parabólicas;
* $\mu_{\text{eff}}=\mu\,\mu_0[1-k_b(\beta-\beta_0)^2]$.

A forma da superfície $\bar T(\mathbf a)$ tem duas causas:
* a *troca* entre downforce (curvas mais rápidas) e arrasto (retas mais lentas);
* a *penalidade de desbalanço* (asa dianteira e traseira precisam andar juntas).

### 5.2 Método

1. **Exploração global:** $\bar T$ numa grade 21×21 (passo 0,05), com Gauss 8×8. São 441 × 64 = 28 224 voltas,
   simuladas em lote vetorizado.
2. **Refinamento local:** Nelder–Mead (simplex; Nelder & Mead, 1965) partindo do melhor nó da grade, com
   tolerâncias $x_{atol}=10^{-4}$ e $f_{atol}=10^{-6}$ s e iterados projetados na caixa $[0,1]^2$. Convergiu em
   22 iterações (43 avaliações); a trajetória fica em `nelderMead.path`.
3. **Verificação de 2ª ordem:** Hessiana por diferenças centrais ($h=0{,}02$) em $\mathbf a^*$, com autovalores
   1,58 e 11,22 s/unid². Ela é definida positiva, logo $\mathbf a^*$ é um **mínimo local estrito**. A grade
   completa dá evidência, mas **não prova**, de que é o mínimo global na caixa.

Por causa do patamar de quadratura ($\sim10^{-5}$ s, §3.2) e da curvatura mínima (1,58 s/unid²), a posição de
$\mathbf a^*$ só é determinada com precisão de $\approx\sqrt{2\cdot10^{-5}/1{,}58}\approx\pm0{,}004$ em cada
coordenada.

### 5.3 Resultados

| grandeza | referência $\mathbf a_{\text{ref}}=(0{,}5;\,0{,}5)$ | ótimo $\mathbf a^*$ |
|---|---:|---:|
| $(w_f,\,w_r)$ | (0,500; 0,500) | **(0,7233; 0,7559)** |
| $C_LA$ / $C_DA$ (m²) | 3,650 / 0,873 | 4,008 / 0,974 |
| $L/D$, balanço $\beta$ | 4,18; 0,451 | 4,12; 0,456 |
| volta nominal $T(\mu=p=1)$ (s) | 89,180 | 89,081 |
| velocidade máxima na volta (km/h) | 330,6 | 323,9 |
| **$\bar T$ (s)** | **89,5462** | **89,4561** |
| desvio-padrão $\sigma_T$ (s) | 1,830 | 1,820 |

**Melhora prevista:** $\bar T_{\text{ref}}-\bar T^*=0{,}0901$ s, ou seja, **0,101 %**. A configuração de
referência é a "configuração de referência do modelo" (centro do domínio). Ela **não** é o setup padrão do jogo,
que só será conhecido quando o estudante o registrar.

**Interpretação (condição de otimalidade).** Linearizando em $\mathbf a_{\text{ref}}$ o modelo dá, por
diferenças finitas:
* +1 % de downforce ⇒ −0,082 s;
* +1 % de arrasto ⇒ +0,058 s.

Então $\partial T/\partial C_LA=-2{,}24$ s/m² e $\partial T/\partial C_DA=+6{,}64$ s/m². Acrescentar asa
compensa enquanto a **eficiência incremental** da asa, $\partial C_LA/\partial C_DA$, superar
$6{,}64/2{,}24\approx2{,}96$. No ótimo, movendo-se ao longo da linha de balanço ($\beta=\beta_0$, em que as duas
asas sobem juntas), a eficiência combinada das asas é ≈ 3,1. Ela está próxima do limiar, como exige
$\nabla\bar T(\mathbf a^*)=\mathbf 0$. As pequenas diferenças vêm do fato de as sensibilidades serem avaliadas
na referência e de o ótimo ficar ligeiramente à frente do balanço ideal ($\beta=0{,}456>0{,}45$), porque a asa
dianteira é mais eficiente.

**Ótimo da esperança × ótimo nominal.** Minimizando apenas $T(\mathbf a;\mu=p=1)$ obtém-se
$\mathbf a=(0{,}735;\,0{,}772)$. Nesse ponto $\bar T$ é só 0,0003 s pior que em $\mathbf a^*$. Neste modelo, a
incerteza em $(\mu,p)$ desloca pouco o ótimo: a escolha é **robusta** à incerteza de condição. Mesmo assim, a
média ponderada é o critério correto (§2.3).

**Candidatos para os hologramas** (`optimization.json → candidates`; $\bar T$ e diferença para a referência):

| id | descrição | $(w_f,w_r)$ | $\bar T$ (s) | $\Delta$ (s) |
|---|---|---|---:|---:|
| aStar | ótimo do modelo | (0,723; 0,756) | 89,4561 | −0,090 |
| balancedHigh | equilibrado, alta downforce | (0,812; 0,95) | 89,5056 | −0,041 |
| ref | referência do modelo | (0,5; 0,5) | 89,5462 | 0 |
| maxDownforce | asas no nível 1 | (1; 1) | 89,5807 | +0,035 |
| balancedMid | equilibrado, média | (0,454; 0,45) | 89,5872 | +0,041 |
| balancedLow | equilibrado, baixa | (0,239; 0,15) | 89,9320 | +0,386 |
| minDrag | asas no nível 0 | (0; 0) | 90,4640 | +0,918 |
| frontHeavy | balanço à frente | (1; 0) | 93,0746 | +3,528 |
| rearHeavy | balanço atrás | (0; 1) | 93,2685 | +3,722 |

A superfície é um **vale estreito ao longo da linha de balanço** (autovalor grande 11,2) e **raso ao longo
dela** (autovalor 1,58). Errar o balanço custa segundos; errar o nível total de asa custa décimos.

### 5.4 Robustez às hipóteses

Uma hipótese é alterada por vez; a tabela mostra o mínimo da grade 21×21 com Gauss 4×4
(`optimization.json → robustness`):

| variação | $\mathbf a^*$ (grade) | melhora vs. ref. |
|---|---|---:|
| base | (0,70; 0,75) | 0,099 % |
| $k_b\times0{,}5$ / $\times2$ | (0,75; 0,75) / (0,70; 0,75) | 0,109 % / 0,096 % |
| arrasto das asas ×0,8 | (0,90; 1,00) | 0,339 % |
| arrasto das asas ×1,25 | (0,55; 0,55) | 0,003 % |
| $\mu_0$ −5 % / +5 % | (0,75; 0,80) / (0,70; 0,70) | 0,119 % / 0,083 % |
| $\varphi$ = 0,4 / 0,6 | (0,65; 0,65) / (0,80; 0,85) | 0,053 % / 0,158 % |
| $\sigma_\kappa$ = 4 m / 12 m | (0,85; 0,90) / (0,70; 0,75) | 0,200 % / 0,102 % |

**Conclusão honesta.** A *existência* de um ótimo interior equilibrado é robusta. Sua *posição* depende
fortemente do custo de arrasto das asas, que é uma hipótese não medida: ±25 % no arrasto move $w_r^*$ de 0,55
até a fronteira 1,0. Só a calibração com telemetria (§12) pode fixar essa parte.

## 6. Resultados principais (resumo)

| grandeza | valor | arquivo / campo |
|---|---:|---|
| comprimento da linha $L$ | 5780,78 m (oficial 5793 m, −0,21 %) | `monza-line.json` |
| volta nominal, referência ($\mu=p=1$) | 89,180 s | `lap-nominal.json → lapTime` |
| velocidade máx. / mín. na volta nominal | 330,6 / 70,1 km/h | `vMax`, `vMin` |
| energia do MGU-K implantada (ref.) | 7,48 MJ (≤ 8,5 MJ) | `energyDeployedMJ` |
| $\bar T_{\text{ref}}$ (Gauss 8×8) | 89,5462 s | `triple-integral.json → reference.Tbar` |
| $\bar T^*$ | 89,4561 s | `optimal.Tbar`, `optimization.json → TbarStar` |
| $\mathbf a^*$ | (0,7233; 0,7559) | `optimization.json → aStar` |
| melhora prevista | 0,0901 s (0,101 %) | `improvementVsRefS`, `improvementVsRefPct` |
| $\bar T$ analítico (modelo separável) | 80,8507 s | `analytic-example.json → closedForm.Tbar` |
| referência real (não usada no ajuste) | pole GP Itália 2026: 81,786 s | `lap-nominal.json → reference` |

O tempo absoluto do modelo é ≈ 9 % maior que a pole real de 2026. A principal causa identificada é geométrica:
mesmo após o filtro, os raios mínimos da linha extraída do modelo 3D são menores que os de uma linha de corrida
real (Parabolica ≈ 50 m, Ascari ≈ 43 m). A tabela `lap-nominal.json → sigmaKappaSensitivity` mostra a
sensibilidade: 96,2 s sem filtro, 93,1 s com $\sigma_\kappa=4$ m, 89,2 s com 8 m e 86,5 s com 12 m. O modelo
serve para **comparar configurações**, não para prever o tempo do jogo.

## 7. Hipóteses

| # | Hipótese | Consequência / limite de validade |
|---|---|---|
| H1 | Carro como massa pontual: sem transferência de carga, sem guinada, sem suspensão | não captura subesterço/sobre-esterço transitórios |
| H2 | Regime quase-estático: equilíbrio de forças instantâneo em cada $s$ | ignora transientes de direção e de pneu |
| H3 | Linha de corrida fixa (modelo 3D), independente do setup; filtro gaussiano $\sigma_\kappa=8$ m | carros reais adaptam a linha; tempos absolutos dependem de $\sigma_\kappa$ |
| H4 | Círculo de atrito ($\mu_x=\mu_y$), $\mu$ constante na volta, sem modelo térmico, desgaste ou sensibilidade à carga | superestima a aderência sob carga alta |
| H5 | Tração limitada pelo eixo traseiro (carga estática + downforce traseira, sem transferência longitudinal) | subestima a tração em aceleração forte |
| H6 | Potência 2026: ICE 400 kW + $\varphi\cdot$MGU-K 350 kW, rampa **linear** 290→355 km/h, $\varphi=0{,}5$ constante | sem estado de carga da bateria, *super clipping* ou modo de ultrapassagem |
| H7 | Coeficientes aerodinâmicos constantes por setup (valor médio dos modos ativos de 2026), sem efeito de altura ou guinada | aerodinâmica ativa simplificada |
| H8 | Mapa de setup: $C_LA$ linear, polares parabólicas, coeficientes de ordem de grandeza | **sem relação quantitativa com os valores do jogo** |
| H9 | Penalidade de balanço quadrática $k_b(\beta-\beta_0)^2$, $k_b=9{,}09$ (derivada do modelo de dois eixos) | substituto suave de um limite com "quina" |
| H10 | Ar com $\rho=1{,}16$ kg/m³ constante, sem vento | — |
| H11 | Resistência ao rolamento $C_{rr}N$ com $C_{rr}=0{,}012$ | efeito pequeno (≈ 7 % da força resistiva a 330 km/h) |
| H12 | Greide pequeno, $\sin\theta=dy/ds$ (≤ 2,6 %); curvatura vertical ignorada | sem alívio de carga em lombadas |
| H13 | $\mu$ e $p$ independentes e **uniformes** nos intervalos | outra densidade muda os pesos (§2.3) |
| H14 | $\mu$ e $p$ constantes durante uma volta | uma "condição" por volta |
| H15 | Piloto ideal: sempre no limite do modelo | o jogo e o piloto real ficam abaixo do limite |
| H16 | Massa constante de 798 kg (768 kg mínimos com piloto + 30 kg de combustível) | sem consumo durante a volta |

## 8. Limitações

1. **Tempo absoluto ≠ jogo ≠ real.** O modelo é comparativo (§6).
2. **Ganho previsto pequeno (0,09 s).** Para ser detectado no experimento, ele precisa superar a dispersão volta a
   volta medida no jogo. Por isso o experimento deve usar várias voltas por setup e comparar médias com o seu
   desvio-padrão (responsabilidade da camada de telemetria).
3. **Posição do ótimo sensível ao arrasto das asas** (§5.4).
4. **Não otimizamos a linha de corrida, as marchas ou a gestão de energia.** O espaço de projeto tem só duas
   dimensões.
5. **Sem garantia de mínimo global.** Há evidência pela grade e prova apenas de mínimo local, pela Hessiana.
6. **Integrando não analítico.** O patamar de $\sim10^{-5}$ s da quadratura é uma consequência documentada (§3.2).

## 9. Conversão do jogo para o modelo e o papel da calibração

`science/telemetry/calibrate.py`, do agente de telemetria, deverá escrever
`public/data/experiments/calibration.json`. Se esse arquivo existir com `status` diferente de `"pending"`,
`run_all.py` lê automaticamente:
* `mu` (ou `mu0`): coeficiente de atrito absoluto;
* `CLA` e `CDA` em m², como número ou `{ "value": x }`, no nível do topo ou em `fitted`/`params`;
* opcionalmente, `referenceSetup: { wf, wr }`.

O efeito é este:
* $\mu_0$ é substituído pelo valor calibrado;
* o mapa aerodinâmico recebe deslocamentos constantes $\Delta C_LA$ e $\Delta C_DA$, de modo que a polar passe
  pelo ponto calibrado no setup de referência;
* os parâmetros substituídos e os arquivos de saída passam a ter `status: "calibrated"`.

As **sensibilidades** das asas ($\lambda_f$, $\lambda_r$, $D_f$, $D_r$) continuam hipóteses. Para calibrá-las, e
assim dar sentido quantitativo a $\mathbf a$, é preciso medir **pelo menos três setups diferentes** no jogo. Com
eles se ajustam $C_LA$ e $C_DA$ em função dos níveis de asa do jogo, e só então se estabelece um mapeamento
jogo ↔ $(w_f,w_r)$.

## 10. Reprodutibilidade

```bash
python -m pip install -r science/requirements.txt
python science/monza/run_all.py            # ~2 min, escreve public/data/calculations/*.json
python -m pytest science/tests             # 28 testes
npx vitest run src/engines/mathematics     # espelho TS = Python (1e-6 relativo)
```

## 11. Referências

* Stewart, J. *Cálculo*, vol. 2. Cengage, 8ª ed.: integrais triplas, Teorema de Fubini, mudança de variáveis.
* Folland, G. B. *Real Analysis: Modern Techniques and Their Applications*. Wiley, 1999: Teoremas de Fubini–Tonelli.
* Davis, P. J.; Rabinowitz, P. *Methods of Numerical Integration*. Academic Press, 1984.
* Golub, G. H.; Welsch, J. H. Calculation of Gauss quadrature rules. *Math. Comp.* 23 (1969) 221–230.
* Trefethen, L. N.; Weideman, J. A. C. The exponentially convergent trapezoidal rule. *SIAM Review* 56(3) (2014) 385–458.
* Nelder, J. A.; Mead, R. A simplex method for function minimization. *Computer Journal* 7(4) (1965) 308–313.
* Lagarias, J. C. et al. Convergence properties of the Nelder–Mead simplex method in low dimensions. *SIAM J. Optim.* 9(1) (1998) 112–147.
* Meurer, A. et al. SymPy: symbolic computing in Python. *PeerJ Computer Science* 3:e103 (2017).
* Virtanen, P. et al. SciPy 1.0. *Nature Methods* 17 (2020) 261–272.
* Brayshaw, D. L.; Harrison, M. F. A quasi steady state approach to race car lap simulation. *Proc. IMechE Part D* 219(6) (2005) 725–739.
* Siegler, B.; Deakin, A.; Crolla, D. Lap time simulation: comparison of steady state, quasi-static and transient racing car cornering strategies. SAE 2000-01-3563 (2000).
* Perantoni, G.; Limebeer, D. J. N. Optimal control for a Formula One car with variable parameters. *Vehicle System Dynamics* 52(5) (2014) 653–678.
* Demais referências de física veicular e regulamento 2026: ver [`PHYSICS_MODEL.md`](PHYSICS_MODEL.md).
