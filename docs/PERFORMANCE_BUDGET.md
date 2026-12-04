# Orçamento de desempenho

Hardware de referência medido: NVIDIA GeForce GTX 1660 Ti (6 GB), Chrome/ANGLE D3D11.

## Perfis (`src/core/quality.ts`, menu Esc)
| Perfil | DPR | Sombras | Pós | Vegetação (densidade / raio 3D / máx. 3D por espécie) |
|---|---|---|---|---|
| Cinematic | 1–2 | 4096 | bloom, DOF, grão, SMAA, piso reflexivo | 100 % / 420 m / 900 |
| High (padrão) | 1–1,5 | 2048 | bloom, grão, SMAA, piso reflexivo | 100 % / 280 m / 600 |
| Balanced | 1 | 1024 | bloom, SMAA | 65 % / 170 m / 320 |
| Performance | 0,75 | — | nenhum (AgX direto) | 35 % / 90 m / 140 |

## Medições
* Render isolado do estúdio com o carro: 2,1 ms de GPU por quadro (78 draw calls, 273 k triângulos) — medido com `gl.render` + `readPixels`.
* Primeiro render: ~0,75 s (upload de texturas/programas) — absorvido pela etapa "Compilando shaders" (`compileAsync`) antes do botão Iniciar.
* **Não medido em tela visível**: o painel do navegador usado nos testes estava em segundo plano (Chrome limita a 1 quadro/s). FPS real em tela cheia precisa ser conferido no computador da apresentação (Esc → qualidade).

## Técnicas aplicadas
Instancing (árvores, voxels), LOD por distância para a vegetação (3D perto, cartões cruzados longe), visibilidade por mundo (só um mundo pesado ativo), frustum de sombra de 150 m que segue o carro, near/far adaptativos com profundidade logarítmica, texturas WebP, pré-compilação de shaders, sem recriação de materiais entre cenas.
