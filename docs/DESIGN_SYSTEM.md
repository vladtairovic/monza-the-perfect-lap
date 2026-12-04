# Design system

Tokens em `src/styles/global.css`.

## Cor (função antes de estética)
| Token | Valor | Uso |
|---|---|---|
| `--c-void` | `#030508` | fundo, vazio do estúdio |
| `--c-graphite` | `#111820` | painéis de vidro |
| `--c-holo` | `#FF2A1A` (escarlate) | análise, matemática, hologramas, interfaces, linhas, gráficos |
| `--c-holo-dim` | `rgba(255, 42, 26, 0.35)` | réguas, bordas, glows discretos |
| acento claro | `#FFB3A8` | realces de borda dos hologramas, wireframes, linhas de fluxo, selo CALIBRADO |
| `--c-white` | `#EAF4FF` | texto principal |
| `--c-red` | `#FF263D` | riscos, perdas, arrasto, trechos lentos |
| `--c-gold` | `#C6A76A` | ênfase editorial, força centrípeta, hipóteses |
| `--c-green` | `#3DDC84` | **somente** resultados confirmados / ganhos |
| `--c-amber` | `#FFB547` | pendências |

## Tipografia
* Títulos cinematográficos: Inter Variable 200, caixa alta, tracking 0,34 em.
* Subtítulos editoriais: Cormorant Garamond itálico.
* Dados e rótulos técnicos: JetBrains Mono (números tabulares).
* Matemática: KaTeX (fontes locais).

## Selos de proveniência (`Badge`)
`MODELO` (escarlate) · `HIPÓTESE` (dourado) · `CALIBRADO` (escarlate claro `#FFB3A8`) · `MEDIDO` (verde) · `PENDENTE` (âmbar, piscando). Todo número na tela leva um selo ou está numa tabela que o declara.

## Composição
* Margem segura `--safe = clamp(24px, 4.2vw, 72px)`; letterbox 9,5 vh nas cenas de abertura/clímax.
* Vidro (`.glass`) só para leituras científicas; nada de cartões decorativos.
* Rótulos 3D: linha vertical de 1 px na cor do significado + texto mono; ficam sob os painéis.
* Movimento: `--ease-cine` (saída longa) para entradas; nada pisca exceto pendências.

## Hologramas
Fresnel + scanlines no espaço do mundo + bandas de interferência + flicker + ruído de reconstrução; aditivo, sem escrita de profundidade, com profundidade logarítmica. Transições sólido ↔ holograma por plano de varredura (`scan`) ou dissolução por ruído complementar (`holo`).

## Escalas de 1/v e T̄ (matiz única)
Sem azul no projeto: escalas contínuas usam um só matiz — carmim escuro (`#6B0D0A`, rápido / T̄ baixo) → escarlate (`#FF2A1A`) → branco quente (`#FFDBCC`, lento / T̄ alto). Usada na pista holográfica (modo 1/v), voxels do domínio, fita de velocidade e superfície de otimização.
