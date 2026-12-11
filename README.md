# MONZA — THE PERFECT LAP
*A matemática por trás da velocidade.*

Apresentação cinematográfica, interativa e em 3D, feita para a disciplina **Cálculo para Computação 2**. O tema é **integrais triplas aplicadas ao tempo de volta de um carro de Fórmula 1 no Autódromo de Monza**. São 17 cenas contínuas, que vão do problema ao resultado T̄ = 1:21,749 e à comparação com uma volta no simulador F1 26.

A aplicação roda **inteiramente no computador local, sem internet**: Vite, React, TypeScript, Three.js e React Three Fiber. Os cálculos ficam numa camada Python separada (`science/`), que grava os JSON usados pela apresentação (`public/data/`).

---

## 1. Requisitos

| Ferramenta | Versão | Para quê |
|---|---|---|
| [Node.js](https://nodejs.org/) (inclui o npm) | **22.12 ou mais recente da linha 22**, 24 ou 26 (testado com 26.13) | rodar a apresentação |
| [Git](https://git-scm.com/) + [Git LFS](https://git-lfs.com/) | qualquer versão recente | baixar o repositório com os vídeos |
| Navegador | Chrome ou Edge atualizado, com WebGL 2 | assistir |
| [Python](https://www.python.org/) | 3.12 | **opcional**: só para os testes e para recalcular os dados |

Recomenda-se uma placa de vídeo dedicada. Em máquinas mais fracas, baixe a qualidade gráfica no menu (seção 4).

## 2. Baixar o projeto

O repositório é **privado**: é preciso ter sido convidado como colaborador e estar autenticado no Git. Use `gh auth login` ou o Git Credential Manager, que abre o login do GitHub no primeiro `clone`.

> **Importante: os vídeos da cena 14 usam Git LFS.** Os dois arquivos `public/media/videos/*.mp4` (cerca de 256 MB) não ficam no Git comum. Sem o Git LFS eles chegam como arquivos de texto de ~130 bytes, e a cena 14 mostra o aviso **"Vídeos não encontrados"**. O resto da apresentação funciona normalmente.

**Jeito recomendado (com Git):**

1. Instale o Git LFS **antes** de clonar: ele vem junto com o [Git para Windows](https://git-scm.com/) recente; se não vier, baixe em [git-lfs.com](https://git-lfs.com/).
2. No terminal:

```powershell
git lfs install
git clone https://github.com/vladtairovic/monza-the-perfect-lap.git
cd monza-the-perfect-lap
```

Para conferir, rode `git lfs ls-files`: os dois vídeos devem aparecer com `*` (baixados). No Explorer, `monza_lap_sim.mp4` deve ter cerca de 195 MB e `monza_lap_real.mp4` cerca de 62 MB.

**Se o projeto já foi clonado sem os vídeos** (ou os arquivos têm poucos bytes), na pasta do projeto:

```powershell
git lfs install
git lfs pull
```

**Se você baixou o ZIP pelo GitHub** ("Code → Download ZIP") **ou não quer usar o Git LFS:** baixe os dois vídeos na release [Vídeos da cena 14](https://github.com/vladtairovic/monza-the-perfect-lap/releases/tag/videos-v1) (`monza_lap_sim.mp4` e `monza_lap_real.mp4`) e coloque-os na pasta `public/media/videos/`, substituindo os arquivos pequenos e mantendo os mesmos nomes. Depois rode `npm start` de novo.

## 3. Rodar a apresentação

Na pasta do projeto (onde está o `package.json`):

```powershell
npm install
npm start
```

O navegador abre sozinho em **http://localhost:5193**. Se não abrir, abra esse endereço no Chrome ou no Edge.

1. Aguarde a tela inicial mostrar **SISTEMAS PRONTOS**. Leva alguns segundos: os modelos são carregados e os shaders compilados.
2. Clique em **INICIAR OPERAÇÃO** ou pressione **Enter** / **Espaço**. Esse primeiro clique libera o áudio no navegador.
3. Use **F** para tela cheia.
4. Para encerrar, volte ao terminal e pressione `Ctrl+C`.

`npm install` só é necessário na primeira vez (e depois de atualizar o projeto). `npm run dev` faz o mesmo que `npm start`, sem abrir o navegador.

### Versão de produção (recomendada para apresentar)

```powershell
npm run build
npm run preview
```

O navegador abre em **http://localhost:4173**. O `build` faz a verificação de tipos e gera a pasta `dist/`, e o `preview` serve essa pasta localmente. Também funciona sem internet.

### Se não funcionar

| Sintoma | Solução |
|---|---|
| `npm` não é reconhecido | Instale o Node.js (seção 1) e abra um terminal novo. |
| Erro de versão do Node ao instalar ou iniciar | Use Node.js 22.12 ou mais recente (`node -v`). |
| `Port 5193 is already in use` | Já há uma cópia rodando: feche o outro terminal (ou `Ctrl+C` nele) e rode `npm start` de novo. |
| Abrir `index.html` (ou `dist/index.html`) com dois cliques mostra tela vazia | É esperado: o navegador bloqueia o carregamento dos modelos por `file://`. Use sempre `npm start` ou `npm run preview`. |
| A cena 14 mostra "Vídeos não encontrados" | Os vídeos vêm do Git LFS: rode `git lfs install` e `git lfs pull` na pasta do projeto (seção 2), ou baixe os vídeos na [release](https://github.com/vladtairovic/monza-the-perfect-lap/releases/tag/videos-v1). |
| Erro depois de atualizar o projeto | Apague a pasta `node_modules` e rode `npm install` de novo. |

### Atualizar uma cópia local pelo GitHub

É necessário estar conectado à internet e autenticado no GitHub durante a atualização.
Abra o terminal **na pasta em que você clonou o projeto** e pare o servidor com `Ctrl+C`.

```powershell
git status --short
git branch --show-current
```

Se o primeiro comando listar arquivos, salve suas alterações em um commit ou faça uma
cópia de segurança antes de continuar. Não descarte alterações para conseguir atualizar.
O segundo comando deve mostrar `main`; se estiver em outra branch, salve o trabalho antes
de executar `git switch main`.

Com a pasta de trabalho limpa e a branch `main` selecionada:

```powershell
git pull --ff-only origin main
git lfs pull
npm install
npm run build
npm run preview
```

Abra **http://localhost:4173** e recarregue a página. Para desenvolver, use `npm start`
no lugar de `npm run preview`. O `npm install` instala as dependências do lockfile;
o `build` recria a apresentação com os cálculos e recursos atualizados. Os JSON já
vêm no Git: não é necessário instalar Python ou recalcular para assistir.

Se `git pull --ff-only` avisar que as branches divergiram, pare e compare os commits
locais com os remotos antes de reconciliá-los. Não use `reset --hard` nem force o push.
Se houver erro de autenticação ou no Git LFS, resolva-o antes de iniciar a apresentação.

## 4. Controles

| Tecla | Ação |
|---|---|
| **→** / **←** | próxima cena / cena anterior |
| **Espaço** ou **P** | pausar / retomar |
| **F** | tela cheia |
| **R** | reiniciar a cena atual |
| **M** | silenciar / ativar todo o som |
| **V** | silenciar / restaurar a música |
| **↑** / **↓** | volume da música (±10 %) |
| **Esc** | menu |
| **N** | notas do apresentador |
| **H** | ocultar / mostrar o HUD |
| **A** | modo cinematográfico automático (avança sozinho) |
| **+** / **−** | velocidade das animações (±0,25×) |

O **menu** (Esc) tem a lista das 17 cenas (clique para ir direto a uma delas) e mais estas opções:
- modo manual ou cinematográfico;
- velocidade das animações (0,25× a 2×);
- **qualidade gráfica**: Cinematic, High, Balanced ou Performance (padrão para novas instalações); a escolha fica salva no navegador;
- pausar, reiniciar, silenciar, volume da música, notas e tela cheia.

No canto superior direito há um controle de volume da música, que vale para todas as cenas.

> **Se a animação travar**, abra o menu e escolha **Balanced** ou **Performance**.

## 5. Roteiro das cenas

| # | Cena | Conteúdo |
|---|---|---|
| 01 | THE PERFECT LAP | abertura |
| 02 | THE MISSION | a problemática |
| 03 | THE TEMPLE OF SPEED | reconhecimento de Monza |
| 04 | THE ANALYSIS ROOM | ativação da operação e briefing |
| 05 | THE GEOMETRY OF SPEED | geometria do circuito (tópico 1) |
| 06 | THE HEART OF POWER | potência do carro (tópico 2) |
| 07 | AERODYNAMIC WARFARE | aerodinâmica e aderência (tópico 3) |
| 08 | THE LIMIT OF GRIP | velocidade nas curvas (tópico 4) |
| 09 | FULL THROTTLE, HARD BRAKE | velocidade máxima e dinâmica longitudinal (tópico 5) |
| 10 | THE THIRD DIMENSION | integral tripla: montagem e primeira integração (6.1–6.3) |
| 11 | SOLVING BY PARTS | separação por Fubini e aderência por partes (6.4) |
| 12 | THE LAST INTEGRAL | potência pela regra da potência e resultado (6.4–6.5) |
| 13 | THE CONFIGURATION | aplicação da solução |
| 14 | FROM THEORY TO REALITY | comparação das voltas: simulador F1 26 × volta real (vídeos com áudio alternado) |
| 15 | THE PERFECT LAP | clímax e validação prática |
| 16 | THE PROOF | estimativa × volta registrada e erro relativo, sem comparação entre setups |
| 17 | BEYOND THE LIMIT | conclusão e créditos |

O roteiro detalhado, com tempos e câmeras, está em `docs/STORYBOARD.md`.

## 6. Testes

```powershell
npm run typecheck
npm test
```

Testes da camada científica (Python 3.12):

```powershell
python -m pip install -r science/requirements.txt
python -m pytest science/tests science/telemetry/tests -q
```

### Documentos e organização dos cálculos

As fontes atuais estão incluídas no repositório:

- [Desenvolvimento simplificado (7 páginas)](docs/fontes/Monza_Integrais_Triplas_Maxima_Simplificacao.pdf).
- [Guia visual dos cálculos (46 páginas)](docs/fontes/Monza_Guia_Visual_dos_Calculos_16x9.pdf).

Cenas 05–09: geometria, potência, forças e velocidades (§§1–5). Cena 10: domínio,
normalização e integração da distância (§§6.1–6.3). Cena 11: separação por Fubini e
aderência por partes (§6.4). Cena 12: potência pela regra da potência e soma final
(§§6.4–6.5). A organização segue fórmula, substituição, resolução e resultado.

**T̄ = 25·Tᵣ·Iₚ + 10·T꜀·Iμ ≈ 81,74896394454 s = 1:21,749.**
Os parâmetros e o resultado permanecem os mesmos; os novos PDFs simplificam a
resolução. Trata-se de estimativa didática calibrada, não de telemetria. A cena 16
compara essa estimativa com a volta informada pelo autor, sem afirmar validação
estatística a partir de uma única volta.

## 7. Recalcular os dados (opcional)

Todos os números da apresentação vêm de `public/data/`. Cada arquivo traz um `status`: `hypothesis`, `model`, `calibrated`, `measured` ou `pending`. Nada é inventado, e o que falta aparece como **PENDENTE** na tela.

Os JSON já estão no repositório. Rodar os comandos abaixo reproduz os mesmos valores; só muda o campo `generatedAt`. Para isso, instale antes as dependências Python da seção 6.

| Comando (na raiz do projeto) | Gera |
|---|---|
| `python -m science.monza.pdf_model` | `public/data/calculations/pdf-model.json`: os números das cenas de cálculo, reproduzidos do documento-base |
| `python science/monza/run_all.py` | os demais arquivos de `public/data/calculations/` (simulação de volta, integral tripla, otimização); leva cerca de 2 minutos |
| `python -m science.telemetry.udp_listener --port 20777 …` | captura de voltas do F1 26 por UDP (passo a passo em `docs/TELEMETRY_SPEC.md`) |

### Recursos 3D (`npm run assets`)

Os modelos usados pela aplicação já estão prontos em `public/models/`, comprimidos sem perda com meshopt. Os originais de terceiros (cerca de 400 MB, em `assets/originals/`) **não estão no repositório**. Só são necessários para regenerar os modelos com `npm run assets` (`process-car`, `process-track` e `compress-models`). Detalhes em `docs/ASSET_INVENTORY.md`.

## 8. Estrutura

```
src/
  core/        diretor das cenas, estado, carregamento de recursos
  scenes/      as 17 cenas (act1, act2, calc, engine, integral, act3, act4)
  worlds/      mundos 3D: estúdio, Monza, laboratório, sala do motor, espaço da integral
  engines/     módulos: carro, pista, câmeras, áudio, matemática, telemetria, vídeo, shaders
  components/  interface (tela inicial, HUD, menu, volume)
public/
  data/        JSON gerados pela camada científica
  models/      Ferrari SF-26 e Monza (GLB)
  media/       vídeos (Git LFS), música, texturas
science/
  monza/       modelo matemático, integral tripla, otimização
  telemetry/   captura e processamento de telemetria do F1 26
tools/         scripts de processamento de modelos, texturas e áudio
docs/          documentação técnica (contratos em AGENTS.md)
```

## 9. Documentação

- `AGENTS.md`: contratos de dados e regras do projeto.
- Arquitetura e roteiro: `docs/ARCHITECTURE.md` · `docs/STORYBOARD.md` · `docs/DESIGN_SYSTEM.md`.
- Modelo e física: `docs/MATHEMATICAL_MODEL.md` · `docs/PHYSICS_MODEL.md` · `docs/VEHICLE_RIG.md`.
- Dados, recursos e som: `docs/TELEMETRY_SPEC.md` · `docs/AUDIO.md` · `docs/ASSET_INVENTORY.md`.
- Desempenho e validação: `docs/PERFORMANCE_BUDGET.md` · `docs/VALIDATION_REPORT.md`.

## 10. Créditos

- **Autor:** Vlad Tairović
- **Professor:** Alexsandro Roberto
- **Instituição:** UNIT PE · CCO
- **Disciplina:** Cálculo para Computação 2

Trabalho acadêmico, de uso educacional. Pertencem a seus respectivos autores: os modelos 3D do Ferrari SF-26 e do circuito de Monza, a faixa musical, as gravações de som de motor, a volta real on-board e as imagens do jogo F1 26. Eles não são distribuídos sob nenhuma licença deste repositório.
