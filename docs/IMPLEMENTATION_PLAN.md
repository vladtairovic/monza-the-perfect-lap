# Plano de implementação e estado

| Fase | Estado |
|---|---|
| 01 Discovery | ✅ modelos inspecionados (hierarquia, materiais, escala, eixos) |
| 02 Pre-production | ✅ contratos (`AGENTS.md`), arquitetura, storyboard |
| 03 Technical foundation | ✅ director, câmeras, assets, presenter |
| 04 Parallel development | ✅ matemática (agente), telemetria (agente), áudio (agente), rig/ambiente/hologramas (lead) |
| 05 Cinematic integration | ✅ 16 cenas navegáveis |
| 06 Scientific validation | ✅ testes (149) · revisão acadêmica independente → `docs/VALIDATION_REPORT_REVIEW.md` |
| 07 Visual polishing | 🟡 QA quadro a quadro feito em todas as cenas; ajustes finos de enquadramento continuam possíveis |
| 08 Performance | 🟡 perfis prontos; FPS em tela visível a confirmar no hardware da apresentação |
| 09 QA | 🟡 typecheck, build e testes verdes; ensaio completo em tempo real pendente |

## Dependências externas (bloqueiam requisitos, não a apresentação)
1. Voltas no F1 26 com telemetria (setup padrão e calculado) → cenas 14–15 e calibração.
2. Vídeo da gameplay → match cut das cenas 13–14 e reprodução integral.
3. Valores do setup no jogo correspondentes a (w_f, w_r) → requer calibração (≥ 3 setups gravados).
4. Nomes/instituição → `src/data/project.ts`.
