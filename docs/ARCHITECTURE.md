# Arquitetura — MONZA — THE PERFECT LAP

## Visão geral

```
                ┌──────────────── camada científica (Python, independente) ────────────────┐
                │ science/monza      lapsim · integral tripla · otimização · exemplo analítico│
                │ science/telemetry  UDP F1 (formato 2026) · voltas · ICP · calibração        │
                └───────────────────────────── JSON em public/data/ ───────────────────────────┘
                                                   │  (status: hypothesis | model | calibrated | measured | pending)
┌──────────────────────────── aplicação web (Vite + React 19 + R3F + Three r187) ─────────────────────────────┐
│ core/        store (zustand) · sceneRegistry (16 cenas) · director (GSAP) · stage (estado animável) ·         │
│              assets (GLB + JSON) · quality (4 perfis) · SceneHost/OverlayHost · data (loaders)                 │
│ engines/     cameras · vehicle (rig, perfil de movimento) · track (linha, reveal) · vegetation · holograms ·   │
│              shaders · video-sync · audio (Web Audio) · mathematics (espelho TS) · telemetry (loaders TS)      │
│ worlds/      StudioWorld · MonzaWorld · LabWorld · Atmosphere · Car · CameraController · PostFX               │
│ scenes/      act1 (01–04) · act2 (05–10) · act3 (11–12) · act4 (13–16) · shared (vetores, voxels, fluxo…)     │
│ components/  interface (gate, HUD, menu, notas, camada cinematográfica) · scientific (KaTeX, gráficos, selos)  │
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## Fluxo de um quadro (useFrame, prioridades)

| Prioridade | Sistema | Função |
|---|---|---|
| −5 | SceneMount | `update()` ocioso da cena ativa |
| −4 | Atmosphere | ambiente/fundo/neblina conforme o mundo dominante; neblina varia com a altitude |
| −3 | Car | perfil de movimento (τ → s, v, aₓ, a_y) → `VehicleRig.update()` → publica `carFrame`; motor procedural |
| −2 | Worlds | visibilidade por `stage.worlds`, reveal, sol que acompanha a ação, LOD da vegetação |
| −1 | CameraController | aplica o plano de câmera (com blend) e ajusta near/far |
| 1 | EffectComposer | bloom → DOF (cinematic) → aberração → AgX → vinheta → grão → SMAA |

## Cinematic Director (src/core/director.ts)

* Uma **timeline GSAP por cena**, construída do zero a cada entrada (`resetStage()` + reset de câmera, dinâmica, áudio e perfil). Isso garante reinício (R) e retorno (←) determinísticos, sem sobreposição de áudio ou animações duplicadas.
* **Beats**: `ctx.beat(i)` marca rótulos; a timeline pausa em cada um; Espaço continua (ou pula o restante do beat atual). Modo automático avança após 3,2 s.
* Navegação entre cenas: fade de 0,45 s para preto → troca → a nova cena faz seu próprio fade-in (ou continuidade).
* Velocidade global (`gsap.globalTimeline.timeScale`) e pausa global.

## Trajetória do carro e suavização de câmera

* **Traçado contínuo** (`src/engines/track/splineTrack.ts` → `TrackLine`): a linha de `monza-line.json` (amostras a cada 2 m) é suavizada (penalidade na variação de curvatura, desvio ≤ 0,33 m das amostras, zebras e ápices preservados), interpolada por B-spline cúbica periódica (C²) e reparametrizada por comprimento de arco (|dP/ds| = 1 ± 1e-4), reescalada ao comprimento publicado. Toda consulta (`sample`, `position`, `heading`, `kappa`) avalia a spline. **`line.data` contém os arrays reamostrados da spline nos mesmos nós s** (fita, mapas e carro coincidem); **`line.raw` mantém o JSON original**. `TrackLine.legacy` volta ao comportamento antigo para comparação A/B.
* **Relógio da volta** (`src/scenes/timeMap.ts`, `playLapTime`): as cenas descrevem o carro por quadros-chave (tempo de cena → tempo de volta); o mapa é Hermite cúbico C¹ com inclinações de Fritsch–Carlson (monótono: o carro nunca anda para trás) — a velocidade na tela não salta entre câmera lenta, tempo real e time-lapse. `MotionProfile` interpola s(τ) com Hermite usando v nos nós (velocidade contínua).
* **Pose do carro** (`VehicleRig`): posição e guinada vêm direto da spline em s (sem estado → idêntico em qualquer taxa de quadros e após saltos de timeline); atitude leve por molas criticamente amortecidas.
* **Câmera** (`CameraRig` + `smoothFollow.ts`): tomadas presas ao carro e distantes (> 3,5 m) passam por molas criticamente amortecidas de solução exata (independentes da taxa de quadros), interpolação de rotação (slerp) e antecipação de curva (desligada acima de 110–180 m/s de progresso, i.e. em time-lapse); câmeras onboard ficam rígidas. Cortes e saltos do carro reiniciam os filtros. Nos *blends*, a direção de visão é interpolada por rotação (velocidade angular limitada) e as transições entre duas tomadas presas ao carro giram em torno dele no plano horizontal. Em chicanes de time-lapse usa-se tomada "drone" (deslocamento constante no mundo: direção de visão fixa). Medido em 1/60 s: ≤ 0,055 rad/quadro em todas as cenas fora dos cortes secos.

## Mundos

* **Studio** (`STUDIO_ORIGIN = (0,−1000,0)`): piso reflexivo com fade radial, spot principal, rim lights retangulares, faixa de luz móvel, feixes volumétricos aditivos, poeira, folha de laser do escaneamento.
* **Monza** (escala 1:1, frame do modelo original): camadas `surface/terrain/structures/hedges/fences/flags`, materiais reparados (recorte alfa, decalques, especular limitado), céu Preetham com exposição controlada, sol com sombra que segue o carro, neblina dependente da altitude, vegetação procedural, **reveal** radial (materialização a partir do escuro e metamorfose real ↔ holograma) injetado em todos os materiais.
* **Lab** (`LAB_ORIGIN = (0,−500,0)`): mesa holográfica com o circuito real em 1:1400 (relevo ×6, largura ×3,2) sombreado por 1/v, projetor volumétrico, grade, palco iluminado em z = −4,8 (túnel de vento / vista explodida).

## Profundidade logarítmica
O renderer usa `logarithmicDepthBuffer` (planos macro a 2 cm e aéreos a 3 km). Todo `ShaderMaterial` próprio passa por `withLogDepth()` (`src/engines/shaders/logDepth.ts`); sem isso os hologramas desaparecem atrás de superfícies.

## Contratos
Ver `AGENTS.md` §4–5. Os números exibidos vêm sempre dos JSON da camada científica, com selo de proveniência (`Badge`).

## Ferramentas de QA
Em desenvolvimento: `await __qa(__sceneIdx('p08'), tempo)` (índice por id: as cenas são renumeradas quando a sequência muda; `__scenes()` lista todas) no console posiciona qualquer cena em qualquer instante e avança quadros manualmente (independe do throttling de abas ocultas). `window.__monza` expõe director, stage, store e câmera.
