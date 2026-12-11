# Orçamento de desempenho

Hardware de referência medido: NVIDIA GeForce GTX 1660 Ti (6 GB), Chrome/ANGLE D3D11.

## Perfis (`src/core/quality.ts`, menu Esc)
Nenhum perfil tem pós-processamento: todos renderizam direto no canvas com AgX e antialias nativo (MSAA), e nunca abaixo de 1 pixel de render por pixel CSS.

| Perfil | DPR | Sombras | Vegetação (densidade / raio 3D / máx. 3D por espécie) |
|---|---|---|---|
| Cinematic | 1–2 | 4096 | 100 % / 420 m / 900 |
| High | 1–1,5 | 2048 | 100 % / 280 m / 600 |
| Balanced | 1 | 1024 | 65 % / 170 m / 320 |
| Performance (padrão em instalações novas) | 1 | — | 35 % / 90 m / 140 |

## Medições
* Render isolado do estúdio com o carro: 2,1 ms de GPU por quadro (78 draw calls, 273 k triângulos) — medido com `gl.render` + `readPixels`.
* Primeiro render: ~0,75 s (upload de texturas/programas) — absorvido pela etapa "Compilando shaders" (`compileAsync`) antes do botão Iniciar.
* **Não medido em tela visível**: o painel do navegador usado nos testes estava em segundo plano (Chrome limita a 1 quadro/s). FPS real em tela cheia precisa ser conferido no computador da apresentação (Esc → qualidade).

## Técnicas aplicadas
Instancing (árvores, voxels), LOD por distância para a vegetação (3D perto, cartões cruzados longe), visibilidade por mundo (só um mundo pesado ativo), frustum de sombra de 150 m que segue o carro, near/far adaptativos com profundidade logarítmica, texturas WebP, pré-compilação de shaders, sem recriação de materiais entre cenas.

## Otimização do estúdio — 2026-12-03

Cenas 01 e 17 (IDs s01 e s16): uma única luz dinâmica, o spot superior.
Removidos os feixes, partículas de poeira com shader próprio, névoa em camadas,
reflexo planar e sombras de contato com passes extras. O piso usa MeshStandardMaterial
com texturas de mármore; sombras do spot limitadas a 1024 quando habilitadas pelo perfil.
O pós-processamento é desativado nessas duas cenas, com AgX aplicado diretamente.
A iluminação de ambiente pré-calculada é preservada para a leitura dos materiais do carro.
Shaders internos do Three.js e os efeitos científicos dos outros mundos permanecem necessários.

Performance passa a ser o perfil inicial; preferências já salvas são respeitadas.
Todos os perfis mantêm DPR mínimo 1 (um pixel de render por pixel CSS), inclusive
sob carga; o canvas usa antialias nativo. O ganho vem da remoção de efeitos e passes,
não de reduzir a resolução abaixo de 100%. Em telas HiDPI, Performance não faz supersampling.
As medições históricas acima antecedem esta alteração e não demonstram FPS em PC fraco.

Cenas 11 e 12: caixas centradas nos dois eixos, largura ampliada de 62vw/1040px
para 74vw/1160px e fórmulas ligeiramente maiores. Altura limitada a 80vh com rolagem
para preservar acesso ao conteúdo em janelas menores.

Verificação desta alteração: build e typecheck aprovados; 86 testes Vitest aprovados;
93 testes Python aprovados no sandbox e o teste restante de captura UDP aprovado
fora do isolamento de rede. Cenas 01, 11, 12 e 17 executadas no Chrome; caixas
sem overflow em 1280×720, centradas nos dois eixos. Confirmados DPR 1, antialias
ativo e apenas um SpotLight visível no estúdio. Troca High entre estúdio (AgX direto)
e integral (tone mapping no compositor) verificada. Console com aviso de depreciação
THREE.Clock e um recurso 404; sem erro de execução observado nas cenas verificadas.

## Sem efeitos de shader, partículas ou luz — 2026-12-10

Removidos de todas as cenas (as cenas 01 e 17 já estavam limpas desde 2026-12-03):
- **pós-processamento** inteiro (bloom, aberração cromática, vinheta, grão, DOF, SMAA); `src/worlds/PostFX.tsx` e os pacotes `postprocessing` / `@react-three/postprocessing` saíram do projeto (bundle 2,55 → 2,03 MB);
- **partículas**: poeira do espaço da integral, partículas de reconstrução do circuito holográfico (cena 04), feixes e partículas dos projetores do laboratório (`HoloProjection`), fluxos de partículas de potência do motor (cena 06);
- **efeitos de luz**: grade holográfica animada sob Monza, pulso de luz do piso da integral, luz pulsante de "calor" do motor, luzes de área (softbox e acentos vermelhos/azuis) da sala do motor, spots vermelhos de contorno da mesa do laboratório, luzes de área de contorno do palco do laboratório, piso refletivo e sombras de contato da sala do motor (com eles, `src/engines/shaders/gated.tsx`).

Ficam os shaders que carregam informação: hologramas do carro e do circuito, linha de corrida, setas de força, domínio da integral, linhas do túnel de vento e os destaques sincronizados com as fórmulas. Cada mundo mantém uma luz principal, mais o preenchimento hemisférico onde já havia (laboratório) ou onde substitui a softbox (sala do motor), e o ambiente pré-calculado (PMREM).

Medido em 1280×720, perfil Performance, tempo de GPU por quadro (EXT_disjoint_timer_query):

| Cena | ms | draw calls |
|---|---|---|
| 01 · 17 (estúdio) | 0,62 · 0,92 | 81 |
| 02 · 03 (Monza) | 2,84 · 0,96 | 114 · 45 |
| 04 · 05 (laboratório) | 1,09 · 1,44 | 99 · 19 |
| 06 (motor) | 0,37 | 48 |
| 07 · 08 · 09 | 1,77 · 2,35 · 1,99 | 97–118 |
| 10 · 11 · 12 (integral) | 0,12–0,17 | 15–16 |
| 13 · 14 · 15 · 16 | 1,75 · 1,81 · 1,48 · 1,25 | 96–119 |

Todas as cenas ficam abaixo de 3 ms (o limite para 60 fps é 16,7 ms). Perfis Cinematic e Performance alternados sem erros no console.
