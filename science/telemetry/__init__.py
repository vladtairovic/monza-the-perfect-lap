"""Telemetry capture, processing, calibration and alignment for MONZA - THE PERFECT LAP.

Modules: packets (UDP decoders), rawlog (reproducible packet log), udp_listener (capture
CLI), process_laps (lap segmentation + replay JSON), experiments (setup comparison),
align (ICP game -> model frame), calibrate (model coefficients from real telemetry).

Rule: nothing in this package fabricates data. Synthetic packets exist only in tests/.
"""
