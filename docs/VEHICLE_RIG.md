# Física visual do carro (rig)

> Distinção: esta é a física **visual** da apresentação. O modelo matemático está em `docs/PHYSICS_MODEL.md`; a física interna do jogo não é reproduzida.

Implementação: `src/engines/vehicle/VehicleRig.ts`, `motion.ts`, `src/worlds/Car.tsx`.

* **Trajetória**: posição e rumo vêm da linha de corrida extraída do modelo (`monza-line.json`), com arfagem pela inclinação da pista. Nada desliza: o rumo é a tangente da linha.
* **Tempo**: o relógio de volta τ é animado pela timeline; `MotionProfile.atTime(τ)` devolve s, v, aₓ, a_y do perfil do modelo (`lap-nominal.json` ou `lap-optimal.json` na cena 14). Câmera lenta altera apenas a taxa de reprodução de τ — o tempo de volta exibido é independente.
* **Rodas**: rotação φ = s / r (rolamento sem escorregamento, ω = v/r, r = 0,358 m).
* **Direção**: bicicleta cinemática com curvatura à frente (3,5 m) + **Ackermann**: δ_int = atan(L/(R − t/2)), δ_ext = atan(L/(R + t/2)), L = 3,533 m, t = 1,600 m; molas críticas para suavidade; volante gira no eixo da coluna (relação ≈ 11:1).
* **Suspensão**: massa suspensa com arfagem ∝ −aₓ, rolagem ∝ a_y, compressão ∝ v² (downforce), molas criticamente amortecidas e rígidas (curso típico de F1); vibração de zebra quando a linha passa a < 1,4 m da borda em ápices.
* **Detalhes**: discos de freio incandescem em frenagens > ~2 g; luz traseira pisca em desaceleração (recuperação de energia); vista explodida por deslocamento das peças do rig.
