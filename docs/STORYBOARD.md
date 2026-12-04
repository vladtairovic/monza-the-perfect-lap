# Storyboard implementado

Fonte de verdade dos beats e notas: `src/core/sceneRegistry.ts`. Implementação: `src/scenes/act1.tsx` (01–03), `act2.tsx` (04), `calc.tsx` (05, 07–09), `engine.tsx` (06), `integral.tsx` (10–12), `act3.tsx` (13), `act4.tsx` (14–17). Numeração atual (17 cenas) — ver `docs/VALIDATION_REPORT.md`, rodada de 2026-12-03 (3ª).

**Fonte matemática:** `Monza_Integrais_Triplas_Com_Integracao_Por_Partes.pdf` (texto em `docs/fontes/`) e o guia `Monza_Guia_Visual_16x9_Tema_Claro_Corrigido.pdf`, reproduzido operação por operação em `science/monza/pdf_model.py` → `public/data/calculations/pdf-model.json` (testes `science/tests/test_pdf_model.py`, `src/engines/mathematics/pdfModel.test.ts`). Todos os números das cenas vêm desse arquivo. Modelo didático de dois trechos ajustado ao alvo de 1:21,750 — não é telemetria nem validação experimental.

**Regras de duração:** no máximo 20 s por cena, incluindo transições (exceções: cena 13 ≈ 111 s, que exibe a volta completa do simulador, e cena 14); todas as fórmulas, hologramas e rótulos completamente visíveis nos primeiros 10 s; o restante é demonstração e leitura. **Cena 04:** exatamente 10 s. **Cena 06 (motor):** exatamente 15 s. **Exceção — cena 14:** a animação da volta dura exatamente 30 s (da linha pintada até ela de novo); introdução (2 s) e encerramento (corrida até parar + cartão final) são etapas separadas (cena ≈ 38,6 s). A cena 16 dura 20 s.

**Linha de largada/chegada:** a faixa branca pintada sobre a reta principal (≈ 38 m antes do pórtico usado como s = 0 da linha de corrida); `src/engines/track/officialLine.ts`. As cenas 03, 13 e 14 começam ou terminam nela; na cena 03 ela é marcada por uma faixa luminosa e um feixe de luz desde o primeiro segundo.

**Títulos e som (regras globais):** títulos maiores e mais opacos (cabeçalho da cena e faixa inferior do HUD); nas cenas 04, 05, 08, 09, 10, 11, 12 e 13 o título fica fixo, em tamanho compacto, durante toda a cena. Controle global do volume da música no canto superior direito (0–100 %, silenciar e restaurar; teclas ↑ ↓ e V), mantido entre cenas, pausas e transições, sem reiniciar a música.

**Legibilidade (regras globais):** textos sobre o 3D ficam em caixas com fundo desfocado (`.glass`, `.textbox`, `.callout`); toda equação (`Eq`) reduz o próprio tamanho até caber na sua caixa (sem quebra no meio da fórmula); rótulos 3D (`Label3D`) deslizam na vertical quando colidiriam com outro rótulo e somem suavemente quando ficariam atrás de uma caixa.

| # | Título | Mundo | Cálculo / dados | Animação e câmera |
|---|---|---|---|---|
| 01 | THE PERFECT LAP | Studio | créditos | quatro planos e três trocas de ângulo (cortes no compasso): detalhe do bico, plano aberto com escaneamento, detalhe traseiro com o título, plano heroico; partículas em campo 3D (sprites suaves, profundidade) |
| 02 | THE MISSION | Monza | fórmulas dos tópicos 2–6 em caixas fixas com linhas-guia fortes até o carro: P_w e F_t (unidade de potência), F_D (asa traseira), F_L (assoalho), V_c (pneu), V_max (bico), T̄ (pista à frente) | aceleração, Monza se materializa, tempo congelado no Rettifilo (sem setas), órbita contínua; no conflito de asa, a caixa de F_D ou de F_L acende; pergunta central em caixa |
| 03 | THE TEMPLE OF SPEED | Monza | ficha oficial ampliada (F1/FIA): extensão, curvas, sentido, voltas, distância do GP, setores, inauguração, 1º GP, recorde; curvas principais | a câmera desce sobre a linha oficial de largada/chegada e a volta luminosa (12 s) parte dela; rótulos das curvas agrupados por chicane; visão geral do circuito à direita da caixa; frase da curvatura em caixa própria |
| 04 | THE ANALYSIS ROOM | Monza→Lab | briefing (antiga cena 05): problemática, dados de partida, hipóteses e objetivo, sem cálculos | 10 s exatos: dissolve holográfico, laboratório, carro holográfico, circuito segmentado em ds |
| 05 | THE GEOMETRY OF SPEED | Lab | tópico 1: L, q_r, q_c, R | a esfera branca dá uma volta; os contadores de retas e curvas terminam em 4140 m e 1653 m |
| 06 | THE HEART OF POWER | Engine bay | tópico 2: P_m, P_e, P, P_w, P_perda, v, F_t | 15 s exatos: o V6 turbo híbrido do próprio modelo do SF-26 é desmontado em 6 partes e remontado; a roda traseira do SF-26 gira no rolo; fluxos de potência (combustão, elétrica, rodas) e realces sincronizados às fórmulas; ERS em bloco esquemático |
| 07 | AERODYNAMIC WARFARE | Lab | tópico 3: F_D, F_L, F_g, N, F_μ, F_rr | túnel de vento, 6 vetores em escala |
| 08 | THE LIMIT OF GRIP | Monza | tópico 4 (4.1–4.2, coeficientes numéricos): F_μ = 10 594,80 + 2,916v², F_c ≈ 6,898930666v², V_c | Parabolica em câmera lenta, círculo do raio equivalente, vista oblíqua |
| 09 | FULL THROTTLE, HARD BRAKE | Monza | tópico 5 (5.1–5.4): V_max, V_r, a, b | reta principal até o Rettifilo, faixa de frenagem ilustrativa (rótulo com b) |
| 10 | THE THIRD DIMENSION | Integral space | tópicos 6.1–6.3: Δμ, Δp, K, D, v_r(p), v_c(μ), montagem de T̄, primeira integração (s): T_r, T_c | domínio holográfico s × μ × p com os três eixos; colapso em s |
| 11 | SOLVING BY PARTS | Integral space | tópicos 6.4–6.6: por partes em μ (I_μ) e p (I_p), 0,10T_rI_p + 0,04T_cI_μ, T̄ = 1:21,749; conferência numérica identificada como fora do PDF | mesmo espaço, outra composição e câmera; colapsos em μ e p até T̄ |
| 12 | THE CONFIGURATION | Lab | modelo de setup (separado do PDF) | vista explodida; câmeras sempre do lado aberto (a mesa nunca fica entre a lente e o carro): grua descendente, dolly macro lateral, frontal simétrica, traseira baixa, três-quartos frontal |
| 13 | FROM THEORY TO REALITY | Lab→Monza→vídeos | — | mergulho no holograma na entrada da Parabolica; carro até 0,3 s antes da linha; corte para a comparação das voltas: simulador F1 26 em cima (principal), volta real embaixo, sincronizados, ≈ 93 s |
| 14 | THE PERFECT LAP (sem tarjas pretas) | Monza | cartão final: T̄ = 1:21,749 (estimativa) e alvo 1:21,750; experimental pendente | volta animada em exatamente 30 s, linha a linha |
| 15 | THE PROOF | Lab | coluna dourada = estimativa matemática (A_r, A_c, T̄, alvo; conferência) × coluna âmbar = validação comparativa (resultado experimental pendente) e leitura honesta no lugar da antiga caixa de comparação | quadro de resultados em duas colunas |
| 16 | BEYOND THE LIMIT | Studio | — | o carro parte do piso iluminado para a região escura e some pela luz e pela profundidade (sem transparência); título final centralizado, um pouco acima do meio; créditos embaixo; sem barra de progresso |

A antiga cena 05 (THE BRIEFING) foi incorporada à cena 04. A antiga cena "integral simples" (tempo nominal T₀ = 1:21,737) foi removida em 2026-11-30: o PDF não tem essa etapa, e T₀ não é mais exibido.
