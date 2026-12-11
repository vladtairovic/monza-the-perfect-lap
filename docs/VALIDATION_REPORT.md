# Relatório de validação

Data: 2026-11-25. Revisão acadêmica independente: `docs/VALIDATION_REPORT_REVIEW.md`.

## 1. Verificações executadas (resultados observados)

| Verificação | Comando | Resultado |
|---|---|---|
| Tipos TypeScript | `npm run typecheck` | sem erros |
| Testes front-end (áudio 36, matemática 12, telemetria 11) | `npm test` | **59/59** |
| Testes Python (modelo 28, telemetria 62) | `python -m pytest science/tests science/telemetry/tests -q` | **90/90** |
| Build de produção offline | `npm run build` | sucesso; nenhuma referência a CDN; fontes e modelos locais (91 MB) |
| Espelho TS × Python | `mathematics.test.ts` | tempo de volta e T̄ iguais dentro de 1e−6 relativo |
| Execução visual | navegador interno, cenas 01–16 posicionadas com `__qa` | todas as cenas renderizam; console sem erros |

## 2. Resultados do modelo (status MODELO — não medidos)

| Grandeza | Valor | Fonte |
|---|---|---|
| Comprimento da linha extraída | 5 780,8 m (oficial 5 793 m, −0,21 %) | `monza-line.json` |
| Volta nominal, referência (0,5; 0,5), μ = p = 1 | 89,180 s | `lap-nominal.json` |
| T̄ referência (integral tripla) | 89,546 s (σ_T = 1,83 s) | `triple-integral.json` |
| a* = (w_f, w_r) | (0,723; 0,756) | `optimization.json` |
| T̄(a*) | 89,456 s | idem |
| Ganho previsto | 0,090 s (0,10 %) | idem |
| Hessiana em a* | positiva definida (λ = 1,58; 11,2) → mínimo local estrito | idem |
| Fubini (6 ordens) | diferença máx. 3e−14 s | `triple-integral.json` |
| Exemplo analítico | 80,8507 s (forma fechada = SymPy = numérico) | `analytic-example.json` |

## 3. Limitações declaradas
* O tempo do modelo é ~9 % maior que uma pole real: a linha extraída da faixa de borracha tem raios de curva menores que uma trajetória ideal (ver `lap-nominal.json → sigmaKappaSensitivity`).
* Coeficientes aerodinâmicos, μ₀, massa efetiva e distribuições de μ e p são **hipóteses** (literatura/regulamento 2026), não calibrações.
* A correspondência entre a escala normalizada (w_f, w_r) e os valores do F1 26 **não é conhecida** sem calibração; não foi inventada.
* O ganho previsto (0,09 s) é pequeno: só será confirmado se superar a dispersão entre voltas medidas.
* Linhas de fluxo do túnel de vento são **ilustrativas** (não há CFD).

## 4. Requisitos com dependência externa (não concluídos)
| Requisito | Situação |
|---|---|
| Tempo experimental, melhoria M e erro E medidos | PENDENTE — sem voltas gravadas (`experiments.json` status `pending`) |
| Gameplay integrada e sincronizada | PENDENTE — sem vídeo; cartões de pendência nos pontos de corte |
| Calibração com telemetria | PENDENTE — pipeline pronto e testado com dados sintéticos apenas nos testes |
| FPS em tela visível no hardware final | NÃO MEDIDO — testes rodaram com a aba em segundo plano |
| Créditos (integrantes, instituição) | PENDENTE — `src/data/project.ts` |

## 5. Revisão acadêmica independente
Parecer completo: `docs/VALIDATION_REPORT_REVIEW.md` — **aprovado com ressalvas**. Todos os números conferidos foram reproduzidos de forma independente a partir dos JSON (T̄ = (1/ΔμΔp)ΣΣ WᵢΩⱼTᵢⱼ até 1e−11; pesos de Gauss somam Δμ e Δp; forma fechada do exemplo analítico; ganho 0,090135 s). O setup calculado vence a referência nos 64 nós (μ, p).

Problemas importantes apontados e corrigidos nas cenas:
| Item | Correção |
|---|---|
| I1 tempo absoluto apresentado como "previsão" | rótulos passam a "tempo comparativo do modelo"; nota do viés de ~9 % na cena 14; validação baseada na diferença entre setups |
| I2 bases misturadas (referência do modelo × padrão do jogo) | cabeçalhos e notas separam as bases; M experimental usa tempos médios |
| I3 ganho de 0,09 s sem contexto | cena 11 informa a sensibilidade (±25 % no arrasto → 0,003 % a 0,34 %) e a necessidade de muitas voltas |
| I4 μ com dois significados | cena 08 e 16 usam μ_ef = μ·μ₀ |
| I5 marcha inventada no HUD | removida |
| I6 raio bruto de 13,5 m | cena 03 mostra o menor raio da curvatura filtrada usada no modelo |
| M10 v no ápice < fórmula | nota explicativa na cena 08 |

Itens menores ainda abertos (documentação matemática, M1–M4, M8–M9; textos M5–M7): ver o parecer. M9: confirmar o tempo de pole de referência em fonte externa antes de citá-lo.


## Sombras e piso da cena 01 (revisão)
- **Causa das sombras com degraus/manchas:** com `logarithmicDepthBuffer`, o mapa de sombra dos spotlights era gravado em profundidade logarítmica e comparado em profundidade projetiva. Correção em `src/core/shadowFix.ts` (o material de profundidade usa a profundidade de hardware). Spots do estúdio e do laboratório ganharam near/far justos, `normalBias` e raio PCF.
- **Reflexo do piso:** o fade por profundidade do `MeshReflectorMaterial` sofria do mesmo problema; foi desligado (`depthScale = 0`).
- **Sol de Monza:** o frustum de sombra segue o carro com encaixe em texels (sem tremulação das bordas).
- **Piso da cena 01:** mármore preto polido procedural (`src/worlds/marble.ts`): placas de 1,6 m com chanfro e rejunte em relevo (normal map), veios brancos, rugosidade variável e reflexo levemente distorcido pelo relevo.
- Verificado no navegador: sem erros no console; carro projeta sombra na pista (luminância sob o carro 90 → 84 com sombra ligada).

## Ambiente de Monza: recorte, borda holográfica, espaço e LOD de vegetação
- **Recorte geográfico** (`src/engines/track/boundary.ts`): campo de distância (grade de 4 m, EDT exato) até a região do circuito definida pelo próprio modelo: terreno interno detalhado (`terrain_1/2/6`), camada de asfalto/zebras/pit lane, interior da linha de corrida e bolsões fechados. Mantém 200 m de terreno externo; 200–240 m viram holograma; além disso, descartado. O teste é feito por fragmento no shader compartilhado de todos os materiais de Monza (`reveal.ts`), então acompanha o relevo sem gerar geometria solta. As árvores além da borda nem são plantadas.
- **Borda holográfica (40 m):** wireframe triangular vermelho, pulsos, dissolução por ruído com bordas brilhantes; partículas de energia e fragmentos (tetraedros) animados na GPU (`src/worlds/MonzaFrontier.tsx`), ocultos durante as transições de reconstrução.
- **Fundo espacial** (`src/worlds/spaceBackdrop.ts`): esfera procedural centrada na câmera (estrelas em 3 camadas com antisserrilhamento, nebulosas vermelhas, brilho do sol na direção real da luz) e grade holográfica infinita em y = 170 m, com linhas no espaço do mundo e fade por distância. O céu Preetham continua gerando o mapa de ambiente, para manter a iluminação realista do circuito. Névoa mais leve e neutra (densidade 0,00042 → 0,00026).
- **Vegetação** (`src/engines/vegetation/*`): LOD em 4 níveis (A 3D completo, B intermediário, C/D impostores pré-renderizados das próprias árvores), transições por dithering complementar, cobertura alfa preservada por nível de mip (as árvores não somem de longe), copas mais cheias e tons variados.
- **Distância de renderização:** o plano far da câmera já era 30 km; os desaparecimentos vinham da névoa densa e da perda de cobertura alfa dos cartões distantes, ambos corrigidos.

## Texturas de solo de Monza (interno e externo; pista não alterada)
- **Diagnóstico:** a grama interna é uma imagem de 512 px esticada sobre 1,2 km (≈ 2,3 m por texel); o terreno externo, 512 px sobre 6 km (≈ 12 m por texel); a areia se repete a cada 2,6 m e vira cor lisa de longe. Por isso o detalhe só aparecia de perto. A filtragem anisotrópica estava em 8×.
- **Correção** (`src/engines/track/groundMaterial.ts`, aplicada em `grass-shader`, `grs_brd`, `brd2`, `sand`, `top_B`, `top_new`): as texturas originais continuam como cor-base, agora com amostragem bicúbica (sem blocos de texel), mais camadas procedurais de detalhe em coordenadas do mundo em seis escalas (1,7 m a 1,9 km), relevo fino perto da câmera e rugosidade variável. O tipo de grão segue a cor original: grama onde a textura é verde, cascalho/concreto onde é cinza (áreas de escape pintadas na mesma imagem). Filtragem anisotrópica no máximo da GPU (16×) em todos os mapas do circuito.
- **Folhagem:** o reflexo especular das folhas em ângulo rasante (sol e céu) deixava as bordas das copas com aspecto de geada; foi reduzido a 12 %. Em Monza, o limiar do bloom subiu para 1,5, então só os efeitos holográficos (HDR) brilham, não a vegetação iluminada pelo sol.

## Texturas de solo em alta resolução (upscale)
- **Descoberta:** o GLB convertido trazia versões reduzidas das texturas do modelo. Os originais do download têm resolução bem maior: `top2.png` 2048² (terreno externo; 512² no GLB) e `top_B_(1).png` 1536×4096 (192×512 no GLB). Além disso, a grama interna (`grass.png`) é uma máscara quase branca que o shader original do jogo multiplicava pela foto `grass-detail19.png` (2048²), e essa foto tinha se perdido na conversão. Por isso o gramado ficava claro e sem detalhe em qualquer distância.
- **Pipeline** (`tools/textures/upscale_ground.py`, OpenCV + NumPy, sem modelo de IA nem download): orientação automática por correlação com a cópia do GLB; ampliação em etapas ×2 (Lanczos-4) com nitidez sem halos (unsharp na luminância limitado ao mínimo/máximo local); síntese de detalhe na escala física real de cada texel (relevo de copas nas florestas do satélite, grão em campos e gramados, grão em superfícies cinza); recorte do terreno externo à área que sobrevive ao recorte geográfico. Saída em `public/media/textures/ground/` (11 MB) com `manifest.json`.
- **Resultado:** terreno externo de 12 m/texel para **0,67 m/texel**; terreno norte de 2,3 m para **0,29 m/texel**; máscara da grama 512 → 2048 com a foto original de grama aplicada em coordenadas do mundo (duas escalas, uma rotacionada, contra repetição); brita 512 → 2048; faixas de borda 64×512 → 256×2048. Asfalto, zebras e linhas da pista não foram alterados.
- **Runtime:** `src/core/assets.ts` carrega o manifest (opcional: sem os arquivos, ficam as texturas do GLB) e `MonzaWorld.tsx` troca os mapas mantendo o mesmo UV. Verificado nas cenas 03 e 04 e de perto; sem erros no console; quadro aéreo da cena 03 em 5 ms (render puro).

## THE ANALYSIS ROOM (cena 04): upgrade visual
- **Estrutura:** `LabWorld.tsx` passou a montar módulos em `src/worlds/lab/`: `labLayout.ts` (constantes e mapeamento circuito→mesa, reexportados por `LabWorld`, então as cenas não mudaram), `AnalysisPlatform.tsx` + `platformMaterials.ts`/`platformKit.ts` (mesa), `AnalysisRoom.tsx` + `roomMaterials.ts` (sala), `HoloCircuit.tsx` + `holoTrackGeometry.ts`/`holoShaders.ts`/`holoFrame.ts` (circuito holográfico), `HoloProjection.tsx` (emissores e feixes). Sem bibliotecas novas nem imagens.
- **Sequência de ativação** (novos campos de `stage.lab`: `boot`, `scan`, `build`, `analysis`, `particles`, com padrões neutros para as outras cenas do laboratório): corte em 4,3 s para o holograma só em linhas (continua o dissolve holográfico do circuito real); inicialização 5,2–8,4 s; varredura 5,8–8,4 s; partículas a partir de 5,6 s e estabilização 10,2–12,2 s; construção/materialização 6,0–9,8 s; camada de análise 9,4–11,4 s. Duração da cena (31,1 s), câmeras e pontos de sincronização inalterados.
- **Holograma, convenções de exibição (não são dados do modelo):** a largura vem das distâncias medidas às bordas (`edgeLeft`/`edgeRight`, limitadas a 2,5–8,5 m, suavizadas, × 3,2 de exagero); a borda interna é limitada a 0,8 × o raio local para a faixa não se dobrar nas chicanes; as zebras holográficas seguem uma regra visual (lado interno de T1–T11, lado externo do ápice à saída). Traçado, elevação (× 6), setores, curvas e a linha cronometrada usam somente `monza-line.json` e o perfil do modelo; nenhum número é exibido.
- **Contrato preservado:** `holoTrackUniforms` (desenho progressivo, pulso, segmentos, cor por 1/v, destaque) mantém a mesma semântica para as cenas 05, 13 e 15.
- **Iluminação:** a luz pontual sobre a mesa (mancha branca) foi removida; o vidro não recebe especular direto (só o ambiente desfocado); key suave com mapa de sombra estático só da mesa; contornos vermelhos abaixo do plano do vidro.
- **QA visual independente (cena 04, 14 instantes + cenas 05, 12, 13 e 15):** aprovado em materiais, volume do holograma, ativação, intensidade de luz (0 % de pixels estourados), movimentos de câmera, transparência, ausência de z-fighting/flicker e bloom. Defeitos menores corrigidos depois: "nó" aditivo na chicane T1 no estágio só de linhas (largura limitada pelo raio mais fechado em ±30 m), mancha clara no piso (piso menos metálico e key mais fechada: luminância 53–66 → 42, abaixo da mesa), reflexo quente na borda usinada (menos reflexo de ambiente e rugosidade mínima) e legibilidade da frase do objetivo (holograma 40 % mais discreto enquanto ela está na tela).
- **Desempenho** (1280×720, qualidade "high", render da cena sem pós): 1,85 ms em t = 12 s (26 draw calls, 135 mil triângulos) e 2,07 ms em t = 24 s com o carro holográfico (103 calls, 408 mil triângulos).

## Monza como maquete tecnológica (digital twin)
- **Chave de estilo:** `src/worlds/monza/monzaStyle.ts` → `MONZA_STYLE = 'maquette'` (padrão). O caminho realista anterior (floresta procedural, texturas HD de solo, borda holográfica) continua no código e volta com `'realistic'`.
- **Preservado:** geometria original do modelo (traçado, elevação, pit lane, paddock, prédios, arquibancadas, oval antigo), câmeras, tempos, textos e transições (o dissolve holográfico da cena 04 continua via `reveal.ts`).
- **Removido:** árvores e cercas vivas (a vegetação nem é construída), bandeiras, publicidade, antenas, veículos estacionados, decalques de grama e a textura de satélite.
- **Materiais** (`maquetteMaterials.ts` + `maqLookShaders.ts` + `maqLookField.ts`): base de metal escuro escovado com placas, curvas de nível a cada 2 m e escapes em grafite fumê; linha escarlate fina a 4 m da borda da pista, desenhada a partir de um campo de distância de 1,25 m construído dos triângulos reais de asfalto/zebra/pit lane; asfalto grafite com verniz leve; pit lane em grafite-concreto com juntas; zebras escarlate/prata; prédios e arquibancadas em titânio acetinado (miniaturas); vidro e telas fumê. Cada papel de material é definido por nome em `monzaStyle.ts`.
- **Plinto** (`MaquettePlinth.tsx`, `maqGeoContour.ts`, `maqGeoPlinth.ts`): contorno = isolinha de 70 m do campo de distância da região do circuito (marching squares, suavizado e reprojetado), com moldura que cobre o corte, chanfro, faixa de metal escovado com juntas, rasgo com luz escarlate embutida, faixa de vidro fumê e pé recuado.
- **Telemetria** (`MaquetteTelemetry.tsx`, `maqGeoTelemetry.ts`): linha de corrida com pulsos que andam na velocidade real do perfil do modelo, portais de setor, marcadores de ápice e chevrons; sem textos nem números; aparece só em tomadas aéreas (altura da câmera 18–140 m) e recua quando a fita de telemetria da cena 03 está ativa.
- **Luz:** ambiente de estúdio próprio (PMREM), sol a 48° no modo maquete, névoa quase nula; bloom continua só nos emissivos (limiar 1,5).
- **QA visual independente (cenas 02, 03, 04, 08, 14 + cenas fora de Monza):** aprovado em reconhecimento de Monza, traçado preservado, vegetação removida, ausência de aspecto de satélite, funcionamento e ausência de regressões (câmeras, interface, slides, transições). Correções aplicadas depois: vidro menos espelhado e fachadas mais escuras (sem estouro na largada), cercas sem "lençol" leitoso, brilho interno frio e discreto nas janelas, base mais clara (#3a3e45), zebras classificadas por um mip grosso (blocos sólidos), contorno do plinto calmo (fechamento morfológico de 60 m + abertura de 35 m; estruturas a até 25 m da margem entram no modelo, sem céu através das arquibancadas), transições com borda escarlate suave e grade de holograma antisserrilhada no plano.
- **Desempenho:** cena 14 (onboard) caiu de ~15 ms para ~2,6 ms por quadro sem a floresta; aérea da cena 03 em ~1,9 ms (render puro, 1280×720).

## Reestruturação pelos cálculos do PDF (2026-11-30)
Fonte principal: `Monza_Calculos_Etapas_1_a_7.pdf` (texto em `docs/fontes/`), reproduzido em `science/monza/pdf_model.py` → `public/data/calculations/pdf-model.json` (`test_pdf_model.py`; espelho TS `pdfModel.test.ts`). Sequência: 17 cenas (`docs/STORYBOARD.md`); as antigas 06–11 foram substituídas pelas cenas de cálculo 06–12 (`src/scenes/calc.tsx`).

| Verificação | Como | Resultado |
|---|---|---|
| Tipos, testes, build | `npm run typecheck`, `npm test`, `pytest science/tests science/telemetry/tests`, `npm run build` | sem erros · **78/78** · **91/91** · sucesso |
| Modelo do PDF | `pdf_model.py` × `scipy.integrate.tplquad` × fórmula fechada por partes | T₀ = 81,737465 s (1:21,737, nominal); T̄ = 81,748964 s (1:21,749, médio estimado); três métodos concordam (< 10⁻⁹ s) |
| Duração ≤ 20 s | `tl.duration()` de cada cena no navegador | 19,3–19,6 s em todas as 17 |
| Tudo visível até 10 s | valores `stage.v` que controlam os textos em t = 10 s | todos os painéis/fórmulas a 1; exceções intencionais: rótulos de curvas da cena 03 em 0,6, destaque dV da cena 11 (4,4–7,8 s), recapitulação da cena 17 substituída aos 8,4 s |
| Layout | caixas dos painéis a 1600×900 e 1280×720 em t = 12 e 18 s; fórmulas KaTeX contidas nos painéis | sem sobreposição, nada fora da tela, nenhum `.katex-error` |
| Movimento do carro | passo de 1/60 s em todas as cenas no circuito | nenhum quadro andando para trás (a cena 09 andava para trás: início que cruzava a linha de chegada — corrigido); velocidade sem saltos (relógio da volta C¹, `timeMap.ts`) |
| Câmera | rotação por quadro (1/60 s) em todas as 17 cenas, fora de cortes secos | máx. 0,055 rad/quadro (antes: até 0,5 rad nas cenas 03, 08, 15 e 17) |
| Taxa de quadros | 30/60/144 fps (agente de movimento) | carro idêntico; câmera ≤ 0,10 m / 0,013 rad fora de 0,4 s após cortes |
| Revisão acadêmica independente dos números | agente revisor (somente leitura) × PDF, cena a cena | sem erros aritméticos nos valores do PDF; corrigidos: dedução por partes da cena 12 agora completa (definições de I_μ e I_p, limites, ⅔I_p = [p^{2/3}]), passos intermediários das cenas 06 e 09, rótulo de F_μ na cena 02, fórmulas da cena 17 na notação do PDF, PDF e formula1.com nas referências, tempos em m:ss,mmm |

**Dois modelos na apresentação (declarado na tela).** O modelo de dois trechos do PDF (cenas 05–12, tempos T₀/T̄ nas cenas 15–16) não tem variável de setup. A configuração da cena 13, a previsão de melhoria M e o gráfico Δt(s) da cena 16 e o velocímetro da reprodução 3D da cena 15 vêm do **modelo de setup** (simulação 3D por trecho, `optimization.json`/`lap-*.json`); esses elementos agora dizem explicitamente que são de outro modelo e que T₀/T̄ não dependem do setup. Nenhum dos tempos é resultado experimental; as voltas do F1 26 continuam PENDENTES.

## Reestruturação pelo PDF "Desenvolvimento Completo" (2026-12-03)
Fonte: `Monza_Integrais_Triplas_Desenvolvimento_Completo.pdf` (mesmos dados do PDF anterior; acrescenta A = 1,50 m², A_r, A_c, I_μ e I_p numéricos e |81,750 − T̄|). Nova sequência de 17 cenas em `docs/STORYBOARD.md`: cena 10 (integral simples / T₀) removida; nova cena 07 (motor, *engine bay*); cenas 11–12 em ambiente novo (*integral space*).

| Verificação | Como | Resultado |
|---|---|---|
| Tipos, testes, build | `npm run typecheck`, `npm test`, `pytest science/tests science/telemetry/tests`, `npm run build` | sem erros · **80/80** · **92/92** · sucesso |
| Modelo | `pdf_model.py` (novo teste `test_pdf_completo_6_10`) e `pdfModel.test.ts` | I_μ ≈ 0,100031284230; I_p ≈ 0,040001185370; A_r ≈ 0,198755805069555 s; A_c ≈ 0,128240050708605 s; 250A_r ≈ 49,6889512674 s; 250A_c ≈ 32,0600126772 s; T̄ ≈ 81,74896394454 s = 1:21,749; \|81,750 − T̄\| ≈ 0,00103605546 s — iguais ao PDF |
| Duração | `tl.duration()` no navegador | 19,3–19,6 s em 15 cenas; cena 17 = 20,0 s; cena 15 = 38,6 s com a **volta animada de exatamente 30,00 s** (carro na linha pintada em 2,0 s e em 32,0 s; relógio da volta C¹ com essas âncoras) |
| Visível até 10 s | valores `stage.v` e opacidade dos textos em t = 10 s | todos os painéis, fórmulas e hologramas a 1; exceções intencionais: progresso da esfera (cena 06, a volta termina em 13 s), destaques atenuados do motor (cena 07), contorno-fantasma da cena 12 |
| Câmera | rotação por quadro (1/60 s) em todas as cenas, fora de cortes secos | máx. 0,053 rad/quadro (cena 03); demais ≤ 0,048. Corrigidos: mergulho da cena 14 (0,55 → 0,024), introdução e dois *blends* da cena 15 (0,14–0,29 → cortes / teleobjetiva) |
| Carro | passo de 1/60 s | nenhum quadro para trás; cena 17: posição, yaw e velocidade constantes (deslizamento eliminado) |
| Layout | caixas DOM a 1600×900 e 1280×720 (t = 12 s; cena 15 também a 15 s e 36 s) | sem sobreposições nem elementos fora da tela; nenhum `.katex-error`; cena 02 com fórmulas em posições fixas e linhas-guia até as peças; cena 05 e créditos da cena 17 reposicionados |
| Console | navegador interno | sem erros |

**Linha de largada/chegada:** a faixa branca pintada (material `whiteline.005` do modelo, 19,2 m × 6,8 m) fica ≈ 38 m antes do pórtico usado como s = 0; as cenas 03, 14 e 15 e as âncoras do vídeo usam essa linha (`src/engines/track/officialLine.ts`).

**Pendências externas:** vídeo da gameplay (`public/media/videos/monza_lap_onboard.mp4` + âncoras) — a cena 14 corta 0,3 s antes da linha para um quadro escuro com o aviso de dependência até o vídeo existir; voltas experimentais no F1 26 (cenas 15–16 mostram PENDENTE). A unidade de potência da cena 07 é uma representação genérica, não o desenho do carro; os fluxos de energia e o *blueprint* são ilustrativos.


## Revisão de legibilidade, fusão 04/05 e motor do SF-26 (2026-12-03, 2ª rodada)

**Mudanças:** cena 05 incorporada à 04 (16 cenas no total, renumeradas); cena 04 com 10,00 s; cena do motor (06) com 15,00 s usando o V6 turbo híbrido modelado dentro de `public/models/sf26.glb` (material `sf25_generics`, 8 056 triângulos em 79 peças conectadas, agrupadas em 6 partes — `src/worlds/engine/sf26EngineGeo.ts`, testado) e a roda traseira do SF-26 (`wheel_RL`); o ERS não existe separado no modelo e aparece como bloco esquemático, assim identificado. Cena 02 sem setas no congelamento, fórmulas em caixas com linhas-guia de 2 px com contorno escuro. Cena 03 abre sobre a linha oficial (faixa luminosa + feixe), ficha ampliada só com dados oficiais, sem medidas do modelo 3D nem fórmula de curvatura. Cena 12: todas as câmeras do lado oposto à mesa (verificado quadro a quadro: x local da câmera ≥ 0; a linha de visada nunca passa a menos de 4,8 m do eixo da mesa). Cena 15 em duas colunas (estimativa matemática × validação comparativa). Cena 16: carro imóvel (posição, carroceria e rodas idênticas a 4 casas em 0,5–19,5 s), novo enquadramento e créditos sem cortes.

**Legibilidade global:** `Eq` reduz o próprio tamanho até caber na caixa (fórmulas sem quebra interna); `Label3D` desliza rótulos que colidiriam e esconde os que ficariam atrás de caixas; tamanhos mínimos de texto aumentados; caixas `.glass`/`.textbox` mais opacas e desfocadas.

| Verificação | Resultado |
|---|---|
| Durações | 01 19,4 · 02 19,6 · 03 19,6 · 04 10,0 · 05 19,4 · 06 15,0 · 07 19,5 · 08 19,4 · 09 19,3 · 10 19,4 · 11 19,4 · 12 19,6 · 13 19,6 · 14 38,6 (volta de 30 s) · 15 19,6 · 16 20,0 s |
| Rotação máxima da câmera por quadro (60 fps, sem cortes) | 0,048 rad (cena 01); demais ≤ 0,045 |
| Sobreposição de caixas e transbordo de fórmulas (verificação automática, 1280×720) | nenhum nas 16 cenas após o assentamento dos rótulos |
| `npm run typecheck` · `vitest` · `pytest` · `build` | sem erros · 84/84 · 92/92 · ok |

**Não verificado:** reprodução em tempo real em tela visível (o painel do navegador estava oculto; a validação foi feita avançando quadro a quadro). A verificação de rótulos depende de alguns quadros contínuos para assentar (≈ 0,2 s).


## Conferência dos documentos "Com integração por partes" e "Guia visual" (2026-12-03)

**Documentos:** `Monza_Integrais_Triplas_Com_Integracao_Por_Partes.pdf` (8 p.) e `Monza_Guia_Visual_16x9_Tema_Claro_Corrigido.pdf` (47 p., fórmulas em vetor — páginas renderizadas e lidas uma a uma).

**Conferência:** 57 valores recalculados de forma independente com mpmath (40 dígitos): geometria, potência, forças, coeficientes do tópico 4, os quatro resultados do tópico 5, Δμ, Δp, K, T_r, T_c, as raízes, I_μ, I_p, as duas parcelas, a soma, T̄ e T̄ − 60. **Todos corretos** nas casas exibidas. As integrações por partes (u = μ^{−1/2}, dw = dμ; u = p^{−1/3}, dw = dp) estão corretas algebricamente, e uma quadratura numérica direta da integral tripla dá o mesmo T̄ = 81,74896394454 s. Única observação: somar as duas parcelas já arredondadas (0,198755805070 + 0,128240050709) dá …779 na 12ª casa; o PDF escreve …778 porque usa precisão interna — o próprio guia avisa que as contas usam precisão interna.

**Atualização do projeto:** os valores eram os mesmos; mudou a forma. Tópico 4 com coeficientes numéricos (cena 08); tópico 5 só com V_max, V_r, a e b (cena 09; v_f e distância de frenagem removidos, faixa de frenagem agora ilustrativa); tópico 6 renumerado 6.1–6.6 e sem Vol(D), P_w(p) e μ_f (cenas 10–11); valores das parcelas com 12 casas como nos documentos (cenas 11 e 15); fórmulas das cenas 02 e 16 na forma dos documentos (F_c = F_μ, P_w = 0,84V³_max). Campos removidos de `pdf-model.json`: `longitudinal.ds/vf/db`, `single.T0`, `triple.vol`, `display.T0`; adicionados `forces.kD/kL`, `corner.Vc2`. A quadratura numérica e a regra da potência permanecem como conferência independente, identificadas na tela como fora do PDF.

| Verificação | Resultado |
|---|---|
| `pytest` (4 testes novos do modelo cobrindo cada valor intermediário) · `vitest` · `typecheck` · `build` | 94/94 · 84/84 · sem erros · ok |
| Cenas 02, 08, 09, 10, 11, 15 no navegador | conteúdo conforme os documentos; sem sobreposição nem transbordo em 1280×720; console sem erros |


## Refinamento visual e cinematográfico (2026-12-03)

**Global:** títulos (cabeçalho e faixa inferior do HUD) maiores e mais opacos; títulos fixos compactos nas cenas 04, 05, 08, 09 e 10; controle de volume da música (0–100 %, silenciar/restaurar, ↑ ↓ V), persistente. Teste no navegador: 30 % mantido após troca de cena e após pausa/retomada; silenciar → 0; nova troca de cena silenciado → 0; restaurar → 30 %; ↑ → 40 %; V alterna.

**Cenas:** 01 com quatro planos e exatamente 3 cortes (verificado: 3 trocas, rotação máxima 0,009 rad/quadro) e partículas novas (campo 3D de sprites suaves, tamanho por perspectiva, iluminadas no cone da luz principal); 02 título por mais ~3 s e pergunta mais baixa; 04/05/08/09/10 caixas maiores e reposicionadas; 06 título à direita, painel mais largo com números maiores, balões em coluna à direita ligados por linhas que acompanham as peças; 13 comparação das voltas (simulador em cima 920×516 px, real embaixo 336×188 px a 1536×864; os dois tempos de vídeo ficaram a 0,01 s um do outro); 14 sem tarjas; 15 leitura honesta no lugar da comparação; 16 novo encerramento (partida para o escuro com falloff da luz de ambiente e névoa negra — sem transparência), título central, sem barra de progresso.

| Verificação | Resultado |
|---|---|
| Durações | 01 19,4 · 02 19,6 · 04 10,0 · 06 15,0 · 12 19,6 · 13 111,3 (vídeo de 93,07 s) · 16 20,0 s; demais inalteradas |
| Rotação máxima de câmera (sem cortes) | ≤ 0,028 rad/quadro nas cenas alteradas |
| Sobreposição e transbordo (1536×864 e 1280×720, cenas alteradas) | nenhum |
| typecheck · vitest · pytest · build · console | ok · 84/84 · 94/94 · ok · sem erros |

**Não verificado:** reprodução em tempo real em tela visível e em tela cheia física (painel do navegador oculto; validação quadro a quadro e por tamanhos emulados). A fluidez dos dois vídeos simultâneos depende da máquina; foram reduzidos para 1080p60/720p60 sem áudio.

## Ajustes de 2026-12-03 (3ª rodada): lab do motor, cena 12 nova, vídeos com áudio

- **Cena 01:** sem névoa no chão; créditos sem placeholders (dados reais do autor); brilho reduzido (bloom 1,55 → 1,15, glow do carro 0,8 → 0,4); glitch digital do carro (dissolve no gêmeo holográfico + RGB split) logo após cada corte e uma vez no plano heroico.
- **Cena 04:** transição em gradiente (faixa diagonal vermelho → núcleo negro mais largo que a tela no instante do corte, 1,6 s) com pico de aberração cromática.
- **Cena 05:** caixa esquerda logo abaixo do título fixo (166–548 px a 1536×864; antes chegava a 758 px, perto do título do HUD em 794 px).
- **Cena 06:** novo laboratório (`src/worlds/engine/EngineLab.tsx`): chão escuro infinito com reflexos controlados, plataforma de aço escovado com fibra de carbono, parafusos e ranhura de luz vermelha, berço de titânio, mangueiras trançadas, módulo do dinamômetro, luzes ocultas (soft box, key com sombras, luz indireta vermelha, rim), sombras de contato no lugar de AO de tela (não há passe SSAO). Sem cabos suspensos. Bateria e MGU-K físicos nas posições de um F1 real (o modelo do SF-26 não tem essas malhas), rotulados "MGU-K + Bateria"; setas 3D dos fluxos (Pe, Pw, perdas); balões ordenados pela altura da âncora, sem cruzamento de linhas; câmera ~15 % mais próxima.
- **Cena 07:** sem som de vento. **Cena 09:** caixa direita maior. **Cena 13 (THE CONFIGURATION):** título fixo.
- **Cenas 11–12:** a 11 vai até a segunda integração (6.4); nova cena 12 "THE LAST INTEGRAL" com a terceira integração (6.5) e o resultado (6.6). Total de 17 cenas.
- **Cena 14 (comparação):** novo vídeo do simulador (1130(2).mp4 → monza_lap_sim.mp4, 86,15 s) e volta real (85,71 s), ambos com áudio; música desligada enquanto os vídeos estão na tela e de volta na cena seguinte; um áudio por vez, alternando a cada 30 s com crossfade de 0,6 s. Verificado: t=25 s só o simulador, t=47,5 s só a volta real, t=77,5 s só o simulador, após o fim ambos mudos; gate da música 0 durante a cena e 1 na cena seguinte. Duração 104,4 s.
- **Dado experimental:** `experiments.json` ganhou `authorLap` = 1:21,486 (1 volta, informada pelo autor, sem telemetria e sem atribuição de setup); exibido no cartão final da cena 15 e na cena 16, cuja leitura honesta compara com T̄ (diferença 0,263 s, 0,32 %).
- **Cena 17:** apenas os créditos finais (Autor, Professor, UNIT PE - CCO, Cálculo para Computação 2).

| Verificação | Resultado |
|---|---|
| typecheck · vitest · pytest · build | ok · 86/86 · 94/94 · ok |

**Não verificado:** reprodução em tempo real em tela visível (painel oculto); o volume relativo dos dois vídeos não foi ouvido.

### Rodada de 2026-12-03 (4ª) — cenas 01, 11 e 12
- **Cenas 11 e 12:** título fixo e compacto durante toda a cena (`SceneHeader pinned`); uma única caixa grande à direita com os cálculos em ordem. Cena 11 tem só a segunda integração (6.4: retas, curvas por partes, I_μ e o resultado parcial). Cena 12 tem só a terceira integração (6.5) e o resultado final (6.6). Verificado em 1536×864 e 1280×720: a caixa não transborda e não encosta no título.
- **Cena 01:** removidos o piscar holográfico do carro (o glitch agora só faz aberração cromática) e a passada de escaneamento a laser vermelho. O cone de luz vermelho atrás do carro (`StudioWorld`, `beams[1]`) passou a ser branco quente. A faixa de luz entra de fora do quadro (stripPos 12 → −4,5). Conferido quadro a quadro em 0,5 s, 1,6 s, 5,6 s e 10,5 s.
- tsc limpo, vitest 86/86, pytest 94/94, build OK, console sem erros.

### Rodada de 2026-12-03 (5ª) — otimização sem mudança visual
Medido no navegador em 1280×720 (qualidade "high"), antes → depois.

**Render por quadro (tempo de GPU medido com `EXT_disjoint_timer_query`).** Os pisos refletivos do estúdio e do laboratório do motor (drei `MeshReflectorMaterial`) e as sombras de contato do laboratório (drei `ContactShadows`) renderizavam a cena inteira a cada quadro, mesmo com o mundo deles fora da tela. Nas cenas de Monza isso redesenhava a pista 1:1 mais três vezes. `src/engines/shaders/gated.tsx` traz cópias desses dois componentes (MIT) que só trabalham quando o objeto e seus pais estão visíveis. A sombra de contato também deixou de recalcular os mapas de sombra das luzes, pois a passada dela não usa iluminação.
- Cena 03: 14,4 → 2,0 ms
- Cena 09: 16,3 → 2,6 ms
- Cena 13 (THE CONFIGURATION): 23,4 → 3,7 ms
- Volta (cena 15): 18,7 → 2,5 ms
- Cena 06 (motor): 3,0 → 2,5 ms
- Estúdio (cenas 01 e 17): sem mudança. O piso refletivo está realmente em cena ali, e a aparência foi mantida.

**Abertura (do carregamento até "SISTEMAS PRONTOS"): 8,3 s → 3,9 s.**
- `VehicleRig.buildClearance`: 2,9 s → 0,44 s. Pontos que nunca entram no cilindro da roda são descartados antes, e a busca para no primeiro ponto que excede o limite. A tabela resultante foi comparada valor a valor com a da versão anterior: idêntica.
- Texturas procedurais determinísticas (mármore do estúdio, placas e pedestal do laboratório, ≈ 1,2 s): `src/core/prewarm.ts` gera cada uma uma única vez, enquanto os modelos ainda baixam. Mesmo código, mesmos pixels.

**Arquivos: `public/models` 88 MB → 53 MB.** `tools/assets/compress-models.mjs` (`npm run assets:compress`, já incluído em `npm run assets`) aplica EXT_meshopt_compression sem quantização. Antes de gravar, o script confere que todos os atributos de vértice ficam idênticos bit a bit e que os índices mantêm os mesmos triângulos, na mesma ordem e com o mesmo sentido. O codec só pode girar o vértice inicial de cada triângulo, o que não altera a renderização.
- `monza.glb`: 74,1 → 43,2 MB
- `sf26.glb`: 14,3 → 11,8 MB

O `GLTFLoader` registra o `MeshoptDecoder`. `tools/textures/upscale_ground.py` lê acessores crus e por isso recusa um `monza.glb` comprimido: ele deve rodar antes da compressão.

**Não alterado de propósito:**
- O vídeo do simulador. Uma recodificação a partir do original (CRF 21, preset slow) só reduziria 20 % (195 → 157 MB), com SSIM de 0,984 em relação ao arquivo atual: perda visível pequena, mas real.
- O piso refletivo do estúdio (resolução 1024).

**Verificação:** tsc limpo, vitest 86/86, pytest 94/94, build OK. Build de produção servido por `vite preview` (nova entrada `monza-preview` em `.claude/launch.json`) carrega sem erros e renderiza Monza com o modelo comprimido. Cenas 01, 03, 06, 13 e 15 conferidas no dev server, console limpo.

### Rodada de 2026-12-03 (6ª): céu sem estrelas e segunda otimização
Tempo de GPU por quadro em 1280×720, qualidade High, antes → depois.

- **Céu de Monza** (`src/worlds/spaceBackdrop.ts`): as estrelas foram removidas, a pedido. As nebulosas vermelhas custavam 20 avaliações de ruído por pixel; agora são renderizadas uma única vez num cube map half-float de 512² por face, e na tela o céu faz uma leitura de textura mais o brilho do sol analítico. Custo do céu: 1,0–1,3 → 0,05 ms. Posição e cor das nebulosas conferidas contra a captura anterior (cena 15). Isto substitui a descrição de estrelas da rodada de 2026-11 acima.
- **Reflexos dos pisos** do estúdio e do laboratório do motor: textura de reflexo de 1024² → 512². O reflexo é fortemente desfocado, e as capturas das cenas 01 e 06 não mostram diferença visível. Reflexo do estúdio: 3,15 → 0,89 ms; do motor: 0,94 → 0,43 ms.
- **Resolução adaptativa** (`AdaptiveResolution` em `src/App.tsx`): com média abaixo de 45 fps em janelas de 2 s, a densidade de pixels do 3D cai 0,25 (mínimo 0,75×). Acima de 58 fps por duas janelas seguidas, volta ao máximo do perfil. Os textos são HTML e não perdem nitidez. Quadros acima de 0,25 s e aba em segundo plano são ignorados.
- **Fades dos textos** (`src/core/director.ts`): o GSAP não anima uma propriedade inexistente; ele avisava "Invalid property" e saltava direto para o valor final. Como `stage.v` começa vazio em toda cena, as caixas apareciam de uma vez em vez do fade de 0,6 s escrito nas cenas. O diretor agora inicia em 0 as chaves ausentes antes de montar a timeline (exceto `wing`, `flowSpeed`, `bay` e `speedVisual`, lidas com outro padrão). Os fades passam a acontecer de fato, e os ~250 avisos por volta completa sumiram. Restam 3 avisos de um `tl.set` instantâneo da cena 17, com comportamento correto.
- **Totais por cena:**
  - 01: 7,1 → 4,9 ms
  - 03: 3,6 → 1,9 ms
  - 09: 4,3 → 2,8 ms
  - 15: 4,2 → 2,5 ms
  - 06: 4,3 → 3,1 ms
  - 13: 6,5 → 5,9 ms. Ali o custo é do carro em close (verniz do carbono) e do piso do laboratório, sombreamento legítimo mantido para não mudar o visual.
- tsc limpo, vitest 86/86, pytest 94/94, build OK.

### Rodada de 2026-12-10: sem efeitos de shader, partículas ou luz
Detalhes e medições em `docs/PERFORMANCE_BUDGET.md` (seção de 2026-12-10). Resumo:
- Sem pós-processamento em nenhum perfil. Os pacotes `postprocessing` / `@react-three/postprocessing` foram removidos.
- Sem partículas nem feixes: integral, laboratório (reconstrução e projetores), motor (fluxos de potência). A grade holográfica animada de Monza e o feixe vertical da linha de largada (cena 03) também saíram.
- Cada mundo fica com uma luz principal, mais o preenchimento hemisférico onde necessário. As luzes de área e os spots de acento saíram, assim como o piso refletivo e as sombras de contato da sala do motor.
- Todas as cenas ficam abaixo de 3 ms de GPU por quadro em 1280×720 (perfil Performance), com DPR ≥ 1 e MSAA nativo.
- tsc limpo, vitest 86/86, pytest 96/96, build OK, console sem erros. Perfis Cinematic e Performance alternados sem erros.

### Rodada de 2026-12-10 (2ª): limpeza de arquivos inúteis
- **Código morto:**
  - sala do motor antiga (`EngineBay`, `PowerUnit`, `EnergyFlow`, `engine/geo.ts`, `engine/materials.ts`);
  - página de demonstração de áudio;
  - `sampledEngine` (gravações nunca carregadas);
  - blocos de partículas e feixes de `holoShaders.ts` / `holoTrackGeometry.ts`, com o teste de mira dos feixes (vitest 86 → 85).
- **Estilo realista de Monza (não usado; o estilo é "maquete"):** `MonzaFrontier`, motor de vegetação, `groundMaterial.ts`, `vegetation.json` e as texturas de vegetação e de solo HD. Eles eram baixados na abertura sem uso: cerca de 12 MB a menos no carregamento. `assets.ts` não os carrega mais, e `MonzaWorld.tsx` ficou só com o caminho da maquete (mesmo visual).
- **Arquivos:**
  - gravações de motor (`public/media/audio/engine/`, 4,4 MB);
  - ferramentas que só geravam recursos removidos (`upscale_ground.py`, `extract_fmod_bank.py`, `build_engine_sounds.py`, `analyze-track.mjs`);
  - fontes antigas em `docs/fontes/` (3 textos superados e 48 imagens de páginas, 6,5 MB).
- **Local, fora do git:** `dist/` (327 MB), `tools/assets/out/` (340 MB de depuração e caches), caches do pytest/Python e do Vite, pastas vazias.
- **Resultado:** bundle 2,03 → 1,99 MB. Os 3 avisos GSAP restantes da cena 17 sumiram (`tl.set` de chaves de áudio de motor sem leitores). tsc limpo, vitest 85/85, pytest 96/96, build OK. As 17 cenas foram percorridas no navegador, sem 404 e sem avisos.
