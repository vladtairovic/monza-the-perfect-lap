# Inventário de recursos

Originais preservados, sem alterações: `assets/originals/ferrari-sf26/` e `assets/originals/monza/`.

## Ferrari SF-26 (`f1_2026_sf26.glb`, 39 MB)
* Original: 1 nó, 1 malha, 33 primitivas (uma por material), 272 041 triângulos, rodas **não** separadas; rotação Blender Z-up.
* Processado por `tools/assets/process-car.mjs` → `public/models/sf26.glb` (13,7 MB, texturas WebP) + `sf26.rig.json`.
  * Frente em +Z, origem no solo entre os eixos. Entre-eixos 3,533 m; bitola 1,600 / 1,527 m; raio do pneu 0,358 m.
  * Ilhas de malha (união por posição soldada) classificadas em: `wheel_{FL,FR,RL,RR}` (giram), `upright_*` (esterçam), `steering_wheel` (eixo da coluna por PCA), `front_wing`, `nose`, `rear_wing`, `floor`, `halo`, `suspension_front/rear`, `body`.
  * Hierarquia: `SF26 → body_sprung (partes) · steer_FL/FR → (upright, wheel) · mount_RL/RR → (upright, wheel)`.
  * Geometria **não alterada**: vértices apenas reagrupados e transladados para o pivô de cada peça.

## Monza (`untitled.glb`, 92 MB)
* Original: 1 nó, 61 primitivas, 1 194 460 triângulos, todos os materiais exportados como OPACOS (árvores/cercas apareciam como retângulos), `specularColorFactor` > 1.
* `tools/assets/process-track.mjs` → `public/models/monza.glb` (70,7 MB): matriz do nó aplicada aos vértices, camadas `surface, terrain, structures, hedges, fences, flags`, texturas WebP, **vegetação original removida** do modelo de execução (preservada no original).
* `public/data/track/vegetation.json`: posições/dimensões extraídas da vegetação original — 4 694 (floresta), 365 (choupos), 114 (árvores 3D junto à pista), 1 129 (linhas de árvores, amostradas a cada 7 m).
* `tools/assets/extract-racing-line.mjs` → `public/data/track/monza-line.json`: linha de corrida = centro da faixa de borracha (`groove*`) rastreada por caminho de custo mínimo entre pontos de passagem; 5 780,8 m (oficial 5 793 m, −0,21 %), giro total −360°, 11 curvas nomeadas automaticamente (T1–T11) + Serraglio; curvatura, elevação (13 m de desnível) e distâncias às bordas.

## Texturas reaproveitadas
`branch5.png` (cartões de folhas das árvores procedurais), `tree8C.png` (impostores distantes), `bark.png`, `hedge2.png` → `public/media/textures/vegetation/*.webp`.

## Recursos gerados
* `public/media/textures/ground/` (11 MB): texturas de solo em alta resolução geradas por `tools/textures/upscale_ground.py` a partir dos originais do modelo de Monza (`top2.png`, `top_B_(1).png`, `grass-detail19.png`, `trap_detail.png`, `brd2.png`, `grass-brd3-F.png`) e da máscara `grass.png` do GLB. Para regenerar: `python tools/textures/upscale_ground.py [pasta dos originais]`.
Áudio 100 % procedural (Web Audio); ambientes de iluminação (PMREM) gerados em código; nenhum arquivo externo, CDN ou HDR.

## Pendentes (fornecidos pelo grupo)
Fotografias, vídeos de referência, gameplay do F1 26, telemetria e resultados experimentais — integração preparada (ver README).
