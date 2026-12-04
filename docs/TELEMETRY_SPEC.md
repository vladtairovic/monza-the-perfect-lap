# Telemetria UDP — especificação, protocolo experimental e pipeline

Responsável: agente de Telemetria (`science/telemetry/`, `src/engines/telemetry/`,
`public/data/experiments/`, `public/data/telemetry/`). Última revisão: 2026-11-25.

> **Regra absoluta:** nenhum tempo de volta, telemetria ou resultado é fabricado. Até a
> primeira gravação real, `public/data/experiments/experiments.json` permanece com
> `"status": "pending"`, `public/data/telemetry/` não contém voltas e
> `public/data/experiments/calibration.json` **não existe**. Dados sintéticos existem apenas
> dentro dos testes (`science/telemetry/tests/`, gravados em diretórios temporários do pytest).

---

## 1. Qual jogo e qual formato UDP

**"F1 26" não é um jogo independente.** É o *EA SPORTS F1® 25* com a atualização/DLC
**"2026 Season Pack"** (temporada 2026: 24 carros, Audi e Cadillac, novas regras de
asa ativa e Overtake Mode). Com a opção *UDP Format = 2026* o jogo emite:

| Campo do cabeçalho | Valor esperado |
|---|---|
| `m_packetFormat` | **2026** |
| `m_gameYear` | **25** (o jogo continua sendo o F1 25) |
| `m_gameMajorVersion` / `m_gameMinorVersion` | versão instalada (registrada em `session.json` → `gameVersions`) |
| `m_formula` (pacote Session) | 13 = "F1 26" |

O jogo aceita ainda os formatos 2025 e 2024 ("F1 26 will only support the previous 2 UDP
formats", FAQ da especificação). O formato 2025 **omite** dados de 2026 (Car Telemetry 2, limite
de recarga do ERS, zonas de asa ativa) e trunca o grid em 22 carros.

### 1.1 Estado da verificação (registro honesto)

| Formato | Fonte | Status | O que foi verificado | O que NÃO foi verificado |
|---|---|---|---|---|
| **2026** (implementado, padrão) | Documento oficial EA *"Data Output from F1® 25: 2026 Season Pack", Version 1.2* ("Added F2 Driver IDs as part of the Season 8 'Sports Update'"), PDF anexo ao post oficial do EA Game Info Hub | **documento oficial** | Todas as 17 estruturas foram transcritas do PDF; o tamanho empacotado calculado de **cada** pacote é igual ao tamanho impresso no PDF (checado em tempo de import por `packets._self_check` e pelos testes) | Ainda **não** foi comparado com pacotes reais capturados do jogo (não há gravação até esta data) |
| **2025** (implementado, alternativo) | Post oficial do F1 25 respondeu **HTTP 403** ao acesso automatizado; estruturas transcritas do espelho comunitário `MacManley/f1-25-udp` (README) | **fonte secundária** | Tamanhos documentados no espelho batem com a aritmética das estruturas; as diferenças em relação a 2026 batem com a seção oficial *"What has changed since last year?"* do PDF de 2026 | Não conferido no PDF oficial do F1 25 nem em pacotes reais |
| 2024 | — | **não implementado** | — | Pacotes com `m_packetFormat = 2024` são contados e descartados com aviso |

Fontes (consultadas em 2026-11-25):

- Post oficial (2026 Season Pack): <https://forums.ea.com/blog/f1-games-game-info-hub-en/ea-sports%E2%84%A2-f1%C2%AE25-2026-season-pack-udp-specification/12187347>
  (o fórum recusa acesso automatizado — HTTP 403; abrir no navegador).
- PDF oficial v1.2 (anexo do post acima):
  <https://forums.ea.com/t5/s/tghpe58374/attachments/tghpe58374/f1-games-game-info-hub-en/61/10/Data%20Output%20from%20F1%2025%202026%20Season%20Pack%20(Season%208).pdf>
  — 1 072 296 bytes, SHA-256 `3f38858c3ca65b2faa55a90a35277dd2767bb9cea2911e741b61b370a39365ae`.
- Tópico oficial de discussão: <https://forums.ea.com/discussions/f1-25-general-discussion-en/discussion-f1%C2%AE25-2026-season-pack-udp-specification/13424444>
- Especificação F1 25 (formato 2025), oficial: <https://forums.ea.com/blog/f1-games-game-info-hub-en/ea-sports%E2%84%A2-f1%C2%AE25-udp-specification/12187347> (HTTP 403 ao acesso automatizado).
- Espelho comunitário do F1 25 (fonte secundária): <https://github.com/MacManley/f1-25-udp>
- Configurações do jogo (comunitária): <https://www.f1laps.com/faqs/f1-26-udp-telemetry-settings/>

**Verificação a fazer na primeira gravação real:** após processar a sessão, conferir em
`science/telemetry/sessions/<nome>/laps.json` → `decodeStats.sizeMismatch` e
`unknownFormat`. Ambos devem estar vazios. Qualquer entrada ali significa que o jogo instalado
emite um layout diferente do documentado: os pacotes afetados são **rejeitados, nunca
"adivinhados"**, e a especificação deve ser revisada antes de usar os dados.

### 1.2 Cabeçalho (29 bytes, little endian, empacotado)

```c
struct PacketHeader {           // offset
    uint16 m_packetFormat;      //  0  2026
    uint8  m_gameYear;          //  2  25
    uint8  m_gameMajorVersion;  //  3
    uint8  m_gameMinorVersion;  //  4
    uint8  m_packetVersion;     //  5
    uint8  m_packetId;          //  6
    uint64 m_sessionUID;        //  7
    float  m_sessionTime;       // 15
    uint32 m_frameIdentifier;   // 19
    uint32 m_overallFrameIdentifier; // 23  não retrocede após flashback
    uint8  m_playerCarIndex;    // 27
    uint8  m_secondaryPlayerCarIndex; // 28  255 = nenhum
};
```

### 1.3 Pacotes e tamanhos

| ID | Pacote | Frequência | 2026 (bytes) | 2025 (bytes) | Uso no pipeline |
|---|---|---|---|---|---|
| 0 | Motion | taxa do menu | 1325 | 1349 | posição 3D, velocidade, vetores direção, g lat/lon/vert, yaw/pitch/roll |
| 1 | Session | 2/s | 926 | 753 | pista, clima, temperaturas, modo, assistências, comprimento da pista |
| 2 | Lap Data | taxa do menu | 1399 | 1285 | volta, distância, tempos, setores, flag de invalidade, status |
| 3 | Event | no evento | 45 | 45 | flashback (`FLBK`) |
| 4 | Participants | 5 s | 1470 | 1284 | equipe do jogador (o **nome não é gravado** — privacidade) |
| 5 | Car Setups | 2/s | 1233 | 1133 | setup completo do carro |
| 6 | Car Telemetry | taxa do menu | 1448 | 1352 | velocidade, acelerador, freio, direção, marcha, rpm, pneus, freios |
| 7 | Car Status | taxa do menu | 1445 | 1239 | ERS (energia, modo, colheita, uso), potência ICE/MGU-K, combustível, composto |
| 8 | Final Classification | fim | 1134 | 1042 | validado, não usado |
| 9 | Lobby Info | lobby | 1062 | 954 | validado, não usado |
| 10 | Car Damage | 10/s | 1133 | 1041 | validado, não usado |
| 11 | Session History | 20/s (ciclo) | 1460 | 1460 | tempos oficiais de volta/setor e bits de validade |
| 12 | Tyre Sets | 20/s (ciclo) | 231 | 231 | validado, não usado |
| 13 | Motion Ex | taxa do menu | 273 | 273 | taxa de guinada (yaw rate), velocidade local, ângulo das rodas |
| 14 | Time Trial | 1/s | 104 | 101 | validado (decodificável), não usado na segmentação |
| 15 | Lap Positions | 1/s | 1231 | 1131 | validado, não usado |
| 16 | Car Telemetry 2 | taxa do menu | 269 | — | modo da asa ativa, Overtake Mode |

Diferenças 2025 → 2026 relevantes (todas refletidas no código): 22 → 24 carros; g-forces
`float` → `int16 / 1000`; `m_engineTemperature` `uint16` → `uint8`; IDs de piloto/rede/equipe
`uint8` → `uint16` (Participants, Lobby, Time Trial); `m_ersHarvestedLimitPerLap` novo em
Car Status; zonas de asa ativa/DRS, tempo de reação, ABS/TC no Session; pacote 16 novo.
Ordem de todo vetor de rodas: **RL, RR, FL, FR**. Vetores direção: `int16 / 32767`.

Os layouts completos estão em `science/telemetry/packets.py` (uma definição por campo, na ordem
do PDF), e `packets.describe_formats()` devolve a tabela acima de forma programática.

---

## 2. Configuração do jogo

Menu: *Opções → Configurações → Configurações de Telemetria UDP* (no PC também é possível
editar `Documents\My Games\<pasta do jogo>\hardwaresettings\hardware_settings_config.xml`,
tag `<udp enabled=... ip=... port=... sendRate=... format="2026" .../>`; mudanças feitas no
jogo sobrescrevem o XML).

| Opção | Valor | Observação |
|---|---|---|
| UDP Telemetry | **On** | |
| UDP Broadcast Mode | **Off** | envia só ao IP abaixo |
| UDP IP Address | IPv4 do PC que grava (`ipconfig`); `127.0.0.1` se o jogo roda no mesmo PC | |
| UDP Port | **20777** | igual a `--port` do gravador |
| UDP Send Rate | **60 Hz** | se `laps.json` acusar "coverage gap" (perda de pacotes, típico em Wi-Fi), usar cabo ou reduzir para 30 Hz |
| UDP Format | **2026** | 2025 também é decodificado (fonte secundária), 2024 não |
| Your Telemetry | Restricted ou Public | irrelevante: o próprio carro é sempre visível |

Firewall do Windows: permitir o Python em rede privada na porta UDP 20777 (somente se o jogo
estiver em outro dispositivo, p. ex. console).

Espaço em disco: a 60 Hz chegam ~6 kB por quadro (Motion + Lap Data + Car Telemetry + Car Status
+ Motion Ex + Car Telemetry 2) ≈ **22 MB por minuto** de log bruto.

---

## 3. Protocolo experimental

Objetivo: medir T (tempo de volta) do **setup padrão** e do **setup calculado** sob condições
idênticas, e comparar com o modelo (`Tbar` da integral tripla).

1. **Condições fixas, registradas automaticamente** (pacote Session/Participants/Car Status, por
   volta, em `laps.json` → `conditions`): mesmo piloto, mesmo carro/equipe (ex. Ferrari '26,
   `teamId` 477), Monza (`trackId` 11), **modo Time Trial** (sem tráfego, clima fixo), clima seco,
   mesmas assistências (direção, freio, câmbio, ABS, controle de tração, linha de corrida),
   mesma "equal car performance", mesmo composto de pneu. `experiments.py` gera **avisos** se
   qualquer uma dessas condições variar entre voltas.
2. **Condições de energia:** mesmo modo de deploy do ERS em todas as voltas e mesma carga de
   combustível do setup. Cada volta registra ERS e combustível no início e no fim
   (`energy.ersStartJ`, `ersEndJ`, `ersDeployedJ`, `ersHarvestedJ`, `fuelStartKg`).
   `experiments.py` avisa se a energia média no início da volta diferir mais de 0,25 MJ entre
   os setups.
3. **Só voltas lançadas completas e válidas:** volta de saída/entrada, pit, flashback/rewind,
   lacunas de cobertura, pista errada e voltas invalidadas pelo jogo (`m_currentLapInvalid`,
   bit 0x01 do Session History) são excluídas automaticamente (motivo registrado em
   `laps.json`).
4. **Várias voltas por setup:** no mínimo 5 voltas válidas por setup (recomendado 8–10),
   para estimar média, desvio-padrão e o teste de Welch.
5. **Intercalar blocos** (padrão, calculado, padrão, calculado…) para não confundir o efeito do
   setup com aprendizado do piloto ou evolução da pista.
6. **Separar calibração de validação:** sessões gravadas com `--purpose calibration` alimentam
   apenas `calibrate.py`; sessões `--purpose validation` alimentam apenas `experiments.json`.
   Uma volta nunca serve aos dois propósitos.
7. **Conferir o setup:** o pacote Car Setups é gravado; `experiments.json → setups.*.params`
   mostra asas, diferencial, suspensão etc. efetivamente usados. Conferir com o `aStar` de
   `calculations/optimization.json` antes de validar.

---

## 4. Passo a passo (na raiz do projeto)

```powershell
pip install -r science/telemetry/requirements.txt

# 1) gravar (uma sessão por setup / propósito); Ctrl+C encerra e fecha o log
python -m science.telemetry.udp_listener --port 20777 --setup default   --purpose validation  --out science/telemetry/sessions/2026-12-01_default_val1
python -m science.telemetry.udp_listener --port 20777 --setup optimized --purpose validation  --out science/telemetry/sessions/2026-12-01_optimized_val1
python -m science.telemetry.udp_listener --port 20777 --setup default   --purpose calibration --out science/telemetry/sessions/2026-12-01_default_cal1
#    opções: --driver "<rótulo>" --notes "..." --host 127.0.0.1 --duration 900 --quiet

# 2) segmentar voltas e exportar public/data/telemetry/<id>.json
python -m science.telemetry.process_laps science/telemetry/sessions/2026-12-01_*
#    opções: --rate 30 (Hz da grade temporal) --ds 5 (m) --include-invalid --max-gap 30 --edge 30

# 3) alinhar cada volta à linha do modelo (public/data/track/monza-line.json)
python -m science.telemetry.align --all            # --similarity  --reflection auto|never|always

# 4) estatísticas por setup, M e E -> public/data/experiments/experiments.json
python -m science.telemetry.experiments            # --purpose validation (padrão)

# 5) calibração com as voltas de calibração -> public/data/experiments/calibration.json
python -m science.telemetry.calibrate              # --mass-dry 768 --rho auto --ax-source glon|dvdt --fix-crr 0.015

# testes
python -m pytest science/telemetry/tests
npx vitest run src/engines/telemetry
```

O gravador recusa sobrescrever um `packets.f1log` existente (`--overwrite` força). Os logs
brutos são a fonte primária: qualquer etapa 2–5 pode ser refeita a qualquer momento.

---

## 5. Formatos de dados

### 5.1 Log bruto `science/telemetry/sessions/<nome>/packets.f1log`

```
"F1UDPLOG" (8 B) | versão uint16 = 1 | 6 B reservados
repetido: float64 instante de recepção (Unix, s) | uint32 n | n bytes do datagrama UDP
```
`session.json` (metadados): setup, propósito, piloto (opcional), horários, porta, contagem de
pacotes/bytes, formatos e versões do jogo vistos, `sessionUIDs`, estatísticas de decodificação.

### 5.2 Índice `science/telemetry/sessions/<nome>/laps.json`

Todas as voltas candidatas, exportadas ou não: `lapNumber`, `lapTimeMs`, `sectorsMs`,
`sectorSource` (`SessionHistory` ou `LapData`), `valid`, `complete`, `reasons[]`, `setupParams`,
`energy`, `conditions`, `telemetry` (caminho ou `null`), além de `decodeStats`,
`incompleteFrames`, `options` e `provenance` (`rawLog`, `rawLogSha256`).

### 5.3 Volta `public/data/telemetry/<sessão>-L<nn>.json` (contrato 4.3 + extras)

| Campo | Conteúdo |
|---|---|
| `lapTimeMs` | tempo oficial (`m_lastLapTimeInMS` do 1º quadro da volta seguinte) |
| `sectorsMs` | [S1, S2, S3] (Session History quando disponível e consistente) |
| `sampleRateHz` | taxa da grade temporal uniforme (padrão 30 Hz) |
| `samples` | grade temporal: `t` (s, tempo da volta), `lapDistance` (m), `speedKmh`, `throttle`, `brake`, `steer`, `gear`, `rpm`, `x`,`y`,`z` (m, **mundo do jogo**), `yaw`,`pitch`,`roll` (rad), `gLat`,`gLon` (g) + extras `vWorld` (m/s), `gVert`, `fwdX/Y/Z`, `drs`, `clutch`, `engineTempC`, `ersStoreJ`, `ersDeployMode`, `ersDeployedThisLapJ`, `ersHarvestedMGUKJ`, `ersHarvestedMGUHJ`, `powerICEW`, `powerMGUKW`, `fuelInTankKg`, `yawRate`, `localVelX/Z`, `frontWheelsAngle`, `activeAeroMode`, `overtakeActive` |
| `alignment` | `null` até `align.py`; depois `toModel` (16 números, column-major, jogo → modelo, Y para cima), `rmsError` (m), `p95Error`, `reflected`, `scale`, `method` |
| `extra.wheels` | por roda (RL, RR, FL, FR): `tyreSurfaceTempC`, `tyreInnerTempC`, `tyrePressureKPa`, `brakeTempC` |
| `extra.distanceGrid` | grade em distância (`ds` = 5 m): `s`, `t`, `speedKmh`, `throttle`, `brake`, `gear`, `vWorld` |
| `extra.setup` | setup do carro (pressões dos pneus em psi, como no jogo: sufixo `Psi`) |
| `extra.energy`, `extra.tyres`, `extra.conditions` | energia, composto/idade do pneu, condições |
| `provenance` | `rawLog`, `rawLogSha256`, `sessionUID` (string), `packetFormat`, `gameVersion` |

Interpolação: linear; marchas e estados discretos mantêm o valor anterior; ângulos são
interpolados sobre o sinal desenrolado (*unwrap*) e reenrolados em (−π, π].

### 5.4 `public/data/experiments/experiments.json`

Pendente: exatamente o documento da seção 4.3 do AGENTS.md. Medido: `status: "measured"`,
`conditions` (consolidadas; variações viram `warnings`), `setups.{default,optimized}` com
`label`, `params`, `laps[]` (`lapTimeMs`, `sectorsMs`, `valid`, `telemetry`, `id`, `session`,
`lapNumber`, `energy`) e `stats` (`nValid`, `bestMs`, `meanMs`, `stdMs` amostral, `semMs`,
`medianMs`, `sectors[]`, `theoreticalBestMs`, `ersStartJ`), e `results`:

- melhoria **M = (T_padrão − T_otim) / T_padrão × 100** (médias das voltas válidas), incerteza
  propagada dos erros-padrão, e M sobre as melhores voltas;
- teste de Welch (t, gl, p bilateral) entre os dois setups;
- erro do modelo **E = |T_exp − T_teo| / T_exp × 100**, com T_teo = `Tbar` de
  `calculations/triple-integral.json` (procura `optimal|optimized|aStar…` e
  `reference|default|nominal…` contendo `Tbar`; se só houver `Tbar` no nível superior, ele é
  usado para o setup otimizado, com nota). **Se o arquivo ou o campo faltar, E = null** e o
  motivo fica em `results.theory.note`.

### 5.5 `public/data/experiments/calibration.json`

Criado **somente** a partir de voltas gravadas (`source: "udp-recording"` com hash do log),
`status: "calibrated"`:

- lateral, amostras próximas ao ápice (±0,3 s do mínimo de velocidade em curvas com
  |κ| > 1/600 m⁻¹, |gLon| ≤ 0,4 g, excluindo curvas de pé embaixo): `a_y = μg + (μρC_LA/2m)v²`,
  ajuste `a_y = b0 + b1 v²` → μ = b0/g, C_LA = 2m b1/(μρ); κ = |yaw rate|/v (Motion Ex);
- longitudinal, retas de aceleração plena (acelerador ≥ 0,99, freio ≤ 0,01, |gLat| ≤ 0,3 g,
  v ≥ 25 m/s, sem troca de marcha a ±0,25 s, um único estado de asa ativa/DRS):
  `m a_x = P_eff/v − ½ρC_DA v² − C_rr m g`, ajuste `a_x = θ1/v + θ2 v² + θ3`;
- para cada coeficiente: valor, erro-padrão (OLS, σ²(XᵀX)⁻¹; propagação pelo método delta para
  grandezas derivadas), R², RMSE, n e número de condição;
- premissas explícitas: `massDry` (hipótese, padrão 768 kg), combustível medido, ρ pelo ISA a
  162 m com a temperatura do ar da sessão (`status: "model"`).

---

## 6. Módulo front-end `src/engines/telemetry`

`loadExperiments()`, `loadLap(path)`, `validateExperiments`, `validateLap`,
`sampleAtTime(lap, t)`, `sampleAtDistance(lap, s)`, `timeAtDistance`,
`deltaTimeByDistance(lapA, lapB, ds)` (t_B − t_A; positivo = B atrás), `summary(exp)`,
`formatLapTime(ms)`, `applyAlignment(lap)` (posições e rumo no mundo do modelo; rumo =
atan2(dx, dz), como `monza-line.json`), `transformPoint`, `pendingExperiments()`. Sem Three.js.
`loadExperiments` devolve o contrato pendente se o arquivo não existir (404), nunca dados
inventados.

---

## 7. Limitações conhecidas

1. **Nenhuma gravação real ainda:** as estruturas de 2026 vêm do documento oficial, mas não
   foram confrontadas com pacotes reais; a primeira sessão deve ser inspecionada (§1.1).
2. O formato 2025 é de fonte secundária; o 2024 não é suportado.
3. **Referencial do jogo:** a especificação mostra os eixos apenas numa figura (Y para cima); a
   *quiralidade* do plano x–z em relação ao mundo Three.js não está documentada em texto. O
   alinhamento testa rotação e reflexão e registra `alignment.reflected`. O teste com a linha real
   de Monza (lap sintético transformado, 0,5 m de ruído) recuperou a transformação com erro
   RMS verdadeiro de 4–6 cm em todos os casos, refletidos ou não.
4. `m_lapDistance` (comprimento oficial ≈ 5793 m) e o `s` da linha do modelo (5780,8 m) não
   começam necessariamente no mesmo ponto nem têm o mesmo comprimento: por isso o alinhamento é
   geométrico (ICP), e a correspondência por distância serve apenas como chute inicial.
5. Sinais de `gLat`/`gLon` não são documentados em texto. A calibração usa |gLat| e estima o
   sinal de gLon pela correlação com dv/dt (registrada em `gLonCorrelationWithDvDt`).
6. `m_speed` é inteiro (km/h); por isso também é exportada `vWorld` = |velocidade do mundo|
   (float, m/s), usada na calibração.
7. UDP pode perder pacotes; quadros sem Lap Data + Motion + Car Telemetry são descartados
   (`incompleteFrames`) e lacunas > 30 m invalidam a volta.
8. A grade temporal começa no primeiro quadro após a linha (≤ 1 quadro depois de t = 0).
9. Calibração: 1/v, v² e a constante são correlacionados; C_rr é pouco identificável
   (use `--fix-crr` se o erro-padrão for grande). Asa ativa 2026 muda C_D e C_L entre modo curva
   e modo reta: o ajuste longitudinal usa um só estado; o lateral assume o estado das curvas. A
   física do jogo pode não seguir o modelo simples; R² e resíduos mostram isso. Massa e ρ são
   hipóteses declaradas.
10. Piloto em Time Trial não necessariamente anda no limite em todas as curvas; curvas de pé
    embaixo são excluídas, mas uma curva feita com folga reduz o μ estimado.
11. O nome do participante (pode ser o ID Steam/PSN) **não é gravado** nos JSON públicos; o
    rótulo do piloto vem apenas de `--driver`. O log bruto contém o pacote Participants
    completo; não publique os logs brutos se isso for um problema.
