/**
 * Project credits shown in scenes 01 and 16. Edit these fields — they are not invented:
 * entries marked `pending: true` are displayed discreetly as "a preencher" until filled in.
 */
export const PROJECT = {
  title: 'MONZA — THE PERFECT LAP',
  subtitle: 'A matemática por trás da velocidade',
  tagline: 'Where mathematics meets speed.',
  discipline: { value: 'Cálculo para Computação 2', pending: false },
  institution: { value: 'UNIT PE - CCO', pending: false },
  professor: { value: 'Alexsandro Roberto', pending: false },
  /** author of the work (credits: "Autor") */
  members: { value: ['Vlad Tairović'] as string[], pending: false },
  date: { value: '2026', pending: false },
};

export const CREDITS = {
  models: [
    { what: 'Ferrari SF-26 (2026) — modelo 3D', source: 'Arquivo fornecido pelo grupo: 2026-ferrari-sf-26 (f1_2026_sf26.glb, Khronos glTF Blender I/O)' },
    { what: 'Autodromo Nazionale Monza (layout 2020) — modelo 3D', source: 'Arquivo fornecido pelo grupo: autodromo-nazionale-monza-circuit-2020-layout (untitled.glb)' },
  ],
  data: [
    { what: 'Linha de corrida, curvatura e elevação', source: 'Extraídas do modelo 3D de Monza (tools/assets/extract-racing-line.mjs)' },
    { what: 'Simulação de volta, integral tripla e otimização', source: 'Camada científica Python (science/monza) — status MODELO' },
    { what: 'Telemetria e resultados experimentais', source: 'F1 26 via UDP (science/telemetry) — PENDENTE até a coleta' },
  ],
  software: 'React · Three.js · React Three Fiber · GSAP · KaTeX · Web Audio API · Python (NumPy, SciPy, SymPy)',
  audio: 'Trilha: Lose My Mind (Instrumental) — Don Toliver & Doja Cat (prod. Grant, Hans Zimmer, Ryan Tedder), arquivo fornecido pelo grupo, uso educacional local; direitos dos autores. Som do motor: gravações do pacote RSS Formula Hybrid 2024 fornecido pelo grupo. Efeitos de interface sintetizados (Web Audio API).',
};

export const REFERENCES = [
  'Monza_Integrais_Triplas_Com_Integracao_Por_Partes — Integrais triplas aplicadas à Fórmula 1 (Cálculo II): tópicos 1–6 com integração por partes, fonte dos cálculos das cenas 02, 05–12 e 16.',
  'Monza_Guia_Visual_16x9_Tema_Claro_Corrigido — guia de cálculos em 47 páginas (fórmula literal, substituição e resolução operação por operação).',
  'FORMULA 1. Italy — Autodromo Nazionale Monza (extensão nominal 5,793 km). Disponível em: https://www.formula1.com/en/racing/2026/italy.',
  'STEWART, J. Cálculo, Volume 2. 8. ed. São Paulo: Cengage Learning, 2017. (integrais múltiplas, teorema de Fubini)',
  'MILLIKEN, W. F.; MILLIKEN, D. L. Race Car Vehicle Dynamics. Warrendale: SAE International, 1995.',
  'KATZ, J. Race Car Aerodynamics: Designing for Speed. Cambridge: Bentley Publishers, 1995.',
  'FIA. 2026 Formula 1 Technical Regulations. Fédération Internationale de l’Automobile, 2024–2026.',
  'BURDEN, R. L.; FAIRES, J. D. Análise Numérica. São Paulo: Cengage Learning. (quadratura numérica)',
  'EA SPORTS / Codemasters. F1 UDP Telemetry Specification (versão correspondente ao jogo utilizado).',
];
