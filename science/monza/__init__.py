"""MONZA — THE PERFECT LAP: scientific layer (lap-time model, triple integral, optimisation).

Independent of the visual system: it reads ``public/data/track/monza-line.json`` and writes JSON to
``public/data/calculations/`` (contract: AGENTS.md section 4.2). Entry point: ``run_all.py``.
"""

__all__ = ["track", "params", "lapsim", "integrals", "analytic", "optimize"]
