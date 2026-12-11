# AGENTS.md — MONZA — THE PERFECT LAP

Shared operating manual for every agent (human or AI) working in this repository.
Read this file first. Keep it current when contracts change.

## 1. Product in one paragraph

A local, offline, full-screen web application (Vite + React + TypeScript + Three.js / React Three Fiber)
that presents a Calculus II project as a continuous 17-scene cinematic. The science (lap-time model,
triple integral, optimisation, telemetry) lives in an independent Python layer (`science/`) that writes
JSON consumed by the front-end (`public/data/`). The visuals never invent data: every number on screen
comes from a JSON file whose `status` says whether it is a `hypothesis`, `model` output, `calibrated`
or `measured`.

## 2. Team and ownership

Only real, running agents are listed as owners. Roles from the master prompt that have no dedicated
agent are folded into the owner shown in brackets.

| Area | Owner (agent) | Paths |
|---|---|---|
| Direction, architecture, integration, cinematography, 3D, shaders, vehicle rig, environment, UI, performance, QA | **Lead (main session)** [Project/Creative/Cinematography Director, Real-Time 3D, Shader & VFX, Automotive Physics (visual), Environment Artist, Frontend, Performance, QA] | `src/core`, `src/scenes`, `src/engines/{vehicle,track,vegetation,cameras,holograms,shaders,particles,video-sync}`, `src/components`, `tools/assets`, `public/models` |
| Mathematical model, lap simulation, triple integral, optimisation | **Math agent** [Mathematics Researcher, Race Performance Engineer, Scientific Visualization data] | `science/monza/`, `science/tests/`, `src/engines/mathematics/`, `public/data/calculations/`, `docs/MATHEMATICAL_MODEL.md` |
| Telemetry capture, processing, calibration, alignment | **Telemetry agent** [Telemetry & Data Scientist] | `science/telemetry/`, `src/engines/telemetry/`, `public/data/experiments/`, `public/data/telemetry/`, `docs/TELEMETRY_SPEC.md` |
| Procedural sound and score | **Audio agent** [Sound Designer] | `src/engines/audio/`, `docs/AUDIO.md` |
| Independent review | **Reviewer agent** [Academic Reviewer, Code Review] | read-only review, writes `docs/VALIDATION_REPORT.md` sections |

Rules:
- Do not edit files owned by another agent. Propose changes in your final report instead.
- Never fabricate telemetry, lap times, coefficients presented as measured, or experimental results.
  Missing data stays `"status": "pending"` and the UI shows it as pending.
- Physical constants that are literature-typical assumptions must be labelled `"status": "hypothesis"`
  with a one-line justification and a source in the docs.
- Write in Brazilian Portuguese for user-facing text; English is allowed for cinematic titles and code.

## 3. Coordinate systems and units (binding)

- SI units everywhere in data (m, s, kg, N, m/s). Display may convert to km/h.
- Three.js world: **Y up**, right-handed, metres. The Monza model is used at 1:1 scale.
- `public/models/*.glb` are packed losslessly with EXT_meshopt_compression (`npm run assets:compress`, last step of `npm run assets`);
  loaders must register `MeshoptDecoder` (see `src/core/assets.ts`).
- Track model world frame = the frame produced by `tools/assets/process-track.mjs` (original GLB node
  matrix baked in). Viewed from above (+Y), the lap runs **clockwise**.
- Car local frame: origin on the ground plane, midway between axles; **+Z forward**, +Y up, +X left.

## 4. Data contracts (JSON in `public/data/`)

### 4.1 `track/monza-line.json` — produced by Lead (`tools/assets/extract-racing-line.mjs`)
```jsonc
{
  "status": "model",              // extracted from the supplied 3D model
  "source": "groove (racing-line rubber) geometry of the supplied Monza GLB",
  "ds": 2.0,                      // uniform arc-length step (m)
  "length": 5770.0,               // closed-loop length of the line (m)
  "officialLength": 5793,         // FIA figure, for comparison only
  "closed": true,
  "direction": "clockwise",
  "s":      [0, 2, 4, ...],       // N values, s[0] = start/finish line
  "x": [...], "y": [...], "z": [...],   // world position (m), y = elevation
  "heading": [...],               // rad, atan2(dx, dz)
  "kappa":  [...],                // signed curvature (1/m), + = turning left, smoothed
  "corners": [ { "id": "T1", "name": "Variante del Rettifilo", "sStart": 0, "sApex": 0, "sEnd": 0, "minRadius": 0, "direction": "right" } ],
  "sectors": [ { "id": 1, "sStart": 0, "sEnd": 0, "status": "approximate" } ]
}
```

### 4.2 `calculations/*.json` — produced by Math agent (`science/monza/run_all.py`)
- `model-params.json` — every parameter `{ value, unit, status, note }`.
- `lap-nominal.json` — nominal setup at μ = p = 1: `s[]`, `v[]` (m/s), `invV[]`, `t[]` (cumulative s),
  `vCorner[]`, `ax[]`, `ay[]`, `lapTime`.
- `triple-integral.json` — for the reference and optimal setups: quadrature nodes/weights on μ and p,
  matrix `T[i][j]` (lap time at node μ_i, p_j), `Tmu[j]` (after integrating μ), `Tbar` (normalised
  triple integral), plus the iterated steps for the visualisation.
- `optimization.json` — grid of setups `a = (w_f, w_r)`, `Tbar` for each, optimum `aStar`, candidate list.
- `analytic-example.json` — simplified separable model solved by hand: LaTeX steps + numbers.

### 4.3 `experiments/experiments.json` and `telemetry/*.json` — produced by Telemetry agent
```jsonc
{
  "status": "pending",            // "pending" until real laps are recorded
  "conditions": { "game": "F1 26", "packetFormat": null, "mode": null, "weather": null, "assists": null, "driver": null, "date": null },
  "setups": {
    "default":   { "label": "Setup padrão",   "params": {}, "laps": [] },
    "optimized": { "label": "Setup calculado", "params": {}, "laps": [] }
  }
}
```
Lap entries: `{ "lapTimeMs": int, "sectorsMs": [int,int,int], "valid": bool, "telemetry": "telemetry/<id>.json" }`.
Telemetry replay file: `{ "lapTimeMs", "sampleRateHz", "samples": { "t", "lapDistance", "speedKmh", "throttle",
"brake", "steer", "gear", "rpm", "x", "y", "z", "yaw", "pitch", "roll", "gLat", "gLon" }, "alignment": { "toModel": [16 numbers, column-major], "rmsError": m } }`.

### 4.4 `video-sync.json` — produced by Lead
Maps gameplay video time ↔ lap distance for match cuts. Scene 13's lap comparison does not use it: it plays
`public/media/videos/monza_lap_sim.mp4` (group's F1 26 lap, 1080p60) over `monza_lap_real.mp4` (real on-board lap, 720p60), both stored as plain Git files (no LFS; sim re-encoded 1080p60 at ~8.3 Mb/s, 91 MB),
transcoded without audio from the supplied recordings and started together (they were supplied already synchronised). Lap distance is measured from the painted start/finish
line (`src/engines/track/officialLine.ts`, ≈ 38 m before the gantry s = 0 of `monza-line.json`). `status: "pending"` until a gameplay file exists
at `public/media/videos/`.

## 5. Front-end module contracts

- `src/engines/audio/index.ts` exports a singleton `audio` implementing `AudioEngineAPI` (see `docs/AUDIO.md`).
- `src/engines/mathematics/index.ts` exports pure functions (no Three.js imports) mirroring the Python model.
- `src/engines/telemetry/index.ts` exports loaders/interpolators for the telemetry JSON (no Three.js imports).
- Scenes never import each other; they talk through `src/core` (director, presentation store, asset manager).

## 6. Definition of done for any task

1. Code compiles (`npm run typecheck`), tests pass (`npm test`, `python -m pytest science/tests science/telemetry/tests`).

### Contract additions agreed during development
- `triple-integral.json`: `reference.Tbar` / `optimal.Tbar` (s), `domainGrid.invV[48][8][8]`, `iteratedSteps`, `convergence`, `fubini`.
- `optimization.json`: `nelderMead.path`, `hessian`, `candidates[9]`, `robustness`.
- `model-params.json`: `params.m` (798 kg, includes driver + fuel hypothesis).
- `lap-optimal.json`: same schema as `lap-nominal.json`, for a*.
- Measured `experiments.json` adds `setups.*.stats`, `results`, `warnings`; lap files add `id, status, source, setup, purpose, valid, sectorsMs, extra, provenance`; `alignment` is `null` until `align.py` runs (matrix may be a reflection — apply to points only).
- Optional `public/data/experiments/calibration.json` overrides model coefficients (`status: "calibrated"`).
- `calculations/pdf-model.json` (`science/monza/pdf_model.py`, sources `Monza_Integrais_Triplas_Maxima_Simplificacao.pdf` + `Monza_Guia_Visual_dos_Calculos_16x9.pdf`) is the single
  source of every number shown in scenes 02, 05–12 and 15–16 (numbering after the 2026-12-03 merge of scenes 04/05 and the split of the integration into scenes 11–12): `geometry`, `power`, `forces`, `corner`, `longitudinal`, `single`, `triple`
  (incl. `Ar`, `Ac`, `Tbar_A`, `target`, `diff`, `Tbar_s`, `Tbar_ms`) and `display` (`Tbar`, `target`); `forces.kD`/`kL` (0,84; 2,16) and
  `corner.Vc2` follow the documents' numeric-coefficient form. Removed on 2026-12-03 (not in the documents): `longitudinal.ds/vf/db`,
  `single.T0`, `triple.vol`, `display.T0`. `Tbar_num`/`Tbar_J` are independent checks, labelled as outside the PDF.
2. The behaviour was executed and observed (browser screenshot, console clean, or script output).
3. Docs updated for any contract, hypothesis or limitation.
4. Nothing claimed as done without verification.

### Calculation presentation update — 2026-12-04
- Current source PDFs are versioned under `docs/fontes/` (7-page calculation document and 46-page visual guide).
- Section 6.4 separates the terms by linearity/Fubini: `Tbar = weight_r * Tr * Ip + weight_c * Tc * Imu`;
  `triple.weight_r = K*dmu` (25), `weight_c = K*dp` (10). `Imu` uses integration by parts;
  `Ip` uses the power rule. Final result is section 6.5. Values and hypothesis/model status are unchanged.
- Older `Ar`, `Ac`, `Tbar_A`, `Jp`, `Jmu` fields remain equivalent representations for compatibility;
  they are not the primary derivation shown on screen. Numeric quadrature remains an additional check.
- Scene 16 shows the estimate versus `experiments.authorLap` and relative error only. No setup comparison.
  Missing author lap stays pending; one recorded lap cannot establish statistical validation.
