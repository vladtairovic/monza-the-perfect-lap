// Scene metadata (no React / Three imports): titles, acts, beats and presenter notes.
// Implementations live in src/scenes/** and are bound by id in src/scenes/index.ts.

export type WorldId = 'studio' | 'monza' | 'lab' | 'engine' | 'integral';
export type MusicStage = 0 | 1 | 2 | 3 | 4;

export interface SceneMeta {
  id: string;
  number: number;
  act: 1 | 2 | 3 | 4;
  actTitle: string;
  title: string;
  subtitle: string;
  world: WorldId;
  music: MusicStage;
  /** names of the beats (Space advances to the next one) */
  beats: string[];
  notes: string;
}

const ACTS = { 1: 'ACT I — THE PROBLEM', 2: 'ACT II — THE SCIENCE', 3: 'ACT III — THE SOLUTION', 4: 'ACT IV — THE EXECUTION' } as const;

const s = (m: Omit<SceneMeta, 'actTitle'>): SceneMeta => ({ ...m, actTitle: ACTS[m.act] });

export const SCENES: SceneMeta[] = [
  s({
    id: 's01', number: 1, act: 1, title: 'THE PERFECT LAP', subtitle: 'Abertura', world: 'studio', music: 1,
    beats: ['Detalhe: bico e roda', 'Plano aberto e escaneamento', 'Detalhe traseiro e título', 'Plano heroico'],
    notes: 'Quatro planos e apenas três trocas de ângulo, em cortes sobre o compasso da trilha (4,78 · 9,14 · 13,50 s): detalhe do bico e da roda dianteira, plano aberto do estúdio com o escaneamento, detalhe traseiro com o título, plano heroico em três-quartos. Apresente disciplina, instituição e integrantes quando o título aparecer.',
  }),
  s({
    id: 's02', number: 2, act: 1, title: 'THE MISSION', subtitle: 'A problemática', world: 'monza', music: 1,
    beats: ['Aceleração', 'Monza emerge', 'Tempo congelado', 'O conflito', 'A pergunta'],
    notes: 'O carro acelera no escuro e o circuito se materializa. Na curva, o tempo congela: mostre os vetores. Pouca asa favorece as retas (menos arrasto); muita asa favorece as curvas (mais downforce). A pergunta central aparece só depois que o conflito foi visto.',
  }),
  s({
    id: 's03', number: 3, act: 1, title: 'THE TEMPLE OF SPEED', subtitle: 'Reconhecimento de Monza', world: 'monza', music: 1,
    beats: ['Vista aérea', 'Traçado luminoso', 'Setores e curvas', 'Geometria e tempo'],
    notes: 'Comprimento oficial 5.793 m; a linha de corrida extraída do modelo 3D mede 5.780,8 m (−0,21%). 11 curvas, três setores. Destaque as zonas de frenagem e aceleração. Introduza: o tempo depende da geometria (curvatura) e da velocidade possível em cada ponto.',
  }),
  s({
    id: 's04', number: 4, act: 1, title: 'THE ANALYSIS ROOM', subtitle: 'Ativação da operação e briefing', world: 'lab', music: 2,
    beats: ['Pista vira holograma', 'Revelação do laboratório', 'O carro emerge', 'Briefing e objetivo'],
    notes: 'Cena de exatamente 10 s (a antiga cena 05, THE BRIEFING, foi incorporada aqui). A pista realista se converte em holograma, a câmera revela a mesa de análise e o carro surge sobre ela. Caixas do briefing: problemática do PDF (estimar o tempo de volta considerando as velocidades nas retas e nas curvas e as variações de aderência e potência), dados de partida (m, g, ρ, A, Pm, Pe, η, μ₀, K_D, K_L, C_rr, f) e hipóteses (trechos agrupados Lr/Lc e raio equivalente R, não medições de Monza). Objetivo: converter a dinâmica do carro em um modelo matemático capaz de orientar a escolha do setup. Sem cálculos nesta cena: eles começam na cena seguinte.',
  }),
  s({
    id: 'p06', number: 5, act: 2, title: 'THE GEOMETRY OF SPEED', subtitle: 'Geometria do circuito · tópico 1', world: 'lab', music: 2,
    beats: ['Comprimento total', 'Proporções dos trechos', 'A volta da esfera', 'Raio equivalente'],
    notes: 'L = Lr + Lc = 4140 + 1653 = 5793 m; qr = 4140/5793·100 ≈ 71,47 %; qc ≈ 28,53 %. A esfera branca percorre o circuito holográfico: os contadores de retas e curvas crescem na proporção do PDF e terminam exatamente em 4140 m e 1653 m (a separação retas/curvas no traçado 3D é ilustrativa). Raio equivalente adotado R = 115,96 m (hipótese, não medição).',
  }),
  s({
    id: 'pe7', number: 6, act: 2, title: 'THE HEART OF POWER', subtitle: 'Potência do carro · tópico 2', world: 'engine', music: 2,
    beats: ['O motor do SF-26', 'Desmontagem', 'Potência total', 'Potência nas rodas', 'Força de tração', 'Remontagem'],
    notes: 'Pm = 400·1000 = 400 000 W (combustão); Pe = 250·1000 = 250 000 W (elétrica); P = Pm + Pe = 650 000 W. Pw = ηP = 0,90·650 000 = 585 000 W; Pperda = P − Pw = 65 000 W. v = 252/3,6 = 70 m/s; Pw = Ft·v ⇒ Ft = 585 000/70 ≈ 8357,14 N. Potência constante e simultaneamente disponível, sem gerenciamento de energia; torque e aderência podem limitar a força real. Cena de exatamente 15 s: o motor mostrado é o V6 turbo híbrido modelado dentro do próprio modelo 3D do SF-26 (desmontado e remontado), com a roda traseira do SF-26 no rolo do dinamômetro; o ERS (MGU-K + bateria) não existe separado no modelo e aparece como bloco esquemático.',
  }),
  s({
    id: 'p07', number: 7, act: 2, title: 'AERODYNAMIC WARFARE', subtitle: 'Aerodinâmica e aderência · tópico 3', world: 'lab', music: 2,
    beats: ['Túnel de vento', 'Arrasto e downforce', 'Peso e força normal', 'Aderência e rolamento'],
    notes: 'Tudo a 70 m/s (PDF, tópico 3): F_D = ½ρK_Dv² = 0,60·1,40·4900 = 0,84·4900 = 4116 N; F_L = ½ρK_Lv² = 2,16·4900 = 10 584 N; F_g = mg = 7848 N; N = F_g + F_L = 18 432 N; F_μ = μ₀N = 24 883,20 N; F_rr = C_rr·mg = 117,72 N (rolamento proporcional ao peso, sem a downforce). K_D = C_DA e K_L = C_LA. Linhas de fluxo ilustrativas (não é CFD).',
  }),
  s({
    id: 'p08', number: 8, act: 2, title: 'THE LIMIT OF GRIP', subtitle: 'Velocidade nas curvas · tópico 4', world: 'monza', music: 2,
    beats: ['Câmera lenta', 'Aderência em função de v', 'Força centrípeta', 'Fc = Fμ', 'Velocidade limite'],
    notes: 'Tópico 4 dos documentos (coeficientes numéricos): F_L = 2,16v² e F_g = 7848 N ⇒ F_μ = 1,35(7848 + 2,16v²) = 10 594,80 + 2,916v²; F_c = mv²/R = (800/115,96)v² ≈ 6,898930666v². No limite, F_c = F_μ: (6,898930666 − 2,916)v² ≈ 10 594,80 ⇒ 3,982930666v² ≈ 10 594,80 ⇒ v² ≈ 2660,051326 ⇒ V_c ≈ 51,575685 m/s ≈ 185,672 km/h. O denominador é positivo. Modelo de curva equivalente em pista plana (o círculo na Parabolica é ilustrativo do raio equivalente).',
  }),
  s({
    id: 'p09', number: 9, act: 2, title: 'FULL THROTTLE, HARD BRAKE', subtitle: 'Velocidade máxima e dinâmica longitudinal · tópico 5', world: 'monza', music: 3,
    beats: ['Velocidade máxima', 'Retas efetivas', 'Aceleração', 'Frenagem', 'Leitura'],
    notes: 'Tópico 5 — somente os quatro resultados dos documentos. 5.1: P_w = F_D·V_max com F_D = 0,84v² ⇒ 585 000 = 0,84V³_max ⇒ V³_max ≈ 696 428,571429 ⇒ V_max ≈ 88,639139 m/s ≈ 319,101 km/h. 5.2: V_r = 0,94·V_max ≈ 83,320790 m/s ≈ 299,955 km/h (fator adotado). 5.3: a = (F_t − F_D − F_rr)/m ≈ (8357,142857 − 4116 − 117,72)/800 ≈ 4123,422857/800 ≈ 5,1543 m/s². 5.4: b = (F_μ + F_D + F_rr)/m = 29 116,92/800 = 36,39615 ≈ 36,3962 m/s². a e b são exemplos complementares, não entradas da integral; a faixa de frenagem na pista é ilustrativa (os documentos não calculam distância de frenagem).',
  }),
  s({
    id: 'p11', number: 10, act: 2, title: 'THE THIRD DIMENSION', subtitle: 'Integral tripla · montagem e primeira integração · tópicos 6.1–6.3', world: 'integral', music: 3,
    beats: ['Variáveis e normalização', 'Domínio D', 'Célula ds dμ dp', 'Montagem de T̄', 'Primeira integração (s)'],
    notes: '6.1: s ∈ [0; 5793] m, μ ∈ [0,95; 1,05], p ∈ [0,98; 1,02], uniformes e independentes; Δμ = 0,10, Δp = 0,04, K = 1/(ΔμΔp) = 250. 6.2: dt = ds/v; v_r(p) = V_r·p^{1/3} (P ∝ v³), v_c(μ) = V_c·√μ (aproximação local); T̄ = 250∫∫∫ ds dμ dp / v(s, μ, p). O domínio tem três variáveis, não é volume físico; não se divide pelo comprimento. 6.3: ∫ ds/(V_r p^{1/3}) = T_r p^{−1/3}, T_r = 4140/V_r ≈ 49,687478817 s; ∫ ds/(V_c√μ) = T_c μ^{−1/2}, T_c = 1653/V_c ≈ 32,049986086 s ⇒ T̄ = 250∫∫(T_r p^{−1/3} + T_c μ^{−1/2}) dμ dp.',
  }),
  s({
    id: 'p12', number: 11, act: 2, title: 'SOLVING BY PARTS', subtitle: 'Separação dos termos e aderência por partes · tópico 6.4', world: 'integral', music: 3,
    beats: ['Separação por Fubini', 'Identidade por partes', 'Integral auxiliar Iμ', 'Resultado da aderência'],
    notes: '6.4 (documento p. 7; guia pp. 39–42): linearidade e Fubini separam os termos: T̄ = K(T_r Δμ I_p + T_c Δp I_μ) = 250(0,10 T_r I_p + 0,04 T_c I_μ) = 25 T_r I_p + 10 T_c I_μ. Aderência por partes: u = μ^{−1/2}, dw = dμ, du = −½μ^{−3/2}dμ, w = μ; I_μ = [√μ] + ½I_μ ⇒ I_μ = 2(√1,05 − √0,95) ≈ 0,100031284230. I_μ e I_p são adimensionais. O colapso 3D sequencial é uma representação equivalente da integração; a próxima cena resolve I_p.',
  }),
  s({
    id: 'p13', number: 12, act: 2, title: 'THE LAST INTEGRAL', subtitle: 'Potência pela regra da potência e resultado · tópicos 6.4–6.5', world: 'integral', music: 3,
    beats: ['Integral de potência', 'Regra da potência', 'Pesos dos termos', 'Parcelas numéricas', 'T̄ = 1:21,749'],
    notes: '6.4–6.5 (documento p. 7; guia pp. 43–46): I_p = ∫ p^{−1/3} dp pela regra da potência: −1/3 + 1 = 2/3; I_p = [p^{2/3}/(2/3)] = (3/2)(1,02^{2/3} − 0,98^{2/3}) ≈ 0,040001185370. Resultado: T̄ = 25 T_r I_p + 10 T_c I_μ ≈ 49,68895126739 + 32,06001267715 ≈ 81,74896394454 s = 60 s + 21,74896394454 s ⇒ 1:21,749. Não arredondar resultados intermediários. Quadratura é conferência independente, fora dos PDFs.',
  }),
  s({
    id: 's12', number: 13, act: 3, title: 'THE CONFIGURATION', subtitle: 'Aplicação da solução', world: 'lab', music: 3,
    beats: ['Vista explodida', 'Componentes', 'Padrão × calculado', 'Reconstrução', 'Status'],
    notes: 'Modelo de setup (simulação 3D por trecho, optimization.json) — separado do modelo de dois trechos do PDF, que tem K_D e K_L fixos e não otimiza nada. Mostre referência × ótimo desse modelo para cada componente afetado. Os parâmetros não otimizados ficam constantes. A mensagem OPTIMIZATION COMPLETE refere-se ao modelo; a validação no jogo é o próximo passo.',
  }),
  s({
    id: 's13', number: 14, act: 4, title: 'FROM THEORY TO REALITY', subtitle: 'Do laboratório à pista · comparação das voltas', world: 'lab', music: 3,
    beats: ['Mergulho no holograma', 'Parabolica', 'Frases', 'Rumo à linha', 'Comparação das voltas'],
    notes: 'O carro mergulha no holograma na entrada da Parabolica e segue até a linha; no corte (17,2 s) entra a comparação das voltas: em cima, a volta do grupo no simulador F1 26 (vídeo principal); embaixo, a volta real de referência (onboard). Os dois vídeos já estavam sincronizados e começam juntos; tocam até o fim da volta do simulador (≈ 93 s), sem áudio próprio (a trilha segue). Cena ≈ 111 s.',
  }),
  s({
    id: 's14', number: 15, act: 4, title: 'THE PERFECT LAP', subtitle: 'Clímax e validação prática', world: 'monza', music: 4,
    beats: ['Reta principal', 'Rettifilo', 'Curva Grande', 'Roggia', 'Lesmos', 'Ascari', 'Parabolica', 'Linha de chegada'],
    notes: 'Única cena acima de 20 s: a animação da volta dura exatamente 30 s, da linha de chegada pintada até ela de novo; introdução e encerramento são etapas separadas. É uma reprodução acelerada do perfil da simulação 3D (o HUD mostra o progresso da volta, não um tempo). O cartão final mostra o tempo médio estimado 1:21,749 (integral tripla, modelo do PDF) e o alvo de calibração 1:21,750. O tempo experimental só aparece se registrado.',
  }),
  s({
    id: 's15', number: 16, act: 4, title: 'THE PROOF', subtitle: 'Validação dos resultados', world: 'lab', music: 4,
    beats: ['Retorno ao laboratório', 'Estimativa matemática', 'Experimental', 'Erro E', 'Conclusão'],
    notes: 'Estimativa matemática do PDF (§6.5): T̄ = 25 T_r I_p + 10 T_c I_μ ≈ 81,748964 s = 1:21,749. Retas ≈ 49,68895126739 s e curvas ≈ 32,06001267715 s. Alvo de calibração 1:21,750. Conferências adicionais pela forma normalizada e quadratura. Comparar exclusivamente com authorLap, quando registrada em experiments.json; E = |T_exp − T̄|/T_exp × 100. Uma volta não fornece dispersão estatística. Sem comparação entre setups nesta cena; nunca apresentar o modelo como medição.',
  }),
  s({
    id: 's16', number: 17, act: 4, title: 'BEYOND THE LIMIT', subtitle: 'Conclusão', world: 'studio', music: 4,
    beats: ['Recapitulação', 'Partida', 'Frases finais', 'Título e créditos'],
    notes: 'O carro parte do piso iluminado e segue em linha reta para a região escura do estúdio: sai do cone da luz principal, o reflexo no mármore se perde e a névoa o absorve — o desaparecimento vem da luz e da profundidade, sem transparência. As rodas giram com a velocidade real. Depois sobe o título final, centralizado, um pouco acima do meio da tela, e os créditos. Sem barra de progresso nesta cena. 20 s.',
  }),
];
