# AUDIO — MONZA — THE PERFECT LAP

Motor de áudio procedural da apresentação. Dono: **Audio agent** (`src/engines/audio/`, este arquivo).

> **Carro silencioso (decisão do usuário).** A apresentação não toca nenhum som do carro: motor sintetizado (`synthMuted = true` em `index.ts`), gravações do motor (o módulo `sampledEngine` e os arquivos `public/media/audio/engine/` foram removidos), vento de velocidade, pneus e zebras (bloco removido de `src/worlds/Car.tsx`). Continuam a trilha sonora, os SFX de interface/hologramas e o vento do túnel aerodinâmico da cena 06. O código do motor ficou no repositório, desativado.

> **Licenciamento.** Todo o som deste projeto é **original e gerado proceduralmente** em tempo real com a
> Web Audio API: osciladores, ruído, filtros, envelopes e convoluções com respostas ao impulso também
> sintetizadas. **Não há arquivos de áudio, samples, trilhas licenciadas, CDNs nem URLs externas.** A trilha
> foi composta para este trabalho; não cita nem imita melodias protegidas, e em particular não usa a célula
> cromática 5–♭6–6–♭6 típica de filmes de espionagem (há um teste automático que garante isso). A única
> exceção prevista é opcional: `audio.engine.loadSample(url)` pode carregar uma gravação de motor feita
> pelo próprio grupo; sem ela, tudo continua 100 % sintetizado.

---

## 1. Conceito sonoro

A apresentação é um arco em três atos, e o som conduz a mudança de gênero:

1. **Filme de espionagem sofisticado.** Drones graves desafinados, um dedilhado “de guitarra abafada” com
   eco *ping-pong*, um pulso distante e muito espaço. A tonalidade é ré menor com cor **frígia** (mi♭ = ♭2)
   e um **trítono** (lá♭) que soa como ameaça.
2. **Investigação científica.** Um pulso de semicolcheias abafadas, acentuado em 3+3+3+3+2+2, pads suaves e
   o tique-taque de um relógio, tudo baixo o bastante para ficar **sob a narração**.
3. **Clímax de F1.** Ostinato de baixo galopante, bateria sintética completa, *stabs* de metais e o motor
   V6 turbo-híbrido de 2026 em primeiro plano.

**Arco temático:** o motivo dedilhado do estágio 1, *“a pergunta”* (ré–lá–sol–mi♭), volta no estágio 4
transformado em tema de metais, *“a resposta”* (ré–lá–sol–fá). O clímax responde, literalmente, ao mistério
da abertura. O teste `stage 1 motif returns in stage 4` verifica isso.

**Silêncio é instrumento.** Cortes secos (`audio.silence`) antecedem as revelações matemáticas; a música volta
**no tempo 1 do compasso**, exatamente no fim do silêncio.

---

## 2. Arquitetura

| Arquivo | Papel |
|---|---|
| `index.ts` | Singleton `audio` (contrato `AudioEngineAPI`), estado pré-`init`, mute persistente, desbloqueio por gesto, HMR. |
| `types.ts` | Tipos públicos (`MusicStage`, `SfxName`, `EngineParams`, …) e a lista `SFX_NAMES`. |
| `context.ts` | Grafo de *buses*: música, SFX, motor e ambiente, depois compressor de cola, master, mute, limitador e saída. Reverbs convolucionais e *delay ping-pong* procedurais. |
| `score.ts` | Sequenciador *lookahead* (`setInterval` 25 ms, agenda 120 ms à frente, automação sample-accurate) e o gerenciador de estágios (quantização ao compasso, crossfade *equal-power*, idempotência). |
| `composition.ts` | **A partitura**: dados puros e funções puras (testados). |
| `instruments.ts` | Vozes de síntese: drone, pad, pluck, bass, brass-stab, lead, bell, kick, snare, tom, hat, tick, sub, riser. Classe `Voice` com limpeza automática no `ended`. |
| `engine.ts` | Síntese do motor F1 2026. |
| `ambience.ts` | Vento ∝ v², chiado de pneus, zebra. |
| `sfx.ts` | 16 efeitos procedurais e limitação de vozes por nome. |
| `math.ts` | Funções puras: rpm→Hz, tempo de compasso/batida, dB, curvas, `VoiceLimiter`. |
| `audio.test.ts` | 36 testes vitest (ambiente Node, só funções puras). |
| `demo.html` / `demo.ts` | Bancada de escuta e autoteste offline. |

```
camadas dos estágios ─► musicIn ─► LP slow-mo ─► duck ─► silence ─► musicBus ─┐
   └ envios ─► reverb longo (3,4 s) / delay ping-pong 3/16 ─► musicIn          │
voz de SFX ─► pan ─► sfxBus ───────────────────────────────────────────────────┤
motor ─► cadeia de presença (LP, shelf, ganho, envio de reverb) ─► engineBus ──┼─► mix ─► glue ─► master ─► mute ─► limitador ─► saída
vento / pneus / zebra ─► ambienceBus ─► silence ───────────────────────────────┤
envios de SFX e do motor distante ─► reverb curto (1,9 s) ─────────────────────┘
```

Os ganhos de mute, duck e silêncio ficam em nós separados: um nunca desfaz o outro.

---

## 3. Os quatro estágios emocionais

A 100 bpm, um compasso 4/4 dura **2,4 s**. Cada estágio é uma frase de **8 compassos (19,2 s)** em loop.
`setMusicIntensity(x)` liga e desliga camadas com *fade* suave em torno do limiar de cada uma.

| Estágio | Função narrativa | Material (original) | Camadas por intensidade | Nível medido* |
|---|---|---|---|---|
| **0** | Silêncio | — | — | — |
| **1 · Mistério / descoberta** | Abertura de espionagem, o “dossiê” | Drone ré / mi♭ / ré / si♭ (quintas desafinadas, LFO no filtro); motivo *“a pergunta”* e *“a resposta”* em pluck com eco; pulso sub distante; brilhos de sino FM | 0: drone + pulso · ≥0,12: motivo · ≥0,4: sinos · ≥0,5: eco · ≥0,55: batida dupla (coração) · ≥0,72: relógio | −25,6 / −24,0 dBFS RMS |
| **2 · Investigação científica** | Sala de análise, deduções | Pads Dm(add9) → B♭maj7 → Gm9 → Asus4 (2 compassos cada); pulso abafado de 16 avos acentuado 3+3+3+3+2+2; tique-taque | 0: pad + pulso (só colcheias abaixo de 0,3) · ≥0,15: tique · ≥0,45: grave sustentado · ≥0,6: contratempo do relógio · ≥0,62: “centelhas” de dados | −34,9 / −28,1 dBFS RMS (baixo de propósito) |
| **3 · Construindo a solução** | Integrais sendo resolvidas | Progressão ascendente, um acorde por compasso: Dm, E♭, F, Gm, Am, B♭, C, A7; arpejo de 16 avos cujo filtro abre ao longo da frase | 0: pad + arpejo · ≥0,25: baixo · ≥0,35: bumbo · ≥0,4: *riser* (compassos 7–8) · ≥0,5: chimbal · ≥0,6: rufo de caixa no compasso 8 · ≥0,7: bumbo a cada tempo · ≥0,85: contratempo | −34,8 / −17,1 dBFS RMS |
| **4 · Clímax / prova** | A volta perfeita, a prova | Ostinato de baixo galopante; Dm–B♭–C–Dm–Dm–B♭–C–E♭ (cadência frígia ♭II→i); bateria completa; *stabs* de metais com antecipação; tema *“a resposta”* | 0: baixo + bumbo · ≥0,15: stabs · ≥0,2: caixa · ≥0,3: chimbal · ≥0,4: pad de quintas · ≥0,5: *boom* no início da frase · ≥0,55: tema · ≥0,6: chimbal aberto e bumbo extra · ≥0,7: virada de tons · ≥0,8: *riser* | −16,4 / −15,4 dBFS RMS |

\* Autoteste offline da demo: 48 kHz, medido de 4 s a 20 s, **antes do limitador**, intensidades 0,2 / 0,9.
Nenhum estágio passa de −1,8 dBFS de pico, então o limitador (−2 dBFS) só segura transientes.

**Transições.** `setMusicStage(s, fade)` agenda a troca para o **próximo compasso ainda não agendado**
(espera máxima de 2,4 s). Nesse instante o estágio novo entra do compasso 1 da frase e os dois fazem um
crossfade *equal-power* de `fade` segundos. As regras:
- Pedir o mesmo estágio de novo não faz nada (idempotente).
- Voltar a um estágio que ainda está saindo reaproveita a instância, sem empilhar duplicatas.
- `setMusicStage(0)` começa a sair imediatamente, sem quantizar.
- Partindo do silêncio, a música começa em cerca de 50 ms.

Uma troca de 1 para 3 foi verificada offline: um pedido duplicado manteve uma única instância.

---

## 4. Motor F1 2026 (V6 1,6 L turbo-híbrido)

**Modelo.** No motor de quatro tempos cada cilindro explode uma vez a cada duas voltas do virabrequim. Com seis
cilindros, a **frequência de explosão** é

$$ f = \frac{\text{rpm}}{60} \cdot \frac{6}{2} = \frac{\text{rpm}}{20} \quad (4000\ \text{rpm} \to 200\ \text{Hz};\ 13000\ \text{rpm} \to 650\ \text{Hz}). $$

**Síntese.** Os componentes, na ordem do sinal:
- **Ordens harmônicas:** f/2 (triangular), f (dente-de-serra), f + 7 cents (batimento), 2f (quadrada) e 3f
  (dente-de-serra). As ordens altas crescem com o acelerador.
- **Modulação de amplitude** na ordem do comando, rpm/120: a irregularidade cilindro a cilindro.
- **Ruído de admissão/escape:** ruído de banda que acompanha 2,2·f, aplicado antes da saturação.
- **Saturação e timbre:** saturação `tanh` (oversampling 4×) com *drive* dependente de acelerador e carga,
  ressonância de escape em ~190 Hz, passa-baixas de **800 Hz** (desacelerando, rpm baixo) a **9,5 kHz**
  (pé embaixo, rpm alto), e ganho de 0,38 a 1.
- **Turbo:** assobio de 2,2–9 kHz que **atrasa** (τ = 0,6 s) em relação a rpm e carga.
- **MGU-K:** zumbido elétrico em rpm × 0,36 Hz, **mais alto ao tirar o pé** (recuperação de energia). Em 2026
  não existe MGU-H.
- **Onboard:** ronco de pista e zumbido de câmbio, proporcionais à velocidade e audíveis só nessa posição.
- **Sem *zipper noise*:** todas as mudanças usam `setTargetAtTime` (τ ≈ 30–50 ms) e só são reenviadas
  quando o valor muda mais de 0,2 %.

Verificação offline com acelerador 1, onboard:

| rpm | f | f/2 | f | 2f | 3f |
|---|---|---|---|---|---|
| 5000 | 250 Hz | +46,6 dB | **+50,0 dB** | +40,0 dB | +39,2 dB |
| 9000 | 450 Hz | +50,5 dB | **+51,6 dB** | +44,9 dB | +45,5 dB |
| 12500 | 625 Hz | +43,4 dB | **+47,6 dB** | +40,8 dB | +42,6 dB |

Os valores são a energia de cada ordem acima de uma sonda posicionada entre as linhas espectrais.
O nível ficou entre −12 e −14 dBFS RMS antes do limitador.

**Trocas de marcha.** São detectadas em `engine.set`, quando `gear` muda entre duas chamadas:
- **Subida:** corte de ignição de ~40 ms, queda de −170 cents no pitch, clique mecânico e um estalo de escape.
- **Descida:** *blip* de +240 cents, clique e 2–4 estalos (*crackle*).
- **Tirar o pé** (queda de acelerador > 0,45 acima de 7000 rpm) também gera estalos.

Esses transientes rodam num `ConstantSource` ligado ao *detune* de todas as ordens. Por isso as chamadas
`set()` de cada quadro nunca brigam com eles.

**Presença** (`setPresence`, de 0 = longe/ocluído a 1 = onboard):
- passa-baixas de 650 Hz a 18 kHz;
- *high-shelf* de −14 dB a 0 dB;
- ganho de 0,28 a 1;
- reverb de arquibancada mais forte quando o carro está longe;
- +5 dB de graves no onboard.

**Gravação opcional.** `engine.loadSample('/media/audio/onboard.ogg#rpm=10500')` toca em loop com
`playbackRate = rpm/rpmRef` (padrão 10500, ou o `#rpm=` da URL). Com a gravação, a síntese cai para 35 % e
turbo, MGU-K e transientes continuam ativos. Retorna `false` se o arquivo faltar ou não decodificar, sem
lançar erro. Um 404, ou uma página HTML de *fallback* do servidor, também resulta em `false` (verificado na demo).

---

## 5. Ambiente e SFX

- **Vento** `wind(v)`: potência ∝ (v/92 m/s)², com o espectro clareando de acordo com a velocidade e rajadas
  lentas multiplicativas (nunca soam quando o nível é zero).
- **Pneus** `tyres(slip)`: `smoothstep(0,12; 0,85; slip)`. Duas parciais com *vibrato* (o chiado) mais ruído
  de banda estreita (o arrasto).
- **Zebra** `kerb(ativo, v)`: ruído grave modulado em amplitude a v / (1,2 m) Hz (6–75 Hz) mais uma parcial de 48 Hz.

| SFX | Descrição | Duração | Vozes / intervalo mín. |
|---|---|---|---|
| `holo-on` | Varredura FM ascendente, cintilação e ar | 0,75 s | 2 / 80 ms |
| `holo-off` | Varredura FM descendente, colapso de ruído e *thud* | 0,5 s | 2 / 80 ms |
| `scan` | Ruído ressonante varrendo L→R com *stutter* e bipes nas pontas | 1,3 s | 1 / 300 ms |
| `data-tick` | Bipe curtíssimo de pitch aleatório (2,2–3 kHz) | 35 ms | 4 / 30 ms |
| `impact` | Sub de 70→28 Hz, corpo, estalo de ruído e saturação | 2,3 s | 2 / 150 ms |
| `whoosh` | Banda de ruído subindo e descendo, pan L→R | 0,9 s | 3 / 80 ms |
| `gear-up` | Clique, *ping* metálico e *thunk* | 0,1 s | 2 / 50 ms |
| `gear-down` | Clique, *thunk* e dois estalos de escape | 0,3 s | 2 / 50 ms |
| `brake` | Ruído de disco descendo, zumbido, chiado de pneu e transferência de peso | 1 s | 1 / 300 ms |
| `kerb` | Rajada curta de zebra | 0,4 s | 2 / 100 ms |
| `ui-click` | Clique discreto de interface | 15 ms | 3 / 30 ms |
| `reveal` | Acorde de quintas (ré–lá–mi) abrindo filtro, sub e ar | 2,4 s | 1 / 500 ms |
| `heartbeat` | Batida dupla grave (*lub-dub*) | 0,45 s | 1 / 350 ms |
| `riser` | Ruído e dente-de-serra subindo, cortando seco no fim | 2,7 s | 1 / 500 ms |
| `glitch` | Grãos aleatórios com *bit-crush* | 0,35 s | 2 / 60 ms |
| `lock-on` | Dois bipes ascendentes e o tom de travamento | 0,6 s | 1 / 300 ms |

**Limites de voz.** Pedidos dentro do intervalo mínimo são descartados. Acima do máximo, a voz mais antiga
é roubada com *fade* de 30 ms. No teste, 60 chamadas no mesmo instante criaram 1 voz. Toda voz desconecta
seus nós quando a última fonte dispara `ended`; o autoteste confirmou 0 vozes vivas depois de renderizar os
16 efeitos.

---

## 6. Referência da API

```ts
import { audio } from '@/engines/audio';
```

| Chamada | Comportamento |
|---|---|
| `init(): Promise<void>` | Cria/retoma o `AudioContext`. Chame num gesto do usuário (ex.: botão “Iniciar apresentação”). Pode ser chamada várias vezes. Nunca rejeita e resolve em ≤ 1,5 s mesmo se o navegador bloquear; nesse caso o próximo clique/tecla desbloqueia sozinho. |
| `ready` | `true` quando o contexto está `running`. |
| `setMuted(m)` / `toggleMute()` / `isMuted()` | Mute instantâneo (~25 ms, sem clique), persistido em `localStorage['monza.audio.muted']` (`'1'` ou `'0'`). Funciona antes de `init`. |
| `setMasterVolume(v)` | 0..1, ganho linear (padrão 0,9). |
| `setMusicStage(s, fade = 2)` | Ver §3. Idempotente, quantizado ao compasso, crossfade *equal-power*. |
| `setMusicIntensity(x)` | 0..1 dentro do estágio (padrão 0,5). Mantém o valor ao trocar de estágio. Pode ser chamada todo quadro. |
| `duck(a, s = 0.6)` | Reduz **só a música**: 0 = nada, 0,25 ≈ −10 dB, 0,5 ≈ −20 dB, 1 = mudo. `duck(0)` restaura. `s` ≈ tempo para chegar ao alvo. |
| `engine.start()` / `engine.stop(fade = 0.8)` | Liga e desliga o motor (`stop` libera os nós depois do *fade*). |
| `engine.set({ rpm, throttle, speed, gear?, load? })` | Chame todo quadro. Pode vir antes de `start`/`init`. Mudanças de `gear` geram o transiente de troca. |
| `engine.setPresence(x)` | 0 = longe/ocluído … 1 = onboard. |
| `engine.loadSample(url)` | Opcional (ver §4). `Promise<boolean>`, nunca lança. |
| `wind(v)` / `tyres(slip)` / `kerb(ativo, v?)` | Ambiente contínuo (ver §5). Chame todo quadro. |
| `sfx(nome, { gain?, pan?, pitch?, when? })` | Efeito curto. `when` = atraso **relativo** em segundos. Antes de `init` (ou com o contexto suspenso) é ignorado, não enfileirado. |
| `silence(seg, fadeOut = 0.08)` | Corta **música e ambiente** (motor e SFX continuam, para que um `heartbeat` ou `impact` soe no vazio). Depois de `seg` segundos, contados a partir de agora, a música volta no compasso 1 da frase e o ambiente em 0,5 s. Uma nova chamada substitui a anterior. |
| `stopAll(fade = 0.6)` | Música para o estágio 0, motor desligado, ambiente a zero e SFX ativos com *fade*. |
| `setPlaybackRate(r)` | Câmera lenta, 0,1..1: motor, SFX e ambiente descem para √r em pitch (r = 0,25 → uma oitava abaixo); a música escurece (passa-baixas de 20 kHz até 500 Hz). |
| `dispose()` | Fecha o contexto e zera estágio, motor e ambiente (mantém mute e volume). `init()` reconstrói tudo. |

Extra fora do contrato: `audio.debug()` devolve estado, estágios tocando, notas agendadas e SFX ativos
(usado pela demo). Antes de `init` tudo é guardado (estágio, intensidade, duck, volume, motor, presença,
ambiente, taxa) e aplicado no `init`. Só `sfx` e `silence` são *no-ops*. Nenhuma chamada lança exceção.
Em HMR do Vite, o módulo antigo é descartado (`dispose`) para não deixar um `AudioContext` órfão tocando.

### Exemplo de integração (diretor de cenas)

```ts
import { audio } from '@/engines/audio';

startButton.onclick = async () => { await audio.init(); audio.setMusicStage(1, 3); };

// por cena
function onSceneEnter(id: number) {
  const cue = CUES[id];
  audio.setMusicStage(cue.stage, cue.fade);
  audio.setMusicIntensity(cue.intensity);
}

// por quadro (cena da volta)
audio.engine.set({ rpm, throttle, speed, gear });
audio.wind(speed);
audio.tyres(slip);
audio.kerb(onKerb, speed);

// narração / matemática
audio.duck(0.45, 0.8);   // entra a explicação
audio.duck(0, 1.2);      // sai
```

---

## 7. Cue sheet sugerida (16 cenas)

Legenda: **E** = estágio · **I** = intensidade · **D** = duck · **S** = `silence(seg)`. Os tempos são
indicativos; o diretor ajusta à edição final.

| # | Cena | Música | Silêncio / duck | SFX e sons de cena |
|---|---|---|---|---|
| 01 | **THE PERFECT LAP** | Abre em E0. Após o título, E1 I 0,25, fade 4 s | Tela preta: S 2,5 antes do primeiro quadro | `heartbeat` ×2 no escuro; motor longe (presença 0,15) passando com `whoosh`; `impact` no cartão do título |
| 02 | **THE MISSION** | E1 I 0,5 → 0,7 (entra o eco) | D 0,3 sob a voz do briefing | `holo-on` no dossiê; `data-tick` por linha digitada (o limitador segura o excesso); `lock-on` no objetivo “minimizar T” |
| 03 | **THE TEMPLE OF SPEED** | E1 I 0,8 (sinos e relógio) | S 1,5 antes da revelação da pista | `reveal` no primeiro plano aéreo de Monza; `wind(v)` no voo; carro passando ao longe (presença 0,3 → 0,6) |
| 04 | **THE ANALYSIS ROOM** | E2 I 0,3, fade 3 s | D 0,35 em toda a narração | `holo-on` ao abrir os painéis; `scan` percorrendo o carro; `ui-click` nas interações |
| 05 | **THE EQUATION OF TIME** | E2 I 0,2 | D 0,5 durante a dedução de T = ∮ ds / v; S 1,2 antes de mostrar a forma final | `data-tick` por termo escrito; `reveal` quando a equação se completa |
| 06 | **AERODYNAMIC WARFARE** | E2 I 0,6 (contratempo do relógio) | D 0,4 nas fórmulas de arrasto/downforce | `wind(v)` ∝ v² acompanhando as linhas de corrente; `whoosh` nos fluxos; `glitch` no conflito arrasto × downforce |
| 07 | **THE INVISIBLE FORCE** | E2 I 0,5 | D 0,45 na explicação | `impact` com `gain: 0.5` ao surgirem os vetores de força; `heartbeat` lento antes da revelação da carga |
| 08 | **THE LIMIT OF GRIP** | E2 I 0,7 → E3 I 0,35 no fim | D 0,4 no círculo de atrito | `tyres(slip)` ligado ao gráfico; `brake` na frenagem da Variante del Rettifilo; `kerb` na zebra |
| 09 | **THE THIRD DIMENSION** | E3 I 0,3 após o silêncio | **S 2,0**, o grande silêncio antes da integral tripla; depois D 0,45 | `reveal` quando o volume ∭ aparece; `holo-on` nos eixos μ, p |
| 10 | **SOLVING THE IMPOSSIBLE** | E3 I 0,5 → 0,8 conforme as integrais iteradas colapsam | D 0,4 só nas frases-chave | `data-tick` em rajadas no cálculo; `lock-on` a cada integral interna resolvida |
| 11 | **THE OPTIMIZATION ENGINE** | E3 I 0,85 → 1,0 (rufo e riser no fim da frase) | Sem duck, a música carrega a cena | `scan` varrendo a grade de setups; `lock-on` em a*; `riser` levando à cena 12 |
| 12 | **THE CONFIGURATION** | E3 I 0,6 | S 1,0 e então `impact` na revelação do setup | `gear-up` a cada parâmetro alterado (asas, pressões); `holo-off` ao fechar o painel |
| 13 | **FROM THEORY TO REALITY** | E2 I 0,4 (volta à investigação: dados reais, status honesto) | D 0,4 na comparação | Motor onboard (presença 1) reproduzindo a telemetria; `ui-click` na troca de setups. Se os dados forem `pending`, nada de efeitos de vitória |
| 14 | **THE PERFECT LAP** | E4 I 0,6 → 1,0 ao longo da volta | D 0,3 (o motor é o protagonista); `setPlaybackRate(0.35)` na Parabolica com S 0,8 no apex e volta a 1,0 na saída | `engine.set` por quadro (rpm/marcha → trocas automáticas), presença 1; `wind`, `tyres`, `kerb` |
| 15 | **THE PROOF** | E4 I 1,0 após o silêncio | `riser`, depois **S 1,5**, então `impact` e `reveal` quando o tempo de volta aparece | `lock-on` no Δt; `heartbeat` dentro do silêncio |
| 16 | **BEYOND THE LIMIT** | E4 → E1 I 0,4 (fade 6 s): o motivo da pergunta fecha o círculo | D 0,3 nos créditos | Motor se afastando (presença 1 → 0, depois `engine.stop(4)`); `stopAll(5)` ao final dos créditos |

**Regras de mixagem para o diretor:**
- Narração ou matemática na tela pedem `duck` de 0,35–0,5 (−14 a −20 dB). Tire o duck devagar (1–1,5 s).
- Use `silence` no máximo uma vez por cena; são os “pontos de exclamação” do filme.
- Com o motor onboard em primeiro plano, mantenha a música em E4 com duck de 0,2–0,3, para o motor “cantar”.
- O estágio 2 é baixo por projeto (≈ −28 a −35 dBFS RMS). Se a sala for grande, suba a intensidade, não o duck.

---

## 8. Verificação e escuta

- Testes: `npx vitest run src/engines/audio`. São 36 testes: rpm→Hz, grade de tempo sem *drift*,
  quantização, dB, duck, câmera lenta, limitador de vozes, partitura (camadas, faixa MIDI, ausência da célula
  cromática, retorno do motivo, energia crescente por estágio) e catálogo de SFX.
- Tipos: `npx tsc --noEmit -p tsconfig.json`.
- Demo: com `npm run dev`, abra `http://localhost:5173/src/engines/audio/demo.html` e clique em
  **Iniciar áudio**. Há botões de estágio, intensidade, duck, câmera lenta, os 16 SFX, motor (rpm,
  acelerador, marchas, presença, **Volta automática**), vento, pneus e zebra. O botão
  **Teste offline** renderiza tudo com `OfflineAudioContext` (sem tocar som) e mostra picos, RMS, harmônicos
  do motor e a limpeza de vozes; os números das §3–§5 vieram dele.

## 9. Limitações e hipóteses

- O timbre do motor é uma **aproximação artística** guiada pela física das ordens. Não é um modelo acústico
  validado do PU 2026. O “som real” só existe com uma gravação do grupo (`loadSample`).
- As constantes do motor (curvas de filtro e nível, atraso do turbo de 0,6 s, MGU-K = rpm × 0,36 Hz) são
  escolhas de design sonoro, não medições.
- O sequenciador usa `setInterval`. Em aba em segundo plano o navegador o reduz a ~1 Hz e a música pula
  notas para se ressincronizar, em vez de acumular uma rajada. A apresentação roda em primeiro plano.
- A troca de estágio espera o próximo compasso (≤ 2,4 s) mais o crossfade. Para cortes secos, use `silence`.
