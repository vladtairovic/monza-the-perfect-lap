# public/data/telemetry

Esta pasta fica **vazia até que voltas reais sejam gravadas** no jogo F1 26 (F1 25 com o
2026 Season Pack, UDP Format 2026). Nenhum arquivo daqui é sintético ou estimado.

Cada arquivo `<sessão>-L<nn>.json` é uma volta completa, gerada por
`python -m science.telemetry.process_laps science/telemetry/sessions/<sessão>` a partir do
log bruto de pacotes UDP (`packets.f1log`). Ele traz `status: "measured"`,
`source: "udp-recording"` e `provenance.rawLogSha256` (hash do log bruto que a originou).

Formato (contrato AGENTS.md 4.3): `lapTimeMs`, `sampleRateHz`, `samples` (`t`, `lapDistance`,
`speedKmh`, `throttle`, `brake`, `steer`, `gear`, `rpm`, `x`, `y`, `z`, `yaw`, `pitch`, `roll`,
`gLat`, `gLon` + canais extras) e `alignment` (`toModel`: matriz 4×4 column-major jogo → modelo,
`rmsError` em m; `null` até rodar `python -m science.telemetry.align --all`).

Detalhes completos: `docs/TELEMETRY_SPEC.md`.
